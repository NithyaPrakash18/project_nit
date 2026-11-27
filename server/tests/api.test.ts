import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createDatabase, resetSharedDb } from '../src/db/connection.js';
import { seedBenchmarkMasterData } from '../src/db/seed.js';
import { createApp } from '../src/app.js';

describe('HTTP API & Role-Based Access Control (RBAC)', () => {
  let server: http.Server;
  let baseUrl: string;

  before(async () => {
    const db = createDatabase(':memory:');
    seedBenchmarkMasterData(db, '2026-11-27');
    resetSharedDb(db);
    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => resolve());
    });
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    resetSharedDb();
  });

  async function login(username: string): Promise<string> {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: 'demo123' }),
    });
    assert.equal(res.status, 200);
    const data = (await res.json()) as { token: string };
    return data.token;
  }

  it('enforces auditor read-only across write endpoints and permits exports', async () => {
    const auditorToken = await login('auditor');

    const writeRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auditorToken}`,
      },
      body: JSON.stringify({ customerId: 1, lines: [{ productId: 6, qty: 10, unit: 'packet' }] }),
    });
    assert.equal(writeRes.status, 403);

    const xlsxRes = await fetch(`${baseUrl}/api/reports/export/xlsx`, {
      headers: { Authorization: `Bearer ${auditorToken}` },
    });
    assert.equal(xlsxRes.status, 200);
    assert.ok(
      xlsxRes.headers.get('content-type')?.includes('spreadsheetml')
    );

    const tallyRes = await fetch(`${baseUrl}/api/reports/export/tally-xml`, {
      headers: { Authorization: `Bearer ${auditorToken}` },
    });
    assert.equal(tallyRes.status, 200);
    const xml = await tallyRes.text();
    assert.ok(xml.includes('<ENVELOPE>'));
  });

  it('isolates salesman orders and rejects salesman approving orders', async () => {
    const tokenA = await login('salesman_a');
    const tokenB = await login('salesman_b');

    const itemsRes = await fetch(`${baseUrl}/api/master/items?itemType=finished_good`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    const { items } = (await itemsRes.json()) as { items: Array<{ id: number; sku: string }> };
    const murukku = items.find((i) => i.sku === 'FG-MRK-200')!;

    const createRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        customerId: 1,
        lines: [{ productId: murukku.id, qty: 10, unit: 'packet' }],
      }),
    });
    assert.equal(createRes.status, 201);
    const { order } = (await createRes.json()) as { order: { id: number } };

    // Salesman A cannot approve own order
    const approveRes = await fetch(`${baseUrl}/api/orders/${order.id}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(approveRes.status, 403);

    // Salesman B cannot see Salesman A's order
    const listBRes = await fetch(`${baseUrl}/api/orders`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    const listB = (await listBRes.json()) as { orders: Array<{ id: number }> };
    assert.equal(listB.orders.length, 0);
  });
});
