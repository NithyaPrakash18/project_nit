import type { DatabaseSync } from 'node:sqlite';

type SeqKind = 'invoice' | 'credit_note' | 'purchase' | 'run' | 'order' | 'payment';

const SEQ_COLUMN: Record<SeqKind, string> = {
  invoice: 'invoice_seq',
  credit_note: 'credit_note_seq',
  purchase: 'purchase_seq',
  run: 'run_seq',
  order: 'order_seq',
  payment: 'payment_seq',
};

export function nextDocNumber(db: DatabaseSync, kind: SeqKind): string {
  const col = SEQ_COLUMN[kind];
  db.prepare(`UPDATE company_settings SET ${col} = ${col} + 1 WHERE id = 1`).run();
  const row = db
    .prepare(`SELECT current_fy, ${col} AS seq FROM company_settings WHERE id = 1`)
    .get() as { current_fy: string; seq: number };

  const padded = String(row.seq).padStart(4, '0');
  const fyShort = row.current_fy.replace(/^20/, ''); // '2026-27' -> '26-27'

  switch (kind) {
    case 'invoice':
      return `FY${fyShort}/INV/${padded}`;
    case 'credit_note':
      return `FY${fyShort}/CN/${padded}`;
    case 'purchase':
      return `PUR-${padded}`;
    case 'run':
      return `RUN-${padded}`;
    case 'order':
      return `ORD-${padded}`;
    case 'payment':
      return `RCPT-${padded}`;
  }
}
