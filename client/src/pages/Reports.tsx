import { useState } from 'react';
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
  Tabs,
  BarSeries,
} from '../components';
import type { Column } from '../components';
import { fmtDate, fmtKg, fmtKzt, fmtNum, fmtPct, periodLabel, DIRECTION_LABEL } from '../format';

const REPORTS: { key: string; label: string }[] = [
  { key: 'sales-dept', label: 'Продажи отдела' },
  { key: 'sales-agent', label: 'Продажи по ТП' },
  { key: 'sales-client', label: 'Продажи по клиентам' },
  { key: 'sales-product', label: 'Продажи по товарам' },
  { key: 'plan-fact', label: 'План-факт' },
  { key: 'weekly', label: 'Динамика по неделям' },
  { key: 'months', label: 'Сравнение месяцев' },
  { key: 'lost-clients', label: 'Потерянные клиенты' },
  { key: 'declining-clients', label: 'Снижение закупок' },
];

const DIRKEYS: { key: string; label: string; kg?: boolean }[] = [
  { key: 'arai', label: 'Арай', kg: true },
  { key: 'cheese', label: 'Сыр' },
  { key: 'fish', label: 'Рыба' },
  { key: 'other', label: 'Прочее' },
];

function dirFmt(key: string, v: any): string {
  return key === 'arai' ? fmtKg(v) : fmtKzt(v);
}

export default function Reports() {
  const { period, dataVersion } = useApp();
  const [tab, setTab] = useState('sales-dept');
  const { data, loading, error, reload } = useFetch<any>(
    period ? `/api/reports/${tab}?period=${encodeURIComponent(period)}&v=${dataVersion}` : null,
  );

  const per = data?.period || {};
  const subtitle = `${periodLabel(per.period || period)} · ${per.isPartial ? `данные за ${fmtDate(per.dataMin)} – ${fmtDate(per.dataMax)}` : 'полный период'}`;

  const render = () => {
    if (loading && !data) return <Loading />;
    if (!data) return null;

    // 1. Продажи отдела
    if (tab === 'sales-dept') {
      const t = data.totals || {};
      const fact = t.fact || {};
      const plan = t.plan || {};
      const rows = data.rows || [];
      const cols: Column<any>[] = [
        { title: 'Торговый представитель', render: (r) => <span className="cell-name">{r.agent}</span> },
        { title: 'Продажи', align: 'right', render: (r) => fmtKzt(r.sales || 0) },
        { title: 'Возвраты', align: 'right', render: (r) => fmtKzt(r.returns || 0) },
        { title: 'Нетто', align: 'right', render: (r) => <strong>{fmtKzt(r.net || 0)}</strong> },
        { title: 'Вес', align: 'right', render: (r) => fmtKg(r.weight || 0) },
        { title: 'Арай', align: 'right', render: (r) => fmtKg(r.arai || 0) },
        { title: 'Сыр', align: 'right', render: (r) => fmtKzt(r.cheese || 0) },
        { title: 'Рыба', align: 'right', render: (r) => fmtKzt(r.fish || 0) },
        { title: 'Прочее', align: 'right', render: (r) => fmtKzt(r.other || 0) },
        { title: 'Доля', align: 'right', render: (r) => fmtPct(r.share) },
        {
          title: 'Динамика',
          align: 'right',
          render: (r) => {
            if (r.growthPct === null || r.growthPct === undefined) return '—';
            return <span={undefined} className={r.growthPct >= 0 ? 'text-good' : 'text-bad'}>{fmtPct(r.growthPct)}</span>;
          },
        },
      ];
      return (
        <>
          <div className="grid grid-4">
            <StatCard label="Продажи отдела, нетто" value={fmtKzt(fact.net || 0)} sub={`Продажи ${fmtKzt(fact.sales || 0)} · возвраты ${fmtKzt(fact.returns || 0)}`} tone="navy" />
            <StatCard label="План" value={fmtKzt(plan.total || 0)} sub={`Арай: ${fmtKg(plan.arai || 0)}`} />
            <StatCard label="Выполнение плана" value={fmtPct(t.exec)} sub={`Пред. период: ${fmtKzt(t.prev?.net || 0)}`}>
              <Progress value={t.exec} />
            </StatCard>
            <StatCard label="Вес отгрузок" value={fmtKg(fact.weight || 0)} sub={`Активных клиентов: ${fmtNum(fact.activeClients || 0, 0)}`} />
          </div>
          <Panel title="Продажи по направлениям">
            <DataTable
              columns={[
                { title: 'Направление', render: (r) => <span className="cell-name">{r.label}</span> },
                { title: 'План', align: 'right', render: (r) => dirFmt(r.key, r.plan || 0) },
                { title: 'Факт', align: 'right', render: (r) => dirFmt(r.key, r.fact || 0) },
                { title: 'Выполнение', width: '180px', render: (r) => <Progress value={r.exec} compact /> },
              ]}
              rows={data.byDirection || []}
              rowKey={(r) => r.key}
            />
          </Panel>
          <Panel title="Продажи отдела по торговым представителям">
            <DataTable columns={cols} rows={rows} rowKey={(r) => r.agent} empty="Нет продаж за период" />
          </Panel>
        </>
      );
    }

    // 2. Продажи по ТП
    if (tab === 'sales-agent') {
      const cols: Column<any>[] = [
        { title: 'Торговый представитель', render: (r) => <span className="cell-name">{r.agent}</span> },
        { title: 'План', align: 'right', render: (r) => fmtKzt(r.plan?.total || 0) },
        { title: 'Факт', align: 'right', render: (r) => fmtKzt(r.fact?.total || 0) },
        { title: 'Выполнение', width: '150px', render: (r) => <Progress value={r.exec?.total} compact /> },
        { title: 'Продажи', align: 'right', render: (r) => fmtKzt(r.fact?.sales || 0) },
        { title: 'Возвраты', align: 'right', render: (r) => fmtKzt(r.fact?.returns || 0) },
        { title: 'Вес', align: 'right', render: (r) => fmtKg(r.fact?.weight || 0) },
        { title: 'Доля', align: 'right', render: (r) => fmtPct(r.share) },
      ];
      const rawCols: Column<any>[] = [
        { title: 'Исходный ТП (как в 1С)', key: 'rawAgent' },
        { title: 'Объединённый ТП', render: (r) => <span className="cell-sub">{r.agent}</span> },
        { title: 'Нетто, ₸', align: 'right', render: (r) => fmtKzt(r.net || 0) },
        { title: 'Вес', align: 'right', render: (r) => fmtKg(r.weight || 0) },
        { title: 'Строк', align: 'right', render: (r) => fmtNum(r.rows || 0, 0) },
      ];
      return (
        <>
          <Panel title="Продажи по торговым представителям" subtitle="Планы, факт и выполнение с учётом объединения ТП">
            <DataTable columns={cols} rows={data.rows || []} rowKey={(r) => r.agent} empty="Нет продаж за период" />
          </Panel>
          <Panel title="Исходные ответственные из 1С" subtitle="Детализация по исходным ФИО до объединения">
            <DataTable columns={rawCols} rows={data.rawRows || []} rowKey={(r) => r.rawAgent} empty="Нет исходных ответственных" />
          </Panel>
        </>
      );
    }

    // 3. Продажи по клиентам
    if (tab === 'sales-client') {
      const cols: Column<any>[] = [
        { title: 'Клиент', render: (r) => <span className="cell-name">{r.client}</span> },
        { title: 'ТП', render: (r) => <span className="cell-sub">{r.agents}</span> },
        { title: 'Продажи', align: 'right', render: (r) => fmtKzt(r.sales || 0) },
        { title: 'Возвраты', align: 'right', render: (r) => fmtKzt(r.returns || 0) },
        { title: 'Нетто', align: 'right', render: (r) => <strong>{fmtKzt(r.net || 0)}</strong> },
        { title: 'Вес', align: 'right', render: (r) => fmtKg(r.weight || 0) },
        { title: 'Товаров', align: 'center', render: (r) => fmtNum(r.products || 0, 0) },
        { title: 'Доля', align: 'right', render: (r) => fmtPct(r.share) },
      ];
      return (
        <Panel title="Продажи по клиентам" subtitle={`Клиентов: ${fmtNum((data.rows || []).length, 0)} · всего нетто: ${fmtKzt(data.total || 0)}`}>
          <DataTable columns={cols} rows={data.rows || []} rowKey={(r) => r.client_key} empty="Нет продаж клиентам за период" />
        </Panel>
      );
    }

    // 4. Продажи по товарам
    if (tab === 'sales-product') {
      const cols: Column<any>[] = [
        { title: 'Номенклатура', render: (r) => <span className="cell-name">{r.product}</span> },
        {
          title: 'Направление',
          align: 'center',
          render: (r) => <Badge tone={r.direction === 'other' ? 'neutral' : 'navy'}>{r.directionLabel || DIRECTION_LABEL[r.direction] || r.direction}</Badge>,
        },
        { title: 'Продажи', align: 'right', render: (r) => fmtKzt(r.sales || 0) },
        { title: 'Возвраты', align: 'right', render: (r) => fmtKzt(r.returns || 0) },
        { title: 'Нетто', align: 'right', render: (r) => <strong>{fmtKzt(r.net || 0)}</strong> },
        { title: 'Вес', align: 'right', render: (r) => fmtKg(r.weight || 0) },
        { title: 'Клиентов', align: 'center', render: (r) => fmtNum(r.clients || 0, 0) },
        { title: 'ТП', align: 'center', render: (r) => fmtNum(r.agents || 0, 0) },
        { title: 'Доля', align: 'right', render: (r) => fmtPct(r.share) },
      ];
      return (
        <Panel title="Продажи по товарам" subtitle={`Позиций: ${fmtNum((data.rows || []).length, 0)} · всего нетто: ${fmtKzt(data.totalNet || 0)}`}>
          <DataTable columns={cols} rows={data.rows || []} rowKey={(r) => r.product_key} empty="Нет продаж товаров за период" />
        </Panel>
      );
    }

    // 5. План-факт
    if (tab === 'plan-fact') {
      const t = data.totals || {};
      const dirCols: Column<any>[] = DIRKEYS.map((d) => ({
        title: d.kg ? `${d.label}, кг` : d.label,
        align: 'right' as const,
        render: (r: any) => {
          const f = r.fact?.[d.key] ?? 0;
          const p = r.plan?.[d.key] ?? 0;
          const e = r.exec?.[d.key];
          return (
            <>
              <div>{dirFmt(d.key, f)}</div>
              <div className="cell-sub">
                план {dirFmt(d.key, p)} · {fmtPct(e)}
              </div>
            </>
          );
        },
      }));
      const cols: Column<any>[] = [
        { title: 'Торговый представитель', render: (r) => <span className="cell-name">{r.agent}</span> },
        { title: 'План, ₸', align: 'right', render: (r) => fmtKzt(r.plan?.total || 0) },
        { title: 'Факт, ₸', align: 'right', render: (r) => fmtKzt(r.fact?.total || 0) },
        { title: 'Выполнение', width: '150px', render: (r) => <Progress value={r.exec?.total} compact /> },
        ...dirCols,
      ];
      return (
        <>
          <div className="grid grid-4">
            <StatCard label="План отдела" value={fmtKzt(t.plan?.total || 0)} sub={`Арай: ${fmtKg(t.plan?.arai || 0)}`} tone="navy" />
            <StatCard label="Факт отдела" value={fmtKzt(t.fact?.total || 0)} sub={`Арай: ${fmtKg(t.fact?.arai || 0)}`} />
            <StatCard label="Выполнение плана" value={fmtPct(t.exec?.total)}>
              <Progress value={t.exec?.total} />
            </StatCard>
            <StatCard
              label="Выполнение по направлениям"
              value={DIRKEYS.map((d) => fmtPct(t.exec?.[d.key])).join(' · ')}
              sub="Арай · Сыр · Рыба · Прочее"
            />
          </div>
          <Panel title="План-факт по торговым представителям" subtitle="Выполнение в % пересчитывается сразу после изменения плана">
            <DataTable columns={cols} rows={data.rows || []} rowKey={(r) => r.agent} empty="Нет данных план-факта" />
          </Panel>
        </>
      );
    }

    // 6. Динамика по неделям
    if (tab === 'weekly') {
      const w = data.rows && data.rows.weeks ? data.rows : { weeks: [], totals: {} };
      const items = (w.weeks || []).map((x: any) => ({
        label: fmtDate(x.weekStart).slice(0, 5),
        value: Number(x.net || 0),
        sub: x.isPartial ? 'неполн.' : undefined,
      }));
      const cols: Column<any>[] = [
        { title: 'Неделя', render: (r) => <span className="cell-name">{r.label || `${fmtDate(r.weekStart)} – ${fmtDate(r.weekEnd)}`}</span> },
        { title: 'Продажи', align: 'right', render: (r) => fmtKzt(r.sales || 0) },
        { title: 'Возвраты', align: 'right', render: (r) => fmtKzt(r.returns || 0) },
        { title: 'Нетто', align: 'right', render: (r) => <strong>{fmtKzt(r.net || 0)}</strong> },
        { title: 'Вес', align: 'right', render: (r) => fmtKg(r.weight || 0) },
        { title: 'Арай', align: 'right', render: (r) => fmtKg(r.arai || 0) },
        { title: 'Сыр', align: 'right', render: (r) => fmtKzt(r.cheese || 0) },
        { title: 'Рыба', align: 'right', render: (r) => fmtKzt(r.fish || 0) },
        { title: 'Прочее', align: 'right', render: (r) => fmtKzt(r.other || 0) },
        { title: 'Признак', align: 'center', render: (r) => (r.isPartial ? <Badge tone="warn">Неполная</Badge> : <span className="muted">—</span>) },
      ];
      return (
        <>
          <Panel title="Динамика по неделям" subtitle="Чистые продажи (минус возвраты), ₸">
            <BarSeries items={items} valueFormatter={(v) => fmtKzt(v)} />
          </Panel>
          <Panel title="Недели периода" subtitle={`Недель: ${fmtNum((w.weeks || []).length, 0)}`}>
            <DataTable columns={cols} rows={w.weeks || []} rowKey={(r) => r.weekStart} empty="Нет данных по неделям" />
          </Panel>
        </>
      );
    }

    // 7. Сравнение месяцев
    if (tab === 'months') {
      const rows = data.rows || data.months || [];
      const items = rows.map((m: any) => ({ label: m.label, value: Number(m.net || 0) }));
      const cols: Column<any>[] = [
        { title: 'Месяц', render: (r) => <span className="cell-name">{r.label}</span> },
        { title: 'Продажи', align: 'right', render: (r) => fmtKzt(r.sales || 0) },
        { title: 'Возвраты', align: 'right', render: (r) => fmtKzt(r.returns || 0) },
        { title: 'Нетто', align: 'right', render: (r) => <strong>{fmtKzt(r.net || 0)}</strong> },
        { title: 'Вес', align: 'right', render: (r) => fmtKg(r.weight || 0) },
        { title: 'План', align: 'right', render: (r) => fmtKzt(r.planTotal || 0) },
        { title: 'Выполнение', width: '140px', render: (r) => <Progress value={r.exec} compact /> },
        { title: 'Клиентов', align: 'center', render: (r) => fmtNum(r.activeClients || 0, 0) },
        {
          title: 'Динамика',
          align: 'right',
          render: (r) => {
            if (r.growthPct === null || r.growthPct === undefined) return '—';
            return <span className={r.growthPct >= 0 ? 'text-good' : 'text-bad'}>{fmtPct(r.growthPct)}</span>;
          },
        },
      ];
      const agCols: Column<any>[] = [
        { title: 'Торговый представитель', render: (r) => <span className="cell-name">{r.agent}</span> },
        { title: 'Текущий месяц', align: 'right', render: (r) => fmtKzt(r.cur || 0) },
        { title: 'Предыдущий месяц', align: 'right', render: (r) => fmtKzt(r.prev || 0) },
        {
          title: 'Изменение',
          align: 'right',
          render: (r) => <span className={(r.delta || 0) >= 0 ? 'text-good' : 'text-bad'}>{r.delta > 0 ? '+' : ''}{fmtKzt(r.delta || 0)}</span>,
        },
        {
          title: 'Рост %',
          align: 'right',
          render: (r) => (r.growthPct === null || r.growthPct === undefined ? '—' : <span className={r.growthPct >= 0 ? 'text-good' : 'text-bad'}>{fmtPct(r.growthPct)}</span>),
        },
        { title: 'Вес тек. / пред.', align: 'right', render: (r) => `${fmtKg(r.curWeight || 0)} / ${fmtKg(r.prevWeight || 0)}` },
      ];
      return (
        <>
          <Panel title="Сравнение месяцев" subtitle="Нетто по месяцам, ₸">
            <BarSeries items={items} valueFormatter={(v) => fmtKzt(v)} />
          </Panel>
          <Panel title="Показатели по месяцам">
            <DataTable columns={cols} rows={rows} rowKey={(r) => r.period} empty="Нет данных по месяцам" />
          </Panel>
          <Panel title="Сравнение месяцев по торговым представителям" subtitle="Текущий месяц к предыдущему">
            <DataTable columns={agCols} rows={data.agents || []} rowKey={(r) => r.agent} empty="Нет данных по ТП" />
          </Panel>
        </>
      );
    }

    // 8. Потерянные клиенты
    if (tab === 'lost-clients') {
      const cols: Column<any>[] = [
        { title: 'Клиент', render: (r) => <span className="cell-name">{r.client}</span> },
        { title: 'ТП', render: (r) => <span className="cell-sub">{r.agent || r.agents}</span> },
        { title: 'Нетто пред. периода', align: 'right', render: (r) => fmtKzt(r.prevNet || 0) },
        { title: 'Вес пред. периода', align: 'right', render: (r) => fmtKg(r.prevWeight || 0) },
        { title: 'Товаров', align: 'center', render: (r) => fmtNum(r.prevProducts || 0, 0) },
        { title: 'Последняя покупка', align: 'center', render: (r) => fmtDate(r.lastDate) },
        { title: 'Дней без покупок', align: 'right', render: (r) => fmtNum(r.daysSinceLast || 0, 0) },
      ];
      return (
        <>
          <div className="grid grid-3">
            <StatCard label="Потерянных клиентов" value={fmtNum((data.rows || []).length, 0)} tone={(data.rows || []).length ? 'danger' : 'default'} />
            <StatCard label="Потерянный оборот, ₸" value={fmtKzt(data.totalLost || 0)} tone="navy" />
          </div>
          <Panel title="Потерянные клиенты" subtitle="Покупали в предыдущем периоде, но без продаж в текущем">
            <DataTable columns={cols} rows={data.rows || []} rowKey={(r) => r.client_key || r.client} empty="Потерянных клиентов нет" />
          </Panel>
        </>
      );
    }

    // 9. Снижение закупок
    if (tab === 'declining-clients') {
      const cols: Column<any>[] = [
        { title: 'Клиент', render: (r) => <span className="cell-name">{r.client}</span> },
        { title: 'ТП', render: (r) => <span className="cell-sub">{r.agent || r.agents}</span> },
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
          <div className="grid grid-3">
            <StatCard label="Клиентов со снижением" value={fmtNum((data.rows || []).length, 0)} tone={(data.rows || []).length ? 'danger' : 'default'} />
            <StatCard label="Потеря закупок, ₸" value={fmtKzt(data.totalLoss || 0)} tone="navy" />
          </div>
          <Panel title="Снижение закупок" subtitle="Клиенты, сократившие закупки к предыдущему периоду">
            <DataTable columns={cols} rows={data.rows || []} rowKey={(r) => r.client_key || r.client} empty="Снижения закупок нет" />
          </Panel>
        </>
      );
    }

    return null;
  };

  return (
    <>
      <PageHeader title="Отчёты" subtitle={subtitle} />
      <Tabs tabs={REPORTS} active={tab} onChange={setTab} />
      {error && <ErrorBox error={error} onRetry={reload} />}
      {render()}
    </>
  );
}
