import React, { useState, useEffect, useCallback } from 'react';
import {
  Factory,
  PackagePlus,
  BookOpen,
  Boxes,
  AlertTriangle,
  CheckCircle2,
  PlusCircle,
  Copy,
} from 'lucide-react';
import { apiFetch, formatInr, formatQtyFromMilli } from '../api';
import { t, type Lang } from '../i18n';
import type { Bom, Item, ProductionRun, Supplier } from '../types';

interface Props {
  lang: Lang;
}

export const ProductionPortal: React.FC<Props> = ({ lang }) => {
  const [tab, setTab] = useState<'runs' | 'purchase' | 'boms' | 'stock'>('runs');
  const [boms, setBoms] = useState<Bom[]>([]);
  const [runs, setRuns] = useState<ProductionRun[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [batches, setBatches] = useState<any[]>([]);
  const [planning, setPlanning] = useState<any[]>([]);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Start Run state
  const [selectedBomId, setSelectedBomId] = useState<number>(0);
  const [batchMultiplier, setBatchMultiplier] = useState<number>(1);
  const [rawInputs, setRawInputs] = useState<Record<number, number>>({});

  // Complete Run inline state (keyed by run id)
  const [completeForm, setCompleteForm] = useState<
    Record<number, { goodPackets: string; damagedPouches: string; cartonsUsed: string }>
  >({});

  // Add Overhead inline state (keyed by run id)
  const [ohForm, setOhForm] = useState<
    Record<number, { labourInr: string; gasPowerInr: string; otherInr: string }>
  >({});

  // Purchase state
  const [purSupplierId, setPurSupplierId] = useState<number>(0);
  const [purItemId, setPurItemId] = useState<number>(0);
  const [purQty, setPurQty] = useState<string>('60');
  const [purRateInr, setPurRateInr] = useState<string>('45');
  const [purInvNo, setPurInvNo] = useState<string>('CAM-2026-101');
  const [purchases, setPurchases] = useState<any[]>([]);

  // BOM Clone state
  const [cloneSourceBomId, setCloneSourceBomId] = useState<number>(0);
  const [newSku, setNewSku] = useState('FG-MRK-500');
  const [newProdName, setNewProdName] = useState('Murukku 500 g');
  const [newPackSizeG, setNewPackSizeG] = useState('500');
  const [newPriceInr, setNewPriceInr] = useState('120');

  const loadAll = useCallback(async () => {
    const [bRes, rRes, iRes, sRes, batRes, plRes, purRes] = await Promise.all([
      apiFetch<{ boms: Bom[] }>('/api/master/boms'),
      apiFetch<{ runs: ProductionRun[] }>('/api/production/runs'),
      apiFetch<{ items: Item[] }>('/api/master/items'),
      apiFetch<{ suppliers: Supplier[] }>('/api/master/suppliers'),
      apiFetch<{ batches: any[] }>('/api/inventory/batches'),
      apiFetch<{ suggestions: any[] }>('/api/production/planning'),
      apiFetch<{ purchases: any[] }>('/api/purchases'),
    ]);

    setBoms(bRes.boms);
    setRuns(rRes.runs);
    setItems(iRes.items);
    setSuppliers(sRes.suppliers);
    setBatches(batRes.batches);
    setPlanning(plRes.suggestions);
    setPurchases(purRes.purchases);

    if (!selectedBomId && bRes.boms.length > 0) {
      setSelectedBomId(bRes.boms[0].id);
      setCloneSourceBomId(bRes.boms[0].id);
    }
    if (!purSupplierId && sRes.suppliers.length > 0) {
      setPurSupplierId(sRes.suppliers[0].id);
    }
    if (!purItemId && iRes.items.length > 0) {
      const firstRaw = iRes.items.find((i) => i.item_type !== 'finished_good');
      if (firstRaw) setPurItemId(firstRaw.id);
    }
  }, [selectedBomId, purSupplierId, purItemId]);

  useEffect(() => {
    loadAll().catch((e) => setBanner({ type: 'err', text: e.message }));
  }, [loadAll]);

  const activeBom = boms.find((b) => b.id === selectedBomId);

  // Pre-fill raw inputs whenever activeBom or multiplier changes
  useEffect(() => {
    if (!activeBom) return;
    const defaults: Record<number, number> = {};
    for (const line of activeBom.lines) {
      if (line.line_type === 'raw_material') {
        const div = line.unit_family === 'count' ? 1000 : 1000000;
        defaults[line.item_id] = Number(((line.qty_milli / div) * batchMultiplier).toFixed(3));
      }
    }
    setRawInputs(defaults);
  }, [activeBom, batchMultiplier]);

  async function handleStartRun(e: React.FormEvent) {
    e.preventDefault();
    if (!activeBom) return;
    setBanner(null);
    try {
      const rawIssues = activeBom.lines
        .filter((l) => l.line_type === 'raw_material')
        .map((l) => ({
          itemId: l.item_id,
          actualQty: rawInputs[l.item_id] ?? 0,
          unit: l.input_unit,
        }));
      const res = await apiFetch<{ run: ProductionRun }>('/api/production/runs/start', {
        method: 'POST',
        body: JSON.stringify({
          bomId: activeBom.id,
          batchMultiplier,
          rawIssues,
        }),
      });
      setBanner({
        type: 'ok',
        text: `Started ${res.run.run_no}! Raw materials deducted from ledger.`,
      });
      await loadAll();
    } catch (err: any) {
      setBanner({ type: 'err', text: err.message });
    }
  }

  async function handleCompleteRun(run: ProductionRun) {
    const f = completeForm[run.id] || {
      goodPackets: String(run.planned_yield_milli / 1000),
      damagedPouches: '0',
      cartonsUsed: String(Math.floor(run.planned_yield_milli / 1000 / 20)),
    };
    setBanner(null);
    try {
      await apiFetch(`/api/production/runs/${run.id}/complete`, {
        method: 'POST',
        body: JSON.stringify({
          actualGoodPackets: Number(f.goodPackets),
          damagedPouches: Number(f.damagedPouches || 0),
          cartonsUsed: Number(f.cartonsUsed || 0),
        }),
      });
      setBanner({
        type: 'ok',
        text: `Completed ${run.run_no}! Packaging consumed & Finished Goods stock updated.`,
      });
      await loadAll();
    } catch (err: any) {
      setBanner({ type: 'err', text: err.message });
    }
  }

  async function handleAddOverheads(run: ProductionRun) {
    const f = ohForm[run.id] || { labourInr: '1200', gasPowerInr: '600', otherInr: '0' };
    const overheads: Array<{ category: 'LABOUR' | 'GAS_POWER' | 'OTHER'; description: string; amountPaisa: number }> = [];
    if (Number(f.labourInr) > 0) {
      overheads.push({
        category: 'LABOUR',
        description: 'Batch labour',
        amountPaisa: Math.round(Number(f.labourInr) * 100),
      });
    }
    if (Number(f.gasPowerInr) > 0) {
      overheads.push({
        category: 'GAS_POWER',
        description: 'Gas & electricity',
        amountPaisa: Math.round(Number(f.gasPowerInr) * 100),
      });
    }
    if (Number(f.otherInr) > 0) {
      overheads.push({
        category: 'OTHER',
        description: 'Other factory overheads',
        amountPaisa: Math.round(Number(f.otherInr) * 100),
      });
    }
    if (overheads.length === 0) return;
    setBanner(null);
    try {
      await apiFetch(`/api/production/runs/${run.id}/overheads`, {
        method: 'POST',
        body: JSON.stringify({ overheads }),
      });
      setBanner({ type: 'ok', text: `Overheads allocated to ${run.run_no} & cost/packet updated!` });
      await loadAll();
    } catch (err: any) {
      setBanner({ type: 'err', text: err.message });
    }
  }

  async function handleRecordPurchase(e: React.FormEvent) {
    e.preventDefault();
    const item = items.find((i) => i.id === purItemId);
    if (!item || !purSupplierId) return;
    setBanner(null);
    try {
      await apiFetch('/api/purchases', {
        method: 'POST',
        body: JSON.stringify({
          supplierId: purSupplierId,
          supplierInvoiceNo: purInvNo,
          purchaseDate: new Date().toISOString().slice(0, 10),
          lines: [
            {
              itemId: item.id,
              qty: Number(purQty),
              unit: item.default_unit,
              unitRatePaisa: Math.round(Number(purRateInr) * 100),
            },
          ],
        }),
      });
      setBanner({
        type: 'ok',
        text: `Purchase recorded: ${purQty} ${item.default_unit} ${item.name} @ ₹${purRateInr}/${item.default_unit}`,
      });
      await loadAll();
    } catch (err: any) {
      setBanner({ type: 'err', text: err.message });
    }
  }

  async function handleCloneBom(e: React.FormEvent) {
    e.preventDefault();
    setBanner(null);
    try {
      const createdItemRes = await apiFetch<{ item: Item }>('/api/master/items', {
        method: 'POST',
        body: JSON.stringify({
          sku: newSku,
          name: newProdName,
          itemType: 'finished_good',
          unitFamily: 'count',
          defaultUnit: 'packet',
          packSizeG: Number(newPackSizeG),
          packetsPerCarton: 10,
          hsnCode: '21069099',
          gstRateBps: 500,
          sellingPricePaisa: Math.round(Number(newPriceInr) * 100),
          reorderLevel: 30,
          shelfLifeDays: 60,
        }),
      });
      await apiFetch(`/api/master/boms/${cloneSourceBomId}/clone-pack`, {
        method: 'POST',
        body: JSON.stringify({ targetProductId: createdItemRes.item.id }),
      });
      setBanner({
        type: 'ok',
        text: `Created ${newProdName} and cloned shared dough BOM automatically!`,
      });
      await loadAll();
    } catch (err: any) {
      setBanner({ type: 'err', text: err.message });
    }
  }

  const actionablePlans = planning.filter((p) => p.shortagePackets > 0);

  return (
    <div className="space-y-4">
      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'runs', label: t('productionRuns', lang), icon: <Factory className="w-4 h-4" /> },
          { id: 'purchase', label: t('recordPurchase', lang), icon: <PackagePlus className="w-4 h-4" /> },
          { id: 'boms', label: t('bomRecipes', lang), icon: <BookOpen className="w-4 h-4" /> },
          { id: 'stock', label: t('stockBatches', lang), icon: <Boxes className="w-4 h-4" /> },
        ].map((item) => (
          <button
            key={item.id}
            onClick={() => setTab(item.id as any)}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold border transition ${
              tab === item.id
                ? 'bg-orange-800 text-white border-orange-800 shadow-xs'
                : 'bg-white text-stone-700 border-stone-200 hover:bg-stone-100'
            }`}
          >
            {item.icon}
            {item.label}
          </button>
        ))}
      </div>

      {/* Production Planning Banner (Stretch Goal) */}
      {actionablePlans.length > 0 && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-950">
              <div className="font-bold">Production Planning Suggestion (From Pending Orders)</div>
              {actionablePlans.map((p) => (
                <div key={p.productId}>
                  <strong>{p.name}</strong>: Pending orders need <strong>{p.pendingOrderPackets} pkt</strong>, available{' '}
                  <strong>{p.currentPackets} pkt</strong> (short <strong>{p.shortagePackets} pkt</strong>) → Suggested:{' '}
                  <span className="font-bold underline">{p.suggestedBatches} batch(es)</span>
                </div>
              ))}
            </div>
          </div>
          {actionablePlans[0]?.bomId && (
            <button
              type="button"
              onClick={() => {
                setTab('runs');
                setSelectedBomId(actionablePlans[0].bomId);
                setBatchMultiplier(actionablePlans[0].suggestedBatches);
              }}
              className="text-xs bg-amber-700 hover:bg-amber-800 text-white font-semibold px-3 py-2 rounded-xl"
            >
              Load Suggested Batch
            </button>
          )}
        </div>
      )}

      {banner && (
        <div
          className={`p-3 rounded-xl text-xs font-medium border ${
            banner.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          {banner.text}
        </div>
      )}

      {tab === 'runs' && (
        <div className="grid lg:grid-cols-12 gap-5 items-start">
          {/* Start Production Run Form */}
          <form
            onSubmit={handleStartRun}
            className="lg:col-span-5 bg-white rounded-2xl border border-stone-200 p-5 shadow-xs space-y-4"
          >
            <h3 className="font-bold text-sm text-stone-900 flex items-center gap-2">
              <PlusCircle className="w-4 h-4 text-orange-700" />
              {t('startRun', lang)}
            </h3>

            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2">
                <label className="block text-xs font-medium text-stone-600 mb-1">Recipe / BOM</label>
                <select
                  value={selectedBomId}
                  onChange={(e) => setSelectedBomId(Number(e.target.value))}
                  className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm bg-stone-50"
                >
                  {boms.map((b) => (
                    <option key={b.id} value={b.id}>
                      {lang === 'ta' && b.product_name_ta ? b.product_name_ta : b.product_name} ({b.expected_yield_milli / 1000} pkt/batch)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-600 mb-1">Batches</label>
                <input
                  type="number"
                  step="0.5"
                  min="0.5"
                  value={batchMultiplier}
                  onChange={(e) => setBatchMultiplier(Number(e.target.value) || 1)}
                  className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm font-bold"
                />
              </div>
            </div>

            {activeBom && (
              <div className="space-y-2.5">
                <div className="text-xs font-semibold text-stone-600 flex justify-between">
                  <span>Raw Material Issues (vs BOM Planned)</span>
                  <span className="text-orange-800">
                    Expected: {Math.round((activeBom.expected_yield_milli / 1000) * batchMultiplier)} pkt
                  </span>
                </div>
                {activeBom.lines
                  .filter((l) => l.line_type === 'raw_material')
                  .map((line) => {
                    const div = line.unit_family === 'count' ? 1000 : 1000000;
                    const planned = Number(((line.qty_milli / div) * batchMultiplier).toFixed(3));
                    const actual = rawInputs[line.item_id] ?? planned;
                    const varPct = planned > 0 ? ((actual - planned) / planned) * 100 : 0;
                    const flagged = Math.abs(varPct) > 3.0;
                    const avail = line.current_stock_milli / div;
                    return (
                      <div
                        key={line.id}
                        className={`rounded-xl border p-3 ${
                          flagged ? 'border-rose-300 bg-rose-50/60' : 'border-stone-200 bg-stone-50/50'
                        }`}
                      >
                        <div className="flex items-center justify-between text-xs mb-1.5">
                          <span className="font-bold text-stone-900">
                            {lang === 'ta' && line.item_name_ta ? line.item_name_ta : line.item_name}
                          </span>
                          <span className="text-stone-500">
                            Avail: {avail.toFixed(2)} {line.input_unit}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="text-[11px] text-stone-600 flex-1">
                            {t('planned', lang)}: <strong>{planned} {line.input_unit}</strong>
                          </div>
                          <input
                            type="number"
                            step="0.1"
                            min="0"
                            value={actual}
                            onChange={(e) =>
                              setRawInputs((prev) => ({
                                ...prev,
                                [line.item_id]: Number(e.target.value),
                              }))
                            }
                            className="w-24 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-sm font-bold text-right"
                          />
                          <span className="text-xs font-medium text-stone-600 w-8">{line.input_unit}</span>
                          <span
                            className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                              flagged
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {varPct >= 0 ? '+' : ''}
                            {varPct.toFixed(1)}%
                          </span>
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}

            <button
              type="submit"
              className="w-full bg-orange-800 hover:bg-orange-900 text-white font-semibold py-2.5 rounded-xl text-sm transition"
            >
              {t('startRun', lang)}
            </button>
          </form>

          {/* Production Runs List */}
          <div className="lg:col-span-7 space-y-4">
            {runs.map((run) => {
              const cf = completeForm[run.id] || {
                goodPackets: String(run.planned_yield_milli / 1000),
                damagedPouches: '0',
                cartonsUsed: String(Math.floor(run.planned_yield_milli / 1000 / 20)),
              };
              const oh = ohForm[run.id] || {
                labourInr: '1200',
                gasPowerInr: '600',
                otherInr: '0',
              };
              const marginPaisa = run.selling_price_paisa - run.cost_per_packet_paisa;
              const marginPct =
                run.selling_price_paisa > 0 ? (marginPaisa / run.selling_price_paisa) * 100 : 0;

              return (
                <div key={run.id} className="bg-white rounded-2xl border border-stone-200 p-5 shadow-xs space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-base text-stone-900">{run.run_no}</span>
                        <span
                          className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                            run.status === 'COMPLETED'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {run.status}
                        </span>
                        {run.yield_flagged === 1 && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-800">
                            <AlertTriangle className="w-3 h-3" /> Yield {run.yield_variance_pct}% FLAGGED
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-stone-500">
                        {run.product_name} • {run.run_date} • Planned: {run.planned_yield_milli / 1000} pkt
                        {run.status === 'COMPLETED' && ` • Good Output: ${run.actual_good_yield_milli / 1000} pkt`}
                      </div>
                    </div>
                    {run.status === 'COMPLETED' && (
                      <div className="text-right">
                        <div className="text-xs text-stone-500">Cost / Packet</div>
                        <div className="text-lg font-extrabold text-orange-900">
                          {formatInr(run.cost_per_packet_paisa)}
                        </div>
                        <div className="text-[11px] text-emerald-700 font-medium">
                          Margin vs {formatInr(run.selling_price_paisa)}: {formatInr(marginPaisa)} ({marginPct.toFixed(1)}%)
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Planned vs Actual Consumption Table */}
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="text-left text-stone-500 border-b border-stone-200">
                          <th className="py-1.5">Item</th>
                          <th className="py-1.5 text-right">{t('planned', lang)}</th>
                          <th className="py-1.5 text-right">{t('actual', lang)}</th>
                          <th className="py-1.5 text-right">{t('variance', lang)}</th>
                          <th className="py-1.5 text-right">Cost</th>
                        </tr>
                      </thead>
                      <tbody>
                        {run.consumptions.map((c) => {
                          const div = c.input_unit === 'kg' || c.input_unit === 'L' ? 1000000 : 1000;
                          return (
                            <tr key={c.id} className="border-b border-stone-100 last:border-0">
                              <td className="py-1.5 font-medium text-stone-800">
                                {lang === 'ta' && c.item_name_ta ? c.item_name_ta : c.item_name}
                                {c.scrap_qty_milli > 0 && (
                                  <span className="ml-1.5 text-[10px] text-rose-700 font-semibold">
                                    (incl. {c.scrap_qty_milli / 1000} damaged)
                                  </span>
                                )}
                              </td>
                              <td className="py-1.5 text-right">
                                {(c.planned_qty_milli / div).toFixed(2)} {c.input_unit}
                              </td>
                              <td className="py-1.5 text-right font-semibold">
                                {(c.actual_qty_milli / div).toFixed(2)} {c.input_unit}
                              </td>
                              <td className="py-1.5 text-right">
                                <span
                                  className={`px-1.5 py-0.5 rounded-full font-bold ${
                                    c.flagged
                                      ? 'bg-rose-100 text-rose-800'
                                      : 'text-stone-600'
                                  }`}
                                >
                                  {c.variance_pct >= 0 ? '+' : ''}
                                  {c.variance_pct}% {c.flagged ? '!' : ''}
                                </span>
                              </td>
                              <td className="py-1.5 text-right">{formatInr(c.cost_paisa)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Step 3: Complete Run Form */}
                  {run.status === 'IN_PROGRESS' && (
                    <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5 space-y-3">
                      <div className="text-xs font-bold text-amber-950">{t('completeRun', lang)}</div>
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="block text-[11px] text-stone-700 mb-1">
                            {t('goodPackets', lang)}
                          </label>
                          <input
                            type="number"
                            value={cf.goodPackets}
                            onChange={(e) =>
                              setCompleteForm((p) => ({
                                ...p,
                                [run.id]: { ...cf, goodPackets: e.target.value },
                              }))
                            }
                            className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-sm font-bold"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-stone-700 mb-1">
                            {t('damagedPouches', lang)}
                          </label>
                          <input
                            type="number"
                            value={cf.damagedPouches}
                            onChange={(e) =>
                              setCompleteForm((p) => ({
                                ...p,
                                [run.id]: { ...cf, damagedPouches: e.target.value },
                              }))
                            }
                            className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-sm font-bold"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-stone-700 mb-1">
                            {t('cartonsUsed', lang)}
                          </label>
                          <input
                            type="number"
                            value={cf.cartonsUsed}
                            onChange={(e) =>
                              setCompleteForm((p) => ({
                                ...p,
                                [run.id]: { ...cf, cartonsUsed: e.target.value },
                              }))
                            }
                            className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-sm font-bold"
                          />
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCompleteRun(run)}
                        className="w-full bg-emerald-700 hover:bg-emerald-800 text-white font-semibold py-2 rounded-lg text-xs flex items-center justify-center gap-1.5"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        {t('completeRun', lang)}
                      </button>
                    </div>
                  )}

                  {/* Step 8: Cost Summary & Overhead Allocation */}
                  <div className="rounded-xl bg-stone-50 border border-stone-200 p-3 space-y-2">
                    <div className="flex flex-wrap gap-4 text-xs">
                      <span>Raw Material: <strong>{formatInr(run.material_cost_paisa)}</strong></span>
                      <span>Packaging: <strong>{formatInr(run.packaging_cost_paisa)}</strong></span>
                      <span>Overheads: <strong>{formatInr(run.overhead_cost_paisa)}</strong></span>
                      <span>Total Run Cost: <strong className="text-orange-900">{formatInr(run.total_cost_paisa)}</strong></span>
                    </div>

                    {run.overheads.length > 0 && (
                      <div className="text-[11px] text-stone-600 flex flex-wrap gap-2">
                        {run.overheads.map((o) => (
                          <span key={o.id} className="px-2 py-0.5 rounded bg-white border border-stone-200">
                            {o.category}: {formatInr(o.amount_paisa)}
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="pt-2 border-t border-stone-200 flex flex-wrap items-end gap-2">
                      <div>
                        <label className="block text-[10px] text-stone-500">Labour (₹)</label>
                        <input
                          type="number"
                          value={oh.labourInr}
                          onChange={(e) =>
                            setOhForm((p) => ({ ...p, [run.id]: { ...oh, labourInr: e.target.value } }))
                          }
                          className="w-24 rounded-lg border border-stone-300 bg-white px-2 py-1 text-xs font-semibold"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-stone-500">Gas / Power (₹)</label>
                        <input
                          type="number"
                          value={oh.gasPowerInr}
                          onChange={(e) =>
                            setOhForm((p) => ({ ...p, [run.id]: { ...oh, gasPowerInr: e.target.value } }))
                          }
                          className="w-24 rounded-lg border border-stone-300 bg-white px-2 py-1 text-xs font-semibold"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => handleAddOverheads(run)}
                        className="bg-stone-800 hover:bg-stone-900 text-white text-xs font-semibold px-3 py-1.5 rounded-lg"
                      >
                        {t('addOverheads', lang)}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
            {runs.length === 0 && (
              <div className="bg-white rounded-2xl border border-stone-200 p-8 text-center text-sm text-stone-500">
                No production runs recorded yet. Start a run on the left!
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'purchase' && (
        <div className="grid lg:grid-cols-12 gap-5 items-start">
          <form
            onSubmit={handleRecordPurchase}
            className="lg:col-span-5 bg-white rounded-2xl border border-stone-200 p-5 shadow-xs space-y-3"
          >
            <h3 className="font-bold text-sm text-stone-900">{t('recordPurchase', lang)}</h3>
            <div>
              <label className="block text-xs font-medium text-stone-600 mb-1">Supplier</label>
              <select
                value={purSupplierId}
                onChange={(e) => setPurSupplierId(Number(e.target.value))}
                className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
              >
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.state_name})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600 mb-1">Raw / Packaging Item</label>
              <select
                value={purItemId}
                onChange={(e) => setPurItemId(Number(e.target.value))}
                className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
              >
                {items
                  .filter((i) => i.item_type !== 'finished_good')
                  .map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name} ({i.default_unit})
                    </option>
                  ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-stone-600 mb-1">Quantity</label>
                <input
                  type="number"
                  step="0.1"
                  value={purQty}
                  onChange={(e) => setPurQty(e.target.value)}
                  className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm font-bold"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-600 mb-1">Rate (₹ / unit)</label>
                <input
                  type="number"
                  step="0.01"
                  value={purRateInr}
                  onChange={(e) => setPurRateInr(e.target.value)}
                  className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm font-bold"
                  required
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600 mb-1">Supplier Invoice No</label>
              <input
                type="text"
                value={purInvNo}
                onChange={(e) => setPurInvNo(e.target.value)}
                className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
              />
            </div>
            <button
              type="submit"
              className="w-full bg-orange-800 hover:bg-orange-900 text-white font-semibold py-2.5 rounded-xl text-sm"
            >
              Record Purchase & Create Batch
            </button>
          </form>

          <div className="lg:col-span-7 bg-white rounded-2xl border border-stone-200 p-5 shadow-xs space-y-3">
            <h3 className="font-bold text-sm text-stone-900">Purchase History</h3>
            {purchases.map((p) => (
              <div key={p.id} className="rounded-xl border border-stone-200 p-3 text-xs space-y-1">
                <div className="flex justify-between font-bold text-stone-900">
                  <span>
                    {p.purchase_no} — {p.supplier_name}
                  </span>
                  <span>{formatInr(p.total_paisa)}</span>
                </div>
                <div className="text-stone-500">
                  Date: {p.purchase_date} • Ref: {p.supplier_invoice_no || '-'}
                </div>
                {p.lines.map((l: any) => (
                  <div key={l.id} className="text-stone-700">
                    • {l.item_name}: {l.qty_milli / (l.input_unit === 'kg' || l.input_unit === 'L' ? 1000000 : 1000)}{' '}
                    {l.input_unit} @ {formatInr(l.unit_rate_paisa)} (Batch {l.batch_code})
                  </div>
                ))}
              </div>
            ))}
            {purchases.length === 0 && (
              <div className="text-xs text-stone-500 py-6 text-center">No purchases recorded yet.</div>
            )}
          </div>
        </div>
      )}

      {tab === 'boms' && (
        <div className="grid lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-7 space-y-4">
            {boms.map((b) => (
              <div key={b.id} className="bg-white rounded-2xl border border-stone-200 p-5 shadow-xs space-y-3">
                <div className="flex justify-between items-center">
                  <div>
                    <h3 className="font-bold text-sm text-stone-900">{b.name}</h3>
                    <p className="text-xs text-stone-500">
                      Product: {b.product_name} • Expected Yield: {b.expected_yield_milli / 1000} packets
                    </p>
                  </div>
                </div>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-stone-500 border-b border-stone-200">
                      <th className="py-1.5">Ingredient / Packaging</th>
                      <th className="py-1.5">Category</th>
                      <th className="py-1.5 text-right">Qty / Batch</th>
                    </tr>
                  </thead>
                  <tbody>
                    {b.lines.map((l) => {
                      const div = l.unit_family === 'count' ? 1000 : 1000000;
                      return (
                        <tr key={l.id} className="border-b border-stone-100 last:border-0">
                          <td className="py-1.5 font-medium">{l.item_name}</td>
                          <td className="py-1.5 text-stone-500">{l.line_type}</td>
                          <td className="py-1.5 text-right font-semibold">
                            {l.qty_milli / div} {l.input_unit}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ))}
          </div>

          {/* Clone BOM to New Pack Size */}
          <form
            onSubmit={handleCloneBom}
            className="lg:col-span-5 bg-white rounded-2xl border border-stone-200 p-5 shadow-xs space-y-3"
          >
            <h3 className="font-bold text-sm text-stone-900 flex items-center gap-2">
              <Copy className="w-4 h-4 text-orange-700" />
              Clone BOM to New Pack Size
            </h3>
            <p className="text-xs text-stone-500">
              Create a new SKU (e.g. 500 g packet) sharing the exact same dough recipe, automatically scaling expected yield and carton quantities.
            </p>
            <div>
              <label className="block text-xs font-medium text-stone-600 mb-1">Source BOM</label>
              <select
                value={cloneSourceBomId}
                onChange={(e) => setCloneSourceBomId(Number(e.target.value))}
                className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
              >
                {boms.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-stone-600 mb-1">New SKU</label>
                <input
                  type="text"
                  value={newSku}
                  onChange={(e) => setNewSku(e.target.value)}
                  className="w-full rounded-xl border border-stone-300 px-3 py-1.5 text-sm"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-600 mb-1">Pack Size (g)</label>
                <input
                  type="number"
                  value={newPackSizeG}
                  onChange={(e) => setNewPackSizeG(e.target.value)}
                  className="w-full rounded-xl border border-stone-300 px-3 py-1.5 text-sm"
                  required
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600 mb-1">Product Name</label>
              <input
                type="text"
                value={newProdName}
                onChange={(e) => setNewProdName(e.target.value)}
                className="w-full rounded-xl border border-stone-300 px-3 py-1.5 text-sm"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600 mb-1">Selling Price (₹)</label>
              <input
                type="number"
                value={newPriceInr}
                onChange={(e) => setNewPriceInr(e.target.value)}
                className="w-full rounded-xl border border-stone-300 px-3 py-1.5 text-sm"
                required
              />
            </div>
            <button
              type="submit"
              className="w-full bg-orange-800 hover:bg-orange-900 text-white font-semibold py-2.5 rounded-xl text-sm"
            >
              Create Product & Clone Shared BOM
            </button>
          </form>
        </div>
      )}

      {tab === 'stock' && (
        <div className="grid lg:grid-cols-2 gap-5">
          <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-xs space-y-3">
            <h3 className="font-bold text-sm text-stone-900">Live Stock Balances (Ledger Derived)</h3>
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-stone-500 border-b border-stone-200">
                  <th className="py-1.5">Item</th>
                  <th className="py-1.5">Category</th>
                  <th className="py-1.5 text-right">Balance</th>
                  <th className="py-1.5 text-right">WAC Value</th>
                </tr>
              </thead>
              <tbody>
                {items.map((it) => {
                  const low = it.reorder_level_milli > 0 && it.balance_milli <= it.reorder_level_milli;
                  return (
                    <tr key={it.id} className="border-b border-stone-100 last:border-0">
                      <td className="py-2 font-medium">
                        {lang === 'ta' && it.name_ta ? it.name_ta : it.name}
                        {low && (
                          <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 font-bold">
                            LOW
                          </span>
                        )}
                      </td>
                      <td className="py-2 text-stone-500">{it.item_type}</td>
                      <td className="py-2 text-right font-bold">
                        {formatQtyFromMilli(it.balance_milli, it.unit_family, it.default_unit)}
                      </td>
                      <td className="py-2 text-right">{formatInr(it.balance_value_paisa)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-xs space-y-3">
            <h3 className="font-bold text-sm text-stone-900">Active Batches & Expiry (FEFO Order)</h3>
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-stone-500 border-b border-stone-200">
                  <th className="py-1.5">Batch Code</th>
                  <th className="py-1.5">Item</th>
                  <th className="py-1.5">Expiry</th>
                  <th className="py-1.5 text-right">Balance</th>
                </tr>
              </thead>
              <tbody>
                {batches.map((b) => (
                  <tr key={b.batch_id} className="border-b border-stone-100 last:border-0">
                    <td className="py-2 font-mono text-[11px] font-semibold">{b.batch_code}</td>
                    <td className="py-2">{b.item_name}</td>
                    <td className="py-2 text-stone-600">{b.expiry_date}</td>
                    <td className="py-2 text-right font-bold">
                      {formatQtyFromMilli(b.balance_milli, b.unit_family, b.default_unit)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
