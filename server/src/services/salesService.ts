import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { withTransaction } from '../db/connection.js';
import {
  toMilliBase,
  computeLineValuePaisa,
  type UnitFamily,
  type UnitName,
} from '../domain/units.js';
import { calculateGstBreakdown } from '../domain/money.js';
import { nextDocNumber } from './sequences.js';
import { getItemStock, appendStockLedger, issueStockFefoWithWac } from './stock.js';
import { logAudit, type AuditActor } from './audit.js';

export class InsufficientStockError extends Error {
  public readonly statusCode = 409;
  public readonly details: unknown;
  constructor(message: string, details: unknown) {
    super(message);
    this.name = 'InsufficientStockError';
    this.details = details;
  }
}

export interface OrderLineInput {
  productId: number;
  qty: number;
  unit: UnitName;
  unitPricePaisa?: number; // per packet excl. GST; defaults to item selling_price_paisa
}

export interface CreateOrderInput {
  customerId: number;
  orderDate?: string;
  clientOfflineId?: string;
  notes?: string;
  lines: OrderLineInput[];
}

export function createSalesOrder(
  db: DatabaseSync,
  actor: AuditActor,
  input: CreateOrderInput
) {
  return withTransaction(db, () => {
    if (input.clientOfflineId) {
      const existing = db
        .prepare('SELECT id FROM sales_orders WHERE client_offline_id = ?')
        .get(input.clientOfflineId) as { id: number } | undefined;
      if (existing) {
        return getSalesOrderDetail(db, existing.id);
      }
    }

    const customer = db
      .prepare('SELECT id, name, state_code, state_name FROM customers WHERE id = ?')
      .get(input.customerId) as
      | { id: number; name: string; state_code: string; state_name: string }
      | undefined;
    if (!customer) {
      throw new Error(`Customer #${input.customerId} not found`);
    }
    if (!input.lines || input.lines.length === 0) {
      throw new Error('Order must contain at least one product line');
    }

    const orderDate = input.orderDate || new Date().toISOString().slice(0, 10);
    const orderNo = nextDocNumber(db, 'order');

    const orderRes = db
      .prepare(
        `INSERT INTO sales_orders (order_no, client_offline_id, customer_id, salesman_id, order_date, status, notes)
         VALUES (?, ?, ?, ?, ?, 'SUBMITTED', ?)`
      )
      .run(
        orderNo,
        input.clientOfflineId ?? null,
        input.customerId,
        actor.id,
        orderDate,
        input.notes ?? null
      );
    const orderId = Number(orderRes.lastInsertRowid);

    const insLine = db.prepare(
      `INSERT INTO sales_order_lines
        (order_id, product_id, qty_milli, input_unit, unit_price_paisa, gst_rate_bps, line_taxable_paisa)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );

    for (const line of input.lines) {
      const item = db
        .prepare('SELECT * FROM items WHERE id = ?')
        .get(line.productId) as
        | {
            id: number;
            name: string;
            unit_family: UnitFamily;
            packets_per_carton: number | null;
            gst_rate_bps: number;
            selling_price_paisa: number;
          }
        | undefined;
      if (!item) {
        throw new Error(`Product #${line.productId} not found`);
      }

      const qtyMilli = toMilliBase(
        line.qty,
        line.unit,
        item.unit_family,
        item.packets_per_carton
      );
      const unitPricePaisa = line.unitPricePaisa ?? item.selling_price_paisa;
      const lineTaxablePaisa = computeLineValuePaisa(
        qtyMilli,
        unitPricePaisa,
        'packet',
        'count',
        item.packets_per_carton
      );

      insLine.run(
        orderId,
        item.id,
        qtyMilli,
        line.unit,
        unitPricePaisa,
        item.gst_rate_bps,
        lineTaxablePaisa
      );
    }

    const created = getSalesOrderDetail(db, orderId);
    logAudit(db, actor, {
      action: 'ORDER_SUBMITTED',
      entityType: 'sales_order',
      entityId: orderId,
      summary: `Salesman submitted ${orderNo} for ${customer.name}`,
      after: created,
    });
    return created;
  });
}

export function checkOrderStockCoverage(db: DatabaseSync, orderId: number) {
  const company = db
    .prepare('SELECT state_code, state_name FROM company_settings WHERE id = 1')
    .get() as { state_code: string; state_name: string };

  const order = db
    .prepare(
      `SELECT so.*, c.name AS customer_name, c.state_code AS customer_state_code, c.state_name AS customer_state_name
       FROM sales_orders so
       JOIN customers c ON c.id = so.customer_id
       WHERE so.id = ?`
    )
    .get(orderId) as
    | {
        id: number;
        order_no: string;
        customer_name: string;
        customer_state_code: string;
        customer_state_name: string;
      }
    | undefined;
  if (!order) throw new Error(`Order #${orderId} not found`);

  const lines = db
    .prepare(
      `SELECT sol.*, i.name AS product_name, i.sku AS product_sku, i.hsn_code
       FROM sales_order_lines sol
       JOIN items i ON i.id = sol.product_id
       WHERE sol.order_id = ?`
    )
    .all(orderId) as Array<{
    id: number;
    product_id: number;
    product_name: string;
    product_sku: string;
    hsn_code: string;
    qty_milli: number;
    unit_price_paisa: number;
    gst_rate_bps: number;
    line_taxable_paisa: number;
  }>;

  let allSufficient = true;
  let totalTaxablePaisa = 0;
  let totalCgstPaisa = 0;
  let totalSgstPaisa = 0;
  let totalIgstPaisa = 0;

  const lineChecks = lines.map((l) => {
    const stock = getItemStock(db, l.product_id);
    const availablePackets = stock.balance_milli / 1000;
    const orderedPackets = l.qty_milli / 1000;
    const shortagePackets = Math.max(0, orderedPackets - availablePackets);
    if (shortagePackets > 0) allSufficient = false;

    const gst = calculateGstBreakdown(
      l.line_taxable_paisa,
      l.gst_rate_bps,
      company.state_code,
      order.customer_state_code
    );
    totalTaxablePaisa += gst.taxablePaisa;
    totalCgstPaisa += gst.cgstPaisa;
    totalSgstPaisa += gst.sgstPaisa;
    totalIgstPaisa += gst.igstPaisa;

    return {
      productId: l.product_id,
      productName: l.product_name,
      productSku: l.product_sku,
      orderedPackets,
      availablePackets,
      shortagePackets,
      sufficient: shortagePackets === 0,
      taxablePaisa: gst.taxablePaisa,
      cgstPaisa: gst.cgstPaisa,
      sgstPaisa: gst.sgstPaisa,
      igstPaisa: gst.igstPaisa,
      totalPaisa: gst.totalPaisa,
    };
  });

  const isInterstate = company.state_code !== order.customer_state_code;

  return {
    orderId: order.id,
    orderNo: order.order_no,
    customerName: order.customer_name,
    placeOfSupply: `${order.customer_state_name} (${order.customer_state_code})`,
    taxRegime: isInterstate ? 'IGST' : 'CGST + SGST',
    isInterstate,
    allSufficient,
    lines: lineChecks,
    taxPreview: {
      taxablePaisa: totalTaxablePaisa,
      cgstPaisa: totalCgstPaisa,
      sgstPaisa: totalSgstPaisa,
      igstPaisa: totalIgstPaisa,
      totalPaisa: totalTaxablePaisa + totalCgstPaisa + totalSgstPaisa + totalIgstPaisa,
    },
  };
}

export function updateOrderLines(
  db: DatabaseSync,
  actor: AuditActor,
  orderId: number,
  lines: Array<{ productId: number; qty: number; unit: UnitName; unitPricePaisa: number }>
) {
  return withTransaction(db, () => {
    const before = getSalesOrderDetail(db, orderId);
    if (!before) throw new Error(`Order #${orderId} not found`);
    if (before.status !== 'SUBMITTED') {
      throw new Error(`Cannot edit order in status ${before.status}`);
    }

    db.prepare('DELETE FROM sales_order_lines WHERE order_id = ?').run(orderId);
    const insLine = db.prepare(
      `INSERT INTO sales_order_lines
        (order_id, product_id, qty_milli, input_unit, unit_price_paisa, gst_rate_bps, line_taxable_paisa)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );

    for (const line of lines) {
      const item = db.prepare('SELECT * FROM items WHERE id = ?').get(line.productId) as {
        id: number;
        unit_family: UnitFamily;
        packets_per_carton: number | null;
        gst_rate_bps: number;
      };
      const qtyMilli = toMilliBase(
        line.qty,
        line.unit,
        item.unit_family,
        item.packets_per_carton
      );
      const taxable = computeLineValuePaisa(
        qtyMilli,
        line.unitPricePaisa,
        'packet',
        'count',
        item.packets_per_carton
      );
      insLine.run(orderId, item.id, qtyMilli, line.unit, line.unitPricePaisa, item.gst_rate_bps, taxable);
    }

    db.prepare(`UPDATE sales_orders SET updated_at = datetime('now') WHERE id = ?`).run(orderId);
    const after = getSalesOrderDetail(db, orderId);
    logAudit(db, actor, {
      action: 'ORDER_EDITED',
      entityType: 'sales_order',
      entityId: orderId,
      summary: `Edited lines on order ${before.order_no}`,
      before,
      after,
    });
    return after;
  });
}

export function approveOrderAndCreateInvoice(
  db: DatabaseSync,
  actor: AuditActor,
  orderId: number,
  options: { allowShortage?: boolean; invoiceDate?: string } = {}
) {
  return withTransaction(db, () => {
    const order = db
      .prepare(
        `SELECT so.*, c.state_code AS customer_state_code, c.state_name AS customer_state_name, c.name AS customer_name
         FROM sales_orders so
         JOIN customers c ON c.id = so.customer_id
         WHERE so.id = ?`
      )
      .get(orderId) as
      | {
          id: number;
          order_no: string;
          customer_id: number;
          customer_name: string;
          customer_state_code: string;
          customer_state_name: string;
          status: string;
        }
      | undefined;

    if (!order) throw new Error(`Order #${orderId} not found`);
    if (order.status !== 'SUBMITTED' && order.status !== 'APPROVED') {
      throw new Error(`Order ${order.order_no} cannot be invoiced from status ${order.status}`);
    }

    const coverage = checkOrderStockCoverage(db, orderId);
    if (!coverage.allSufficient && !options.allowShortage) {
      const shortages = coverage.lines
        .filter((l) => !l.sufficient)
        .map((l) => `${l.productName}: short by ${l.shortagePackets} packets (available ${l.availablePackets}, ordered ${l.orderedPackets})`)
        .join('; ');
      throw new InsufficientStockError(
        `Insufficient finished-goods stock — ${shortages}`,
        coverage
      );
    }

    const company = db
      .prepare('SELECT state_code FROM company_settings WHERE id = 1')
      .get() as { state_code: string };

    const lines = db
      .prepare(
        `SELECT sol.*, i.hsn_code
         FROM sales_order_lines sol
         JOIN items i ON i.id = sol.product_id
         WHERE sol.order_id = ?`
      )
      .all(orderId) as Array<{
      product_id: number;
      hsn_code: string;
      qty_milli: number;
      input_unit: string;
      unit_price_paisa: number;
      gst_rate_bps: number;
      line_taxable_paisa: number;
    }>;

    const invoiceNo = nextDocNumber(db, 'invoice');
    const invoiceDate = options.invoiceDate || new Date().toISOString().slice(0, 10);
    const dueDateObj = new Date(`${invoiceDate}T00:00:00Z`);
    dueDateObj.setUTCDate(dueDateObj.getUTCDate() + 15);
    const dueDate = dueDateObj.toISOString().slice(0, 10);

    let taxableTotal = 0;
    let cgstTotal = 0;
    let sgstTotal = 0;
    let igstTotal = 0;
    let grandTotal = 0;

    const computedLines = lines.map((l) => {
      const gst = calculateGstBreakdown(
        l.line_taxable_paisa,
        l.gst_rate_bps,
        company.state_code,
        order.customer_state_code
      );
      taxableTotal += gst.taxablePaisa;
      cgstTotal += gst.cgstPaisa;
      sgstTotal += gst.sgstPaisa;
      igstTotal += gst.igstPaisa;
      grandTotal += gst.totalPaisa;
      return { ...l, gst };
    });

    const isInterstate = company.state_code !== order.customer_state_code ? 1 : 0;
    const irnMock = crypto
      .createHash('sha256')
      .update(`${invoiceNo}|${order.customer_id}|${grandTotal}|${invoiceDate}`)
      .digest('hex');

    const invRes = db
      .prepare(
        `INSERT INTO invoices
          (invoice_no, order_id, customer_id, invoice_date, due_date, place_of_supply_state_code, place_of_supply_state_name,
           is_interstate, taxable_paisa, cgst_paisa, sgst_paisa, igst_paisa, total_paisa, status, irn_mock, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'POSTED', ?, ?)`
      )
      .run(
        invoiceNo,
        orderId,
        order.customer_id,
        invoiceDate,
        dueDate,
        order.customer_state_code,
        order.customer_state_name,
        isInterstate,
        taxableTotal,
        cgstTotal,
        sgstTotal,
        igstTotal,
        grandTotal,
        irnMock,
        actor.id
      );
    const invoiceId = Number(invRes.lastInsertRowid);

    const insInvLine = db.prepare(
      `INSERT INTO invoice_lines
        (invoice_id, product_id, hsn_code, qty_milli, input_unit, unit_price_paisa, gst_rate_bps,
         taxable_paisa, cgst_paisa, sgst_paisa, igst_paisa, total_paisa)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const cl of computedLines) {
      insInvLine.run(
        invoiceId,
        cl.product_id,
        cl.hsn_code,
        cl.qty_milli,
        cl.input_unit,
        cl.unit_price_paisa,
        cl.gst_rate_bps,
        cl.gst.taxablePaisa,
        cl.gst.cgstPaisa,
        cl.gst.sgstPaisa,
        cl.gst.igstPaisa,
        cl.gst.totalPaisa
      );
    }

    db.prepare(
      `UPDATE sales_orders
       SET status = 'INVOICED', approved_by = ?, approved_at = datetime('now'), updated_at = datetime('now')
       WHERE id = ?`
    ).run(actor.id, orderId);

    const invoice = getInvoiceDetail(db, invoiceId);
    logAudit(db, actor, {
      action: 'ORDER_APPROVED_INVOICED',
      entityType: 'invoice',
      entityId: invoiceId,
      summary: `Approved ${order.order_no} and raised GST invoice ${invoiceNo} for ${order.customer_name} (₹${(grandTotal / 100).toFixed(2)})`,
      after: invoice,
    });

    return invoice;
  });
}

export function rejectOrder(
  db: DatabaseSync,
  actor: AuditActor,
  orderId: number,
  reason: string
) {
  return withTransaction(db, () => {
    const order = db.prepare('SELECT * FROM sales_orders WHERE id = ?').get(orderId) as
      | { id: number; order_no: string; status: string }
      | undefined;
    if (!order) throw new Error(`Order #${orderId} not found`);
    if (order.status !== 'SUBMITTED') {
      throw new Error(`Cannot reject order in status ${order.status}`);
    }

    db.prepare(
      `UPDATE sales_orders
       SET status = 'REJECTED', rejection_reason = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(reason, orderId);

    logAudit(db, actor, {
      action: 'ORDER_REJECTED',
      entityType: 'sales_order',
      entityId: orderId,
      summary: `Rejected order ${order.order_no}: ${reason}`,
      before: order,
      after: { status: 'REJECTED', rejection_reason: reason },
    });

    return getSalesOrderDetail(db, orderId);
  });
}

export function dispatchInvoice(
  db: DatabaseSync,
  actor: AuditActor,
  invoiceId: number
) {
  return withTransaction(db, () => {
    const inv = db
      .prepare('SELECT * FROM invoices WHERE id = ?')
      .get(invoiceId) as
      | { id: number; invoice_no: string; order_id: number; status: string }
      | undefined;
    if (!inv) throw new Error(`Invoice #${invoiceId} not found`);
    if (inv.status !== 'POSTED') {
      throw new Error(`Invoice ${inv.invoice_no} cannot be dispatched from status ${inv.status}`);
    }

    const lines = db
      .prepare('SELECT * FROM invoice_lines WHERE invoice_id = ?')
      .all(invoiceId) as Array<{ product_id: number; qty_milli: number }>;

    const batchPicks: unknown[] = [];
    for (const line of lines) {
      const issued = issueStockFefoWithWac(db, {
        itemId: line.product_id,
        qtyMilli: line.qty_milli,
        movementType: 'SALES_DISPATCH',
        sourceType: 'INVOICE',
        sourceId: invoiceId,
        sourceRef: inv.invoice_no,
        notes: `FEFO dispatch for ${inv.invoice_no}`,
        createdBy: actor.id,
      });
      batchPicks.push({ productId: line.product_id, ...issued });
    }

    db.prepare(
      `UPDATE invoices
       SET status = 'DISPATCHED', dispatched_at = datetime('now'), dispatched_by = ?
       WHERE id = ?`
    ).run(actor.id, invoiceId);

    db.prepare(
      `UPDATE sales_orders
       SET status = 'DISPATCHED', updated_at = datetime('now')
       WHERE id = ?`
    ).run(inv.order_id);

    const updated = getInvoiceDetail(db, invoiceId);
    logAudit(db, actor, {
      action: 'INVOICE_DISPATCHED',
      entityType: 'invoice',
      entityId: invoiceId,
      summary: `Dispatched ${inv.invoice_no} (FEFO stock deducted)`,
      after: { invoice: updated, batchPicks },
    });
    return updated;
  });
}

export function cancelInvoiceWithCreditNote(
  db: DatabaseSync,
  actor: AuditActor,
  invoiceId: number,
  reason: string,
  restockGoods: boolean = true
) {
  return withTransaction(db, () => {
    const inv = db
      .prepare('SELECT * FROM invoices WHERE id = ?')
      .get(invoiceId) as
      | { id: number; invoice_no: string; order_id: number; status: string; total_paisa: number }
      | undefined;
    if (!inv) throw new Error(`Invoice #${invoiceId} not found`);
    if (inv.status === 'CANCELLED') {
      throw new Error(`Invoice ${inv.invoice_no} is already cancelled`);
    }

    const creditNoteNo = nextDocNumber(db, 'credit_note');
    const cnRes = db
      .prepare(
        `INSERT INTO credit_notes (credit_note_no, invoice_id, reason, restock_goods, total_paisa, created_by)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(creditNoteNo, invoiceId, reason, restockGoods ? 1 : 0, inv.total_paisa, actor.id);
    const cnId = Number(cnRes.lastInsertRowid);

    // If invoice was already dispatched and goods returned, reverse stock_ledger via CREDIT_NOTE_RETURN
    if (inv.status === 'DISPATCHED' && restockGoods) {
      const ledgerOuts = db
        .prepare(
          `SELECT item_id, batch_id, qty_milli, value_paisa
           FROM stock_ledger
           WHERE source_type = 'INVOICE' AND source_id = ? AND movement_type = 'SALES_DISPATCH'`
        )
        .all(invoiceId) as Array<{
        item_id: number;
        batch_id: number | null;
        qty_milli: number;
        value_paisa: number;
      }>;

      for (const row of ledgerOuts) {
        appendStockLedger(db, {
          itemId: row.item_id,
          batchId: row.batch_id,
          movementType: 'CREDIT_NOTE_RETURN',
          qtyMilli: -row.qty_milli, // invert negative dispatch back to positive
          valuePaisa: -row.value_paisa,
          sourceType: 'CREDIT_NOTE',
          sourceId: cnId,
          sourceRef: creditNoteNo,
          notes: `Restocked from cancelled ${inv.invoice_no}: ${reason}`,
          createdBy: actor.id,
        });
      }
    }

    db.prepare(`UPDATE invoices SET status = 'CANCELLED' WHERE id = ?`).run(invoiceId);
    db.prepare(
      `UPDATE sales_orders SET status = 'CANCELLED', updated_at = datetime('now') WHERE id = ?`
    ).run(inv.order_id);

    const creditNote = db.prepare('SELECT * FROM credit_notes WHERE id = ?').get(cnId);
    logAudit(db, actor, {
      action: 'INVOICE_CANCELLED_CREDIT_NOTE',
      entityType: 'credit_note',
      entityId: cnId,
      summary: `Issued Credit Note ${creditNoteNo} cancelling ${inv.invoice_no}: ${reason}`,
      before: inv,
      after: creditNote,
    });
    return creditNote;
  });
}

export function recordPayment(
  db: DatabaseSync,
  actor: AuditActor,
  input: {
    customerId: number;
    invoiceId?: number | null;
    paymentDate?: string;
    amountPaisa: number;
    mode: 'CASH' | 'UPI' | 'NEFT' | 'CHEQUE';
    referenceNo?: string;
    notes?: string;
  }
) {
  return withTransaction(db, () => {
    if (!Number.isInteger(input.amountPaisa) || input.amountPaisa <= 0) {
      throw new Error('Payment amount must be a positive integer in paisa');
    }
    const customer = db
      .prepare('SELECT id, name FROM customers WHERE id = ?')
      .get(input.customerId) as { id: number; name: string } | undefined;
    if (!customer) throw new Error(`Customer #${input.customerId} not found`);

    if (input.invoiceId) {
      const inv = db
        .prepare('SELECT id, invoice_no, customer_id, status, total_paisa FROM invoices WHERE id = ?')
        .get(input.invoiceId) as
        | { id: number; invoice_no: string; customer_id: number; status: string; total_paisa: number }
        | undefined;
      if (!inv) throw new Error(`Invoice #${input.invoiceId} not found`);
      if (inv.customer_id !== input.customerId) {
        throw new Error('Invoice does not belong to the selected customer');
      }
      if (inv.status === 'CANCELLED') {
        throw new Error(`Cannot record payment against cancelled invoice ${inv.invoice_no}`);
      }
    }

    const receiptNo = nextDocNumber(db, 'payment');
    const paymentDate = input.paymentDate || new Date().toISOString().slice(0, 10);

    const res = db
      .prepare(
        `INSERT INTO payments (receipt_no, customer_id, invoice_id, payment_date, amount_paisa, mode, reference_no, notes, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        receiptNo,
        input.customerId,
        input.invoiceId ?? null,
        paymentDate,
        input.amountPaisa,
        input.mode,
        input.referenceNo ?? null,
        input.notes ?? null,
        actor.id
      );
    const paymentId = Number(res.lastInsertRowid);
    const created = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);

    logAudit(db, actor, {
      action: 'PAYMENT_RECORDED',
      entityType: 'payment',
      entityId: paymentId,
      summary: `Recorded payment ${receiptNo} of ₹${(input.amountPaisa / 100).toFixed(2)} from ${customer.name} (${input.mode})`,
      after: created,
    });
    return created;
  });
}

export function getSalesOrderDetail(db: DatabaseSync, orderId: number) {
  const order = db
    .prepare(
      `SELECT so.*, c.name AS customer_name, c.customer_type, c.gstin AS customer_gstin,
              c.state_code AS customer_state_code, c.state_name AS customer_state_name,
              u.full_name AS salesman_name,
              inv.id AS invoice_id, inv.invoice_no, inv.status AS invoice_status, inv.total_paisa AS invoice_total_paisa
       FROM sales_orders so
       JOIN customers c ON c.id = so.customer_id
       JOIN users u ON u.id = so.salesman_id
       LEFT JOIN invoices inv ON inv.order_id = so.id
       WHERE so.id = ?`
    )
    .get(orderId) as
    | (Record<string, unknown> & { id: number; order_no: string; status: string })
    | undefined;
  if (!order) return null;

  const lines = db
    .prepare(
      `SELECT sol.*, i.name AS product_name, i.name_ta AS product_name_ta, i.sku AS product_sku, i.packets_per_carton
       FROM sales_order_lines sol
       JOIN items i ON i.id = sol.product_id
       WHERE sol.order_id = ?`
    )
    .all(orderId);

  return { ...order, lines };
}

export function getInvoiceDetail(db: DatabaseSync, invoiceId: number) {
  const invoice = db
    .prepare(
      `SELECT inv.*,
              c.name AS customer_name, c.customer_type, c.gstin AS customer_gstin,
              c.address AS customer_address, c.phone AS customer_phone,
              so.order_no, so.order_date,
              u.full_name AS salesman_name,
              COALESCE((SELECT SUM(p.amount_paisa) FROM payments p WHERE p.invoice_id = inv.id), 0) AS paid_paisa
       FROM invoices inv
       JOIN customers c ON c.id = inv.customer_id
       JOIN sales_orders so ON so.id = inv.order_id
       JOIN users u ON u.id = so.salesman_id
       WHERE inv.id = ?`
    )
    .get(invoiceId) as (Record<string, unknown> & { total_paisa: number; paid_paisa: number }) | undefined;
  if (!invoice) return null;

  const lines = db
    .prepare(
      `SELECT il.*, i.name AS product_name, i.sku AS product_sku, i.packets_per_carton
       FROM invoice_lines il
       JOIN items i ON i.id = il.product_id
       WHERE il.invoice_id = ?`
    )
    .all(invoiceId);

  const payments = db
    .prepare('SELECT * FROM payments WHERE invoice_id = ? ORDER BY id DESC')
    .all(invoiceId);

  const creditNote = db
    .prepare('SELECT * FROM credit_notes WHERE invoice_id = ?')
    .get(invoiceId);

  return {
    ...invoice,
    outstanding_paisa: invoice.status === 'CANCELLED' ? 0 : invoice.total_paisa - invoice.paid_paisa,
    lines,
    payments,
    creditNote: creditNote ?? null,
  };
}
