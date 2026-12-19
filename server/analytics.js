// Аналитика SV Control: агрегации по объединённым ТП, план/факт, клиенты, дебиторка, отчёты, дашборд.
// Деньги — тенге, вес — кг. «Итог по направлениям в тенге» = Сыр + Рыба + Прочее (Арай планово и фактически — в кг).

import * as db from './db.js';
import {
  DIRECTIONS, DIRECTION_BY_KEY, DEBT_OVERDUE_DAYS, DECLINE_THRESHOLD, ASSORTMENT_DROP_THRESHOLD,
} from './constants.js';
import { currentPeriod, shiftMonth, monthRange, todayISO, weekStart, dateToRu, daysBetween } from './text.js';

const DEBT_GROWTH_THRESHOLD = 0.1;

function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
function execPct(plan, fact) {
  const p = Number(plan) || 0;
  if (p <= 0) return null;
  return round2(((Number(fact) || 0) / p) * 100);
}
function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function dateLabel(iso) { return iso ? dateToRu(iso) : ''; }

// ---------------------------------------------------------------- период

export function resolvePeriod(period) {
  const dr = db.get('SELECT MIN(date) AS min_date, MAX(date) AS max_date, COUNT(*) AS rows FROM sales') || {};
  const dataMin = dr.min_date || null;
  const dataMax = dr.max_date || null;
  let p = /^\d{4}-\d{2}$/.test(String(period || '')) ? String(period) : null;
  if (!p) p = dataMax ? dataMax.slice(0, 7) : currentPeriod();
  const mr = monthRange(p);
  const coversEnd = !!dataMax && dataMax >= mr.end;
  const winEnd = dataMax && dataMax < mr.end ? (dataMax < mr.start ? mr.start : dataMax) : mr.end;
  const isPartial = !coversEnd && !!dataMax && dataMax >= mr.start;
  const days = Math.max(1, Math.round((Date.parse(`${winEnd}T00:00:00Z`) - Date.parse(`${mr.start}T00:00:00Z`)) / 86400000) + 1);
  const prevPeriod = shiftMonth(p, -1);
  const prevRange = monthRange(prevPeriod);
  const prevWinStart = prevRange.start;
  let prevWinEnd = addDays(prevWinStart, days - 1);
  if (prevWinEnd > prevRange.end) prevWinEnd = prevRange.end;
  if (dataMax && dataMax < prevWinEnd && dataMax >= prevWinStart) prevWinEnd = dataMax;
  return {
    period: p, start: mr.start, end: mr.end, winStart: mr.start, winEnd, isPartial,
    prevPeriod, prevStart: prevRange.start, prevEnd: prevRange.end, prevWinStart, prevWinEnd,
    dataMin, dataMax, dataRows: dr.rows || 0, hasSales: (dr.rows || 0) > 0,
  };
}

export function listPeriods() {
  const rows = db.all(`
    SELECT period AS p FROM (SELECT DISTINCT substr(date, 1, 7) AS period FROM sales
    UNION SELECT DISTINCT period FROM plans WHERE period IS NOT NULL) ORDER BY p DESC`);
  return rows.map((r) => r.p).filter(Boolean);
}

// ---------------------------------------------------------------- базовые агрегаты

function factByAgent(start, end) {
  const rows = db.all(`
    SELECT COALESCE(m.effective, s.agent_raw) AS agent,
      SUM(s.sales) AS sales, SUM(s.returns) AS returns, SUM(s.weight) AS weight,
      SUM(CASE WHEN s.direction = 'arai' THEN s.weight ELSE 0 END) AS arai,
      SUM(CASE WHEN s.direction = 'arai' THEN s.sales - s.returns ELSE 0 END) AS arai_net,
      SUM(CASE WHEN s.direction = 'cheese' THEN s.sales - s.returns ELSE 0 END) AS cheese,
      SUM(CASE WHEN s.direction = 'fish' THEN s.sales - s.returns ELSE 0 END) AS fish,
      SUM(CASE WHEN s.direction = 'other' THEN s.sales - s.returns ELSE 0 END) AS other,
      COUNT(DISTINCT s.client_key) AS active_clients,
      COUNT(DISTINCT s.product_key) AS products
    FROM sales s LEFT JOIN agent_map m ON m.agent_key = s.agent_key
    WHERE s.date >= ? AND s.date <= ? GROUP BY 1`, [start, end]);
  const out = new Map();
  for (const r of rows) out.set(r.agent, normFact(r.agent, r));
  return out;
}

function normFact(agent, r) {
  const sales = round2(r?.sales), returns = round2(r?.returns);
  const cheese = round2(r?.cheese), fish = round2(r?.fish), other = round2(r?.other);
  return {
    agent,
    sales, returns, weight: round2(r?.weight),
    net: round2(sales - returns),
    arai: round2(r?.arai),
    araiNet: round2(r?.arai_net),
    cheese, fish, other,
    total: round2(cheese + fish + other),
    activeClients: r?.active_clients || 0,
    products: r?.products || 0,
  };
}

function zeroFact(agent) { return normFact(agent, null); }

function planByAgent(period) {
  const rows = db.all(`
    SELECT COALESCE(m.effective, p.agent_raw) AS agent, p.direction, SUM(p.amount) AS amount
    FROM plans p LEFT JOIN agent_map m ON m.agent_key = p.agent_key
    WHERE p.period = ? GROUP BY 1, 2`, [period]);
  const out = new Map();
  for (const r of rows) {
    const a = out.get(r.agent) || { agent: r.agent, arai: 0, cheese: 0, fish: 0, other: 0 };
    if (r.direction in a) a[r.direction] = round2(a[r.direction] + (r.amount || 0));
    out.set(r.agent, a);
  }
  for (const a of out.values()) a.total = round2(a.cheese + a.fish + a.other);
  return out;
}

function zeroPlan(name) { return { agent: name, arai: 0, cheese: 0, fish: 0, other: 0, total: 0 }; }

function debtByAgent() {
  const rows = db.all(`
    SELECT COALESCE(m.effective, d.agent_raw) AS agent,
      COUNT(*) AS invoices, COUNT(DISTINCT d.client_key) AS clients,
      SUM(d.amount) AS amount, SUM(d.paid) AS paid, SUM(d.debt) AS debt,
      SUM(CASE WHEN d.days > ? THEN d.debt ELSE 0 END) AS overdue,
      MAX(d.days) AS max_days, MIN(d.shipment_date) AS min_date
    FROM debt d LEFT JOIN agent_map m ON m.agent_key = d.agent_key
    GROUP BY 1`, [DEBT_OVERDUE_DAYS]);
  const out = new Map();
  for (const r of rows) {
    out.set(r.agent, {
      agent: r.agent, invoices: r.invoices || 0, clients: r.clients || 0,
      amount: round2(r.amount), paid: round2(r.paid), debt: round2(r.debt),
      overdue: round2(r.overdue), maxDays: r.max_days || 0, minDate: r.min_date || null,
    });
  }
  return out;
}

function debtSnapshotGrowth() {
  const latest = db.get("SELECT id, created_at, filename FROM imports WHERE kind = 'debt' ORDER BY id DESC LIMIT 1");
  const res = { latestId: null, createdAt: null, filename: null, byAgent: new Map(), total: 0, prevTotal: 0, diff: 0, pct: null };
  if (!latest) return res;
  res.latestId = latest.id; res.createdAt = latest.created_at; res.filename = latest.filename;
  const prev = db.get("SELECT id, created_at FROM imports WHERE kind = 'debt' AND id < ? ORDER BY id DESC LIMIT 1", [latest.id]);
  const cur = db.all('SELECT agent, SUM(debt_total) AS total FROM debt_snapshots WHERE import_id = ? GROUP BY agent', [latest.id]);
  const prv = prev ? db.all('SELECT agent, SUM(debt_total) AS total FROM debt_snapshots WHERE import_id = ? GROUP BY agent', [prev.id]) : [];
  const prevMap = new Map(prv.map((r) => [r.agent, round2(r.total)]));
  for (const r of cur) {
    const c = round2(r.total);
    const p = prevMap.get(r.agent) || 0;
    res.byAgent.set(r.agent, { prev: p, cur: c, diff: round2(c - p), pct: p > 0 ? round2(((c - p) / p) * 100) : null });
    res.total = round2(res.total + c);
    res.prevTotal = round2(res.prevTotal + p);
  }
  res.diff = round2(res.total - res.prevTotal);
  res.pct = res.prevTotal > 0 ? round2((res.diff / res.prevTotal) * 100) : null;
  return res;
}

function clientsByAgent(start, end) {
  const rows = db.all(`
    SELECT COALESCE(m.effective, s.agent_raw) AS agent, s.client_key,
      COALESCE(c.name, MAX(s.client_raw)) AS client,
      SUM(s.sales) AS sales, SUM(s.returns) AS returns, SUM(s.weight) AS weight,
      COUNT(DISTINCT s.product_key) AS products
    FROM sales s
    LEFT JOIN agent_map m ON m.agent_key = s.agent_key
    LEFT JOIN clients c ON c.client_key = s.client_key
    WHERE s.date >= ? AND s.date <= ? GROUP BY 1, 2`, [start, end]);
  const out = new Map();
  for (const r of rows) {
    if (!out.has(r.agent)) out.set(r.agent, new Map());
    out.get(r.agent).set(r.client_key, {
      client_key: r.client_key, client: r.client, sales: round2(r.sales), returns: round2(r.returns),
      net: round2(r.sales - r.returns), weight: round2(r.weight), products: r.products || 0,
    });
  }
  return out;
}

function clientsAll(start, end) {
  const rows = db.all(`
    SELECT s.client_key, COALESCE(c.name, MAX(s.client_raw)) AS client,
      SUM(s.sales) AS sales, SUM(s.returns) AS returns, SUM(s.weight) AS weight,
      COUNT(DISTINCT s.product_key) AS products
    FROM sales s LEFT JOIN clients c ON c.client_key = s.client_key
    WHERE s.date >= ? AND s.date <= ? GROUP BY 1`, [start, end]);
  const out = new Map();
  for (const r of rows) {
    out.set(r.client_key, {
      client_key: r.client_key, client: r.client, sales: round2(r.sales), returns: round2(r.returns),
      net: round2(r.sales - r.returns), weight: round2(r.weight), products: r.products || 0,
    });
  }
  return out;
}

function clientLastSale() {
  const rows = db.all(`
    SELECT x.client_key, x.last_date, COALESCE(m.effective, s.agent_raw) AS agent
    FROM (SELECT client_key, MAX(date) AS last_date FROM sales GROUP BY client_key) x
    JOIN sales s ON s.client_key = x.client_key AND s.date = x.last_date
    LEFT JOIN agent_map m ON m.agent_key = s.agent_key
    GROUP BY x.client_key, x.last_date`);
  const out = new Map();
  for (const r of rows) out.set(r.client_key, { lastDate: r.last_date, agent: r.agent });
  return out;
}

function clientsTotalByAgent() {
  const rows = db.all(`
    SELECT agent, COUNT(DISTINCT client_key) AS c FROM (
      SELECT COALESCE(m.effective, s.agent_raw) AS agent, s.client_key
      FROM sales s LEFT JOIN agent_map m ON m.agent_key = s.agent_key
      UNION
      SELECT COALESCE(m.effective, d.agent_raw) AS agent, d.client_key
      FROM debt d LEFT JOIN agent_map m ON m.agent_key = d.agent_key
    ) GROUP BY agent`);
  return new Map(rows.map((r) => [r.agent, r.c || 0]));
}

function allKnownAgents() {
  const set = new Set(db.effectiveAgents());
  return [...set];
}

// Статус клиента ТП по двум окнам одинаковой длины
function classifyClients(curMap, prevMap) {
  const list = [];
  for (const [ck, cur] of curMap) {
    const prev = prevMap.get(ck);
    const hadCur = (cur.sales || 0) > 0 || (cur.net || 0) > 0;
    let status = 'inactive';
    if (hadCur) {
      if (!prev || ((prev.sales || 0) <= 0 && (prev.net || 0) <= 0)) status = 'new';
      else if ((prev.net || 0) > 0 && cur.net < prev.net * (1 - DECLINE_THRESHOLD) && cur.net >= 0) status = 'declining';
      else status = 'active';
    } else if (prev && ((prev.sales || 0) > 0 || (prev.net || 0) > 0)) {
      status = 'lost';
    }
    const assortmentDrop = !!(prev && cur.products > 0 && prev.products >= 3
      && cur.products < prev.products * (1 - ASSORTMENT_DROP_THRESHOLD) && status !== 'lost');
    list.push({
      client_key: ck, client: cur.client, net: cur.net, prevNet: prev ? prev.net : 0,
      sales: cur.sales, prevSales: prev ? prev.sales : 0, weight: cur.weight,
      products: cur.products, prevProducts: prev ? prev.products : 0,
      dropPct: prev && prev.net > 0 ? round2(((prev.net - cur.net) / prev.net) * 100) : null,
      status, assortmentDrop,
    });
  }
  for (const [ck, prev] of prevMap) {
    if (curMap.has(ck)) continue;
    if ((prev.sales || 0) > 0 || (prev.net || 0) > 0) {
      list.push({
        client_key: ck, client: prev.client, net: 0, prevNet: prev.net, sales: 0, prevSales: prev.sales,
        weight: 0, products: 0, prevProducts: prev.products, dropPct: 100, status: 'lost', assortmentDrop: false,
      });
    }
  }
  list.sort((a, b) => (b.prevNet || b.net) - (a.prevNet || a.net));
  return list;
}

// ---------------------------------------------------------------- контекст и сводка по ТП

function buildContext(P) {
  return {
    P,
    fact: factByAgent(P.winStart, P.winEnd),
    prevFact: factByAgent(P.prevWinStart, P.prevWinEnd),
    plans: planByAgent(P.period),
    debt: debtByAgent(),
    snap: debtSnapshotGrowth(),
    curClients: clientsByAgent(P.winStart, P.winEnd),
    prevClients: clientsByAgent(P.prevWinStart, P.prevWinEnd),
    totalClients: clientsTotalByAgent(),
  };
}

function computeAgentSummary(name, ctx) {
  const f = ctx.fact.get(name) || zeroFact(name);
  const pf = ctx.prevFact.get(name) || zeroFact(name);
  const pl = ctx.plans.get(name) || zeroPlan(name);
  const d = ctx.debt.get(name) || { debt: 0, overdue: 0, clients: 0, invoices: 0, amount: 0, paid: 0, maxDays: 0 };
  const growth = ctx.snap.byAgent.get(name) || null;
  const curClients = ctx.curClients.get(name) || new Map();
  const prevClients = ctx.prevClients.get(name) || new Map();
  const clientList = classifyClients(curClients, prevClients);

  const active = clientList.filter((c) => c.status === 'active' || c.status === 'new' || c.status === 'declining').length;
  const lost = clientList.filter((c) => c.status === 'lost');
  const declining = clientList.filter((c) => c.status === 'declining');
  const newClients = clientList.filter((c) => c.status === 'new');
  const assortmentDropClients = clientList.filter((c) => c.assortmentDrop);

  const assortment = {
    cur: f.products, prev: pf.products,
    dropCount: Math.max(0, pf.products - f.products),
    dropPct: pf.products > 0 ? round2(((pf.products - f.products) / pf.products) * 100) : 0,
    isDrop: pf.products >= 3 && f.products < pf.products * (1 - ASSORTMENT_DROP_THRESHOLD),
  };

  return {
    agent: name,
    plan: { ...pl, hasPlan: pl.arai > 0 || pl.cheese > 0 || pl.fish > 0 || pl.other > 0 },
    fact: f,
    prevFact: pf,
    exec: {
      total: execPct(pl.total, f.total),
      arai: execPct(pl.arai, f.arai),
      cheese: execPct(pl.cheese, f.cheese),
      fish: execPct(pl.fish, f.fish),
      other: execPct(pl.other, f.other),
    },
    clients: {
      total: ctx.totalClients.get(name) || 0,
      active,
      lost: lost.length,
      declining: declining.length,
      newCount: newClients.length,
      withSales: curClients.size,
      lostList: lost.slice(0, 10).map((c) => ({ client: c.client, prevNet: c.prevNet, prevSales: c.prevSales })),
      decliningList: declining.slice(0, 10).map((c) => ({ client: c.client, net: c.net, prevNet: c.prevNet, dropPct: c.dropPct })),
      list: clientList,
    },
    debt: {
      total: d.debt, overdue: d.overdue, clients: d.clients, invoices: d.invoices,
      amount: d.amount, paid: d.paid, maxDays: d.maxDays,
      growth,
    },
    assortment,
    assortmentDropClients: assortmentDropClients.slice(0, 10).map((c) => ({ client: c.client, products: c.products, prevProducts: c.prevProducts, dropPct: round2(((c.prevProducts - c.products) / Math.max(1, c.prevProducts)) * 100) })),
    activeClients: f.activeClients,
  };
}

function summariesForAgents(names, ctx) {
  return names.map((n) => computeAgentSummary(n, ctx)).sort((a, b) => b.fact.total - a.fact.total || a.agent.localeCompare(b.agent, 'ru'));
}

function agentNamesFromCtx(ctx) {
  const set = new Set(allKnownAgents());
  for (const k of ctx.fact.keys()) set.add(k);
  for (const k of ctx.prevFact.keys()) set.add(k);
  for (const k of ctx.plans.keys()) set.add(k);
  for (const k of ctx.debt.keys()) set.add(k);
  set.delete('');
  return [...set];
}

// ---------------------------------------------------------------- сводки отдела

function deptTotals(factMap) {
  const tot = zeroFact('Отдел');
  for (const f of factMap.values()) {
    tot.sales = round2(tot.sales + f.sales);
    tot.returns = round2(tot.returns + f.returns);
    tot.weight = round2(tot.weight + f.weight);
    tot.net = round2(tot.net + f.net);
    tot.arai = round2(tot.arai + f.arai);
    tot.araiNet = round2(tot.araiNet + f.araiNet);
    tot.cheese = round2(tot.cheese + f.cheese);
    tot.fish = round2(tot.fish + f.fish);
    tot.other = round2(tot.other + f.other);
    tot.total = round2(tot.total + f.total);
    tot.activeClients += f.activeClients;
  }
  return tot;
}

function deptPlan(planMap) {
  const tot = zeroPlan('Отдел');
  for (const p of planMap.values()) {
    tot.arai = round2(tot.arai + p.arai);
    tot.cheese = round2(tot.cheese + p.cheese);
    tot.fish = round2(tot.fish + p.fish);
    tot.other = round2(tot.other + p.other);
    tot.total = round2(tot.total + p.total);
  }
  tot.hasPlan = tot.arai > 0 || tot.cheese > 0 || tot.fish > 0 || tot.other > 0;
  return tot;
}

// ---------------------------------------------------------------- дашборд

export function getDashboard(period) {
  const P = resolvePeriod(period);
  const ctx = buildContext(P);
  const agents = summariesForAgents(agentNamesFromCtx(ctx), ctx);
  const factTot = deptTotals(ctx.fact);
  const prevTot = deptTotals(ctx.prevFact);
  const planTot = deptPlan(ctx.plans);
  const debtTot = debtByAgent();
  let debtTotal = 0, debtOverdue = 0, debtClients = 0, debtInvoices = 0;
  for (const d of debtTot.values()) {
    debtTotal = round2(debtTotal + d.debt);
    debtOverdue = round2(debtOverdue + d.overdue);
    debtClients += d.clients;
    debtInvoices += d.invoices;
  }
  const clients = { active: 0, lost: 0, declining: 0, newCount: 0 };
  for (const a of agents) {
    clients.active += a.clients.active;
    clients.lost += a.clients.lost;
    clients.declining += a.clients.declining;
    clients.newCount += a.clients.newCount;
  }
  let deptLost = 0, deptDeclining = 0;
  {
    const cur = clientsAll(P.winStart, P.winEnd);
    const prev = clientsAll(P.prevWinStart, P.prevWinEnd);
    const list = classifyClients(cur, prev);
    deptLost = list.filter((c) => c.status === 'lost').length;
    deptDeclining = list.filter((c) => c.status === 'declining').length;
  }

  const attention = buildAttention(agents, P, ctx, debtTotal, debtOverdue);

  return {
    period: P,
    hasData: P.hasSales || agents.length > 0,
    dept: {
      plan: planTot,
      fact: factTot,
      prevFact: prevTot,
      exec: {
        total: execPct(planTot.total, factTot.total),
        arai: execPct(planTot.arai, factTot.arai),
        cheese: execPct(planTot.cheese, factTot.cheese),
        fish: execPct(planTot.fish, factTot.fish),
        other: execPct(planTot.other, factTot.other),
      },
      growthPct: prevTot.total > 0 ? round2(((factTot.total - prevTot.total) / prevTot.total) * 100) : null,
      prevNet: prevTot.net,
      clients,
      deptLost,
      deptDeclining,
    },
    debt: {
      total: debtTotal, overdue: debtOverdue, clients: debtClients, invoices: debtInvoices,
      growth: ctx.snap.diff, growthPct: ctx.snap.pct, hasSnapshot: !!ctx.snap.latestId,
      snapshotAt: ctx.snap.createdAt,
    },
    cards: agents,
    attention,
    weekly: weeklySeries(P.winStart, P.winEnd),
  };
}

function buildAttention(agents, P, ctx, debtTotal, debtOverdue) {
  const items = [];
  // рост дебиторки по отделу и по ТП (сравнение текущего среза с предыдущим снимком)
  if (ctx.snap.latestId && ctx.snap.diff > 0 && (ctx.snap.prevTotal <= 0 || ctx.snap.diff / ctx.snap.prevTotal >= DEBT_GROWTH_THRESHOLD)) {
    items.push({
      type: 'debt_growth', severity: 'high', agent: null,
      title: 'Рост дебиторки по отделу',
      detail: `Дебиторка выросла на ${ctx.snap.diff.toLocaleString('ru-RU')} ₸ (${ctx.snap.pct != null ? `${ctx.snap.pct}%` : 'с нуля'}), текущий долг ${debtTotal.toLocaleString('ru-RU')} ₸, просрочено ${debtOverdue.toLocaleString('ru-RU')} ₸.`,
      value: ctx.snap.diff,
    });
  }
  for (const a of agents) {
    const g = a.debt.growth;
    if (g && g.diff > 0 && (g.prev <= 0 || g.diff / g.prev >= DEBT_GROWTH_THRESHOLD)) {
      items.push({
        type: 'debt_growth', severity: g.pct != null && g.pct >= 30 ? 'high' : 'warn', agent: a.agent,
        title: `${a.agent}: рост дебиторки`,
        detail: `Долг ${g.cur.toLocaleString('ru-RU')} ₸, было ${g.prev.toLocaleString('ru-RU')} ₸ (+${g.diff.toLocaleString('ru-RU')} ₸${g.pct != null ? `, +${g.pct}%` : ''}).`,
        value: g.diff,
      });
    }
    if (a.plan.total > 0 && a.exec.total != null && a.exec.total < 100) {
      items.push({
        type: 'below_plan', severity: a.exec.total < 70 ? 'high' : 'warn', agent: a.agent,
        title: `${a.agent}: ниже плана`,
        detail: `Выполнение ${a.exec.total}% — факт ${a.fact.total.toLocaleString('ru-RU')} ₸ из плана ${a.plan.total.toLocaleString('ru-RU')} ₸ (недостаёт ${Math.max(0, round2(a.plan.total - a.fact.total)).toLocaleString('ru-RU')} ₸).`,
        value: a.exec.total,
      });
    }
    if (a.clients.lost > 0) {
      items.push({
        type: 'no_sales', severity: a.clients.lost >= 3 ? 'high' : 'warn', agent: a.agent,
        title: `${a.agent}: клиенты без продаж`,
        detail: `Не закупали в ${P.period}: ${a.clients.lost} клиент(ов), хотя были продажи в ${P.prevPeriod} (сопоставимый период).`,
        list: a.clients.lostList.map((c) => `${c.client} — ранее ${c.prevNet.toLocaleString('ru-RU')} ₸`),
        value: a.clients.lost,
      });
    }
    if (a.assortment.isDrop) {
      items.push({
        type: 'assortment_drop', severity: a.assortment.dropPct >= 40 ? 'high' : 'warn', agent: a.agent,
        title: `${a.agent}: падение ассортимента`,
        detail: `Товарных позиций: ${a.assortment.cur} против ${a.assortment.prev} в ${P.prevPeriod} (−${a.assortment.dropPct}%).`,
        list: a.assortmentDropClients.map((c) => `${c.client}: ${c.prevProducts} → ${c.products} позиций`),
        value: a.assortment.dropPct,
      });
    }
  }
  const order = { debt_growth: 0, below_plan: 1, no_sales: 2, assortment_drop: 3 };
  items.sort((a, b) => order[a.type] - order[b.type] || (b.severity === 'high' ? 1 : 0) - (a.severity === 'high' ? 1 : 0) || (b.value || 0) - (a.value || 0));
  return items;
}

// ---------------------------------------------------------------- недельная динамика

function weeklySeries(start, end) {
  if (!start || !end || start > end) return [];
  const rows = db.all(`
    SELECT date, direction,
      SUM(sales) AS sales, SUM(returns) AS returns, SUM(weight) AS weight
    FROM sales WHERE date >= ? AND date <= ? GROUP BY date, direction`, [start, end]);
  const byWeek = new Map();
  const firstWs = weekStart(start);
  const lastWs = weekStart(end);
  for (let ws = firstWs; ws <= lastWs; ws = addDays(ws, 7)) {
    const we = addDays(ws, 6);
    const from = ws < start ? start : ws;
    const to = we > end ? end : we;
    byWeek.set(ws, {
      weekStart: ws, weekEnd: we,
      label: `${dateToRu(from)} – ${dateToRu(to)}`,
      net: 0, total: 0, sales: 0, returns: 0, weight: 0, arai: 0, cheese: 0, fish: 0, other: 0, isPartial: from !== ws || to !== we,
    });
  }
  for (const r of rows) {
    const ws = weekStart(r.date);
    const w = byWeek.get(ws);
    if (!w) continue;
    const sales = r.sales || 0;
    const returns = r.returns || 0;
    const net = sales - returns;
    w.sales += sales; w.returns += returns; w.weight += r.weight || 0;
    w.net += net; w.total += net;
    if (r.direction === 'arai') { w.arai += r.weight || 0; }
    else if (r.direction === 'cheese') w.cheese += net;
    else if (r.direction === 'fish') w.fish += net;
    else w.other += net;
  }
  return [...byWeek.values()].map((w) => ({
    ...w, net: round2(w.net), total: round2(w.total), sales: round2(w.sales), returns: round2(w.returns),
    weight: round2(w.weight), arai: round2(w.arai), cheese: round2(w.cheese), fish: round2(w.fish), other: round2(w.other),
  }));
}

export function getWeekly(period) {
  const P = resolvePeriod(period);
  if (!P.hasSales) return { period: P, weeks: [] };
  let start = P.start;
  let end = P.end;
  if (String(period) === 'all') {
    const minStart = addDays(P.dataMax, -7 * 11 + 1);
    start = P.dataMin && P.dataMin > minStart ? P.dataMin : minStart;
    end = P.dataMax;
  }
  const weeks = weeklySeries(start, end);
  return { period: P, weeks };
}

// ---------------------------------------------------------------- отчёты

export function reportSalesDept(period) {
  const P = resolvePeriod(period);
  const ctx = buildContext(P);
  const agents = summariesForAgents(agentNamesFromCtx(ctx), ctx);
  const fact = deptTotals(ctx.fact);
  const prev = deptTotals(ctx.prevFact);
  const plan = deptPlan(ctx.plans);
  const rows = agents.map((a) => ({
    agent: a.agent, sales: a.fact.sales, returns: a.fact.returns, net: a.fact.net,
    weight: a.fact.weight, arai: a.fact.arai, cheese: a.fact.cheese, fish: a.fact.fish, other: a.fact.other,
    total: a.fact.total, share: fact.total > 0 ? round2((a.fact.total / fact.total) * 100) : null,
    prevTotal: a.prevFact.total, growthPct: a.prevFact.total > 0 ? round2(((a.fact.total - a.prevFact.total) / a.prevFact.total) * 100) : null,
  }));
  return {
    period: P, totals: { fact, prev, plan, exec: execPct(plan.total, fact.total), growthPct: prev.total > 0 ? round2(((fact.total - prev.total) / prev.total) * 100) : null },
    byDirection: DIRECTIONS.map((d) => ({
      key: d.key, label: d.label, unit: d.unit, unitLabel: d.unitLabel,
      plan: plan[d.key], fact: fact[d.key], exec: execPct(plan[d.key], fact[d.key]),
    })),
    rows,
  };
}

export function reportSalesByAgent(period) {
  const P = resolvePeriod(period);
  const ctx = buildContext(P);
  const agents = summariesForAgents(agentNamesFromCtx(ctx), ctx);
  const raw = db.all(`
    SELECT s.agent_raw AS raw_agent, COALESCE(m.effective, s.agent_raw) AS agent,
      SUM(s.sales - s.returns) AS net, SUM(s.weight) AS weight, COUNT(*) AS rows
    FROM sales s LEFT JOIN agent_map m ON m.agent_key = s.agent_key
    WHERE s.date >= ? AND s.date <= ?
    GROUP BY 1, 2 ORDER BY net DESC`, [P.winStart, P.winEnd]);
  const rawByAgent = new Map();
  for (const r of raw) {
    if (!rawByAgent.has(r.agent)) rawByAgent.set(r.agent, []);
    rawByAgent.get(r.agent).push({ rawAgent: r.raw_agent, net: round2(r.net), weight: round2(r.weight), rows: r.rows });
  }
  return {
    period: P,
    rows: agents.map((a) => ({
      agent: a.agent, plan: a.plan, fact: a.fact, exec: a.exec,
      share: null, sources: rawByAgent.get(a.agent) || [],
      prevTotal: a.prevFact.total,
    })),
    rawRows: raw.map((r) => ({ rawAgent: r.raw_agent, agent: r.agent, net: round2(r.net), weight: round2(r.weight), rows: r.rows })),
  };
}

export function reportSalesByClient(period, opts = {}) {
  const P = resolvePeriod(period);
  const agentFilter = opts.agent ? db.resolveEffective(opts.agent) : null;
  const byAgent = clientsByAgent(P.winStart, P.winEnd);
  const merged = new Map();
  let total = 0;
  const allRows = [];
  for (const [agent, map] of byAgent) {
    for (const c of map.values()) {
      const row = { client_key: c.client_key, client: c.client, agents: [agent], net: c.net, sales: c.sales, returns: c.returns, weight: c.weight, products: c.products };
      allRows.push(row);
    }
  }
  for (const r of allRows) {
    total += r.net;
    const ex = merged.get(r.client_key);
    if (ex) {
      ex.net = round2(ex.net + r.net); ex.sales = round2(ex.sales + r.sales); ex.returns = round2(ex.returns + r.returns);
      ex.weight = round2(ex.weight + r.weight); ex.products = Math.max(ex.products, r.products);
      for (const a of r.agents) if (!ex.agents.includes(a)) ex.agents.push(a);
    } else {
      merged.set(r.client_key, { ...r, agents: [...r.agents] });
    }
  }
  let rows = [...merged.values()].map((r) => ({ ...r, agents: r.agents.join(', '), share: total > 0 ? round2((r.net / total) * 100) : null }));
  if (agentFilter) rows = rows.filter((r) => r.agents.split(', ').includes(agentFilter));
  rows.sort((a, b) => b.net - a.net);
  return { period: P, rows, total: round2(total), agent: agentFilter };
}

export function reportSalesByProduct(period, opts = {}) {
  const P = resolvePeriod(period);
  const rows = db.all(`
    SELECT s.product_key, COALESCE(p.name, MAX(s.product_raw)) AS product, MAX(s.direction) AS direction,
      SUM(s.sales) AS sales, SUM(s.returns) AS returns, SUM(s.sales - s.returns) AS net, SUM(s.weight) AS weight,
      COUNT(DISTINCT s.client_key) AS clients,
      COUNT(DISTINCT COALESCE(m.effective, s.agent_raw)) AS agents
    FROM sales s LEFT JOIN products p ON p.product_key = s.product_key
    LEFT JOIN agent_map m ON m.agent_key = s.agent_key
    WHERE s.date >= ? AND s.date <= ?
    GROUP BY 1 ORDER BY net DESC`, [P.winStart, P.winEnd]);
  const totalNet = rows.reduce((s, r) => s + (r.net || 0), 0);
  let out = rows.map((r) => ({
    product_key: r.product_key, product: r.product, direction: r.direction,
    directionLabel: DIRECTION_BY_KEY[r.direction]?.label || r.direction,
    sales: round2(r.sales), returns: round2(r.returns), net: round2(r.net), weight: round2(r.weight),
    clients: r.clients, agents: r.agents, share: totalNet > 0 ? round2((r.net / totalNet) * 100) : null,
  }));
  if (opts.direction) out = out.filter((r) => r.direction === opts.direction);
  return { period: P, rows: out, totalNet: round2(totalNet) };
}

export function reportPlanFact(period) {
  const P = resolvePeriod(period);
  const ctx = buildContext(P);
  const agents = summariesForAgents(agentNamesFromCtx(ctx), ctx);
  const planTot = deptPlan(ctx.plans);
  const factTot = deptTotals(ctx.fact);
  const planRows = db.all(`
    SELECT COALESCE(m.effective, p.agent_raw) AS agent, p.direction, p.unit, SUM(p.amount) AS amount, GROUP_CONCAT(DISTINCT p.source) AS sources
    FROM plans p LEFT JOIN agent_map m ON m.agent_key = p.agent_key
    WHERE p.period = ? GROUP BY 1, 2 ORDER BY 1, 2`, [P.period]);
  return {
    period: P,
    rows: agents.filter((a) => a.plan.hasPlan || a.fact.total > 0 || a.fact.arai > 0).map((a) => ({
      agent: a.agent, plan: a.plan, fact: a.fact, exec: a.exec,
    })),
    totals: { plan: planTot, fact: factTot, exec: { total: execPct(planTot.total, factTot.total), arai: execPct(planTot.arai, factTot.arai), cheese: execPct(planTot.cheese, factTot.cheese), fish: execPct(planTot.fish, factTot.fish), other: execPct(planTot.other, factTot.other) } },
    planRows: planRows.map((r) => ({ agent: r.agent, direction: r.direction, unit: r.unit, amount: round2(r.amount), sources: r.sources })),
  };
}

export function reportLostClients(period) {
  const P = resolvePeriod(period);
  const cur = clientsAll(P.winStart, P.winEnd);
  const prev = clientsAll(P.prevWinStart, P.prevWinEnd);
  const lastSale = clientLastSale();
  const rows = [];
  for (const [ck, p] of prev) {
    if ((p.sales || 0) <= 0 && (p.net || 0) <= 0) continue;
    const c = cur.get(ck);
    if (c && ((c.sales || 0) > 0 || (c.net || 0) > 0)) continue;
    const ls = lastSale.get(ck);
    rows.push({
      client_key: ck, client: p.client, agent: ls?.agent || '—',
      prevNet: p.prevNet ?? p.net, prevSales: p.sales, prevWeight: p.weight, prevProducts: p.products,
      net: 0, lastDate: ls?.lastDate || null,
      daysSinceLast: ls?.lastDate ? daysBetween(ls.lastDate, todayISO()) : null,
    });
  }
  rows.sort((a, b) => b.prevNet - a.prevNet);
  const totalLost = round2(rows.reduce((s, r) => s + r.prevNet, 0));
  return { period: P, rows, totalLost };
}

export function reportDecliningClients(period) {
  const P = resolvePeriod(period);
  const cur = clientsAll(P.winStart, P.winEnd);
  const prev = clientsAll(P.prevWinStart, P.prevWinEnd);
  const lastSale = clientLastSale();
  const rows = [];
  for (const [ck, c] of cur) {
    const p = prev.get(ck);
    if (!p || (p.net || 0) <= 0 || (c.sales || 0) <= 0) continue;
    const drop = (p.net - c.net) / p.net;
    if (drop > DECLINE_THRESHOLD) {
      const ls = lastSale.get(ck);
      rows.push({
        client_key: ck, client: c.client, agent: ls?.agent || '—',
        prevNet: p.net, net: c.net, dropPct: round2(drop * 100), delta: round2(c.net - p.net),
        prevProducts: p.products, products: c.products, lastDate: ls?.lastDate || null,
        assortmentDrop: p.products >= 3 && c.products < p.products * (1 - ASSORTMENT_DROP_THRESHOLD),
      });
    }
  }
  rows.sort((a, b) => b.dropPct - a.dropPct);
  return { period: P, rows, totalLoss: round2(rows.reduce((s, r) => s + (r.prevNet - r.net), 0)) };
}

export function reportMonthComparison(period) {
  const P = resolvePeriod(period);
  const endPeriod = P.period;
  const months = [];
  for (let i = 5; i >= 0; i--) months.push(shiftMonth(endPeriod, -i));
  const monthRows = months.map((m) => {
    const range = monthRange(m);
    const end = P.dataMax && P.dataMax < range.end ? (P.dataMax < range.start ? range.start : P.dataMax) : range.end;
    const f = factByAgent(range.start, end);
    const tot = deptTotals(f);
    const plan = deptPlan(planByAgent(m));
    const clients = clientsAll(range.start, end);
    return {
      period: m, label: monthLabel(m),
      start: range.start, end, isPartial: !!P.dataMax && P.dataMax < range.end && P.dataMax >= range.start,
      net: tot.net, total: tot.total, sales: tot.sales, returns: tot.returns, weight: tot.weight,
      arai: tot.arai, cheese: tot.cheese, fish: tot.fish, other: tot.other,
      planTotal: plan.total, exec: execPct(plan.total, tot.total),
      activeClients: clients.size,
    };
  });
  for (let i = 0; i < monthRows.length; i++) {
    const prev = i > 0 ? monthRows[i - 1] : null;
    monthRows[i].growthPct = prev && prev.total > 0 ? round2(((monthRows[i].total - prev.total) / prev.total) * 100) : null;
  }
  const ctx = buildContext(P);
  const agents = summariesForAgents(agentNamesFromCtx(ctx), ctx).map((a) => ({
    agent: a.agent, cur: a.fact.total, prev: a.prevFact.total,
    delta: round2(a.fact.total - a.prevFact.total),
    growthPct: a.prevFact.total > 0 ? round2(((a.fact.total - a.prevFact.total) / a.prevFact.total) * 100) : null,
    curWeight: a.fact.weight, prevWeight: a.prevFact.weight,
  }));
  return { period: P, rows: monthRows, months: monthRows, agents };
}

function monthLabel(p) {
  const names = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  const [y, m] = p.split('-');
  return `${names[Number(m) - 1]} ${y}`;
}

// ---------------------------------------------------------------- карточка ТП

export function getAgentCard(name, period) {
  const P = resolvePeriod(period);
  const eff = db.resolveEffective(name);
  const ctx = buildContext(P);
  const summary = computeAgentSummary(eff, ctx);
  const rawAgents = db.all(`
    SELECT agent_raw AS raw_agent, COUNT(*) AS rows, MIN(date) AS min_date, MAX(date) AS max_date,
      SUM(sales - returns) AS net
    FROM sales WHERE COALESCE(agent_key, '') IN (SELECT agent_key FROM agent_map WHERE effective = ?) OR agent_key = ?
    GROUP BY 1 ORDER BY net DESC`, [eff, dbKeyFor(eff)]);
  const debtByClient = db.all(`
    SELECT d.client_key, COALESCE(c.name, MAX(d.client_raw)) AS client, COALESCE(m.effective, d.agent_raw) AS agent,
      COUNT(*) AS invoices, SUM(d.amount) AS amount, SUM(d.paid) AS paid, SUM(d.debt) AS debt,
      MAX(d.days) AS max_days, SUM(CASE WHEN d.days > ? THEN d.debt ELSE 0 END) AS overdue,
      MAX(d.shipment_date) AS last_shipment
    FROM debt d LEFT JOIN agent_map m ON m.agent_key = d.agent_key LEFT JOIN clients c ON c.client_key = d.client_key
    WHERE COALESCE(m.effective, d.agent_raw) = ?
    GROUP BY 1, 3 ORDER BY debt DESC`, [DEBT_OVERDUE_DAYS, eff]);
  const debtRows = db.all(`
    SELECT d.id, d.client_key, COALESCE(c.name, d.client_raw) AS client, d.agent_raw AS raw_agent,
      COALESCE(m.effective, d.agent_raw) AS agent, d.shipment_date, d.invoice, d.amount, d.paid, d.debt, d.days
    FROM debt d LEFT JOIN agent_map m ON m.agent_key = d.agent_key LEFT JOIN clients c ON c.client_key = d.client_key
    WHERE COALESCE(m.effective, d.agent_raw) = ?
    ORDER BY d.days DESC, d.debt DESC LIMIT 300`, [eff]);
  const months = [];
  for (let i = 5; i >= 0; i--) {
    const mp = shiftMonth(P.period, -i);
    const range = monthRange(mp);
    const end = P.dataMax && P.dataMax < range.end ? (P.dataMax < range.start ? range.start : P.dataMax) : range.end;
    const f = factByAgent(range.start, end).get(eff) || zeroFact(eff);
    months.push({ period: mp, label: monthLabel(mp), total: f.total, net: f.net, arai: f.arai, weight: f.weight, cheese: f.cheese, fish: f.fish, other: f.other });
  }
  return {
    period: P,
    summary,
    rawAgents: rawAgents.map((r) => ({ rawAgent: r.raw_agent, rows: r.rows, net: round2(r.net), minDate: r.min_date, maxDate: r.max_date })),
    debtByClient: debtByClient.map((r) => ({
      client_key: r.client_key, client: r.client, agent: r.agent, invoices: r.invoices,
      amount: round2(r.amount), paid: round2(r.paid), debt: round2(r.debt), maxDays: r.max_days,
      overdue: round2(r.overdue), lastShipment: r.last_shipment,
    })),
    debtRows: debtRows.map((r) => ({
      id: r.id, client_key: r.client_key, client: r.client, rawAgent: r.raw_agent, agent: r.agent,
      shipmentDate: r.shipment_date, invoice: r.invoice, amount: round2(r.amount), paid: round2(r.paid),
      debt: round2(r.debt), days: r.days,
    })),
    months,
  };
}

function dbKeyFor(eff) {
  const key = String(eff || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/gi, ' ').trim();
  return key;
}

// ---------------------------------------------------------------- дебиторка

export function getDebtSummary(period) {
  const snap = debtSnapshotGrowth();
  const agents = [...debtByAgent().values()].map((d) => ({
    ...d, growth: snap.byAgent.get(d.agent) || null,
  }));
  let total = 0, overdue = 0, amount = 0, paid = 0, clients = 0;
  for (const a of agents) { total = round2(total + a.debt); overdue = round2(overdue + a.overdue); amount = round2(amount + a.amount); paid = round2(paid + a.paid); clients += a.clients; }
  return {
    period: resolvePeriod(period),
    totals: { debt: total, overdue, amount, paid, clients, invoices: agents.reduce((s, a) => s + a.invoices, 0) },
    growth: { diff: snap.diff, pct: snap.pct, hasSnapshot: !!snap.latestId, snapshotAt: snap.createdAt, prevTotal: snap.prevTotal },
    agents: agents.sort((a, b) => b.debt - a.debt),
    hasData: !!db.get('SELECT COUNT(*) AS c FROM debt').c,
  };
}

export function getDebtByAgent(opts = {}) {
  const agents = debtByAgent();
  const snap = debtSnapshotGrowth();
  return [...agents.values()]
    .map((d) => ({ ...d, growth: snap.byAgent.get(d.agent) || null }))
    .filter((d) => !opts.agent || d.agent === db.resolveEffective(opts.agent))
    .sort((a, b) => b.debt - a.debt);
}

export function getDebtByClient(opts = {}) {
  const agent = opts.agent ? db.resolveEffective(opts.agent) : null;
  const rows = db.all(`
    SELECT d.client_key, COALESCE(c.name, MAX(d.client_raw)) AS client,
      GROUP_CONCAT(DISTINCT COALESCE(m.effective, d.agent_raw)) AS agents,
      COUNT(*) AS invoices, SUM(d.amount) AS amount, SUM(d.paid) AS paid, SUM(d.debt) AS debt,
      MAX(d.days) AS max_days, SUM(CASE WHEN d.days > ? THEN d.debt ELSE 0 END) AS overdue,
      MAX(d.shipment_date) AS last_shipment
    FROM debt d LEFT JOIN agent_map m ON m.agent_key = d.agent_key LEFT JOIN clients c ON c.client_key = d.client_key
    GROUP BY 1 ORDER BY debt DESC`, [DEBT_OVERDUE_DAYS]);
  let out = rows.map((r) => ({
    client_key: r.client_key, client: r.client, agents: r.agents, invoices: r.invoices,
    amount: round2(r.amount), paid: round2(r.paid), debt: round2(r.debt), maxDays: r.max_days,
    overdue: round2(r.overdue), lastShipment: r.last_shipment,
  }));
  if (agent) out = out.filter((r) => (r.agents || '').split(',').includes(agent));
  return out;
}

export function getDebtOverdue(opts = {}) {
  const agent = opts.agent ? db.resolveEffective(opts.agent) : null;
  const rows = db.all(`
    SELECT d.id, d.client_key, COALESCE(c.name, d.client_raw) AS client, d.agent_raw AS raw_agent,
      COALESCE(m.effective, d.agent_raw) AS agent, d.shipment_date, d.invoice, d.amount, d.paid, d.debt, d.days
    FROM debt d LEFT JOIN agent_map m ON m.agent_key = d.agent_key LEFT JOIN clients c ON c.client_key = d.client_key
    WHERE d.days > ? ORDER BY d.days DESC, d.debt DESC`, [DEBT_OVERDUE_DAYS]);
  let out = rows.map(debtRow);
  if (agent) out = out.filter((r) => r.agent === agent);
  return out;
}

export function getDebtRows(opts = {}) {
  const agent = opts.agent ? db.resolveEffective(opts.agent) : null;
  const client = opts.client || null;
  const rows = db.all(`
    SELECT d.id, d.client_key, COALESCE(c.name, d.client_raw) AS client, d.agent_raw AS raw_agent,
      COALESCE(m.effective, d.agent_raw) AS agent, d.shipment_date, d.invoice, d.amount, d.paid, d.debt, d.days
    FROM debt d LEFT JOIN agent_map m ON m.agent_key = d.agent_key LEFT JOIN clients c ON c.client_key = d.client_key
    ORDER BY d.days DESC, d.debt DESC`);
  let out = rows.map(debtRow);
  if (agent) out = out.filter((r) => r.agent === agent);
  if (client) out = out.filter((r) => r.client === client);
  return out;
}

function debtRow(r) {
  return {
    id: r.id, client_key: r.client_key, client: r.client, rawAgent: r.raw_agent, agent: r.agent,
    shipmentDate: r.shipment_date, invoice: r.invoice, amount: round2(r.amount), paid: round2(r.paid),
    debt: round2(r.debt), days: r.days, overdue: r.days > DEBT_OVERDUE_DAYS,
  };
}

// Справочник товаров/клиентов для фильтров
export function getCatalog() {
  return {
    clients: db.all('SELECT client_key AS key, name FROM clients ORDER BY name COLLATE NOCASE'),
    products: db.all('SELECT product_key AS key, name FROM products ORDER BY name COLLATE NOCASE'),
  };
}

export { DIRECTIONS, DEBT_OVERDUE_DAYS, DECLINE_THRESHOLD, ASSORTMENT_DROP_THRESHOLD };
