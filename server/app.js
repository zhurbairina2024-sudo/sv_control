// HTTP API SV Control: импорт 1С Excel, аналитика, отчёты, дебиторка, настройки (ТП, планы, направления).

import express from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as db from './db.js';
import * as an from './analytics.js';
import { importSales, importDebt, importPlans, deleteImport, savePlanItems } from './importers.js';
import { cleanText, currentPeriod, detectPeriod, normKey } from './text.js';
import { DIRECTIONS } from './constants.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

// Браузер передаёт имя файла в UTF-8, multer декодирует как latin1 — восстанавливаем.
function fixFileName(name) {
  try {
    const s = String(name || 'file.xlsx');
    if (/[ÐÑ]/.test(s)) {
      const decoded = Buffer.from(s, 'latin1').toString('utf8');
      if (!decoded.includes('\ufffd')) return decoded;
    }
    return s;
  } catch {
    return String(name || 'file.xlsx');
  }
}

function wrap(fn) {
  return async (req, res) => {
    try {
      await fn(req, res);
    } catch (e) {
      const status = e && e.status ? e.status : 400;
      res.status(status).json({ error: e && e.message ? e.message : String(e) });
    }
  };
}

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 40 * 1024 * 1024 } });

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '8mb' }));

  app.get('/api/health', wrap(async (req, res) => {
    res.json({ ok: true, app: 'SV Control', time: new Date().toISOString() });
  }));

  app.get('/api/state', wrap(async (req, res) => {
    const imports = db.all('SELECT id, kind, filename, rows, skipped, period, info, created_at FROM imports ORDER BY id DESC LIMIT 200')
      .map((r) => ({ ...r, info: safeJson(r.info) }));
    const counts = {
      sales: db.get('SELECT COUNT(*) AS c FROM sales').c,
      debt: db.get('SELECT COUNT(*) AS c FROM debt').c,
      plans: db.get('SELECT COUNT(*) AS c FROM plans').c,
      clients: db.get('SELECT COUNT(*) AS c FROM clients').c,
      products: db.get('SELECT COUNT(*) AS c FROM products').c,
    };
    const periods = an.listPeriods();
    const salesBounds = db.get('SELECT MIN(date) AS min_date, MAX(date) AS max_date FROM sales');
    res.json({
      periods,
      defaultPeriod: periods.length ? periods[periods.length - 1] : currentPeriod(),
      groups: db.listGroups(),
      rules: db.listRules(),
      directions: DIRECTIONS,
      imports,
      counts,
      salesBounds,
      today: currentPeriod(),
    });
  }));

  app.get('/api/agents', wrap(async (req, res) => {
    res.json({ agents: db.effectiveAgents().map((name) => ({ name })) });
  }));

  // Исходные ФИО из 1С (до объединения) — для настройки «Объединение ТП».
  app.get('/api/agents/raw', wrap(async (req, res) => {
    const rows = db.all(`
      SELECT name FROM (
        SELECT agent_raw AS name FROM sales
        UNION SELECT agent_raw AS name FROM debt
        UNION SELECT agent_raw AS name FROM plans
        UNION SELECT agent_name AS name FROM agent_group_members
      ) ORDER BY name COLLATE NOCASE`);
    res.json({ agents: rows.map((r) => r.name).filter(Boolean) });
  }));

  // ------------------------------------------------------------- импорт Excel
  for (const kind of ['sales', 'debt', 'plans']) {
    app.post(`/api/import/${kind}`, upload.single('file'), wrap(async (req, res) => {
      if (!req.file || !req.file.buffer || !req.file.buffer.length) {
        const err = new Error('Файл не выбран');
        err.status = 400;
        throw err;
      }
      const filename = fixFileName(req.file.originalname);
      if (/\.xls$/i.test(filename)) {
        const err = new Error('Формат .xls (старый Excel) не поддерживается. Пересохраните файл из 1С как .xlsx или .xlsm.');
        err.status = 400;
        throw err;
      }
      let result;
      if (kind === 'sales') result = await importSales(req.file.buffer, filename);
      else if (kind === 'debt') result = await importDebt(req.file.buffer, filename);
      else {
        const period = /^\d{4}-\d{2}$/.test(String(req.body && req.body.period || ''))
          ? req.body.period
          : (detectPeriod(filename) || currentPeriod());
        result = await importPlans(req.file.buffer, filename, period);
      }
      res.json({ ok: true, kind, result });
    }));
  }

  app.delete('/api/imports/:id', wrap(async (req, res) => {
    const result = deleteImport(Number(req.params.id));
    res.json({ ok: true, result });
  }));

  // ------------------------------------------------------------------- дашборд
  app.get('/api/dashboard', wrap(async (req, res) => {
    res.json(an.getDashboard(req.query.period));
  }));

  app.get('/api/periods', wrap(async (req, res) => {
    res.json({ periods: an.listPeriods(), defaultPeriod: an.resolvePeriod(req.query.period).period });
  }));

  // --------------------------------------------------------------- карточка ТП
  app.get('/api/agents/:name/card', wrap(async (req, res) => {
    res.json(an.getAgentCard(decodeURIComponent(req.params.name), req.query.period));
  }));

  // --------------------------------------------------------------------- планы
  function planMatrix(periodParam) {
    const P = an.resolvePeriod(periodParam);
    const raw = db.all(`
      SELECT p.agent_key, p.agent_raw, p.direction, p.amount, p.source, p.updated_at,
        COALESCE(m.effective, p.agent_raw) AS effective
      FROM plans p LEFT JOIN agent_map m ON m.agent_key = p.agent_key
      WHERE p.period = ?`, [P.period]);
    const map = new Map();
    const ensure = (agent) => {
      if (!map.has(agent)) {
        const items = {};
        for (const d of DIRECTIONS) items[d.key] = 0;
        map.set(agent, { agent, items, sources: [], hasManual: false, hasImport: false });
      }
      return map.get(agent);
    };
    for (const r of raw) {
      const row = ensure(r.effective);
      if (row.items[r.direction] === undefined) row.items[r.direction] = 0;
      row.items[r.direction] = Math.round((row.items[r.direction] + r.amount) * 100) / 100;
      const src = row.sources.find((s) => s.rawAgent === r.agent_raw);
      if (src) {
        src.amounts[r.direction] = (src.amounts[r.direction] || 0) + r.amount;
        src.sources.add ? null : null;
        if (!src.sources.includes(r.source)) src.sources.push(r.source);
      } else {
        const amounts = {};
        amounts[r.direction] = r.amount;
        row.sources.push({ rawAgent: r.agent_raw, amounts, sources: [r.source] });
      }
      if (r.source === 'manual') row.hasManual = true;
      if (r.source !== 'manual') row.hasImport = true;
    }
    // ТП, присутствующие в продажах периода, но без плана
    const salesAgents = db.all(`
      SELECT DISTINCT COALESCE(m.effective, s.agent_raw) AS effective
      FROM sales s LEFT JOIN agent_map m ON m.agent_key = s.agent_key
      WHERE s.date >= ? AND s.date <= ?`, [P.winStart, P.winEnd]);
    for (const r of salesAgents) ensure(r.effective);
    for (const a of db.effectiveAgents()) ensure(a.name || a);
    return {
      period: P,
      directions: DIRECTIONS.map((d) => ({ key: d.key, label: d.label, unit: d.unit, unitLabel: d.unitLabel, planLabel: d.planLabel })),
      rows: [...map.values()].sort((a, b) => a.agent.localeCompare(b.agent, 'ru')),
    };
  }

  app.get('/api/plans', wrap(async (req, res) => {
    res.json(planMatrix(req.query.period));
  }));

  app.put('/api/plans/:period', wrap(async (req, res) => {
    const period = String(req.params.period || '');
    if (!/^\d{4}-\d{2}$/.test(period)) {
      const err = new Error('Период плана должен быть в формате ГГГГ-ММ');
      err.status = 400;
      throw err;
    }
    const items = Array.isArray(req.body && req.body.items) ? req.body.items : [];
    const result = savePlanItems(period, items);
    res.json({ ok: true, result, ...planMatrix(period) });
  }));

  // ----------------------------------------------------------------- дебиторка
  app.get('/api/debt/summary', wrap(async (req, res) => {
    res.json(an.getDebtSummary(req.query.period));
  }));
  app.get('/api/debt/by-agent', wrap(async (req, res) => {
    res.json({ rows: an.getDebtByAgent({ agent: req.query.agent }) });
  }));
  app.get('/api/debt/by-client', wrap(async (req, res) => {
    res.json({ rows: an.getDebtByClient({ agent: req.query.agent }) });
  }));
  app.get('/api/debt/overdue', wrap(async (req, res) => {
    res.json({ rows: an.getDebtOverdue({ agent: req.query.agent }) });
  }));
  app.get('/api/debt/rows', wrap(async (req, res) => {
    res.json({ rows: an.getDebtRows({ agent: req.query.agent, client: req.query.client }) });
  }));

  // -------------------------------------------------------------------- отчёты
  const REPORTS = {
    'sales-dept': (p) => an.reportSalesDept(p),
    'sales-agent': (p) => an.reportSalesByAgent(p),
    'sales-client': (p) => an.reportSalesByClient(p, { agent: null }),
    'sales-product': (p) => an.reportSalesByProduct(p, { direction: null }),
    'plan-fact': (p) => an.reportPlanFact(p),
    'weekly': (p) => { const w = an.getWeekly(p); return { period: w.period, rows: w }; },
    'months': (p) => an.reportMonthComparison(p),
    'lost-clients': (p) => an.reportLostClients(p),
    'declining-clients': (p) => an.reportDecliningClients(p),
  };

  app.get('/api/reports/:name', wrap(async (req, res) => {
    const fn = REPORTS[req.params.name];
    if (!fn) {
      const err = new Error('Неизвестный отчёт');
      err.status = 404;
      throw err;
    }
    res.json(fn(req.query.period));
  }));

  app.get('/api/catalog', wrap(async (req, res) => {
    res.json(an.getCatalog());
  }));

  // ------------------------------------------------------- настройки: группы ТП
  app.get('/api/groups', wrap(async (req, res) => {
    res.json({ groups: db.listGroups() });
  }));

  app.post('/api/groups', wrap(async (req, res) => {
    const { name, members } = req.body || {};
    const cleanMembers = (Array.isArray(members) ? members : []).map(cleanText).filter(Boolean);
    if (!cleanText(name)) throw new Error('Укажите название объединённого ТП');
    if (cleanMembers.length < 2) throw new Error('Для объединения укажите минимум двух ТП');
    const groups = db.listGroups();
    if (groups.some((g) => normKey(g.name) === normKey(name))) throw new Error('Такое объединение уже существует');
    const used = new Set();
    for (const g of groups) for (const m of g.members || []) used.add(normKey(m));
    const clash = cleanMembers.filter((m) => used.has(normKey(m)));
    if (clash.length) throw new Error(`Эти ТП уже входят в другое объединение: ${clash.join(', ')}`);
    const id = db.saveGroup(null, cleanText(name), cleanMembers);
    res.json({ ok: true, id, groups: db.listGroups() });
  }));

  app.put('/api/groups/:id', wrap(async (req, res) => {
    const id = Number(req.params.id);
    const { name, members } = req.body || {};
    const cleanMembers = (Array.isArray(members) ? members : []).map(cleanText).filter(Boolean);
    if (!cleanText(name)) throw new Error('Укажите название объединённого ТП');
    if (cleanMembers.length < 2) throw new Error('Для объединения укажите минимум двух ТП');
    const groups = db.listGroups().filter((g) => g.id !== id);
    if (groups.some((g) => normKey(g.name) === normKey(name))) throw new Error('Такое объединение уже существует');
    const used = new Set();
    for (const g of groups) for (const m of g.members || []) used.add(normKey(m));
    const clash = cleanMembers.filter((m) => used.has(normKey(m)));
    if (clash.length) throw new Error(`Эти ТП уже входят в другое объединение: ${clash.join(', ')}`);
    db.saveGroup(id, cleanText(name), cleanMembers);
    res.json({ ok: true, id, groups: db.listGroups() });
  }));

  app.delete('/api/groups/:id', wrap(async (req, res) => {
    db.deleteGroup(Number(req.params.id));
    res.json({ ok: true, groups: db.listGroups() });
  }));

  // ------------------------------------------------- настройки: правила направлений
  app.get('/api/rules', wrap(async (req, res) => {
    res.json({ rules: db.listRules() });
  }));

  app.post('/api/rules', wrap(async (req, res) => {
    const { direction, pattern, priority } = req.body || {};
    if (!DIRECTIONS.some((d) => d.key === direction)) throw new Error('Неизвестное направление');
    if (!cleanText(pattern)) throw new Error('Укажите шаблон названия товара');
    db.addRule(direction, cleanText(pattern), Number(priority) || 100);
    db.recalcDirections();
    db.persistNow();
    res.json({ ok: true, rules: db.listRules() });
  }));

  app.put('/api/rules/:id', wrap(async (req, res) => {
    const { direction, pattern, priority } = req.body || {};
    if (!DIRECTIONS.some((d) => d.key === direction)) throw new Error('Неизвестное направление');
    if (!cleanText(pattern)) throw new Error('Укажите шаблон названия товара');
    db.updateRule(Number(req.params.id), direction, cleanText(pattern), Number(priority) || 100);
    db.recalcDirections();
    db.persistNow();
    res.json({ ok: true, rules: db.listRules() });
  }));

  app.delete('/api/rules/:id', wrap(async (req, res) => {
    db.deleteRule(Number(req.params.id));
    db.recalcDirections();
    db.persistNow();
    res.json({ ok: true, rules: db.listRules() });
  }));

  app.post('/api/rules/recalc', wrap(async (req, res) => {
    const changed = db.recalcDirections();
    db.persistNow();
    res.json({ ok: true, changed });
  }));

  // Запасной вариант для импорта без файла — ручное сохранение планов по строкам
  app.post('/api/plans/:period/clear', wrap(async (req, res) => {
    const period = String(req.params.period || '');
    const agent = req.body && req.body.agent ? db.resolveEffective(req.body.agent) : null;
    if (agent) {
      db.run("DELETE FROM plans WHERE period = ? AND COALESCE((SELECT effective FROM agent_map WHERE agent_key = plans.agent_key), agent_raw) = ?", [period, agent]);
    } else {
      db.run('DELETE FROM plans WHERE period = ?', [period]);
    }
    db.persistNow();
    res.json({ ok: true, ...planMatrix(period) });
  }));

  // --------------------------------------------------------------- статика SPA
  const dist = path.join(ROOT, 'dist');
  if (fs.existsSync(path.join(dist, 'index.html'))) {
    app.use(express.static(dist, { index: false, maxAge: '1h' }));
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Не найдено' });
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(dist, 'index.html'));
    });
  } else {
    app.use((req, res) => {
      if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Не найдено' });
      res.status(503).type('text/plain').send('Клиент не собран. Выполните npm run build.');
    });
  }

  app.use((err, req, res, next) => {
    if (err && err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'Файл слишком большой (максимум 40 МБ)' });
    }
    console.error('Ошибка запроса:', err);
    res.status(500).json({ error: err && err.message ? err.message : 'Внутренняя ошибка' });
  });

  return app;
}

function safeJson(s) {
  if (!s) return null;
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
}
