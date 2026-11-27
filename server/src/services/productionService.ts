import type { DatabaseSync } from 'node:sqlite';
import { withTransaction } from '../db/connection.js';
import {
  toMilliBase,
  computeLineValuePaisa,
  type UnitFamily,
  type UnitName,
} from '../domain/units.js';
import {
  calculateVariance,
  calculateCostPerPacketPaisa,
} from '../domain/costing.js';
import { calculateGstBreakdown } from '../domain/money.js';
import { nextDocNumber } from './sequences.js';
import { appendStockLedger, getItemStock, issueStockFefoWithWac } from './stock.js';
import { logAudit, type AuditActor } from './audit.js';

function addDaysIso(baseDate: string, days: number): string {
  const d = new Date(`${baseDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export interface PurchaseLineInput {
  itemId: number;
  qty: number;
  unit: UnitName;
  unitRatePaisa: number; // per input unit, excl. GST
  gstRateBps?: number;
  mfgDate?: string;
  expiryDate?: string;
}

export interface CreatePurchaseInput {
  supplierId: number;
  supplierInvoiceNo?: string;
  purchaseDate: string;
  notes?: string;
  lines: PurchaseLineInput[];
}

export function recordPurchase(
  db: DatabaseSync,
  actor: AuditActor,
  input: CreatePurchaseInput
) {
  return withTransaction(db, () => {
    const company = db
      .prepare('SELECT state_code FROM company_settings WHERE id = 1')
      .get() as { state_code: string };
    const supplier = db
      .prepare('SELECT id, name, state_code FROM suppliers WHERE id = ?')
      .get(input.supplierId) as { id: number; name: string; state_code: string } | undefined;
    if (!supplier) {
      throw new Error(`Supplier #${input.supplierId} not found`);
    }

    const purchaseNo = nextDocNumber(db, 'purchase');
    const purchaseRes = db
      .prepare(
        `INSERT INTO purchases (purchase_no, supplier_id, supplier_invoice_no, purchase_date, notes, created_by)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        purchaseNo,
        input.supplierId,
        input.supplierInvoiceNo ?? null,
        input.purchaseDate,
        input.notes ?? null,
        actor.id
      );
    const purchaseId = Number(purchaseRes.lastInsertRowid);

    let subtotalPaisa = 0;
    let totalGstPaisa = 0;

    for (let idx = 0; idx < input.lines.length; idx++) {
      const line = input.lines[idx];
      const item = db
        .prepare('SELECT * FROM items WHERE id = ?')
        .get(line.itemId) as
        | {
            id: number;
            sku: string;
            name: string;
            unit_family: UnitFamily;
            packets_per_carton: number | null;
            gst_rate_bps: number;
            shelf_life_days: number;
          }
        | undefined;
      if (!item) {
        throw new Error(`Item #${line.itemId} not found`);
      }

      const qtyMilli = toMilliBase(
        line.qty,
        line.unit,
        item.unit_family,
        item.packets_per_carton
      );
      const lineTaxablePaisa = computeLineValuePaisa(
        qtyMilli,
        line.unitRatePaisa,
        line.unit,
        item.unit_family,
        item.packets_per_carton
      );
      const gstRateBps = line.gstRateBps ?? item.gst_rate_bps;
      const gst = calculateGstBreakdown(
        lineTaxablePaisa,
        gstRateBps,
        company.state_code,
        supplier.state_code
      );

      const mfgDate = line.mfgDate || input.purchaseDate;
      const expiryDate = line.expiryDate || addDaysIso(mfgDate, item.shelf_life_days || 120);
      const batchCode = `${purchaseNo}-${item.sku}-${idx + 1}`;
      const batchId = Number(
        db
          .prepare(
            `INSERT INTO batches (batch_code, item_id, source_type, source_id, mfg_date, expiry_date, unit_cost_paisa)
             VALUES (?, ?, 'PURCHASE', ?, ?, ?, ?)`
          )
          .run(batchCode, item.id, purchaseId, mfgDate, expiryDate, line.unitRatePaisa)
          .lastInsertRowid
      );

      db.prepare(
        `INSERT INTO purchase_lines
          (purchase_id, item_id, batch_id, qty_milli, input_unit, unit_rate_paisa, gst_rate_bps, gst_paisa, line_total_paisa)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        purchaseId,
        item.id,
        batchId,
        qtyMilli,
        line.unit,
        line.unitRatePaisa,
        gstRateBps,
        gst.totalTaxPaisa,
        gst.totalPaisa
      );

      // Raw/packaging inventory value is stored net of input tax (excl. GST)
      appendStockLedger(db, {
        itemId: item.id,
        batchId,
        movementType: 'PURCHASE_RECEIPT',
        qtyMilli,
        valuePaisa: lineTaxablePaisa,
        sourceType: 'PURCHASE',
        sourceId: purchaseId,
        sourceRef: purchaseNo,
        notes: `Purchase from ${supplier.name}: ${line.qty} ${line.unit} @ ₹${(line.unitRatePaisa / 100).toFixed(2)}`,
        createdBy: actor.id,
      });

      subtotalPaisa += lineTaxablePaisa;
      totalGstPaisa += gst.totalTaxPaisa;
    }

    const totalPaisa = subtotalPaisa + totalGstPaisa;
    db.prepare(
      `UPDATE purchases SET subtotal_paisa = ?, gst_paisa = ?, total_paisa = ? WHERE id = ?`
    ).run(subtotalPaisa, totalGstPaisa, totalPaisa, purchaseId);

    const created = db.prepare('SELECT * FROM purchases WHERE id = ?').get(purchaseId);
    logAudit(db, actor, {
      action: 'PURCHASE_RECORDED',
      entityType: 'purchase',
      entityId: purchaseId,
      summary: `Recorded purchase ${purchaseNo} from ${supplier.name} totaling ₹${(totalPaisa / 100).toFixed(2)}`,
      after: created,
    });

    return created;
  });
}

export interface StartRunIssueInput {
  itemId: number;
  actualQty: number;
  unit: UnitName;
}

export interface StartProductionRunInput {
  bomId: number;
  batchMultiplier?: number;
  runDate?: string;
  rawIssues?: StartRunIssueInput[];
  notes?: string;
}

export function startProductionRun(
  db: DatabaseSync,
  actor: AuditActor,
  input: StartProductionRunInput
) {
  return withTransaction(db, () => {
    const company = db
      .prepare('SELECT variance_tolerance_pct FROM company_settings WHERE id = 1')
      .get() as { variance_tolerance_pct: number };
    const tolerance = company?.variance_tolerance_pct ?? 3.0;

    const bom = db
      .prepare('SELECT * FROM boms WHERE id = ?')
      .get(input.bomId) as
      | {
          id: number;
          product_id: number;
          name: string;
          expected_yield_milli: number;
          yield_unit: string;
        }
      | undefined;
    if (!bom) {
      throw new Error(`BOM #${input.bomId} not found`);
    }

    const multiplier = input.batchMultiplier ?? 1;
    if (!Number.isFinite(multiplier) || multiplier <= 0) {
      throw new Error('Batch multiplier must be greater than 0');
    }

    const bomLines = db
      .prepare(
        `SELECT bl.*, i.unit_family, i.packets_per_carton, i.name AS item_name
         FROM bom_lines bl
         JOIN items i ON i.id = bl.item_id
         WHERE bl.bom_id = ?`
      )
      .all(bom.id) as Array<{
      id: number;
      item_id: number;
      qty_milli: number;
      input_unit: UnitName;
      line_type: 'raw_material' | 'packaging';
      unit_family: UnitFamily;
      packets_per_carton: number | null;
      item_name: string;
    }>;

    const runDate = input.runDate || new Date().toISOString().slice(0, 10);
    const runNo = nextDocNumber(db, 'run');
    const plannedYieldMilli = Math.round(bom.expected_yield_milli * multiplier);

    const runRes = db
      .prepare(
        `INSERT INTO production_runs
          (run_no, bom_id, product_id, batch_multiplier, status, planned_yield_milli, run_date, notes, created_by, updated_by)
         VALUES (?, ?, ?, ?, 'IN_PROGRESS', ?, ?, ?, ?, ?)`
      )
      .run(
        runNo,
        bom.id,
        bom.product_id,
        multiplier,
        plannedYieldMilli,
        runDate,
        input.notes ?? null,
        actor.id,
        actor.id
      );
    const runId = Number(runRes.lastInsertRowid);

    const issueMap = new Map<number, StartRunIssueInput>();
    for (const iss of input.rawIssues ?? []) {
      issueMap.set(iss.itemId, iss);
    }

    let materialCostPaisa = 0;

    for (const line of bomLines) {
      const plannedQtyMilli = Math.round(line.qty_milli * multiplier);

      if (line.line_type === 'raw_material') {
        const override = issueMap.get(line.item_id);
        const actualQtyMilli = override
          ? toMilliBase(
              override.actualQty,
              override.unit,
              line.unit_family,
              line.packets_per_carton
            )
          : plannedQtyMilli;

        const { variancePct, flagged } = calculateVariance(
          plannedQtyMilli,
          actualQtyMilli,
          tolerance
        );

        const issued = issueStockFefoWithWac(db, {
          itemId: line.item_id,
          qtyMilli: actualQtyMilli,
          movementType: 'PRODUCTION_ISSUE',
          sourceType: 'PRODUCTION_RUN',
          sourceId: runId,
          sourceRef: runNo,
          notes: `Issued to ${runNo}`,
          createdBy: actor.id,
        });

        materialCostPaisa += issued.totalValuePaisa;

        db.prepare(
          `INSERT INTO production_run_consumptions
            (run_id, item_id, line_type, planned_qty_milli, actual_qty_milli, scrap_qty_milli, input_unit, variance_pct, flagged, cost_paisa)
           VALUES (?, ?, 'raw_material', ?, ?, 0, ?, ?, ?, ?)`
        ).run(
          runId,
          line.item_id,
          plannedQtyMilli,
          actualQtyMilli,
          override?.unit ?? line.input_unit,
          variancePct,
          flagged ? 1 : 0,
          issued.totalValuePaisa
        );
      } else {
        // Packaging lines are planned here and consumed when output/packaging counts are recorded on completion
        db.prepare(
          `INSERT INTO production_run_consumptions
            (run_id, item_id, line_type, planned_qty_milli, actual_qty_milli, scrap_qty_milli, input_unit, variance_pct, flagged, cost_paisa)
           VALUES (?, ?, 'packaging', ?, 0, 0, ?, 0, 0, 0)`
        ).run(runId, line.item_id, plannedQtyMilli, line.input_unit);
      }
    }

    db.prepare(
      `UPDATE production_runs
       SET material_cost_paisa = ?, total_cost_paisa = ?
       WHERE id = ?`
    ).run(materialCostPaisa, materialCostPaisa, runId);

    const run = getProductionRunDetail(db, runId);
    logAudit(db, actor, {
      action: 'PRODUCTION_RUN_STARTED',
      entityType: 'production_run',
      entityId: runId,
      summary: `Started production run ${runNo} (${bom.name}, ${multiplier} batch)`,
      after: run,
    });
    return run;
  });
}

export interface CompleteProductionRunInput {
  actualGoodPackets: number;
  damagedPouches?: number;
  cartonsUsed?: number;
  pouchItemId?: number;
  cartonItemId?: number;
  overheads?: Array<{
    category: 'LABOUR' | 'GAS_POWER' | 'OTHER';
    description: string;
    amountPaisa: number;
  }>;
  notes?: string;
}

export function completeProductionRun(
  db: DatabaseSync,
  actor: AuditActor,
  runId: number,
  input: CompleteProductionRunInput
) {
  return withTransaction(db, () => {
    const company = db
      .prepare('SELECT variance_tolerance_pct FROM company_settings WHERE id = 1')
      .get() as { variance_tolerance_pct: number };
    const tolerance = company?.variance_tolerance_pct ?? 3.0;

    const run = db
      .prepare('SELECT * FROM production_runs WHERE id = ?')
      .get(runId) as
      | {
          id: number;
          run_no: string;
          product_id: number;
          status: string;
          planned_yield_milli: number;
          material_cost_paisa: number;
          overhead_cost_paisa: number;
          run_date: string;
        }
      | undefined;
    if (!run) {
      throw new Error(`Production run #${runId} not found`);
    }
    if (run.status === 'COMPLETED') {
      throw new Error(`Production run ${run.run_no} is already completed`);
    }

    const product = db
      .prepare('SELECT * FROM items WHERE id = ?')
      .get(run.product_id) as {
      id: number;
      sku: string;
      name: string;
      shelf_life_days: number;
      packets_per_carton: number | null;
    };

    const actualGoodMilli = toMilliBase(input.actualGoodPackets, 'packet', 'count');
    const damagedPouches = input.damagedPouches ?? 0;
    const damagedPouchesMilli = toMilliBase(damagedPouches, 'piece', 'count');
    const defaultCartons = product.packets_per_carton
      ? Math.floor(input.actualGoodPackets / product.packets_per_carton)
      : 0;
    const cartonsUsed = input.cartonsUsed ?? defaultCartons;
    const cartonsUsedMilli = toMilliBase(cartonsUsed, 'piece', 'count');

    const consumptions = db
      .prepare(
        `SELECT prc.*, i.sku, i.name AS item_name
         FROM production_run_consumptions prc
         JOIN items i ON i.id = prc.item_id
         WHERE prc.run_id = ?`
      )
      .all(runId) as Array<{
      id: number;
      item_id: number;
      sku: string;
      item_name: string;
      line_type: string;
      planned_qty_milli: number;
      input_unit: string;
    }>;

    let packagingCostPaisa = 0;

    for (const cons of consumptions) {
      if (cons.line_type !== 'packaging') continue;
      const isCarton = cons.sku.includes('CTN') || cons.item_name.toLowerCase().includes('carton');
      const isPouch =
        cons.item_id === input.pouchItemId ||
        cons.sku.includes('PCH') ||
        cons.item_name.toLowerCase().includes('pouch');

      if (isPouch) {
        const goodPouchesMilli = actualGoodMilli;
        const totalPouchesMilli = goodPouchesMilli + damagedPouchesMilli;
        let totalPouchCost = 0;
        if (goodPouchesMilli > 0) {
          const goodRes = issueStockFefoWithWac(db, {
            itemId: cons.item_id,
            qtyMilli: goodPouchesMilli,
            movementType: 'PRODUCTION_ISSUE',
            sourceType: 'PRODUCTION_RUN',
            sourceId: runId,
            sourceRef: run.run_no,
            notes: `${input.actualGoodPackets} good pouches packed in ${run.run_no}`,
            createdBy: actor.id,
          });
          totalPouchCost += goodRes.totalValuePaisa;
        }
        if (damagedPouchesMilli > 0) {
          const scrapRes = issueStockFefoWithWac(db, {
            itemId: cons.item_id,
            qtyMilli: damagedPouchesMilli,
            movementType: 'PRODUCTION_SCRAP',
            sourceType: 'PRODUCTION_RUN',
            sourceId: runId,
            sourceRef: run.run_no,
            notes: `${damagedPouches} pouches damaged/scrapped in ${run.run_no}`,
            createdBy: actor.id,
          });
          totalPouchCost += scrapRes.totalValuePaisa;
        }

        const { variancePct, flagged } = calculateVariance(
          cons.planned_qty_milli,
          totalPouchesMilli,
          tolerance
        );
        packagingCostPaisa += totalPouchCost;

        db.prepare(
          `UPDATE production_run_consumptions
           SET actual_qty_milli = ?, scrap_qty_milli = ?, variance_pct = ?, flagged = ?, cost_paisa = ?
           WHERE id = ?`
        ).run(totalPouchesMilli, damagedPouchesMilli, variancePct, flagged ? 1 : 0, totalPouchCost, cons.id);
      } else if (isCarton || cons.item_id === input.cartonItemId) {
        let cartonCost = 0;
        if (cartonsUsedMilli > 0) {
          const res = issueStockFefoWithWac(db, {
            itemId: cons.item_id,
            qtyMilli: cartonsUsedMilli,
            movementType: 'PRODUCTION_ISSUE',
            sourceType: 'PRODUCTION_RUN',
            sourceId: runId,
            sourceRef: run.run_no,
            notes: `${cartonsUsed} cartons used in ${run.run_no}`,
            createdBy: actor.id,
          });
          cartonCost = res.totalValuePaisa;
        }
        const { variancePct, flagged } = calculateVariance(
          cons.planned_qty_milli,
          cartonsUsedMilli,
          tolerance
        );
        packagingCostPaisa += cartonCost;

        db.prepare(
          `UPDATE production_run_consumptions
           SET actual_qty_milli = ?, scrap_qty_milli = 0, variance_pct = ?, flagged = ?, cost_paisa = ?
           WHERE id = ?`
        ).run(cartonsUsedMilli, variancePct, flagged ? 1 : 0, cartonCost, cons.id);
      }
    }

    let overheadCostPaisa = run.overhead_cost_paisa;
    if (input.overheads && input.overheads.length > 0) {
      const insOh = db.prepare(
        `INSERT INTO production_run_overheads (run_id, category, description, amount_paisa, created_by)
         VALUES (?, ?, ?, ?, ?)`
      );
      for (const oh of input.overheads) {
        insOh.run(runId, oh.category, oh.description, oh.amountPaisa, actor.id);
        overheadCostPaisa += oh.amountPaisa;
      }
    }

    const totalCostPaisa = run.material_cost_paisa + packagingCostPaisa + overheadCostPaisa;
    const costPerPacketPaisa = calculateCostPerPacketPaisa(totalCostPaisa, actualGoodMilli);

    const yieldVar = calculateVariance(run.planned_yield_milli, actualGoodMilli, tolerance);

    // Create finished-goods batch & post PRODUCTION_OUTPUT
    const mfgDate = run.run_date;
    const expiryDate = addDaysIso(mfgDate, product.shelf_life_days || 60);
    const fgBatchCode = `${run.run_no}-${product.sku}`;
    const outputBatchId = Number(
      db
        .prepare(
          `INSERT INTO batches (batch_code, item_id, source_type, source_id, mfg_date, expiry_date, unit_cost_paisa)
           VALUES (?, ?, 'PRODUCTION', ?, ?, ?, ?)`
        )
        .run(fgBatchCode, product.id, runId, mfgDate, expiryDate, costPerPacketPaisa)
        .lastInsertRowid
    );

    if (actualGoodMilli > 0) {
      appendStockLedger(db, {
        itemId: product.id,
        batchId: outputBatchId,
        movementType: 'PRODUCTION_OUTPUT',
        qtyMilli: actualGoodMilli,
        valuePaisa: totalCostPaisa,
        sourceType: 'PRODUCTION_RUN',
        sourceId: runId,
        sourceRef: run.run_no,
        notes: `Produced ${input.actualGoodPackets} packets (batch ${fgBatchCode})`,
        createdBy: actor.id,
      });
    }

    db.prepare(
      `UPDATE production_runs
       SET status = 'COMPLETED',
           actual_good_yield_milli = ?,
           damaged_pouches_milli = ?,
           cartons_used_milli = ?,
           yield_variance_pct = ?,
           yield_flagged = ?,
           packaging_cost_paisa = ?,
           overhead_cost_paisa = ?,
           total_cost_paisa = ?,
           cost_per_packet_paisa = ?,
           output_batch_id = ?,
           completed_at = datetime('now'),
           notes = COALESCE(?, notes),
           updated_by = ?
       WHERE id = ?`
    ).run(
      actualGoodMilli,
      damagedPouchesMilli,
      cartonsUsedMilli,
      yieldVar.variancePct,
      yieldVar.flagged ? 1 : 0,
      packagingCostPaisa,
      overheadCostPaisa,
      totalCostPaisa,
      costPerPacketPaisa,
      outputBatchId,
      input.notes ?? null,
      actor.id,
      runId
    );

    const updated = getProductionRunDetail(db, runId);
    logAudit(db, actor, {
      action: 'PRODUCTION_RUN_COMPLETED',
      entityType: 'production_run',
      entityId: runId,
      summary: `Completed ${run.run_no}: ${input.actualGoodPackets} good pkts (yield var ${yieldVar.variancePct}%), ${damagedPouches} damaged pouches, ${cartonsUsed} cartons`,
      before: run,
      after: updated,
    });
    return updated;
  });
}

export function addProductionOverheads(
  db: DatabaseSync,
  actor: AuditActor,
  runId: number,
  overheads: Array<{
    category: 'LABOUR' | 'GAS_POWER' | 'OTHER';
    description: string;
    amountPaisa: number;
  }>
) {
  return withTransaction(db, () => {
    const run = db
      .prepare('SELECT * FROM production_runs WHERE id = ?')
      .get(runId) as
      | {
          id: number;
          run_no: string;
          product_id: number;
          status: string;
          actual_good_yield_milli: number;
          material_cost_paisa: number;
          packaging_cost_paisa: number;
          overhead_cost_paisa: number;
          total_cost_paisa: number;
          output_batch_id: number | null;
        }
      | undefined;
    if (!run) {
      throw new Error(`Production run #${runId} not found`);
    }

    const insOh = db.prepare(
      `INSERT INTO production_run_overheads (run_id, category, description, amount_paisa, created_by)
       VALUES (?, ?, ?, ?, ?)`
    );

    let addedOverhead = 0;
    for (const oh of overheads) {
      insOh.run(runId, oh.category, oh.description, oh.amountPaisa, actor.id);
      addedOverhead += oh.amountPaisa;
    }

    const newOverhead = run.overhead_cost_paisa + addedOverhead;
    const newTotal = run.material_cost_paisa + run.packaging_cost_paisa + newOverhead;
    const newCostPerPacket = calculateCostPerPacketPaisa(newTotal, run.actual_good_yield_milli);

    db.prepare(
      `UPDATE production_runs
       SET overhead_cost_paisa = ?, total_cost_paisa = ?, cost_per_packet_paisa = ?, updated_by = ?
       WHERE id = ?`
    ).run(newOverhead, newTotal, newCostPerPacket, actor.id, runId);

    // If run already produced output, update batch reference cost and append valuation adjustment to stock_ledger
    if (run.status === 'COMPLETED' && run.output_batch_id && addedOverhead !== 0) {
      db.prepare(`UPDATE batches SET unit_cost_paisa = ? WHERE id = ?`).run(
        newCostPerPacket,
        run.output_batch_id
      );
      appendStockLedger(db, {
        itemId: run.product_id,
        batchId: run.output_batch_id,
        movementType: 'ADJUSTMENT',
        qtyMilli: 0,
        valuePaisa: addedOverhead,
        sourceType: 'PRODUCTION_OVERHEAD',
        sourceId: runId,
        sourceRef: run.run_no,
        notes: `Overhead allocation added to ${run.run_no}: ₹${(addedOverhead / 100).toFixed(2)}`,
        createdBy: actor.id,
      });
    }

    const updated = getProductionRunDetail(db, runId);
    logAudit(db, actor, {
      action: 'PRODUCTION_OVERHEADS_ADDED',
      entityType: 'production_run',
      entityId: runId,
      summary: `Added ₹${(addedOverhead / 100).toFixed(2)} overheads to ${run.run_no}; cost/pkt now ₹${(newCostPerPacket / 100).toFixed(2)}`,
      before: { overhead_cost_paisa: run.overhead_cost_paisa, total_cost_paisa: run.total_cost_paisa },
      after: { overhead_cost_paisa: newOverhead, total_cost_paisa: newTotal, cost_per_packet_paisa: newCostPerPacket },
    });

    return updated;
  });
}

export function getProductionRunDetail(db: DatabaseSync, runId: number) {
  const run = db
    .prepare(
      `SELECT pr.*, p.name AS product_name, p.sku AS product_sku, p.selling_price_paisa, b.name AS bom_name
       FROM production_runs pr
       JOIN items p ON p.id = pr.product_id
       JOIN boms b ON b.id = pr.bom_id
       WHERE pr.id = ?`
    )
    .get(runId) as Record<string, unknown> | undefined;
  if (!run) return null;

  const consumptions = db
    .prepare(
      `SELECT prc.*, i.name AS item_name, i.name_ta AS item_name_ta, i.sku AS item_sku, i.unit_family, i.default_unit
       FROM production_run_consumptions prc
       JOIN items i ON i.id = prc.item_id
       WHERE prc.run_id = ?
       ORDER BY prc.line_type ASC, prc.id ASC`
    )
    .all(runId);

  const overheads = db
    .prepare(
      `SELECT * FROM production_run_overheads WHERE run_id = ? ORDER BY id ASC`
    )
    .all(runId);

  return { ...run, consumptions, overheads };
}

/**
 * Clones an existing BOM to a new pack size (e.g. 200 g -> 500 g sharing the same base dough recipe),
 * scaling expected yield and pouch/carton packaging quantities proportionally.
 */
export function cloneBomToNewPackSize(
  db: DatabaseSync,
  actor: AuditActor,
  params: {
    sourceBomId: number;
    targetProductId: number;
    targetPouchItemId?: number;
    newName?: string;
  }
) {
  return withTransaction(db, () => {
    const srcBom = db
      .prepare(
        `SELECT b.*, p.pack_size_g AS src_pack_size_g, p.packets_per_carton AS src_ppc
         FROM boms b JOIN items p ON p.id = b.product_id
         WHERE b.id = ?`
      )
      .get(params.sourceBomId) as
      | {
          id: number;
          expected_yield_milli: number;
          base_dough_kg: number | null;
          src_pack_size_g: number | null;
        }
      | undefined;
    if (!srcBom) throw new Error(`Source BOM #${params.sourceBomId} not found`);

    const targetProduct = db
      .prepare('SELECT * FROM items WHERE id = ?')
      .get(params.targetProductId) as
      | {
          id: number;
          name: string;
          pack_size_g: number | null;
          packets_per_carton: number | null;
        }
      | undefined;
    if (!targetProduct) throw new Error(`Target product #${params.targetProductId} not found`);

    const srcWeightG = srcBom.src_pack_size_g || 200;
    const tgtWeightG = targetProduct.pack_size_g || 500;
    const expectedPackets = Math.round(((srcBom.expected_yield_milli / 1000) * srcWeightG) / tgtWeightG);
    const expectedYieldMilli = toMilliBase(expectedPackets, 'packet', 'count');

    const newBomId = Number(
      db
        .prepare(
          `INSERT INTO boms (product_id, name, version, expected_yield_milli, yield_unit, base_dough_kg, is_active)
           VALUES (?, ?, 1, ?, 'packet', ?, 1)`
        )
        .run(
          targetProduct.id,
          params.newName || `${targetProduct.name} Batch (Shared Recipe)`,
          expectedYieldMilli,
          srcBom.base_dough_kg
        ).lastInsertRowid
    );

    const srcLines = db
      .prepare(
        `SELECT bl.*, i.sku, i.name FROM bom_lines bl JOIN items i ON i.id = bl.item_id WHERE bl.bom_id = ?`
      )
      .all(srcBom.id) as Array<{
      item_id: number;
      qty_milli: number;
      input_unit: string;
      line_type: 'raw_material' | 'packaging';
      sku: string;
      name: string;
      notes: string | null;
    }>;

    const insLine = db.prepare(
      `INSERT INTO bom_lines (bom_id, item_id, qty_milli, input_unit, line_type, notes) VALUES (?, ?, ?, ?, ?, ?)`
    );

    for (const line of srcLines) {
      if (line.line_type === 'raw_material') {
        insLine.run(newBomId, line.item_id, line.qty_milli, line.input_unit, 'raw_material', line.notes);
      } else {
        const isCarton = line.sku.includes('CTN') || line.name.toLowerCase().includes('carton');
        if (isCarton) {
          const ppc = targetProduct.packets_per_carton || 20;
          const cartons = Math.ceil(expectedPackets / ppc);
          insLine.run(
            newBomId,
            line.item_id,
            toMilliBase(cartons, 'piece', 'count'),
            'piece',
            'packaging',
            `1 carton per ${ppc} packets`
          );
        } else {
          insLine.run(
            newBomId,
            params.targetPouchItemId ?? line.item_id,
            toMilliBase(expectedPackets, 'piece', 'count'),
            'piece',
            'packaging',
            '1 pouch per packet'
          );
        }
      }
    }

    logAudit(db, actor, {
      action: 'BOM_CLONED_PACK_SIZE',
      entityType: 'bom',
      entityId: newBomId,
      summary: `Cloned BOM #${srcBom.id} to ${targetProduct.name} (${expectedPackets} packets/batch)`,
      after: { newBomId, targetProductId: targetProduct.id, expectedPackets },
    });

    return db.prepare('SELECT * FROM boms WHERE id = ?').get(newBomId);
  });
}

export function getProductionPlanSuggestions(db: DatabaseSync) {
  // Pending submitted/approved orders that haven't been dispatched yet vs current FG stock
  const rows = db
    .prepare(
      `SELECT
         i.id AS product_id,
         i.sku,
         i.name,
         i.name_ta,
         COALESCE(vs.balance_milli, 0) AS current_stock_milli,
         COALESCE(SUM(sol.qty_milli), 0) AS pending_order_qty_milli,
         b.id AS bom_id,
         b.expected_yield_milli
       FROM items i
       LEFT JOIN v_item_stock vs ON vs.item_id = i.id
       LEFT JOIN sales_order_lines sol ON sol.product_id = i.id
       LEFT JOIN sales_orders so ON so.id = sol.order_id AND so.status IN ('SUBMITTED', 'APPROVED', 'INVOICED')
       LEFT JOIN boms b ON b.product_id = i.id AND b.is_active = 1
       WHERE i.item_type = 'finished_good'
       GROUP BY i.id, b.id`
    )
    .all() as Array<{
    product_id: number;
    sku: string;
    name: string;
    name_ta: string | null;
    current_stock_milli: number;
    pending_order_qty_milli: number;
    bom_id: number | null;
    expected_yield_milli: number | null;
  }>;

  return rows.map((r) => {
    const shortageMilli = Math.max(0, r.pending_order_qty_milli - r.current_stock_milli);
    const yieldMilli = r.expected_yield_milli || 200000;
    const suggestedBatches = shortageMilli > 0 ? Math.ceil(shortageMilli / yieldMilli) : 0;
    return {
      productId: r.product_id,
      sku: r.sku,
      name: r.name,
      nameTa: r.name_ta,
      currentPackets: r.current_stock_milli / 1000,
      pendingOrderPackets: r.pending_order_qty_milli / 1000,
      shortagePackets: shortageMilli / 1000,
      bomId: r.bom_id,
      expectedYieldPerBatch: yieldMilli / 1000,
      suggestedBatches,
    };
  });
}
