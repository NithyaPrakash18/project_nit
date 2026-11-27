import type { DatabaseSync } from 'node:sqlite';
import bcrypt from 'bcryptjs';
import { getDb, withTransaction } from './connection.js';
import { toMilliBase } from '../domain/units.js';
import { appendStockLedger } from '../services/stock.js';

function addDaysIso(baseDate: string, days: number): string {
  const d = new Date(`${baseDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function clearAllData(db: DatabaseSync): void {
  db.exec(`
    PRAGMA foreign_keys = OFF;
    DELETE FROM audit_logs;
    DELETE FROM salesman_visits;
    DELETE FROM payments;
    DELETE FROM credit_notes;
    DELETE FROM invoice_lines;
    DELETE FROM invoices;
    DELETE FROM sales_order_lines;
    DELETE FROM sales_orders;
    DELETE FROM production_run_overheads;
    DELETE FROM production_run_consumptions;
    DELETE FROM production_runs;
    DELETE FROM purchase_lines;
    DELETE FROM purchases;
    DELETE FROM stock_ledger;
    DELETE FROM batches;
    DELETE FROM bom_lines;
    DELETE FROM boms;
    DELETE FROM items;
    DELETE FROM suppliers;
    DELETE FROM customers;
    DELETE FROM users;
    DELETE FROM company_settings;
    DELETE FROM sqlite_sequence;
    PRAGMA foreign_keys = ON;
  `);
}

export function seedBenchmarkMasterData(db: DatabaseSync, today?: string): void {
  const refDate = today ?? new Date().toISOString().slice(0, 10);
  const passwordHash = bcrypt.hashSync('demo123', 10);

  withTransaction(db, () => {
    clearAllData(db);

    db.prepare(
      `INSERT INTO company_settings
        (id, name, gstin, state_code, state_name, address, phone, email, variance_tolerance_pct, current_fy)
       VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'Cauvery Crunch Snacks Pvt. Ltd.',
      '33AABCC4123F1Z5',
      '33',
      'Tamil Nadu',
      'Plot 14, SIDCO Industrial Estate, Thuvakudi, Tiruchirappalli - 620015, Tamil Nadu',
      '+91 431 250 4422',
      'accounts@cauverycrunch.in',
      3.0,
      '2026-27'
    );

    const insertUser = db.prepare(
      `INSERT INTO users (username, password_hash, full_name, role, phone) VALUES (?, ?, ?, ?, ?)`
    );
    const salesmanAId = Number(
      insertUser.run('salesman_a', passwordHash, 'Arun Kumar (Salesman A)', 'salesman', '9842100001').lastInsertRowid
    );
    const salesmanBId = Number(
      insertUser.run('salesman_b', passwordHash, 'Bala Murugan (Salesman B)', 'salesman', '9842100002').lastInsertRowid
    );
    const adminId = Number(
      insertUser.run('admin', passwordHash, 'Priya Lakshmi (Factory Admin)', 'admin', '9842100003').lastInsertRowid
    );
    insertUser.run('production', passwordHash, 'Senthil Nathan (Production Supervisor)', 'production', '9842100004');
    insertUser.run('auditor', passwordHash, 'CA Ramesh Iyer (External Auditor)', 'auditor', '9842100005');
    insertUser.run('owner', passwordHash, 'Meenakshi Sundaram (Factory Owner)', 'owner', '9842100006');

    const insertCustomer = db.prepare(
      `INSERT INTO customers (name, customer_type, gstin, state_code, state_name, address, phone, assigned_salesman_id, credit_limit_paisa)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insertCustomer.run(
      'Retailer A',
      'retailer',
      '33AAACR5055K1Z7',
      '33',
      'Tamil Nadu',
      '42 Big Bazaar Street, Tiruchirappalli - 620008, Tamil Nadu',
      '9894011111',
      salesmanAId,
      5000000
    );
    insertCustomer.run(
      'Distributor B',
      'distributor',
      '29AAACD8812M1Z2',
      '29',
      'Karnataka',
      '18 APMC Market Yard, Yeshwanthpur, Bengaluru - 560022, Karnataka',
      '9845022222',
      salesmanBId,
      20000000
    );
    insertCustomer.run(
      'Madurai Super Mart',
      'retailer',
      '33AABCM9911Q1Z1',
      '33',
      'Tamil Nadu',
      '105 West Masi Street, Madurai - 625001, Tamil Nadu',
      '9843033333',
      salesmanAId,
      7500000
    );

    const insertSupplier = db.prepare(
      `INSERT INTO suppliers (name, gstin, state_code, state_name, phone, address) VALUES (?, ?, ?, ?, ?, ?)`
    );
    insertSupplier.run(
      'Cauvery Agro Mills',
      '33AAACC7721L1Z4',
      '33',
      'Tamil Nadu',
      '9443144444',
      'Thanjavur Main Road, Kumbakonam, Tamil Nadu'
    );
    insertSupplier.run(
      'Trichy PolyPack Industries',
      '33AAACT6610N1Z8',
      '33',
      'Tamil Nadu',
      '9443255555',
      'Ariyamangalam Industrial Area, Tiruchirappalli, Tamil Nadu'
    );

    const insertItem = db.prepare(
      `INSERT INTO items
        (sku, name, name_ta, item_type, unit_family, default_unit, pack_size_g, packets_per_carton, hsn_code, gst_rate_bps, selling_price_paisa, reorder_level_milli, shelf_life_days)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const flourId = Number(
      insertItem.run(
        'RM-FLR',
        'Flour',
        'அரிசி & உளுந்து மாவு',
        'raw_material',
        'mass',
        'kg',
        null,
        null,
        '11029090',
        0,
        0,
        toMilliBase(50, 'kg', 'mass'),
        120
      ).lastInsertRowid
    );

    const oilId = Number(
      insertItem.run(
        'RM-OIL',
        'Cooking oil',
        'சமையல் எண்ணெய்',
        'raw_material',
        'volume',
        'L',
        null,
        null,
        '15121910',
        500,
        0,
        toMilliBase(15, 'L', 'volume'),
        180
      ).lastInsertRowid
    );

    const spiceId = Number(
      insertItem.run(
        'RM-SPC',
        'Salt and spice mix',
        'உப்பு & மசாலா கலவை',
        'raw_material',
        'mass',
        'kg',
        null,
        null,
        '09109100',
        500,
        0,
        toMilliBase(2, 'kg', 'mass'),
        180
      ).lastInsertRowid
    );

    const pouch200Id = Number(
      insertItem.run(
        'PK-PCH-200',
        '200 g pouch',
        '200 கிராம் பவுச்',
        'packaging',
        'count',
        'piece',
        null,
        null,
        '39232100',
        1800,
        0,
        toMilliBase(200, 'piece', 'count'),
        365
      ).lastInsertRowid
    );

    const carton20Id = Number(
      insertItem.run(
        'PK-CTN-20',
        'Carton (holds 20 packets)',
        'அட்டைப்பெட்டி (20 பாக்கெட்)',
        'packaging',
        'count',
        'piece',
        null,
        null,
        '48191010',
        1800,
        0,
        toMilliBase(15, 'piece', 'count'),
        365
      ).lastInsertRowid
    );

    const murukku200Id = Number(
      insertItem.run(
        'FG-MRK-200',
        'Murukku 200 g',
        'முறுக்கு 200 கிராம்',
        'finished_good',
        'count',
        'packet',
        200,
        20,
        '21069099',
        500,
        5000, // ₹50.00 before tax
        toMilliBase(60, 'packet', 'count'),
        60
      ).lastInsertRowid
    );

    // Additional product & packaging to showcase multi-SKU support without touching Murukku 200 g numbers
    const pouch250Id = Number(
      insertItem.run(
        'PK-PCH-250',
        '250 g pouch',
        '250 கிராம் பவுச்',
        'packaging',
        'count',
        'piece',
        null,
        null,
        '39232100',
        1800,
        0,
        toMilliBase(100, 'piece', 'count'),
        365
      ).lastInsertRowid
    );

    const mixture250Id = Number(
      insertItem.run(
        'FG-MIX-250',
        'Madras Mixture 250 g',
        'மதராஸ் மிக்சர் 250 கிராம்',
        'finished_good',
        'count',
        'packet',
        250,
        20,
        '21069099',
        500,
        6500, // ₹65.00 before tax
        toMilliBase(40, 'packet', 'count'),
        60
      ).lastInsertRowid
    );

    // BOM for Murukku 200 g (1 batch = 200 packets expected)
    const murukkuBomId = Number(
      db
        .prepare(
          `INSERT INTO boms (product_id, name, version, expected_yield_milli, yield_unit, base_dough_kg, is_active)
           VALUES (?, ?, 1, ?, 'packet', 40, 1)`
        )
        .run(murukku200Id, 'Standard Murukku 200 g Batch', toMilliBase(200, 'packet', 'count'))
        .lastInsertRowid
    );

    const insertBomLine = db.prepare(
      `INSERT INTO bom_lines (bom_id, item_id, qty_milli, input_unit, line_type, notes) VALUES (?, ?, ?, ?, ?, ?)`
    );
    insertBomLine.run(murukkuBomId, flourId, toMilliBase(40, 'kg', 'mass'), 'kg', 'raw_material', 'Base rice & urad flour');
    insertBomLine.run(murukkuBomId, oilId, toMilliBase(10, 'L', 'volume'), 'L', 'raw_material', 'Frying oil');
    insertBomLine.run(murukkuBomId, spiceId, toMilliBase(1.2, 'kg', 'mass'), 'kg', 'raw_material', 'Salt, cumin, asafoetida mix');
    insertBomLine.run(murukkuBomId, pouch200Id, toMilliBase(200, 'piece', 'count'), 'piece', 'packaging', '1 pouch per packet');
    insertBomLine.run(murukkuBomId, carton20Id, toMilliBase(10, 'piece', 'count'), 'piece', 'packaging', '1 carton per 20 packets');

    // BOM for Madras Mixture 250 g (1 batch = 160 packets expected)
    const mixtureBomId = Number(
      db
        .prepare(
          `INSERT INTO boms (product_id, name, version, expected_yield_milli, yield_unit, base_dough_kg, is_active)
           VALUES (?, ?, 1, ?, 'packet', 40, 1)`
        )
        .run(mixture250Id, 'Madras Mixture 250 g Batch', toMilliBase(160, 'packet', 'count'))
        .lastInsertRowid
    );
    insertBomLine.run(mixtureBomId, flourId, toMilliBase(32, 'kg', 'mass'), 'kg', 'raw_material', 'Besan & rice flour');
    insertBomLine.run(mixtureBomId, oilId, toMilliBase(11, 'L', 'volume'), 'L', 'raw_material', 'Frying oil');
    insertBomLine.run(mixtureBomId, spiceId, toMilliBase(1.5, 'kg', 'mass'), 'kg', 'raw_material', 'Chilli & curry leaf spice');
    insertBomLine.run(mixtureBomId, pouch250Id, toMilliBase(160, 'piece', 'count'), 'piece', 'packaging', '1 pouch per packet');
    insertBomLine.run(mixtureBomId, carton20Id, toMilliBase(8, 'piece', 'count'), 'piece', 'packaging', '1 carton per 20 packets');

    // Opening Stock Batches & Ledger Entries (Section 5 exact opening balances)
    const insertBatch = db.prepare(
      `INSERT INTO batches (batch_code, item_id, source_type, source_id, mfg_date, expiry_date, unit_cost_paisa)
       VALUES (?, ?, 'OPENING', 0, ?, ?, ?)`
    );

    const openEntries: Array<{
      code: string;
      itemId: number;
      qtyMilli: number;
      valuePaisa: number;
      unitCostPaisa: number;
      mfgDaysOffset: number;
      expDaysOffset: number;
      note: string;
    }> = [
      {
        code: 'OP-FLR-01',
        itemId: flourId,
        qtyMilli: toMilliBase(100, 'kg', 'mass'),
        valuePaisa: 100 * 4200, // ₹4,200.00
        unitCostPaisa: 4200,
        mfgDaysOffset: -15,
        expDaysOffset: 105,
        note: 'Opening stock: 100 kg Flour @ ₹42/kg',
      },
      {
        code: 'OP-OIL-01',
        itemId: oilId,
        qtyMilli: toMilliBase(30, 'L', 'volume'),
        valuePaisa: 30 * 14000, // ₹4,200.00
        unitCostPaisa: 14000,
        mfgDaysOffset: -20,
        expDaysOffset: 160,
        note: 'Opening stock: 30 L Cooking oil @ ₹140/L',
      },
      {
        code: 'OP-SPC-01',
        itemId: spiceId,
        qtyMilli: toMilliBase(5, 'kg', 'mass'),
        valuePaisa: 5 * 20000, // ₹1,000.00
        unitCostPaisa: 20000,
        mfgDaysOffset: -15,
        expDaysOffset: 165,
        note: 'Opening stock: 5 kg Salt and spice mix @ ₹200/kg',
      },
      {
        code: 'OP-PCH200-01',
        itemId: pouch200Id,
        qtyMilli: toMilliBase(500, 'piece', 'count'),
        valuePaisa: 500 * 250, // ₹1,250.00
        unitCostPaisa: 250,
        mfgDaysOffset: -30,
        expDaysOffset: 335,
        note: 'Opening stock: 500 pcs 200 g pouches @ ₹2.50/pc',
      },
      {
        code: 'OP-CTN20-01',
        itemId: carton20Id,
        qtyMilli: toMilliBase(30, 'piece', 'count'),
        valuePaisa: 30 * 1500, // ₹450.00
        unitCostPaisa: 1500,
        mfgDaysOffset: -30,
        expDaysOffset: 335,
        note: 'Opening stock: 30 pcs Cartons @ ₹15/pc',
      },
      {
        code: 'OP-MRK200-01',
        itemId: murukku200Id,
        qtyMilli: toMilliBase(50, 'packet', 'count'),
        valuePaisa: 50 * 3000, // ₹1,500.00 estimated opening FG cost
        unitCostPaisa: 3000,
        mfgDaysOffset: -5,
        expDaysOffset: 55,
        note: 'Opening stock: 50 packets Murukku 200 g',
      },
      {
        code: 'OP-PCH250-01',
        itemId: pouch250Id,
        qtyMilli: toMilliBase(200, 'piece', 'count'),
        valuePaisa: 200 * 300,
        unitCostPaisa: 300,
        mfgDaysOffset: -20,
        expDaysOffset: 345,
        note: 'Opening stock: 200 pcs 250 g pouches @ ₹3.00/pc',
      },
    ];

    for (const entry of openEntries) {
      const mfg = addDaysIso(refDate, entry.mfgDaysOffset);
      const exp = addDaysIso(refDate, entry.expDaysOffset);
      const batchId = Number(
        insertBatch.run(entry.code, entry.itemId, mfg, exp, entry.unitCostPaisa).lastInsertRowid
      );
      appendStockLedger(db, {
        itemId: entry.itemId,
        batchId,
        movementType: 'OPENING_BALANCE',
        qtyMilli: entry.qtyMilli,
        valuePaisa: entry.valuePaisa,
        sourceType: 'OPENING',
        sourceId: 0,
        sourceRef: 'OPENING-FY26-27',
        notes: entry.note,
        createdBy: adminId,
      });
    }
  });
}

// Run when invoked directly (`npm run seed`)
const isMain = process.argv[1] && process.argv[1].endsWith('seed.ts');
if (isMain) {
  const db = getDb();
  seedBenchmarkMasterData(db);
  console.log('Seeded Section 5 Benchmark Master Data into SQLite database.');
}
