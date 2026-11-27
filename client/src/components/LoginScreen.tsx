import React, { useState, useEffect } from 'react';
import { Factory, Smartphone, ShieldCheck, ClipboardList, BarChart3, Lock, ArrowRight } from 'lucide-react';
import { apiFetch, setStoredToken } from '../api';
import type { AuthUser, DemoUser, UserRole } from '../types';

interface Props {
  onLoginSuccess: (user: AuthUser) => void;
}

const ROLE_META: Record<
  UserRole,
  { label: string; device: string; desc: string; badge: string; icon: React.ReactNode }
> = {
  salesman: {
    label: 'Field Salesman',
    device: 'Mobile PWA (Offline Ready)',
    desc: 'Capture orders on weak network, check status & customer sales',
    badge: 'bg-amber-100 text-amber-800 border-amber-200',
    icon: <Smartphone className="w-4 h-4" />,
  },
  admin: {
    label: 'Factory Admin',
    device: 'Desktop Billing Desk',
    desc: 'Verify stock, approve orders, raise GST invoices, dispatch & collect',
    badge: 'bg-orange-100 text-orange-800 border-orange-200',
    icon: <ShieldCheck className="w-4 h-4" />,
  },
  production: {
    label: 'Production Supervisor',
    device: 'Floor Tablet (EN / தமிழ்)',
    desc: 'Record purchases, issue per BOM, log runs, wastage & overheads',
    badge: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    icon: <Factory className="w-4 h-4" />,
  },
  auditor: {
    label: 'Accountant / Auditor',
    device: 'Desktop (Strict Read-Only)',
    desc: 'Inspect 6 monthly reports, audit trail, export Excel / PDF / Tally XML',
    badge: 'bg-slate-100 text-slate-800 border-slate-300',
    icon: <Lock className="w-4 h-4" />,
  },
  owner: {
    label: 'Factory Owner',
    device: 'Any Device (Executive)',
    desc: 'Live orders, stock alerts, variance flags, cost/packet & margins',
    badge: 'bg-purple-100 text-purple-800 border-purple-200',
    icon: <BarChart3 className="w-4 h-4" />,
  },
};

export const LoginScreen: React.FC<Props> = ({ onLoginSuccess }) => {
  const [demoUsers, setDemoUsers] = useState<DemoUser[]>([]);
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('demo123');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    apiFetch<{ users: DemoUser[] }>('/api/auth/demo-users')
      .then((res) => setDemoUsers(res.users))
      .catch(() => {});
  }, []);

  async function doLogin(u: string, p: string) {
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: u, password: p }),
      });
      setStoredToken(res.token);
      onLoginSuccess(res.user);
    } catch (err: any) {
      setError(err.message || 'Login failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-orange-50 via-stone-50 to-amber-50 flex flex-col justify-center py-8 px-4">
      <div className="max-w-5xl mx-auto w-full grid lg:grid-cols-12 gap-6 items-start">
        {/* Left: System Context & Login Form */}
        <div className="lg:col-span-5 bg-white rounded-2xl shadow-sm border border-stone-200 p-6 space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-orange-800 text-white flex items-center justify-center shadow-sm">
              <Factory className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-stone-900">Cauvery Crunch Snacks</h1>
              <p className="text-xs text-stone-500">
                Order-to-Audit Manufacturing ERP • NIT Trichy CDI
              </p>
            </div>
          </div>

          <div className="bg-stone-50 border border-stone-200 rounded-xl p-3.5 text-xs text-stone-700 space-y-1.5">
            <div className="font-semibold text-stone-900 flex items-center gap-1.5">
              <ClipboardList className="w-3.5 h-3.5 text-orange-700" />
              Single-Entry Linked Loops
            </div>
            <p className="leading-relaxed">
              <span className="font-medium text-amber-800">Sales Loop:</span> Order → Verify Stock → GST Invoice → FEFO Dispatch → Collections
            </p>
            <p className="leading-relaxed">
              <span className="font-medium text-emerald-800">Production Loop:</span> Purchase → BOM Issue → Run & Variance → FG Stock → Cost/Packet
            </p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              doLogin(username, password);
            }}
            className="space-y-3.5"
          >
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">Username</label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-orange-600"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">Password</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-orange-600"
                required
              />
            </div>
            {error && (
              <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5">
                {error}
              </div>
            )}
            <button
              type="submit"
              disabled={loading}
              className="w-full bg-orange-800 hover:bg-orange-900 text-white font-medium py-2.5 rounded-lg text-sm transition flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {loading ? 'Signing in...' : 'Sign In'}
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>
        </div>

        {/* Right: 1-Click Role Switcher Cards */}
        <div className="lg:col-span-7 bg-white rounded-2xl shadow-sm border border-stone-200 p-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-base font-bold text-stone-900">Quick Role Login (Evaluator Demo)</h2>
              <p className="text-xs text-stone-500">
                Click any role card to sign in with pre-seeded Section 5 credentials (password: <code className="bg-stone-100 px-1 rounded">demo123</code>)
              </p>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            {demoUsers.map((u) => {
              const meta = ROLE_META[u.role];
              return (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => doLogin(u.username, 'demo123')}
                  className="text-left p-3.5 rounded-xl border border-stone-200 hover:border-orange-500 hover:bg-orange-50/40 transition group flex flex-col justify-between gap-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-semibold text-sm text-stone-900 group-hover:text-orange-900">
                        {u.full_name}
                      </div>
                      <div className="text-[11px] text-stone-500 font-mono">@{u.username}</div>
                    </div>
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border ${meta.badge}`}>
                      {meta.icon}
                      {meta.label}
                    </span>
                  </div>
                  <div className="text-xs text-stone-600">{meta.desc}</div>
                  <div className="text-[11px] font-medium text-stone-400">{meta.device}</div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
