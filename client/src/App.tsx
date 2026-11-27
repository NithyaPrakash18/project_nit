import React, { useState, useEffect } from 'react';
import { Factory, LogOut, ClipboardCheck, Languages } from 'lucide-react';
import { apiFetch, getStoredToken, setStoredToken } from './api';
import { t, type Lang } from './i18n';
import type { AuthUser } from './types';
import { LoginScreen } from './components/LoginScreen';
import { BenchmarkChecklistDrawer } from './components/BenchmarkChecklistDrawer';
import { SalesmanPortal } from './components/SalesmanPortal';
import { ProductionPortal } from './components/ProductionPortal';
import { AdminPortal } from './components/AdminPortal';
import { AuditorPortal } from './components/AuditorPortal';
import { OwnerPortal } from './components/OwnerPortal';

export function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [lang, setLang] = useState<Lang>('en');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setCheckingAuth(false);
      return;
    }
    apiFetch<{ user: AuthUser }>('/api/auth/me')
      .then((res) => setUser(res.user))
      .catch(() => setStoredToken(null))
      .finally(() => setCheckingAuth(false));
  }, []);

  function handleLogout() {
    setStoredToken(null);
    setUser(null);
  }

  if (checkingAuth) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-stone-500">
        Loading Cauvery Crunch ERP...
      </div>
    );
  }

  if (!user) {
    return <LoginScreen onLoginSuccess={setUser} />;
  }

  return (
    <div className="min-h-screen bg-stone-50 text-stone-900">
      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-40 bg-white border-b border-stone-200 shadow-2xs">
        <div className="max-w-7xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-orange-800 text-white flex items-center justify-center">
              <Factory className="w-5 h-5" />
            </div>
            <div>
              <div className="font-bold text-sm text-stone-900 leading-tight">
                {t('appTitle', lang)}
              </div>
              <div className="text-[11px] text-stone-500">{t('subtitle', lang)}</div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Language Switcher (English / Tamil) */}
            <button
              onClick={() => setLang((l) => (l === 'en' ? 'ta' : 'en'))}
              className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-xl border border-stone-200 bg-stone-50 hover:bg-stone-100 text-stone-700"
              title="Switch English / Tamil"
            >
              <Languages className="w-3.5 h-3.5 text-orange-700" />
              {lang === 'en' ? 'தமிழ்' : 'English'}
            </button>

            {/* Section 5 Benchmark Checklist Guide */}
            <button
              onClick={() => setDrawerOpen(true)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900"
            >
              <ClipboardCheck className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Benchmark Guide</span>
            </button>

            {/* User & Role Pill */}
            <div className="px-3 py-1.5 rounded-xl bg-stone-100 border border-stone-200 text-xs">
              <span className="font-semibold text-stone-900">{user.fullName}</span>
              <span className="ml-1.5 uppercase text-[10px] font-bold px-1.5 py-0.5 rounded bg-orange-800 text-white">
                {user.role}
              </span>
            </div>

            <button
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-xl border border-stone-200 hover:bg-rose-50 hover:border-rose-200 hover:text-rose-800 text-stone-700 transition"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t('logout', lang)}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Role-Based Main Workspace */}
      <main key={refreshKey} className="max-w-7xl mx-auto px-4 py-5">
        {user.role === 'salesman' && <SalesmanPortal user={user} lang={lang} />}
        {user.role === 'production' && <ProductionPortal lang={lang} />}
        {user.role === 'admin' && <AdminPortal />}
        {user.role === 'auditor' && <AuditorPortal readOnlyBadge={true} />}
        {user.role === 'owner' && <OwnerPortal />}
      </main>

      <BenchmarkChecklistDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        userRole={user.role}
        onResetComplete={() => setRefreshKey((k) => k + 1)}
      />
    </div>
  );
}

export default App;
