import { useCallback, useEffect, useMemo, useState } from 'react';
import { NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { apiGet } from './api';
import { AppContext, AppState } from './store';
import { ErrorBox, Loading } from './components';
import { fmtDateTime, periodLabel } from './format';
import { fmtNum } from './format';
import Dashboard from './pages/Dashboard';
import Agents from './pages/Agents';
import AgentCardPage from './pages/AgentCard';
import Clients from './pages/Clients';
import Products from './pages/Products';
import Debt from './pages/Debt';
import Reports from './pages/Reports';
import Plans from './pages/Plans';
import ImportPage from './pages/Import';
import Settings from './pages/Settings';

const NAV = [
  { to: '/', label: 'Главный экран' },
  { to: '/agents', label: 'Торговые представители' },
  { to: '/clients', label: 'Клиенты' },
  { to: '/products', label: 'Товары' },
  { to: '/debt', label: 'Дебиторка' },
  { to: '/reports', label: 'Отчёты' },
  { to: '/plans', label: 'Настройка планов' },
  { to: '/import', label: 'Импорт Excel' },
  { to: '/settings', label: 'Настройки' },
];

function pageTitle(path: string): string {
  if (path.startsWith('/agents/')) return 'Карточка торгового представителя';
  const found = NAV.find((n) => (n.to === '/' ? path === '/' : path.startsWith(n.to)));
  return found ? found.label : 'SV Control';
}

export default function App() {
  const location = useLocation();
  const [state, setState] = useState<AppState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [period, setPeriodState] = useState<string>(() => localStorage.getItem('sv.period') || '');
  const [dataVersion, setDataVersion] = useState(0);

  const loadState = useCallback(async (): Promise<AppState> => {
    const st = await apiGet<AppState>('/api/state');
    setState(st);
    return st;
  }, []);

  useEffect(() => {
    loadState()
      .then((st) => {
        setLoading(false);
        const periods: string[] = st.periods || [];
        setPeriodState((cur) => {
          if (cur && (periods.includes(cur) || cur === (st.defaultPeriod || ''))) return cur;
          if (cur && periods.length === 0) return cur;
          return st.defaultPeriod || '';
        });
      })
      .catch((e: any) => {
        setError(e && e.message ? e.message : 'Сервер недоступен');
        setLoading(false);
      });
  }, [loadState]);

  const setPeriod = useCallback((p: string) => {
    setPeriodState(p);
    try {
      localStorage.setItem('sv.period', p);
    } catch {
      /* приватный режим — период просто не запомнится */
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const st = await loadState();
      setDataVersion((v) => v + 1);
      const periods: string[] = st.periods || [];
      setPeriodState((cur) => {
        if (cur && periods.includes(cur)) return cur;
        return st.defaultPeriod || cur;
      });
      setError(null);
    } catch (e: any) {
      setError(e && e.message ? e.message : 'Не удалось обновить данные');
    }
  }, [loadState]);

  const periodOptions = useMemo(() => {
    const periods: string[] = state && state.periods ? [...state.periods] : [];
    if (period && !periods.includes(period)) periods.push(period);
    return periods;
  }, [state, period]);

  const ctx = useMemo(
    () => ({ state, period, setPeriod, refresh, dataVersion }),
    [state, period, setPeriod, refresh, dataVersion],
  );

  if (loading) {
    return (
      <div className="app-shell">
        <div className="content">
          <Loading text="Подключение к SV Control…" />
        </div>
      </div>
    );
  }

  const lastImport = state && state.imports && state.imports.length ? state.imports[0] : null;
  const counts = (state && state.counts) || {};

  return (
    <AppContext.Provider value={ctx}>
      <div className="app-shell">
        <aside className="sidebar">
          <div className="brand">
            <div className="brand-title">SV Control</div>
            <div className="brand-sub">Кабинет супервайзера отдела продаж</div>
          </div>
          <nav className="nav">
            {NAV.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                end={n.to === '/'}
                className={({ isActive }) => `nav-link ${isActive ? 'nav-link-active' : ''}`}
              >
                {n.label}
              </NavLink>
            ))}
          </nav>
          <div className="sidebar-foot">
            Продажи: {fmtNum(counts.sales || 0, 0)} строк
            <br />
            Дебиторка: {fmtNum(counts.debt || 0, 0)} строк · Планы: {fmtNum(counts.plans || 0, 0)}
            <br />
            Клиенты: {fmtNum(counts.clients || 0, 0)} · Товары: {fmtNum(counts.products || 0, 0)}
          </div>
        </aside>

        <div className="main">
          <header className="topbar">
            <div className="topbar-left">
              <div className="topbar-title">{pageTitle(location.pathname)}</div>
            </div>
            <div className="topbar-right">
              {lastImport && (
                <span className="topbar-meta" title={`${lastImport.filename} · ${lastImport.rows} строк`}>
                  Последняя загрузка: {fmtDateTime(lastImport.created_at)}
                </span>
              )}
              <span className="topbar-label">Период</span>
              <select
                className="select"
                aria-label="Период анализа"
                value={period}
                onChange={(e) => setPeriod(e.target.value)}
              >
                {periodOptions.length === 0 && <option value={period}>{periodLabel(period)}</option>}
                {periodOptions
                  .slice()
                  .reverse()
                  .map((p) => (
                    <option key={p} value={p}>
                      {periodLabel(p)}
                    </option>
                  ))}
              </select>
            </div>
          </header>

          <main className="content">
            {error && <ErrorBox error={error} onRetry={() => refresh()} />}
            <Routes>
              <Route path="/" element={<Dashboard />} />
              <Route path="/agents" element={<Agents />} />
              <Route path="/agents/:name" element={<AgentCardPage />} />
              <Route path="/clients" element={<Clients />} />
              <Route path="/products" element={<Products />} />
              <Route path="/debt" element={<Debt />} />
              <Route path="/reports" element={<Reports />} />
              <Route path="/plans" element={<Plans />} />
              <Route path="/import" element={<ImportPage />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="*" element={<Dashboard />} />
            </Routes>
          </main>
        </div>
      </div>
    </AppContext.Provider>
  );
}
