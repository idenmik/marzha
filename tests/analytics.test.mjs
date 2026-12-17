import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, computeAll } from '../js/core.js';
import * as A from '../js/analytics.js';

const T = '2026-12-08', D = (n) => A.addDays(T, -n);
const fees = { FBS: [{ type: 'FEE', kind: 'pct', value: 20 }, { type: 'DELIVERY_TO_CUSTOMER', kind: 'rub', value: 50 }] };
const near = (a, b, e = 0.01) => assert.ok(Math.abs(a - b) <= e, `${a} вместо ${b}`);
// показы, все, клики, корзина, заказали, сумма, доставили, сумма, отменили, вернули
const f = (q, price, o = {}) => [o.shows ?? 1000, 0, o.clicks ?? 50, o.cart ?? 20, q, q * price, q, q * price, 0, 0];
const ord = (got, rev, o = {}) => ({ got, rev, fee: 0, boost: 0, loss: 0, bid: 0, bidRev: 0, way: 0, wayRev: 0, ...o });

function make({ products, days = 100, cost = 400, sale, order, done, hist, batches = [], settings = {} }) {
  const s = { ...DEFAULT_SETTINGS, ...settings, sku: Object.fromEntries(products.filter((p) => p.cost !== null && !batches.length).map((p) => [p.sku, { cost: p.cost ?? cost }])) };
  const ps = products.map((p) => ({ name: p.sku, price: 1000, stock: 100, category: 'К', fees, fact: {}, ...p }));
  const sales = {}, orders = {}, h = {}, dn = {};
  for (let n = days; n >= 1; n--) for (const p of ps) {
    const x = sale(p.sku, n); if (x) (sales[D(n)] ||= {})[p.sku] = x;
    const y = order ? order(p.sku, n) : x && x[4] ? ord(x[4], x[5], { fee: x[5] * 0.2 + 50 * x[4] }) : null; if (y) (orders[D(n)] ||= {})[p.sku] = y;
    const z = hist?.(p.sku, n); if (z) (h[D(n)] ||= {})[p.sku] = z;
    const e = done?.(p.sku, n); if (e) (dn[D(n)] ||= {})[p.sku] = e;
  }
  return A.prepare({ rows: computeAll(ps, { settings: s, batches }), sales, orders, done: done ? dn : undefined, hist: h, settings: s, batches, today: T });
}

test('прибыль дня собирается из фактических списаний', () => {
  const a = make({ products: [{ sku: 'x', fact: { showsRub: 10 } }], settings: { extraRub: 5 }, sale: () => f(3, 1000), order: () => ord(2, 2000, { fee: 500, boost: 100, loss: 30 }) });
  const t = A.day(a, D(50)).get('x');
  // 2000 − 500 − 100 − 30 − показы 20 − упаковка 10 − УСН 120 − закупка 800
  near(t.profit, 420);
  const m = (id) => A.metric(id).get(t);
  near(m('margin'), 21); near(m('roi'), 52.5); near(m('unit'), 210); near(m('promo'), 120); near(m('drr'), 6); near(m('eat'), (120 / 540) * 100); near(m('buyout'), 200 / 3);
});

test('выручка всегда раскладывается без остатка, в том числе с товаром без себестоимости', () => {
  const a = make({ products: [{ sku: 'x', fact: { showsRub: 7, lossRub: 3, boostPct: 4 } }, { sku: 'y', cost: null }], sale: (s, n) => f(2 + (n % 3), 1000), order: (s, n) => (n > 8 ? ord(2, 2000, { fee: 480, loss: 11 }) : ord(0, 0, { way: 2, wayRev: 2000 })) });
  const t = A.total(a, A.period('30', T));
  near(t.rev - t.fee - t.boost - t.ads - t.loss - t.ship - t.tax - t.extra - t.cogs, t.profit + t.blind, 0.001);
  assert.ok(t.blind > 0 && t.later > 0);
  near(t.known + [...A.group(a, 'sku', A.period('30', T))].find(([k]) => k === 'y')[1].rev, t.rev, 0.001);
});

test('заказы, которых сборщик ещё не видел, считаются едущими', () => {
  // раньше из 10 заказанных забирали 8, за вчера заказов ещё не собрали
  const a = make({ products: [{ sku: 'x' }], sale: () => f(10, 1000), order: (s, n) => (n > 1 ? ord(8, 8000, { fee: 2000 }) : null) });
  near(a.buyout('x'), 0.8);
  const t = A.day(a, D(1)).get('x');
  near(t.later, 8); near(t.got, 0, 0); near(t.profit, 0, 0);
  near(t.laterProfit, 8 * (1000 - 200 - 50 - 60 - 400));
  near(A.day(a, D(30)).get('x').later, 0);
});

test('едущие берутся из статусов, отменённые в прогноз не попадают', () => {
  // 5 дней назад: из 10 заказанных 3 получили, 2 отменили, 5 едут по 1000 ₽
  const a = make({ products: [{ sku: 'x' }], sale: () => f(10, 1000), order: (s, n) => (n === 5 ? ord(3, 3000, { fee: 750, way: 5, wayRev: 5000 }) : ord(8, 8000, { fee: 2000 })) });
  const t = A.day(a, D(5)).get('x');
  near(t.later, 5 * 0.8); near(t.got, 3); near(t.laterRev, 4000); near(t.laterProfit, 4 * 290); near(t.profit, 3 * 290);
  near(A.day(a, D(6)).get('x').later, 0, 0);
  // за день, где всё отменили, прогноза нет
  const z = make({ products: [{ sku: 'x' }], sale: () => f(10, 1000), order: (s, n) => (n === 5 ? ord(0, 0) : ord(8, 8000, { fee: 2000 })) });
  near(A.day(z, D(5)).get('x').got, 0);
});

test('деньги по дню доставки: едущие не входят, доставка DBS и органика считаются, модели работы отдельно', () => {
  const ev = (got, rev, o = {}) => ({ got, rev, fee: 0, boost: 0, loss: 0, ship: 0, bid: 0, bidRev: 0, org: 0, orgRev: 0, ...o });
  // заказали 30 дней назад, доставили 27 дней назад: в день оформления денег нет, в день доставки – есть
  const a = make({ products: [{ sku: 'x' }], sale: (s, n) => (n === 30 ? f(3, 1000) : null), order: (s, n) => (n === 30 ? ord(3, 3000, { fee: 750 }) : null),
    done: (s, n) => (n === 27 ? { ...ev(3, 3000, { fee: 750, boost: 100, ship: 200, org: 1, orgRev: 1000 }), by: { FBS: { got: 2, rev: 2000, fee: 500, boost: 100, loss: 0, ship: 0, org: 0 }, DBS: { got: 1, rev: 1000, fee: 250, boost: 0, loss: 0, ship: 200, org: 1 } } } : null) });
  near(A.day(a, D(30)).get('x').got, 0, 0);
  const t = A.day(a, D(27)).get('x');
  // 3000 − 750 − 100 − 200 − УСН 180 − закупка 1200
  near(t.got, 3); near(t.ship, 200); near(t.profit, 570); near(t.org, 1); near(A.metric('orgShare').get(t), 100 / 3);
  const m = Object.fromEntries(A.byModel(a, A.period('30', T)).map((x) => [x.m, x]));
  // FBS: 2000 − 500 − 100 − 120 − 800 = 480; DBS: 1000 − 250 − 200 − 60 − 400 = 90
  near(m.FBS.profit, 480); near(m.DBS.profit, 90); near(m.DBS.margin, 9); assert.equal(m.DBS.name, 'DBS');
  near(m.FBS.profit + m.DBS.profit, t.profit);
});

test('группировки сходятся между собой', () => {
  const a = make({ products: [{ sku: 'x', category: 'A' }, { sku: 'y', category: 'Б' }, { sku: 'z', category: 'A' }], sale: (s, n) => f((n + s.charCodeAt(0)) % 5, 900) });
  const R = A.period('90', T), all = A.total(a, R);
  for (const by of ['sku', 'category', 'day', 'week', 'month']) {
    const s = [...A.group(a, by, R).values()].reduce(A.add, A.zero());
    for (const k of ['profit', 'rev', 'ordered', 'shows']) near(s[k], all[k], 0.001);
  }
  assert.equal(A.group(a, 'day', R).size, 90);
  assert.deepEqual([...A.group(a, 'week', { from: '2026-12-01', to: '2026-12-07' }).keys()], ['2026-11-30', '2026-12-07']);
});

test('периоды и сравнение', () => {
  assert.deepEqual(A.period('30', T), { id: '30', from: '2026-11-08', to: '2026-12-07', prev: { from: '2026-10-09', to: '2026-11-07' } });
  assert.deepEqual(A.period('month', T), { id: 'month', from: '2026-12-01', to: '2026-12-07', prev: { from: '2026-11-01', to: '2026-11-07' } });
  assert.deepEqual(A.period('last', T), { id: 'last', from: '2026-11-01', to: '2026-11-30', prev: { from: '2026-10-01', to: '2026-10-31' } });
  assert.deepEqual(A.period('month', '2026-12-01').from, '2026-11-01', 'первого числа показываем прошедший месяц');
  assert.deepEqual(A.period('month', '2027-03-31').prev, { from: '2027-02-01', to: '2027-02-28' });
  assert.deepEqual(A.period('own', T, { from: '2026-11-10', to: '2027-01-01' }), { id: 'own', from: '2026-11-10', to: '2026-12-07', prev: { from: '2026-10-13', to: '2026-11-09' } });
  const a = make({ products: [{ sku: 'x' }], days: 40, sale: () => f(1, 1000) });
  assert.equal(A.canCompare(a, A.period('30', T)), false, 'истории на прошлый период не хватает');
  assert.equal(A.canCompare(a, A.period('7', T)), true);
});

test('себестоимость прошлых продаж берётся по партии, которая уже пришла', () => {
  const b = (id, date, price, arrives) => ({ id, date, arrives, cur: 'RUB', rates: {}, items: [{ sku: 'x', qty: 100, price }], expenses: [] });
  const a = make({ products: [{ sku: 'x' }], batches: [b('1', D(90), 300), b('2', D(60), 500, D(20))], sale: () => f(1, 1000) });
  assert.deepEqual([95, 40, 21, 20, 1].map((n) => a.costAt('x', D(n))), [300, 300, 300, 500, 500]);
});

test('ABC по прибыли', () => {
  const q = { a: 70, b: 15, c: 10, d: 5 };
  const a = make({ products: [...Object.keys(q).map((sku) => ({ sku })), { sku: 'minus', cost: 2000 }], sale: (s) => f(q[s] ?? 3, 1000) });
  const m = A.abc(a, A.period('30', T));
  assert.deepEqual(['a', 'b', 'c', 'd', 'minus'].map((s) => m.get(s)), ['A', 'A', 'B', 'C', 'C']);
});

test('запасы: спрос только по дням с товаром, потери и сколько заказать', () => {
  const a = make({
    products: [{ sku: 'out', stock: 0 }, { sku: 'low', stock: 40 }, { sku: 'dead', stock: 50 }, { sku: 'ok', stock: 200 }],
    sale: (s, n) => (s === 'dead' ? f(0, 1000) : s === 'out' ? f(n > 10 ? 4 : 0, 1000) : f(2, 1000)),
    hist: (s, n) => [1000, null, null, null, s === 'out' && n <= 10 ? 0 : 50],
  });
  near(A.pace(a, 'out'), 4);
  const by = Object.fromEntries(A.supply(a).map((x) => [x.sku, x]));
  assert.deepEqual([by.out.state, by.low.state, by.dead.state, by.ok.state], ['none', 'late', 'dead', 'ok']);
  assert.equal(by.low.left, 20); assert.equal(by.low.need, 2 * 60 - 40); assert.equal(by.low.needRub, 80 * 400); assert.equal(by.dead.frozen, 20000);
  assert.equal(by.out.need, 240);
  const t = A.group(a, 'sku', A.period('30', T)).get('out');
  assert.equal(t.outDays, 10); near(t.missed, 40); near(t.missedProfit, 40 * 290 * a.buyout('out'));
});

test('товар в пути учитывается в запасах', () => {
  const a = make({ products: [{ sku: 'x', stock: 10 }], batches: [{ id: '1', date: D(80), cur: 'RUB', rates: {}, items: [{ sku: 'x', qty: 300, price: 300 }], expenses: [] }, { id: '2', date: D(5), arrives: A.addDays(T, 3), cur: 'RUB', rates: {}, items: [{ sku: 'x', qty: 500, price: 300 }], expenses: [] }], sale: () => f(2, 1000) });
  const [s] = A.supply(a);
  assert.deepEqual([s.coming, s.state, s.need], [500, 'ok', 0]);
});

test('отдача закупки: старая партия продаётся первой', () => {
  const b = (id, n, qty) => ({ id, name: id, date: D(n), cur: 'RUB', rates: {}, items: [{ sku: 'x', qty, price: 300 }], expenses: [] });
  // 100 дней по 1 штуке. Первая партия 60 шт. пришла в первый день истории, вторая 60 шт. – через 50 дней
  const a = make({ products: [{ sku: 'x', stock: 20 }], batches: [b('p1', 100, 60), b('p2', 50, 60)], sale: () => f(1, 1000), order: () => ord(1, 1000, { fee: 250 }) });
  const [p2, p1] = A.paybacks(a);
  near(p1.sold, 60); near(p2.sold, 40); near(p2.left, 20);
  near(p1.back, 60 * 690); near(p1.end, 60 * 690 - 18000); assert.equal(p1.days, 0); assert.equal(p1.rough, false);
});

test('отдача закупки: проданное до начала истории выводится из остатка', () => {
  const a = make({ products: [{ sku: 'x', stock: 10 }], days: 30, batches: [{ id: 'old', date: D(200), cur: 'RUB', rates: {}, items: [{ sku: 'x', qty: 100, price: 300 }], expenses: [] }], sale: () => f(1, 1000), order: () => ord(1, 1000, { fee: 250 }) });
  const [p] = A.paybacks(a);
  near(p.left, 10); near(p.sold, 90); assert.equal(p.rough, true);
});

test('реклама: съела прибыль, убыток без неё, норма', () => {
  const a = make({ products: [{ sku: 'all' }, { sku: 'bad', cost: 900 }, { sku: 'ok' }, { sku: 'none' }], sale: () => f(1, 1000), order: (s) => ord(1, 1000, { fee: 250, boost: { all: 300, bad: 50, ok: 60 }[s] || 0 }) });
  assert.deepEqual(Object.fromEntries(A.adsList(a, { from: D(60), to: D(31) }).map((x) => [x.sku, x.state])), { all: 'all', bad: 'bad', ok: 'ok' });
});

test('слабое место воронки ищется против среднего по магазину', () => {
  const a = make({ products: ['a', 'b', 'c', 'd'].map((sku) => ({ sku })), sale: (s) => f(5, 1000, { shows: s === 'a' ? 5000 : 1000 }) });
  const w = A.weakSpots(a, A.period('30', T));
  assert.deepEqual(w.map((x) => [x.sku, x.m]), [['a', 'ctr']]);
});

test('до и после смены цены', () => {
  // 30 дней назад подняли с 1000 до 1200, заказов стало меньше с 10 до 9 в день
  const a = make({ products: [{ sku: 'x', price: 1200 }, { sku: 'y' }], sale: (s, n) => (s === 'x' ? f(n > 30 ? 10 : 9, n > 30 ? 1000 : 1200) : f(10, 1000)), hist: (s, n) => [s === 'x' && n <= 30 ? 1200 : 1000, null, null, null, 5] });
  const [m, ...rest] = A.priceMoves(a);
  assert.equal(rest.length, 0);
  assert.deepEqual([m.day, m.from, m.to, m.days, m.state], [D(30), 1000, 1200, 14, 'better']);
  near(m.before.perDay, 10); near(m.after.perDay, 9); near(m.orders, -10); near(m.shop, 0); assert.equal(m.noise, true);
  // со штуки 290 ₽ и 438 ₽
  near(m.gain, a.buyout('x') * (9 * 438 - 10 * 290), 0.1);
});

test('свежая смена цены: выводов не делаем', () => {
  const a = make({ products: [{ sku: 'x' }], sale: () => f(5, 1000), hist: (s, n) => [n <= 3 ? 1100 : 1000, null, null, null, 5] });
  assert.equal(A.priceMoves(a)[0].state, 'early');
});

test('таблица: фильтры, порядок, итог', () => {
  const a = make({ products: [{ sku: 'x1' }, { sku: 'x2', cost: 900 }, { sku: 'y' }], sale: (s) => f(s === 'x1' ? 5 : 2, 1000) });
  const R = A.period('30', T), v = { by: 'sku', cols: [], q: 'x', sort: 'profit', dir: 'down', conds: [] };
  const t = A.table(a, R, v);
  assert.deepEqual(t.rows.map((r) => r.key), ['x1', 'x2']);
  near(t.sum.ordered, 210);
  assert.deepEqual(A.table(a, R, { ...v, conds: [{ m: 'profit', op: '<', v: 0 }] }).rows.map((r) => r.key), ['x2']);
  assert.equal(A.table(a, R, { ...v, by: 'day' }).rows.length, 30);
});

test('пустой магазин ничего не роняет', () => {
  const a = A.prepare({ rows: [], settings: DEFAULT_SETTINGS, today: T });
  for (const x of [A.supply(a), A.paybacks(a), A.todo(a), A.priceMoves(a), A.weakSpots(a, A.period('30', T))]) assert.deepEqual(x, []);
  const f2 = A.aiAnalytics(a, 'now');
  assert.ok(f2.overview && f2.products.startsWith('sku') && f2.days.startsWith('День'));
});

test('файлы для ассистента: в CSV одинаковое число полей, кавычки закрыты', () => {
  const a = make({ products: [{ sku: 'x', name: 'Лампа "Луна", белая' }, { sku: 'y' }], sale: () => f(2, 1000) });
  const r = A.aiAnalytics(a, 'now'), lines = r.days.trim().split('\n');
  assert.equal(lines.length, 101); assert.equal(new Set(lines.map((l) => l.replace(/"[^"]*"/g, '').split(',').length)).size, 1);
  assert.ok(r.products.includes('"Лампа ""Луна"", белая"'));
  assert.ok(!JSON.stringify(r).match(/NaN|undefined|Infinity/));
  near(r.overview['периоды']['30_дней']['итоги']['Прибыль, руб'], A.total(a, A.period('30', T)).profit, 1);
});

test('бренды: разное написание сводится, группы сходятся с итогом', () => {
  const a = make({ products: [{ sku: 'a', brand: 'Lumika' }, { sku: 'b', brand: 'LUMIKA' }, { sku: 'c', brand: 'lumika ' }, { sku: 'd', brand: 'Lumika' }, { sku: 'e', brand: 'Quiet Home' }, { sku: 'f', brand: 'QuietHome' }, { sku: 'g' }], sale: () => f(2, 1000) });
  const R = A.period('30', T), g = A.group(a, 'brand', R);
  assert.deepEqual([...g.keys()].map((k) => k.toLowerCase().replace(' ', '')).sort(), ['lumika', 'quiethome', 'безбренда'].sort());
  assert.equal(a.brands.get('b'), 'Lumika'); assert.equal(g.get('Lumika').ordered, 240);
  near([...g.values()].reduce(A.add, A.zero()).profit, A.total(a, R).profit);
  const v = { by: 'sku', q: '', brand: 'Lumika', sort: 'name', conds: [] };
  assert.deepEqual(A.table(a, R, v).rows.map((r) => r.key).sort(), ['a', 'b', 'c', 'd']);
  const t = A.table(a, R, { ...v, brand: '', by: 'brand' });
  assert.equal(t.rows.find((r) => r.key === 'Lumika').t.s.n, 4); assert.equal(t.sum.s.n, 7);
  const ai = A.aiAnalytics(a, 'x');
  assert.equal(ai.overview['бренды_30_дней'].length, 3); assert.ok(ai.overview['категории_30_дней'][0]['категория']); assert.ok(ai.products.startsWith('sku,Название,Бренд,Категория'));
});
