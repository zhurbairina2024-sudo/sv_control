import { useMemo, useState } from 'react';
import { useApp } from '../store';
import { useFetch, Loading, ErrorBox, PageHeader, Panel, StatCard, Badge, DataTable, Tabs } from '../components';
import type { Column } from '../components';
import { fmtDate, fmtKg, fmtKzt, fmtNum, fmtPct, periodLabel } from '../format';

export default function Clients() {
  const { period, dataVersion } = useApp();
  const [tab, setTab] = useState('sales');
  const [q, setQ] = useState('');
  const v = `&v=${dataVersion}`;
  const p = encodeURIComponent(period);

  const sales = useFetch<any>(period ? `/api/reports/sales-client?period=${p}${v}` : null);
  const lost = useFetch<any>(period ? `/api/reports/lost-clients?period=${p}${v}` : null);
  const declining = useFetch<any>(period ? `/api/reports/declining-clients?period=${p}${v}` : null);

  const needle = q.trim().toLowerCase();
  const filter = (rows: any[]) => (needle ? rows.filter((r) => String(r.client || '').toLowerCase().includes(needle)) : rows);

  const salesRows = useMemo(() => filter(sales.data?.rows || []), [sales.data, needle]);
  const lostRows = useMemo(() => filter(lost.data?.rows || []), [lost.data, needle]);
  const decRows = useMemo(() => filter(declining.data?.rows || []), [declining.data, needle]);

  const activeFetch = tab === 'sales' ? sales : tab === 'lost' ? lost : declining;

  const salesCols: Column<any>[] = [
    { title: 'Клиент', render: (r) => <span className="cell-name">{r.client}</span> },
    { title: 'ТП', render: (r) => <span className="cell-sub">{r.agents}</span> },
    { title: 'Продажи', align: 'right', render: (r) => fmtKzt(r.sales || 0) },
    { title: 'Возвраты', align: 'right', render: (r) => fmtKzt(r.returns || 0) },
    { title: 'Нетто', align: 'right', render: (r) => <strong>{fmtKzt(r.net || 0)}</strong> },
    { title: 'Доля', align: 'right', render: (r) => fmtPct(r.share) },
    { title: 'Вес', align: 'right', render: (r) => fmtKg(r.weight || 0) },
    { title: 'Товаров', align: 'center', render: (r) => fmtNum(r.products || 0, 0) },
  ];

  const lostCols: Column<any>[] = [
    { title: 'Клиент', render: (r) => <span className="cell-name">{r.client}</span> },
    { title: 'ТП', key: 'agent' },
    { title: 'Нетто пред. периода', align: 'right', render: (r) => fmtKzt(r.prevNet || 0) },
    { title: 'Вес пред. периода', align: 'right', render: (r) => fmtKg(r.prevWeight || 0) },
    { title: 'Товаров', align: 'center', render: (r) => fmtNum(r.prevProducts || 0, 0) },
    { title: 'Последняя покупка', align: 'center', render: (r) => fmtDate(r.lastDate) },
    { title: 'Дней без покупок', align: 'right', render: (r) => fmtNum(r.daysSinceLast || 0, 0) },
  ];

  const decCols: Column<any>[] = [
    { title: 'Клиент', render: (r) => <span className="cell-name">{r.client}</span> },
    { title: 'ТП', key: 'agent' },
    { title: 'Нетто пред. периода', align: 'right', render: (r) => fmtKzt(r.prevNet || 0) },
    { title: 'Нетто текущего', align: 'right', render: (r) => fmtKzt(r.net || 0) },
    { title: 'Падение', align: 'right', render: (r) => <span className="text-bad">−{fmtPct(r.dropPct)}</span> },
    { title: 'Потеря, ₸', align: 'right', render: (r) => fmtKzt(Math.abs(r.delta || 0)) },
    { title: 'Товаров', align: 'center', render: (r) => `${fmtNum(r.products || 0, 0)} / ${fmtNum(r.prevProducts || 0, 0)}` },
    {
      title: 'Признак',
      align: 'center',
      render: (r) => (r.assortmentDrop ? <Badge tone="warn">Падение ассортимента</Badge> : <span className="muted">—</span>),
    },
  ];

  return (
    <>
      <PageHeader
        title="Клиенты"
        subtitle={`${periodLabel(period)} · продажи торговых точек, потерянные клиенты и снижение закупок`}
      />

      <Tabs
        tabs={[
          { key: 'sales', label: 'Продажи по клиентам' },
          { key: 'lost', label: `Потерянные${lost.data ? ` (${lost.data.rows?.length || 0})` : ''}` },
          { key: 'declining', label: `Снижение закупок${declining.data ? ` (${declining.data.rows?.length || 0})` : ''}` },
        ]}
        active={tab}
        onChange={setTab}
      />

      <div className="filters">
        <div className="field" style={{ maxWidth: 340 }}>
          <label className="field-label" htmlFor="clients-q">
            Поиск по клиенту
          </label>
          <input
            id="clients-q"
            className="input"
            type="search"
            placeholder="Название торговой точки"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
      </div>

      {activeFetch.error && <ErrorBox error={activeFetch.error} onRetry={activeFetch.reload} />}

      {tab === 'sales' && (
        <>
          {sales.loading && !sales.data ? (
            <Loading />
          ) : (
            <Panel title="Продажи по клиентам" subtitle={`Клиентов: ${fmtNum(salesRows.length, 0)}`}>
              <DataTable columns={salesCols} rows={salesRows} rowKey={(r) => r.client_key} empty="Нет продаж клиентам за период" />
            </Panel>
          )}
        </>
      )}

      {tab === 'lost' && (
        <>
          <div className="grid grid-3">
            <StatCard label="Потерянные клиенты" value={fmtNum(lost.data?.rows?.length || 0, 0)} tone={(lost.data?.rows?.length || 0) > 0 ? 'danger' : 'default'} />
            <StatCard label="Потерянный оборот" value={fmtKzt(lost.data?.totalLost || 0)} tone="navy" />
          </div>
          {lost.loading && !lost.data ? (
            <Loading />
          ) : (
            <Panel title="Потерянные клиенты" subtitle="Покупали в предыдущем периоде, но не покупают в текущем">
              <DataTable columns={lostCols} rows={lostRows} rowKey={(r) => r.client_key} empty="Потерянных клиентов нет" />
            </Panel>
          )}
        </>
      )}

      {tab === 'declining' && (
        <>
          <div className="grid grid-3">
            <StatCard label="Клиенты со снижением" value={fmtNum(declining.data?.rows?.length || 0, 0)} tone={(declining.data?.rows?.length || 0) > 0 ? 'danger' : 'default'} />
            <StatCard label="Потеря закупок" value={fmtKzt(declining.data?.totalLoss || 0)} tone="navy" />
          </div>
          {declining.loading && !declining.data ? (
            <Loading />
          ) : (
            <Panel title="Снижение закупок" subtitle="Клиенты, сократившие закупки к предыдущему периоду">
              <DataTable columns={decCols} rows={decRows} rowKey={(r) => r.client_key} empty="Снижения закупок нет" />
            </Panel>
          )}
        </>
      )}
    </>
  );
}
