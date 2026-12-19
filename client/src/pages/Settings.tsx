import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../store';
import { apiSend } from '../api';
import { useFetch, PageHeader, Panel, Badge, DataTable } from '../components';
import type { Column } from '../components';
import { DIRECTION_LABEL } from '../format';

type Group = { id: number; name: string; members: string[] };
type Rule = { id: number; direction: string; pattern: string; priority: number };

const DIR_OPTIONS = [
  { key: 'arai', label: 'Арай (кг)' },
  { key: 'cheese', label: 'Сыр (₸)' },
  { key: 'fish', label: 'Рыба (₸)' },
  { key: 'other', label: 'Прочее (₸)' },
];

export default function Settings() {
  const { state, refresh, dataVersion } = useApp();
  const raw = useFetch<any>(`/api/agents/raw?v=${dataVersion}`);

  const groups: Group[] = (state?.groups || []) as Group[];
  const rules: Rule[] = (state?.rules || []) as Rule[];

  const [notice, setNotice] = useState<{ tone: 'good' | 'bad' | 'warn' | 'info'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // --- объединение ТП
  const [gEditId, setGEditId] = useState<number | null>(null);
  const [gName, setGName] = useState('');
  const [members, setMembers] = useState<string[]>([]);

  // --- правила направлений
  const [rEditId, setREditId] = useState<number | null>(null);
  const [rDirection, setRDirection] = useState('cheese');
  const [rPattern, setRPattern] = useState('');
  const [rPriority, setRPriority] = useState('100');

  const rawAgents: string[] = useMemo(() => {
    const set = new Set<string>();
    for (const a of raw.data?.agents || []) set.add(String(a));
    for (const g of groups) for (const m of g.members || []) set.add(m);
    for (const m of members) set.add(m);
    return [...set].sort((a, b) => a.localeCompare(b, 'ru'));
  }, [raw.data, groups, members]);

  useEffect(() => {
    // если выбранные участники исчезли из списка — оставляем их в списке принудительно
  }, [rawAgents]);

  function resetGroup() {
    setGEditId(null);
    setGName('');
    setMembers([]);
  }

  function startEditGroup(g: Group) {
    setGEditId(g.id);
    setGName(g.name);
    setMembers([...(g.members || [])]);
    setNotice(null);
  }

  function toggleMember(name: string) {
    setMembers((prev) => (prev.includes(name) ? prev.filter((m) => m !== name) : [...prev, name]));
  }

  async function saveGroup() {
    setNotice(null);
    if (!gName.trim()) {
      setNotice({ tone: 'warn', text: 'Укажите название объединённого ТП' });
      return;
    }
    if (members.length < 2) {
      setNotice({ tone: 'warn', text: 'Для объединения выберите минимум двух ТП' });
      return;
    }
    setBusy(true);
    try {
      if (gEditId) await apiSend('PUT', `/api/groups/${gEditId}`, { name: gName.trim(), members });
      else await apiSend('POST', '/api/groups', { name: gName.trim(), members });
      setNotice({ tone: 'good', text: 'Объединение ТП сохранено. Продажи, планы, клиенты и дебиторка пересчитаны.' });
      resetGroup();
      await refresh();
    } catch (e: any) {
      setNotice({ tone: 'bad', text: e?.message || 'Не удалось сохранить объединение' });
    } finally {
      setBusy(false);
    }
  }

  async function removeGroup(g: Group) {
    setNotice(null);
    setBusy(true);
    try {
      await apiSend('DELETE', `/api/groups/${g.id}`);
      setNotice({ tone: 'good', text: `Объединение «${g.name}» удалено. ТП снова учитываются раздельно.` });
      if (gEditId === g.id) resetGroup();
      await refresh();
    } catch (e: any) {
      setNotice({ tone: 'bad', text: e?.message || 'Не удалось удалить объединение' });
    } finally {
      setBusy(false);
    }
  }

  function resetRule() {
    setREditId(null);
    setRDirection('cheese');
    setRPattern('');
    setRPriority('100');
  }

  function startEditRule(r: Rule) {
    setREditId(r.id);
    setRDirection(r.direction);
    setRPattern(r.pattern);
    setRPriority(String(r.priority ?? 100));
    setNotice(null);
  }

  async function saveRule() {
    setNotice(null);
    if (!rPattern.trim()) {
      setNotice({ tone: 'warn', text: 'Укажите шаблон названия товара' });
      return;
    }
    setBusy(true);
    try {
      const body = { direction: rDirection, pattern: rPattern.trim(), priority: Number(rPriority) || 100 };
      if (rEditId) await apiSend('PUT', `/api/rules/${rEditId}`, body);
      else await apiSend('POST', '/api/rules', body);
      setNotice({ tone: 'good', text: 'Правило направления сохранено, товары переклассифицированы.' });
      resetRule();
      await refresh();
    } catch (e: any) {
      setNotice({ tone: 'bad', text: e?.message || 'Не удалось сохранить правило' });
    } finally {
      setBusy(false);
    }
  }

  async function removeRule(r: Rule) {
    setNotice(null);
    setBusy(true);
    try {
      await apiSend('DELETE', `/api/rules/${r.id}`);
      setNotice({ tone: 'good', text: 'Правило удалено.' });
      if (rEditId === r.id) resetRule();
      await refresh();
    } catch (e: any) {
      setNotice({ tone: 'bad', text: e?.message || 'Не удалось удалить правило' });
    } finally {
      setBusy(false);
    }
  }

  async function recalc() {
    setNotice(null);
    setBusy(true);
    try {
      const res = await apiSend('POST', '/api/rules/recalc', {});
      setNotice({ tone: 'good', text: `Классификация направлений пересчитана. Изменено записей: ${res?.changed ?? 0}.` });
      await refresh();
    } catch (e: any) {
      setNotice({ tone: 'bad', text: e?.message || 'Не удалось пересчитать направления' });
    } finally {
      setBusy(false);
    }
  }

  const groupCols: Column<Group>[] = [
    { title: 'Объединённый ТП', render: (r) => <span className="cell-name">{r.name}</span> },
    {
      title: 'Исходные ТП из 1С',
      render: (r) => (
        <>
          {(r.members || []).map((m) => (
            <Badge key={m} tone="info">
              {m}
            </Badge>
          ))}
        </>
      ),
    },
    {
      title: '',
      align: 'right',
      render: (r) => (
        <>
          <button type="button" className="btn btn-sm btn-light" onClick={() => startEditGroup(r)}>
            Изменить
          </button>{' '}
          <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={() => removeGroup(r)}>
            Удалить
          </button>
        </>
      ),
    },
  ];

  const ruleCols: Column<Rule>[] = [
    { title: 'Направление', align: 'center', render: (r) => <Badge tone={r.direction === 'other' ? 'neutral' : 'navy'}>{DIRECTION_LABEL[r.direction] || r.direction}</Badge> },
    { title: 'Шаблон названия товара', render: (r) => <span className="cell-name">{r.pattern}</span> },
    { title: 'Приоритет', align: 'center', render: (r) => r.priority },
    {
      title: '',
      align: 'right',
      render: (r) => (
        <>
          <button type="button" className="btn btn-sm btn-light" onClick={() => startEditRule(r)}>
            Изменить
          </button>{' '}
          <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={() => removeRule(r)}>
            Удалить
          </button>
        </>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Настройки"
        subtitle="Объединение ТП, правила направлений (Арай, Сыр, Рыба, Прочее) и переход к настройке планов"
      />

      {notice && <div className={`notice notice-${notice.tone}`}>{notice.text}</div>}

      <Panel
        title="Объединение ТП"
        subtitle="Объединённые торговые представители суммируются в продажах, планах, клиентах и дебиторке; исходные ФИО сохраняются в истории"
      >
        <div className="form-row">
          <div className="field" style={{ maxWidth: 420 }}>
            <label className="field-label" htmlFor="group-name">
              Название объединённого ТП
            </label>
            <input
              id="group-name"
              className="input"
              type="text"
              placeholder="Например: Изюмская Юлия + Лесечко Оксана"
              value={gName}
              onChange={(e) => setGName(e.target.value)}
            />
          </div>
        </div>

        <div className="field">
          <div className="field-label">Участники (отметьте ТП из 1С — минимум два)</div>
          {raw.loading && !raw.data ? (
            <div className="muted small">Загрузка списка ТП…</div>
          ) : rawAgents.length === 0 ? (
            <div className="muted small">Список ФИО появится после загрузки отчётов из 1С.</div>
          ) : (
            <div className="chips">
              {rawAgents.map((a) => (
                <label key={a} className={`chip ${members.includes(a) ? 'chip-active' : ''}`}>
                  <input type="checkbox" checked={members.includes(a)} onChange={() => toggleMember(a)} /> {a}
                </label>
              ))}
            </div>
          )}
        </div>

        <div style={{ marginTop: 12 }}>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={saveGroup}>
            {gEditId ? 'Сохранить изменения' : 'Создать объединение'}
          </button>{' '}
          {gEditId && (
            <button type="button" className="btn btn-light" onClick={resetGroup}>
              Отмена
            </button>
          )}
        </div>

        <div style={{ marginTop: 16 }}>
          <DataTable columns={groupCols} rows={groups} rowKey={(r) => r.id} empty="Объединений пока нет" />
          <div className="table-note">
            После создания объединения обновите периоды на <Link to="/">главном экране</Link> — все показатели уже пересчитаны.
          </div>
        </div>
      </Panel>

      <Panel
        title="Правила направлений"
        subtitle="Автоклассификация товаров: название номенклатуры содержит шаблон → направление (Арай, Сыр, Рыба, Прочее)"
      >
        <div className="form-row">
          <div className="field" style={{ maxWidth: 220 }}>
            <label className="field-label" htmlFor="rule-direction">
              Направление
            </label>
            <select id="rule-direction" className="select" value={rDirection} onChange={(e) => setRDirection(e.target.value)}>
              {DIR_OPTIONS.map((d) => (
                <option key={d.key} value={d.key}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field" style={{ maxWidth: 360 }}>
            <label className="field-label" htmlFor="rule-pattern">
              Шаблон названия товара
            </label>
            <input
              id="rule-pattern"
              className="input"
              type="text"
              placeholder="Например: сыр"
              value={rPattern}
              onChange={(e) => setRPattern(e.target.value)}
            />
          </div>
          <div className="field" style={{ maxWidth: 140 }}>
            <label className="field-label" htmlFor="rule-priority">
              Приоритет
            </label>
            <input
              id="rule-priority"
              className="input"
              type="number"
              min={1}
              value={rPriority}
              onChange={(e) => setRPriority(e.target.value)}
            />
          </div>
        </div>

        <div style={{ marginTop: 4 }}>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={saveRule}>
            {rEditId ? 'Сохранить правило' : 'Добавить правило'}
          </button>{' '}
          {rEditId && (
            <button type="button" className="btn btn-light" onClick={resetRule}>
              Отмена
            </button>
          )}{' '}
          <button type="button" className="btn btn-light" disabled={busy} onClick={recalc}>
            Пересчитать направления
          </button>
        </div>

        <div style={{ marginTop: 16 }}>
          <DataTable columns={ruleCols} rows={rules} rowKey={(r) => r.id} empty="Правил пока нет — действуют встроенные правила классификации" />
          <div className="table-note">
            Правило с наименьшим числом приоритета проверяется раньше. Изменения применяются ко всем загруженным периодам.
          </div>
        </div>
      </Panel>

      <Panel title="Планы ТП" subtitle="Ручное изменение планов и периода плана выполняется в разделе «Настройка планов»">
        <Link to="/plans" className="btn btn-primary">
          Открыть настройку планов
        </Link>
      </Panel>
    </>
  );
}
