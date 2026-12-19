// API-тесты SV Control: импорт Excel 1С, объединение ТП, планы, дебиторка, отчёты.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initDb } from '../db.js';
import { createApp } from '../app.js';
import { makeSalesXlsx, makeDebtXlsx, makePlansXlsx, makeSalesLongXlsx } from './fixtures.js';

let server, base, tmpDir;

async function upload(kind, buffer, filename, extra = {}) {
  const fd = new FormData();
  fd.append('file', new Blob([buffer]), filename);
  for (const [k, v] of Object.entries(extra)) fd.append(k, v);
  const r = await fetch(`${base}/api/import/${kind}`, { method: 'POST', body: fd });
  const j = await r.json();
  return { status: r.status, json: j };
}

async function api(method, url, body) {
  const r = await fetch(base + url, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, json: await r.json() };
}

test.before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sv-control-test-'));
  await initDb({ file: path.join(tmpDir, 'test.sqlite'), persist: false });
  const app = createApp();
  server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => {
  server?.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('health отвечает', async () => {
  const { status, json } = await api('GET', '/api/health');
  assert.equal(status, 200);
  assert.equal(json.ok, true);
});

test('импорт продаж 1С: объединённые ячейки и служебные строки', async () => {
  const buf = await makeSalesXlsx();
  const { status, json } = await upload('sales', buf, 'Продажи Декабрь.xlsx');
  assert.equal(status, 200, JSON.stringify(json));
  assert.equal(json.ok, true);
  const res = json.result;
  assert.equal(res.info.mode, 'wide');
  assert.equal(res.info.headerRow, 5);
  assert.ok(res.info.mergedCells >= 3, 'объединённые ячейки должны быть раскрыты');
  // 6 строк данных: Изюмская(1) + Лесечко(2 через merged A7:A8) + Журба(1) + Нестеренко(1), даты 01.12 и 02.12
  assert.ok(res.rows >= 7, `rows=${res.rows}`);
  assert.ok(res.skipped >= 2, 'служебные строки и «Итого» пропущены');

  const state = (await api('GET', '/api/state')).json;
  assert.ok(state.counts.sales >= 7);
  assert.ok(state.periods.includes('2025-12'));
});

test('объединение ТП суммирует продажи, исходные ответственные сохранены', async () => {
  const { json } = await api('GET', '/api/dashboard?period=2025-12');
  const cards = json.cards;
  const iz = cards.find((c) => c.agent === 'Изюмская Юлия + Лесечко Оксана');
  const zh = cards.find((c) => c.agent === 'Журба Ирина + Нестеренко Оксана');
  assert.ok(iz, 'есть объединённая карточка Изюмской и Лесечко');
  assert.ok(zh, 'есть объединённая карточка Журбы и Нестеренко');
  // Изюмская: сыр 100000-5000 + 20000 = 115000; Лесечко: рыба 50000 + арай 30000 (в вес); итого в тенге = 115000 + 80000 + прочее 0
  // (Арай продажи 30000 в деньги не входят; Арай — в кг = 100 + 150 = 250)
  assert.equal(iz.fact.cheese, 115000);
  assert.equal(iz.fact.fish, 80000);
  assert.equal(iz.fact.total, 195000);
  assert.equal(iz.fact.arai, 250);
  // Журба 40000 + Нестеренко 25000+5000 = 70000 (прочее)
  assert.equal(zh.fact.other, 70000);
  assert.equal(zh.fact.total, 70000);

  const report = (await api('GET', '/api/reports/sales-agent?period=2025-12')).json;
  const row = report.rows.find((r) => r.agent === 'Изюмская Юлия + Лесечко Оксана');
  const rawNames = row.sources.map((s) => s.rawAgent).sort();
  assert.deepEqual(rawNames, ['Изюмская Юлия Владимировна', 'Лесечко Оксана Николаевна'].sort());
});

test('импорт планов и ручное изменение плана пересчитывает выполнение %', async () => {
  const buf = await makePlansXlsx();
  const { status, json } = await upload('plans', buf, 'Продажи Декабрь.xlsx');
  assert.equal(status, 200, JSON.stringify(json));
  assert.ok(json.result.rows >= 10);
  // Период определён из имени файла: Декабрь → 2025-12 (текущий год в тесте может отличаться) — проверяем план по полученному периоду
  const period = json.result.period;
  const plans = (await api('GET', `/api/plans?period=${period}`)).json;
  const iz = plans.rows.find((r) => r.agent === 'Изюмская Юлия + Лесечко Оксана');
  assert.ok(iz);
  assert.equal(iz.items.arai, 800);
  assert.equal(iz.items.cheese, 500000);
  assert.equal(iz.items.fish, 150000);
  assert.equal(iz.items.other, 70000);
  assert.equal(iz.sources.length, 2);

  // Изменение плана вручную
  const upd = await api('PUT', `/api/plans/${period}`, {
    items: [{ agent: 'Изюмская Юлия + Лесечко Оксана', direction: 'cheese', amount: 100000 }],
  });
  assert.equal(upd.status, 200, JSON.stringify(upd.json));
  const iz2 = upd.json.rows.find((r) => r.agent === 'Изюмская Юлия + Лесечко Оксана');
  assert.equal(iz2.items.cheese, 100000, 'ручной план заменяет импортированный');
  assert.equal(iz2.items.fish, 150000, 'остальные направления не тронуты');

  // Просмотр выполнения % (для периода с продажами — 2025-12)
  const up2 = await api('PUT', '/api/plans/2025-12', {
    items: [{ agent: 'Изюмская Юлия + Лесечко Оксана', direction: 'cheese', amount: 230000 }],
  });
  assert.equal(up2.status, 200);
  const dash = (await api('GET', '/api/dashboard?period=2025-12')).json;
  const card = dash.cards.find((c) => c.agent === 'Изюмская Юлия + Лесечко Оксана');
  assert.equal(card.plan.cheese, 230000);
  // выполнение сыра = 115000 / 230000 = 50%
  assert.equal(card.exec.cheese, 50);
  // итоговый план в тенге = 230000 + (для 2025-12 плана fish может быть 0 или 150000 в зависимости от года периода)
  assert.ok(card.exec.total != null);
});

test('дебиторка: импорт, сумма по объединённому ТП, просрочка', async () => {
  const buf = await makeDebtXlsx();
  const { status, json } = await upload('debt', buf, 'Дебиторка.xlsx');
  assert.equal(status, 200, JSON.stringify(json));
  assert.equal(json.result.rows, 4);
  assert.equal(json.result.skipped, 1, 'строка «Итого» пропущена');

  const sum = (await api('GET', '/api/debt/summary')).json;
  assert.equal(sum.totals.debt, 205000);
  assert.equal(sum.totals.overdue, 140000);
  const iz = sum.agents.find((a) => a.agent === 'Изюмская Юлия + Лесечко Оксана');
  assert.equal(iz.debt, 150000, '100000 + 50000 объединены');
  assert.equal(iz.clients, 2);
  assert.equal(iz.overdue, 100000);

  const byClient = (await api('GET', '/api/debt/by-client')).json;
  assert.ok(byClient.rows.some((r) => r.client === 'Магазин №1' && r.debt === 100000));
  const overdue = (await api('GET', '/api/debt/overdue')).json;
  assert.equal(overdue.rows.length, 2);
  assert.ok(overdue.rows.every((r) => r.days > 30));

  const card = (await api('GET', `/api/agents/${encodeURIComponent('Изюмская Юлия + Лесечко Оксана')}/card?period=2025-12`)).json;
  assert.equal(card.summary.debt.total, 150000);
  assert.equal(card.debtByClient.length, 2);
  assert.ok(card.rawAgents.length === 2, 'сохранена история исходных ответственных');
});

test('все 9 отчётов и недельная динамика возвращают данные', async () => {
  const names = ['sales-dept', 'sales-agent', 'sales-client', 'sales-product', 'plan-fact', 'months', 'lost-clients', 'declining-clients'];
  for (const name of names) {
    const { status, json } = await api('GET', `/api/reports/${name}?period=2025-12`);
    assert.equal(status, 200, `${name}: ${JSON.stringify(json)}`);
    assert.ok(json && (json.rows || json.byDirection), `${name}: пустой ответ`);
  }
  const weekly = (await api('GET', '/api/reports/weekly?period=2025-12')).json;
  assert.equal(weekly.period.period, '2025-12');
  assert.ok(weekly.rows.weeks.length >= 4);
  const weekSum = weekly.rows.weeks.reduce((s, w) => s + w.total, 0);
  assert.ok(weekSum > 0);
  assert.ok(weekly.rows.weeks.some((w) => w.net > 0));
});

test('«Требует внимания»: ТП ниже плана, просроченная дебиторка, потерянные клиенты', async () => {
  const dash = (await api('GET', '/api/dashboard?period=2025-12')).json;
  assert.ok(Array.isArray(dash.attention));
  // План Изюмской+Лесечко = 230000+150000+70000 = 450000, факт 195000 → ниже плана
  assert.ok(dash.attention.some((a) => a.type === 'below_plan' && /Изюмская/.test(a.agent)));
  assert.equal(dash.dept.plan.cheese, 230000);
  assert.equal(dash.dept.fact.cheese, 115000);
  assert.equal(dash.dept.exec.cheese, 50);
});

test('длинный формат продаж (столбец «Дата») поддерживается', async () => {
  const buf = await makeSalesLongXlsx();
  const { status, json } = await upload('sales', buf, 'Продажи Ноябрь.xlsx');
  assert.equal(status, 200, JSON.stringify(json));
  assert.equal(json.result.info.mode, 'long');
  assert.equal(json.result.rows, 2);
  const report = (await api('GET', '/api/reports/sales-product?period=2025-11')).json;
  assert.ok(report.rows.some((r) => /Сыр Гауда/.test(r.product) && r.net === 100000));
});

test('настройка «Объединение ТП»: создание и удаление группы', async () => {
  const groups = (await api('GET', '/api/groups')).json.groups;
  assert.ok(groups.some((g) => g.name === 'Изюмская Юлия + Лесечко Оксана'));
  assert.equal(groups.find((g) => g.name === 'Изюмская Юлия + Лесечко Оксана').members.length, 2);

  const created = await api('POST', '/api/groups', {
    name: 'Тестовая группа',
    members: ['Гридунова Наталья Викторовна', 'Койбагорова Гульбану Тохтаровна'],
  });
  assert.equal(created.status, 200, JSON.stringify(created.json));
  const agents = (await api('GET', '/api/agents')).json.agents.map((a) => a.name);
  assert.ok(agents.includes('Тестовая группа'));

  const clash = await api('POST', '/api/groups', {
    name: 'Конфликт',
    members: ['Гридунова Наталья Викторовна', 'Кто-то ещё'],
  });
  assert.equal(clash.status, 400, 'участник не может входить в две группы');

  const id = created.json.id;
  const del = await api('DELETE', `/api/groups/${id}`);
  assert.equal(del.status, 200);
  const agents2 = (await api('GET', '/api/agents')).json.agents.map((a) => a.name);
  assert.ok(!agents2.includes('Тестовая группа'));
});

test('правила направлений: товар переносится в другое направление', async () => {
  const rules = (await api('GET', '/api/rules')).json.rules;
  const added = await api('POST', '/api/rules', { direction: 'fish', pattern: 'майонез', priority: 50 });
  assert.equal(added.status, 200, JSON.stringify(added.json));
  const dash = (await api('GET', '/api/dashboard?period=2025-12')).json;
  const zh = dash.cards.find((c) => c.agent === 'Журба Ирина + Нестеренко Оксана');
  assert.equal(zh.fact.fish, 30000, 'майонез ушёл в рыбу');
  assert.equal(zh.fact.other, 40000);
  const newRule = added.json.rules.find((r) => r.pattern === 'майонез');
  await api('DELETE', `/api/rules/${newRule.id}`);
  const dash2 = (await api('GET', '/api/dashboard?period=2025-12')).json;
  const zh2 = dash2.cards.find((c) => c.agent === 'Журба Ирина + Нестеренко Оксана');
  assert.equal(zh2.fact.other, 70000);
  assert.ok(rules.length >= 3);
});

test('удаление импорта продаж удаляет его строки', async () => {
  const state = (await api('GET', '/api/state')).json;
  const imp = state.imports.find((i) => i.kind === 'sales' && /Ноябрь/.test(i.filename));
  assert.ok(imp);
  const before = (await api('GET', '/api/reports/sales-product?period=2025-11')).json;
  assert.ok(before.rows.length > 0);
  const del = await api('DELETE', `/api/imports/${imp.id}`);
  assert.equal(del.status, 200);
  const after = (await api('GET', '/api/reports/sales-product?period=2025-11')).json;
  assert.equal(after.rows.length, 0);
});

test('ошибки импорта: пустой файл и .xls дают понятное сообщение', async () => {
  const bad = await upload('sales', Buffer.from('not excel'), 'bad.xlsx');
  assert.equal(bad.status, 400);
  assert.ok(bad.json.error);
  const xls = await upload('sales', Buffer.from('xxx'), 'old.xls');
  assert.equal(xls.status, 400);
  assert.ok(/xlsx/i.test(xls.json.error));
});
