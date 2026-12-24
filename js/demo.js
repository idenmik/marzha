// Выдуманный магазин, чтобы всё потрогать без ключа и токена. Полгода истории, живёт в памяти вкладки: перезагрузили страницу – начали заново.
import { DEFAULT_LIMITS, DEFAULT_SETTINGS, attachVerified, checkChange, editState, putChanges } from './core.js';
import { newId } from './store.js';
import { addDays, today } from './ui.js';

const L = 'Настольные лампы', H = 'Подставки и держатели', E = 'Зарядка и кабели', K = 'Кухня', M = 'Термокружки и бутылки', D = 'Порядок дома', B = 'Рюкзаки и сумки', G = 'Уход за одеждой', W = 'Свет и отдых';
// название, категория, закупка $, вес кг, цена ₽, конкурент ×, заказов в день, буст %, остаток, что особенного
// особенности: move [[сколько дней назад, прежняя цена ×, прежний спрос ×]], gap [с какого дня назад, по какой] – товара не было
const LIST = [
  ['Лампа настольная с зажимом, белая', L, 6.2, 0.9, 2190, 0.93, 2.1, 6, 190, { move: [[34, 0.93, 1.06]] }],
  ['Лампа настольная с зажимом, чёрная', L, 6.2, 0.9, 1490, 1.08, 3.4, 6, 12, { move: [[38, 1.06, 0.97], [96, 1.14, 0.8]] }],
  ['Ночник-проектор «Созвездия»', W, 4.8, 0.4, 1690, 0.97, 1.6, 8, 0, { gap: [13, 0] }],
  ['Органайзер для кабелей, 5 шт.', D, 0.9, 0.08, 490, 1.22, 5.2, 0, 380, { move: [[27, 0.9, 1.1]] }],
  ['Подставка для ноутбука складная', H, 5.4, 0.35, 1790, 1.11, 2.7, 5, 33, { minPromo: 900 }],
  ['Подставка для телефона магнитная', H, 2.1, 0.15, 890, 0.82, 1.9, 7, 260, { gap: [40, 33] }],
  ['Коврик для мыши 900×400', H, 3.1, 0.55, 990, 0.78, 2.2, 6, 190, { blind: 2 }],
  ['Кухонные весы до 5 кг', K, 4.1, 0.45, 1390, 1.02, 1.8, 4, 92, { move: [[45, 1.08, 0.8]] }],
  ['Термокружка 450 мл, зелёная', M, 3.6, 0.35, 1290, 0.95, 2.5, 9, 210, {}],
  ['Термокружка 450 мл, песочная', M, 3.6, 0.35, 1290, 1.0, 1.3, 9, 130, { gap: [61, 50], us: true }],
  ['Набор контейнеров, 7 предметов', K, 7.8, 1.6, 2490, 1.14, 0.9, 5, 14, {}],
  ['Аккумулятор внешний 10 000 мА·ч', E, 7.1, 0.24, 1990, 0.88, 3.1, 8, 320, {}],
  ['Кабель USB-C, 2 м, нейлон', E, 1.2, 0.06, 590, 1.05, 6.4, 3, 260, { move: [[22, 1.09, 0.72]] }],
  ['Зарядное устройство 65 Вт', E, 8.9, 0.18, 2790, 1.09, 1.7, 6, 150, { move: [[52, 0.95, 1.02]] }],
  ['Рюкзак городской 20 л', B, 11.5, 0.8, 3790, 0.96, 0.8, 7, 8, { move: [[3, 1.05, 1]], back: 0.3 }],
  ['Увлажнитель воздуха 300 мл', W, 4.4, 0.4, 1190, 0.99, 1.1, 25, 310, {}],
  ['Щётка для одежды электрическая', G, 3.3, 0.3, 1090, 1.18, 1.4, 4, 22, { noCost: true }],
  ['Фонарь налобный, зарядка USB', W, 2.9, 0.12, 990, null, 0.6, 0, 64, { dead: 48 }],
  ['Лампа с беспроводной зарядкой', L, 10.4, 1.1, 3490, 1.04, 0.9, 6, 74, {}],
  ['Лампа прикроватная сенсорная', L, 5.1, 0.7, 1890, 1.12, 1.4, 5, 118, { move: [[30, 0.94, 1.0]] }],
  ['Лента светодиодная 5 м, тёплая', W, 3.2, 0.25, 1190, 1.01, 2.3, 7, 240, {}],
  ['Гирлянда на батарейках 10 м', W, 1.4, 0.18, 590, 1.09, 3.8, 5, 90, { season: true }],
  ['Держатель для наушников', H, 1.6, 0.12, 690, 1.03, 1.2, 0, 140, {}],
  ['Кронштейн для монитора', H, 12.8, 2.9, 3990, 1.06, 0.6, 5, 41, { wrongFee: 9 }],
  ['Подставка под монитор с ящиками', H, 8.6, 2.4, 2690, 0.97, 0.7, 6, 26, {}],
  ['Кабель Lightning, 1 м', E, 1.1, 0.05, 490, 0.91, 2.9, 4, 410, {}],
  ['Кабель 3 в 1, 1,2 м', E, 1.5, 0.07, 690, 1.07, 2.4, 5, 220, {}],
  ['Зарядка автомобильная, 2 порта', E, 2.8, 0.06, 990, 1.0, 1.5, 6, 160, {}],
  ['Удлинитель с USB, 3 м', E, 5.9, 0.6, 1790, 1.1, 1.1, 5, 37, {}],
  ['Набор ножей, 5 предметов', K, 9.4, 1.2, 2890, 1.05, 0.6, 7, 52, {}],
  ['Доска разделочная из бамбука', K, 2.6, 0.8, 1090, 1.15, 1.6, 4, 170, { move: [[18, 0.92, 1.05]] }],
  ['Форма для выпечки, 2 шт.', K, 3.4, 0.7, 1190, 0.99, 0.8, 5, 260, {}],
  ['Мельница для специй, пара', K, 4.2, 0.5, 1590, 1.08, 0.9, 6, 84, {}],
  ['Бутылка для воды 750 мл', M, 2.2, 0.16, 890, 1.04, 2.1, 7, 190, {}],
  ['Термос 1 л с чашкой', M, 6.3, 0.7, 2190, 1.07, 1.2, 6, 66, { season: true }],
  ['Короб для хранения, 3 шт.', D, 3.9, 0.9, 1390, 1.06, 1.7, 5, 130, {}],
  ['Крючки самоклеящиеся, 10 шт.', D, 0.7, 0.05, 390, 1.18, 4.1, 0, 620, {}],
  ['Вакуумные пакеты, 8 шт.', D, 2.4, 0.5, 990, 0.95, 1.9, 8, 150, {}],
  ['Полка настенная 60 см', D, 5.8, 1.9, 1790, 1.03, 0.7, 5, 48, { back: 0.24 }],
  ['Сумка для ноутбука 15,6"', B, 6.7, 0.6, 2290, 1.09, 1.0, 6, 58, {}],
  ['Рюкзак детский «Ракета»', B, 7.2, 0.5, 2390, 1.02, 0.8, 7, 95, { quarantine: true }],
  ['Косметичка дорожная', B, 2.3, 0.14, 890, 1.13, 1.5, 4, 180, {}],
  ['Отпариватель ручной', G, 9.8, 0.9, 2990, 0.94, 0.9, 9, 88, {}],
  ['Чехлы для одежды, 6 шт.', G, 2.7, 0.4, 1090, 1.07, 1.3, 5, 140, { hold: true }],
  ['Роллер от шерсти, 3 рулона', G, 1.3, 0.2, 590, 1.1, 2.6, 4, 290, {}],
  ['Увлажнитель «Кот», пробная партия', W, 13.5, 0.6, 2190, 0.9, 0.35, 6, 71, { trial: true }],
];
const BRANDS = { [L]: ['Лумика', 'ЛУМИКА', 'Вечер'], [H]: ['Опора'], [E]: ['Вольтик', 'Вольтик', 'Опора'], [K]: ['Тихая кухня'], [M]: ['Тихая кухня', 'Полдень'], [D]: ['Порядок'], [B]: ['Полдень', 'Тропа'], [G]: ['Порядок', 'Гладко'], [W]: ['Лумика', 'Вечер', ''] }; // выдуманные, у одного разное написание
const SHOPS = ['Дом и свет', 'Полка', 'Быстрый склад', 'Мастер цен', 'Уютный угол'];
const fees = (w) => [
  { type: 'FEE', kind: 'pct', value: 16, variants: 1 },
  { type: 'DELIVERY_TO_CUSTOMER', kind: 'pct', value: 4.5, min: 60, max: 450, variants: 1 },
  { type: 'MIDDLE_MILE', kind: 'rub', value: Math.round(35 + w * 22), variants: 1 },
  { type: 'SORTING', kind: 'rub', value: 25, variants: 2 },
  { type: 'AGENCY_COMMISSION', kind: 'pct', value: 1.6, variants: 1 },
];
const r10 = (x) => Math.round(x / 10) * 10;
const ago = (days, hours = 0) => new Date(Date.now() - days * 864e5 - hours * 3600e3).toISOString();

function build() {
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const T = today(), N = 190, days = Array.from({ length: N }, (_, i) => addDays(T, i - N));
  const sales = {}, hist = {}, orders = {}, products = [], sold = [], cats = [...new Set(LIST.map((x) => x[1]))];

  LIST.forEach(([name, category, usd, weight, price, k, perDay, boost, stock, o], i) => {
    const sku = `DM-${101 + i}`, rival = k ? r10(price * k) - 1 : null, F = fees(weight), moves = o.move || [];
    const cut = (x) => F.reduce((t, f) => t + (f.kind === 'rub' ? f.value : Math.min(f.max ?? 1e9, Math.max(f.min ?? 0, (x * f.value) / 100))), 0);
    // цена и спрос в этот день с учётом всех более поздних смен
    const was = (a) => moves.filter((m) => a > m[0]).reduce((x, m) => ({ price: r10(price * m[1]), q: m[2] }), { price, q: 1 });
    let all = 0, left = stock;
    days.forEach((d, n) => {
      const a = N - n, then = was(a), gone = o.gap && a <= o.gap[0] && a > o.gap[1], dead = o.dead && a < o.dead;
      const wk = [1.15, 0.95, 0.9, 0.92, 0.98, 1.0, 1.2][new Date(d).getUTCDay()], year = o.season ? 0.35 + (n / N) ** 3 * 1.1 : 0.72 + (n / N) * 0.36;
      const q = gone || dead ? 0 : Math.max(0, Math.floor(perDay * wk * year * then.q + rnd() * 1.6 - 0.3));
      const cart = Math.round(q * (2.4 + rnd())) + (dead ? 0 : 1), clicks = Math.round(cart * (3 + rnd())) + 4, shows = clicks * (14 + Math.round(rnd() * 8)) * (o.blind || 1);
      let no = 0;
      for (let j = 0; j < q; j++) if (rnd() < (o.back || 0.08)) no++;
      const ready = a > 9 ? 1 : a > 2 ? (a - 2) / 8 : 0, got = Math.round((q - no) * ready), ret = Math.round(no * 0.25);
      (sales[d] ||= {})[sku] = [shows, shows * 6, clicks, cart, q, q * then.price, got, got * then.price, no - ret, ret];
      if (q) (orders[d] ||= {})[sku] = { got, rev: got * then.price, fee: cut(then.price) * got, boost: (got * then.price * boost) / 100, loss: no * ready * 120, bid: 0, bidRev: 0, out: q - Math.round(no * 0.3), way: q - got - Math.round(no * ready), wayRev: (q - got - Math.round(no * ready)) * then.price };
      all += q - no;
      const rv = rival ? Math.round(rival * (1 + Math.sin(n / 9 + i) * 0.04 * (1 - n / N))) : null;
      (hist[d] ||= {})[sku] = [then.price, rv, rival ? Math.round(rival * 1.03) : null, Math.round(price * 0.97), 0];
    });
    // остаток в прошлом: нынешний плюс всё, что с тех пор продали
    for (let n = N - 1; n >= 0; n--) { const a = N - n; left += sales[days[n]][sku][4] - sales[days[n]][sku][8] - sales[days[n]][sku][9]; if (!(o.gap && a <= o.gap[0] && a > o.gap[1])) hist[days[n]][sku][4] = Math.max(1, left % 400); }
    (hist[T] ||= {})[sku] = [price, rival, rival ? Math.round(rival * 1.03) : null, Math.round(price * 0.97), stock];
    sold.push(all);
    const sum = (x, y) => { const t = { shows: 0, all: 0, clicks: 0, cart: 0, ordered: 0, orderedSum: 0, delivered: 0, deliveredSum: 0, cancelled: 0, returned: 0 }; for (const d of days.slice(x, y)) Object.keys(t).forEach((q, n) => (t[q] += sales[d][sku][n])); return t; };
    const promos = [];
    if (i % 3 !== 2) promos.push({ id: 'p1', name: 'Декабрьские скидки', to: addDays(T, 16), in: i % 6 === 0, max: r10(price * (0.82 + (i % 5) * 0.045)), price: null });
    if (i % 4 === 1) promos.push({ id: 'p2', name: 'Выходные на Маркете', to: addDays(T, 4), in: false, max: r10(price * 0.93), price: null });
    const s30 = sum(N - 30, N);
    products.push({
      sku, name, brand: BRANDS[category][i % BRANDS[category].length] || null, category, categoryId: 1000 + cats.indexOf(category), price, old: i % 3 ? null : r10(price * 1.35), minPromo: o.minPromo || null, stock,
      url: null, dims: { length: 22, width: 14, height: 8, weight }, fees: i % 5 === 4 ? { FBS: F, FBY: F.filter((f) => f.type !== 'SORTING').map((f) => (f.type === 'MIDDLE_MILE' ? { ...f, value: f.value + 12 } : f)) } : { FBS: F },
      comp: rival ? { market: rival, marketShop: SHOPS[i % SHOPS.length], marketIsUs: !!o.us, outside: Math.round(rival * 1.03), outsideName: 'другая площадка', lowest: rival } : {},
      green: Math.round(price * (k ? Math.min(1.05, k + 0.01) : 0.97)), red: Math.round(price * 1.1), quarantine: !!o.quarantine,
      stocks: { 1: stock, 2: i % 9 === 4 ? stock + 14 : i % 3 ? stock : 0 }, bidRec: [[Math.round(boost * 0.8 + 2), 30], [Math.round(boost + 6), 60], [Math.round(boost * 1.3 + 9), 80], [Math.round(boost * 1.5 + 13), 95]],
      fact: { boostPct: boost || null, boostSrc: boost ? 'billed' : undefined, bidSetPct: boost || null, showsRub: i % 4 === 0 ? 14 + (i % 7) * 3 : null, lossRub: 11.4, lossApprox: perDay < 1, feePct: Math.round(((cut(price) / price) * 100 + (o.wrongFee || 0)) * 10) / 10, feeUnits: s30.delivered },
      promos, s30, p30: sum(N - 60, N - 30),
    });
  });

  // ---------- деньги по дню доставки: заказ доезжает за три дня; часть товаров везём сами (DBS), часть – Экспресс ----------
  const done = {}, mod = new Map(products.map((p, i) => [p.sku, i % 4 === 1 ? 'DBS' : i % 7 === 3 ? 'EXPRESS' : 'FBS']));
  for (const [d, row] of Object.entries(orders)) for (const [sku, o] of Object.entries(row)) {
    if (!o.got && !o.loss) continue;
    const e = addDays(d, 3) < T ? addDays(d, 3) : addDays(T, -1), m = mod.get(sku), org = Math.floor(o.got * 0.25), ship = m === 'DBS' ? o.got * 140 : 0;
    const x = { got: o.got, rev: o.rev, fee: o.fee, boost: o.boost, loss: o.loss, ship, org, orgRev: o.got ? (o.rev * org) / o.got : 0 };
    const r = ((done[e] ||= {})[sku] ||= { got: 0, rev: 0, fee: 0, boost: 0, loss: 0, ship: 0, bid: 0, bidRev: 0, org: 0, orgRev: 0, by: {} });
    const b = (r.by[m] ||= { got: 0, rev: 0, fee: 0, boost: 0, loss: 0, ship: 0, org: 0 });
    for (const k of Object.keys(x)) { r[k] += x[k]; if (k in b) b[k] += x[k]; }
  }

  // ---------- закупки: количество подобрано так, чтобы продажи и остатки сходились ----------
  const line = (i, qty, price) => ({ sku: products[i].sku, qty: Math.max(1, Math.round(qty)), price: Math.round(price * 100) / 100, weight: products[i].dims.weight });
  const own = LIST.map((x, i) => i).filter((i) => !LIST[i][9].noCost && !LIST[i][9].trial && !LIST[i][9].dead), third = (n) => own.filter((_, j) => j % 3 === n);
  const set = (n, part, kf, cny) => third(n).map((i) => line(i, part === 'last' ? sold[i] * 0.2 + products[i].stock : sold[i] * part, LIST[i][2] * kf * (cny ? 7.1 : 1)));
  const bat = (id, name, order, arrives, cur, rate, alloc, items, expenses) => ({ id, name, date: addDays(T, order), arrives: addDays(T, arrives), cur, rates: cur === 'USD' ? { USD: rate } : { CNY: rate, USD: 91 }, alloc, items, expenses });
  const goodsRub = (items, rate) => items.reduce((s, x) => s + x.qty * x.price * rate, 0), exp = (items, rate, a, b) => [{ name: 'Доставка до Москвы', amount: Math.round((goodsRub(items, rate) * a) / 91), cur: 'USD' }, { name: 'Пошлина и оформление', amount: Math.round((goodsRub(items, rate) * b) / 100) * 100, cur: 'RUB' }, { name: 'Комиссия за перевод', amount: Math.round((goodsRub(items, rate) * 0.02) / 100) * 100, cur: 'RUB' }];
  const mk = (id, name, order, arrives, cur, rate, alloc, items, a, b) => bat(id, name, order, arrives, cur, rate, alloc, items, exp(items, rate, a, b));
  const batches = [
    mk('b1', 'Партия 1, море', -252, -208, 'USD', 88.5, 'weight', set(0, 0.8, 0.97), 0.15, 0.09), mk('b2', 'Партия 2, поезд', -238, -206, 'USD', 88.9, 'value', set(1, 0.55, 0.98), 0.17, 0.09), mk('b3', 'Партия 3, авто', -226, -205, 'CNY', 12.4, 'value', set(2, 0.5, 0.96, true), 0.19, 0.08),
    mk('b4', 'Партия 4, авто', -118, -96, 'CNY', 12.7, 'value', set(2, 0.3, 0.99, true), 0.2, 0.08), mk('b5', 'Партия 5, поезд', -104, -72, 'USD', 90.6, 'value', set(1, 0.25, 1), 0.18, 0.1), mk('b6', 'Партия 6, море', -78, -30, 'USD', 92.4, 'weight', set(0, 'last', 1), 0.16, 0.11),
    mk('b7', 'Партия 7, авто', -60, -41, 'CNY', 12.9, 'value', set(2, 'last', 1.02, true), 0.22, 0.09), mk('b8', 'Партия 8, поезд', -52, -20, 'USD', 92.1, 'value', set(1, 'last', 1.01), 0.18, 0.1),
  ];
  const ti = LIST.findIndex((x) => x[9].trial), trial = [line(ti, sold[ti] + products[ti].stock, LIST[ti][2])];
  batches.push(mk('b9', 'Пробная партия «Кот», самолёт', -110, -95, 'USD', 90.9, 'value', trial, 0.42, 0.12));
  const way = [2, 14, 4].map((i) => line(i, [220, 60, 160][[2, 14, 4].indexOf(i)], LIST[i][2]));
  batches.push(mk('b10', 'Партия 9, поезд', -9, 18, 'USD', 91.2, 'value', way, 0.17, 0.1));

  // ---------- журнал: смены цен из истории и разные исходы ----------
  const journal = [];
  const note = (d, items, o = {}) => journal.push({ id: `demo-${journal.length + 1}`, kind: 'change', at: ago(d, 3), by: 'Вы', proposal: null, items, ...o });
  const it = (i, from, to, result = 'applied', why) => ({ sku: products[i].sku, from, to, result, ...(why ? { why } : {}) });
  LIST.forEach((x, i) => [...(x[9].move || [])].forEach((m, j, all) => note(m[0], [it(i, r10(x[4] * m[1]), j ? r10(x[4] * all[j - 1][1]) : x[4])], { proposal: j || i % 2 ? null : `demo-old-${i}`, by: 'Вы' })));
  note(41, [it(8, 1290, 1250), it(33, 890, 860), it(25, 490, 390, 'rejected', 'Шаг 20,4% больше разрешённых 15%')], { proposal: 'demo-old-a' });
  note(40, [it(8, 1250, 1290)], { kind: 'rollback' });
  note(39, [it(33, 860, 890)], { kind: 'rollback' });
  note(6, [it(40, 2190, 2390, 'quarantine', 'Маркет отправил цену в карантин. Подтвердите её в кабинете или откатите')]);
  note(5, [it(24, 2690, 2490, 'rejected', 'Цена на Маркете уже другая: 2 750 ₽ вместо 2 690 ₽')]);

  // ---------- заявки ассистента ----------
  const find = (q) => `https://market.yandex.ru/search?text=${encodeURIComponent(q)}`, P = (i, to, reason, q) => ({ sku: products[i].sku, from: products[i].price, to, reason, links: q ? [find(q)] : [] });
  const proposals = [
    { file: 'demo-2.json', data: { id: 'demo-2', created: ago(0, 2), by: 'Ассистент', comment: 'Проверил карточки конкурентов по десяти самым ходовым товарам. По четырём есть что поправить.', items: [P(1, 1590, 'Прибыль вдвое меньше цели, а у ближайшего магазина дороже. Поднимаем первым шагом, до минимума дойдём вторым.', 'лампа настольная с зажимом'), P(4, 1890, 'Дешевле соседей почти на 10%, запаса на 12 дней, новая партия только через 18. Поднять безопасно.', 'подставка для ноутбука складная'), P(36, 430, 'Ближайшая цена 459 ₽, спрос ровный. Даже плюс 40 ₽ со штуки заметно: берут по четыре в день.'), P(11, 1750, 'Конкурент снизил цену, хочу встать рядом.', 'внешний аккумулятор 10000')] } },
    { file: 'demo-1.json', data: { id: 'demo-1', created: ago(1, 4), by: 'Ассистент', comment: 'Товары, по которым запас больше чем на полгода. Предлагаю чуть снизить, до минимума есть запас.', items: [P(31, 1150, 'Запас почти на год, продажи слабые. До минимума остаётся запас.'), P(32, 1490, 'Продаётся медленнее похожих. Маржа позволяет.')] } },
    { file: 'demo-old-a.json', data: { id: 'demo-old-a', created: ago(42), by: 'Ассистент', comment: 'Снизить под конкурентов', items: [P(8, 1250, 'Конкурент дешевле'), P(33, 860, 'Конкурент дешевле')] } },
    { file: 'demo-old-b.json', data: { id: 'demo-old-b', created: ago(12), by: 'Ассистент', comment: 'Распродать ночники', items: [P(2, 1450, 'Мало продаж')] } },
  ];
  const decisions = { 'demo-old-a': { at: ago(41), by: 'Вы', items: { 'DM-109': 'принято', 'DM-134': 'принято' } }, 'demo-old-b': { at: ago(11), by: 'Вы', rejected: true, why: 'Не хочу распродавать, везём новую партию' } };

  // ---------- отчёты Маркета ----------
  const geo = [['Москва', 0.41], ['Санкт-Петербург', 0.17], ['Екатеринбург', 0.09], ['Казань', 0.07], ['Ростов-на-Дону', 0.06], ['Новосибирск', 0.05], ['Краснодар', 0.04]].map(([name, k]) => { const n = products.reduce((t, p) => t + p.s30.delivered, 0); return { name, n: Math.round(n * k), rev: Math.round(n * k * 1450) }; });
  const report = (period, from, to) => {
    const t = { gmv: 0, n: 0, fee: 0, boost: 0, shows: 0, cart: 0, q: 0 };
    for (const d of days) if (d >= from && d <= to) { for (const v of Object.values(sales[d])) { t.shows += v[0]; t.cart += v[3]; t.q += v[4]; } for (const x of Object.values(done[d] || {})) { t.gmv += x.rev; t.n += x.got; t.fee += x.fee; t.boost += x.boost; } }
    const ads = t.gmv * 0.012;
    return { period, gmv: Math.round(t.gmv), ordersDelivered: t.n, orderItemsDelivered: t.n, ordersAvgPrice: Math.round(t.gmv / (t.n || 1)), servicesWithoutPromotion: Math.round(t.fee), promotionServices: Math.round(t.boost + ads), boost: Math.round(t.boost), promotionWithShows: Math.round(ads), shows: t.shows, toCartConversion: Math.round((t.cart / t.shows) * 1000) / 10, toOrderConversion: Math.round((t.q / t.cart) * 1000) / 10 };
  };
  const ru = (d) => d.split('-').reverse().join('.'), weeks = [1, 2, 3, 4, 5, 6, 7, 8].map((w) => { const a = addDays(T, -7 * w), b = addDays(a, 6); return report(`${ru(a)} — ${ru(b)}`, a, b); });
  const months = [...new Set(days.map((d) => d.slice(0, 7)))].slice(1).map((m) => report(new Date(`${m}-15`).toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' }).replace(' г.', ''), `${m}-01`, `${m}-31`)).reverse();
  const rank = Object.fromEntries(cats.slice(0, 5).map((c, i) => [1000 + i, { name: c, updated: T, rows: [{ day: addDays(T, -1), position: [41, 118, 73, 205, 64][i], sellersCount: [630, 1480, 2120, 1790, 910][i], share: [0.7, 0.3, 0.4, 0.1, 0.5][i], gmv: 5400, nearestCompetitorGmv: 5900 }] }]));

  // ассистент проверил конкурентов у двух товаров: у второго «лучшая цена» Маркета оказалась подделкой
  const two = products.filter((p) => p.comp?.market && !p.comp.marketIsUs).slice(0, 2);
  if (two.length === 2) {
    const [a, b] = two, link = (n) => `https://market.yandex.ru/search?text=${encodeURIComponent(n)}`;
    b.comp = { ...b.comp, market: r10(b.price * 0.42), marketShop: 'ДешевлеВсех', lowest: r10(b.price * 0.42) };
    attachVerified(products, [{ file: 'demo.json', data: { items: [
      { sku: a.sku, checked: addDays(T, -2), price: a.comp.market, seller: a.comp.marketShop, link: link(a.name), note: 'Посмотрел 3 предложения на карточке и поиск по названию.', sellers: [{ name: a.comp.marketShop, price: a.comp.market, years: 5, verdict: 'оригинал', why: '5 лет на Маркете, цена как у остальных', link: link(a.name) }, { name: 'Свет и Дом', price: r10(a.comp.market * 1.06), years: 3, verdict: 'оригинал', why: '3 года на Маркете, много отзывов' }] },
      { sku: b.sku, checked: addDays(T, -1), price: r10(b.price * 0.97), seller: 'Уютный дом', link: link(b.name), note: 'Самое дешёвое предложение – подделка.', sellers: [{ name: 'Уютный дом', price: r10(b.price * 0.97), years: 4, verdict: 'оригинал', why: '4 года на Маркете', link: link(b.name) }, { name: 'ДешевлеВсех', price: r10(b.price * 0.42), years: 0.3, verdict: 'подделка', why: 'в 2,4 раза дешевле, из-за рубежа, магазину 4 месяца' }] },
    ] } }], T);
  }

  // ---------- услуги Маркета с магазина, невыкупы, отзывы, склад ----------
  const svc = { days: {}, sheets: { placement: { name: 'Размещение товара', kind: 'order' }, boost: { name: 'Буст продаж', kind: 'order' }, 'cpm-boost': { name: 'Буст показов', kind: 'ads' }, business_subscription: { name: 'Подписка', kind: 'store' }, personal_manager: { name: 'Персональный менеджер', kind: 'store' } } };
  for (const d of days) {
    const l = Object.values(done[d] || {}), sum = (k) => Math.round(l.reduce((t, x) => t + x[k], 0) * 100) / 100, got = Object.entries(done[d] || {}).reduce((t, [k, x]) => t + (products.find((p) => p.sku === k).fact.showsRub || 0) * x.got, 0);
    svc.days[d] = { placement: [Math.round((sum('fee') + sum('loss')) * 70) / 100, Math.round((sum('fee') + sum('loss')) * 30) / 100, 0], boost: [sum('boost'), 0, 0], 'cpm-boost': [Math.round(got), 0, 210], ...(d.endsWith('-03') ? { business_subscription: [6990, 0, 0] } : {}), ...(d.endsWith('-28') ? { personal_manager: [10000, 0, 0] } : {}) };
  }
  const RW = ['DOES_NOT_FIT', 'BAD_QUALITY', 'DAMAGE_DELIVERY', 'DOES_NOT_FIT'], returns = [];
  products.forEach((p, i) => { for (let j = 0; j < (LIST[i][9].back ? 9 : i % 4); j++) { const made = addDays(T, -3 - ((i * 7 + j * 11) % 80)); returns.push({ id: 9000 + returns.length, order: 700000 + returns.length, type: j % 4 === 3 ? 'RETURN' : 'UNREDEEMED', made, upd: addDays(made, 6) < T ? addDays(made, 6) : T, st: addDays(made, 9) < T ? 'PICKED' : j % 2 ? 'IN_TRANSIT' : 'READY_FOR_PICKUP', till: addDays(made, 9) < T ? null : addDays(T, 2 + (i % 9)), items: [{ sku: p.sku, n: 1, ...(j % 4 === 3 ? { why: RW[i % 4] } : {}) }] }); } });
  const feedback = { updated: ago(0, 1), skus: {}, last: [] };
  products.forEach((p, i) => { const n = 4 + (i * 5) % 23, low = LIST[i][9].back ? 3 : i % 11 === 3 ? 2 : 0, five = Math.round((n - low) * 0.8), four = n - low - five; feedback.skus[p.sku] = { n, avg: Math.round(((five * 5 + four * 4 + low * 2) / n) * 100) / 100, stars: [0, low, 0, four, five], n90: Math.ceil(n / 2), avg90: Math.round(((five * 5 + four * 4 + low * 2.4) / n) * 100) / 100 }; if (low) feedback.last.push({ id: 100 + i, sku: p.sku, at: addDays(T, -2 - (i % 20)), rating: 2, text: ['Пришло с царапиной, упаковка мятая.', 'Не как на фото, цвет темнее.', 'Работает, но шумит.'][i % 3], answered: i % 2 === 0 }); });
  const stockLog = products.slice(0, 30).flatMap((p, i) => { const date = addDays(T, -14), base = Math.max(0, p.stock + days.filter((d) => d > date).reduce((t, d) => t + (orders[d]?.[p.sku]?.out || 0), 0) - returns.filter((x) => x.st === 'PICKED' && x.upd > date && x.items[0].sku === p.sku).length - batches.filter((b) => b.arrives > date && b.arrives <= T).reduce((t, b) => t + (b.items.find((x) => x.sku === p.sku)?.qty || 0), 0)); return [{ id: `st-${i}`, date, kind: 'count', sku: p.sku, qty: base + (i === 7 ? 4 : 0), note: 'пересчитали на полке' }]; });
  stockLog.push({ id: 'st-out-1', date: addDays(T, -6), kind: 'out', sku: products[5].sku, qty: 2, note: 'брак, треснул корпус' }, { id: 'st-in-1', date: addDays(T, -4), kind: 'in', sku: products[9].sku, qty: 1, note: 'нашлась при уборке' });

  const now = ago(0, 1), part = (title, note, d = 0) => ({ title, ok: ago(d, 1), note: note || null });
  const sku = (n) => products[n].sku, at = (f) => LIST.findIndex((x) => x[9][f]);
  return {
    products, sales, hist, orders, done, proposals, batches, decisions, journal, state: { ok: true, at: ago(5) }, editLog: [],
    // ассистент уточнил себестоимость по закупочному документу и добавил подарок в упаковку
    edits: [{ file: 'demo-e1.json', data: { id: 'demo-e1', created: ago(0, 3), by: 'Ассистент', asked: 'Поправь себес у зарядника по накладной и у фонаря по счёту', comment: 'Себестоимость по накладной вместо круглой цифры, подарок – в расходы на штуку.', items: [{ sku: sku(13), set: { cost: 612.5, extraRub: 37 }, why: 'Накладная: 580 ₽ за штуку и 650 ₽ доставки на 20 шт. Подарок 25 ₽ и упаковка 12 ₽ на каждую продажу.' }, { sku: sku(at('dead')), set: { cost: 241 }, why: 'Владелец прислал счёт: 241 ₽ вместо 372 ₽.' }] } }],
    meta: { business: { name: 'Демо-магазин', onlyDefaultPrice: true, subscription: 'NONE' }, shops: [{ id: 1, name: 'Демо-магазин', model: 'FBS' }, { id: 2, name: 'Демо DBS', model: 'DBS' }], date: T },
    svc, returns, feedback, stock: stockLog, robot: [], mirror: null,
    keys: { at: ago(0, 5), price: { set: true, ok: true, scopes: ['PRICING'], error: null }, feedback: { set: false, ok: false, error: 'Секрета нет' } },
    status: { ok: true, updated: now, parts: { shops: part('Магазины и кабинет'), catalog: part('Каталог и цены', `товаров: ${products.length}`), quarantine: part('Карантин цен', 'в карантине: 1'), stocks: part('Остатки'), fees: part('Тарифы Маркета'), orders: part('Заказы и фактические комиссии'), promos: part('Акции', 'акций: 2'), market: part('Цены конкурентов', `цены рынка есть у ${products.length - 1} из ${products.length} товаров`), sales: part('Показы и продажи по дням'), boost: part('Расходы на буст продаж'), shows: part('Расходы на буст показов'), weeks: part('Показатели по неделям'), months: part('Показатели по месяцам', '', 2), returns: part('Невыкупы и возвраты'), reviews: part('Отзывы'), rank: { title: 'Место в категории', ok: ago(1, 1), error: 'Маркет готовил отчёт дольше 10 минут', failed: now } } },
    shop: { weeks, months, geo, rank, quality: { 1: { rating: 98, date: addDays(T, -1), items: [['FBS_CANCELLATION_RATE', 0.4], ['FBS_LATE_SHIP_RATE', 1.8]] } } },
    settings: {
      ...structuredClone(DEFAULT_SETTINGS), target: { mode: 'price', pct: 18 }, extraRub: 12, supply: { lead: 32, cover: 45 }, fixed: [{ id: 'help', name: 'Ассистент', rub: 9000, from: addDays(T, -70).slice(0, 7), to: null }],
      sku: { [sku(at('dead'))]: { cost: 372 }, [sku(at('hold'))]: { hold: true }, [sku(at('trial'))]: { targetPct: 5 }, [sku(13)]: { targetPct: 22 } },
      views: [{ id: 'v1', name: 'Мало зарабатывают', view: { by: 'sku', cols: ['margin', 'profit', 'ordered', 'drr', 'price', 'min'], q: '', category: '', abc: '', conds: [{ m: 'margin', op: '<', v: 15 }, { m: 'ordered', op: '>', v: 20 }], sort: 'margin', dir: 'up', chart: null } }, { id: 'v2', name: 'Итоги по месяцам', view: { by: 'month', cols: ['profit', 'rev', 'margin', 'ordered', 'missedProfit'], q: '', category: '', abc: '', conds: [], sort: 'name', dir: 'up', chart: 'profit' } }],
    },
    limits: { ...structuredClone(DEFAULT_LIMITS), blocked: [sku(at('hold'))] },
    reviews: { cfg: {}, state: null, log: [] },
  };
}

export class Demo {
  constructor() { this.db = build(); this.by = 'Вы'; }
  async load() { return structuredClone(this.db); }
  async more() { return null; }
  async saveSettings(fn) { return structuredClone((this.db.settings = fn(structuredClone(this.db.settings)))); }
  async saveLimits(fn) { return structuredClone((this.db.limits = fn(structuredClone(this.db.limits)))); }
  async saveBatches(fn) { return structuredClone((this.db.batches = fn(structuredClone(this.db.batches)))); }
  async saveStock(fn) { return structuredClone((this.db.stock = fn(structuredClone(this.db.stock)))); }
  async checkKeys() { const at = new Date().toISOString(); this.db.keys = { ...this.db.keys, at: new Date(Date.now() + 1000).toISOString() }; return at; }
  async keys() { return structuredClone(this.db.keys); }
  async decide(id, d) { this.db.decisions[id] = d; return structuredClone(this.db.decisions); }
  async saveReviews(fn) { return structuredClone((this.db.reviews.cfg = fn(structuredClone(this.db.reviews.cfg)))); }
  async applyEdits(entries) { const at = new Date().toISOString(); this.db.editLog = [...this.db.editLog, ...entries.map((e) => ({ ...e, state: 'applied', at }))]; return this.putEdits(entries, 'after'); }
  putEdits(entries, way) {
    const r = putChanges(editState({ ...this.db, reviews: this.db.reviews.cfg }), entries.flatMap((e) => (way === 'after' ? e.changes : [...e.changes].reverse())), way);
    Object.assign(this.db, { settings: r.settings, batches: r.batches, limits: r.limits, stock: r.stock }); this.db.reviews.cfg = r.reviews;
    return structuredClone({ ...r, log: this.db.editLog });
  }
  async revertEdit(entry) { this.db.editLog = this.db.editLog.map((e) => (e.id === entry.id ? { ...e, state: 'reverted', revertedAt: new Date().toISOString() } : e)); return this.putEdits([entry], 'before'); }
  async seenEdits(ids) { this.db.editLog = this.db.editLog.map((e) => (ids.includes(e.id) ? { ...e, seen: true } : e)); return structuredClone(this.db.editLog); }
  async approve({ items, kind = 'change', proposal = null }) {
    const id = newId(), at = new Date().toISOString();
    const rows = items.map((i) => {
      const p = this.db.products.find((x) => x.sku === i.sku);
      const errs = checkChange(i, { limits: this.db.limits, current: p.price, kind });
      if (errs.length) return { sku: i.sku, from: i.from, to: i.to, result: 'rejected', why: errs.join('. ') };
      p.price = i.to;
      return { sku: i.sku, from: i.from, to: i.to, min: i.min, result: 'applied' };
    });
    this.db.journal.push({ id, kind, at, by: this.by, proposal, items: rows });
    return { id };
  }
  async result(id) { return structuredClone(this.db.journal.find((e) => e.id === id)); }
}
