import { Link, useParams } from 'react-router-dom';
import { useApp } from '../store';
import {
  useFetch,
  Loading,
  ErrorBox,
  PageHeader,
  Panel,
  StatCard,
  Badge,
  Progress,
  DataTable,
  BarSeries,
} from '../components';
import type { Column } from '../components';
import { fmtDate, fmtKg, fmtKzt, fmtNum, fmtPct, periodLabel, CLIENT_STATUS_LABEL } from '../format';

const DIRS: { key: string; label: string; unit: 'kg' | 'kzt' }[] = [
  { key: 'arai', label: 'Арай', unit: 'kg' },
  { key: 'cheese', label: 'Сыр', unit: 'kzt' },
  { key: 'fish', label: 'Рыба', unit: 'kzt' },
  { key: 'other', label: 'Прочее', unit: 'kzt' },
];

export default function AgentCardPage() {
  const { name } = useParams<{ name: string }>();
  const { period, dataVersion } = useApp();
  const agentName = name ? decodeURIComponent(name) : '';
  const path = agentName
    ? `/api/agents/${encodeURIComponent(agentName)}/card?period=${encodeURIComponent(period)}&v=${dataVersion}`
    : null;
  const { data, loading, error, reload } = useFetch<any>(path);

  if (loading && !data) {
    return (
      <>
        <PageHeader title="Карточка торгового представителя" />
        <Loading />
      </>
    );
  }
  if (error) {
    return (
      <>
        <PageHeader title="Карточка торгового представителя" />
        <ErrorBox error={error} onRetry={reload} />
      </>
    );
  }
  if (!data) return null;

  const s = data.summary || {};
  const plan = s.plan || {};
  const fact = s.fact || {};
  const prev = s.prevFact || {};
  const exec = s.exec || {};
  const clients = s.clients || {};
  const debt = s.debt || {};
  const growth = debt.growth || {};

  const clientCols: Column<any>[] = [
    { title: 'Клиент', key: 'client', render: (r) => <span className="cell-name">{r.client}</span> },
    { title: 'Нетто, ₸', align: 'right', render: (r) => fmtKzt(r.net || 0) },
    { title: 'Пред. период', align: 'right', render: (r) => fmtKzt(r.prevNet || 0) },
    {
      title: 'Изменение',
      align: 'right',
      render: (r) => {
        if (r.dropPct === null || r.dropPct === undefined) return '—';
        const bad = Number(r.dropPct) > 0;
        return <span className={bad ? 'text-bad' : 'text-good'}>{bad ? `−${fmtPct(r.dropPct)}` : `+${fmtPct(Math.abs(r.dropPct))}`}</span>;
      },
    },
    { title: 'Вес', align: 'right', render: (r) => fmtKg(r.weight || 0) },
    { title: 'Товаров', align: 'center', render: (r) => `${fmtNum(r.products || 0, 0)} / ${fmtNum(r.prevProducts || 0, 0)}` },
    {
      title: 'Статус',
      align: 'center',
      render: (r) => {
        const st = String(r.status || 'active');
        const tone = st === 'active' ? 'good' : st === 'new' ? 'info' : st === 'declining' ? 'warn' : st === 'lost' ? 'bad' : 'neutral';
        return (
          <>
            <Badge tone={tone as any}>{CLIENT_STATUS_LABEL[st] || st}</Badge>
            {r.assortmentDrop && <Badge tone="warn">Падение ассортимента</Badge>}
          </>
        );
      },
    },
  ];

  const rawCols: Column<any>[] = [
    { title: 'Исходное ФИО (как в 1С)', key: 'rawAgent' },
    { title: 'Строк продаж', align: 'right', render: (r) => fmtNum(r.rows || 0, 0) },
    { title: 'Нетто, ₸', align: 'right', render: (r) => fmtKzt(r.net || 0) },
    { title: 'Первая продажа', align: 'center', render: (r) => fmtDate(r.minDate) },
    { title: 'Последняя продажа', align: 'center', render: (r) => fmtDate(r.maxDate) },
  ];

  const debtClientCols: Column<any>[] = [
    { title: 'Клиент', key: 'client' },
    { title: 'Накладных', align: 'right', render: (r) => fmtNum(r.invoices || 0, 0) },
    { title: 'Сумма', align: 'right', render: (r) => fmtKzt(r.amount || 0) },
    { title: 'Оплачено', align: 'right', render: (r) => fmtKzt(r.paid || 0) },
    { title: 'Долг', align: 'right', render: (r) => <strong>{fmtKzt(r.debt || 0)}</strong> },
    { title: 'Просрочено', align: 'right', render: (r) => fmtKzt(r.overdue || 0) },
    { title: 'Макс. дней', align: 'center', render: (r) => fmtNum(r.maxDays || 0, 0) },
    { title: 'Последняя отгрузка', align: 'center', render: (r) => fmtDate(r.lastShipment) },
  ];

  const debtRowCols: Column<any>[] = [
    { title: 'Клиент', key: 'client' },
    { title: 'Дата отгрузки', align: 'center', render: (r) => fmtDate(r.shipmentDate) },
    { title: 'Накладная', key: 'invoice' },
    { title: 'Сумма', align: 'right', render: (r) => fmtKzt(r.amount || 0) },
    { title: 'Оплачено', align: 'right', render: (r) => fmtKzt(r.paid || 0) },
    { title: 'Долг', align: 'right', render: (r) => <strong>{fmtKzt(r.debt || 0)}</strong> },
    { title: 'Дней', align: 'right', render: (r) => fmtNum(r.days || 0, 0) },
    { title: 'Исходный ТП', key: 'rawAgent' },
  ];

  const monthItems = (data.months || []).map((m: any) => ({
    label: m.label,
    value: Number(m.net || 0),
  }));

  const assortment = s.assortment || {};

  return (
    <>
      <PageHeader
        title={agentName}
        subtitle={
          <>
            {periodLabel(data.period?.period || period)} · исходных ответственных в 1С:{' '}
            {(data.rawAgents || []).length || 1} ·{' '}
            <Link to="/agents" className="btn-link">
              все ТП
            </Link>
          </>
        }
      />

      <div className="grid grid-4">
        <StatCard label="План" value={fmtKzt(plan.total || 0)} sub={`Арай: ${fmtKg(plan.arai || 0)}`} tone="navy" />
        <StatCard
          label="Факт"
          value={fmtKzt(fact.total || 0)}
          sub={`Продажи ${fmtKzt(fact.sales || 0)} · возвраты ${fmtKzt(fact.returns || 0)}`}
        />
        <StatCard
          label="Выполнение плана"
          value={fmtPct(exec.total)}
          sub={`Пред. период: ${fmtKzt(prev.total || 0)}`}
        >
          <Progress value={exec.total} />
        </StatCard>
        <StatCard label="Вес отгрузок" value={fmtKg(fact.weight || 0)} sub={`Товаров: ${fmtNum(fact.products || 0, 0)}`} />
      </div>

      <Panel title="Направления" subtitle="План, факт и выполнение по направлениям">
        <DataTable
          columns={[
            { title: 'Направление', render: (r) => <span className="cell-name">{r.label}</span> },
            {
              title: 'План',
              align: 'right',
              render: (r) => (r.unit === 'kg' ? fmtKg(r.plan || 0) : fmtKzt(r.plan || 0)),
            },
            {
              title: 'Факт',
              align: 'right',
              render: (r) => (r.unit === 'kg' ? fmtKg(r.fact || 0) : fmtKzt(r.fact || 0)),
            },
            { title: 'Выполнение', width: '180px', render: (r) => <Progress value={r.exec} compact /> },
          ]}
          rows={DIRS.map((dd) => ({
            key: dd.key,
            label: dd.label,
            unit: dd.unit,
            plan: plan[dd.key] || 0,
            fact: fact[dd.key] || 0,
            exec: exec[dd.key],
          }))}
          rowKey={(r) => r.key}
        />
      </Panel>

      <div className="grid grid-4">
        <StatCard label="Активные клиенты" value={fmtNum(clients.active || 0, 0)} sub={`Всего в периоде: ${fmtNum(clients.total || 0, 0)}`} />
        <StatCard label="Потерянные клиенты" value={fmtNum(clients.lost || 0, 0)} tone={(clients.lost || 0) > 0 ? 'danger' : 'default'} />
        <StatCard label="Снижение закупок" value={fmtNum(clients.declining || 0, 0)} tone={(clients.declining || 0) > 0 ? 'danger' : 'default'} />
        <StatCard
          label="Ассортимент"
          value={`${fmtNum(assortment.cur || 0, 0)} / ${fmtNum(assortment.prev || 0, 0)}`}
          sub={assortment.isDrop ? `Падение на ${fmtPct(assortment.dropPct)} · клиентов: ${fmtNum(assortment.dropCount || 0, 0)}` : 'Без падения ассортимента'}
          tone={assortment.isDrop ? 'danger' : 'default'}
        />
      </div>

      <Panel title="Клиенты" subtitle="Активные клиенты и динамика закупок к предыдущему периоду">
        <DataTable columns={clientCols} rows={clients.list || []} rowKey={(r) => r.client_key || r.client} empty="Продаж клиентам нет" />
      </Panel>

      <Panel
        title="Дебиторка"
        subtitle={`Долг: ${fmtKzt(debt.total || 0)} · просрочено: ${fmtKzt(debt.overdue || 0)} · клиентов: ${fmtNum(debt.clients || 0, 0)} · макс. просрочка: ${fmtNum(debt.maxDays || 0, 0)} дн.`}
      >
        <DataTable
          columns={debtClientCols}
          rows={data.debtByClient || []}
          rowKey={(r) => r.client_key || r.client}
          empty="Дебиторской задолженности нет"
        />
      </Panel>

      <Panel title="Накладные с долгом" subtitle={`Оплачено ${fmtKzt(debt.paid || 0)} из ${fmtKzt(debt.amount || 0)}`}>
        <DataTable columns={debtRowCols} rows={data.debtRows || []} rowKey={(r) => r.id} empty="Задолженности по накладным нет" />
      </Panel>

      <Panel title="История исходных ответственных" subtitle="Сохраняется исходное ФИО из 1С после объединения ТП">
        <DataTable columns={rawCols} rows={data.rawAgents || []} rowKey={(r) => r.rawAgent} empty="Нет исходных ответственных" />
      </Panel>

      <Panel
        title="Продажи по месяцам"
        subtitle={`Нетто, ₸ · динамика дебиторки: ${fmtKzt(growth.diff || 0)}${growth.pct !== null && growth.pct !== undefined ? ` (${fmtPct(growth.pct)})` : ''}`}
      >
        <BarSeries items={monthItems} valueFormatter={(v) => fmtKzt(v)} />
      </Panel>
    </>
  );
}
