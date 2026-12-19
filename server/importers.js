// Импорт отчётов 1С в Excel: продажи, дебиторка, планы.
// Структура файлов 1С: служебные строки сверху, объединённые ячейки (уже раскрыты в excel.js),
// строка заголовков с «Агент / Контрагент / Номенклатура» и датами по столбцам либо «Дата» строкой.

import { loadWorkbookSheets } from './excel.js';
import * as db from './db.js';
import {
  cleanText, normKey, parseNumber, parseDateValue, dateObjToISO, dateToRu, detectPeriod,
  daysBetween, todayISO, excelSerialToISO, monthRange,
} from './text.js';
import { DIRECTIONS, DIRECTION_BY_KEY, DEFAULT_DIRECTION } from './constants.js';

const nowISO = () => new Date().toISOString();

// ---------------------------------------------------------------- метки заголовков

function vText(v) {
  if (v == null) return '';
  if (v instanceof Date) return dateToRu(dateObjToISO(v));
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  return cleanText(v);
}

function isAgentLabel(l) {
  const s = l.toLowerCase();
  if (/торгов\w*\s+представител|торг\.?\s*представител|торгпред/.test(s)) return true;
  if (/(^|[^а-яёa-z])тп([^а-яёa-z]|$)/.test(s)) return true;
  if (/агент|менеджер|супервайзер|ответственн|продавец|коммерческ/.test(s)) return true;
  return false;
}
function isClientLabel(l) {
  return /контрагент|клиент|торгов\w*\s+точк|точка|магазин|покупател|получател|абонент/.test(l.toLowerCase());
}
function isProductLabel(l) {
  const s = l.toLowerCase();
  return /номенклатур|ассортимент|продукц/.test(s) || /(^|[^а-яё])товар/.test(s);
}
function isDateLabel(l) {
  return /(^|[^а-яё])(дата|период|день|число)([^а-яё]|$)/.test(l.toLowerCase());
}
function isTotalLabel(l) {
  return /(^|[^а-яё])(итого|итог|всего|общий итог|итого по)([^а-яё]|$)/.test(l.toLowerCase());
}
function isReturnsLabel(l) {
  return /возврат/.test(l.toLowerCase());
}
function isWeightLabel(l) {
  const s = l.toLowerCase();
  return /(^|[^а-яё])вес(а|у|ом|ы)?([^а-яё]|$)/.test(s)
    || /масса|килограмм/.test(s)
    || /(^|[^а-яё])кг([^а-яё]|$)/.test(s);
}
function isSalesLabel(l) {
  return /продаж|реализац|выручк|сумма|стоимост/.test(l.toLowerCase());
}
function isDebtLabel(l) {
  return /долг|задолженност|сальдо|остаток|к оплате/.test(l.toLowerCase());
}
function isPaidLabel(l) {
  return /оплачен|оплата|погашен|поступил|получено/.test(l.toLowerCase());
}
function isAmountLabel(l) {
  return /сумма|отгружен|реализован|начислен|стоимост/.test(l.toLowerCase());
}
function isDaysLabel(l) {
  const s = l.toLowerCase();
  return /дней|дн\.|просрочк|день/.test(s) || /(^|[^а-яё])дн([^а-яё]|$)/.test(s);
}
function isInvoiceLabel(l) {
  const s = l.toLowerCase();
  return /накладн|документ|номер|(^|[^а-яё])№([^а-яё]|$)|счет|счёт/.test(s);
}
function isShipmentDateLabel(l) {
  const s = l.toLowerCase();
  return /дата\s*(отгрузк|реализац|документ|продаж|возникновен)|отгрузк/.test(s);
}
function isAraiLabel(l) { return /арай/.test(l.toLowerCase()); }
function isCheeseLabel(l) { return /сыр/.test(l.toLowerCase()); }
function isFishLabel(l) { return /рыб/.test(l.toLowerCase()); }
function isOtherLabel(l) { return /проч|остальн|друг/.test(l.toLowerCase()); }
function isPlanWord(l) { return /план/.test(l.toLowerCase()); }

function rowHasPlainNumbers(row) {
  for (const v of row) {
    if (typeof v === 'number' && Number.isFinite(v)) {
      if (v >= 20000 && v <= 80000) continue; // серийная дата Excel в заголовке
      if (Number.isInteger(v) && v >= 1900 && v <= 2100) continue; // год
      return true;
    }
  }
  return false;
}

function hasNonEmpty(row) {
  return row.some((v) => v != null && vText(v) !== '');
}

function dedupeJoin(texts) {
  const out = [];
  for (const t of texts) {
    const s = cleanText(t);
    if (!s) continue;
    if (out.length && out[out.length - 1] === s) continue;
    out.push(s);
  }
  return out.join(' ');
}

function findDateInParts(parts, ctx) {
  for (const p of parts) {
    if (p instanceof Date) return dateObjToISO(p);
    if (typeof p === 'number' && p >= 30000 && p <= 65000) {
      const iso = excelSerialToISO(p);
      if (iso) return iso;
    }
    if (typeof p === 'string') {
      const iso = parseDateValue(p, ctx);
      if (iso) return iso;
    }
  }
  return null;
}

function inferYear(filename, rows, headerIdx) {
  const texts = [String(filename || '')];
  for (let r = 0; r < Math.min(headerIdx >= 0 ? headerIdx : rows.length, 40); r++) {
    for (const v of rows[r] || []) texts.push(vText(v));
  }
  for (const t of texts) {
    const m = /(20\d{2})/.exec(t);
    if (m) return Number(m[1]);
  }
  return new Date().getUTCFullYear();
}

function findHeaderRow(rows, kind) {
  const limit = Math.min(rows.length, 150);
  for (let r = 0; r < limit; r++) {
    const row = rows[r] || [];
    if (!hasNonEmpty(row)) continue;
    if (rowHasPlainNumbers(row)) continue;
    const texts = row.map(vText).filter(Boolean);
    const hasAgent = texts.some(isAgentLabel);
    const hasClient = texts.some(isClientLabel);
    const hasProduct = texts.some(isProductLabel);
    if (kind === 'sales') {
      if (hasAgent && hasClient && (hasProduct || texts.some(isSalesLabel) || texts.some((t) => findDateInParts([t], {})))) return r;
    } else if (kind === 'debt') {
      const hasMoney = texts.some((t) => isDebtLabel(t) || isPaidLabel(t) || isAmountLabel(t) || isInvoiceLabel(t));
      if (hasClient && hasMoney && (hasAgent || texts.some(isDebtLabel))) return r;
    } else if (kind === 'plans') {
      if (hasAgent && texts.some((t) => isAraiLabel(t) || isCheeseLabel(t) || isFishLabel(t) || isOtherLabel(t) || isPlanWord(t))) return r;
    }
  }
  return -1;
}

function expandHeaderRows(rows, headerIdx, kind) {
  const out = [headerIdx];
  for (let r = headerIdx + 1; r < Math.min(rows.length, headerIdx + 4); r++) {
    const row = rows[r] || [];
    if (!hasNonEmpty(row)) break;
    if (rowHasPlainNumbers(row)) break; // следующая строка уже содержит данные
    const texts = row.map(vText).filter(Boolean);
    const hasDateCell = row.some((v) => v instanceof Date);
    const headerish = hasDateCell || texts.some((t) =>
      isDateLabel(t) || isSalesLabel(t) || isReturnsLabel(t) || isWeightLabel(t)
      || isDebtLabel(t) || isPaidLabel(t) || isAmountLabel(t) || isDaysLabel(t) || isInvoiceLabel(t)
      || isAraiLabel(t) || isCheeseLabel(t) || isFishLabel(t) || isOtherLabel(t)
      || isTotalLabel(t) || /^\d{1,2}[./]\d{1,2}([./]\d{2,4})?$/.test(t));
    if (!headerish) break;
    out.push(r);
  }
  return out;
}

function buildColumns(rows, headerIdxs, width) {
  const cols = [];
  for (let c = 0; c < width; c++) {
    const parts = headerIdxs.map((r) => rows[r]?.[c]).filter((v) => v != null && vText(v) !== '');
    const label = dedupeJoin(parts.map(vText));
    cols.push({ c, parts, label });
  }
  return cols;
}

// ---------------------------------------------------------------- продажи

export function parseSalesGrid(sheet, ctx = {}) {
  const rows = sheet.rows;
  const headerIdx = findHeaderRow(rows, 'sales');
  if (headerIdx < 0) {
    throw new Error('Не найдена строка заголовков продаж (ожидаются столбцы «Агент», «Контрагент», «Номенклатура»).');
  }
  const headerIdxs = expandHeaderRows(rows, headerIdx, 'sales');
  const cols = buildColumns(rows, headerIdxs, sheet.width);

  let agentCol = -1;
  let clientCol = -1;
  let productCol = -1;
  let dateCol = -1;
  let salesCol = -1;
  let returnsCol = -1;
  let weightCol = -1;
  const dateCols = [];
  const columnInfo = [];

  for (const col of cols) {
    const l = col.label;
    if (!l) continue;
    const date = findDateInParts(col.parts, ctx);
    if (date) {
      if (isTotalLabel(l)) continue;
      let metric = 'sales';
      if (isReturnsLabel(l)) metric = 'returns';
      else if (isWeightLabel(l)) metric = 'weight';
      dateCols.push({ c: col.c, date, metric });
      columnInfo.push({ label: l, role: `date:${metric}`, date });
      continue;
    }
    if (isTotalLabel(l)) continue;
    if (agentCol < 0 && isAgentLabel(l)) { agentCol = col.c; columnInfo.push({ label: l, role: 'agent' }); continue; }
    if (clientCol < 0 && isClientLabel(l)) { clientCol = col.c; columnInfo.push({ label: l, role: 'client' }); continue; }
    if (productCol < 0 && isProductLabel(l)) { productCol = col.c; columnInfo.push({ label: l, role: 'product' }); continue; }
    if (dateCol < 0 && !isShipmentDateLabel(l) && isDateLabel(l)) { dateCol = col.c; columnInfo.push({ label: l, role: 'date' }); continue; }
    if (returnsCol < 0 && isReturnsLabel(l)) { returnsCol = col.c; columnInfo.push({ label: l, role: 'returns' }); continue; }
    if (weightCol < 0 && isWeightLabel(l)) { weightCol = col.c; columnInfo.push({ label: l, role: 'weight' }); continue; }
    if (salesCol < 0 && isSalesLabel(l)) { salesCol = col.c; columnInfo.push({ label: l, role: 'sales' }); continue; }
  }

  if (agentCol < 0) throw new Error('В заголовке не найден столбец «Агент» (торговый представитель).');
  if (wideModeCheck(dateCols)) {
    if (clientCol < 0 && productCol < 0) throw new Error('В заголовке не найден столбец «Контрагент» или «Номенклатура».');
  } else if (dateCol < 0 || salesCol < 0) {
    throw new Error('Не найдены столбцы дат. Ожидаются даты в заголовке (01.12.2025) или столбцы «Дата» и «Продажи».');
  }

  const records = [];
  let skipped = 0;
  const lastAgent = { v: '' };
  let lastClient = '';
  let lastDate = null;

  for (let r = headerIdx + headerIdxs.length; r < rows.length; r++) {
    const row = rows[r] || [];
    if (!hasNonEmpty(row)) continue;
    let agent = agentCol >= 0 ? vText(row[agentCol]) : '';
    let client = clientCol >= 0 ? vText(row[clientCol]) : '';
    const product = productCol >= 0 ? vText(row[productCol]) : '';

    if (isAgentLabel(agent) && (isClientLabel(client) || isProductLabel(product) || isDateLabel(vText(row[dateCol])))) { skipped++; continue; }
    if (isTotalLabel(agent) || isTotalLabel(client) || isTotalLabel(product)) { skipped++; continue; }
    if (!client && !product && !dateCols.length) { skipped++; continue; }
    if (!client && !product) {
      // служебная строка (только подпись/итог) — игнорируем
      skipped++;
      continue;
    }

    if (agent) lastAgent.v = agent;
    else agent = lastAgent.v;
    if (client) lastClient = client;
    else client = lastClient;
    if (!agent) { skipped++; continue; }
    if (productCol >= 0 && !product) { skipped++; continue; } // строка-подытог по номенклатуре

    if (dateCols.length) {
      const perDate = new Map();
      for (const dc of dateCols) {
        const num = parseNumber(row[dc.c]);
        if (num == null) continue;
        let entry = perDate.get(dc.date);
        if (!entry) {
          entry = { sales: 0, returns: 0, weight: 0 };
          perDate.set(dc.date, entry);
        }
        entry[dc.metric] += num;
      }
      if (!perDate.size) { skipped++; continue; }
      let pushed = false;
      for (const [date, e] of perDate) {
        if (e.sales === 0 && e.returns === 0 && e.weight === 0) continue;
        records.push({ date, agent, client, product, sales: e.sales, returns: e.returns, weight: e.weight });
        pushed = true;
      }
      if (!pushed) skipped++;
    } else {
      const d = parseDateValue(row[dateCol], ctx);
      if (d) lastDate = d;
      const date = d || lastDate;
      if (!date) { skipped++; continue; }
      const sales = parseNumber(row[salesCol]) ?? 0;
      const returns = returnsCol >= 0 ? parseNumber(row[returnsCol]) ?? 0 : 0;
      const weight = weightCol >= 0 ? parseNumber(row[weightCol]) ?? 0 : 0;
      if (sales === 0 && returns === 0 && weight === 0) { skipped++; continue; }
      records.push({ date, agent, client, product, sales, returns, weight });
    }
  }

  const info = {
    headerRow: headerIdx + 1,
    headerRows: headerIdxs.length,
    mode: dateCols.length ? 'wide' : 'long',
    dateColumns: dateCols.length,
    columns: columnInfo,
    mergedCells: sheet.mergedCells,
    mergedRanges: sheet.mergedRanges,
    truncated: !!sheet.truncated,
  };
  return { records, skipped, info };
}

function wideModeCheck(dateCols) {
  return dateCols.length > 0;
}

// ---------------------------------------------------------------- дебиторка

export function parseDebtGrid(sheet, ctx = {}) {
  const rows = sheet.rows;
  const headerIdx = findHeaderRow(rows, 'debt');
  if (headerIdx < 0) {
    throw new Error('Не найдена строка заголовков дебиторки (ожидаются «Клиент», «Сумма», «Оплачено», «Долг»).');
  }
  const headerIdxs = expandHeaderRows(rows, headerIdx, 'debt');
  const cols = buildColumns(rows, headerIdxs, sheet.width);

  let agentCol = -1;
  let clientCol = -1;
  let shipmentCol = -1;
  let invoiceCol = -1;
  let amountCol = -1;
  let paidCol = -1;
  let debtCol = -1;
  let daysCol = -1;
  const columnInfo = [];

  for (const col of cols) {
    const l = col.label;
    if (!l) continue;
    if (isTotalLabel(l)) continue;
    if (agentCol < 0 && isAgentLabel(l)) { agentCol = col.c; columnInfo.push({ label: l, role: 'agent' }); continue; }
    if (clientCol < 0 && isClientLabel(l)) { clientCol = col.c; columnInfo.push({ label: l, role: 'client' }); continue; }
    if (isShipmentDateLabel(l) || (isDateLabel(l) && !findDateInParts(col.parts, ctx))) {
      if (shipmentCol < 0) { shipmentCol = col.c; columnInfo.push({ label: l, role: 'shipment_date' }); continue; }
    }
    if (daysCol < 0 && isDaysLabel(l)) { daysCol = col.c; columnInfo.push({ label: l, role: 'days' }); continue; }
    if (invoiceCol < 0 && isInvoiceLabel(l)) { invoiceCol = col.c; columnInfo.push({ label: l, role: 'invoice' }); continue; }
    if (debtCol < 0 && isDebtLabel(l)) { debtCol = col.c; columnInfo.push({ label: l, role: 'debt' }); continue; }
    if (paidCol < 0 && isPaidLabel(l)) { paidCol = col.c; columnInfo.push({ label: l, role: 'paid' }); continue; }
    if (amountCol < 0 && isAmountLabel(l)) { amountCol = col.c; columnInfo.push({ label: l, role: 'amount' }); continue; }
  }

  if (clientCol < 0) throw new Error('В заголовке дебиторки не найден столбец «Клиент» (контрагент).');
  if (debtCol < 0 && amountCol < 0) throw new Error('В заголовке дебиторки не найдены столбцы «Долг» или «Сумма».');

  const records = [];
  let skipped = 0;
  let lastAgent = '';
  const today = todayISO();

  for (let r = headerIdx + headerIdxs.length; r < rows.length; r++) {
    const row = rows[r] || [];
    if (!hasNonEmpty(row)) continue;
    let agent = agentCol >= 0 ? vText(row[agentCol]) : '';
    const client = vText(row[clientCol]);
    if (isTotalLabel(agent) || isTotalLabel(client)) { skipped++; continue; }
    if (isAgentLabel(agent) && clientCol >= 0 && isClientLabel(client)) { skipped++; continue; }
    if (!client) { skipped++; continue; }
    if (agent) lastAgent = agent;
    else agent = lastAgent;

    const amount = amountCol >= 0 ? parseNumber(row[amountCol]) : null;
    const paid = paidCol >= 0 ? parseNumber(row[paidCol]) : null;
    let debt = debtCol >= 0 ? parseNumber(row[debtCol]) : null;
    if (debt == null) debt = (amount ?? 0) - (paid ?? 0);
    if (debt <= 0) { skipped++; continue; }

    const shipmentDate = shipmentCol >= 0 ? parseDateValue(row[shipmentCol], ctx) : null;
    let days = daysCol >= 0 ? parseNumber(row[daysCol]) : null;
    if (days == null) {
      const d = shipmentDate ? daysBetween(shipmentDate, today) : null;
      days = d == null ? 0 : Math.max(0, d);
    }
    days = Math.max(0, Math.round(days));
    const invoice = invoiceCol >= 0 ? vText(row[invoiceCol]) : '';

    records.push({
      agent,
      client,
      shipmentDate,
      invoice,
      amount: amount ?? debt + (paid ?? 0),
      paid: paid ?? 0,
      debt,
      days,
    });
  }

  const info = {
    headerRow: headerIdx + 1,
    headerRows: headerIdxs.length,
    columns: columnInfo,
    mergedCells: sheet.mergedCells,
    mergedRanges: sheet.mergedRanges,
    truncated: !!sheet.truncated,
  };
  return { records, skipped, info };
}

// ---------------------------------------------------------------- планы

export function parsePlansGrid(sheet, ctx = {}) {
  const rows = sheet.rows;
  const headerIdx = findHeaderRow(rows, 'plans');
  if (headerIdx < 0) {
    throw new Error('Не найдена строка заголовков планов (ожидаются «ТП» и столбцы «Арай кг», «Сыр», «Рыба», «Прочие продажи»).');
  }
  const headerIdxs = expandHeaderRows(rows, headerIdx, 'plans');
  const cols = buildColumns(rows, headerIdxs, sheet.width);

  let agentCol = -1;
  const planCols = [];
  const columnInfo = [];
  for (const col of cols) {
    const l = col.label;
    if (!l) continue;
    if (agentCol < 0 && isAgentLabel(l)) { agentCol = col.c; columnInfo.push({ label: l, role: 'agent' }); continue; }
    if (isTotalLabel(l)) continue;
    let direction = null;
    if (isAraiLabel(l)) direction = 'arai';
    else if (isCheeseLabel(l)) direction = 'cheese';
    else if (isFishLabel(l)) direction = 'fish';
    else if (isOtherLabel(l)) direction = 'other';
    if (direction) {
      planCols.push({ c: col.c, direction });
      columnInfo.push({ label: l, role: `plan:${direction}` });
    }
  }
  if (agentCol < 0) throw new Error('В заголовке планов не найден столбец «ТП» (агент).');
  if (!planCols.length) throw new Error('В заголовке планов не найдены столбцы направлений (Арай, Сыр, Рыба, Прочие).');

  const records = [];
  let skipped = 0;
  let lastAgent = '';
  for (let r = headerIdx + headerIdxs.length; r < rows.length; r++) {
    const row = rows[r] || [];
    if (!hasNonEmpty(row)) continue;
    let agent = agentCol >= 0 ? vText(row[agentCol]) : '';
    if (isTotalLabel(agent)) { skipped++; continue; }
    if (isAgentLabel(agent)) { skipped++; continue; }
    if (agent) lastAgent = agent;
    else agent = lastAgent;
    if (!agent) { skipped++; continue; }
    let added = 0;
    for (const pc of planCols) {
      const num = parseNumber(row[pc.c]);
      if (num == null || num === 0) continue;
      records.push({ agent, direction: pc.direction, amount: num });
      added++;
    }
    if (!added) skipped++;
  }

  const info = {
    headerRow: headerIdx + 1,
    headerRows: headerIdxs.length,
    columns: columnInfo,
    mergedCells: sheet.mergedCells,
    mergedRanges: sheet.mergedRanges,
    truncated: !!sheet.truncated,
  };
  return { records, skipped, info };
}

// ---------------------------------------------------------------- сохранение в БД

function pickSheetAndParse(sheets, filename, parseFn, kindLabel) {
  let lastErr = null;
  for (const sheet of sheets) {
    try {
      const ctx = { year: inferYear(filename, sheet.rows, findHeaderRow(sheet.rows, parseFn === parsePlansGrid ? 'plans' : parseFn === parseDebtGrid ? 'debt' : 'sales')) };
      const parsed = parseFn(sheet, ctx);
      return { sheet, parsed };
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error(`Не удалось распознать структуру файла: ${kindLabel}`);
}

function upsertClients(records) {
  const map = new Map();
  for (const r of records) {
    const key = normKey(r.client);
    if (!key) continue;
    const prev = map.get(key);
    if (!prev || r.date > prev.date) map.set(key, { name: cleanText(r.client), date: r.date || null });
  }
  if (!map.size) return;
  const stmtRows = [...map.entries()].map(([key, v]) => [key, v.name, v.date]);
  db.bulkInsert(
    `INSERT INTO clients (client_key, name, last_date) VALUES (?, ?, ?)
     ON CONFLICT(client_key) DO UPDATE SET
       name = CASE WHEN excluded.last_date >= COALESCE(clients.last_date, '') THEN excluded.name ELSE clients.name END,
       last_date = CASE WHEN excluded.last_date >= COALESCE(clients.last_date, '') THEN excluded.last_date ELSE clients.last_date END`,
    stmtRows,
  );
}

function upsertProducts(records) {
  const map = new Map();
  for (const r of records) {
    const key = normKey(r.product);
    if (!key) continue;
    if (!map.has(key)) map.set(key, cleanText(r.product));
  }
  if (!map.size) return;
  db.bulkInsert('INSERT INTO products (product_key, name) VALUES (?, ?) ON CONFLICT(product_key) DO NOTHING', [...map.entries()]);
}

export async function importSales(buffer, filename) {
  const sheets = await loadWorkbookSheets(buffer);
  const { sheet, parsed } = pickSheetAndParse(sheets, filename, parseSalesGrid, 'продажи');
  const rules = db.listRules();
  const dirFor = (productKey) => {
    for (const r of rules) {
      const pk = normKey(r.pattern);
      if (pk && productKey.includes(pk)) return r.direction;
    }
    return DEFAULT_DIRECTION;
  };

  const prepared = parsed.records.map((r) => {
    const agentRaw = cleanText(r.agent);
    const clientRaw = cleanText(r.client);
    const productRaw = cleanText(r.product);
    const productKey = normKey(productRaw);
    return {
      date: r.date,
      agent_raw: agentRaw,
      agent_key: normKey(agentRaw),
      client_raw: clientRaw,
      client_key: normKey(clientRaw),
      product_raw: productRaw,
      product_key: productKey,
      direction: dirFor(productKey),
      sales: r.sales,
      returns: r.returns,
      weight: r.weight,
    };
  }).filter((r) => r.date && r.agent_key);

  const now = nowISO();
  const importId = db.insert(
    'INSERT INTO imports (kind, filename, rows, skipped, info, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ['sales', filename, prepared.length, parsed.skipped, JSON.stringify({ sheet: sheet.name, ...parsed.info }), now],
  );
  db.bulkInsert(
    `INSERT INTO sales (import_id, date, agent_raw, agent_key, client_raw, client_key, product_raw, product_key, direction, sales, returns, weight)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    prepared.map((r) => [importId, r.date, r.agent_raw, r.agent_key, r.client_raw, r.client_key, r.product_raw, r.product_key, r.direction, r.sales, r.returns, r.weight]),
  );
  upsertClients(prepared);
  upsertProducts(prepared);
  db.rebuildAgentMap();
  db.persistNow();

  const info = { sheet: sheet.name, ...parsed.info };
  return {
    importId, kind: 'sales', filename, rows: prepared.length, skipped: parsed.skipped,
    sheet: sheet.name, info,
    warnings: parsed.info.truncated ? ['Файл слишком большой: обработана только часть строк (до 30 000 строк / 300 столбцов).'] : [],
  };
}

export async function importDebt(buffer, filename) {
  const sheets = await loadWorkbookSheets(buffer);
  const { sheet, parsed } = pickSheetAndParse(sheets, filename, parseDebtGrid, 'дебиторка');

  const prepared = parsed.records.map((r) => ({
    agent_raw: cleanText(r.agent),
    agent_key: normKey(r.agent),
    client_raw: cleanText(r.client),
    client_key: normKey(r.client),
    shipment_date: r.shipmentDate,
    invoice: cleanText(r.invoice),
    amount: r.amount,
    paid: r.paid,
    debt: r.debt,
    days: r.days,
  })).filter((r) => r.client_key);

  const now = nowISO();
  const importId = db.insert(
    'INSERT INTO imports (kind, filename, rows, skipped, info, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ['debt', filename, prepared.length, parsed.skipped, JSON.stringify({ sheet: sheet.name, ...parsed.info }), now],
  );

  // Дебиторка — актуальный срез: новая загрузка заменяет строки предыдущей, снимок для сравнения сохраняется.
  db.tx(() => {
    db.run('DELETE FROM debt');
    // Привязываем новые строки к текущему импорту
    db.bulkInsert(
      `INSERT INTO debt (import_id, agent_raw, agent_key, client_raw, client_key, shipment_date, invoice, amount, paid, debt, days)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      prepared.map((r) => [importId, r.agent_raw, r.agent_key, r.client_raw, r.client_key, r.shipment_date, r.invoice, r.amount, r.paid, r.debt, r.days]),
    );
  });
  const clientRows = prepared.filter((r) => r.client_key).map((r) => ({ client: r.client_raw, date: null }));
  upsertClients(clientRows);
  db.rebuildAgentMap();

  // Снимок дебиторки по объединённым ТП
  const snap = db.all(`
    SELECT COALESCE(m.effective, d.agent_raw) AS agent, SUM(d.debt) AS total
    FROM debt d LEFT JOIN agent_map m ON m.agent_key = d.agent_key
    GROUP BY 1`);
  db.run('DELETE FROM debt_snapshots WHERE import_id = ?', [importId]);
  for (const s of snap) db.run('INSERT INTO debt_snapshots (import_id, agent, debt_total, created_at) VALUES (?, ?, ?, ?)', [importId, s.agent, s.total || 0, now]);
  db.persistNow();

  const info = { sheet: sheet.name, ...parsed.info };
  return {
    importId, kind: 'debt', filename, rows: prepared.length, skipped: parsed.skipped,
    sheet: sheet.name, info,
    warnings: ['Загрузка дебиторки заменила предыдущий срез; снимок сохранён для сравнения роста долга.'],
  };
}

export async function importPlans(buffer, filename, period) {
  const sheets = await loadWorkbookSheets(buffer);
  const { sheet, parsed } = pickSheetAndParse(sheets, filename, parsePlansGrid, 'планы');

  let per = /^\d{4}-\d{2}$/.test(String(period || '')) ? period : null;
  if (!per) {
    per = detectPeriod(`${filename} ${serviceText(sheet.rows, parsed.info.headerRow)}`, new Date().getFullYear());
  }
  if (!per) throw new Error('Укажите период плана (месяц) вручную — из файла его определить не удалось.');

  const prepared = parsed.records.map((r) => {
    const dir = DIRECTION_BY_KEY[r.direction];
    return {
      agent_raw: cleanText(r.agent),
      agent_key: normKey(r.agent),
      direction: r.direction,
      unit: dir ? dir.unit : 'kzt',
      amount: r.amount,
    };
  }).filter((r) => r.agent_key);

  const now = nowISO();
  const importId = db.insert(
    'INSERT INTO imports (kind, filename, rows, skipped, period, info, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ['plans', filename, prepared.length, parsed.skipped, per, JSON.stringify({ sheet: sheet.name, ...parsed.info }), now],
  );
  db.tx(() => {
    db.run('DELETE FROM plans WHERE period = ?', [per]);
    db.bulkInsert(
      `INSERT INTO plans (import_id, agent_raw, agent_key, direction, unit, amount, period, source, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'import', ?)`,
      prepared.map((r) => [importId, r.agent_raw, r.agent_key, r.direction, r.unit, r.amount, per, now]),
    );
  });
  db.rebuildAgentMap();
  db.persistNow();

  const info = { sheet: sheet.name, ...parsed.info };
  return {
    importId, kind: 'plans', filename, rows: prepared.length, skipped: parsed.skipped,
    period: per, sheet: sheet.name, info,
    warnings: [`Планы за ${per} заменены данными из файла.`],
  };
}

function serviceText(rows, headerRow1Based) {
  const out = [];
  for (let r = 0; r < Math.min(rows.length, (headerRow1Based || 1) - 1); r++) {
    for (const v of rows[r] || []) out.push(vText(v));
  }
  return out.join(' ');
}

export function deleteImport(id) {
  const imp = db.get('SELECT * FROM imports WHERE id = ?', [id]);
  if (!imp) throw new Error('Импорт не найден.');
  db.tx(() => {
    if (imp.kind === 'sales') db.run('DELETE FROM sales WHERE import_id = ?', [id]);
    if (imp.kind === 'plans') db.run('DELETE FROM plans WHERE import_id = ?', [id]);
    if (imp.kind === 'debt') {
      db.run('DELETE FROM debt WHERE import_id = ?', [id]);
      db.run('DELETE FROM debt_snapshots WHERE import_id = ?', [id]);
      // если удаляется текущий срез, возвращаем строки предыдущего среза из журнала (их нет) — просто очищаем
      db.run('DELETE FROM debt');
    }
    db.run('DELETE FROM imports WHERE id = ?', [id]);
  });
  db.rebuildAgentMap();
  db.persistNow();
  return { ok: true };
}

// Ручная настройка плана: перезапись плана объединённого ТП по направлению и периоду.
export function savePlanItems(period, items) {
  if (!/^\d{4}-\d{2}$/.test(String(period || ''))) throw new Error('Некорректный период плана.');
  const now = nowISO();
  db.tx(() => {
    for (const it of items || []) {
      const direction = String(it.direction || '');
      const dir = DIRECTION_BY_KEY[direction];
      if (!dir) continue;
      const eff = db.resolveEffective(it.agent);
      const effKey = normKey(eff);
      // удаляем план этого объединённого ТП (включая строки исходных ТП, входящих в группу)
      const mapped = db.all(
        'SELECT DISTINCT agent_key FROM plans WHERE period = ? AND direction = ?', [period, direction],
      ).filter((row) => db.resolveEffective(row.agent_key) === eff || db.resolveEffective(db.effectiveNameForKey(row.agent_key)) === eff);
      db.run('DELETE FROM plans WHERE period = ? AND direction = ? AND agent_key = ?', [period, direction, effKey]);
      for (const m of mapped) db.run('DELETE FROM plans WHERE period = ? AND direction = ? AND agent_key = ?', [period, direction, m.agent_key]);
      const amount = it.amount == null || it.amount === '' ? null : Number(it.amount);
      if (amount != null && Number.isFinite(amount)) {
        db.insert(
          `INSERT INTO plans (agent_raw, agent_key, direction, unit, amount, period, source, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'manual', ?)`,
          [eff, effKey, direction, dir.unit, amount, period, now],
        );
      }
    }
  });
  db.rebuildAgentMap();
  db.persistNow();
  return true;
}

export function planFactRowsForPeriod(period) {
  return db.all(`
    SELECT COALESCE(m.effective, p.agent_raw) AS agent, p.direction, p.unit, SUM(p.amount) AS amount
    FROM plans p LEFT JOIN agent_map m ON m.agent_key = p.agent_key
    WHERE p.period = ?
    GROUP BY 1, 2, 3`, [period]);
}

export { DIRECTIONS, monthRange };
