PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS company_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  name TEXT NOT NULL,
  gstin TEXT NOT NULL,
  state_code TEXT NOT NULL,
  state_name TEXT NOT NULL,
  address TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  variance_tolerance_pct REAL NOT NULL DEFAULT 3.0,
  current_fy TEXT NOT NULL DEFAULT '2026-27',
  invoice_seq INTEGER NOT NULL DEFAULT 0,
  credit_note_seq INTEGER NOT NULL DEFAULT 0,
  purchase_seq INTEGER NOT NULL DEFAULT 0,
  run_seq INTEGER NOT NULL DEFAULT 0,
  order_seq INTEGER NOT NULL DEFAULT 0,
  payment_seq INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('salesman', 'admin', 'production', 'auditor', 'owner')),
  phone TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  customer_type TEXT NOT NULL CHECK (customer_type IN ('retailer', 'distributor')),
  gstin TEXT,
  state_code TEXT NOT NULL,
  state_name TEXT NOT NULL,
  address TEXT NOT NULL,
  phone TEXT,
  assigned_salesman_id INTEGER REFERENCES users(id),
  credit_limit_paisa INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS suppliers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  gstin TEXT,
  state_code TEXT NOT NULL,
  state_name TEXT NOT NULL,
  phone TEXT,
  address TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  name_ta TEXT,
  item_type TEXT NOT NULL CHECK (item_type IN ('raw_material', 'packaging', 'finished_good')),
  unit_family TEXT NOT NULL CHECK (unit_family IN ('mass', 'volume', 'count')),
  default_unit TEXT NOT NULL CHECK (default_unit IN ('kg', 'g', 'L', 'ml', 'piece', 'packet', 'carton')),
  pack_size_g INTEGER,
  packets_per_carton INTEGER,
  hsn_code TEXT NOT NULL DEFAULT '21069099',
  gst_rate_bps INTEGER NOT NULL DEFAULT 500,
  selling_price_paisa INTEGER NOT NULL DEFAULT 0,
  reorder_level_milli INTEGER NOT NULL DEFAULT 0,
  shelf_life_days INTEGER NOT NULL DEFAULT 90,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS boms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES items(id),
  name TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  expected_yield_milli INTEGER NOT NULL,
  yield_unit TEXT NOT NULL DEFAULT 'packet',
  base_dough_kg REAL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS bom_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bom_id INTEGER NOT NULL REFERENCES boms(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items(id),
  qty_milli INTEGER NOT NULL,
  input_unit TEXT NOT NULL,
  line_type TEXT NOT NULL CHECK (line_type IN ('raw_material', 'packaging')),
  notes TEXT
);

CREATE TABLE IF NOT EXISTS batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_code TEXT NOT NULL UNIQUE,
  item_id INTEGER NOT NULL REFERENCES items(id),
  source_type TEXT NOT NULL CHECK (source_type IN ('OPENING', 'PURCHASE', 'PRODUCTION')),
  source_id INTEGER,
  mfg_date TEXT NOT NULL,
  expiry_date TEXT NOT NULL,
  unit_cost_paisa INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Single source of truth for all inventory balances. Append-only.
CREATE TABLE IF NOT EXISTS stock_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL REFERENCES items(id),
  batch_id INTEGER REFERENCES batches(id),
  movement_type TEXT NOT NULL CHECK (movement_type IN (
    'OPENING_BALANCE',
    'PURCHASE_RECEIPT',
    'PRODUCTION_ISSUE',
    'PRODUCTION_SCRAP',
    'PRODUCTION_OUTPUT',
    'SALES_DISPATCH',
    'CREDIT_NOTE_RETURN',
    'ADJUSTMENT'
  )),
  qty_milli INTEGER NOT NULL,
  value_paisa INTEGER NOT NULL DEFAULT 0,
  source_type TEXT NOT NULL,
  source_id INTEGER NOT NULL,
  source_ref TEXT NOT NULL,
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_stock_ledger_item ON stock_ledger(item_id);
CREATE INDEX IF NOT EXISTS idx_stock_ledger_batch ON stock_ledger(batch_id);
CREATE INDEX IF NOT EXISTS idx_stock_ledger_created ON stock_ledger(created_at);

CREATE VIEW IF NOT EXISTS v_item_stock AS
SELECT
  i.id AS item_id,
  i.sku,
  i.name,
  i.item_type,
  i.unit_family,
  i.default_unit,
  i.packets_per_carton,
  i.reorder_level_milli,
  COALESCE(SUM(sl.qty_milli), 0) AS balance_milli,
  COALESCE(SUM(sl.value_paisa), 0) AS balance_value_paisa
FROM items i
LEFT JOIN stock_ledger sl ON sl.item_id = i.id
GROUP BY i.id;

CREATE VIEW IF NOT EXISTS v_batch_stock AS
SELECT
  b.id AS batch_id,
  b.batch_code,
  b.item_id,
  b.mfg_date,
  b.expiry_date,
  b.source_type,
  COALESCE(SUM(sl.qty_milli), 0) AS balance_milli
FROM batches b
LEFT JOIN stock_ledger sl ON sl.batch_id = b.id
GROUP BY b.id;

CREATE TABLE IF NOT EXISTS purchases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_no TEXT NOT NULL UNIQUE,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  supplier_invoice_no TEXT,
  purchase_date TEXT NOT NULL,
  subtotal_paisa INTEGER NOT NULL DEFAULT 0,
  gst_paisa INTEGER NOT NULL DEFAULT 0,
  total_paisa INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS purchase_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items(id),
  batch_id INTEGER REFERENCES batches(id),
  qty_milli INTEGER NOT NULL,
  input_unit TEXT NOT NULL,
  unit_rate_paisa INTEGER NOT NULL,
  gst_rate_bps INTEGER NOT NULL DEFAULT 0,
  gst_paisa INTEGER NOT NULL DEFAULT 0,
  line_total_paisa INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS production_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_no TEXT NOT NULL UNIQUE,
  bom_id INTEGER NOT NULL REFERENCES boms(id),
  product_id INTEGER NOT NULL REFERENCES items(id),
  batch_multiplier REAL NOT NULL DEFAULT 1.0,
  status TEXT NOT NULL CHECK (status IN ('IN_PROGRESS', 'COMPLETED')),
  planned_yield_milli INTEGER NOT NULL,
  actual_good_yield_milli INTEGER NOT NULL DEFAULT 0,
  damaged_pouches_milli INTEGER NOT NULL DEFAULT 0,
  cartons_used_milli INTEGER NOT NULL DEFAULT 0,
  yield_variance_pct REAL NOT NULL DEFAULT 0,
  yield_flagged INTEGER NOT NULL DEFAULT 0,
  material_cost_paisa INTEGER NOT NULL DEFAULT 0,
  packaging_cost_paisa INTEGER NOT NULL DEFAULT 0,
  overhead_cost_paisa INTEGER NOT NULL DEFAULT 0,
  total_cost_paisa INTEGER NOT NULL DEFAULT 0,
  cost_per_packet_paisa INTEGER NOT NULL DEFAULT 0,
  output_batch_id INTEGER REFERENCES batches(id),
  run_date TEXT NOT NULL,
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT,
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  updated_by INTEGER REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS production_run_consumptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES production_runs(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items(id),
  line_type TEXT NOT NULL CHECK (line_type IN ('raw_material', 'packaging')),
  planned_qty_milli INTEGER NOT NULL,
  actual_qty_milli INTEGER NOT NULL DEFAULT 0,
  scrap_qty_milli INTEGER NOT NULL DEFAULT 0,
  input_unit TEXT NOT NULL,
  variance_pct REAL NOT NULL DEFAULT 0,
  flagged INTEGER NOT NULL DEFAULT 0,
  cost_paisa INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS production_run_overheads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES production_runs(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('LABOUR', 'GAS_POWER', 'OTHER')),
  description TEXT NOT NULL,
  amount_paisa INTEGER NOT NULL,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sales_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no TEXT NOT NULL UNIQUE,
  client_offline_id TEXT UNIQUE,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  salesman_id INTEGER NOT NULL REFERENCES users(id),
  order_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('SUBMITTED', 'APPROVED', 'INVOICED', 'DISPATCHED', 'REJECTED', 'CANCELLED')),
  rejection_reason TEXT,
  notes TEXT,
  approved_by INTEGER REFERENCES users(id),
  approved_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sales_order_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES sales_orders(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES items(id),
  qty_milli INTEGER NOT NULL,
  input_unit TEXT NOT NULL,
  unit_price_paisa INTEGER NOT NULL,
  gst_rate_bps INTEGER NOT NULL,
  line_taxable_paisa INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_no TEXT NOT NULL UNIQUE,
  order_id INTEGER NOT NULL UNIQUE REFERENCES sales_orders(id),
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  invoice_date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  place_of_supply_state_code TEXT NOT NULL,
  place_of_supply_state_name TEXT NOT NULL,
  is_interstate INTEGER NOT NULL DEFAULT 0,
  taxable_paisa INTEGER NOT NULL,
  cgst_paisa INTEGER NOT NULL DEFAULT 0,
  sgst_paisa INTEGER NOT NULL DEFAULT 0,
  igst_paisa INTEGER NOT NULL DEFAULT 0,
  total_paisa INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('POSTED', 'DISPATCHED', 'CANCELLED')),
  dispatched_at TEXT,
  dispatched_by INTEGER REFERENCES users(id),
  irn_mock TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS invoice_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES items(id),
  hsn_code TEXT NOT NULL,
  qty_milli INTEGER NOT NULL,
  input_unit TEXT NOT NULL,
  unit_price_paisa INTEGER NOT NULL,
  gst_rate_bps INTEGER NOT NULL,
  taxable_paisa INTEGER NOT NULL,
  cgst_paisa INTEGER NOT NULL DEFAULT 0,
  sgst_paisa INTEGER NOT NULL DEFAULT 0,
  igst_paisa INTEGER NOT NULL DEFAULT 0,
  total_paisa INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS credit_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  credit_note_no TEXT NOT NULL UNIQUE,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  reason TEXT NOT NULL,
  restock_goods INTEGER NOT NULL DEFAULT 1,
  total_paisa INTEGER NOT NULL,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  receipt_no TEXT NOT NULL UNIQUE,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  invoice_id INTEGER REFERENCES invoices(id),
  payment_date TEXT NOT NULL,
  amount_paisa INTEGER NOT NULL CHECK (amount_paisa > 0),
  mode TEXT NOT NULL CHECK (mode IN ('CASH', 'UPI', 'NEFT', 'CHEQUE')),
  reference_no TEXT,
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS salesman_visits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  salesman_id INTEGER NOT NULL REFERENCES users(id),
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  visit_type TEXT NOT NULL CHECK (visit_type IN ('ORDER', 'FOLLOW_UP', 'COLLECTION')),
  latitude REAL,
  longitude REAL,
  notes TEXT,
  visited_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_user_id INTEGER REFERENCES users(id),
  actor_username TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id INTEGER,
  summary TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_invoices_customer ON invoices(customer_id);
CREATE INDEX IF NOT EXISTS idx_orders_salesman ON sales_orders(salesman_id);
