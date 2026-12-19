import { useMemo, useState } from 'react';
import { useApp } from '../store';
import { useFetch, Loading, ErrorBox, PageHeader, Panel, StatCard, Badge, DataTable } from '../components';
import type { Column } from '../components';
import { fmtKg, fmtKzt, fmtNum, fmtPct, periodLabel, DIRECTION_LABEL } from '../format';

export default function Products() {
  const { period, dataVersion } = useApp();
  const [q, setQ] = useState('');
  const [dir, setDir] = useState<string>('');
  const { data, loading, error, reload } = useFetch<any>(
    period ? `/api/reports/sales-product?period=${encodeURIComponent(period)}&v=${dataVersion}` : null,
  );

  const rows = useMemo(() => {
    const all: any[] = data?.rows || [];
    const needle = q.trim().toLowerCase();
    return all.filter((r) => {
      if (dir && r.direction !== dir) return false;
      if (needle && !String(r.product || '').toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [data, q, dir]);

  if (loading && !data) {
    return (
      <>
        <PageHeader title="Товары" />
        <Loading />
      </>
    );
  }
  if (error) {
    return (
      <>
        <PageHeader title="Товары" />
        <ErrorBox error={error} onRetry={reload} />
      </>
    );
  }

  const columns: Column<any>[] = [
    { title: 'Номенклатура', render: (r) => <span className="cell-name">{r.product}</span> },
    {
      title: 'Направление',
      align: 'center',
      render: (r) => <Badge tone={r.direction === 'other' ? 'neutral' : 'navy'}>{r.directionLabel || DIRECTION_LABEL[r.direction] || r.direction}</Badge>,
    },
    { title: 'Продажи', align: 'right', render: (r) => fmtKzt(r.sales || 0) },
    { title: 'Возвраты', align: 'right', render: (r) => fmtKzt(r.returns || 0) },
    { title: 'Нетто', align: 'right', render: (r) => <strong>{fmtKzt(r.net || 0)}</strong> },
    { title: 'Доля', align: 'right', render: (r) => fmtPct(r.share) },
    { title: 'Вес', align: 'right', render: (r) => fmtKg(r.weight || 0) },
    { title: 'Клиентов', align: 'center', render: (r) => fmtNum(r.clients || 0, 0) },
    { title: 'ТП продавали', align: 'center', render: (r) => fmtNum(r.agents || 0, 0) },
  ];

  const totalSales = rows.reduce((s, r) => s + (r.sales || 0), 0);
  const totalNet = rows.reduce((s, r) => s + (r.net || 0), 0);
  const totalWeight = rows.reduce((s, r) => s + (r.weight || 0), 0);

  return (
    <>
      <PageHeader title="Товары" subtitle={`${periodLabel(period)} · продажи по номенклатуре и направлениям`} />

      <div className="grid grid-4">
        <StatCard label="Номенклатурных позиций" value={fmtNum(rows.length, 0)} />
        <StatCard label="Продажи, ₸" value={fmtKzt(totalSales)} />
        <StatCard label="Нетто, ₸" value={fmtKzt(totalNet)} tone="navy" />
        <StatCard label="Вес" value={fmtKg(totalWeight)} />
      </div>

      <div className="filters">
        <div className="field" style={{ maxWidth: 340 }}>
          <label className="field-label" htmlFor="products-q">
            Поиск по номенклатуре
          </label>
          <input
            id="products-q"
            className="input"
            type="search"
            placeholder="Например, сыр"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <div className="field" style={{ maxWidth: 220 }}>
          <label className="field-label" htmlFor="products-dir">
            Направление
          </label>
          <select id="products-dir" className="select" value={dir} onChange={(e) => setDir(e.target.value)}>
            <option value="">Все направления</option>
            <option value="arai">Арай</option>
            <option value="cheese">Сыр</option>
            <option value="fish">Рыба</option>
            <option value="other">Прочее</option>
          </select>
        </div>
      </div>

      <Panel title="Продажи по товарам" subtitle={`Позиций показано: ${fmtNum(rows.length, 0)}`}>
        <DataTable columns={columns} rows={rows} rowKey={(r) => r.product_key} empty="Продажи товаров за период не найдены" />
      </Panel>
    </>
  );
}
