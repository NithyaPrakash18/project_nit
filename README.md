# Order-to-Audit Manufacturing System — Cauvery Crunch Snacks Pvt. Ltd.

A single-entry **Order-to-Audit** prototype built for the **Centre for Digital Infrastructure, NIT Tiruchirappalli** internship problem statement. Every transaction is entered once at its source and flows automatically across **field sales, GST billing, FEFO dispatch, BOM-driven production, ledger-derived inventory, costing, and monthly auditor reports**.

---

## Stack & Why

- **Backend (`server/`):** **Node.js 24 (built-in `node:sqlite` + WAL ACID transactions) + TypeScript + Express + Zod + PDFKit + ExcelJS**. Using Node's built-in synchronous SQLite engine gives zero native C++ build friction while providing full relational foreign keys, atomic transactions, and append-only ledger integrity.
- **Frontend (`client/`):** **React 19 + TypeScript + Vite + Tailwind CSS**, delivering a mobile-first offline-capable PWA view for field salesmen, a bilingual (English / தமிழ்) tablet interface for production supervisors, and desktop workspaces for factory admin, read-only auditor, and owner.

---

## Quick Start (Single Command)

### Option 1: Local Node.js (`>= 22.13.0` / `24.x`)
```bash
npm run install:all
npm run build
npm start
```
Open **http://localhost:4000** (database auto-seeds Section 5 Benchmark Master Data on first boot).

For hot-reload development (API on `:4000`, Vite UI on `:5173`):
```bash
npm run dev
```

### Option 2: Docker Compose
```bash
docker compose up --build
```
Open **http://localhost:4000**.

### Run Automated Tests & Re-seed Benchmark Data
```bash
npm test          # Runs 15 unit, RBAC API, and Section 5 end-to-end benchmark tests
npm run seed      # Resets & seeds Section 5 Master Data into server/data/factory.db
```

---

## Test Logins (All Roles)

Password for all demo accounts: **`demo123`** (1-click login cards are also available on the login screen).

| Role | Username | Device Target | Access Scope |
| --- | --- | --- | --- |
| Salesman A | `salesman_a` | Mobile PWA | Place orders (offline-capable), view own orders, customer sales, GPS check-in |
| Salesman B | `salesman_b` | Mobile PWA | Place orders for Distributor B (Karnataka), view own orders |
| Factory Admin | `admin` | Desktop | Verify stock, edit/approve/reject orders, GST PDF invoices, FEFO dispatch, payments, Credit Notes |
| Production Supervisor | `production` | Tablet (EN / தமிழ்) | Record purchases, start/complete BOM runs, wastage, overheads, clone BOMs |
| External Auditor | `auditor` | Desktop (**Read-Only**) | View all 6 reports, audit trail, export Excel/PDF/CSV/Tally XML (`403` on writes) |
| Factory Owner | `owner` | Any | Executive KPIs, cost/packet & margin cards, variance & low-stock alerts |

---

## Feature Checklist vs. Section 6 Scope

### Must Have
- [x] Role-based login & enforcement across all 5 roles (`salesman`, `admin`, `production`, `auditor`, `owner`)
- [x] Product, customer, supplier, raw-material, packaging, and BOM masters
- [x] Mobile-friendly order entry & admin verification/approval
- [x] GST Tax Invoice PDF (GSTIN, HSN, taxable value, CGST+SGST vs IGST, FY numbering, amount in words) + WhatsApp share link
- [x] Production run updating raw materials, packaging, scrap, and finished goods automatically
- [x] Planned vs actual consumption & yield with variance % and `>3%` flagging
- [x] Ledger-derived Stock Summary (`Opening + Receipts - Issues ± Adj = Closing`) & traceable Stock Ledger
- [x] Sales Register & Stock Report exportable to Excel (`.xlsx`), CSV, and PDF

### Should Have
- [x] Purchases & supplier records with batch & expiry creation
- [x] Payments, customer outstanding & ageing (`0-30`, `31-60`, `61-90`, `90+` days)
- [x] Cost per packet with material, packaging & overhead breakdown and margin vs selling price
- [x] GST outward summary (`GSTR-1` B2B/B2C + HSN Summary + `GSTR-3B` shape)
- [x] Variance alerts (`>3%` tolerance) & Owner executive dashboard

### Stretch Goals Implemented
- [x] **Offline order capture with idempotent sync** (`localStorage` queue + `Simulate Offline` switch + `/api/orders/sync`)
- [x] **Batch & expiry tracking with FEFO dispatch** (First-Expiry-First-Out automatic batch allocation)
- [x] **Reorder levels & low-stock alerts**
- [x] **Production planning from pending orders** ("shortage X packets → suggested Y batch")
- [x] **Tamil (தமிழ்) language toggle** for floor & field staff
- [x] **Tally-compatible XML voucher export** (`/api/reports/export/tally-xml`)
- [x] **Mock GST IRP e-Invoice v1.1 JSON generator** (`/api/invoices/:id/einvoice`)
- [x] **Salesman GPS visit check-in log** (`/api/visits`)
- [x] **BOM pack-size cloning** (e.g. clone 200 g Murukku BOM to 500 g sharing the same base dough recipe)

---

## Section 5 Benchmark Verification Results

Running Steps 1–9 on the seeded Section 5 Master Data produces these verified results (asserted automatically in `server/tests/benchmark.test.ts`):

| Check | Expected | System Output | Notes |
| --- | --- | --- | --- |
| Flour closing balance | 120 kg | **120 kg** | `100 + 60 − 40 = 120 kg` |
| Oil closing balance | 19.5 L | **19.5 L** | `30 − 10.5 = 19.5 L` |
| Pouches closing balance | 306 | **306 pieces** | `500 − 188 good − 6 damaged = 306` |
| Cartons closing balance | 21 | **21 pieces** | `30 − 9 = 21` |
| Finished goods after run | 238 packets | **238 packets** | `50 opening + 188 produced` |
| Finished goods after Retailer A dispatch | 88 packets | **88 packets** | `238 − 150 dispatched` |
| Yield variance | −6%, flagged | **−6.0%, flagged** | `(188 − 200) / 200 = −6%` (`|−6%| > 3%`) |
| Oil consumption variance | +5%, flagged | **+5.0%, flagged** | `(10.5 − 10) / 10 = +5%` (`|+5%| > 3%`) |
| Retailer A invoice | ₹7,500 + ₹187.50 CGST + ₹187.50 SGST = ₹7,875 | **₹7,875.00** | Intra-state TN (`33`) → TN (`33`) @ 5% GST |
| Retailer A outstanding | ₹3,875 | **₹3,875.00** | `₹7,875.00 − ₹4,000.00 payment` |
| Distributor B order | Shortage of 32 packets flagged; IGST applies | **Shortage 32 pkt flagged; IGST ₹300.00 preview** | `88 avail vs 120 ord`; TN (`33`) → KA (`29`) |
| Cost per packet | Stated with valuation & overhead rule | **₹31.14 / packet** (Margin ₹18.86 / 37.7%) | See breakdown below |

### Costing Calculation (Benchmark Step 8)
- **Valuation Method:** **Moving Weighted Average Cost (WAC)** using exact integer-paisa `BigInt` proportional division (`round(stock_value * issue_qty / stock_qty)`), avoiding intermediate rounding drift:
  - **Flour:** `(100 kg × ₹42 + 60 kg × ₹45) / 160 kg = ₹6,900 / 160 = ₹43.125/kg` → `40 kg × ₹43.125 = ₹1,725.00`
  - **Cooking oil:** `10.5 L × ₹140 = ₹1,470.00`
  - **Salt & spice mix:** `1.2 kg × ₹200 = ₹240.00`
  - **200 g pouches (188 good + 6 damaged = 194 used):** `194 × ₹2.50 = ₹485.00`
  - **Cartons:** `9 × ₹15.00 = ₹135.00`
  - **Direct Material + Packaging:** `₹3,435.00 + ₹620.00 = ₹4,055.00`
- **Overhead Rule:** Direct batch overheads (**Labour ₹1,200 + Gas/Power ₹600 = ₹1,800.00**) are allocated directly to the production run and absorbed across **good saleable packets produced** (`188`), so wastage naturally increases unit cost:
  - **Total Run Cost:** `₹4,055.00 + ₹1,800.00 = ₹5,855.00`
  - **Cost per Packet:** `₹5,855.00 / 188 = ₹31.1436 ≈ ₹31.14`
  - **Gross Margin against ₹50.00 selling price:** `₹18.86 / packet (37.71%)`

---

## Documented Assumptions & Known Gaps

1. **Damaged Pouches Accounting:** The 6 damaged pouches are deducted from pouch stock via `PRODUCTION_SCRAP` ledger movement and their cost (`6 × ₹2.50 = ₹15.00`) is absorbed into the batch packaging cost (`₹485.00` total pouch cost) rather than written off separately, reflecting true unit cost of good output.
2. **Purchase Input GST vs Inventory Cost:** Raw material inventory value is booked net of input GST (standard Indian GST input-tax credit accounting).
3. **Carton Rounding:** 188 packets fill 9 full cartons (180 packets) with 8 loose packets; the 9 cartons entered by the supervisor are consumed directly.
4. **Known Gaps for Production Hardening:** No multi-factory/multi-warehouse support yet; offline queue uses `localStorage` (easily upgradable to IndexedDB + Workbox Service Worker for large catalogs); e-Invoice IRN is a deterministic SHA-256 mock rather than a live NIC IRP integration.
