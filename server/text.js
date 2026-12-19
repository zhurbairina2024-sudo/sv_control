// Разбор текстовых и числовых значений ячеек Excel (формат 1С: пробелы-разделители, запятая как десятичный разделитель, даты дд.мм.гггг).

export function cleanText(v) {
  if (v == null) return '';
  return String(v)
    .replace(/\u00a0/g, ' ')
    .replace(/[\u200b\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Ключ для сравнения людей/клиентов/товаров: нижний регистр, ё→е, только буквы и цифры.
export function normKey(v) {
  return cleanText(v)
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

const pad2 = (n) => String(n).padStart(2, '0');

export function isoDate(y, m, d) {
  const yy = Number(y);
  const mm = Number(m);
  const dd = Number(d);
  if (!Number.isInteger(yy) || yy < 1990 || yy > 2100) return null;
  if (!Number.isInteger(mm) || mm < 1 || mm > 12) return null;
  if (!Number.isInteger(dd) || dd < 1 || dd > 31) return null;
  const check = new Date(Date.UTC(yy, mm - 1, dd));
  if (check.getUTCMonth() !== mm - 1) return null;
  return `${yy}-${pad2(mm)}-${pad2(dd)}`;
}

// Excel serial (1900 date system) → ISO дата.
export function excelSerialToISO(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  const whole = Math.floor(n);
  if (whole < 1 || whole > 80000) return null;
  const ms = Math.round((whole - 25569) * 86400 * 1000);
  const d = new Date(ms);
  return isoDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export function dateObjToISO(d) {
  // ExcelJS отдаёт даты в UTC-полуночи
  return isoDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export function dateToRu(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

// Разбор значения ячейки как даты. opts.year — год для дат без года (из имени файла/служебных строк).
export function parseDateValue(v, opts = {}) {
  if (v == null) return null;
  if (v instanceof Date) return dateObjToISO(v);
  if (typeof v === 'number') {
    if (v >= 20000 && v <= 80000) return excelSerialToISO(v);
    return null;
  }
  const s = cleanText(v);
  if (!s) return null;
  let m = /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return isoDate(+m[1], +m[2], +m[3]);
  m = /(\d{1,2})[./](\d{1,2})[./](\d{2,4})/.exec(s);
  if (m) {
    let y = +m[3];
    if (m[3].length === 2) y = y < 70 ? 2000 + y : 1900 + y;
    return isoDate(y, +m[2], +m[1]);
  }
  m = /(?:^|[^\d])(\d{1,2})[./](\d{1,2})(?![\d./])/.exec(s);
  if (m) {
    const y = opts.year || new Date().getUTCFullYear();
    return isoDate(y, +m[2], +m[1]);
  }
  return null;
}

export function parseNumber(v) {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'boolean') return null;
  let s = cleanText(v);
  if (!s) return null;
  s = s.replace(/[₸$€£]/g, '').replace(/тг\.?|тенге|руб\.?|kzt|rub/gi, '').trim();
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) {
    neg = true;
    s = s.slice(1, -1);
  }
  if (s.startsWith('-')) {
    neg = true;
    s = s.slice(1);
  }
  if (s.startsWith('+')) s = s.slice(1);
  s = s.replace(/[\s\u00a0\u202f'’]/g, '');
  const hasComma = s.includes(',');
  const hasDot = s.includes('.');
  if (hasComma && hasDot) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
  } else if (hasComma) {
    const parts = s.split(',');
    s = parts.length > 2 ? parts.join('') : s.replace(',', '.');
  } else if (hasDot) {
    const parts = s.split('.');
    if (parts.length > 2) s = parts.join('');
  }
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return neg ? -n : n;
}

const MONTH_RU = {
  январ: 1, феврал: 2, март: 3, апрел: 4, ма: 5, июнь: 6, июл: 7, август: 8, сентябр: 9, октябр: 10, ноябр: 11, декабр: 12,
};

export function monthFromText(text) {
  const s = cleanText(text).toLowerCase();
  if (!s) return null;
  for (const [stem, num] of Object.entries(MONTH_RU)) {
    if (stem === 'ма') {
      if (/(^|[^а-я])ма[йяе]([^а-я]|$)/.test(s)) return num;
    } else if (s.includes(stem)) {
      return num;
    }
  }
  return null;
}

// Период (YYYY-MM) из имени файла или служебных строк: «Продажи Декабрь 2025» → 2025-12.
export function detectPeriod(text, fallbackYear) {
  const month = monthFromText(text);
  if (!month) return null;
  const ym = /(20\d{2})/.exec(cleanText(text));
  const year = ym ? Number(ym[1]) : fallbackYear || new Date().getFullYear();
  return `${year}-${pad2(month)}`;
}

export function currentPeriod() {
  const d = new Date();
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}`;
}

export function shiftMonth(period, delta) {
  const [y, m] = period.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}`;
}

export function monthRange(period) {
  const [y, m] = period.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: `${period}-01`, end: `${shiftMonth(period, 0)}-${String(lastDay).padStart(2, '0')}` };
}

// ISO-неделя: возвращает понедельник недели для даты YYYY-MM-DD.
export function weekStart(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = (dt.getUTCDay() + 6) % 7; // 0 = понедельник
  dt.setUTCDate(dt.getUTCDate() - dow);
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

export function daysBetween(fromIso, toIso) {
  if (!fromIso || !toIso) return null;
  const a = Date.parse(`${fromIso}T00:00:00Z`);
  const b = Date.parse(`${toIso}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((b - a) / 86400000);
}

export function todayISO() {
  const d = new Date();
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}
