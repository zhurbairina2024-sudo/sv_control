import { useRef, useState } from 'react';
import { useApp } from '../store';
import { apiSend, apiUpload } from '../api';
import { PageHeader, Panel, Badge, DataTable } from '../components';
import type { Column } from '../components';
import { fmtDateTime, fmtNum, periodLabel } from '../format';

type Kind = 'sales' | 'debt' | 'plans';

const KINDS: { kind: Kind; title: string; accept: string; note: string[] }[] = [
  {
    kind: 'sales',
    title: 'Продажи (1С)',
    accept: '.xlsx,.xlsm,.xls',
    note: [
      'Отчёт «Продажи» из 1С: сверху служебные строки и объединённые ячейки — они игнорируются автоматически.',
      'Колонки: Агент (ТП), Контрагент (торговая точка), Номенклатура (товар), даты, сумма продажи, возвраты, вес.',
    ],
  },
  {
    kind: 'debt',
    title: 'Дебиторка',
    accept: '.xlsx,.xlsm,.xls',
    note: [
      'Поля: Ответственный ТП, Клиент, Дата отгрузки, Накладная, Сумма, Оплачено, Долг, Количество дней.',
      'Суммы объединённых ТП автоматически складываются в одной карточке.',
    ],
  },
  {
    kind: 'plans',
    title: 'Планы',
    accept: '.xlsx,.xlsm,.xls',
    note: [
      'Файл «Продажи Декабрь» с планами: Арай (кг), Сыр (₸), Рыба (₸), Прочие продажи (₸).',
      'Месяц плана можно указать вручную или взять из периода файла.',
    ],
  },
];

const KEY_LABELS: Record<string, string> = {
  rows: 'Строк',
  inserted: 'Загружено',
  added: 'Добавлено',
  updated: 'Обновлено',
  skipped: 'Пропущено',
  parsed: 'Распознано',
  replaced: 'Заменено',
  deleted: 'Удалено',
  period: 'Период',
  agents: 'ТП',
  clients: 'Клиентов',
  products: 'Товаров',
  warnings: 'Предупреждения',
  errors: 'Ошибки',
  note: 'Примечание',
  message: 'Сообщение',
  total: 'Всего',
  planRows: 'Строк плана',
  debtRows: 'Строк дебиторки',
};

function summarize(obj: any, depth = 0): [string, string][] {
  const out: [string, string][] = [];
  if (!obj || typeof obj !== 'object' || depth > 2) return out;
  for (const [k, v] of Object.entries(obj)) {
    if (v === null || v === undefined || v === '' || typeof v === 'boolean') continue;
    const label = KEY_LABELS[k] || k;
    if (Array.isArray(v)) {
      if (v.length) out.push([label, v.slice(0, 4).map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join('; ') + (v.length > 4 ? ` … (${v.length})` : '')]);
      continue;
    }
    if (typeof v === 'object') {
      if (k === 'period' && (v as any).period) {
        out.push([label, periodLabel((v as any).period)]);
        continue;
      }
      out.push(...summarize(v, depth + 1));
      continue;
    }
    out.push([label, typeof v === 'number' ? fmtNum(v, 2) : String(v)]);
  }
  return out;
}

function ResultView({ result }: { result: any }) {
  if (!result) return null;
  if (result.error) return <div className="notice notice-bad">{result.error}</div>;
  const rows = summarize(result);
  return (
    <div className="notice notice-good">
      <div>
        <Badge tone="good">Импорт выполнен</Badge>
      </div>
      <div className="kv">
        {rows.map(([k, v]) => (
          <div key={k} className="kv-row">
            <span className="kv-key">{k}</span>
            <span className="kv-val">{v}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function ImportPage() {
  const { state, refresh } = useApp();
  const inputs = useRef<Record<string, HTMLInputElement | null>>({});
  const [busy, setBusy] = useState<Kind | null>(null);
  const [results, setResults] = useState<Record<string, any>>({});
  const [planPeriod, setPlanPeriod] = useState<string>(state?.defaultPeriod || '');
  const [notice, setNotice] = useState<{ tone: 'good' | 'bad' | 'warn'; text: string } | null>(null);

  async function upload(kind: Kind) {
    const input = inputs.current[kind];
    const file = input?.files?.[0];
    if (!file) {
      setNotice({ tone: 'warn', text: 'Выберите файл Excel перед загрузкой' });
      return;
    }
    setBusy(kind);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      if (kind === 'plans' && planPeriod) fd.append('period', planPeriod);
      const res = await apiUpload(`/api/import/${kind}`, fd);
      const payload = res && res.result ? { ...res.result, ...(res.result.result || {}) } : res;
      setResults((prev) => ({ ...prev, [kind]: payload }));
      if (input) input.value = '';
      await refresh();
    } catch (e: any) {
      setResults((prev) => ({ ...prev, [kind]: { error: e?.message || 'Ошибка загрузки файла' } }));
    } finally {
      setBusy(null);
    }
  }

  async function removeImport(id: number) {
    setNotice(null);
    try {
      await apiSend('DELETE', `/api/imports/${id}`);
      await refresh();
    } catch (e: any) {
      setNotice({ tone: 'bad', text: e?.message || 'Не удалось удалить импорт' });
    }
  }

  const kindLabel: Record<string, string> = { sales: 'Продажи', debt: 'Дебиторка', plans: 'Планы' };
  type Imp = { id: number; kind: string; filename: string; rows: number; skipped: number; period: string | null; created_at: string };
  const imports: Imp[] = (state?.imports || []) as Imp[];

  const historyCols: Column<Imp>[] = [
    { title: 'Дата и время', align: 'center', render: (r) => fmtDateTime(r.created_at) },
    { title: 'Тип', align: 'center', render: (r) => <Badge tone="navy">{kindLabel[r.kind] || r.kind}</Badge> },
    { title: 'Файл', render: (r) => <span className="cell-name">{r.filename}</span> },
    { title: 'Строк данных', align: 'right', render: (r) => fmtNum(r.rows || 0, 0) },
    { title: 'Пропущено', align: 'right', render: (r) => fmtNum(r.skipped || 0, 0) },
    {
      title: 'Период плана',
      align: 'center',
      render: (r) => (r.kind === 'plans' && r.period && /^\d{4}-\d{2}$/.test(r.period) ? periodLabel(r.period) : '—'),
    },
    {
      title: '',
      align: 'right',
      render: (r) => (
        <button type="button" className="btn btn-sm btn-light" onClick={() => removeImport(r.id)}>
          Удалить
        </button>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Импорт Excel из 1С"
        subtitle="Загружайте реальные отчёты 1С: служебные строки и объединённые ячейки обрабатываются автоматически"
      />

      {notice && <div className={`notice notice-${notice.tone}`}>{notice.text}</div>}

      <div className="grid grid-3">
        {KINDS.map((k) => (
          <div className="import-card" key={k.kind}>
            <h3>{k.title}</h3>
            <ul className="small muted" style={{ paddingLeft: 18, margin: '0 0 12px' }}>
              {k.note.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
            {k.kind === 'plans' && (
              <div className="field" style={{ marginBottom: 10 }}>
                <label className="field-label" htmlFor="plan-period">
                  Период плана (ГГГГ-ММ)
                </label>
                <input
                  id="plan-period"
                  className="input"
                  type="month"
                  value={planPeriod}
                  onChange={(e) => setPlanPeriod(e.target.value)}
                />
              </div>
            )}
            <div className="dropzone">
              <input
                ref={(el) => {
                  inputs.current[k.kind] = el;
                }}
                type="file"
                accept={k.accept}
                aria-label={`Файл: ${k.title}`}
              />
              <div style={{ marginTop: 10 }}>
                <button type="button" className="btn btn-primary" disabled={busy !== null} onClick={() => upload(k.kind)}>
                  {busy === k.kind ? 'Загрузка…' : `Загрузить «${k.title}»`}
                </button>
              </div>
            </div>
            <ResultView result={results[k.kind]} />
          </div>
        ))}
      </div>

      <Panel title="История импортов" subtitle="Последние загруженные файлы; удаление импорта пересчитывает аналитику">
        <DataTable columns={historyCols} rows={imports} rowKey={(r) => r.id} empty="Импортов ещё не было" />
      </Panel>
    </>
  );
}
