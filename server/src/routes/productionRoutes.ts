import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/connection.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  recordPurchase,
  startProductionRun,
  completeProductionRun,
  addProductionOverheads,
  getProductionRunDetail,
  getProductionPlanSuggestions,
} from '../services/productionService.js';

export const productionRouter = Router();
productionRouter.use(requireAuth);

productionRouter.get('/inventory/stock', (_req, res) => {
  const db = getDb();
  const stock = db.prepare('SELECT * FROM v_item_stock ORDER BY item_type, item_id').all();
  res.json({ stock });
});

productionRouter.get('/inventory/batches', (req, res) => {
  const db = getDb();
  const itemId = req.query.itemId ? Number(req.query.itemId) : null;
  const batches = itemId
    ? db
        .prepare(
          `SELECT vb.*, i.sku, i.name AS item_name, i.default_unit, i.unit_family
           FROM v_batch_stock vb JOIN items i ON i.id = vb.item_id
           WHERE vb.item_id = ? AND vb.balance_milli > 0
           ORDER BY vb.expiry_date ASC`
        )
        .all(itemId)
    : db
        .prepare(
          `SELECT vb.*, i.sku, i.name AS item_name, i.default_unit, i.unit_family
           FROM v_batch_stock vb JOIN items i ON i.id = vb.item_id
           WHERE vb.balance_milli > 0
           ORDER BY vb.expiry_date ASC`
        )
        .all();
  res.json({ batches });
});

productionRouter.get('/purchases', (_req, res) => {
  const db = getDb();
  const purchases = db
    .prepare(
      `SELECT p.*, s.name AS supplier_name
       FROM purchases p JOIN suppliers s ON s.id = p.supplier_id
       ORDER BY p.id DESC`
    )
    .all() as Array<Record<string, unknown> & { id: number }>;

  const lineStmt = db.prepare(
    `SELECT pl.*, i.sku, i.name AS item_name, b.batch_code, b.expiry_date
     FROM purchase_lines pl
     JOIN items i ON i.id = pl.item_id
     LEFT JOIN batches b ON b.id = pl.batch_id
     WHERE pl.purchase_id = ?`
  );
  res.json({
    purchases: purchases.map((p) => ({ ...p, lines: lineStmt.all(p.id) })),
  });
});

const purchaseSchema = z.object({
  supplierId: z.number().int().positive(),
  supplierInvoiceNo: z.string().optional(),
  purchaseDate: z.string().min(8),
  notes: z.string().optional(),
  lines: z
    .array(
      z.object({
        itemId: z.number().int().positive(),
        qty: z.number().positive(),
        unit: z.enum(['kg', 'g', 'L', 'ml', 'piece', 'packet', 'carton']),
        unitRatePaisa: z.number().int().nonnegative(),
        gstRateBps: z.number().int().min(0).optional(),
        mfgDate: z.string().optional(),
        expiryDate: z.string().optional(),
      })
    )
    .min(1),
});

productionRouter.post('/purchases', requireRole('admin', 'production'), (req, res) => {
  const parsed = purchaseSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const db = getDb();
  const purchase = recordPurchase(db, req.user!, parsed.data);
  res.status(201).json({ purchase });
});

productionRouter.get('/production/planning', (_req, res) => {
  const db = getDb();
  const suggestions = getProductionPlanSuggestions(db);
  res.json({ suggestions });
});

productionRouter.get('/production/runs', (_req, res) => {
  const db = getDb();
  const runs = db.prepare('SELECT id FROM production_runs ORDER BY id DESC').all() as Array<{ id: number }>;
  res.json({ runs: runs.map((r) => getProductionRunDetail(db, r.id)) });
});

productionRouter.get('/production/runs/:id', (req, res) => {
  const db = getDb();
  const run = getProductionRunDetail(db, Number(req.params.id));
  if (!run) {
    res.status(404).json({ error: 'Production run not found' });
    return;
  }
  res.json({ run });
});

const startRunSchema = z.object({
  bomId: z.number().int().positive(),
  batchMultiplier: z.number().positive().default(1),
  runDate: z.string().optional(),
  notes: z.string().optional(),
  rawIssues: z
    .array(
      z.object({
        itemId: z.number().int().positive(),
        actualQty: z.number().nonnegative(),
        unit: z.enum(['kg', 'g', 'L', 'ml', 'piece', 'packet', 'carton']),
      })
    )
    .optional(),
});

productionRouter.post('/production/runs/start', requireRole('admin', 'production'), (req, res) => {
  const parsed = startRunSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const db = getDb();
  const run = startProductionRun(db, req.user!, parsed.data);
  res.status(201).json({ run });
});

const completeRunSchema = z.object({
  actualGoodPackets: z.number().nonnegative(),
  damagedPouches: z.number().nonnegative().default(0),
  cartonsUsed: z.number().nonnegative().optional(),
  overheads: z
    .array(
      z.object({
        category: z.enum(['LABOUR', 'GAS_POWER', 'OTHER']),
        description: z.string().min(1),
        amountPaisa: z.number().int().nonnegative(),
      })
    )
    .optional(),
  notes: z.string().optional(),
});

productionRouter.post(
  '/production/runs/:id/complete',
  requireRole('admin', 'production'),
  (req, res) => {
    const parsed = completeRunSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const db = getDb();
    const run = completeProductionRun(db, req.user!, Number(req.params.id), parsed.data);
    res.json({ run });
  }
);

const overheadsSchema = z.object({
  overheads: z
    .array(
      z.object({
        category: z.enum(['LABOUR', 'GAS_POWER', 'OTHER']),
        description: z.string().min(1),
        amountPaisa: z.number().int().nonnegative(),
      })
    )
    .min(1),
});

productionRouter.post(
  '/production/runs/:id/overheads',
  requireRole('admin', 'production'),
  (req, res) => {
    const parsed = overheadsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const db = getDb();
    const run = addProductionOverheads(db, req.user!, Number(req.params.id), parsed.data.overheads);
    res.json({ run });
  }
);
