// Чтение Excel-файлов 1С: значения без учёта форматирования, объединённые ячейки «раскрываются»
// (значение верхней левой ячейки копируется во все ячейки диапазона), служебные строки не отсекаются здесь.

import ExcelJS from 'exceljs';

const MAX_ROWS = 30000;
const MAX_COLS = 300;

function rawValue(v) {
  if (v == null) return null;
  if (v instanceof Date) return v;
  const t = typeof v;
  if (t === 'number' || t === 'string' || t === 'boolean') return v;
  if (t === 'object') {
    if (Array.isArray(v.richText)) return v.richText.map((x) => x.text || '').join('');
    if (v.result !== undefined) return rawValue(v.result);
    if (typeof v.text === 'string') return v.text;
    if (Array.isArray(v)) return rawValue(v[0]);
  }
  return null;
}

function colNumber(letters) {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

function sheetToGrid(ws) {
  const rowCount = Math.min(ws.rowCount || 0, MAX_ROWS);
  const colCount = Math.min(ws.columnCount || 0, MAX_COLS);
  const rows = [];
  for (let r = 1; r <= rowCount; r++) {
    const vals = ws.getRow(r).values || [];
    const row = new Array(colCount).fill(null);
    for (let c = 1; c <= colCount; c++) row[c - 1] = rawValue(vals[c]);
    rows.push(row);
  }

  // Раскрытие объединённых ячеек: значение мастера (верхняя левая) — во все ячейки диапазона.
  let mergedCells = 0;
  const merges = ws.model && Array.isArray(ws.model.merges) ? ws.model.merges : [];
  for (const range of merges) {
    const m = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(range);
    if (!m) continue;
    const c1 = colNumber(m[1]);
    const r1 = Number(m[2]);
    const c2 = colNumber(m[3]);
    const r2 = Number(m[4]);
    if (r1 > rowCount || c1 > colCount) continue;
    const v = rows[r1 - 1] ? rows[r1 - 1][c1 - 1] : null;
    if (v == null) continue;
    const rEnd = Math.min(r2, rowCount);
    const cEnd = Math.min(c2, colCount);
    for (let r = r1; r <= rEnd; r++) {
      for (let c = c1; c <= cEnd; c++) {
        rows[r - 1][c - 1] = v;
        mergedCells++;
      }
    }
  }

  // Обрезаем хвостовые пустые столбцы/строки
  let width = 0;
  for (const row of rows) {
    for (let c = row.length - 1; c >= 0; c--) {
      if (row[c] != null && row[c] !== '') {
        width = Math.max(width, c + 1);
        break;
      }
    }
  }
  const trimmed = rows.map((row) => row.slice(0, width));
  let lastDataRow = trimmed.length - 1;
  while (lastDataRow >= 0 && trimmed[lastDataRow].every((v) => v == null || v === '')) lastDataRow--;
  const finalRows = trimmed.slice(0, lastDataRow + 1).map((row) => {
    while (row.length && (row[row.length - 1] == null || row[row.length - 1] === '')) row.pop();
    return row;
  });

  return {
    rows: finalRows,
    width,
    mergedCells,
    mergedRanges: merges.length,
    truncated: (ws.rowCount || 0) > MAX_ROWS || (ws.columnCount || 0) > MAX_COLS,
  };
}

export async function loadWorkbookSheets(buffer) {
  if (!buffer || buffer.length < 4) throw new Error('Файл пустой или повреждён.');
  const sig = buffer.subarray(0, 4).toString('hex');
  if (sig === 'd0cf11e0') {
    throw new Error('Файл в старом формате .xls (Excel 97–2003). Откройте его в Excel/1С и сохраните как .xlsx.');
  }
  if (sig !== '504b0304' && sig !== '504b0506') {
    throw new Error('Файл не является книгой Excel (.xlsx). Загрузите файл в формате .xlsx.');
  }
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer);
  } catch (e) {
    throw new Error(`Не удалось прочитать файл Excel: ${e && e.message ? e.message : e}`);
  }
  const sheets = [];
  for (const ws of wb.worksheets) {
    const grid = sheetToGrid(ws);
    if (grid.rows.length) sheets.push({ name: ws.name, ...grid });
  }
  if (!sheets.length) throw new Error('В книге Excel нет листов с данными.');
  return sheets;
}
