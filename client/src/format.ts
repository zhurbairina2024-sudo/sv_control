// Форматирование чисел, дат и периодов для интерфейса SV Control.

const MONTHS_NOM = [
  'январь', 'февраль', 'март', 'апрель', 'май', 'июнь',
  'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь',
];

export function fmtNum(v: any, digits = 2): string {
  if (v === null || v === undefined || v === '' || Number.isNaN(Number(v))) return '—';
  return new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 0, maximumFractionDigits: digits }).format(Number(v));
}

export function fmtKzt(v: any, digits = 0): string {
  if (v === null || v === undefined || v === '' || Number.isNaN(Number(v))) return '—';
  return `${fmtNum(v, digits)} ₸`;
}

export function fmtKg(v: any, digits = 1): string {
  if (v === null || v === undefined || v === '' || Number.isNaN(Number(v))) return '—';
  return `${fmtNum(v, digits)} кг`;
}

export function fmtPct(v: any, digits = 1): string {
  if (v === null || v === undefined || v === '' || Number.isNaN(Number(v))) return '—';
  return `${fmtNum(v, digits)}%`;
}

export function fmtDate(s?: string | null): string {
  if (!s) return '—';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}.${mm}.${d.getFullYear()}`;
}

export function fmtDateTime(s?: string | null): string {
  if (!s) return '—';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${fmtDate(s)} ${hh}:${mi}`;
}

export function periodLabel(p?: string | null): string {
  if (!p) return '—';
  const m = /^(\d{4})-(\d{2})$/.exec(p);
  if (!m) return p;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const name = MONTHS_NOM[month - 1] || p;
  return `${name} ${year}`;
}

export function shortMonthLabel(p?: string | null): string {
  if (!p) return '—';
  const m = /^(\d{4})-(\d{2})$/.exec(p);
  if (!m) return p;
  return `${MONTHS_NOM[Number(m[2]) - 1].slice(0, 3)} ${String(m[1]).slice(2)}`;
}

export const DIRECTION_LABEL: Record<string, string> = {
  arai: 'Арай',
  cheese: 'Сыр',
  fish: 'Рыба',
  other: 'Прочее',
};

export const CLIENT_STATUS_LABEL: Record<string, string> = {
  active: 'Активный',
  new: 'Новый',
  declining: 'Снижение закупок',
  lost: 'Потерянный',
};
