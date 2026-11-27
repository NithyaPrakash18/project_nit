import type { DatabaseSync } from 'node:sqlite';
import { calculateWacIssueValuePaisa } from '../domain/costing.js';

export interface ItemStockRow {
  item_id: number;
  sku: string;
  name: string;
  item_type: 'raw_material' | 'packaging' | 'finished_good';
  unit_family: 'mass' | 'volume' | 'count';
  default_unit: string;
  packets_per_carton: number | null;
  reorder_level_milli: number;
  balance_milli: number;
  balance_value_paisa: number;
}

export interface BatchStockRow {
  batch_id: number;
  batch_code: string;
  item_id: number;
  mfg_date: string;
  expiry_date: string;
  source_type: string;
  balance_milli: number;
}

export type MovementType =
  | 'OPENING_BALANCE'
  | 'PURCHASE_RECEIPT'
  | 'PRODUCTION_ISSUE'
  | 'PRODUCTION_SCRAP'
  | 'PRODUCTION_OUTPUT'
  | 'SALES_DISPATCH'
  | 'CREDIT_NOTE_RETURN'
  | 'ADJUSTMENT';

export function getItemStock(db: DatabaseSync, itemId: number): ItemStockRow {
  const row = db
    .prepare('SELECT * FROM v_item_stock WHERE item_id = ?')
    .get(itemId) as ItemStockRow | undefined;
  if (!row) {
    throw new Error(`Item #${itemId} not found`);
  }
  return row;
}

export function getFefoBatches(db: DatabaseSync, itemId: number): BatchStockRow[] {
  return db
    .prepare(
      `SELECT * FROM v_batch_stock
       WHERE item_id = ? AND balance_milli > 0
       ORDER BY expiry_date ASC, batch_id ASC`
    )
    .all(itemId) as unknown as BatchStockRow[];
}

export function appendStockLedger(
  db: DatabaseSync,
  entry: {
    itemId: number;
    batchId?: number | null;
    movementType: MovementType;
    qtyMilli: number;
    valuePaisa: number;
    sourceType: string;
    sourceId: number;
    sourceRef: string;
    notes?: string | null;
    createdBy?: number | null;
  }
): number {
  const res = db
    .prepare(
      `INSERT INTO stock_ledger
        (item_id, batch_id, movement_type, qty_milli, value_paisa, source_type, source_id, source_ref, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      entry.itemId,
      entry.batchId ?? null,
      entry.movementType,
      entry.qtyMilli,
      entry.valuePaisa,
      entry.sourceType,
      entry.sourceId,
      entry.sourceRef,
      entry.notes ?? null,
      entry.createdBy ?? null
    );
  return Number(res.lastInsertRowid);
}

/**
 * Issues quantity from an item using FEFO batch picking (First-Expiry-First-Out)
 * and Moving Weighted Average Cost (WAC) valuation.
 * Throws if insufficient stock.
 */
export function issueStockFefoWithWac(
  db: DatabaseSync,
  params: {
    itemId: number;
    qtyMilli: number;
    movementType: 'PRODUCTION_ISSUE' | 'PRODUCTION_SCRAP' | 'SALES_DISPATCH';
    sourceType: string;
    sourceId: number;
    sourceRef: string;
    notes?: string | null;
    createdBy?: number | null;
  }
): { totalValuePaisa: number; batchAllocations: Array<{ batchId: number | null; batchCode: string | null; qtyMilli: number }> } {
  const stock = getItemStock(db, params.itemId);
  if (stock.balance_milli < params.qtyMilli) {
    throw new Error(
      `Insufficient stock for ${stock.name} (${stock.sku}): available ${stock.balance_milli / 1000}, required ${params.qtyMilli / 1000}`
    );
  }

  const totalIssueValue = calculateWacIssueValuePaisa(
    stock.balance_milli,
    stock.balance_value_paisa,
    params.qtyMilli
  );

  const batches = getFefoBatches(db, params.itemId);
  let remaining = params.qtyMilli;
  let remainingValue = totalIssueValue;
  const allocations: Array<{ batchId: number | null; batchCode: string | null; qtyMilli: number }> = [];

  for (const batch of batches) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, batch.balance_milli);
    const valShare =
      take === remaining
        ? remainingValue
        : Math.round((totalIssueValue * take) / params.qtyMilli);

    appendStockLedger(db, {
      itemId: params.itemId,
      batchId: batch.batch_id,
      movementType: params.movementType,
      qtyMilli: -take,
      valuePaisa: -valShare,
      sourceType: params.sourceType,
      sourceId: params.sourceId,
      sourceRef: params.sourceRef,
      notes: params.notes,
      createdBy: params.createdBy,
    });

    allocations.push({ batchId: batch.batch_id, batchCode: batch.batch_code, qtyMilli: take });
    remaining -= take;
    remainingValue -= valShare;
  }

  // Fallback if unbatched stock existed
  if (remaining > 0) {
    appendStockLedger(db, {
      itemId: params.itemId,
      batchId: null,
      movementType: params.movementType,
      qtyMilli: -remaining,
      valuePaisa: -remainingValue,
      sourceType: params.sourceType,
      sourceId: params.sourceId,
      sourceRef: params.sourceRef,
      notes: params.notes,
      createdBy: params.createdBy,
    });
    allocations.push({ batchId: null, batchCode: null, qtyMilli: remaining });
  }

  return { totalValuePaisa: totalIssueValue, batchAllocations: allocations };
}
