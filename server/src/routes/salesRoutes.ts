import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/connection.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  createSalesOrder,
  checkOrderStockCoverage,
  updateOrderLines,
  approveOrderAndCreateInvoice,
  rejectOrder,
  dispatchInvoice,
  cancelInvoiceWithCreditNote,
  recordPayment,
  getSalesOrderDetail,
  getInvoiceDetail,
  InsufficientStockError,
} from '../services/salesService.js';
import { generateInvoicePdfBuffer } from '../services/exportService.js';

export const salesRouter = Router();
salesRouter.use(requireAuth);

salesRouter.get('/orders', (req, res) => {
  const db = getDb();
  const isSalesman = req.user!.role === 'salesman';
  const rows = isSalesman
    ? db
        .prepare('SELECT id FROM sales_orders WHERE salesman_id = ? ORDER BY id DESC')
        .all(req.user!.id)
    : db.prepare('SELECT id FROM sales_orders ORDER BY id DESC').all();

  const orders = (rows as Array<{ id: number }>).map((r) => getSalesOrderDetail(db, r.id));
  res.json({ orders });
});

salesRouter.get('/orders/my-customer-sales', requireRole('salesman', 'admin', 'owner', 'auditor'), (req, res) => {
  const db = getDb();
  const salesmanFilter = req.user!.role === 'salesman' ? 'WHERE so.salesman_id = ?' : '';
  const params = req.user!.role === 'salesman' ? [req.user!.id] : [];
  const summary = db
    .prepare(
      `SELECT c.id AS customer_id, c.name AS customer_name, c.state_name,
              COUNT(DISTINCT so.id) AS order_count,
              COALESCE(SUM(sol.line_taxable_paisa), 0) AS total_taxable_paisa
       FROM sales_orders so
       JOIN customers c ON c.id = so.customer_id
       JOIN sales_order_lines sol ON sol.order_id = so.id
       ${salesmanFilter}
       GROUP BY c.id
       ORDER BY total_taxable_paisa DESC`
    )
    .all(...params);
  res.json({ customerSales: summary });
});

const orderLineSchema = z.object({
  productId: z.number().int().positive(),
  qty: z.number().positive(),
  unit: z.enum(['packet', 'carton', 'piece', 'kg', 'g', 'L', 'ml']),
  unitPricePaisa: z.number().int().nonnegative().optional(),
});

const createOrderSchema = z.object({
  customerId: z.number().int().positive(),
  orderDate: z.string().optional(),
  clientOfflineId: z.string().optional(),
  notes: z.string().optional(),
  lines: z.array(orderLineSchema).min(1),
});

salesRouter.post('/orders', requireRole('salesman', 'admin'), (req, res) => {
  const parsed = createOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const db = getDb();
  const order = createSalesOrder(db, req.user!, parsed.data);
  res.status(201).json({ order });
});

salesRouter.post('/orders/sync', requireRole('salesman', 'admin'), (req, res) => {
  const batchSchema = z.object({ orders: z.array(createOrderSchema) });
  const parsed = batchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const db = getDb();
  const synced = parsed.data.orders.map((o) => createSalesOrder(db, req.user!, o));
  res.status(201).json({ synced });
});

salesRouter.get('/orders/:id/coverage', (req, res) => {
  const db = getDb();
  const coverage = checkOrderStockCoverage(db, Number(req.params.id));
  res.json({ coverage });
});

salesRouter.put('/orders/:id/lines', requireRole('admin'), (req, res) => {
  const schema = z.object({
    lines: z
      .array(
        z.object({
          productId: z.number().int().positive(),
          qty: z.number().positive(),
          unit: z.enum(['packet', 'carton', 'piece', 'kg', 'g', 'L', 'ml']),
          unitPricePaisa: z.number().int().nonnegative(),
        })
      )
      .min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const db = getDb();
  const order = updateOrderLines(db, req.user!, Number(req.params.id), parsed.data.lines);
  res.json({ order });
});

salesRouter.post('/orders/:id/approve', requireRole('admin'), (req, res) => {
  const allowShortage = Boolean(req.body?.allowShortage);
  const invoiceDate = typeof req.body?.invoiceDate === 'string' ? req.body.invoiceDate : undefined;
  const db = getDb();
  try {
    const invoice = approveOrderAndCreateInvoice(db, req.user!, Number(req.params.id), {
      allowShortage,
      invoiceDate,
    });
    res.status(201).json({ invoice });
  } catch (err) {
    if (err instanceof InsufficientStockError) {
      res.status(409).json({
        error: err.message,
        code: 'INSUFFICIENT_STOCK',
        coverage: err.details,
      });
      return;
    }
    throw err;
  }
});

salesRouter.post('/orders/:id/reject', requireRole('admin'), (req, res) => {
  const reason = String(req.body?.reason || 'Rejected by factory admin');
  const db = getDb();
  const order = rejectOrder(db, req.user!, Number(req.params.id), reason);
  res.json({ order });
});

salesRouter.get('/invoices', (_req, res) => {
  const db = getDb();
  const ids = db.prepare('SELECT id FROM invoices ORDER BY id DESC').all() as Array<{ id: number }>;
  res.json({ invoices: ids.map((i) => getInvoiceDetail(db, i.id)) });
});

salesRouter.get('/invoices/:id', (req, res) => {
  const db = getDb();
  const invoice = getInvoiceDetail(db, Number(req.params.id));
  if (!invoice) {
    res.status(404).json({ error: 'Invoice not found' });
    return;
  }
  res.json({ invoice });
});

salesRouter.get('/invoices/:id/pdf', async (req, res) => {
  const db = getDb();
  const pdfBuffer = await generateInvoicePdfBuffer(db, Number(req.params.id));
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="invoice-${req.params.id}.pdf"`);
  res.send(pdfBuffer);
});

salesRouter.get('/invoices/:id/einvoice', (req, res) => {
  const db = getDb();
  const company = db.prepare('SELECT * FROM company_settings WHERE id = 1').get() as any;
  const inv = getInvoiceDetail(db, Number(req.params.id)) as any;
  if (!inv) {
    res.status(404).json({ error: 'Invoice not found' });
    return;
  }
  res.json({
    eInvoiceSchema: {
      Version: '1.1',
      Irn: inv.irn_mock,
      TranDtls: { TaxSch: 'GST', SupTyp: 'B2B', RegRev: 'N' },
      DocDtls: { Typ: 'INV', No: inv.invoice_no, Dt: inv.invoice_date },
      SellerDtls: {
        Gstin: company.gstin,
        LglNm: company.name,
        Stcd: company.state_code,
      },
      BuyerDtls: {
        Gstin: inv.customer_gstin || 'URP',
        LglNm: inv.customer_name,
        Pos: inv.place_of_supply_state_code,
        Stcd: inv.place_of_supply_state_code,
      },
      ValDtls: {
        AssVal: Number((inv.taxable_paisa / 100).toFixed(2)),
        CgstVal: Number((inv.cgst_paisa / 100).toFixed(2)),
        SgstVal: Number((inv.sgst_paisa / 100).toFixed(2)),
        IgstVal: Number((inv.igst_paisa / 100).toFixed(2)),
        TotInvVal: Number((inv.total_paisa / 100).toFixed(2)),
      },
      ItemList: inv.lines.map((l: any, idx: number) => ({
        SlNo: String(idx + 1),
        PrdDesc: l.product_name,
        HsnCd: l.hsn_code,
        Qty: l.qty_milli / 1000,
        Unit: 'PAC',
        UnitPrice: Number((l.unit_price_paisa / 100).toFixed(2)),
        AssAmt: Number((l.taxable_paisa / 100).toFixed(2)),
        GstRt: l.gst_rate_bps / 100,
        TotItemVal: Number((l.total_paisa / 100).toFixed(2)),
      })),
    },
  });
});

salesRouter.post('/invoices/:id/dispatch', requireRole('admin'), (req, res) => {
  const db = getDb();
  const invoice = dispatchInvoice(db, req.user!, Number(req.params.id));
  res.json({ invoice });
});

salesRouter.post('/invoices/:id/cancel', requireRole('admin'), (req, res) => {
  const reason = String(req.body?.reason || 'Cancelled via Credit Note');
  const restockGoods = req.body?.restockGoods !== false;
  const db = getDb();
  const creditNote = cancelInvoiceWithCreditNote(
    db,
    req.user!,
    Number(req.params.id),
    reason,
    restockGoods
  );
  res.json({ creditNote });
});

salesRouter.get('/payments', (_req, res) => {
  const db = getDb();
  const payments = db
    .prepare(
      `SELECT p.*, c.name AS customer_name, inv.invoice_no
       FROM payments p
       JOIN customers c ON c.id = p.customer_id
       LEFT JOIN invoices inv ON inv.id = p.invoice_id
       ORDER BY p.id DESC`
    )
    .all();
  res.json({ payments });
});

const paymentSchema = z.object({
  customerId: z.number().int().positive(),
  invoiceId: z.number().int().positive().nullable().optional(),
  paymentDate: z.string().optional(),
  amountPaisa: z.number().int().positive(),
  mode: z.enum(['CASH', 'UPI', 'NEFT', 'CHEQUE']).default('UPI'),
  referenceNo: z.string().optional(),
  notes: z.string().optional(),
});

salesRouter.post('/payments', requireRole('admin'), (req, res) => {
  const parsed = paymentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const db = getDb();
  const payment = recordPayment(db, req.user!, parsed.data);
  res.status(201).json({ payment });
});

salesRouter.get('/visits', (req, res) => {
  const db = getDb();
  const visits =
    req.user!.role === 'salesman'
      ? db
          .prepare(
            `SELECT sv.*, c.name AS customer_name, u.full_name AS salesman_name
             FROM salesman_visits sv
             JOIN customers c ON c.id = sv.customer_id
             JOIN users u ON u.id = sv.salesman_id
             WHERE sv.salesman_id = ?
             ORDER BY sv.id DESC`
          )
          .all(req.user!.id)
      : db
          .prepare(
            `SELECT sv.*, c.name AS customer_name, u.full_name AS salesman_name
             FROM salesman_visits sv
             JOIN customers c ON c.id = sv.customer_id
             JOIN users u ON u.id = sv.salesman_id
             ORDER BY sv.id DESC`
          )
          .all();
  res.json({ visits });
});

salesRouter.post('/visits', requireRole('salesman', 'admin'), (req, res) => {
  const schema = z.object({
    customerId: z.number().int().positive(),
    visitType: z.enum(['ORDER', 'FOLLOW_UP', 'COLLECTION']).default('ORDER'),
    latitude: z.number().optional(),
    longitude: z.number().optional(),
    notes: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const d = parsed.data;
  const db = getDb();
  const resIns = db
    .prepare(
      `INSERT INTO salesman_visits (salesman_id, customer_id, visit_type, latitude, longitude, notes)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(req.user!.id, d.customerId, d.visitType, d.latitude ?? null, d.longitude ?? null, d.notes ?? null);
  const visit = db.prepare('SELECT * FROM salesman_visits WHERE id = ?').get(Number(resIns.lastInsertRowid));
  res.status(201).json({ visit });
});
