import { useEffect, useState } from 'react';
import { useApp } from '../store';
import { apiSend } from '../api';
import { useFetch, ErrorBox, Loading, PageHeader, Panel, Badge } from '../components';
import { fmtKzt, fmtKg, fmtNum, periodLabel } from '../format';

const DIRS: { key: string; label: string; unit: string }[] = [
  { key: 'arai', label: 'Арай', unit: 'кг' },
  { key: 'cheese', label: 'Сыр', unit: '₸' },
  { key: 'fish', label: 'Рыба', unit: '₸' },
  { key: 'other', label: 'Прочее', unit: '₸' },
];

type Row = { agent: string; items: Record<string, number>; hasManual?: boolean; hasImport?: boolean };

export default function Plans() {
  const { state, refresh, dataVersion } = useApp();
  const [planPeriod, setPlanPeriod] = useState<string>(state?.defaultPeriod || '');
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'good' | 'bad' | 'warn'; text: string } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    if (state?.defaultPeriod && !planPeriod) setPlanPeriod(state.defaultPeriod);
  }, [state?.defaultPeriod, planPeriod]);

  const { data, loading, error, reload } = useFetch<any>(
    planPeriod ? `/api/plans?period=${encodeURIComponent(planPeriod)}&v=${dataVersion}` : null,
  );

  useEffect(() => {
    setEdits({});
    setConfirmClear(false);
  }, [planPeriod]);

  const rows: Row[] = data?.rows || [];

  function valueOf(r: Row, dir: string): string {
    const k = `${r.agent}||${dir}`;
    if (k in edits) return edits[k];
    const v = r.items?.[dir] ?? 0;
    return v ? String(v) : '';
  }

  function setValue(r: Row, dir: string, v: string) {
    setEdits((prev) => ({ ...prev, [`${r.agent}||${dir}`]: v }));
  }

  function numOf(r: Row, dir: string): number {
    const raw = valueOf(r, dir).trim().replace(',', '.').replace(/\s/g, '');
    const n = Number(raw);
    return raw === '' || !Number.isFinite(n) ? 0 : n;
  }

  function totalOf(r: Row): number {
    return numOf(r, 'cheese') + numOf(r, 'fish') + numOf(r, 'other');
  }

  const hasEdits = Object.keys(edits).length > 0;

  async function save() {
    setNotice(null);
    const items = Object.entries(edits)
      .map(([key, raw]) => {
        const idx = key.indexOf('||');
        const agent = key.slice(0, idx);
        const direction = key.slice(idx + 2);
        const txt = raw.trim().replace(',', '.').replace(/\s/g, '');
        const amount = txt === '' ? null : Number(txt);
        return { agent, direction, amount };
      })
      .filter((it) => it.amount === null || Number.isFinite(it.amount));
    if (!items.length) {
      setNotice({ tone: 'warn', text: 'Изменений для сохранения нет' });
      return;
    }
    setSaving(true);
    try {
      await apiSend('PUT', `/api/plans/${encodeURIComponent(planPeriod)}`, { items });
      setEdits({});
      setNotice({ tone: 'good', text: `Планы за ${periodLabel(planPeriod)} сохранены, выполнение % пересчитано.` });
      await refresh();
      reload();
    } catch (e: any) {
      setNotice({ tone: 'bad', text: e?.message || 'Не удалось сохранить планы' });
    } finally {
      setSaving(false);
    }
  }

  async function clearPeriod() {
    setSaving(true);
    setNotice(null);
    try {
      await apiSend('POST', `/api/plans/${encodeURIComponent(planPeriod)}/clear`, {});
      setEdits({});
      setConfirmClear(false);
      setNotice({ tone: 'good', text: `Все планы за ${periodLabel(planPeriod)} очищены. Можно загрузить новые из Excel или ввести вручную.` });
      await refresh();
      reload();
    } catch (e: any) {
      setNotice({ tone: 'bad', text: e?.message || 'Не удалось очистить планы' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Настройка планов"
        subtitle="Ручное изменение плана ТП по направлениям и периоду. После сохранения выполнение % пересчитывается автоматически."
      />

      {notice && <div className={`notice notice-${notice.tone}`}>{notice.text}</div>}

      <Panel
        title="Период плана"
        subtitle="Планы привязаны к месяцу (ГГГГ-ММ). Их можно загрузить из Excel «Продажи Декабрь» на странице импорта или изменить вручную."
      >
        <div className="form-row">
          <div className="field" style={{ maxWidth: 220 }}>
            <label className="field-label" htmlFor="plans-period">
              Период
            </label>
            <input
              id="plans-period"
              className="input"
              type="month"
              value={planPeriod}
              onChange={(e) => setPlanPeriod(e.target.value)}
            />
          </div>
          <div style={{ paddingBottom: 8 }}>
            {planPeriod && data?.period?.isPartial && <Badge tone="warn">Данные не за весь период</Badge>}{' '}
            {planPeriod && !data?.period?.isPartial && data && <Badge tone="good">Полный период</Badge>}
          </div>
        </div>
      </Panel>

      {error && <ErrorBox error={error} onRetry={reload} />}
      {loading && !data && <Loading />}

      {data && (
        <div className="card">
          <div className="table-toolbar">
            <div>
              <div className="panel-title">Планы ТП за {periodLabel(data.period?.period || planPeriod)}</div>
              <div className="panel-subtitle">
                Введите значение в ячейку и нажмите «Сохранить». Пустая ячейка — плана по направлению нет.
              </div>
            </div>
            <div className="table-actions">
              <button type="button" className="btn btn-primary" disabled={saving || !hasEdits} onClick={save}>
                {saving ? 'Сохранение…' : 'Сохранить планы'}
              </button>{' '}
              <button type="button" className="btn btn-light" disabled={saving || !hasEdits} onClick={() => setEdits({})}>
                Отменить изменения
              </button>{' '}
              {!confirmClear ? (
                <button type="button" className="btn btn-light" disabled={saving} onClick={() => setConfirmClear(true)}>
                  Очистить период
                </button>
              ) : (
                <button type="button" className="btn btn-danger" disabled={saving} onClick={clearPeriod}>
                  Подтвердить очистку
                </button>
              )}
            </div>
          </div>

          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Торговый представитель</th>
                  {DIRS.map((d) => (
                    <th key={d.key} className="num">
                      {d.label}, {d.unit}
                    </th>
                  ))}
                  <th className="num">План ₸, всего</th>
                  <th>Источник</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.agent}>
                    <td>
                      <span className="cell-name">{r.agent}</span>
                    </td>
                    {DIRS.map((d) => (
                      <td key={d.key} className="num">
                        <input
                          className="input input-sm num-input"
                          type="text"
                          inputMode="decimal"
                          aria-label={`${r.agent}: план ${d.label}`}
                          value={valueOf(r, d.key)}
                          onChange={(e) => setValue(r, d.key, e.target.value)}
                          placeholder="0"
                        />
                      </td>
                    ))}
                    <td className="num">
                      <strong>{fmtKzt(totalOf(r))}</strong>
                      <div className="cell-sub">Арай: {fmtKg(numOf(r, 'arai'))}</div>
                    </td>
                    <td>
                      {r.hasManual && <Badge tone="info">вручную</Badge>}{' '}
                      {r.hasImport && <Badge tone="navy">импорт</Badge>}{' '}
                      {!r.hasManual && !r.hasImport && <span className="muted">—</span>}
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={7} className="empty">
                      ТП ещё не появились. Загрузите отчёт «Продажи» из 1С — список ТП сформируется автоматически.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="table-note">
            {hasEdits ? (
              <strong>Есть несохранённые изменения: {fmtNum(Object.keys(edits).length, 0)}.</strong>
            ) : (
              'Все изменения сохранены.'
            )}{' '}
            Планы суммируются с учётом объединения ТП из раздела «Настройки».
          </div>
        </div>
      )}
    </>
  );
}
