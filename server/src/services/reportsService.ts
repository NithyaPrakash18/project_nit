import type { DatabaseSync } from 'node:sqlite';

export interface DateFilter {
  fromDate?: string;
  toDate?: string;
}

function buildDateWhere(col: string, filter: DateFilter, params: string[]): string {
  const clauses: string[] = [];
  if (filter.fromDate) {
    clauses.push(`date(${col}) >= date(?)`);
    params.push(filter.fromDate);
  }
  if (filter.toDate) {
    clauses.push(`date(${col}) <= date(?)`);
    params.push(filter.toDate);
  }
  return clauses.length ? `AND ${clauses.join(' AND ')}` : '';
}

export function getSalesRegisterReport(db: DatabaseSync, filter: DateFilter) {
  const params: string[] = [];
  const dateWhere = buildDateWhere('inv.invoice_date', filter, params);

  const invoices = db
    .prepare(
      `SELECT inv.id, inv.invoice_no, inv.invoice_date, inv.due_date, inv.status,
              c.id AS customer_id, c.name AS customer_name, c.customer_type, c.gstin AS customer_gstin,
              inv.place_of_supply_state_code, inv.place_of_supply_state_name, inv.is_interstate,
              inv.taxable_paisa, inv.cgst_paisa, inv.sgst_paisa, inv.igst_paisa, inv.total_paisa,
              COALESCE((SELECT SUM(p.amount_paisa) FROM payments p WHERE p.invoice_id = inv.id), 0) AS paid_paisa
       FROM invoices inv
       JOIN customers c ON c.id = inv.customer_id
       WHERE 1=1 ${dateWhere}
       ORDER BY inv.invoice_date DESC, inv.id DESC`
    )
    .all(...params);

  const p2: string[] = [];
  const dw2 = buildDateWhere('inv.invoice_date', filter, p2);
  const byCustomer = db
    .prepare(
      `SELECT c.id AS customer_id, c.name AS customer_name, c.customer_type, c.state_name,
              COUNT(inv.id) AS invoice_count,
              COALESCE(SUM(inv.taxable_paisa), 0) AS taxable_paisa,
              COALESCE(SUM(inv.cgst_paisa + inv.sgst_paisa + inv.igst_paisa), 0) AS gst_paisa,
              COALESCE(SUM(inv.total_paisa), 0) AS total_paisa
       FROM invoices inv
       JOIN customers c ON c.id = inv.customer_id
       WHERE inv.status != 'CANCELLED' ${dw2}
       GROUP BY c.id
       ORDER BY total_paisa DESC`
    )
    .all(...p2);

  const p3: string[] = [];
  const dw3 = buildDateWhere('inv.invoice_date', filter, p3);
  const byProduct = db
    .prepare(
      `SELECT i.id AS product_id, i.sku, i.name AS product_name, i.hsn_code,
              COALESCE(SUM(il.qty_milli), 0) AS qty_milli,
              COALESCE(SUM(il.taxable_paisa), 0) AS taxable_paisa,
              COALESCE(SUM(il.cgst_paisa + il.sgst_paisa + il.igst_paisa), 0) AS gst_paisa,
              COALESCE(SUM(il.total_paisa), 0) AS total_paisa
       FROM invoice_lines il
       JOIN invoices inv ON inv.id = il.invoice_id
       JOIN items i ON i.id = il.product_id
       WHERE inv.status != 'CANCELLED' ${dw3}
       GROUP BY i.id
       ORDER BY total_paisa DESC`
    )
    .all(...p3);

  return { invoices, byCustomer, byProduct };
}

export function getGstSummaryReport(db: DatabaseSync, filter: DateFilter) {
  const p1: string[] = [];
  const dw1 = buildDateWhere('inv.invoice_date', filter, p1);

  const gstr3b = db
    .prepare(
      `SELECT
         COUNT(*) AS invoice_count,
         COALESCE(SUM(taxable_paisa), 0) AS total_taxable_paisa,
         COALESCE(SUM(cgst_paisa), 0) AS total_cgst_paisa,
         COALESCE(SUM(sgst_paisa), 0) AS total_sgst_paisa,
         COALESCE(SUM(igst_paisa), 0) AS total_igst_paisa,
         COALESCE(SUM(total_paisa), 0) AS total_invoice_paisa
       FROM invoices inv
       WHERE inv.status != 'CANCELLED' ${dw1}`
    )
    .get(...p1);

  const p2: string[] = [];
  const dw2 = buildDateWhere('inv.invoice_date', filter, p2);
  const gstr1Supplies = db
    .prepare(
      `SELECT
         CASE WHEN c.gstin IS NOT NULL AND c.gstin != '' THEN 'B2B' ELSE 'B2C' END AS supply_type,
         inv.place_of_supply_state_code || ' - ' || inv.place_of_supply_state_name AS place_of_supply,
         inv.is_interstate,
         COUNT(*) AS invoice_count,
         COALESCE(SUM(inv.taxable_paisa), 0) AS taxable_paisa,
         COALESCE(SUM(inv.cgst_paisa), 0) AS cgst_paisa,
         COALESCE(SUM(inv.sgst_paisa), 0) AS sgst_paisa,
         COALESCE(SUM(inv.igst_paisa), 0) AS igst_paisa,
         COALESCE(SUM(inv.total_paisa), 0) AS total_paisa
       FROM invoices inv
       JOIN customers c ON c.id = inv.customer_id
       WHERE inv.status != 'CANCELLED' ${dw2}
       GROUP BY supply_type, inv.place_of_supply_state_code, inv.is_interstate`
    )
    .all(...p2);

  const p3: string[] = [];
  const dw3 = buildDateWhere('inv.invoice_date', filter, p3);
  const hsnSummary = db
    .prepare(
      `SELECT
         il.hsn_code,
         i.name AS description,
         il.gst_rate_bps / 100.0 AS gst_rate_pct,
         COALESCE(SUM(il.qty_milli), 0) AS total_qty_milli,
         COALESCE(SUM(il.taxable_paisa), 0) AS taxable_paisa,
         COALESCE(SUM(il.cgst_paisa), 0) AS cgst_paisa,
         COALESCE(SUM(il.sgst_paisa), 0) AS sgst_paisa,
         COALESCE(SUM(il.igst_paisa), 0) AS igst_paisa,
         COALESCE(SUM(il.total_paisa), 0) AS total_paisa
       FROM invoice_lines il
       JOIN invoices inv ON inv.id = il.invoice_id
       JOIN items i ON i.id = il.product_id
       WHERE inv.status != 'CANCELLED' ${dw3}
       GROUP BY il.hsn_code, il.gst_rate_bps, i.id`
    )
    .all(...p3);

  return { gstr3b, gstr1Supplies, hsnSummary };
}

export function getPurchaseRegisterReport(db: DatabaseSync, filter: DateFilter) {
  const params: string[] = [];
  const dateWhere = buildDateWhere('p.purchase_date', filter, params);

  const purchases = db
    .prepare(
      `SELECT p.*, s.name AS supplier_name, s.gstin AS supplier_gstin, s.state_name AS supplier_state
       FROM purchases p
       JOIN suppliers s ON s.id = p.supplier_id
       WHERE 1=1 ${dateWhere}
       ORDER BY p.purchase_date DESC, p.id DESC`
    )
    .all(...params);

  const p2: string[] = [];
  const dw2 = buildDateWhere('p.purchase_date', filter, p2);
  const lines = db
    .prepare(
      `SELECT pl.*, p.purchase_no, p.purchase_date, s.name AS supplier_name,
              i.sku, i.name AS item_name, i.item_type, b.batch_code, b.expiry_date
       FROM purchase_lines pl
       JOIN purchases p ON p.id = pl.purchase_id
       JOIN suppliers s ON s.id = p.supplier_id
       JOIN items i ON i.id = pl.item_id
       LEFT JOIN batches b ON b.id = pl.batch_id
       WHERE 1=1 ${dw2}
       ORDER BY p.purchase_date DESC, pl.id ASC`
    )
    .all(...p2);

  return { purchases, lines };
}

export function getStockReport(db: DatabaseSync, filter: DateFilter) {
  const fromDate = filter.fromDate || '1970-01-01';
  const toDate = filter.toDate || '2999-12-31';

  // Reconciled stock summary strictly derived from stock_ledger:
  // Opening (before fromDate + explicit OPENING_BALANCE in period) + Receipts - Issues +/- Adjustments = Closing
  const summary = db
    .prepare(
      `SELECT
         i.id AS item_id,
         i.sku,
         i.name,
         i.name_ta,
         i.item_type,
         i.unit_family,
         i.default_unit,
         i.packets_per_carton,
         i.reorder_level_milli,
         COALESCE(SUM(CASE
           WHEN date(sl.created_at) < date(?) OR (date(sl.created_at) <= date(?) AND sl.movement_type = 'OPENING_BALANCE')
           THEN sl.qty_milli ELSE 0 END), 0) AS opening_milli,
         COALESCE(SUM(CASE
           WHEN date(sl.created_at) BETWEEN date(?) AND date(?)
                AND sl.movement_type IN ('PURCHASE_RECEIPT', 'PRODUCTION_OUTPUT', 'CREDIT_NOTE_RETURN')
           THEN sl.qty_milli ELSE 0 END), 0) AS receipts_milli,
         COALESCE(SUM(CASE
           WHEN date(sl.created_at) BETWEEN date(?) AND date(?)
                AND sl.movement_type IN ('PRODUCTION_ISSUE', 'PRODUCTION_SCRAP', 'SALES_DISPATCH')
           THEN -sl.qty_milli ELSE 0 END), 0) AS issues_milli,
         COALESCE(SUM(CASE
           WHEN date(sl.created_at) BETWEEN date(?) AND date(?)
                AND sl.movement_type = 'ADJUSTMENT'
           THEN sl.qty_milli ELSE 0 END), 0) AS adjustments_milli,
         COALESCE(SUM(CASE
           WHEN date(sl.created_at) <= date(?)
           THEN sl.qty_milli ELSE 0 END), 0) AS closing_milli,
         COALESCE(SUM(CASE
           WHEN date(sl.created_at) <= date(?)
           THEN sl.value_paisa ELSE 0 END), 0) AS closing_value_paisa
       FROM items i
       LEFT JOIN stock_ledger sl ON sl.item_id = i.id
       GROUP BY i.id
       ORDER BY
         CASE i.item_type WHEN 'raw_material' THEN 1 WHEN 'packaging' THEN 2 ELSE 3 END,
         i.id ASC`
    )
    .all(fromDate, toDate, fromDate, toDate, fromDate, toDate, fromDate, toDate, toDate, toDate);

  const p2: string[] = [];
  const dw2 = buildDateWhere('sl.created_at', filter, p2);
  const ledger = db
    .prepare(
      `SELECT sl.*, i.sku, i.name AS item_name, i.item_type, i.unit_family, i.default_unit, i.packets_per_carton,
              b.batch_code, b.expiry_date, u.username AS actor_username
       FROM stock_ledger sl
       JOIN items i ON i.id = sl.item_id
       LEFT JOIN batches b ON b.id = sl.batch_id
       LEFT JOIN users u ON u.id = sl.created_by
       WHERE 1=1 ${dw2}
       ORDER BY sl.id DESC`
    )
    .all(...p2);

  return { summary, ledger };
}

export function getProductionReport(db: DatabaseSync, filter: DateFilter) {
  const params: string[] = [];
  const dateWhere = buildDateWhere('pr.run_date', filter, params);

  const runs = db
    .prepare(
      `SELECT pr.*, p.sku AS product_sku, p.name AS product_name, p.selling_price_paisa,
              b.name AS bom_name
       FROM production_runs pr
       JOIN items p ON p.id = pr.product_id
       JOIN boms b ON b.id = pr.bom_id
       WHERE 1=1 ${dateWhere}
       ORDER BY pr.run_date DESC, pr.id DESC`
    )
    .all(...params) as Array<Record<string, unknown> & { id: number }>;

  const consStmt = db.prepare(
    `SELECT prc.*, i.sku, i.name AS item_name, i.default_unit
     FROM production_run_consumptions prc
     JOIN items i ON i.id = prc.item_id
     WHERE prc.run_id = ?`
  );
  const ohStmt = db.prepare(`SELECT * FROM production_run_overheads WHERE run_id = ?`);

  return runs.map((r) => ({
    ...r,
    consumptions: consStmt.all(r.id),
    overheads: ohStmt.all(r.id),
  }));
}

export function getCollectionsAndOutstandingReport(db: DatabaseSync, filter: DateFilter) {
  const asOfDate = filter.toDate || new Date().toISOString().slice(0, 10);

  const p1: string[] = [];
  const dw1 = buildDateWhere('p.payment_date', filter, p1);
  const payments = db
    .prepare(
      `SELECT p.*, c.name AS customer_name, inv.invoice_no
       FROM payments p
       JOIN customers c ON c.id = p.customer_id
       LEFT JOIN invoices inv ON inv.id = p.invoice_id
       WHERE 1=1 ${dw1}
       ORDER BY p.payment_date DESC, p.id DESC`
    )
    .all(...p1);

  const openInvoices = db
    .prepare(
      `SELECT inv.id, inv.invoice_no, inv.invoice_date, inv.due_date, inv.total_paisa,
              c.id AS customer_id, c.name AS customer_name, c.customer_type, c.state_name,
              COALESCE((SELECT SUM(p.amount_paisa) FROM payments p WHERE p.invoice_id = inv.id), 0) AS paid_paisa,
              CAST(julianday(?) - julianday(inv.invoice_date) AS INTEGER) AS age_days
       FROM invoices inv
       JOIN customers c ON c.id = inv.customer_id
       WHERE inv.status != 'CANCELLED'
       ORDER BY inv.invoice_date ASC`
    )
    .all(asOfDate) as Array<{
    id: number;
    invoice_no: string;
    invoice_date: string;
    due_date: string;
    total_paisa: number;
    customer_id: number;
    customer_name: string;
    customer_type: string;
    state_name: string;
    paid_paisa: number;
    age_days: number;
  }>;

  const customerMap = new Map<
    number,
    {
      customerId: number;
      customerName: string;
      customerType: string;
      stateName: string;
      invoicedPaisa: number;
      paidPaisa: number;
      outstandingPaisa: number;
      bucket0_30Paisa: number;
      bucket31_60Paisa: number;
      bucket61_90Paisa: number;
      bucket90PlusPaisa: number;
    }
  >();

  for (const inv of openInvoices) {
    const out = Math.max(0, inv.total_paisa - inv.paid_paisa);
    let rec = customerMap.get(inv.customer_id);
    if (!rec) {
      rec = {
        customerId: inv.customer_id,
        customerName: inv.customer_name,
        customerType: inv.customer_type,
        stateName: inv.state_name,
        invoicedPaisa: 0,
        paidPaisa: 0,
        outstandingPaisa: 0,
        bucket0_30Paisa: 0,
        bucket31_60Paisa: 0,
        bucket61_90Paisa: 0,
        bucket90PlusPaisa: 0,
      };
      customerMap.set(inv.customer_id, rec);
    }
    rec.invoicedPaisa += inv.total_paisa;
    rec.paidPaisa += inv.paid_paisa;
    rec.outstandingPaisa += out;

    const age = Math.max(0, inv.age_days || 0);
    if (age <= 30) rec.bucket0_30Paisa += out;
    else if (age <= 60) rec.bucket31_60Paisa += out;
    else if (age <= 90) rec.bucket61_90Paisa += out;
    else rec.bucket90PlusPaisa += out;
  }

  return {
    payments,
    outstandingByCustomer: Array.from(customerMap.values()),
    openInvoices: openInvoices
      .map((i) => ({ ...i, outstanding_paisa: Math.max(0, i.total_paisa - i.paid_paisa) }))
      .filter((i) => i.outstanding_paisa > 0),
  };
}

export function getOwnerDashboardSummary(db: DatabaseSync) {
  const today = new Date().toISOString().slice(0, 10);

  const ordersSummary = db
    .prepare(
      `SELECT
         COUNT(*) AS total_orders,
         SUM(CASE WHEN date(order_date) = date(?) THEN 1 ELSE 0 END) AS today_orders,
         SUM(CASE WHEN status = 'SUBMITTED' THEN 1 ELSE 0 END) AS pending_approval_count,
         SUM(CASE WHEN status = 'INVOICED' THEN 1 ELSE 0 END) AS pending_dispatch_count
       FROM sales_orders`
    )
    .get(today);

  const salesAndReceivables = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN status != 'CANCELLED' THEN total_paisa ELSE 0 END), 0) AS total_sales_paisa,
         COALESCE((SELECT SUM(amount_paisa) FROM payments), 0) AS total_collected_paisa
       FROM invoices`
    )
    .get() as { total_sales_paisa: number; total_collected_paisa: number };

  const lowStockAlerts = db
    .prepare(
      `SELECT item_id, sku, name, item_type, default_unit, balance_milli, reorder_level_milli
       FROM v_item_stock
       WHERE reorder_level_milli > 0 AND balance_milli <= reorder_level_milli`
    )
    .all();

  const varianceAlerts = db
    .prepare(
      `SELECT pr.id AS run_id, pr.run_no, pr.run_date, p.name AS product_name,
              pr.yield_variance_pct, pr.yield_flagged,
              prc.item_id, i.name AS item_name, prc.variance_pct, prc.flagged AS item_flagged
       FROM production_runs pr
       JOIN items p ON p.id = pr.product_id
       LEFT JOIN production_run_consumptions prc ON prc.run_id = pr.id AND prc.flagged = 1
       LEFT JOIN items i ON i.id = prc.item_id
       WHERE pr.yield_flagged = 1 OR prc.flagged = 1
       ORDER BY pr.id DESC
       LIMIT 20`
    )
    .all();

  const latestCostPerProduct = db
    .prepare(
      `SELECT p.id AS product_id, p.sku, p.name, p.selling_price_paisa,
              pr.run_no, pr.cost_per_packet_paisa, pr.material_cost_paisa,
              pr.packaging_cost_paisa, pr.overhead_cost_paisa, pr.actual_good_yield_milli
       FROM items p
       LEFT JOIN production_runs pr ON pr.id = (
         SELECT id FROM production_runs pr2
         WHERE pr2.product_id = p.id AND pr2.status = 'COMPLETED'
         ORDER BY pr2.id DESC LIMIT 1
       )
       WHERE p.item_type = 'finished_good'`
    )
    .all();

  const stockBalances = db.prepare('SELECT * FROM v_item_stock ORDER BY item_type, item_id').all();

  return {
    ordersSummary,
    totalSalesPaisa: salesAndReceivables.total_sales_paisa,
    totalCollectedPaisa: salesAndReceivables.total_collected_paisa,
    totalOutstandingPaisa:
      salesAndReceivables.total_sales_paisa - salesAndReceivables.total_collected_paisa,
    lowStockAlerts,
    varianceAlerts,
    latestCostPerProduct,
    stockBalances,
  };
}
