import { ReactNode, useCallback, useEffect, useState } from 'react';
import { apiGet } from './api';
import { fmtNum, fmtPct } from './format';

// ---------------------------------------------------------------- загрузка данных

export function useFetch<T = any>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState<boolean>(!!path);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!path) {
      setData(null);
      setLoading(false);
      setError(null);
      return;
    }
    let alive = true;
    setLoading(true);
    setError(null);
    apiGet<T>(path)
      .then((d) => {
        if (!alive) return;
        setData(d);
        setLoading(false);
      })
      .catch((e: any) => {
        if (!alive) return;
        setError(e && e.message ? e.message : 'Ошибка загрузки данных');
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [path, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, setData, loading, error, reload };
}

// ---------------------------------------------------------------- базовые блоки

export function Loading({ text = 'Загрузка данных…' }: { text?: string }) {
  return <div className="state-box state-loading">{text}</div>;
}

export function ErrorBox({ error, onRetry }: { error: string | null; onRetry?: () => void }) {
  if (!error) return null;
  return (
    <div className="state-box state-error">
      <span>Не удалось загрузить данные: {error}</span>
      {onRetry && (
        <button type="button" className="btn btn-light btn-sm" onClick={onRetry}>
          Повторить
        </button>
      )}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {subtitle && <div className="page-subtitle">{subtitle}</div>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}

export function Panel({
  title,
  subtitle,
  actions,
  children,
  className = '',
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel ${className}`}>
      {(title || actions) && (
        <div className="panel-head">
          <div>
            {title && <h2>{title}</h2>}
            {subtitle && <div className="panel-subtitle">{subtitle}</div>}
          </div>
          {actions && <div className="panel-actions">{actions}</div>}
        </div>
      )}
      <div className="panel-body">{children}</div>
    </section>
  );
}

export function StatCard({
  label,
  value,
  sub,
  children,
  tone = 'default',
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  children?: ReactNode;
  tone?: 'default' | 'navy' | 'danger' | 'good';
}) {
  return (
    <div className={`stat-card stat-${tone}`}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
      {children}
    </div>
  );
}

export function Badge({ tone = 'neutral', children }: { tone?: 'neutral' | 'good' | 'warn' | 'bad' | 'info' | 'navy'; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function Progress({ value, compact = false }: { value: number | null | undefined; compact?: boolean }) {
  const v = value === null || value === undefined || Number.isNaN(Number(value)) ? 0 : Number(value);
  const width = Math.max(0, Math.min(100, v));
  const tone = v >= 100 ? 'good' : v >= 70 ? 'ok' : v >= 40 ? 'warn' : 'bad';
  return (
    <div className={`progress-wrap ${compact ? 'progress-compact' : ''}`} title={`Выполнение ${fmtPct(value)}`}>
      <div className="progress-track">
        <div className={`progress-fill progress-${tone}`} style={{ width: `${width}%` }} />
      </div>
      <span className="progress-label">{fmtPct(value)}</span>
    </div>
  );
}

export function Tabs({
  tabs,
  active,
  onChange,
}: {
  tabs: { key: string; label: string }[];
  active: string;
  onChange: (key: string) => void;
}) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button
          key={t.key}
          type="button"
          role="tab"
          aria-selected={active === t.key}
          className={`tab ${active === t.key ? 'tab-active' : ''}`}
          onClick={() => onChange(t.key)}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- таблицы

export type Column<T = any> = {
  key?: string;
  title: string;
  align?: 'left' | 'right' | 'center';
  width?: string;
  render?: (row: T, index: number) => ReactNode;
};

export function DataTable<T = any>({
  columns,
  rows,
  rowKey,
  empty = 'Нет данных',
  onRowClick,
  footer,
  className = '',
}: {
  columns: Column<T>[];
  rows: T[];
  rowKey?: (row: T, index: number) => string | number;
  empty?: string;
  onRowClick?: (row: T) => void;
  footer?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`table-wrap ${className}`}>
      <table className="data-table">
        <thead>
          <tr>
            {columns.map((c, i) => (
              <th key={c.key || i} style={{ textAlign: c.align || 'left', width: c.width }}>
                {c.title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="empty-cell">
                {empty}
              </td>
            </tr>
          ) : (
            rows.map((row, i) => (
              <tr
                key={rowKey ? rowKey(row, i) : i}
                className={onRowClick ? 'clickable' : undefined}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
              >
                {columns.map((c, ci) => (
                  <td key={c.key || ci} style={{ textAlign: c.align || 'left' }}>
                    {c.render ? c.render(row, i) : String((row as any)[c.key || ''] ?? '—')}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
        {footer && <tfoot>{footer}</tfoot>}
      </table>
    </div>
  );
}

// ---------------------------------------------------------------- мини-диаграммы

export function BarSeries({
  items,
  unit = '₸',
  valueFormatter,
}: {
  items: { label: string; value: number; sub?: string }[];
  unit?: string;
  valueFormatter?: (v: number) => string;
}) {
  if (!items.length) return <div className="empty-cell">Нет данных для графика</div>;
  const max = Math.max(...items.map((i) => Math.abs(i.value)), 1);
  return (
    <div className="bar-series">
      {items.map((it, idx) => {
        const h = Math.max(2, Math.round((Math.abs(it.value) / max) * 100));
        return (
          <div className="bar-col" key={idx} title={`${it.label}: ${valueFormatter ? valueFormatter(it.value) : `${fmtNum(it.value)} ${unit}`}`}>
            <div className="bar-value">{valueFormatter ? valueFormatter(it.value) : fmtNum(it.value, 0)}</div>
            <div className="bar-track">
              <div className={`bar-fill ${it.value < 0 ? 'bar-negative' : ''}`} style={{ height: `${h}%` }} />
            </div>
            <div className="bar-label">{it.label}</div>
            {it.sub && <div className="bar-sub">{it.sub}</div>}
          </div>
        );
      })}
    </div>
  );
}

export function AttentionList({ items }: { items: any[] }) {
  if (!items || items.length === 0) {
    return <div className="empty-cell">Отклонений не выявлено — все показатели в норме.</div>;
  }
  return (
    <ul className="attention-list">
      {items.map((it, i) => (
        <li key={i} className={`attention-item att-${it.severity || 'info'}`}>
          <div className="attention-dot" />
          <div className="attention-text">
            <div className="attention-title">{it.title}</div>
            <div className="attention-detail">{it.detail}</div>
            {Array.isArray(it.list) && it.list.length > 0 && (
              <div className="attention-sub">{it.list.slice(0, 5).join(' · ')}</div>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
