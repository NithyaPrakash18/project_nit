# Design Note — Order-to-Audit System for a Small Food Manufacturer

**Candidate System:** Cauvery Crunch Snacks ERP  
**Target Domain:** Packaged South Indian Snacks Manufacturer (NIT Tiruchirappalli CDI Problem Statement)

---

## 1. Architecture & Data Model

The system links the **Sales Loop** and **Production Loop** at **Finished Goods Stock** using an **append-only `stock_ledger`** as the single source of truth. Stock balances are never overwritten directly; SQL views (`v_item_stock` and `v_batch_stock`) compute live quantities and values directly from `SUM(qty_milli)` and `SUM(value_paisa)`.

```mermaid
erDiagram
    USERS ||--o{ SALES_ORDERS : places
    CUSTOMERS ||--o{ SALES_ORDERS : receives
    SALES_ORDERS ||--|{ SALES_ORDER_LINES : contains
    SALES_ORDERS ||--o| INVOICES : generates
    INVOICES ||--|{ INVOICE_LINES : details
    INVOICES ||--o{ CREDIT_NOTES : cancelled_by
    CUSTOMERS ||--o{ PAYMENTS : makes
    INVOICES ||--o{ PAYMENTS : settles

    ITEMS ||--o{ BOMS : defines
    BOMS ||--|{ BOM_LINES : requires
    SUPPLIERS ||--o{ PURCHASES : supplies
    PURCHASES ||--|{ PURCHASE_LINES : contains
    BOMS ||--o{ PRODUCTION_RUNS : executes
    PRODUCTION_RUNS ||--|{ PRODUCTION_RUN_CONSUMPTIONS : tracks
    PRODUCTION_RUNS ||--o{ PRODUCTION_RUN_OVERHEADS : absorbs

    ITEMS ||--o{ BATCHES : groups
    ITEMS ||--o{ STOCK_LEDGER : tracks
    BATCHES ||--o{ STOCK_LEDGER : tracks
```

### Key Integrity Guarantees
1. **Zero Floating-Point Drift:**
   - All money is stored as **integer paisa** (`INTEGER`, e.g. `₹7,875.00 = 787500`). GST splits (`CGST` + `SGST` vs `IGST`) use `BigInt` basis-point arithmetic (`(taxable * bps + 5000n) / 10000n`).
   - All physical quantities are stored in **integer milli-base units** (`1 g = 1,000`, `1 kg = 1,000,000`, `1 ml = 1,000`, `1 L = 1,000,000`, `1 piece/packet = 1,000`, `1 carton = packets_per_carton * 1,000`). Incompatible unit families (`kg` vs `L`) are rejected at validation time.
2. **Audit Trail & Non-Destructive Corrections:**
   - Every mutation writes an `audit_logs` record (`actor_user_id`, `actor_role`, `action`, `summary`, `before_json`, `after_json`, timestamp).
   - Posted GST invoices are **never deleted**; cancellations issue a sequential `CREDIT_NOTE` (`FY26-27/CN/0001`) and optionally post `CREDIT_NOTE_RETURN` into `stock_ledger`.
3. **Strict RBAC:**
   - `auditor` is enforced read-only (`403 Forbidden` on all non-`GET` routes).
   - `salesman` sees only their own orders and cannot approve/invoice.

---

## 2. Stock Ledger & BOM Variance Computation

### Ledger-Derived Balances
Every business event appends signed rows to `stock_ledger`:
- **Receipts (`+qty_milli`, `+value_paisa`):** `OPENING_BALANCE`, `PURCHASE_RECEIPT`, `PRODUCTION_OUTPUT`, `CREDIT_NOTE_RETURN`.
- **Issues (`-qty_milli`, `-value_paisa`):** `PRODUCTION_ISSUE`, `PRODUCTION_SCRAP`, `SALES_DISPATCH`.

For any reporting window `[fromDate, toDate]`, the Stock Summary report computes:
$$\text{Closing} = \text{Opening}_{< \text{from}} + \text{Receipts}_{[\text{from},\text{to}]} - \text{Issues}_{[\text{from},\text{to}]} \pm \text{Adjustments}_{[\text{from},\text{to}]}$$

### Production Run & Variance Flow
1. **Start Run (Raw Material Issue):** Scales BOM lines by `batchMultiplier` to compute `planned_qty_milli`. Actual issued quantities are deducted via FEFO/WAC and compared against planned:
   $$\text{Variance \%} = \frac{\text{Actual} - \text{Planned}}{\text{Planned}} \times 100$$
   Any line where $|\text{Variance \%}| > 3.0\%$ is flagged (`flagged = 1`). In the benchmark: `10.5 L` oil vs `10 L` planned → `+5.0%` (**flagged**).
2. **Complete Run (Output & Packaging):** Records `actual_good_yield_milli` (188 pkts), `damaged_pouches_milli` (6 pcs via `PRODUCTION_SCRAP`), and `cartons_used_milli` (9 pcs). Creates a finished-goods batch with expiry date (`mfg_date + shelf_life_days`) and posts `PRODUCTION_OUTPUT`. Yield variance `(188 - 200)/200 = -6.0%` is flagged.
3. **Physical FEFO Dispatch:** Sales dispatches pick from active FG batches ordered by `expiry_date ASC, batch_id ASC`, ensuring oldest-expiring food stock leaves the factory first.

---

## 3. Costing & Inventory Valuation Method

### Valuation: Moving Weighted Average Cost (WAC)
Selected over Last Price (distorts margins on volatile oil/flour prices) and pure lot FIFO (unrealistic when flour bags are emptied into a shared mixing hopper).

When issuing `issueQtyMilli` from current ledger balance `(stockQtyMilli, stockValuePaisa)`, the issue value is computed directly from total stock value:
$$\text{Issue Value (paisa)} = \text{round}\left(\frac{\text{stockValuePaisa} \times \text{issueQtyMilli}}{\text{stockQtyMilli}}\right)$$
Using `BigInt` arithmetic guarantees `160 kg` flour worth `₹6,900` (`₹43.125/kg`) issues `40 kg` at **exact `₹1,725.00`** with zero half-paisa rounding error.

### Overhead Allocation & Cost per Packet
Factory overheads (`LABOUR`, `GAS_POWER`, `OTHER`) are attached directly to the production run and divided across **good saleable packets** (`actual_good_yield_milli / 1000`), so material wastage and yield shortfalls accurately surface in unit cost:
- Benchmark Run Cost: `₹3,435.00` (raw) `+ ₹620.00` (packaging incl. 6 scrap pouches) `+ ₹1,800.00` (overheads) `= ₹5,855.00`
- **Cost per Packet:** `₹5,855.00 / 188 = ₹31.14` (Gross Margin `₹18.86` / `37.7%` against `₹50.00` ex-GST selling price).

---

## 4. Extensibility (Pack-Size Sharing Example)
`boms` store `base_dough_kg` and link to `items` carrying `pack_size_g` and `packets_per_carton`. Adding a new **500 g Murukku** SKU sharing the same `40 kg` dough recipe requires no duplicate recipe engineering: `POST /api/master/boms/:id/clone-pack` scales `expected_yield` proportionally (`200 × 200g / 500g = 80 packets`) and swaps packaging lines automatically.
