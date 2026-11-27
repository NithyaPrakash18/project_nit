import React, { useState, useEffect } from 'react';
import {
  TrendingUp,
  AlertTriangle,
  Package,
  IndianRupee,
  ShoppingCart,
  FileBarChart2,
} from 'lucide-react';
import { apiFetch, formatInr, formatQtyFromMilli } from '../api';
import { AuditorPortal } from './AuditorPortal';

export const OwnerPortal: React.FC = () => {
  const [data, setData] = useState<any | null>(null);
  const [showReports, setShowReports] = useState(false);

  useEffect(() => {
    apiFetch('/api/reports/dashboard')
      .then(setData)
      .catch(() => {});
  }, []);

  if (!data) {
    return <div className="p-8 text-center text-sm text-stone-500">Loading executive cockpit...</div>;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-stone-900">Factory Owner Executive Summary</h2>
          <p className="text-xs text-stone-500">
            Live snapshot across Sales, Production Costing, Stock Levels & Receivables
          </p>
        </div>
        <button
          onClick={() => setShowReports((s) => !s)}
          className="inline-flex items-center gap-2 bg-orange-800 hover:bg-orange-900 text-white text-xs font-semibold px-4 py-2 rounded-xl"
        >
          <FileBarChart2 className="w-4 h-4" />
          {showReports ? 'Back to Executive Cockpit' : 'Open Monthly Auditor Reports'}
        </button>
      </div>

      {showReports ? (
        <AuditorPortal readOnlyBadge={false} />
      ) : (
        <>
          {/* KPI Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl border border-stone-200 p-4 shadow-xs">
              <div className="flex items-center justify-between text-xs text-stone-500 mb-1">
                <span>Today's Orders</span>
                <ShoppingCart className="w-4 h-4 text-orange-700" />
              </div>
              <div className="text-2xl font-extrabold text-stone-900">
                {data.ordersSummary?.today_orders || 0}
              </div>
              <div className="text-[11px] text-stone-500 mt-1">
                {data.ordersSummary?.pending_approval_count || 0} pending approval •{' '}
                {data.ordersSummary?.pending_dispatch_count || 0} awaiting dispatch
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-stone-200 p-4 shadow-xs">
              <div className="flex items-center justify-between text-xs text-stone-500 mb-1">
                <span>Total Billed Sales</span>
                <TrendingUp className="w-4 h-4 text-emerald-700" />
              </div>
              <div className="text-2xl font-extrabold text-stone-900">
                {formatInr(data.totalSalesPaisa || 0)}
              </div>
              <div className="text-[11px] text-emerald-700 mt-1">
                Collected: {formatInr(data.totalCollectedPaisa || 0)}
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-stone-200 p-4 shadow-xs">
              <div className="flex items-center justify-between text-xs text-stone-500 mb-1">
                <span>Outstanding Dues</span>
                <IndianRupee className="w-4 h-4 text-rose-700" />
              </div>
              <div className="text-2xl font-extrabold text-rose-700">
                {formatInr(data.totalOutstandingPaisa || 0)}
              </div>
              <div className="text-[11px] text-stone-500 mt-1">Customer receivables</div>
            </div>

            <div className="bg-white rounded-2xl border border-stone-200 p-4 shadow-xs">
              <div className="flex items-center justify-between text-xs text-stone-500 mb-1">
                <span>Alerts (Variance / Low Stock)</span>
                <AlertTriangle className="w-4 h-4 text-amber-600" />
              </div>
              <div className="text-2xl font-extrabold text-amber-700">
                {(data.varianceAlerts?.length || 0) + (data.lowStockAlerts?.length || 0)}
              </div>
              <div className="text-[11px] text-stone-500 mt-1">
                {data.varianceAlerts?.length || 0} variance • {data.lowStockAlerts?.length || 0} low stock
              </div>
            </div>
          </div>

          {/* Cost per Packet & Margin Visualization */}
          <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-xs space-y-4">
            <div>
              <h3 className="font-bold text-sm text-stone-900">Cost per Packet & Gross Margin (WAC + Batch Overheads)</h3>
              <p className="text-xs text-stone-500">
                Valuation: Moving Weighted Average Cost (WAC) for raw/packaging + direct batch overheads (labour, gas/power) divided by good packets produced.
              </p>
            </div>
            <div className="grid md:grid-cols-2 gap-4">
              {data.latestCostPerProduct.map((p: any) => {
                const hasRun = Boolean(p.run_no);
                const selling = p.selling_price_paisa || 0;
                const cost = p.cost_per_packet_paisa || 0;
                const margin = selling - cost;
                const marginPct = selling > 0 ? (margin / selling) * 100 : 0;
                const pkts = (p.actual_good_yield_milli || 0) / 1000;
                const matShare = pkts > 0 ? (p.material_cost_paisa / pkts / selling) * 100 : 0;
                const pkgShare = pkts > 0 ? (p.packaging_cost_paisa / pkts / selling) * 100 : 0;
                const ohShare = pkts > 0 ? (p.overhead_cost_paisa / pkts / selling) * 100 : 0;

                return (
                  <div key={p.product_id} className="rounded-xl border border-stone-200 p-4 space-y-2.5 bg-stone-50/50">
                    <div className="flex justify-between items-start">
                      <div>
                        <div className="font-bold text-sm text-stone-900">{p.name}</div>
                        <div className="text-xs text-stone-500">
                          Selling Price (excl. GST): <strong>{formatInr(selling)}</strong>
                          {hasRun ? ` • Latest Run: ${p.run_no}` : ' • No completed run yet'}
                        </div>
                      </div>
                      {hasRun && (
                        <div className="text-right">
                          <div className="text-base font-extrabold text-orange-900">{formatInr(cost)}/pkt</div>
                          <div className="text-xs font-semibold text-emerald-700">
                            Margin: {formatInr(margin)} ({marginPct.toFixed(1)}%)
                          </div>
                        </div>
                      )}
                    </div>
                    {hasRun && (
                      <div className="space-y-1">
                        <div className="h-3 w-full rounded-full overflow-hidden flex bg-stone-200">
                          <div style={{ width: `${Math.min(100, matShare)}%` }} className="bg-amber-600" title="Raw Material" />
                          <div style={{ width: `${Math.min(100, pkgShare)}%` }} className="bg-orange-400" title="Packaging" />
                          <div style={{ width: `${Math.min(100, ohShare)}%` }} className="bg-stone-600" title="Overheads" />
                          <div style={{ width: `${Math.max(0, marginPct)}%` }} className="bg-emerald-600" title="Gross Margin" />
                        </div>
                        <div className="flex flex-wrap gap-3 text-[10px] text-stone-600">
                          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-amber-600" /> Material</span>
                          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-orange-400" /> Packaging</span>
                          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-stone-600" /> Overheads</span>
                          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-600" /> Margin</span>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Variance & Low Stock Alerts + Live Stock */}
          <div className="grid lg:grid-cols-2 gap-4">
            <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-xs space-y-3">
              <h3 className="font-bold text-sm text-stone-900 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600" /> Production Variance & Reorder Alerts
              </h3>
              {data.varianceAlerts.map((v: any, idx: number) => (
                <div key={idx} className="text-xs rounded-xl bg-rose-50 border border-rose-200 p-3 text-rose-900">
                  <strong>{v.run_no}</strong> ({v.product_name}):
                  {v.yield_flagged === 1 && ` Yield variance ${v.yield_variance_pct}%`}
                  {v.item_flagged === 1 && ` • ${v.item_name} consumption variance ${v.variance_pct >= 0 ? '+' : ''}${v.variance_pct}%`}
                </div>
              ))}
              {data.lowStockAlerts.map((l: any) => (
                <div key={l.item_id} className="text-xs rounded-xl bg-amber-50 border border-amber-200 p-3 text-amber-900">
                  <strong>Low Stock: {l.name}</strong> ({l.sku}) — Below reorder level!
                </div>
              ))}
              {data.varianceAlerts.length === 0 && data.lowStockAlerts.length === 0 && (
                <div className="text-xs text-stone-500 py-4">No active variance or reorder alerts.</div>
              )}
            </div>

            <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-xs space-y-3">
              <h3 className="font-bold text-sm text-stone-900 flex items-center gap-2">
                <Package className="w-4 h-4 text-orange-700" /> Live Inventory Snapshot
              </h3>
              <div className="space-y-1.5">
                {data.stockBalances.map((s: any) => (
                  <div key={s.item_id} className="flex justify-between text-xs py-1.5 border-b border-stone-100 last:border-0">
                    <span className="font-medium text-stone-800">
                      {s.name} <span className="text-stone-400">({s.item_type})</span>
                    </span>
                    <span className="font-bold text-stone-900">
                      {formatQtyFromMilli(s.balance_milli, s.unit_family, s.default_unit)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
