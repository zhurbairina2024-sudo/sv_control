import { Link } from 'react-router-dom';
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
  AttentionList,
} from '../components';
import type { Column } from '../components';
import { fmtDate, fmtKg, fmtKzt, fmtNum, fmtPct, periodLabel } from '../format';

const DIRS: { key: string; label: string; unit: 'kg' | 'kzt' }[] = [
  { key: 'arai', label: 'Арай', unit: 'kg' },
  { key: 'cheese', label: 'Сыр', unit: 'kzt' },
  { key: 'fish', label: 'Рыба', unit: 'kzt' },
  { key: 'other', label: 'Прочее', unit: 'kzt' },
];

export default function Dashboard() {
  const { period, dataVersion } = useApp();
  const path = period ? `/api/dashboard?period=${encodeURIComponent(period)}&v=${dataVersion}` : null;
  const { data, loading, error, reload } = useFetch<any>(path);

  if (loading && !data) {
    return (
      <>
        <PageHeader title="Главный экран" />
        <Loading />
      </>
    );
  }
  if (error) {
    return (
      <>
        <PageHeader title="Главный экран" />
        <ErrorBox error={error} onRetry={reload} />
      </>
    );
  }
  if (!data) return null;

  const d = data;
  const P = d.period || {};
  const dept = d.dept || {};
  const plan = dept.plan || {};
  const fact = dept.fact || {};
  const exec = dept.exec || {};
  const prev = dept.prevFact || {};
  const debt = d.debt || {};

  const header = (
    <PageHeader
      title="Главный экран"
      subtitle={
        d.hasData
          ? `${periodLabel(P.period || period)} · данные за ${fmtDate(P.dataMin)} – ${fmtDate(P.dataMax)}${P.isPartial ? ' (неполный период)' : ''}`
          : periodLabel(P.period || period)
      }
    />
  );

  if (!d.hasData) {
    return (
      <>
        {header}
        <Panel>
          <div className="empty-state">
            <h2>Нет данных о продажах за {periodLabel(P.period || period)}</h2>
            <p>Загрузите отчёт «Продажи» из 1С, планы и дебиторку — аналитика появится автоматически.</p>
            <Link className="btn btn-primary" to="/import">
              Перейти к импорту Excel
            </Link>
          </div>
        </Panel>
      </>
    );
  }

  const cardColumns: Column<any>[] = [
    {
      title: 'Торговый представитель',
      key: 'agent',
      render: (r) => (
        <Link className="cell-name" to={`/agents/${encodeURIComponent(r.agent)}`}>
          {r.agent}
        </Link>
      ),
    },
    { title: 'План', align: 'right', render: (r) => fmtKzt(r.plan?.total || 0) },
    { title: 'Факт', align: 'right', render: (r) => fmtKzt(r.fact?.total || 0) },
    { title: 'Выполнение', width: '150px', render: (r) => <Progress value={r.exec?.total} compact /> },
    { title: 'Продажи', align: 'right', render: (r) => fmtKzt(r.fact?.sales || 0) },
    { title: 'Возвраты', align: 'right', render: (r) => fmtKzt(r.fact?.returns || 0) },
    { title: 'Вес', align: 'right', render: (r) => fmtKg(r.fact?.weight || 0) },
    { title: 'Дебиторка', align: 'right', render: (r) => fmtKzt(r.debt?.total || 0) },
    {
      title: 'Клиенты',
      align: 'center',
      render: (r) => `${fmtNum(r.clients?.active || 0, 0)} / ${fmtNum(r.clients?.total || 0, 0)}`,
    },
    {
      title: 'Статус',
      align: 'center',
      render: (r) => {
        const p = r.plan?.total || 0;
        const e = r.exec?.total;
        if (!p) return <Badge tone="neutral">Без плана</Badge>;
        if (e !== null && e !== undefined && e >= 100) return <Badge tone="good">План выполнен</Badge>;
        return <Badge tone="warn">Ниже плана</Badge>;
      },
    },
  ];

  const weeks = (d.weekly || []).map((w: any) => ({
    label: fmtDate(w.weekStart).slice(0, 5),
    value: Number(w.net || 0),
    sub: w.isPartial ? 'н.п.' : undefined,
  }));

  const lostClients = dept.clients?.lost ?? dept.deptLost?.length ?? 0;
  const decliningClients = dept.clients?.declining ?? dept.deptDeclining?.length ?? 0;

  return (
    <>
      {header}

      <div className="grid grid-4">
        <StatCard
          label="Продажи отдела — план"
          value={fmtKzt(plan.total || 0)}
          sub={`Арай: ${fmtKg(plan.arai || 0)}`}
          tone="navy"
        />
        <StatCard
          label="Продажи отдела — факт"
          value={fmtKzt(fact.total || 0)}
          sub={`Продажи ${fmtKzt(fact.sales || 0)} · возвраты ${fmtKzt(fact.returns || 0)}`}
        />
        <StatCard
          label="Выполнение плана"
          value={fmtPct(exec.total)}
          sub={`Пред. период: ${fmtKzt(dept.prevNet ?? prev.total ?? 0)} · динамика ${fmtPct(dept.growthPct)}`}
        >
          <Progress value={exec.total} />
        </StatCard>
        <StatCard
          label="Дебиторка"
          value={fmtKzt(debt.total || 0)}
          sub={`Просрочено: ${fmtKzt(debt.overdue || 0)} · клиентов: ${fmtNum(debt.clients || 0, 0)}`}
          tone={debt.overdue > 0 ? 'danger' : 'default'}
        />
      </div>

      <h2 className="section-title">Направления</h2>
      <div className="grid grid-4">
        {DIRS.map((dd) => {
          const isKg = dd.unit === 'kg';
          const f = isKg ? fmtKg(fact[dd.key] || 0) : fmtKzt(fact[dd.key] || 0);
          const p = isKg ? fmtKg(plan[dd.key] || 0) : fmtKzt(plan[dd.key] || 0);
          return (
            <div className="stat-card" key={dd.key}>
              <div className="stat-label">{dd.label}</div>
              <div className="stat-value">{f}</div>
              <div className="stat-sub">План: {p}</div>
              <Progress value={exec[dd.key]} />
            </div>
          );
        })}
      </div>

      <div className="grid grid-4">
        <StatCard label="Активные клиенты" value={fmtNum(dept.clients?.active || 0, 0)} sub={`Новых: ${fmtNum(dept.clients?.newCount || 0, 0)}`} />
        <StatCard label="Потерянные клиенты" value={fmtNum(lostClients, 0)} tone={lostClients > 0 ? 'danger' : 'default'} sub="Не покупали в текущем периоде" />
        <StatCard label="Снижение закупок" value={fmtNum(decliningClients, 0)} tone={decliningClients > 0 ? 'danger' : 'default'} sub="Падение к предыдущему периоду" />
        <StatCard label="Общий вес отгрузок" value={fmtKg(fact.weight || 0)} sub={`Товарных строк: ${fmtNum(fact.products || 0, 0)}`} />
      </div>

      <Panel
        title="Требует внимания"
        subtitle="ТП ниже плана, рост дебиторки, клиенты без продаж, падение ассортимента"
      >
        <AttentionList items={d.attention || []} />
      </Panel>

      <Panel title="Динамика по неделям" subtitle="Чистые продажи (продажи минус возвраты), ₸">
        <BarSeries items={weeks} valueFormatter={(v) => fmtKzt(v)} />
      </Panel>

      <Panel title="Торговые представители" subtitle="Нажмите на ФИО, чтобы открыть карточку ТП">
        <DataTable columns={cardColumns} rows={d.cards || []} rowKey={(r) => r.agent} empty="Нет данных по торговым представителям" />
      </Panel>
    </>
  );
}
