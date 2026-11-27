import React, { useState } from 'react';
import { X, RotateCcw, CheckCircle2, ClipboardCheck } from 'lucide-react';
import { apiFetch } from '../api';
import type { UserRole } from '../types';

interface Props {
  open: boolean;
  onClose: () => void;
  userRole: UserRole;
  onResetComplete: () => void;
}

const BENCHMARK_STEPS = [
  { step: 1, role: 'Production', action: 'Record purchase of 60 kg Flour at ₹45/kg', expected: 'Flour stock → 160 kg (WAC ₹43.125/kg)' },
  { step: 2, role: 'Production', action: 'Start Murukku 200 g run: issue 40 kg Flour, 10.5 L Oil, 1.2 kg Spice', expected: 'Oil variance +5.0% flagged (>3%)' },
  { step: 3, role: 'Production', action: 'Complete run: 188 good packets, 6 damaged pouches, 9 cartons used', expected: 'Yield -6% flagged; Flour 120 kg, Oil 19.5 L, Pouches 306, FG 238 pkt' },
  { step: 4, role: 'Salesman A', action: 'Place mobile order for Retailer A (TN): 150 packets', expected: 'Order submitted to factory (offline-capable)' },
  { step: 5, role: 'Admin', action: 'Approve Retailer A order, raise GST Invoice (CGST+SGST) & Dispatch', expected: '₹7,500 + ₹187.50 + ₹187.50 = ₹7,875; FG stock → 88 pkt' },
  { step: 6, role: 'Salesman B → Admin', action: 'Place order for Distributor B (KA): 120 packets; check stock', expected: 'Shortage of 32 packets flagged; IGST 5% applies' },
  { step: 7, role: 'Admin', action: 'Record ₹4,000 payment from Retailer A', expected: 'Retailer A outstanding → ₹3,875.00' },
  { step: 8, role: 'Production', action: 'Add Labour ₹1,200 + Gas/Power ₹600 to run', expected: 'Total ₹5,855 → Cost/pkt ₹31.14 (Margin ₹18.86)' },
  { step: 9, role: 'Auditor', action: 'Review all 6 monthly reports & export Excel / PDF / Tally XML', expected: 'All ledgers reconcile cleanly' },
];

export const BenchmarkChecklistDrawer: React.FC<Props> = ({ open, onClose, userRole, onResetComplete }) => {
  const [resetting, setResetting] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  if (!open) return null;

  async function handleReset() {
    setResetting(true);
    setMsg(null);
    try {
      await apiFetch('/api/master/reset-benchmark', { method: 'POST' });
      setMsg('Database reset to clean Section 5 Master Data!');
      onResetComplete();
    } catch (err: any) {
      setMsg(err.message || 'Only Admin or Owner can reset benchmark data');
    } finally {
      setResetting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[1px]">
      <div className="bg-white w-full max-w-md h-full shadow-2xl border-l border-stone-200 flex flex-col">
        <div className="p-4 border-b border-stone-200 flex items-center justify-between bg-orange-900 text-white">
          <div className="flex items-center gap-2">
            <ClipboardCheck className="w-5 h-5" />
            <div>
              <h3 className="font-bold text-sm">Section 5 Benchmark Walkthrough</h3>
              <p className="text-[11px] text-orange-100">NIT Trichy Mandatory 9-Step Demo</p>
            </div>
          </div>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-orange-800">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto flex-1 space-y-3">
          {(userRole === 'admin' || userRole === 'owner') && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 space-y-2">
              <div className="text-xs text-amber-900 font-medium">
                Want a clean slate before running Steps 1–9?
              </div>
              <button
                onClick={handleReset}
                disabled={resetting}
                className="w-full inline-flex items-center justify-center gap-2 bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold py-2 px-3 rounded-lg transition disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {resetting ? 'Resetting...' : 'Reset to Benchmark Initial Master Data'}
              </button>
              {msg && <div className="text-xs text-emerald-800 font-medium">{msg}</div>}
            </div>
          )}

          <div className="space-y-2.5">
            {BENCHMARK_STEPS.map((s) => (
              <div key={s.step} className="rounded-xl border border-stone-200 p-3 bg-stone-50/70">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs font-bold text-orange-900">Step {s.step}</span>
                  <span className="text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-full bg-stone-200 text-stone-700">
                    {s.role}
                  </span>
                </div>
                <p className="text-xs text-stone-800 font-medium">{s.action}</p>
                <p className="text-[11px] text-emerald-700 mt-1 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                  {s.expected}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
