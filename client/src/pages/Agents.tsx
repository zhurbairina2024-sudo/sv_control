import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../store';
import { useFetch, Loading, ErrorBox, PageHeader, Panel, DataTable, Progress, Badge } from '../components';
import type { Column } from '../components';
import { fmtKg, fmtKzt, fmtNum, fmtPct } from '../format';

export default function Agents() {
  const { period, dataVersion } = useApp();
  const { data, loading, error, reload } = useFetch<any>(
    period ? `/api/dashboard?period=${encodeURIComponent(period)}&v=${dataVersion}` : null,
  );
  const [q, setQ] = useState('');

  const rows = useMemo(() => {
    const cards: any[] = data?.cards || [];
    const needle = q.trim().toLowerCase();
    return needle ? cards.filter((c) => String(c.agent || '').toLowerCase().includes(needle)) : cards;
  }, [data, q]);

  if (loading && !data) {
    return (
      <>
        <PageHeader title="Торговые представители" />
        <Loading />
      </>
    );
  }
  if (error) {
    return (
      <>
        <PageHeader title="Торговые представители" />
        <ErrorBox error={error} onRetry={reload} />
      </>
    );
  }

  const columns: Column<any>[] = [
    {
      title: 'Торговый представитель',
      render: (r) => (
        <Link className="cell-name" to={`/agents/${encodeURIComponent(r.agent)}`}>
          {r.agent}
        </Link>
      ),
    },
    { title: 'План', align: 'right', render: (r) => fmtKzt(r.plan?.total || 0) },
    { title: 'Факт', align: 'right', render: (r) => fmtKzt(r.fact?.total || 0) },
    { title: 'Выполнение', width: '150px', render: (r) => <Progress value={r.exec?.total} compact /> },
    { title: 'Арай', align: 'right', render: (r) => fmtKg(r.fact?.arai || 0) },
    { title: 'Сыр', align: 'right', render: (r) => fmtKzt(r.fact?.cheese || 0) },
    { title: 'Рыба', align: 'right', render: (r) => fmtKzt(r.fact?.fish || 0) },
    { title: 'Прочее', align: 'right', render: (r) => fmtKzt(r.fact?.other || 0) },
    { title: 'Возвраты', align: 'right', render: (r) => fmtKzt(r.fact?.returns || 0) },
    { title: 'Вес', align: 'right', render: (r) => fmtKg(r.fact?.weight || 0) },
    { title: 'Дебиторка', align: 'right', render: (r) => fmtKzt(r.debt?.total || 0) },
    {
      title: 'Клиенты',
      align: 'center',
      render: (r) => `${fmtNum(r.clients?.active || 0, 0)} / ${fmtNum(r.clients?.total || 0, 0)}`,
    },
    {
      title: 'Динамика',
      align: 'right',
      render: (r) => {
        const pv = r.prevFact?.total || 0;
        const cur = r.fact?.total || 0;
        if (pv <= 0) return '—';
        const g = ((cur - pv) / pv) * 100;
        return <span className={g >= 0 ? 'text-good' : 'text-bad'}>{fmtPct(g)}</span>;
      },
    },
  ];

  const totalPlan = rows.reduce((s, r) => s + (r.plan?.total || 0), 0);
  const totalFact = rows.reduce((s, r) => s + (r.fact?.total || 0), 0);
  const totalDebt = rows.reduce((s, r) => s + (r.debt?.total || 0), 0);

  return (
    <>
      <PageHeader
        title="Торговые представители"
        subtitle="Объединённые ТП показываются одной строкой: продажи, планы, клиенты и дебиторка суммируются"
      />

      <div className="filters">
        <div className="field" style={{ maxWidth: 340 }}>
          <label className="field-label" htmlFor="agents-q">
            Поиск по ФИО
          </label>
          <input
            id="agents-q"
            className="input"
            type="search"
            placeholder="Например, Гридунова"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
      </div>

      <Panel
        title="Показатели за период"
        subtitle={`План: ${fmtKzt(totalPlan)} · Факт: ${fmtKzt(totalFact)} · Дебиторка: ${fmtKzt(totalDebt)}`}
      >
        <DataTable columns={columns} rows={rows} rowKey={(r) => r.agent} empty="Торговые представители не найдены" />
        <div className="table-note">
          Значения «Клиенты» — активные / всего клиентов с продажами в периоде. <Badge tone="info">Клик по ФИО</Badge> открывает
          карточку ТП.
        </div>
      </Panel>
    </>
  );
}
