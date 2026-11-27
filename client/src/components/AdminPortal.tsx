import React, { useState, useEffect, useCallback } from 'react';
import {
  ClipboardCheck,
  FileText,
  IndianRupee,
  Boxes,
  AlertTriangle,
  Truck,
  Download,
  Share2,
  Ban,
  Code2,
  CheckCircle2,
  XCircle,
  Edit3,
} from 'lucide-react';
import { apiFetch, formatInr, formatQtyFromMilli, getAuthDownloadUrl } from '../api';
import type { Customer, Item, SalesOrder } from '../types';

export const AdminPortal: React.FC = () => {
  const [tab, setTab] = useState<'orders' | 'invoices' | 'payments' | 'stock'>('orders');
  const [orders, setOrders] = useState<SalesOrder[]>([]);
  const [coverages, setCoverages] = useState<Record<number, any>>({});
  const [invoices, setInvoices] = useState<any[]>([]);
  const [payments, setPayments] = useState<any[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [stock, setStock] = useState<Item[]>([]);
  const [ledger, setLedger] = useState<any[]>([]);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Inline edit order qty/price state
  const [editingOrderId, setEditingOrderId] = useState<number | null>(null);
  const [editLines, setEditLines] = useState<Array<{ productId: number; productName: string; qty: number; unitPriceInr: number }>>([]);

  // Payment form
  const [payCustomerId, setPayCustomerId] = useState<number>(0);
  const [payInvoiceId, setPayInvoiceId] = useState<string>('');
  const [payAmountInr, setPayAmountInr] = useState<string>('4000');
  const [payMode, setPayMode] = useState<'CASH' | 'UPI' | 'NEFT' | 'CHEQUE'>('UPI');
  const [payRef, setPayRef] = useState<string>('UPI-TRICHY-01');

  // e-Invoice modal
  const [eInvoiceJson, setEInvoiceJson] = useState<any | null>(null);

  const loadAll = useCallback(async () => {
    const [oRes, invRes, pRes, cRes, stRes] = await Promise.all([
      apiFetch<{ orders: SalesOrder[] }>('/api/orders'),
      apiFetch<{ invoices: any[] }>('/api/invoices'),
      apiFetch<{ payments: any[] }>('/api/payments'),
      apiFetch<{ customers: Customer[] }>('/api/master/customers'),
      apiFetch<{ summary: Item[]; ledger: any[] }>('/api/reports/stock'),
    ]);
    setOrders(oRes.orders);
    setInvoices(invRes.invoices);
    setPayments(pRes.payments);
    setCustomers(cRes.customers);
    setStock(stRes.summary);
    setLedger(stRes.ledger);

    if (!payCustomerId && cRes.customers.length > 0) {
      setPayCustomerId(cRes.customers[0].id);
    }

    // Fetch live stock coverage for submitted orders
    const submitted = oRes.orders.filter((o) => o.status === 'SUBMITTED');
    const covEntries = await Promise.all(
      submitted.map(async (o) => {
        const res = await apiFetch<{ coverage: any }>(`/api/orders/${o.id}/coverage`);
        return [o.id, res.coverage] as const;
      })
    );
    setCoverages(Object.fromEntries(covEntries));
  }, [payCustomerId]);

  useEffect(() => {
    loadAll().catch((e) => setBanner({ type: 'err', text: e.message }));
  }, [loadAll]);

  async function handleApprove(orderId: number) {
    setBanner(null);
    try {
      const res = await apiFetch<{ invoice: any }>(`/api/orders/${orderId}/approve`, {
        method: 'POST',
        body: JSON.stringify({ allowShortage: false }),
      });
      setBanner({
        type: 'ok',
        text: `Approved & raised GST Invoice ${res.invoice.invoice_no} (${formatInr(res.invoice.total_paisa)})`,
      });
      await loadAll();
    } catch (err: any) {
      setBanner({ type: 'err', text: err.message });
    }
  }

  async function handleReject(orderId: number) {
    const reason = window.prompt('Enter rejection reason:', 'Insufficient stock / price mismatch');
    if (!reason) return;
    try {
      await apiFetch(`/api/orders/${orderId}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      });
      setBanner({ type: 'ok', text: 'Order rejected.' });
      await loadAll();
    } catch (err: any) {
      setBanner({ type: 'err', text: err.message });
    }
  }

  async function handleSaveOrderEdit(orderId: number) {
    try {
      await apiFetch(`/api/orders/${orderId}/lines`, {
        method: 'PUT',
        body: JSON.stringify({
          lines: editLines.map((l) => ({
            productId: l.productId,
            qty: l.qty,
            unit: 'packet',
            unitPricePaisa: Math.round(l.unitPriceInr * 100),
          })),
        }),
      });
      setEditingOrderId(null);
      setBanner({ type: 'ok', text: 'Order quantities/prices updated and logged in audit trail.' });
      await loadAll();
    } catch (err: any) {
      setBanner({ type: 'err', text: err.message });
    }
  }

  async function handleDispatch(invoiceId: number) {
    setBanner(null);
    try {
      const res = await apiFetch<{ invoice: any }>(`/api/invoices/${invoiceId}/dispatch`, {
        method: 'POST',
      });
      setBanner({
        type: 'ok',
        text: `Dispatched ${res.invoice.invoice_no}! Finished goods deducted via FEFO.`,
      });
      await loadAll();
    } catch (err: any) {
      setBanner({ type: 'err', text: err.message });
    }
  }

  async function handleCancelCreditNote(invoiceId: number) {
    const reason = window.prompt('Credit Note cancellation reason:', 'Order cancelled / goods returned');
    if (!reason) return;
    try {
      const res = await apiFetch<{ creditNote: any }>(`/api/invoices/${invoiceId}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason, restockGoods: true }),
      });
      setBanner({
        type: 'ok',
        text: `Issued Credit Note ${res.creditNote.credit_note_no} (original invoice retained for audit).`,
      });
      await loadAll();
    } catch (err: any) {
      setBanner({ type: 'err', text: err.message });
    }
  }

  async function handleViewEInvoice(invoiceId: number) {
    const res = await apiFetch<{ eInvoiceSchema: any }>(`/api/invoices/${invoiceId}/einvoice`);
    setEInvoiceJson(res.eInvoiceSchema);
  }

  async function handleRecordPayment(e: React.FormEvent) {
    e.preventDefault();
    setBanner(null);
    try {
      await apiFetch('/api/payments', {
        method: 'POST',
        body: JSON.stringify({
          customerId: payCustomerId,
          invoiceId: payInvoiceId ? Number(payInvoiceId) : null,
          amountPaisa: Math.round(Number(payAmountInr) * 100),
          mode: payMode,
          referenceNo: payRef,
        }),
      });
      setBanner({ type: 'ok', text: `Recorded payment of ₹${payAmountInr} (${payMode})` });
      await loadAll();
    } catch (err: any) {
      setBanner({ type: 'err', text: err.message });
    }
  }

  const openInvoicesForSelectedCustomer = invoices.filter(
    (inv) =>
      inv.customer_id === payCustomerId &&
      inv.status !== 'CANCELLED' &&
      inv.outstanding_paisa > 0
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'orders', label: 'Orders & Stock Check', icon: <ClipboardCheck className="w-4 h-4" /> },
          { id: 'invoices', label: 'GST Invoices & Dispatch', icon: <FileText className="w-4 h-4" /> },
          { id: 'payments', label: 'Payments & Receivables', icon: <IndianRupee className="w-4 h-4" /> },
          { id: 'stock', label: 'Inventory & Ledger', icon: <Boxes className="w-4 h-4" /> },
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

      {tab === 'orders' && (
        <div className="space-y-3">
          {orders.map((o) => {
            const cov = coverages[o.id];
            const isEditing = editingOrderId === o.id;
            return (
              <div key={o.id} className="bg-white rounded-2xl border border-stone-200 p-5 shadow-xs space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-base text-stone-900">{o.order_no}</span>
                      <span className="text-xs px-2 py-0.5 rounded-full bg-stone-100 font-semibold text-stone-700">
                        {o.status}
                      </span>
                      <span className="text-xs text-stone-500">by {o.salesman_name}</span>
                    </div>
                    <div className="text-xs text-stone-600 mt-0.5">
                      Customer: <strong>{o.customer_name}</strong> ({o.customer_state_name} • {o.customer_type}) • {o.order_date}
                    </div>
                  </div>
                  {cov && (
                    <div className="text-right text-xs">
                      <span className="px-2.5 py-1 rounded-full font-bold bg-blue-50 text-blue-800 border border-blue-200">
                        {cov.taxRegime} • Est. Total {formatInr(cov.taxPreview.totalPaisa)}
                      </span>
                    </div>
                  )}
                </div>

                {/* Line Items */}
                {!isEditing ? (
                  <div className="space-y-1 text-xs">
                    {o.lines.map((l) => (
                      <div key={l.id} className="flex justify-between py-1 border-b border-stone-100 last:border-0">
                        <span>
                          <strong>{l.product_name}</strong> — {l.qty_milli / 1000} packets @ {formatInr(l.unit_price_paisa)}
                        </span>
                        <span className="font-semibold">{formatInr(l.line_taxable_paisa)}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="space-y-2 bg-stone-50 p-3 rounded-xl border border-stone-200">
                    {editLines.map((el, idx) => (
                      <div key={el.productId} className="flex items-center gap-2 text-xs">
                        <span className="flex-1 font-medium">{el.productName}</span>
                        <input
                          type="number"
                          value={el.qty}
                          onChange={(e) => {
                            const next = [...editLines];
                            next[idx].qty = Number(e.target.value);
                            setEditLines(next);
                          }}
                          className="w-20 rounded border border-stone-300 px-2 py-1"
                        />
                        <span>pkt @ ₹</span>
                        <input
                          type="number"
                          value={el.unitPriceInr}
                          onChange={(e) => {
                            const next = [...editLines];
                            next[idx].unitPriceInr = Number(e.target.value);
                            setEditLines(next);
                          }}
                          className="w-20 rounded border border-stone-300 px-2 py-1"
                        />
                      </div>
                    ))}
                    <div className="flex gap-2 pt-1">
                      <button
                        onClick={() => handleSaveOrderEdit(o.id)}
                        className="bg-orange-800 text-white text-xs px-3 py-1.5 rounded-lg font-semibold"
                      >
                        Save Edits
                      </button>
                      <button
                        onClick={() => setEditingOrderId(null)}
                        className="bg-stone-200 text-stone-800 text-xs px-3 py-1.5 rounded-lg"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {/* Stock Coverage Check Banner */}
                {cov && (
                  <div
                    className={`rounded-xl p-3 text-xs border flex flex-wrap items-center justify-between gap-2 ${
                      cov.allSufficient
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-rose-50 border-rose-300 text-rose-900'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      {cov.allSufficient ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0" />
                      )}
                      <div>
                        {cov.lines.map((cl: any) =>
                          cl.sufficient ? (
                            <span key={cl.productId}>
                              Stock OK: <strong>{cl.availablePackets}</strong> pkt available for {cl.orderedPackets} pkt ordered.
                            </span>
                          ) : (
                            <span key={cl.productId} className="font-bold">
                              INSUFFICIENT STOCK: {cl.availablePackets} pkt available vs {cl.orderedPackets} pkt ordered —{' '}
                              <span className="underline">Shortage of {cl.shortagePackets} packets</span>! ({cov.taxRegime} applies: IGST {formatInr(cov.taxPreview.igstPaisa)} if invoiced)
                            </span>
                          )
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {o.status === 'SUBMITTED' && !isEditing && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      onClick={() => handleApprove(o.id)}
                      disabled={cov && !cov.allSufficient}
                      className="bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold px-4 py-2 rounded-xl disabled:opacity-40"
                    >
                      Approve & Raise GST Invoice
                    </button>
                    <button
                      onClick={() => {
                        setEditingOrderId(o.id);
                        setEditLines(
                          o.lines.map((l) => ({
                            productId: l.product_id,
                            productName: l.product_name,
                            qty: l.qty_milli / 1000,
                            unitPriceInr: l.unit_price_paisa / 100,
                          }))
                        );
                      }}
                      className="bg-stone-100 hover:bg-stone-200 text-stone-800 text-xs font-semibold px-3 py-2 rounded-xl inline-flex items-center gap-1"
                    >
                      <Edit3 className="w-3.5 h-3.5" /> Edit Qty/Price
                    </button>
                    <button
                      onClick={() => handleReject(o.id)}
                      className="bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 text-xs font-semibold px-3 py-2 rounded-xl inline-flex items-center gap-1"
                    >
                      <XCircle className="w-3.5 h-3.5" /> Reject
                    </button>
                  </div>
                )}
              </div>
            );
          })}
          {orders.length === 0 && (
            <div className="bg-white rounded-2xl border border-stone-200 p-8 text-center text-sm text-stone-500">
              No sales orders submitted yet.
            </div>
          )}
        </div>
      )}

      {tab === 'invoices' && (
        <div className="space-y-3">
          {invoices.map((inv) => {
            const whatsappText = encodeURIComponent(
              `Tax Invoice ${inv.invoice_no} from Cauvery Crunch Snacks\nCustomer: ${inv.customer_name}\nTaxable: ${formatInr(inv.taxable_paisa)}\nTotal (incl. GST): ${formatInr(inv.total_paisa)}\nBalance Due: ${formatInr(inv.outstanding_paisa)}`
            );
            return (
              <div key={inv.id} className="bg-white rounded-2xl border border-stone-200 p-5 shadow-xs space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-base text-stone-900">{inv.invoice_no}</span>
                      <span
                        className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                          inv.status === 'DISPATCHED'
                            ? 'bg-emerald-100 text-emerald-800'
                            : inv.status === 'CANCELLED'
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-blue-100 text-blue-800'
                        }`}
                      >
                        {inv.status}
                      </span>
                    </div>
                    <div className="text-xs text-stone-500">
                      {inv.customer_name} • GSTIN: {inv.customer_gstin || 'URP'} • Place of Supply:{' '}
                      {inv.place_of_supply_state_name} ({inv.is_interstate ? 'IGST' : 'CGST + SGST'})
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-lg font-extrabold text-stone-900">{formatInr(inv.total_paisa)}</div>
                    <div className="text-xs text-stone-500">
                      Paid: {formatInr(inv.paid_paisa)} • Due:{' '}
                      <strong className={inv.outstanding_paisa > 0 ? 'text-rose-700' : 'text-emerald-700'}>
                        {formatInr(inv.outstanding_paisa)}
                      </strong>
                    </div>
                  </div>
                </div>

                <div className="bg-stone-50 rounded-xl p-3 text-xs flex flex-wrap gap-4 border border-stone-200">
                  <span>Taxable: <strong>{formatInr(inv.taxable_paisa)}</strong></span>
                  {inv.is_interstate ? (
                    <span>IGST: <strong>{formatInr(inv.igst_paisa)}</strong></span>
                  ) : (
                    <>
                      <span>CGST: <strong>{formatInr(inv.cgst_paisa)}</strong></span>
                      <span>SGST: <strong>{formatInr(inv.sgst_paisa)}</strong></span>
                    </>
                  )}
                  <span>Order: {inv.order_no}</span>
                </div>

                {inv.creditNote && (
                  <div className="text-xs bg-rose-50 border border-rose-200 text-rose-900 rounded-xl p-2.5">
                    Cancelled by Credit Note <strong>{inv.creditNote.credit_note_no}</strong>: {inv.creditNote.reason}
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  {inv.status === 'POSTED' && (
                    <button
                      onClick={() => handleDispatch(inv.id)}
                      className="bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold px-3.5 py-2 rounded-xl inline-flex items-center gap-1.5"
                    >
                      <Truck className="w-3.5 h-3.5" /> Record Dispatch (FEFO Stock Out)
                    </button>
                  )}
                  <a
                    href={getAuthDownloadUrl(`/api/invoices/${inv.id}/pdf`)}
                    target="_blank"
                    rel="noreferrer"
                    className="bg-orange-800 hover:bg-orange-900 text-white text-xs font-semibold px-3.5 py-2 rounded-xl inline-flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" /> Download PDF Invoice
                  </a>
                  <a
                    href={`https://wa.me/?text=${whatsappText}`}
                    target="_blank"
                    rel="noreferrer"
                    className="bg-green-50 hover:bg-green-100 text-green-800 border border-green-200 text-xs font-semibold px-3 py-2 rounded-xl inline-flex items-center gap-1.5"
                  >
                    <Share2 className="w-3.5 h-3.5" /> WhatsApp Share
                  </a>
                  <button
                    onClick={() => handleViewEInvoice(inv.id)}
                    className="bg-stone-100 hover:bg-stone-200 text-stone-800 text-xs font-semibold px-3 py-2 rounded-xl inline-flex items-center gap-1.5"
                  >
                    <Code2 className="w-3.5 h-3.5" /> e-Invoice JSON
                  </button>
                  {inv.status !== 'CANCELLED' && (
                    <button
                      onClick={() => handleCancelCreditNote(inv.id)}
                      className="bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 text-xs font-semibold px-3 py-2 rounded-xl inline-flex items-center gap-1.5"
                    >
                      <Ban className="w-3.5 h-3.5" /> Credit Note Cancel
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          {invoices.length === 0 && (
            <div className="bg-white rounded-2xl border border-stone-200 p-8 text-center text-sm text-stone-500">
              No GST invoices generated yet. Approve an order first.
            </div>
          )}
        </div>
      )}

      {tab === 'payments' && (
        <div className="grid lg:grid-cols-12 gap-5 items-start">
          <form
            onSubmit={handleRecordPayment}
            className="lg:col-span-5 bg-white rounded-2xl border border-stone-200 p-5 shadow-xs space-y-3"
          >
            <h3 className="font-bold text-sm text-stone-900">Record Customer Payment</h3>
            <div>
              <label className="block text-xs font-medium text-stone-600 mb-1">Customer</label>
              <select
                value={payCustomerId}
                onChange={(e) => {
                  setPayCustomerId(Number(e.target.value));
                  setPayInvoiceId('');
                }}
                className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
              >
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600 mb-1">Against Invoice</label>
              <select
                value={payInvoiceId}
                onChange={(e) => setPayInvoiceId(e.target.value)}
                className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
              >
                <option value="">-- On Account / Select Invoice --</option>
                {openInvoicesForSelectedCustomer.map((inv) => (
                  <option key={inv.id} value={inv.id}>
                    {inv.invoice_no} (Due: {formatInr(inv.outstanding_paisa)})
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-stone-600 mb-1">Amount (₹)</label>
                <input
                  type="number"
                  step="0.01"
                  value={payAmountInr}
                  onChange={(e) => setPayAmountInr(e.target.value)}
                  className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm font-bold"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-600 mb-1">Mode</label>
                <select
                  value={payMode}
                  onChange={(e) => setPayMode(e.target.value as any)}
                  className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
                >
                  <option value="UPI">UPI</option>
                  <option value="NEFT">NEFT</option>
                  <option value="CASH">Cash</option>
                  <option value="CHEQUE">Cheque</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600 mb-1">Reference No</label>
              <input
                type="text"
                value={payRef}
                onChange={(e) => setPayRef(e.target.value)}
                className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
              />
            </div>
            <button
              type="submit"
              className="w-full bg-orange-800 hover:bg-orange-900 text-white font-semibold py-2.5 rounded-xl text-sm"
            >
              Record Receipt
            </button>
          </form>

          <div className="lg:col-span-7 bg-white rounded-2xl border border-stone-200 p-5 shadow-xs space-y-3">
            <h3 className="font-bold text-sm text-stone-900">Payment Receipts</h3>
            {payments.map((p) => (
              <div key={p.id} className="flex items-center justify-between py-2 border-b border-stone-100 last:border-0 text-xs">
                <div>
                  <div className="font-bold text-stone-900">
                    {p.receipt_no} — {p.customer_name}
                  </div>
                  <div className="text-stone-500">
                    {p.payment_date} • {p.mode} ({p.reference_no || '-'}) {p.invoice_no ? `• Against ${p.invoice_no}` : ''}
                  </div>
                </div>
                <div className="font-extrabold text-emerald-700 text-sm">{formatInr(p.amount_paisa)}</div>
              </div>
            ))}
            {payments.length === 0 && (
              <div className="text-xs text-stone-500 py-6 text-center">No payments recorded yet.</div>
            )}
          </div>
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
                    <th className="py-1.5">Category</th>
                    <th className="py-1.5 text-right">Opening</th>
                    <th className="py-1.5 text-right">Receipts</th>
                    <th className="py-1.5 text-right">Issues</th>
                    <th className="py-1.5 text-right">Closing</th>
                    <th className="py-1.5 text-right">Value</th>
                  </tr>
                </thead>
                <tbody>
                  {stock.map((s: any) => (
                    <tr key={s.item_id} className="border-b border-stone-100 last:border-0">
                      <td className="py-2 font-mono text-[11px]">{s.sku}</td>
                      <td className="py-2 font-medium">{s.name}</td>
                      <td className="py-2 text-stone-500">{s.item_type}</td>
                      <td className="py-2 text-right">{formatQtyFromMilli(s.opening_milli, s.unit_family, s.default_unit)}</td>
                      <td className="py-2 text-right text-emerald-700">{formatQtyFromMilli(s.receipts_milli, s.unit_family, s.default_unit)}</td>
                      <td className="py-2 text-right text-rose-700">{formatQtyFromMilli(s.issues_milli, s.unit_family, s.default_unit)}</td>
                      <td className="py-2 text-right font-bold">{formatQtyFromMilli(s.closing_milli, s.unit_family, s.default_unit)}</td>
                      <td className="py-2 text-right">{formatInr(s.closing_value_paisa)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-xs">
            <h3 className="font-bold text-sm text-stone-900 mb-3">Stock Movement Ledger (Traceable to Source Document)</h3>
            <div className="overflow-x-auto max-h-96 overflow-y-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-stone-500 border-b border-stone-200">
                    <th className="py-1.5">Ref</th>
                    <th className="py-1.5">Movement</th>
                    <th className="py-1.5">Item</th>
                    <th className="py-1.5">Batch</th>
                    <th className="py-1.5 text-right">Qty Change</th>
                    <th className="py-1.5 text-right">Value Change</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.map((l) => (
                    <tr key={l.id} className="border-b border-stone-100 last:border-0">
                      <td className="py-1.5 font-mono text-[11px] font-semibold">{l.source_ref}</td>
                      <td className="py-1.5 text-stone-600">{l.movement_type}</td>
                      <td className="py-1.5 font-medium">{l.item_name}</td>
                      <td className="py-1.5 font-mono text-[11px] text-stone-500">{l.batch_code || '-'}</td>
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

      {/* Mock e-Invoice JSON Modal */}
      {eInvoiceJson && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[85vh] flex flex-col shadow-xl">
            <div className="p-4 border-b border-stone-200 flex justify-between items-center">
              <h3 className="font-bold text-sm">Mock GST IRP e-Invoice v1.1 Payload</h3>
              <button
                onClick={() => setEInvoiceJson(null)}
                className="text-xs px-3 py-1 rounded-lg bg-stone-100 hover:bg-stone-200 font-semibold"
              >
                Close
              </button>
            </div>
            <pre className="p-4 overflow-auto text-xs font-mono bg-stone-950 text-emerald-300 rounded-b-2xl">
              {JSON.stringify(eInvoiceJson, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
};
