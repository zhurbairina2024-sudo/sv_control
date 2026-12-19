// Хранилище: SQLite через sql.js (WASM), файл данных на диске, синхронный доступ.
// Таблицы: продажи, дебиторка, планы, импорты, группы объединения ТП, правила направлений.

import initSqlJs from 'sql.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_DIRECTION, DEFAULT_GROUPS, DEFAULT_RULES } from './constants.js';
import { cleanText, normKey } from './text.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

let db = null;
let dbFile = null;
let persistEnabled = true;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS imports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  filename TEXT,
  rows INTEGER NOT NULL DEFAULT 0,
  skipped INTEGER NOT NULL DEFAULT 0,
  period TEXT,
  info TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sales (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  import_id INTEGER,
  date TEXT NOT NULL,
  agent_raw TEXT NOT NULL,
  agent_key TEXT NOT NULL,
  client_raw TEXT NOT NULL DEFAULT '',
  client_key TEXT NOT NULL DEFAULT '',
  product_raw TEXT NOT NULL DEFAULT '',
  product_key TEXT NOT NULL DEFAULT '',
  direction TEXT NOT NULL DEFAULT 'other',
  sales REAL NOT NULL DEFAULT 0,
  returns REAL NOT NULL DEFAULT 0,
  weight REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_sales_date ON sales(date);
CREATE INDEX IF NOT EXISTS idx_sales_agent ON sales(agent_key, date);
CREATE INDEX IF NOT EXISTS idx_sales_import ON sales(import_id);
CREATE TABLE IF NOT EXISTS debt (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  import_id INTEGER,
  agent_raw TEXT NOT NULL,
  agent_key TEXT NOT NULL,
  client_raw TEXT NOT NULL DEFAULT '',
  client_key TEXT NOT NULL DEFAULT '',
  shipment_date TEXT,
  invoice TEXT,
  amount REAL NOT NULL DEFAULT 0,
  paid REAL NOT NULL DEFAULT 0,
  debt REAL NOT NULL DEFAULT 0,
  days INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_debt_client ON debt(client_key);
CREATE TABLE IF NOT EXISTS debt_snapshots (
  import_id INTEGER NOT NULL,
  agent TEXT NOT NULL,
  debt_total REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  import_id INTEGER,
  agent_raw TEXT NOT NULL,
  agent_key TEXT NOT NULL,
  direction TEXT NOT NULL,
  unit TEXT NOT NULL,
  amount REAL NOT NULL DEFAULT 0,
  period TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual',
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_plans_period ON plans(period);
CREATE TABLE IF NOT EXISTS clients (
  client_key TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  last_date TEXT
);
CREATE TABLE IF NOT EXISTS products (
  product_key TEXT PRIMARY KEY,
  name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS agent_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS agent_group_members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  agent_name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS agent_map (
  agent_key TEXT PRIMARY KEY,
  effective TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS direction_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  direction TEXT NOT NULL,
  pattern TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 100
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
`;

export async function initDb(opts = {}) {
  dbFile = opts.file !== undefined ? opts.file : process.env.DB_FILE || path.join(ROOT, 'data', 'sv-control.sqlite');
  persistEnabled = opts.persist !== undefined ? opts.persist : true;
  const wasmPath = path.join(ROOT, 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm');
  const SQL = await initSqlJs({ wasmBinary: fs.readFileSync(wasmPath) });
  let data = null;
  if (persistEnabled && dbFile && dbFile !== ':memory:' && fs.existsSync(dbFile)) {
    try {
      data = new Uint8Array(fs.readFileSync(dbFile));
    } catch {
      data = null;
    }
  }
  db = data && data.length ? new SQL.Database(data) : new SQL.Database();
  db.run(SCHEMA);
  seedDefaults();
  rebuildAgentMap();
  persistNow();
  return db;
}

export function persistNow() {
  if (!persistEnabled || !dbFile || dbFile === ':memory:') return;
  try {
    fs.mkdirSync(path.dirname(dbFile), { recursive: true });
    const bytes = Buffer.from(db.export());
    const tmp = `${dbFile}.tmp`;
    fs.writeFileSync(tmp, bytes);
    fs.renameSync(tmp, dbFile);
  } catch (e) {
    console.error('Не удалось сохранить базу данных:', e.message);
  }
}

export function all(sql, params = []) {
  const stmt = db.prepare(sql);
  try {
    stmt.bind(params);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    return rows;
  } finally {
    stmt.free();
  }
}

export function get(sql, params = []) {
  const rows = all(sql, params);
  return rows.length ? rows[0] : null;
}

export function run(sql, params = []) {
  db.run(sql, params);
  return db.getRowsModified();
}

export function insert(sql, params = []) {
  db.run(sql, params);
  const row = get('SELECT last_insert_rowid() AS id');
  return row ? row.id : null;
}

let txDepth = 0;

export function tx(fn) {
  if (txDepth > 0) return fn();
  db.run('BEGIN');
  txDepth++;
  try {
    const res = fn();
    db.run('COMMIT');
    return res;
  } catch (e) {
    try {
      db.run('ROLLBACK');
    } catch {
      /* ignore */
    }
    throw e;
  } finally {
    txDepth--;
  }
}

// Массовая вставка одного подготовленного запроса (своя транзакция, если не внутри tx()).
export function bulkInsert(sql, rowsParams) {
  if (!rowsParams.length) return 0;
  const stmt = db.prepare(sql);
  const own = txDepth === 0;
  if (own) db.run('BEGIN');
  try {
    for (const params of rowsParams) stmt.run(params);
    if (own) db.run('COMMIT');
    return rowsParams.length;
  } catch (e) {
    if (own) {
      try {
        db.run('ROLLBACK');
      } catch {
        /* ignore */
      }
    }
    throw e;
  } finally {
    stmt.free();
  }
}

function seedDefaults() {
  const seeded = get("SELECT value FROM settings WHERE key = 'seeded_v1'");
  if (seeded) return;
  for (const g of DEFAULT_GROUPS) {
    const gid = insert('INSERT INTO agent_groups (name) VALUES (?)', [g.name]);
    for (const m of g.members) insert('INSERT INTO agent_group_members (group_id, agent_name) VALUES (?, ?)', [gid, m]);
  }
  for (const r of DEFAULT_RULES) {
    insert('INSERT INTO direction_rules (direction, pattern, priority) VALUES (?, ?, ?)', [r.direction, r.pattern, r.priority]);
  }
  run("INSERT INTO settings (key, value) VALUES ('seeded_v1', '1')");
}

// ---------------------------------------------------------------- группы ТП

export function listGroups() {
  const groups = all('SELECT id, name FROM agent_groups ORDER BY name COLLATE NOCASE');
  const members = all('SELECT group_id, agent_name FROM agent_group_members ORDER BY id');
  return groups.map((g) => ({
    id: g.id,
    name: g.name,
    members: members.filter((m) => m.group_id === g.id).map((m) => m.agent_name),
  }));
}

export function saveGroup(id, name, members) {
  const cleanName = cleanText(name);
  const cleanMembers = [...new Set((members || []).map(cleanText).filter(Boolean))];
  if (!cleanName) throw new Error('Укажите название объединённого ТП.');
  if (cleanMembers.length < 2) throw new Error('Для объединения нужно минимум два исходных ТП.');
  let gid = id;
  if (id) {
    run('UPDATE agent_groups SET name = ? WHERE id = ?', [cleanName, id]);
    run('DELETE FROM agent_group_members WHERE group_id = ?', [id]);
    for (const m of cleanMembers) run('INSERT INTO agent_group_members (group_id, agent_name) VALUES (?, ?)', [id, m]);
  } else {
    gid = insert('INSERT INTO agent_groups (name) VALUES (?)', [cleanName]);
    for (const m of cleanMembers) run('INSERT INTO agent_group_members (group_id, agent_name) VALUES (?, ?)', [gid, m]);
  }
  rebuildAgentMap();
  recalcDirections();
  persistNow();
  return gid;
}

export function deleteGroup(id) {
  run('DELETE FROM agent_group_members WHERE group_id = ?', [id]);
  run('DELETE FROM agent_groups WHERE id = ?', [id]);
  rebuildAgentMap();
  recalcDirections();
  persistNow();
  return listGroups();
}

// Карта «исходный ТП → объединённый ТП». Исходные ФИО в продажах/дебиторке/планах не меняются.
export function rebuildAgentMap() {
  const groups = listGroups();
  const observed = all(`
    SELECT agent_key, agent_raw, cnt FROM (
      SELECT agent_key, agent_raw, COUNT(*) AS cnt FROM sales GROUP BY agent_key, agent_raw
      UNION ALL SELECT agent_key, agent_raw, COUNT(*) AS cnt FROM debt GROUP BY agent_key, agent_raw
      UNION ALL SELECT agent_key, agent_raw, COUNT(*) AS cnt FROM plans GROUP BY agent_key, agent_raw
    ) ORDER BY cnt DESC
  `);
  const displayByKey = new Map();
  for (const o of observed) {
    if (!o.agent_key) continue;
    if (!displayByKey.has(o.agent_key)) displayByKey.set(o.agent_key, cleanText(o.agent_raw));
  }

  const exactMember = new Map(); // memberKey → group name
  const memberKeys = []; // {key, group}
  const groupNameKeys = new Map();
  for (const g of groups) {
    groupNameKeys.set(normKey(g.name), g.name);
    for (const m of g.members) {
      const mk = normKey(m);
      if (!mk) continue;
      exactMember.set(mk, g.name);
      memberKeys.push({ key: mk, group: g.name });
    }
  }
  memberKeys.sort((a, b) => b.key.length - a.key.length);

  const resolve = (key) => {
    if (!key) return '';
    if (groupNameKeys.has(key)) return groupNameKeys.get(key);
    if (exactMember.has(key)) return exactMember.get(key);
    // ФИО с отчеством или сокращённое: «Журба Ирина» ↔ «Журба Ирина Александровна»
    for (const m of memberKeys) {
      if (key.startsWith(`${m.key} `) || m.key.startsWith(`${key} `)) return m.group;
    }
    return displayByKey.get(key) || key;
  };

  const map = new Map();
  for (const key of displayByKey.keys()) map.set(key, resolve(key));
  for (const m of memberKeys) if (!map.has(m.key)) map.set(m.key, m.group);
  for (const [k, name] of groupNameKeys) map.set(k, name);

  tx(() => {
    run('DELETE FROM agent_map');
    const stmt = db.prepare('INSERT OR REPLACE INTO agent_map (agent_key, effective) VALUES (?, ?)');
    try {
      for (const [k, v] of map) stmt.run([k, v]);
    } finally {
      stmt.free();
    }
  });
  return map;
}

export function effectiveAgents() {
  const rows = all(`
    SELECT effective AS name FROM agent_map
    UNION SELECT name FROM agent_groups
    UNION SELECT COALESCE(m.effective, p.agent_raw) AS name FROM plans p LEFT JOIN agent_map m ON m.agent_key = p.agent_key
  `);
  const names = [...new Set(rows.map((r) => r.name).filter(Boolean))];
  names.sort((a, b) => a.localeCompare(b, 'ru'));
  return names;
}

export function resolveEffective(agentName) {
  const key = normKey(agentName);
  const row = get('SELECT effective FROM agent_map WHERE agent_key = ?', [key]);
  if (row) return row.effective;
  const groups = listGroups();
  for (const g of groups) if (normKey(g.name) === key) return g.name;
  for (const g of groups) {
    for (const m of g.members) {
      const mk = normKey(m);
      if (mk && (key.startsWith(`${mk} `) || mk.startsWith(`${key} `))) return g.name;
    }
  }
  return cleanText(agentName);
}

export function effectiveAgentsFor(rawAgent) {
  return resolveEffective(rawAgent);
}

// ---------------------------------------------------------------- направления

export function listRules() {
  return all('SELECT id, direction, pattern, priority FROM direction_rules ORDER BY priority ASC, id ASC');
}

export function addRule(direction, pattern, priority = 100) {
  const p = cleanText(pattern);
  if (!p) throw new Error('Укажите слово или часть наименования товара.');
  const id = insert('INSERT INTO direction_rules (direction, pattern, priority) VALUES (?, ?, ?)', [direction, p, Number(priority) || 100]);
  recalcDirections();
  persistNow();
  return id;
}

export function updateRule(id, direction, pattern, priority) {
  const p = cleanText(pattern);
  if (!p) throw new Error('Укажите слово или часть наименования товара.');
  run('UPDATE direction_rules SET direction = ?, pattern = ?, priority = ? WHERE id = ?', [direction, p, Number(priority) || 100, id]);
  recalcDirections();
  persistNow();
}

export function deleteRule(id) {
  run('DELETE FROM direction_rules WHERE id = ?', [id]);
  recalcDirections();
  persistNow();
}

export function directionForProduct(productKey) {
  const rules = listRules();
  for (const r of rules) {
    const pk = normKey(r.pattern);
    if (pk && productKey.includes(pk)) return r.direction;
  }
  return DEFAULT_DIRECTION;
}

// Пересчёт направлений по всем продажам (правила перебираются от низкого приоритета к высокому).
export function recalcDirections() {
  const rules = listRules().sort((a, b) => b.priority - a.priority || b.id - a.id);
  tx(() => {
    run(`UPDATE sales SET direction = ?`, [DEFAULT_DIRECTION]);
    for (const r of rules) {
      const pk = normKey(r.pattern);
      if (!pk) continue;
      run('UPDATE sales SET direction = ? WHERE instr(product_key, ?) > 0', [r.direction, pk]);
    }
  });
}

// ---------------------------------------------------------------- прочее

export function getSetting(key, def = null) {
  const row = get('SELECT value FROM settings WHERE key = ?', [key]);
  return row ? row.value : def;
}

export function setSetting(key, value) {
  run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [key, String(value)]);
  persistNow();
}
