import { useMemo, useState } from 'react';
import { useApp } from '../store';
import { useFetch, Loading, ErrorBox, PageHeader, Panel, StatCard, Badge, DataTable, Tabs } from '../components';
import type { Column } from '../components';
import { fmtDate, fmtKzt, fmtNum, fmtPct } from '../format';

export default function Debt() {
  const { period, dataVersion } = useApp();
  const [tab, setTab] = useState('agent');
  const [q, setQ] = useState('');

  const summary = useFetch<any>(period ? `/api/debt/summary?period=${encodeURIComponent(period)}&v=${dataVersion}` : null);
  const byAgent = useFetch<any>(`/api/debt/by-agent?v=${dataVersion}`);
  const byClient = useFetch<any>(`/api/debt/by-client?v=${dataVersion}`);
  const overdue = useFetch<any>(`/api/debt/overdue?v=${dataVersion}`);
  const rowsFetch = useFetch<any>(`/api/debt/rows?v=${dataVersion}`);

  const needle = q.trim().toLowerCase();
  const match = (r: any, fields: string[]) =>
    !needle || fields.some((f) => String(r[f] || '').toLowerCase().includes(needle));

  const agentRows = useMemo(() => (byAgent.data?.rows || []).filter((r: any) => match(r, ['agent'])), [byAgent.data, needle]);
  const clientRows = useMemo(
    () => (byClient.data?.rows || []).filter((r: any) => match(r, ['client', 'agents'])),
    [byClient.data, needle],
  );
  const overdueRows = useMemo(
    () => (overdue.data?.rows || []).filter((r: any) => match(r, ['client', 'agent', 'invoice'])),
    [overdue.data, needle],
  );
  const allRows = useMemo(
    () => (rowsFetch.data?.rows || []).filter((r: any) => match(r, ['client', 'agent', 'invoice'])),
    [rowsFetch.data, needle],
  );

  const active = tab === 'agent' ? byAgent : tab === 'client' ? byClient : tab === 'overdue' ? overdue : rowsFetch;

  const t = summary.data?.totals || {};
  const growth = summary.data?.growth || {};

  const agentCols: Column<any>[] = [
    { title: 'Торговый представитель', render: (r) => <span className="cell-name">{r.agent}</span> },
    { title: 'Клиентов', align: 'center', render: (r) => fmtNum(r.clients || 0, 0) },
    { title: 'Накладных', align: 'center', render: (r) => fmtNum(r.invoices || 0, 0) },
    { title: 'Сумма', align: 'right', render: (r) => fmtKzt(r.amount || 0) },
    { title: 'Оплачено', align: 'right', render: (r) => fmtKzt(r.paid || 0) },
    { title: 'Долг', align: 'right', render: (r) => <strong>{fmtKzt(r.debt || 0)}</strong> },
    { title: 'Просрочено', align: 'right', render: (r) => <span className={(r.overdue || 0) > 0 ? 'text-bad' : ''}>{fmtKzt(r.overdue || 0)}</span> },
    { title: 'Макс. дней', align: 'right', render: (r) => fmtNum(r.maxDays || 0, 0) },
    {
      title: 'Рост долга',
      align: 'right',
      render: (r) => {
        const g = r.growth || {};
        if (!g.diff) return '—';
        return <span className={g.diff > 0 ? 'text-bad' : 'text-good'}>{g.diff > 0 ? '+' : ''}{fmtKzt(g.diff)}{g.pct !== null && g.pct !== undefined ? ` (${fmtPct(g.pct)})` : ''}</span>;
      },
    },
  ];

  const clientCols: Column<any>[] = [
    { title: 'Клиент', render: (r) => <span className="cell-name">{r.client}</span> },
    { title: 'ТП', render: (r) => <span className="cell-sub">{r.agents}</span> },
    { title: 'Накладных', align: 'center', render: (r) => fmtNum(r.invoices || 0, 0) },
    { title: 'Сумма', align: 'right', render: (r) => fmtKzt(r.amount || 0) },
    { title: 'Оплачено', align: 'right', render: (r) => fmtKzt(r.paid || 0) },
    { title: 'Долг', align: 'right', render: (r) => <strong>{fmtKzt(r.debt || 0)}</strong> },
    { title: 'Просрочено', align: 'right', render: (r) => fmtKzt(r.overdue || 0) },
    { title: 'Макс. дней', align: 'right', render: (r) => fmtNum(r.maxDays || 0, 0) },
    { title: 'Последняя отгрузка', align: 'center', render: (r) => fmtDate(r.lastShipment) },
  ];

  const overdueCols: Column<any>[] = [
    { title: 'Клиент', render: (r) => <span className="cell-name">{r.client}</span> },
    { title: 'ТП', key: 'agent' },
    { title: 'Накладная', key: 'invoice' },
    { title: 'Дата отгрузки', align: 'center', render: (r) => fmtDate(r.shipmentDate) },
    { title: 'Сумма', align: 'right', render: (r) => fmtKzt(r.amount || 0) },
    { title: 'Оплачено', align: 'right', render: (r) => fmtKzt(r.paid || 0) },
    { title: 'Долг', align: 'right', render: (r) => <strong>{fmtKzt(r.debt || 0)}</strong> },
    {
      title: 'Просрочка',
      align: 'right',
      render: (r) => <Badge tone={(r.days || 0) > 60 ? 'bad' : 'warn'}>{fmtNum(r.days || 0, 0)} дн.</Badge>,
    },
    { title: 'Исходный ТП', render: (r) => <span className="cell-sub">{r.rawAgent}</span> },
  ];

  const rowCols: Column<any>[] = [
    { title: 'Клиент', render: (r) => <span className="cell-name">{r.client}</span> },
    { title: 'ТП', key: 'agent' },
    { title: 'Исходный ТП', render: (r) => <span className="cell-sub">{r.rawAgent}</span> },
    { title: 'Дата отгрузки', align: 'center', render: (r) => fmtDate(r.shipmentDate) },
    { title: 'Накладная', key: 'invoice' },
    { title: 'Сумма', align: 'right', render: (r) => fmtKzt(r.amount || 0) },
    { title: 'Оплачено', align: 'right', render: (r) => fmtKzt(r.paid || 0) },
    { title: 'Долг', align: 'right', render: (r) => <strong>{fmtKzt(r.debt || 0)}</strong> },
    { title: 'Дней', align: 'right', render: (r) => fmtNum(r.days || 0, 0) },
  ];

  const hasData = summary.data?.hasData;

  return (
    <>
      <PageHeader
        title="Дебиторка"
        subtitle="Загружается из Excel «Дебиторка»; суммы объединённых ТП складываются в одной карточке"
      />

      {summary.error && <ErrorBox error={summary.error} onRetry={summary.reload} />}

      {summary.loading && !summary.data ? (
        <Loading />
      ) : !hasData ? (
        <Panel>
          <div className="empty-state">
            <h2>Дебиторка ещё не загружена</h2>
            <p>Загрузите Excel «Дебиторка» на странице импорта — долги по ТП, клиентам и просрочке появятся здесь.</p>
          </div>
        </Panel>
      ) : (
        <>
          <div className="grid grid-4">
            <StatCard label="Общий долг" value={fmtKzt(t.debt || 0)} sub={`Накладных: ${fmtNum(t.invoices || 0, 0)} · клиентов: ${fmtNum(t.clients || 0, 0)}`} tone="navy" />
            <StatCard label="Просроченная задолженность" value={fmtKzt(t.overdue || 0)} tone={(t.overdue || 0) > 0 ? 'danger' : 'default'} sub={t.debt ? fmtPct((t.overdue / t.debt) * 100) + ' от долга' : undefined} />
            <StatCard label="Отгружено / оплачено" value={fmtKzt(t.amount || 0)} sub={`Оплачено: ${fmtKzt(t.paid || 0)}`} />
            <StatCard
              label="Рост дебиторки к пред. периоду"
              value={growth.diff !== null && growth.diff !== undefined ? `${growth.diff > 0 ? '+' : ''}${fmtKzt(growth.diff)}` : '—'}
              sub={growth.pct !== null && growth.pct !== undefined ? `${fmtPct(growth.pct)} к ${fmtKzt(growth.prev || 0)}` : `Пред. период: ${fmtKzt(growth.prev || 0)}`}
              tone={(growth.diff || 0) > 0 ? 'danger' : 'default'}
            />
          </div>

          <Tabs
            tabs={[
              { key: 'agent', label: 'По ТП' },
              { key: 'client', label: 'По клиентам' },
              { key: 'overdue', label: `Просрочка${overdue.data ? ` (${overdue.data.rows?.length || 0})` : ''}` },
              { key: 'rows', label: 'Все накладные' },
            ]}
            active={tab}
            onChange={setTab}
          />

          <div className="filters">
            <div className="field" style={{ maxWidth: 340 }}>
              <label className="field-label" htmlFor="debt-q">
                Поиск
              </label>
              <input
                id="debt-q"
                className="input"
                type="search"
                placeholder="Клиент, ТП или накладная"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            </div>
          </div>

          {active.error && <ErrorBox error={active.error} onRetry={active.reload} />}

          {tab === 'agent' && (
            <Panel title="Дебиторка по торговым представителям" subtitle={`ТП: ${fmtNum(agentRows.length, 0)}`}>
              <DataTable columns={agentCols} rows={agentRows} rowKey={(r) => r.agent} empty="Задолженности по ТП нет" />
            </Panel>
          )}
          {tab === 'client' && (
            <Panel title="Дебиторка по клиентам" subtitle={`Клиентов с долгом: ${fmtNum(clientRows.length, 0)}`}>
              <DataTable columns={clientCols} rows={clientRows} rowKey={(r) => r.client_key || r.client} empty="Задолженности по клиентам нет" />
            </Panel>
          )}
          {tab === 'overdue' && (
            <Panel title="Просроченная дебиторка" subtitle="Накладные с долгом более 30 дней">
              <DataTable columns={overdueCols} rows={overdueRows} rowKey={(r) => r.id} empty="Просроченной задолженности нет" />
            </Panel>
          )}
          {tab === 'rows' && (
            <Panel title="Все накладные с долгом" subtitle={`Записей: ${fmtNum(allRows.length, 0)}`}>
              <DataTable columns={rowCols} rows={allRows} rowKey={(r) => r.id} empty="Задолженности по накладным нет" />
            </Panel>
          )}
        </>
      )}
    </>
  );
}
