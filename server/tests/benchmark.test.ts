import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import type { DatabaseSync } from 'node:sqlite';
import { createDatabase } from '../src/db/connection.js';
import { seedBenchmarkMasterData } from '../src/db/seed.js';
import {
  recordPurchase,
  startProductionRun,
  completeProductionRun,
  addProductionOverheads,
  cloneBomToNewPackSize,
} from '../src/services/productionService.js';
import {
  createSalesOrder,
  checkOrderStockCoverage,
  approveOrderAndCreateInvoice,
  dispatchInvoice,
  cancelInvoiceWithCreditNote,
  recordPayment,
  InsufficientStockError,
} from '../src/services/salesService.js';
import {
  getStockReport,
  getGstSummaryReport,
  getCollectionsAndOutstandingReport,
} from '../src/services/reportsService.js';
import { getItemStock } from '../src/services/stock.js';

describe('NIT Trichy Mandatory Section 5 Benchmark End-to-End', () => {
  let db: DatabaseSync;

  const adminActor = { id: 3, username: 'admin', role: 'admin' };
  const prodActor = { id: 4, username: 'production', role: 'production' };
  const salesmanA = { id: 1, username: 'salesman_a', role: 'salesman' };
  const salesmanB = { id: 2, username: 'salesman_b', role: 'salesman' };

  beforeEach(() => {
    db = createDatabase(':memory:');
    seedBenchmarkMasterData(db, '2026-11-27');
  });

  afterEach(() => {
    db.close();
  });

  it('executes Steps 1–9 and matches every Section 5 Benchmark check exactly', () => {
    const flour = db.prepare(`SELECT id FROM items WHERE sku = 'RM-FLR'`).get() as { id: number };
    const oil = db.prepare(`SELECT id FROM items WHERE sku = 'RM-OIL'`).get() as { id: number };
    const spice = db.prepare(`SELECT id FROM items WHERE sku = 'RM-SPC'`).get() as { id: number };
    const pouch200 = db.prepare(`SELECT id FROM items WHERE sku = 'PK-PCH-200'`).get() as { id: number };
    const carton20 = db.prepare(`SELECT id FROM items WHERE sku = 'PK-CTN-20'`).get() as { id: number };
    const murukku = db.prepare(`SELECT id FROM items WHERE sku = 'FG-MRK-200'`).get() as { id: number };
    const murukkuBom = db.prepare(`SELECT id FROM boms WHERE product_id = ?`).get(murukku.id) as { id: number };
    const supplier = db.prepare(`SELECT id FROM suppliers WHERE name = 'Cauvery Agro Mills'`).get() as { id: number };
    const retailerA = db.prepare(`SELECT id FROM customers WHERE name = 'Retailer A'`).get() as { id: number };
    const distributorB = db.prepare(`SELECT id FROM customers WHERE name = 'Distributor B'`).get() as { id: number };

    // Step 1: Record a purchase of 60 kg flour at ₹45/kg
    recordPurchase(db, prodActor, {
      supplierId: supplier.id,
      supplierInvoiceNo: 'CAM-2026-088',
      purchaseDate: '2026-11-27',
      lines: [{ itemId: flour.id, qty: 60, unit: 'kg', unitRatePaisa: 4500 }],
    });
    assert.equal(getItemStock(db, flour.id).balance_milli, 160_000_000); // 160 kg

    // Step 2: Start one production run of Murukku 200 g (40 kg flour, 10.5 L oil, 1.2 kg spice mix)
    const startedRun = startProductionRun(db, prodActor, {
      bomId: murukkuBom.id,
      batchMultiplier: 1,
      runDate: '2026-11-27',
      rawIssues: [
        { itemId: flour.id, actualQty: 40, unit: 'kg' },
        { itemId: oil.id, actualQty: 10.5, unit: 'L' },
        { itemId: spice.id, actualQty: 1.2, unit: 'kg' },
      ],
    }) as any;

    const oilCons = startedRun.consumptions.find((c: any) => c.item_id === oil.id);
    assert.equal(oilCons.variance_pct, 5);
    assert.equal(oilCons.flagged, 1);

    // Step 3: Record actual output of 188 good packets, 6 pouches damaged, 9 cartons used
    const completedRun = completeProductionRun(db, prodActor, startedRun.id, {
      actualGoodPackets: 188,
      damagedPouches: 6,
      cartonsUsed: 9,
    }) as any;

    assert.equal(completedRun.yield_variance_pct, -6);
    assert.equal(completedRun.yield_flagged, 1);

    // Verify raw, packaging, and FG balances after production run
    assert.equal(getItemStock(db, flour.id).balance_milli, 120_000_000); // 120 kg (100 + 60 - 40)
    assert.equal(getItemStock(db, oil.id).balance_milli, 19_500_000); // 19.5 L (30 - 10.5)
    assert.equal(getItemStock(db, spice.id).balance_milli, 3_800_000); // 3.8 kg (5 - 1.2)
    assert.equal(getItemStock(db, pouch200.id).balance_milli, 306_000); // 306 pcs (500 - 188 - 6)
    assert.equal(getItemStock(db, carton20.id).balance_milli, 21_000); // 21 pcs (30 - 9)
    assert.equal(getItemStock(db, murukku.id).balance_milli, 238_000); // 238 packets (50 + 188)

    // Step 4: Salesman A places an order for Retailer A (Tamil Nadu): 150 packets
    const orderA = createSalesOrder(db, salesmanA, {
      customerId: retailerA.id,
      orderDate: '2026-11-27',
      clientOfflineId: 'offline-uuid-retailer-a',
      lines: [{ productId: murukku.id, qty: 150, unit: 'packet' }],
    }) as any;

    // Verify offline idempotency (duplicate sync returns same order)
    const dupOrderA = createSalesOrder(db, salesmanA, {
      customerId: retailerA.id,
      orderDate: '2026-11-27',
      clientOfflineId: 'offline-uuid-retailer-a',
      lines: [{ productId: murukku.id, qty: 150, unit: 'packet' }],
    }) as any;
    assert.equal(dupOrderA.id, orderA.id);

    // Step 5: Admin approves it, raises GST invoice (CGST + SGST) and records dispatch
    const invA = approveOrderAndCreateInvoice(db, adminActor, orderA.id, {
      invoiceDate: '2026-11-27',
    }) as any;
    assert.equal(invA.is_interstate, 0);
    assert.equal(invA.taxable_paisa, 750_000); // ₹7,500.00
    assert.equal(invA.cgst_paisa, 18_750); // ₹187.50
    assert.equal(invA.sgst_paisa, 18_750); // ₹187.50
    assert.equal(invA.igst_paisa, 0);
    assert.equal(invA.total_paisa, 787_500); // ₹7,875.00

    dispatchInvoice(db, adminActor, invA.id);
    assert.equal(getItemStock(db, murukku.id).balance_milli, 88_000); // 88 packets (238 - 150)

    // Step 6: Salesman B places order for Distributor B (Karnataka): 120 packets
    const orderB = createSalesOrder(db, salesmanB, {
      customerId: distributorB.id,
      orderDate: '2026-11-27',
      lines: [{ productId: murukku.id, qty: 120, unit: 'packet' }],
    }) as any;

    const coverageB = checkOrderStockCoverage(db, orderB.id);
    assert.equal(coverageB.allSufficient, false);
    assert.equal(coverageB.lines[0].availablePackets, 88);
    assert.equal(coverageB.lines[0].orderedPackets, 120);
    assert.equal(coverageB.lines[0].shortagePackets, 32); // Shortage of 32 packets flagged
    assert.equal(coverageB.taxRegime, 'IGST');
    assert.equal(coverageB.taxPreview.igstPaisa, 30_000); // ₹300 IGST if invoiced

    assert.throws(
      () => approveOrderAndCreateInvoice(db, adminActor, orderB.id),
      InsufficientStockError
    );

    // Step 7: Record a payment of ₹4,000 from Retailer A
    recordPayment(db, adminActor, {
      customerId: retailerA.id,
      invoiceId: invA.id,
      paymentDate: '2026-11-27',
      amountPaisa: 400_000,
      mode: 'UPI',
      referenceNo: 'UPI-63319901',
    });

    const coll = getCollectionsAndOutstandingReport(db, { toDate: '2026-11-27' });
    const retAOut = coll.outstandingByCustomer.find((c) => c.customerName === 'Retailer A');
    assert.equal(retAOut?.outstandingPaisa, 387_500); // ₹3,875.00

    // Step 8: Add labour ₹1,200 and gas/power ₹600 for the run, verify cost per packet
    const costedRun = addProductionOverheads(db, prodActor, startedRun.id, [
      { category: 'LABOUR', description: 'Batch frying & packing labour', amountPaisa: 120_000 },
      { category: 'GAS_POWER', description: 'LPG & electricity', amountPaisa: 60_000 },
    ]) as any;

    assert.equal(costedRun.material_cost_paisa, 343_500); // ₹3,435.00
    assert.equal(costedRun.packaging_cost_paisa, 62_000); // ₹620.00
    assert.equal(costedRun.overhead_cost_paisa, 180_000); // ₹1,800.00
    assert.equal(costedRun.total_cost_paisa, 585_500); // ₹5,855.00
    assert.equal(costedRun.cost_per_packet_paisa, 3114); // ₹31.14 per packet

    // Step 9: Generate monthly reports & verify stock ledger reconciliation
    const stockRep = getStockReport(db, { fromDate: '2026-11-01', toDate: '2026-11-30' }) as any;
    const flourRow = stockRep.summary.find((r: any) => r.sku === 'RM-FLR');
    assert.equal(flourRow.opening_milli + flourRow.receipts_milli - flourRow.issues_milli + flourRow.adjustments_milli, flourRow.closing_milli);
    assert.equal(flourRow.closing_milli, 120_000_000);

    const gstRep = getGstSummaryReport(db, { fromDate: '2026-11-01', toDate: '2026-11-30' }) as any;
    assert.equal(gstRep.gstr3b.total_taxable_paisa, 750_000);
    assert.equal(gstRep.gstr3b.total_cgst_paisa, 18_750);
    assert.equal(gstRep.gstr3b.total_sgst_paisa, 18_750);
  });

  it('supports Credit Note cancellation without deleting posted invoice and restocks FG', () => {
    const murukku = db.prepare(`SELECT id FROM items WHERE sku = 'FG-MRK-200'`).get() as { id: number };
    const retailerA = db.prepare(`SELECT id FROM customers WHERE name = 'Retailer A'`).get() as { id: number };

    const ord = createSalesOrder(db, salesmanA, {
      customerId: retailerA.id,
      orderDate: '2026-11-27',
      lines: [{ productId: murukku.id, qty: 20, unit: 'packet' }],
    }) as any;
    const inv = approveOrderAndCreateInvoice(db, adminActor, ord.id) as any;
    dispatchInvoice(db, adminActor, inv.id);
    assert.equal(getItemStock(db, murukku.id).balance_milli, 30_000); // 50 - 20 = 30

    cancelInvoiceWithCreditNote(db, adminActor, inv.id, 'Customer returned damaged carton', true);
    const invAfter = db.prepare('SELECT status FROM invoices WHERE id = ?').get(inv.id) as { status: string };
    assert.equal(invAfter.status, 'CANCELLED');
    assert.equal(getItemStock(db, murukku.id).balance_milli, 50_000); // Restocked to 50
  });

  it('clones Murukku 200 g BOM to a 500 g pack size sharing the same dough recipe', () => {
    const murukku200 = db.prepare(`SELECT id FROM items WHERE sku = 'FG-MRK-200'`).get() as { id: number };
    const murukkuBom = db.prepare(`SELECT id FROM boms WHERE product_id = ?`).get(murukku200.id) as { id: number };

    const mrk500Id = Number(
      db
        .prepare(
          `INSERT INTO items (sku, name, item_type, unit_family, default_unit, pack_size_g, packets_per_carton, hsn_code, gst_rate_bps, selling_price_paisa)
           VALUES ('FG-MRK-500', 'Murukku 500 g', 'finished_good', 'count', 'packet', 500, 10, '21069099', 500, 12000)`
        )
        .run().lastInsertRowid
    );

    const cloned = cloneBomToNewPackSize(db, prodActor, {
      sourceBomId: murukkuBom.id,
      targetProductId: mrk500Id,
    }) as { expected_yield_milli: number };

    // 40 kg dough -> 200 * 200g = 80 * 500g packets!
    assert.equal(cloned.expected_yield_milli, 80_000);
  });
});
