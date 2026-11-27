import React, { useState, useEffect, useCallback } from 'react';
import {
  ShoppingBag,
  ClipboardList,
  TrendingUp,
  MapPin,
  Wifi,
  WifiOff,
  RefreshCw,
  Plus,
  Minus,
  CheckCircle2,
  Clock,
} from 'lucide-react';
import { apiFetch, formatInr } from '../api';
import { t, type Lang } from '../i18n';
import type { AuthUser, Customer, Item, SalesOrder } from '../types';

interface OfflineOrderPayload {
  clientOfflineId: string;
  customerId: number;
  customerName: string;
  orderDate: string;
  notes?: string;
  lines: Array<{ productId: number; productName: string; qty: number; unit: 'packet' | 'carton'; unitPricePaisa: number }>;
  queuedAt: string;
}

interface Props {
  user: AuthUser;
  lang: Lang;
}

const OFFLINE_QUEUE_KEY = 'cauvery_offline_orders_v1';

export const SalesmanPortal: React.FC<Props> = ({ user, lang }) => {
  const [tab, setTab] = useState<'new' | 'orders' | 'sales' | 'visits'>('new');
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [products, setProducts] = useState<Item[]>([]);
  const [orders, setOrders] = useState<SalesOrder[]>([]);
  const [customerSales, setCustomerSales] = useState<any[]>([]);
  const [visits, setVisits] = useState<any[]>([]);

  const [selectedCustomerId, setSelectedCustomerId] = useState<number>(0);
  const [cart, setCart] = useState<Record<number, { qty: number; unit: 'packet' | 'carton' }>>({});
  const [notes, setNotes] = useState('');
  const [simulatedOffline, setSimulatedOffline] = useState(false);
  const [browserOnline, setBrowserOnline] = useState(navigator.onLine);
  const isOnline = browserOnline && !simulatedOffline;

  const [offlineQueue, setOfflineQueue] = useState<OfflineOrderPayload[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(OFFLINE_QUEUE_KEY) || '[]');
    } catch {
      return [];
    }
  });
  const [submitting, setSubmitting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [visitNotes, setVisitNotes] = useState('');
  const [visitType, setVisitType] = useState<'ORDER' | 'FOLLOW_UP' | 'COLLECTION'>('ORDER');

  const loadData = useCallback(async () => {
    try {
      const [cRes, pRes, oRes, sRes, vRes] = await Promise.all([
        apiFetch<{ customers: Customer[] }>('/api/master/customers'),
        apiFetch<{ items: Item[] }>('/api/master/items?itemType=finished_good'),
        apiFetch<{ orders: SalesOrder[] }>('/api/orders'),
        apiFetch<{ customerSales: any[] }>('/api/orders/my-customer-sales'),
        apiFetch<{ visits: any[] }>('/api/visits'),
      ]);
      setCustomers(cRes.customers);
      setProducts(pRes.items);
      setOrders(oRes.orders);
      setCustomerSales(sRes.customerSales);
      setVisits(vRes.visits);

      if (!selectedCustomerId && cRes.customers.length > 0) {
        const assigned = cRes.customers.find((c) => c.assigned_salesman_id === user.id);
        setSelectedCustomerId((assigned ?? cRes.customers[0]).id);
      }
    } catch {
      // keep cached state if offline
    }
  }, [selectedCustomerId, user.id]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    const onOnline = () => setBrowserOnline(true);
    const onOffline = () => setBrowserOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const syncOfflineOrders = useCallback(async () => {
    if (!isOnline || offlineQueue.length === 0) return;
    setSyncing(true);
    try {
      await apiFetch('/api/orders/sync', {
        method: 'POST',
        body: JSON.stringify({
          orders: offlineQueue.map((q) => ({
            clientOfflineId: q.clientOfflineId,
            customerId: q.customerId,
            orderDate: q.orderDate,
            notes: q.notes,
            lines: q.lines.map((l) => ({
              productId: l.productId,
              qty: l.qty,
              unit: l.unit,
            })),
          })),
        }),
      });
      localStorage.setItem(OFFLINE_QUEUE_KEY, '[]');
      setOfflineQueue([]);
      setBanner({ type: 'ok', text: `Synced ${offlineQueue.length} offline order(s) to factory!` });
      await loadData();
    } catch (err: any) {
      setBanner({ type: 'err', text: err.message || 'Sync failed' });
    } finally {
      setSyncing(false);
    }
  }, [isOnline, offlineQueue, loadData]);

  useEffect(() => {
    if (isOnline && offlineQueue.length > 0) {
      syncOfflineOrders();
    }
  }, [isOnline, offlineQueue.length, syncOfflineOrders]);

  function setProductQty(productId: number, qty: number, unit: 'packet' | 'carton' = 'packet') {
    setCart((prev) => {
      const next = { ...prev };
      if (qty <= 0) {
        delete next[productId];
      } else {
        next[productId] = { qty, unit: prev[productId]?.unit ?? unit };
      }
      return next;
    });
  }

  function setProductUnit(productId: number, unit: 'packet' | 'carton') {
    setCart((prev) => {
      const cur = prev[productId];
      if (!cur) return prev;
      return { ...prev, [productId]: { ...cur, unit } };
    });
  }

  const cartLines = Object.entries(cart).map(([pidStr, entry]) => {
    const prod = products.find((p) => p.id === Number(pidStr))!;
    const multiplier = entry.unit === 'carton' ? prod?.packets_per_carton || 20 : 1;
    const packets = entry.qty * multiplier;
    const taxablePaisa = packets * (prod?.selling_price_paisa || 0);
    return {
      product: prod,
      qty: entry.qty,
      unit: entry.unit,
      packets,
      taxablePaisa,
    };
  }).filter((l) => l.product);

  const estTaxable = cartLines.reduce((acc, l) => acc + l.taxablePaisa, 0);
  const selectedCustomer = customers.find((c) => c.id === selectedCustomerId);
  const estGst = Math.round(estTaxable * 0.05);

  async function handleSubmitOrder(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedCustomerId || cartLines.length === 0) {
      setBanner({ type: 'err', text: 'Select a customer and add at least one product.' });
      return;
    }

    const clientOfflineId = `off-${user.id}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const today = new Date().toISOString().slice(0, 10);

    if (!isOnline) {
      const queuedItem: OfflineOrderPayload = {
        clientOfflineId,
        customerId: selectedCustomerId,
        customerName: selectedCustomer?.name || 'Customer',
        orderDate: today,
        notes: notes || undefined,
        lines: cartLines.map((l) => ({
          productId: l.product.id,
          productName: l.product.name,
          qty: l.qty,
          unit: l.unit,
          unitPricePaisa: l.product.selling_price_paisa,
        })),
        queuedAt: new Date().toLocaleTimeString(),
      };
      const updated = [...offlineQueue, queuedItem];
      localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(updated));
      setOfflineQueue(updated);
      setCart({});
      setNotes('');
      setBanner({
        type: 'ok',
        text: 'Network offline — Order saved locally on device and will auto-sync when online!',
      });
      return;
    }

    setSubmitting(true);
    setBanner(null);
    try {
      const res = await apiFetch<{ order: SalesOrder }>('/api/orders', {
        method: 'POST',
        body: JSON.stringify({
          customerId: selectedCustomerId,
          orderDate: today,
          clientOfflineId,
          notes: notes || undefined,
          lines: cartLines.map((l) => ({
            productId: l.product.id,
            qty: l.qty,
            unit: l.unit,
          })),
        }),
      });
      setCart({});
      setNotes('');
      setBanner({
        type: 'ok',
        text: `Order ${res.order.order_no} submitted directly to Factory Admin!`,
      });
      await loadData();
    } catch (err: any) {
      setBanner({ type: 'err', text: err.message || 'Failed to submit order' });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCheckIn() {
    if (!selectedCustomerId) return;
    const recordVisit = async (lat?: number, lng?: number) => {
      try {
        await apiFetch('/api/visits', {
          method: 'POST',
          body: JSON.stringify({
            customerId: selectedCustomerId,
            visitType,
            latitude: lat,
            longitude: lng,
            notes: visitNotes || 'Field check-in',
          }),
        });
        setVisitNotes('');
        setBanner({ type: 'ok', text: 'GPS Visit logged!' });
        loadData();
      } catch (err: any) {
        setBanner({ type: 'err', text: err.message });
      }
    };

    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => recordVisit(Number(pos.coords.latitude.toFixed(5)), Number(pos.coords.longitude.toFixed(5))),
        () => recordVisit(10.7905, 78.7047), // Trichy fallback if GPS permission denied
        { timeout: 2500 }
      );
    } else {
      recordVisit(10.7905, 78.7047);
    }
  }

  return (
    <div className="max-w-md mx-auto pb-20">
      {/* Mobile Network & Offline Queue Status Bar */}
      <div className="mb-3 rounded-xl border border-stone-200 bg-white p-3 flex items-center justify-between shadow-xs">
        <div className="flex items-center gap-2">
          {isOnline ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
              <Wifi className="w-4 h-4" /> Online
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700">
              <WifiOff className="w-4 h-4" /> Offline Mode
            </span>
          )}
          {offlineQueue.length > 0 && (
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 font-semibold">
              {offlineQueue.length} queued
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {offlineQueue.length > 0 && isOnline && (
            <button
              onClick={syncOfflineOrders}
              disabled={syncing}
              className="text-xs bg-emerald-700 text-white px-2.5 py-1 rounded-lg font-medium inline-flex items-center gap-1"
            >
              <RefreshCw className={`w-3 h-3 ${syncing ? 'animate-spin' : ''}`} />
              Sync
            </button>
          )}
          <button
            type="button"
            onClick={() => setSimulatedOffline((s) => !s)}
            className={`text-[11px] px-2.5 py-1 rounded-lg font-medium border ${
              simulatedOffline
                ? 'bg-rose-50 border-rose-300 text-rose-800'
                : 'bg-stone-50 border-stone-300 text-stone-700'
            }`}
          >
            {simulatedOffline ? 'Go Online' : 'Simulate Offline'}
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`mb-3 p-3 rounded-xl text-xs font-medium border ${
            banner.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          {banner.text}
        </div>
      )}

      {tab === 'new' && (
        <form onSubmit={handleSubmitOrder} className="space-y-3">
          {/* Customer Picker */}
          <div className="bg-white rounded-2xl border border-stone-200 p-4 shadow-xs">
            <label className="block text-xs font-bold text-stone-700 uppercase tracking-wide mb-2">
              1. {t('selectCustomer', lang)}
            </label>
            <select
              value={selectedCustomerId}
              onChange={(e) => setSelectedCustomerId(Number(e.target.value))}
              className="w-full rounded-xl border border-stone-300 px-3 py-2.5 text-sm font-medium bg-stone-50 focus:outline-none focus:ring-2 focus:ring-orange-600"
            >
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} — {c.state_name} ({c.customer_type})
                </option>
              ))}
            </select>
            {selectedCustomer && (
              <div className="mt-2 flex items-center justify-between text-[11px] text-stone-500">
                <span>GSTIN: {selectedCustomer.gstin || 'Unregistered'}</span>
                <span className="font-semibold text-orange-800">
                  {selectedCustomer.state_code === '33' ? 'Intra-state (CGST+SGST)' : 'Inter-state (IGST)'}
                </span>
              </div>
            )}
          </div>

          {/* Product Picker */}
          <div className="bg-white rounded-2xl border border-stone-200 p-4 shadow-xs space-y-3">
            <div className="text-xs font-bold text-stone-700 uppercase tracking-wide">
              2. Add Products
            </div>
            {products.map((p) => {
              const entry = cart[p.id];
              const qty = entry?.qty ?? 0;
              const unit = entry?.unit ?? 'packet';
              const availPkt = p.balance_milli / 1000;
              return (
                <div
                  key={p.id}
                  className="rounded-xl border border-stone-200 p-3 flex flex-col gap-2 bg-stone-50/50"
                >
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="font-bold text-sm text-stone-900">
                        {lang === 'ta' && p.name_ta ? p.name_ta : p.name}
                      </div>
                      <div className="text-xs text-stone-500">
                        {formatInr(p.selling_price_paisa)}/pkt • {(p.gst_rate_bps / 100).toFixed(0)}% GST • Stock: {availPkt} pkt
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setProductQty(p.id, Math.max(0, qty - 10), unit)}
                        className="w-8 h-8 rounded-lg border border-stone-300 bg-white flex items-center justify-center text-stone-700 active:scale-95"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <input
                        type="number"
                        min={0}
                        value={qty || ''}
                        placeholder="0"
                        onChange={(e) => setProductQty(p.id, Number(e.target.value) || 0, unit)}
                        className="w-20 text-center rounded-lg border border-stone-300 bg-white py-1.5 text-sm font-bold"
                      />
                      <button
                        type="button"
                        onClick={() => setProductQty(p.id, qty + 10, unit)}
                        className="w-8 h-8 rounded-lg border border-stone-300 bg-white flex items-center justify-center text-stone-700 active:scale-95"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <select
                      value={unit}
                      onChange={(e) => setProductUnit(p.id, e.target.value as 'packet' | 'carton')}
                      className="rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-xs font-medium"
                    >
                      <option value="packet">packet</option>
                      <option value="carton">carton ({p.packets_per_carton || 20} pkt)</option>
                    </select>
                  </div>
                </div>
              );
            })}

            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional delivery note (e.g. Urgent morning dispatch)"
              className="w-full rounded-xl border border-stone-300 px-3 py-2 text-xs"
            />
          </div>

          {/* Order Summary & Submit */}
          <div className="bg-orange-950 text-white rounded-2xl p-4 shadow-md space-y-3">
            <div className="flex justify-between text-xs text-orange-200">
              <span>Taxable Value</span>
              <span>{formatInr(estTaxable)}</span>
            </div>
            <div className="flex justify-between text-xs text-orange-200">
              <span>Est. GST (5%)</span>
              <span>{formatInr(estGst)}</span>
            </div>
            <div className="flex justify-between text-base font-bold border-t border-orange-800 pt-2">
              <span>Estimated Total</span>
              <span>{formatInr(estTaxable + estGst)}</span>
            </div>
            <button
              type="submit"
              disabled={submitting || cartLines.length === 0}
              className="w-full bg-amber-500 hover:bg-amber-400 text-stone-950 font-bold py-3 rounded-xl text-sm transition disabled:opacity-50"
            >
              {isOnline ? t('submitOrder', lang) : t('saveOffline', lang)}
            </button>
          </div>
        </form>
      )}

      {tab === 'orders' && (
        <div className="space-y-3">
          {offlineQueue.map((q) => (
            <div key={q.clientOfflineId} className="rounded-xl border border-amber-300 bg-amber-50 p-3.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-xs text-amber-900">{q.customerName}</span>
                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-200 text-amber-950">
                  <Clock className="w-3 h-3" /> QUEUED OFFLINE ({q.queuedAt})
                </span>
              </div>
              <div className="text-xs text-amber-800 mt-1">
                {q.lines.map((l) => `${l.productName}: ${l.qty} ${l.unit}`).join(', ')}
              </div>
            </div>
          ))}

          {orders.map((o) => (
            <div key={o.id} className="bg-white rounded-2xl border border-stone-200 p-4 shadow-xs space-y-2">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-bold text-sm text-stone-900">{o.order_no}</div>
                  <div className="text-xs text-stone-500">
                    {o.customer_name} • {o.order_date}
                  </div>
                </div>
                <span
                  className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                    o.status === 'DISPATCHED'
                      ? 'bg-emerald-100 text-emerald-800'
                      : o.status === 'INVOICED'
                      ? 'bg-blue-100 text-blue-800'
                      : o.status === 'REJECTED' || o.status === 'CANCELLED'
                      ? 'bg-rose-100 text-rose-800'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {o.status}
                </span>
              </div>
              <div className="text-xs text-stone-700 space-y-0.5">
                {o.lines.map((l) => (
                  <div key={l.id} className="flex justify-between">
                    <span>
                      {l.product_name} × {l.qty_milli / 1000} pkt
                    </span>
                    <span className="font-medium">{formatInr(l.line_taxable_paisa)}</span>
                  </div>
                ))}
              </div>
              {o.invoice_no && (
                <div className="pt-2 border-t border-stone-100 flex items-center justify-between text-[11px] text-stone-600">
                  <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Invoice {o.invoice_no}
                  </span>
                  <span className="font-bold">{formatInr(o.invoice_total_paisa || 0)}</span>
                </div>
              )}
              {o.rejection_reason && (
                <div className="text-[11px] text-rose-700 bg-rose-50 rounded-lg p-2">
                  Rejected: {o.rejection_reason}
                </div>
              )}
            </div>
          ))}
          {orders.length === 0 && offlineQueue.length === 0 && (
            <div className="text-center py-10 text-sm text-stone-500">No orders placed yet.</div>
          )}
        </div>
      )}

      {tab === 'sales' && (
        <div className="bg-white rounded-2xl border border-stone-200 p-4 shadow-xs space-y-3">
          <h3 className="font-bold text-sm text-stone-900">Customer-Wise Sales</h3>
          {customerSales.map((cs) => (
            <div key={cs.customer_id} className="flex items-center justify-between py-2 border-b border-stone-100 last:border-0">
              <div>
                <div className="font-semibold text-sm text-stone-800">{cs.customer_name}</div>
                <div className="text-xs text-stone-500">
                  {cs.state_name} • {cs.order_count} order(s)
                </div>
              </div>
              <div className="font-bold text-sm text-orange-900">
                {formatInr(cs.total_taxable_paisa)}
              </div>
            </div>
          ))}
          {customerSales.length === 0 && (
            <div className="text-xs text-stone-500 py-4 text-center">No customer sales yet.</div>
          )}
        </div>
      )}

      {tab === 'visits' && (
        <div className="space-y-3">
          <div className="bg-white rounded-2xl border border-stone-200 p-4 shadow-xs space-y-3">
            <h3 className="font-bold text-sm text-stone-900">Log Store Visit (GPS Check-in)</h3>
            <select
              value={selectedCustomerId}
              onChange={(e) => setSelectedCustomerId(Number(e.target.value))}
              className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
            >
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <select
              value={visitType}
              onChange={(e) => setVisitType(e.target.value as any)}
              className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
            >
              <option value="ORDER">Order Visit</option>
              <option value="FOLLOW_UP">Follow Up</option>
              <option value="COLLECTION">Payment Collection</option>
            </select>
            <input
              type="text"
              value={visitNotes}
              onChange={(e) => setVisitNotes(e.target.value)}
              placeholder="Visit remarks..."
              className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
            />
            <button
              type="button"
              onClick={handleCheckIn}
              className="w-full bg-orange-800 text-white font-semibold py-2.5 rounded-xl text-sm flex items-center justify-center gap-2"
            >
              <MapPin className="w-4 h-4" /> Check In with GPS
            </button>
          </div>

          <div className="bg-white rounded-2xl border border-stone-200 p-4 shadow-xs space-y-2">
            <h4 className="font-bold text-xs uppercase text-stone-500">Recent Visits</h4>
            {visits.map((v) => (
              <div key={v.id} className="text-xs border-b border-stone-100 pb-2 last:border-0">
                <div className="flex justify-between font-semibold text-stone-800">
                  <span>{v.customer_name}</span>
                  <span className="text-orange-800">{v.visit_type}</span>
                </div>
                <div className="text-stone-500">
                  GPS: {v.latitude}, {v.longitude} • {v.notes}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Mobile Bottom Navigation */}
      <div className="fixed bottom-0 left-0 right-0 bg-white border-t border-stone-200 z-30">
        <div className="max-w-md mx-auto grid grid-cols-4">
          {[
            { id: 'new', label: t('newOrder', lang), icon: <ShoppingBag className="w-4 h-4" /> },
            { id: 'orders', label: t('myOrders', lang), icon: <ClipboardList className="w-4 h-4" /> },
            { id: 'sales', label: t('mySales', lang), icon: <TrendingUp className="w-4 h-4" /> },
            { id: 'visits', label: t('visitLog', lang), icon: <MapPin className="w-4 h-4" /> },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as any)}
              className={`py-2.5 flex flex-col items-center gap-1 text-[11px] font-medium ${
                tab === item.id ? 'text-orange-800 font-bold' : 'text-stone-500'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
