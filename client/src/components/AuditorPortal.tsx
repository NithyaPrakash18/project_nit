import React, { useState, useEffect, useCallback } from 'react';
import {
  FileSpreadsheet,
  FileText,
  Download,
  Lock,
  History,
  AlertTriangle,
} from 'lucide-react';
import { apiFetch, formatInr, formatQtyFromMilli, getAuthDownloadUrl } from '../api';

interface Props {
  readOnlyBadge?: boolean;
}

export const AuditorPortal: React.FC<Props> = ({ readOnlyBadge = true }) => {
  const [tab, setTab] = useState<
    'sales' | 'gst' | 'purchases' | 'stock' | 'production' | 'collections' | 'audit'
  >('sales');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');

  const [salesData, setSalesData] = useState<any>({ invoices: [], byCustomer: [], byProduct: [] });
  const [gstData, setGstData] = useState<any>({ gstr3b: {}, gstr1Supplies: [], hsnSummary: [] });
  const [purchaseData, setPurchaseData] = useState<any>({ purchases: [], lines: [] });
  const [stockData, setStockData] = useState<any>({ summary: [], ledger: [] });
  const [prodData, setProdData] = useState<any[]>([]);
  const [collData, setCollData] = useState<any>({ payments: [], outstandingByCustomer: [], openInvoices: [] });
  const [auditLogs, setAuditLogs] = useState<any[]>([]);

  const qs = (() => {
    const params = new URLSearchParams();
    if (fromDate) params.set('fromDate', fromDate);
    if (toDate) params.set('toDate', toDate);
    const s = params.toString();
    return s ? `?${s}` : '';
  })();

  const loadReports = useCallback(async () => {
    const [s, g, p, st, pr, c, au] = await Promise.all([
      apiFetch(`/api/reports/sales${qs}`),
      apiFetch(`/api/reports/gst${qs}`),
      apiFetch(`/api/reports/purchases${qs}`),
      apiFetch(`/api/reports/stock${qs}`),
      apiFetch<{ runs: any[] }>(`/api/reports/production${qs}`),
      apiFetch(`/api/reports/collections${qs}`),
      apiFetch<{ logs: any[] }>('/api/reports/audit-logs'),
    ]);
    setSalesData(s);
    setGstData(g);
    setPurchaseData(p);
    setStockData(st);
    setProdData(pr.runs);
    setCollData(c);
    setAuditLogs(au.logs);
  }, [qs]);

  useEffect(() => {
    loadReports().catch(() => {});
  }, [loadReports]);

  const exportQuery = (extra?: Record<string, string>) => {
    const params = new URLSearchParams();
    if (fromDate) params.set('fromDate', fromDate);
    if (toDate) params.set('toDate', toDate);
    if (extra) {
      for (const [k, v] of Object.entries(extra)) params.set(k, v);
    }
    const str = params.toString();
    return str ? `?${str}` : '';
  };

  return (
    <div className="space-y-4">
      {/* Filter & Auditor Export Bar */}
      <div className="bg-white rounded-2xl border border-stone-200 p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {readOnlyBadge && (
            <span className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-full bg-slate-100 text-slate-800 border border-slate-300">
              <Lock className="w-3.5 h-3.5" /> Read-Only Auditor Mode
            </span>
          )}
          <div className="flex items-center gap-2 text-xs">
            <label className="text-stone-500 font-medium">From:</label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs"
            />
            <label className="text-stone-500 font-medium">To:</label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <a
            href={getAuthDownloadUrl(`/api/reports/export/xlsx${exportQuery()}`)}
            className="bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold px-3 py-2 rounded-xl inline-flex items-center gap-1.5"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" /> Excel (.xlsx)
          </a>
          <a
            href={getAuthDownloadUrl(`/api/reports/export/pdf${exportQuery()}`)}
            target="_blank"
            rel="noreferrer"
            className="bg-orange-800 hover:bg-orange-900 text-white text-xs font-semibold px-3 py-2 rounded-xl inline-flex items-center gap-1.5"
          >
            <FileText className="w-3.5 h-3.5" /> Auditor Pack (PDF)
          </a>
          <a
            href={getAuthDownloadUrl(`/api/reports/export/csv${exportQuery({ type: tab === 'stock' || tab === 'production' || tab === 'sales' ? tab : 'collections' })}`)}
            className="bg-stone-800 hover:bg-stone-900 text-white text-xs font-semibold px-3 py-2 rounded-xl inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" /> CSV
          </a>
          <a
            href={getAuthDownloadUrl(`/api/reports/export/tally-xml${exportQuery()}`)}
            className="bg-stone-100 hover:bg-stone-200 text-stone-800 border border-stone-300 text-xs font-semibold px-3 py-2 rounded-xl inline-flex items-center gap-1.5"
          >
            Tally XML
          </a>
        </div>
      </div>

      {/* Report Tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'sales', label: '1. Sales Register' },
          { id: 'gst', label: '2. GST (GSTR-1 / 3B)' },
          { id: 'purchases', label: '3. Purchase Register' },
          { id: 'stock', label: '4. Stock Summary & Ledger' },
          { id: 'production', label: '5. Production & Variance' },
          { id: 'collections', label: '6. Collections & Ageing' },
          { id: 'audit', label: 'Audit Trail' },
        ].map((item) => (
          <button
            key={item.id}
            onClick={() => setTab(item.id as any)}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition ${
              tab === item.id
                ? 'bg-orange-800 text-white border-orange-800'
                : 'bg-white text-stone-700 border-stone-200 hover:bg-stone-100'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'sales' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-xs">
            <h3 className="font-bold text-sm text-stone-900 mb-3">Sales Register</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-stone-500 border-b border-stone-200">
                    <th className="py-1.5">Invoice No</th>
                    <th className="py-1.5">Date</th>
                    <th className="py-1.5">Customer</th>
                    <th className="py-1.5">POS</th>
                    <th className="py-1.5 text-right">Taxable</th>
                    <th className="py-1.5 text-right">CGST</th>
                    <th className="py-1.5 text-right">SGST</th>
                    <th className="py-1.5 text-right">IGST</th>
                    <th className="py-1.5 text-right">Total</th>
                    <th className="py-1.5 text-right">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {salesData.invoices.map((inv: any) => (
                    <tr key={inv.id} className="border-b border-stone-100 last:border-0">
                      <td className="py-2 font-mono font-semibold">{inv.invoice_no}</td>
                      <td className="py-2">{inv.invoice_date}</td>
                      <td className="py-2 font-medium">{inv.customer_name}</td>
                      <td className="py-2">{inv.place_of_supply_state_name}</td>
                      <td className="py-2 text-right">{formatInr(inv.taxable_paisa)}</td>
                      <td className="py-2 text-right">{formatInr(inv.cgst_paisa)}</td>
                      <td className="py-2 text-right">{formatInr(inv.sgst_paisa)}</td>
                      <td className="py-2 text-right">{formatInr(inv.igst_paisa)}</td>
                      <td className="py-2 text-right font-bold">{formatInr(inv.total_paisa)}</td>
                      <td className="py-2 text-right">{inv.status}</td>
                    </tr>
                  ))}
                  {salesData.invoices.length === 0 && (
                    <tr>
                      <td colSpan={10} className="py-6 text-center text-stone-500">
                        No invoices in selected date range.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid md:grid-cols-2 gap-4">
            <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-xs">
              <h4 className="font-bold text-sm mb-2">Customer-Wise Sales</h4>
              {salesData.byCustomer.map((c: any) => (
                <div key={c.customer_id} className="flex justify-between py-1.5 text-xs border-b border-stone-100 last:border-0">
                  <span>{c.customer_name} ({c.invoice_count} inv)</span>
                  <span className="font-bold">{formatInr(c.total_paisa)}</span>
                </div>
              ))}
            </div>
            <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-xs">
              <h4 className="font-bold text-sm mb-2">Product-Wise Sales</h4>
              {salesData.byProduct.map((p: any) => (
                <div key={p.product_id} className="flex justify-between py-1.5 text-xs border-b border-stone-100 last:border-0">
                  <span>{p.product_name} ({p.qty_milli / 1000} pkt)</span>
                  <span className="font-bold">{formatInr(p.total_paisa)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'gst' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-xs">
            <h3 className="font-bold text-sm text-stone-900 mb-3">GSTR-3B Outward Supplies Summary</h3>
            <div className="grid grid-cols-2 md:grid-cols-6 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-stone-50 border border-stone-200">
                <div className="text-stone-500">Invoices</div>
                <div className="text-lg font-bold">{gstData.gstr3b?.invoice_count || 0}</div>
              </div>
              <div className="p-3 rounded-xl bg-stone-50 border border-stone-200">
                <div className="text-stone-500">Taxable Value</div>
                <div className="text-lg font-bold">{formatInr(gstData.gstr3b?.total_taxable_paisa || 0)}</div>
              </div>
              <div className="p-3 rounded-xl bg-stone-50 border border-stone-200">
                <div className="text-stone-500">CGST</div>
                <div className="text-lg font-bold">{formatInr(gstData.gstr3b?.total_cgst_paisa || 0)}</div>
              </div>
              <div className="p-3 rounded-xl bg-stone-50 border border-stone-200">
                <div className="text-stone-500">SGST</div>
                <div className="text-lg font-bold">{formatInr(gstData.gstr3b?.total_sgst_paisa || 0)}</div>
              </div>
              <div className="p-3 rounded-xl bg-stone-50 border border-stone-200">
                <div className="text-stone-500">IGST</div>
                <div className="text-lg font-bold">{formatInr(gstData.gstr3b?.total_igst_paisa || 0)}</div>
              </div>
              <div className="p-3 rounded-xl bg-orange-50 border border-orange-200">
                <div className="text-orange-800">Gross Outward</div>
                <div className="text-lg font-extrabold text-orange-900">
                  {formatInr(gstData.gstr3b?.total_invoice_paisa || 0)}
                </div>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-xs">
            <h4 className="font-bold text-sm mb-3">HSN-Wise Outward Summary (GSTR-1 Table 12)</h4>
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-stone-500 border-b border-stone-200">
                  <th className="py-1.5">HSN</th>
                  <th className="py-1.5">Description</th>
                  <th className="py-1.5 text-right">GST %</th>
                  <th className="py-1.5 text-right">Qty (Pkt)</th>
                  <th className="py-1.5 text-right">Taxable</th>
                  <th className="py-1.5 text-right">Total Tax</th>
                </tr>
              </thead>
              <tbody>
                {gstData.hsnSummary.map((h: any, idx: number) => (
                  <tr key={idx} className="border-b border-stone-100 last:border-0">
                    <td className="py-2 font-mono">{h.hsn_code}</td>
                    <td className="py-2 font-medium">{h.description}</td>
                    <td className="py-2 text-right">{h.gst_rate_pct}%</td>
                    <td className="py-2 text-right">{h.total_qty_milli / 1000}</td>
                    <td className="py-2 text-right">{formatInr(h.taxable_paisa)}</td>
                    <td className="py-2 text-right font-bold">
                      {formatInr(h.cgst_paisa + h.sgst_paisa + h.igst_paisa)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'purchases' && (
        <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-xs">
          <h3 className="font-bold text-sm text-stone-900 mb-3">Purchase Register</h3>
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-stone-500 border-b border-stone-200">
                <th className="py-1.5">Purchase No</th>
                <th className="py-1.5">Date</th>
                <th className="py-1.5">Supplier</th>
                <th className="py-1.5">Item</th>
                <th className="py-1.5">Batch</th>
                <th className="py-1.5 text-right">Qty</th>
                <th className="py-1.5 text-right">Rate</th>
                <th className="py-1.5 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {purchaseData.lines.map((pl: any) => {
                const div = pl.input_unit === 'kg' || pl.input_unit === 'L' ? 1000000 : 1000;
                return (
                  <tr key={pl.id} className="border-b border-stone-100 last:border-0">
                    <td className="py-2 font-mono font-semibold">{pl.purchase_no}</td>
                    <td className="py-2">{pl.purchase_date}</td>
                    <td className="py-2">{pl.supplier_name}</td>
                    <td className="py-2 font-medium">{pl.item_name}</td>
                    <td className="py-2 font-mono text-[11px]">{pl.batch_code}</td>
                    <td className="py-2 text-right">
                      {pl.qty_milli / div} {pl.input_unit}
                    </td>
                    <td className="py-2 text-right">{formatInr(pl.unit_rate_paisa)}</td>
                    <td className="py-2 text-right font-bold">{formatInr(pl.line_total_paisa)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'stock' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-xs">
            <h3 className="font-bold text-sm text-stone-900 mb-3">Stock Summary (Opening + Receipts - Issues = Closing)</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-stone-500 border-b border-stone-200">
                    <th className="py-1.5">SKU</th>
                    <th className="py-1.5">Item</th>
                    <th className="py-1.5">Type</th>
                    <th className="py-1.5 text-right">Opening</th>
                    <th className="py-1.5 text-right">Receipts</th>
                    <th className="py-1.5 text-right">Issues</th>
                    <th className="py-1.5 text-right">Closing</th>
                    <th className="py-1.5 text-right">Closing Value</th>
                  </tr>
                </thead>
                <tbody>
                  {stockData.summary.map((s: any) => (
                    <tr key={s.item_id} className="border-b border-stone-100 last:border-0">
                      <td className="py-2 font-mono text-[11px]">{s.sku}</td>
                      <td className="py-2 font-medium">{s.name}</td>
                      <td className="py-2 text-stone-500">{s.item_type}</td>
                      <td className="py-2 text-right">{formatQtyFromMilli(s.opening_milli, s.unit_family, s.default_unit)}</td>
                      <td className="py-2 text-right text-emerald-700">{formatQtyFromMilli(s.receipts_milli, s.unit_family, s.default_unit)}</td>
                      <td className="py-2 text-right text-rose-700">{formatQtyFromMilli(s.issues_milli, s.unit_family, s.default_unit)}</td>
                      <td className="py-2 text-right font-bold">{formatQtyFromMilli(s.closing_milli, s.unit_family, s.default_unit)}</td>
                      <td className="py-2 text-right font-semibold">{formatInr(s.closing_value_paisa)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-xs">
            <h3 className="font-bold text-sm text-stone-900 mb-3">Complete Stock Ledger</h3>
            <div className="overflow-x-auto max-h-80 overflow-y-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-stone-500 border-b border-stone-200">
                    <th className="py-1.5">Source Doc</th>
                    <th className="py-1.5">Movement</th>
                    <th className="py-1.5">Item</th>
                    <th className="py-1.5">Batch</th>
                    <th className="py-1.5 text-right">Qty Delta</th>
                    <th className="py-1.5 text-right">Value Delta</th>
                  </tr>
                </thead>
                <tbody>
                  {stockData.ledger.map((l: any) => (
                    <tr key={l.id} className="border-b border-stone-100 last:border-0">
                      <td className="py-1.5 font-mono">{l.source_ref}</td>
                      <td className="py-1.5">{l.movement_type}</td>
                      <td className="py-1.5 font-medium">{l.item_name}</td>
                      <td className="py-1.5 font-mono text-[11px]">{l.batch_code || '-'}</td>
                      <td className={`py-1.5 text-right font-bold ${l.qty_milli >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                        {l.qty_milli >= 0 ? '+' : ''}
                        {formatQtyFromMilli(l.qty_milli, l.unit_family, l.default_unit)}
                      </td>
                      <td className="py-1.5 text-right">{formatInr(l.value_paisa)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'production' && (
        <div className="space-y-3">
          {prodData.map((r: any) => (
            <div key={r.id} className="bg-white rounded-2xl border border-stone-200 p-5 shadow-xs space-y-2">
              <div className="flex flex-wrap justify-between items-center gap-2">
                <div>
                  <span className="font-bold text-sm">{r.run_no}</span> •{' '}
                  <span className="font-semibold text-stone-700">{r.product_name}</span> ({r.run_date})
                  {r.yield_flagged === 1 && (
                    <span className="ml-2 inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-800">
                      <AlertTriangle className="w-3 h-3" /> Yield {r.yield_variance_pct}%
                    </span>
                  )}
                </div>
                <div className="text-xs font-bold text-orange-900">
                  Cost/Pkt: {formatInr(r.cost_per_packet_paisa)} | Total: {formatInr(r.total_cost_paisa)}
                </div>
              </div>
              <div className="text-xs text-stone-600">
                Planned: {r.planned_yield_milli / 1000} pkt • Good Output: {r.actual_good_yield_milli / 1000} pkt • Damaged Pouches: {r.damaged_pouches_milli / 1000} • Cartons: {r.cartons_used_milli / 1000}
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'collections' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-xs">
            <h3 className="font-bold text-sm text-stone-900 mb-3">Customer Outstanding & Ageing</h3>
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-stone-500 border-b border-stone-200">
                  <th className="py-1.5">Customer</th>
                  <th className="py-1.5 text-right">Invoiced</th>
                  <th className="py-1.5 text-right">Collected</th>
                  <th className="py-1.5 text-right">Outstanding</th>
                  <th className="py-1.5 text-right">0–30 Days</th>
                  <th className="py-1.5 text-right">31–60 Days</th>
                  <th className="py-1.5 text-right">61+ Days</th>
                </tr>
              </thead>
              <tbody>
                {collData.outstandingByCustomer.map((c: any) => (
                  <tr key={c.customerId} className="border-b border-stone-100 last:border-0">
                    <td className="py-2 font-semibold">{c.customerName}</td>
                    <td className="py-2 text-right">{formatInr(c.invoicedPaisa)}</td>
                    <td className="py-2 text-right text-emerald-700">{formatInr(c.paidPaisa)}</td>
                    <td className="py-2 text-right font-bold text-rose-700">{formatInr(c.outstandingPaisa)}</td>
                    <td className="py-2 text-right">{formatInr(c.bucket0_30Paisa)}</td>
                    <td className="py-2 text-right">{formatInr(c.bucket31_60Paisa)}</td>
                    <td className="py-2 text-right">{formatInr(c.bucket61_90Paisa + c.bucket90PlusPaisa)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'audit' && (
        <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-xs space-y-3">
          <h3 className="font-bold text-sm text-stone-900 flex items-center gap-2">
            <History className="w-4 h-4 text-orange-700" /> System Audit Log (User & Timestamped)
          </h3>
          <div className="space-y-2 max-h-[28rem] overflow-y-auto">
            {auditLogs.map((log) => (
              <div key={log.id} className="text-xs border-b border-stone-100 pb-2 last:border-0 flex justify-between gap-4">
                <div>
                  <span className="font-mono font-bold text-orange-900">{log.action}</span>{' '}
                  <span className="text-stone-700">— {log.summary}</span>
                </div>
                <div className="text-right text-stone-500 shrink-0">
                  {log.actor_username} ({log.actor_role}) • {log.created_at}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
