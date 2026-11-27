import { Router } from 'express';
import { z } from 'zod';
import { getDb, withTransaction } from '../db/connection.js';
import { seedBenchmarkMasterData } from '../db/seed.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { toMilliBase, type UnitFamily, type UnitName } from '../domain/units.js';
import { logAudit } from '../services/audit.js';
import { cloneBomToNewPackSize } from '../services/productionService.js';

export const masterRouter = Router();
masterRouter.use(requireAuth);

masterRouter.get('/company', (_req, res) => {
  const db = getDb();
  const company = db.prepare('SELECT * FROM company_settings WHERE id = 1').get();
  res.json({ company });
});

masterRouter.get('/items', (req, res) => {
  const db = getDb();
  const itemType = typeof req.query.itemType === 'string' ? req.query.itemType : null;
  const rows = itemType
    ? db
        .prepare(
          `SELECT i.*, COALESCE(vs.balance_milli, 0) AS balance_milli, COALESCE(vs.balance_value_paisa, 0) AS balance_value_paisa
           FROM items i LEFT JOIN v_item_stock vs ON vs.item_id = i.id
           WHERE i.item_type = ? ORDER BY i.id ASC`
        )
        .all(itemType)
    : db
        .prepare(
          `SELECT i.*, COALESCE(vs.balance_milli, 0) AS balance_milli, COALESCE(vs.balance_value_paisa, 0) AS balance_value_paisa
           FROM items i LEFT JOIN v_item_stock vs ON vs.item_id = i.id
           ORDER BY i.item_type ASC, i.id ASC`
        )
        .all();
  res.json({ items: rows });
});

const createItemSchema = z.object({
  sku: z.string().min(2),
  name: z.string().min(2),
  nameTa: z.string().optional(),
  itemType: z.enum(['raw_material', 'packaging', 'finished_good']),
  unitFamily: z.enum(['mass', 'volume', 'count']),
  defaultUnit: z.enum(['kg', 'g', 'L', 'ml', 'piece', 'packet', 'carton']),
  packSizeG: z.number().int().positive().nullable().optional(),
  packetsPerCarton: z.number().int().positive().nullable().optional(),
  hsnCode: z.string().default('21069099'),
  gstRateBps: z.number().int().min(0).default(500),
  sellingPricePaisa: z.number().int().min(0).default(0),
  reorderLevel: z.number().min(0).default(0),
  shelfLifeDays: z.number().int().positive().default(90),
});

masterRouter.post('/items', requireRole('admin', 'production'), (req, res) => {
  const parsed = createItemSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const d = parsed.data;
  const db = getDb();
  const reorderMilli = toMilliBase(
    d.reorderLevel,
    d.defaultUnit as UnitName,
    d.unitFamily as UnitFamily,
    d.packetsPerCarton
  );
  const result = db
    .prepare(
      `INSERT INTO items
        (sku, name, name_ta, item_type, unit_family, default_unit, pack_size_g, packets_per_carton, hsn_code, gst_rate_bps, selling_price_paisa, reorder_level_milli, shelf_life_days)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      d.sku,
      d.name,
      d.nameTa ?? null,
      d.itemType,
      d.unitFamily,
      d.defaultUnit,
      d.packSizeG ?? null,
      d.packetsPerCarton ?? null,
      d.hsnCode,
      d.gstRateBps,
      d.sellingPricePaisa,
      reorderMilli,
      d.shelfLifeDays
    );
  const created = db.prepare('SELECT * FROM items WHERE id = ?').get(Number(result.lastInsertRowid));
  logAudit(db, req.user!, {
    action: 'ITEM_CREATED',
    entityType: 'item',
    entityId: Number(result.lastInsertRowid),
    summary: `Created item ${d.sku} (${d.name})`,
    after: created,
  });
  res.status(201).json({ item: created });
});

masterRouter.get('/customers', (req, res) => {
  const db = getDb();
  const customers = db
    .prepare(
      `SELECT c.*, u.full_name AS assigned_salesman_name
       FROM customers c
       LEFT JOIN users u ON u.id = c.assigned_salesman_id
       ORDER BY c.id ASC`
    )
    .all();
  res.json({ customers });
});

const createCustomerSchema = z.object({
  name: z.string().min(2),
  customerType: z.enum(['retailer', 'distributor']),
  gstin: z.string().optional(),
  stateCode: z.string().length(2),
  stateName: z.string().min(2),
  address: z.string().min(3),
  phone: z.string().optional(),
  assignedSalesmanId: z.number().int().positive().nullable().optional(),
});

masterRouter.post('/customers', requireRole('admin'), (req, res) => {
  const parsed = createCustomerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const d = parsed.data;
  const db = getDb();
  const r = db
    .prepare(
      `INSERT INTO customers (name, customer_type, gstin, state_code, state_name, address, phone, assigned_salesman_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      d.name,
      d.customerType,
      d.gstin ?? null,
      d.stateCode,
      d.stateName,
      d.address,
      d.phone ?? null,
      d.assignedSalesmanId ?? null
    );
  const created = db.prepare('SELECT * FROM customers WHERE id = ?').get(Number(r.lastInsertRowid));
  logAudit(db, req.user!, {
    action: 'CUSTOMER_CREATED',
    entityType: 'customer',
    entityId: Number(r.lastInsertRowid),
    summary: `Created customer ${d.name} (${d.stateName})`,
    after: created,
  });
  res.status(201).json({ customer: created });
});

masterRouter.get('/suppliers', (_req, res) => {
  const db = getDb();
  const suppliers = db.prepare('SELECT * FROM suppliers ORDER BY id ASC').all();
  res.json({ suppliers });
});

masterRouter.get('/boms', (_req, res) => {
  const db = getDb();
  const boms = db
    .prepare(
      `SELECT b.*, i.sku AS product_sku, i.name AS product_name, i.name_ta AS product_name_ta, i.pack_size_g, i.packets_per_carton
       FROM boms b
       JOIN items i ON i.id = b.product_id
       ORDER BY b.id ASC`
    )
    .all() as Array<Record<string, unknown> & { id: number }>;

  const lineStmt = db.prepare(
    `SELECT bl.*, i.sku, i.name AS item_name, i.name_ta AS item_name_ta, i.unit_family, i.default_unit,
            COALESCE(vs.balance_milli, 0) AS current_stock_milli
     FROM bom_lines bl
     JOIN items i ON i.id = bl.item_id
     LEFT JOIN v_item_stock vs ON vs.item_id = i.id
     WHERE bl.bom_id = ?
     ORDER BY bl.line_type ASC, bl.id ASC`
  );

  const enriched = boms.map((b) => ({
    ...b,
    lines: lineStmt.all(b.id),
  }));
  res.json({ boms: enriched });
});

const createBomSchema = z.object({
  productId: z.number().int().positive(),
  name: z.string().min(2),
  expectedYieldPackets: z.number().positive(),
  baseDoughKg: z.number().positive().optional(),
  lines: z.array(
    z.object({
      itemId: z.number().int().positive(),
      qty: z.number().positive(),
      unit: z.enum(['kg', 'g', 'L', 'ml', 'piece', 'packet', 'carton']),
      lineType: z.enum(['raw_material', 'packaging']),
      notes: z.string().optional(),
    })
  ),
});

masterRouter.post('/boms', requireRole('admin', 'production'), (req, res) => {
  const parsed = createBomSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const db = getDb();
  const d = parsed.data;
  const bom = withTransaction(db, () => {
    const bomId = Number(
      db
        .prepare(
          `INSERT INTO boms (product_id, name, version, expected_yield_milli, yield_unit, base_dough_kg, is_active)
           VALUES (?, ?, 1, ?, 'packet', ?, 1)`
        )
        .run(
          d.productId,
          d.name,
          toMilliBase(d.expectedYieldPackets, 'packet', 'count'),
          d.baseDoughKg ?? null
        ).lastInsertRowid
    );
    const insLine = db.prepare(
      `INSERT INTO bom_lines (bom_id, item_id, qty_milli, input_unit, line_type, notes) VALUES (?, ?, ?, ?, ?, ?)`
    );
    for (const l of d.lines) {
      const item = db.prepare('SELECT unit_family, packets_per_carton FROM items WHERE id = ?').get(l.itemId) as {
        unit_family: UnitFamily;
        packets_per_carton: number | null;
      };
      insLine.run(
        bomId,
        l.itemId,
        toMilliBase(l.qty, l.unit, item.unit_family, item.packets_per_carton),
        l.unit,
        l.lineType,
        l.notes ?? null
      );
    }
    logAudit(db, req.user!, {
      action: 'BOM_CREATED',
      entityType: 'bom',
      entityId: bomId,
      summary: `Created BOM "${d.name}"`,
    });
    return db.prepare('SELECT * FROM boms WHERE id = ?').get(bomId);
  });
  res.status(201).json({ bom });
});

masterRouter.post('/boms/:id/clone-pack', requireRole('admin', 'production'), (req, res) => {
  const schema = z.object({
    targetProductId: z.number().int().positive(),
    targetPouchItemId: z.number().int().positive().optional(),
    newName: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const db = getDb();
  const cloned = cloneBomToNewPackSize(db, req.user!, {
    sourceBomId: Number(req.params.id),
    ...parsed.data,
  });
  res.status(201).json({ bom: cloned });
});

// Allows evaluators/demoers to reset cleanly to Section 5 Benchmark initial state
masterRouter.post('/reset-benchmark', requireRole('admin', 'owner'), (req, res) => {
  const db = getDb();
  seedBenchmarkMasterData(db);
  logAudit(db, req.user!, {
    action: 'BENCHMARK_RESET',
    entityType: 'system',
    summary: 'Reset database to Section 5 Benchmark Master Data',
  });
  res.json({ ok: true, message: 'Reset to Section 5 Benchmark Master Data' });
});
