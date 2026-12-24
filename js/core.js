// Ядро «Моржи»: себестоимость, минимальная цена, советы, проверка заявок.
// Один и тот же файл используют интерфейс, сборщик (tools/core.mjs) и исполнитель (core.mjs).
// Правится только здесь, копии делает tools/sync.mjs.

export const CORE_VERSION = 4;

export const DEFAULT_SETTINGS = {
  v: 1,
  target: { mode: 'price', pct: 25 }, // mode: 'price' — процент от цены продажи, 'cost' — от себестоимости
  tax: { usn: 6, vat: 0 }, // УСН «Доходы» и НДС внутри цены, в процентах
  costMethod: 'last', // 'last' — последняя партия, 'avg' — среднее по партиям
  extraRub: 0, // упаковка и доставка до склада Маркета, ₽ на штуку
  boost: { mode: 'fact', pct: 0 }, // буст продаж: 'fact' — по отчёту Маркета, 'manual' — своя ставка, 'off' — не считать
  shows: { mode: 'fact', rub: 0 }, // буст показов: ₽ на проданную штуку
  loss: { mode: 'fact', rub: 0 }, // невыкупы и возвраты: ₽ на проданную штуку
  undercutRub: 0, // на сколько рублей вставать ниже конкурента
  supply: { lead: 30, cover: 30 }, // запасы: сколько дней едет новая партия и на сколько дней продаж её брать
  stockMode: 'one', // остаток: 'one' – один склад на все магазины кабинета, 'sum' – у магазинов разные склады, складываем
  fixed: [], // постоянные расходы магазина мимо Маркета: [{ id, name, rub, from: 'ГГГГ-ММ', to: 'ГГГГ-ММ' или null }], ₽ в месяц
  texts: {}, // свои надписи в интерфейсе: { 'как в Морже': 'как хочет владелец' }
  views: [], // сохранённые виды таблицы показателей
  sku: {}, // свои значения у товара: { [sku]: { targetPct, targetMode, boostPct, showsRub, extraRub, cost, hold, note } }
};

export const DEFAULT_LIMITS = {
  v: 1,
  stop: false, // стоп-кран: исполнитель ничего не меняет
  maxStepPct: 15, // максимальное изменение за раз
  minHours: 12, // как часто можно менять один товар
  maxPerDay: 100, // сколько изменений в сутки на весь кабинет
  approvalHours: 24, // сколько часов действует подтверждение
  allowBelowMin: false, // разрешать цену ниже минимальной
  blocked: [], // товары, которые не трогаем
};

export const r2 = (x) => Math.round((x + Number.EPSILON) * 100) / 100;
export const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const pos = (x) => isNum(x) && x > 0;

// «1 234,50 ₽» → 1234.5; пусто и мусор → null
export function num(x) {
  if (isNum(x)) return x;
  if (x == null) return null;
  const s = String(x).replace(/[\s  ₽%]/g, '').replace(',', '.');
  if (!/^[+-]?\d+(\.\d+)?$/.test(s)) return null;
  return parseFloat(s);
}

// ---------- себестоимость ----------
// Партия: { id, date, name, cur, rates: {USD: 92.1}, items: [{ sku, qty, price, weight }], expenses: [{ name, amount, cur }], alloc }
// arrives — когда партия пришла или придёт на склад, необязательно.
// price — цена за штуку в валюте партии. alloc: как делить расходы — 'value' | 'qty' | 'weight'.

export function rateOf(batch, cur) {
  if (!cur || cur === 'RUB') return 1;
  const r = batch.rates?.[cur];
  return pos(r) ? r : null;
}

export function batchErrors(b) {
  const e = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date || '')) e.push('Укажите дату закупки');
  if (!b.items?.length) e.push('Добавьте хотя бы один товар');
  const seen = new Set();
  for (const it of b.items || []) {
    if (!it.sku) e.push('У товара не выбран SKU');
    else if (seen.has(it.sku)) e.push(`Товар ${it.sku} добавлен дважды`);
    seen.add(it.sku);
    if (!pos(it.qty) || !Number.isInteger(it.qty)) e.push(`${it.sku || 'Товар'}: количество должно быть целым и больше нуля`);
    if (!isNum(it.price) || it.price < 0) e.push(`${it.sku || 'Товар'}: укажите цену за штуку`);
  }
  for (const x of b.expenses || []) if (!isNum(x.amount) || x.amount < 0) e.push(`Расход «${x.name || 'без названия'}»: укажите сумму`);
  for (const c of new Set([b.cur, ...(b.expenses || []).map((x) => x.cur)])) if (rateOf(b, c) == null) e.push(`Нет курса ${c}`);
  return e;
}

// → { goods, expenses, total, qty, items: [{ sku, qty, goodsUnit, expUnit, unit }] } в рублях
export function batchCost(b, weights = {}) {
  if (batchErrors(b).length) return null;
  const k = rateOf(b, b.cur);
  const rows = b.items.map((it) => ({ sku: it.sku, qty: it.qty, goods: it.qty * it.price * k, w: (it.weight || weights[it.sku] || 0) * it.qty }));
  const goods = rows.reduce((s, r) => s + r.goods, 0);
  const qty = rows.reduce((s, r) => s + r.qty, 0);
  const exp = (b.expenses || []).reduce((s, x) => s + x.amount * rateOf(b, x.cur), 0);
  let alloc = b.alloc || 'value';
  if (alloc === 'weight' && rows.some((r) => !(r.w > 0))) alloc = 'value'; // вес известен не у всех — делим по стоимости
  if (alloc === 'value' && !(goods > 0)) alloc = 'qty';
  const base = { value: (r) => r.goods / goods, qty: (r) => r.qty / qty, weight: (r) => r.w / rows.reduce((s, x) => s + x.w, 0) }[alloc];
  return {
    goods: r2(goods), expenses: r2(exp), total: r2(goods + exp), qty, alloc,
    items: rows.map((r) => {
      const e = exp * base(r);
      return { sku: r.sku, qty: r.qty, goodsUnit: r2(r.goods / r.qty), expUnit: r2(e / r.qty), unit: r2((r.goods + e) / r.qty) };
    }),
  };
}

// Себестоимость товара и откуда она взялась.
// Партию, которая ещё едет, не считаем: сейчас продаётся прежняя. Исключение – других партий нет.
const msk = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
export function costOf(sku, { batches = [], settings = DEFAULT_SETTINGS, weights = {}, product, today = msk() } = {}) {
  const own = settings.sku?.[sku]?.cost;
  if (pos(own)) return { value: own, src: 'manual', label: 'задана вручную' };
  const mine = batches.filter((b) => b.items?.some((i) => i.sku === sku)), here = mine.filter((b) => !(b.arrives > today));
  const list = (here.length ? here : mine)
    .map((b) => ({ b, c: batchCost(b, weights) }))
    .filter((x) => x.c)
    .sort((a, z) => (a.b.date < z.b.date ? 1 : a.b.date > z.b.date ? -1 : 0));
  if (list.length) {
    const pick = (x) => x.c.items.find((i) => i.sku === sku);
    if (settings.costMethod === 'avg' && list.length > 1) {
      let q = 0, s = 0;
      for (const x of list) { const i = pick(x); q += i.qty; s += i.qty * i.unit; }
      return { value: r2(s / q), src: 'avg', label: `среднее по ${list.length} партиям` };
    }
    const i = pick(list[0]);
    return { value: i.unit, src: 'batch', label: `партия от ${list[0].b.date.split('-').reverse().join('.')}`, batchId: list[0].b.id };
  }
  const m = (product?.marketCost || 0) + (product?.marketExtra || 0);
  if (m > 0) return { value: m, src: 'market', label: 'из кабинета Маркета' };
  return null;
}

// ---------- услуги Маркета ----------
// Услуга: { type, kind: 'pct' | 'rub' | 'lin', value, add, min, max }. 'lin' — линейно: add + value% от цены.
export const FEE_NAMES = {
  FEE: 'Размещение на витрине',
  AGENCY_COMMISSION: 'Приём платежа',
  PAYMENT_TRANSFER: 'Перевод платежа',
  DELIVERY_TO_CUSTOMER: 'Доставка покупателю',
  CROSSREGIONAL_DELIVERY: 'Доставка между регионами',
  EXPRESS_DELIVERY: 'Экспресс-доставка',
  SORTING: 'Обработка заказа',
  MIDDLE_MILE: 'Средняя миля',
  ITEM_BOOKING: 'Бронирование товара',
};

export function feeAt(f, price) {
  let v = f.kind === 'rub' ? f.value : (price * f.value) / 100 + (f.add || 0);
  if (isNum(f.min)) v = Math.max(v, f.min);
  if (isNum(f.max)) v = Math.min(v, f.max);
  return Math.max(0, v);
}

// Ответ калькулятора Маркета для двух цен → услуги, которые можно пересчитать для любой цены.
// Если параметры тарифа не сходятся с суммой, берём прямую через две точки.
export function normalizeFees(t1, p1, t2, p2) {
  const group = (ts) => {
    const g = {};
    for (const t of ts || []) if (isNum(t.amount)) (g[t.type] ||= []).push(t);
    return g;
  };
  const g1 = group(t1), g2 = group(t2);
  const out = [];
  for (const type of Object.keys(g1)) {
    // у одной услуги бывает несколько тарифов (например, по способу отгрузки) — берём самый дорогой, чтобы минимум был с запасом
    const a = g1[type].reduce((m, t) => (t.amount > m.amount ? t : m));
    const par = Object.fromEntries((a.parameters || []).map((p) => [p.name, p.value]));
    const val = num(par.value);
    const f = { type, variants: g1[type].length };
    if (par.valueType === 'relative' && val != null) Object.assign(f, { kind: 'pct', value: val, min: num(par.minValue), max: num(par.maxValue) });
    else Object.assign(f, { kind: 'rub', value: a.amount });
    for (const k of ['min', 'max']) if (f[k] == null) delete f[k];
    const b = g2[type]?.reduce((m, t) => (t.amount > m.amount ? t : m));
    const ok = (p, amt) => Math.abs(feeAt(f, p) - amt) <= Math.max(1, amt * 0.01);
    if (b && p2 !== p1 && !(ok(p1, a.amount) && ok(p2, b.amount))) {
      const k = ((b.amount - a.amount) / (p2 - p1)) * 100;
      out.push({ type, variants: f.variants, kind: 'lin', value: k, add: a.amount - (p1 * k) / 100 });
    } else out.push(f);
  }
  return out;
}

// ---------- условия расчёта для товара ----------
const mix = (own, mode, manual, fact) => {
  if (isNum(own)) return { value: own, src: 'own' };
  if (mode === 'manual') return { value: manual || 0, src: 'manual' };
  if (mode === 'off') return { value: 0, src: 'off' };
  return isNum(fact) ? { value: fact, src: 'fact' } : { value: 0, src: 'none' };
};

export function termsOf(product, settings = DEFAULT_SETTINGS) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const o = s.sku?.[product.sku] || {};
  return {
    mode: o.targetMode || s.target.mode,
    pct: isNum(o.targetPct) ? o.targetPct : s.target.pct,
    usn: s.tax.usn || 0,
    vat: s.tax.vat || 0,
    extra: isNum(o.extraRub) ? o.extraRub : s.extraRub || 0,
    boost: mix(o.boostPct, s.boost.mode, s.boost.pct, product.fact?.boostPct),
    shows: mix(o.showsRub, s.shows.mode, s.shows.rub, product.fact?.showsRub),
    loss: mix(undefined, s.loss.mode, s.loss.rub, product.fact?.lossRub),
  };
}

// доля цены, которая уходит в налоги
export function taxShare(usn, vat) {
  const v = vat > 0 ? vat / (100 + vat) : 0;
  return v + (1 - v) * (usn / 100);
}

// Разбор цены по статьям. fees — услуги одной модели работы.
export function breakdown(price, cost, fees, t) {
  const rows = (fees || []).map((f) => ({ id: f.type, name: FEE_NAMES[f.type] || f.type, sum: r2(feeAt(f, price)), group: 'market' }));
  const add = (id, name, sum, group) => { if (sum > 0.004) rows.push({ id, name, sum: r2(sum), group }); };
  add('boost', 'Буст продаж', (price * t.boost.value) / 100, 'promo');
  add('shows', 'Буст показов', t.shows.value, 'promo');
  add('loss', 'Невыкупы и возвраты', t.loss.value, 'market');
  add('extra', 'Упаковка и доставка до склада', t.extra, 'own');
  const vat = t.vat > 0 ? (price * t.vat) / (100 + t.vat) : 0;
  add('vat', 'НДС', vat, 'tax');
  add('usn', 'УСН', ((price - vat) * t.usn) / 100, 'tax');
  const spent = rows.reduce((s, x) => s + x.sum, 0);
  const profit = r2(price - cost - spent);
  return { price, cost, rows, spent: r2(spent), profit, pctPrice: price > 0 ? (profit / price) * 100 : 0, pctCost: cost > 0 ? (profit / cost) * 100 : 0 };
}

function gap(price, cost, fees, t) {
  let x = price - cost - t.extra - t.shows.value - t.loss.value - (price * t.boost.value) / 100 - price * taxShare(t.usn, t.vat);
  for (const f of fees || []) x -= feeAt(f, price);
  return x - (t.mode === 'cost' ? (cost * t.pct) / 100 : (price * t.pct) / 100);
}

const MAX_PRICE = 10_000_000;

// Минимальная цена в целых рублях, при которой цель по прибыли выполняется. null — цель недостижима.
export function minPrice(cost, fees, t) {
  if (!pos(cost)) return null;
  if (gap(MAX_PRICE, cost, fees, t) < 0) return null;
  let lo = 0, hi = MAX_PRICE;
  while (hi - lo > 1) {
    const m = Math.floor((lo + hi) / 2);
    if (gap(m, cost, fees, t) >= -1e-6) hi = m; else lo = m;
  }
  return hi;
}

const without = (t, ...keys) => ({ ...t, ...Object.fromEntries(keys.map((k) => [k, { value: 0, src: 'off' }])) });
const modelsOf = (product) => Object.entries(product.fees || {}).filter(([, f]) => f?.length);

// Минимум по самой дорогой модели работы. p: null — цель недостижима хотя бы в одной модели.
function worstMin(models, cost, t) {
  let best = { p: 0, m: null };
  for (const [m, f] of models) {
    const p = minPrice(cost, f, t);
    if (p == null) return { p: null, m };
    if (p > best.p) best = { p, m };
  }
  return best;
}

// Полный расчёт товара. Если товар продаётся по нескольким моделям, минимум берём по самой дорогой.
export function calc(product, ctx) {
  const t = termsOf(product, ctx.settings);
  const cost = costOf(product.sku, { ...ctx, product });
  const models = modelsOf(product);
  const out = { sku: product.sku, terms: t, cost, min: null, minNoPromo: null, minBoost: null, zero: null, model: null, fees: null, now: null };
  if (!cost) return { ...out, why: 'cost' };
  if (!models.length) return { ...out, why: 'fees' };
  const worst = (tt) => worstMin(models, cost.value, tt);
  const full = worst(t);
  out.min = full.p;
  out.model = full.m;
  out.fees = product.fees[full.m];
  out.minNoPromo = worst(without(t, 'boost', 'shows')).p;
  out.minBoost = worst(without(t, 'shows')).p;
  // цена, при которой ноль: ниже неё каждая продажа в убыток
  out.zero = worst({ ...t, pct: 0 }).p;
  if (full.p == null) out.why = 'target';
  if (pos(product.price)) out.now = breakdown(product.price, cost.value, out.fees, t);
  return out;
}

// ---------- буст и акции под цель ----------
// Ставка буста продаж – процент от цены продажи, Маркет берёт его с доставленного заказа.
// Аукцион второй цены: списывают не больше ставки, поэтому считать по полной ставке – с запасом.

// Самая большая ставка буста (%, вниз до сотых), при которой на цене price цель ещё выполняется.
// Буст показов, невыкупы, упаковка и налог остаются как в условиях t. 0 – места под буст нет. null – не посчитать.
export function maxBoost(price, cost, fees, t) {
  if (!pos(price) || !pos(cost)) return null;
  const g = gap(price, cost, fees, { ...t, boost: { value: 0, src: 'off' } });
  return Math.max(0, Math.floor((g / price) * 10000 + 1e-6) / 100);
}

// То же для товара: по самой дорогой модели работы
export function boostRoom(product, c, price) {
  if (!c?.cost || !pos(price)) return null;
  let room = null;
  for (const [, f] of modelsOf(product)) { const b = maxBoost(price, c.cost.value, f, c.terms); if (room == null || b < room) room = b; }
  return room;
}

// Лесенка: при какой ставке буста какая самая низкая цена ещё держит цель.
// Это и есть «минимум для акций»: ниже него Маркет не должен опускать цену товара в акции.
export const BOOST_STEPS = [0, 2, 4, 6, 8, 10, 12, 15, 20];
export function floorsByBoost(product, c, steps = BOOST_STEPS) {
  if (!c?.cost) return null;
  const models = modelsOf(product);
  if (!models.length) return null;
  return Object.fromEntries(steps.map((b) => [String(b), worstMin(models, c.cost.value, { ...c.terms, boost: { value: b, src: 'own' } }).p]));
}

// «Что если»: свой себес, цена или ставка буста для одного товара. Ничего не сохраняет.
export function whatIf(product, ctx, { cost, price, boost } = {}) {
  const s = { ...DEFAULT_SETTINGS, ...ctx.settings };
  const own = { ...(s.sku?.[product.sku] || {}) };
  if (pos(cost)) own.cost = cost;
  if (isNum(boost) && boost >= 0) own.boostPct = boost;
  const settings = { ...s, sku: { ...s.sku, [product.sku]: own } };
  const p = pos(price) ? { ...product, price } : product;
  const c = calc(p, { ...ctx, settings });
  return { p, c, room: boostRoom(p, c, p.price), floors: floorsByBoost(p, c) };
}

// ---------- правки данных от ассистента ----------
// Ассистент по просьбе владельца меняет почти всё, кроме ключей и кода: присылает файл edits/<id>.json
// { id, created, by, comment, asked: 'что попросил владелец, своими словами',
//   items: [{ sku, set: { cost, targetPct, targetMode, boostPct, showsRub, extraRub, hold }, why }],
//   batches: [{ op: 'put', batch: { id, date, name, cur, rates, items, expenses, alloc, arrives }, why } | { op: 'del', id, why }],
//   settings: [{ path: 'target.pct', to: 20, why }], limits: [{ path: 'maxStepPct', to: 20, why }],
//   stock: [{ op: 'put', rec: { id, date, kind, sku, qty, note }, why } | { op: 'del', id, why }],
//   texts: [{ from: 'как в Морже', to: 'как надо' или null, why }], reviews: { texts: [...], why } }
// null в set – убрать своё значение товара и брать общее. Сводка учитывает правку сразу, подлинник у исполнителя
// меняет Моржа, когда её открывают, и пишет в журнал правок: что было, что стало, можно вернуть.
export const EDIT_FIELDS = { cost: [0.01, 1e6], targetPct: [0, 1000], targetMode: ['price', 'cost'], boostPct: [0, 100], showsRub: [0, 1e5], extraRub: [0, 1e5], hold: 'bool' };
export const EDIT_NAMES = { cost: 'Себестоимость вручную', targetPct: 'Цель по прибыли, %', targetMode: 'Цель считать от', boostPct: 'Ставка буста продаж, %', showsRub: 'Буст показов, ₽ на штуку', extraRub: 'Упаковка, подарок и доставка до склада, ₽ на штуку', hold: 'Не давать советов' };
export const EDIT_BIG = 0.3; // себестоимость или минимальная цена сдвинулась больше чем на 30% – помечаем в Морже
const BATCH_ID = /^[\w.-]{1,60}$/;
const CUR = /^[A-Z]{3}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

// Настройки и лимиты, которые можно менять правкой: [название, вид, границы]. big – крупное изменение, помечаем на «Обзоре».
const N = (name, min, max, more) => ({ name, kind: 'num', min, max, ...more }), P1 = (name, list, more) => ({ name, kind: 'pick', list, ...more }), B1 = (name, more) => ({ name, kind: 'bool', ...more });
const MODE = { fact: 'по факту', manual: 'своё значение', off: 'не учитывать' };
export const SET_FIELDS = {
  'target.pct': N('Цель по прибыли, %', 0, 1000, { big: true }), 'target.mode': P1('Процент прибыли считать от', { price: 'цены продажи', cost: 'себестоимости' }, { big: true }),
  'tax.usn': N('УСН «Доходы», %', 0, 50, { big: true }), 'tax.vat': N('НДС внутри цены, %', 0, 50, { big: true }),
  costMethod: P1('Если закупок несколько', { last: 'себестоимость последней', avg: 'средняя себестоимость' }), extraRub: N('Упаковка и путь до склада, ₽ на штуку', 0, 1e5),
  'boost.mode': P1('Буст продаж в расчёте', MODE), 'boost.pct': N('Буст продаж, своя ставка, %', 0, 100), 'shows.mode': P1('Буст показов в расчёте', MODE), 'shows.rub': N('Буст показов, ₽ на штуку', 0, 1e5),
  'loss.mode': P1('Невыкупы в расчёте', MODE), 'loss.rub': N('Невыкупы, ₽ на штуку', 0, 1e5), undercutRub: N('Вставать ниже конкурента на, ₽', 0, 1e5),
  'supply.lead': N('Сколько едет новая партия, дней', 0, 365), 'supply.cover': N('На сколько дней продаж брать', 1, 365),
  stockMode: P1('Остатки по магазинам', { one: 'один склад на все магазины', sum: 'склады разные, складывать' }), fixed: { name: 'Постоянные расходы', kind: 'fixed' },
};
export const LIMIT_FIELDS = {
  stop: B1('Стоп-кран', { big: true }), maxStepPct: N('Максимальный шаг цены за раз, %', 1, 50, { big: true }), minHours: N('Один товар не чаще, чем раз в, ч', 0, 720), maxPerDay: N('Изменений цен в сутки', 0, 10000),
  approvalHours: N('Сколько часов действует подтверждение цены', 1, 72), allowBelowMin: B1('Разрешать цену ниже минимальной', { big: true }), blocked: { name: 'Не трогать товары', kind: 'skus' },
};
export const getPath = (o, path) => path.split('.').reduce((x, k) => x?.[k], o);
export function setPath(o, path, v) { const [k, ...rest] = path.split('.'); return { ...o, [k]: rest.length ? setPath(o?.[k] || {}, rest.join('.'), v) : v }; }

// Постоянные расходы: список целиком. → { list, errors }
export function cleanFixed(list) {
  const e = [], out = [], seen = new Set();
  if (!Array.isArray(list)) return { list: [], errors: ['нужен список расходов'] };
  for (const x of list.slice(0, 30)) {
    const name = text(x?.name, 60), rub1 = num(x?.rub), from = x?.from, to = x?.to || null, id = text(x?.id, 40) || name;
    if (!name) { e.push('у расхода нет названия'); continue; }
    if (rub1 == null || rub1 < 0 || rub1 > 1e7) { e.push(`«${name}»: rub – сумма в месяц`); continue; }
    if (!MONTH.test(from || '')) { e.push(`«${name}»: from – с какого месяца, ГГГГ-ММ`); continue; }
    if (to && (!MONTH.test(to) || to < from)) { e.push(`«${name}»: to – последний месяц, ГГГГ-ММ, не раньше from`); continue; }
    if (seen.has(id)) { e.push(`«${name}»: повторяется id ${id}`); continue; }
    seen.add(id); out.push({ id, name, rub: r2(rub1), from, to });
  }
  return { list: out, errors: e };
}
// Сколько постоянных расходов приходится на месяц
export const fixedOf = (settings, month) => (settings?.fixed || []).filter((x) => x.from <= month && (!x.to || x.to >= month));

function cleanValue(def, v) {
  if (def.kind === 'num') { const x = num(v); return x == null || x < def.min || x > def.max ? { error: `число от ${def.min} до ${def.max}` } : { value: r2(x) }; }
  if (def.kind === 'bool') return typeof v === 'boolean' ? { value: v } : { error: 'true или false' };
  if (def.kind === 'pick') return Object.hasOwn(def.list, v) ? { value: v } : { error: `одно из: ${Object.keys(def.list).join(', ')}` };
  if (def.kind === 'skus') return Array.isArray(v) && v.length <= 500 && v.every((x) => typeof x === 'string' && x.trim()) ? { value: [...new Set(v.map((x) => x.trim().slice(0, 80)))] } : { error: 'список sku' };
  const f = cleanFixed(v);
  return f.errors.length ? { error: f.errors.join('; ') } : { value: f.list };
}

function cleanBatch(b, fallbackId) {
  const n = (x) => num(x);
  const id = b?.id == null || b.id === '' ? fallbackId : text(b.id, 60);
  const rates = {};
  for (const [k, v] of Object.entries(b?.rates && typeof b.rates === 'object' ? b.rates : {}).slice(0, 10)) if (CUR.test(k) && pos(n(v))) rates[k] = n(v);
  const out = {
    id, date: text(b?.date, 10), name: text(b?.name, 120), cur: CUR.test(b?.cur) ? b.cur : 'RUB', rates,
    items: (Array.isArray(b?.items) ? b.items : []).slice(0, 300).map((i) => ({ sku: text(i?.sku, 80), qty: n(i?.qty), price: n(i?.price), ...(pos(n(i?.weight)) ? { weight: n(i.weight) } : {}) })),
    expenses: (Array.isArray(b?.expenses) ? b.expenses : []).slice(0, 30).map((x) => ({ name: text(x?.name, 80) || 'Расход', amount: n(x?.amount), cur: CUR.test(x?.cur) ? x.cur : 'RUB' })),
    alloc: ['value', 'qty', 'weight'].includes(b?.alloc) ? b.alloc : 'value',
  };
  if (day(b?.arrives)) out.arrives = b.arrives;
  return out;
}

// ---------- склад ----------
// Записи склада: count – инвентаризация (сколько на полке на конец дня), in – приход мимо закупок, out – списание.
// Закупки и заказы сюда не пишутся: приход по ним и расход считаются сами.
export const STOCK_KINDS = { count: 'Инвентаризация', in: 'Приход', out: 'Списание' };
export function cleanStock(r, fallbackId) {
  const out = { id: r?.id == null || r.id === '' ? fallbackId : text(r.id, 60), date: text(r?.date, 10), kind: r?.kind, sku: text(r?.sku, 80), qty: num(r?.qty), note: text(r?.note, 200) }, e = [];
  if (!BATCH_ID.test(out.id || '')) e.push('id – латиница, цифры, точка, дефис, до 60 знаков');
  if (!day(out.date)) e.push('date – дата ГГГГ-ММ-ДД');
  if (!Object.hasOwn(STOCK_KINDS, out.kind)) e.push(`kind – ${Object.keys(STOCK_KINDS).join(', ')}`);
  if (!out.sku) e.push('нет sku');
  if (out.qty == null || !Number.isInteger(out.qty) || out.qty < (out.kind === 'count' ? 0 : 1) || out.qty > 1e6) e.push('qty – целое число штук');
  if (out.kind === 'out' && !out.note) e.push('note – почему списали: брак, подарок, себе');
  return { rec: out, errors: e };
}

// Свои надписи: меняем только текст на экране, разметку и ссылки так не вставить
const TEXT_MAX = 300;
const cleanText = (x) => text(x, TEXT_MAX).replace(/\s+/g, ' ');

export function parseEdits(x) {
  const e = [], items = [], batches = [], settings = [], limits = [], stock = [], texts = [];
  const none = { items, batches, settings, limits, stock, texts, reviews: null };
  if (!x || typeof x !== 'object' || Array.isArray(x)) return { errors: ['Файл правок не похож на JSON-объект'], ...none };
  const list = (k) => (Array.isArray(x[k]) ? x[k] : []);
  const its = list('items'), bs = list('batches');
  if (!its.length && !bs.length && !['settings', 'limits', 'stock', 'texts'].some((k) => list(k).length) && !x.reviews) e.push('В файле нет ни одной правки: items, batches, settings, limits, stock, texts или reviews');
  const asked = text(x.asked, 500);
  if (asked.length < 5) e.push('asked – что именно попросил владелец, его словами. Без просьбы владельца ничего не меняем');
  const fid = text(x.id, 60) || 'edit', seen = new Set(), seenB = new Set();
  if (!BATCH_ID.test(fid) || fid === 'edit') e.push('id – имя файла без .json: латиница, цифры, точка, дефис');
  for (const it of its.slice(0, 200)) {
    const sku = text(it?.sku, 80), why = text(it?.why, 500), set = it?.set;
    if (!sku) { e.push('Есть строка без sku'); continue; }
    if (seen.has(sku)) { e.push(`Товар ${sku} повторяется`); continue; }
    seen.add(sku);
    if (!why) e.push(`${sku}: нужна причина (why)`);
    if (!set || typeof set !== 'object' || Array.isArray(set) || !Object.keys(set).length) { e.push(`${sku}: нет set с полями`); continue; }
    const out = {};
    for (const [k, v] of Object.entries(set)) {
      const lim = Object.hasOwn(EDIT_FIELDS, k) ? EDIT_FIELDS[k] : null;
      if (!lim) { e.push(`${sku}: поле ${k} менять нельзя, можно ${Object.keys(EDIT_FIELDS).join(', ')}`); continue; }
      if (v === null) { out[k] = null; continue; }
      if (lim === 'bool') { if (typeof v !== 'boolean') e.push(`${sku}: ${k} – true или false`); else out[k] = v || null; continue; }
      if (typeof lim[0] === 'string') { if (!lim.includes(v)) e.push(`${sku}: ${k} – ${lim.join(' или ')}`); else out[k] = v; continue; }
      const v2 = num(v);
      if (v2 == null || v2 < lim[0] || v2 > lim[1]) { e.push(`${sku}: ${k} – число от ${lim[0]} до ${lim[1]} или null`); continue; }
      out[k] = r2(v2);
    }
    if (Object.keys(out).length) items.push({ sku, set: out, why });
  }
  bs.slice(0, 20).forEach((b, i) => {
    const why = text(b?.why, 500);
    if (!why) e.push(`Закупка ${i + 1}: нужна причина (why)`);
    if (b?.op === 'del') {
      const id = text(b.id, 60);
      if (!BATCH_ID.test(id)) { e.push(`Закупка ${i + 1}: для удаления нужен id`); return; }
      if (seenB.has(id)) { e.push(`Закупка ${id} повторяется`); return; }
      seenB.add(id); batches.push({ op: 'del', id, why });
      return;
    }
    if (b?.op !== 'put') { e.push(`Закупка ${i + 1}: op – put или del`); return; }
    const c = cleanBatch(b.batch, `${fid}-${i + 1}`);
    if (!BATCH_ID.test(c.id)) { e.push(`Закупка ${i + 1}: id – латиница, цифры, точка, дефис, до 60 знаков`); return; }
    if (seenB.has(c.id)) { e.push(`Закупка ${c.id} повторяется`); return; }
    seenB.add(c.id);
    const be = batchErrors(c);
    if (be.length) { e.push(...be.map((m) => `Закупка ${c.id}: ${m}`)); return; }
    batches.push({ op: 'put', batch: c, why });
  });
  for (const [k, defs, out] of [['settings', SET_FIELDS, settings], ['limits', LIMIT_FIELDS, limits]]) {
    const was = new Set();
    for (const r of list(k).slice(0, 40)) {
      const path = text(r?.path, 40), why = text(r?.why, 500), def = Object.hasOwn(defs, path) ? defs[path] : null;
      if (!def) { e.push(`${k}: ${path || 'пустой path'} менять нельзя, можно ${Object.keys(defs).join(', ')}`); continue; }
      if (was.has(path)) { e.push(`${k}: ${path} повторяется`); continue; }
      was.add(path);
      if (!why) e.push(`${k}: ${path} – нужна причина (why)`);
      const c = cleanValue(def, r.to);
      if (c.error) e.push(`${k}: ${path} – ${c.error}`); else out.push({ path, to: c.value, why });
    }
  }
  const seenS = new Set();
  list('stock').slice(0, 500).forEach((r, i) => {
    const why = text(r?.why, 500) || text(r?.rec?.note, 200), at = `Склад, строка ${i + 1}`;
    if (!why) e.push(`${at}: нужна причина (why)`);
    if (r?.op === 'del') { const id = text(r.id, 60); if (!BATCH_ID.test(id) || seenS.has(id)) e.push(`${at}: для удаления нужен id, один раз`); else { seenS.add(id); stock.push({ op: 'del', id, why }); } return; }
    if (r?.op !== 'put') { e.push(`${at}: op – put или del`); return; }
    const c = cleanStock(r.rec, `${fid}-s${i + 1}`);
    if (c.errors.length) { e.push(...c.errors.map((m) => `${at}: ${m}`)); return; }
    if (seenS.has(c.rec.id)) { e.push(`${at}: id ${c.rec.id} повторяется`); return; }
    seenS.add(c.rec.id); stock.push({ op: 'put', rec: c.rec, why });
  });
  const seenT = new Set();
  for (const r of list('texts').slice(0, 100)) {
    const from = cleanText(r?.from), to = r?.to == null ? null : cleanText(r.to), why = text(r?.why, 500) || asked;
    if (!from || from.startsWith('__')) { e.push('texts: from – надпись точно как в Морже'); continue; }
    if (seenT.has(from)) { e.push(`texts: «${from}» повторяется`); continue; }
    if (to != null && /[<>]/.test(to)) { e.push(`texts: «${from}» – в новой надписи нельзя < и >`); continue; }
    seenT.add(from); texts.push({ from, to: to === from ? null : to, why });
  }
  let reviews = null;
  if (x.reviews) {
    const r = reviewSet(x.reviews.texts);
    if (r.errors.length) e.push(...r.errors.map((m) => `reviews: ${m}`)); else reviews = { texts: r.texts, why: text(x.reviews.why, 500) || asked };
  }
  return { id: fid, created: x.created || null, by: text(x.by, 40) || 'Ассистент', comment: text(x.comment, 1000), asked, errors: e, items, batches, settings, limits, stock, texts, reviews };
}

// Всё, что можно менять правкой: { settings, batches, limits, stock, reviews }. Недостающее – по умолчанию.
export const editState = (x = {}) => ({ settings: { ...DEFAULT_SETTINGS, ...x.settings }, batches: x.batches || [], limits: { ...DEFAULT_LIMITS, ...x.limits }, stock: x.stock || [], reviews: x.reviews || {} });

// К какому файлу относится изменение
export const EDIT_FILE = { sku: 'settings', set: 'settings', text: 'settings', batch: 'batches', limit: 'limits', stock: 'stock', reviews: 'reviews' };
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
// Что сейчас стоит на месте изменения
function nowOf(st, c) {
  if (c.type === 'sku') return st.settings.sku?.[c.sku]?.[c.field] ?? null;
  if (c.type === 'set') return getPath(st.settings, c.path) ?? null;
  if (c.type === 'text') return st.settings.texts?.[c.from] ?? null;
  if (c.type === 'limit') return st.limits[c.path] ?? null;
  if (c.type === 'reviews') return st.reviews?.draft?.texts ?? null;
  return (c.type === 'batch' ? st.batches : st.stock).find((x) => x.id === c.id) || null;
}

// Изменения одной правки: [{ type, …, before, after, why }]
function changesOf(st, p) {
  const out = [], put = (c, after, why) => { const before = structuredClone(nowOf(st, c)); if (!same(before, after)) out.push({ ...c, before, after, why }); };
  for (const it of p.items) for (const [field, after] of Object.entries(it.set)) put({ type: 'sku', sku: it.sku, field }, after, it.why);
  for (const [type, list, key] of [['batch', p.batches, 'batch'], ['stock', p.stock, 'rec']]) for (const b of list) put({ type, id: b.op === 'del' ? b.id : b[key].id }, b.op === 'del' ? null : b[key], b.why);
  for (const r of p.settings) put({ type: 'set', path: r.path }, r.to, r.why);
  for (const r of p.limits) put({ type: 'limit', path: r.path }, r.to, r.why);
  for (const r of p.texts) put({ type: 'text', from: r.from }, r.to, r.why);
  if (p.reviews) put({ type: 'reviews' }, p.reviews.texts, p.reviews.why);
  return out;
}

// Поставить значения «стало» (way 'after') или «было» (way 'before'). Повторный вызов ничего не портит.
export function putChanges(st, changes, way = 'after') {
  const s = { ...st, settings: { ...st.settings, sku: { ...(st.settings.sku || {}) }, texts: { ...(st.settings.texts || {}) } }, batches: [...st.batches], limits: { ...st.limits }, stock: [...st.stock], reviews: { ...st.reviews } };
  for (const c of changes) {
    const v = c[way];
    if (c.type === 'sku') {
      const o = { ...(s.settings.sku[c.sku] || {}) };
      if (v == null) delete o[c.field]; else o[c.field] = v;
      if (Object.keys(o).length) s.settings.sku[c.sku] = o; else delete s.settings.sku[c.sku];
    } else if (c.type === 'text') { if (v == null) delete s.settings.texts[c.from]; else s.settings.texts[c.from] = v;
    } else if (c.type === 'set') s.settings = setPath(s.settings, c.path, v ?? getPath(DEFAULT_SETTINGS, c.path));
    else if (c.type === 'limit') s.limits[c.path] = v ?? DEFAULT_LIMITS[c.path];
    else if (c.type === 'reviews') s.reviews.draft = v ? { texts: v, by: 'Ассистент', at: c.at || null } : null; // только черновик: утверждает владелец
    else { const k = c.type === 'batch' ? 'batches' : 'stock'; s[k] = s[k].filter((x) => x.id !== c.id); if (v) s[k].push(structuredClone(v)); }
  }
  return s;
}

// Что сейчас не совпадает со «стало»: значит, после правки это уже меняли руками
export const changedSince = (st, changes) => changes.filter((c) => !same(nowOf(st, c), c.after));

// Наложить ещё не учтённые правки. files: [{ file, data }], done: id правок из журнала (применённые и отменённые).
// → { state, applied: [{ id, file, by, created, comment, asked, changes }] }
export function applyEdits(st, files, done = new Set()) {
  let s = st;
  const applied = [];
  for (const f of [...(files || [])].sort((a, b) => (a.file < b.file ? -1 : 1))) {
    if (!f?.data) continue;
    const p = parseEdits(f.data), id = p.id;
    if (done.has(id) || p.errors.length) continue;
    const changes = changesOf(s, p);
    s = putChanges(s, changes);
    applied.push({ id, file: f.file, by: p.by, created: p.created, comment: p.comment, asked: p.asked, changes });
  }
  return { state: s, applied };
}

// Значение настройки или лимита словами
export function editValue(c, way) {
  const def = (c.type === 'limit' ? LIMIT_FIELDS : SET_FIELDS)[c.path], v = c[way];
  if (v == null) return 'не задано';
  if (def?.kind === 'pick') return def.list[v] || String(v);
  if (def?.kind === 'bool') return v ? 'да' : 'нет';
  if (def?.kind === 'fixed') return v.length ? v.map((x) => `${x.name} ${rub(x.rub)} с ${x.from}${x.to ? ` по ${x.to}` : ''}`).join(', ') : 'нет';
  if (def?.kind === 'skus') return v.length ? v.join(', ') : 'нет';
  return String(v).replace('.', ',');
}

// Как правка сдвинула себестоимость и минимальную цену. products – каталог, before и after – состояния до и после.
export function editImpact(products, before, after, changes) {
  const skus = new Set();
  for (const c of changes) {
    if (c.type === 'sku') skus.add(c.sku);
    if (c.type === 'batch') for (const b of [c.before, c.after]) for (const i of b?.items || []) skus.add(i.sku);
  }
  const weights = Object.fromEntries(products.map((p) => [p.sku, p.dims?.weight || 0]));
  const out = [];
  for (const sku of skus) {
    const p = products.find((x) => x.sku === sku);
    if (!p) continue;
    const a = calc(p, { ...before, weights }), b = calc(p, { ...after, weights });
    const ca = a.cost?.value ?? null, cb = b.cost?.value ?? null, why = [];
    if (ca && cb && Math.abs(cb / ca - 1) >= EDIT_BIG) why.push(`себестоимость ${cb > ca ? 'выросла' : 'упала'} на ${Math.round(Math.abs(cb / ca - 1) * 100)}%`);
    if (ca && !cb) why.push('себестоимость пропала');
    if (a.min && b.min && Math.abs(b.min / a.min - 1) >= EDIT_BIG) why.push(`минимальная цена ${b.min > a.min ? 'выросла' : 'упала'} на ${Math.round(Math.abs(b.min / a.min - 1) * 100)}%`);
    const own = (ctx) => ctx.settings.sku?.[sku] || {};
    if (!own(before).hold && own(after).hold) why.push('советы по товару выключены');
    out.push({ sku, costBefore: ca, costAfter: cb, minBefore: a.min ?? null, minAfter: b.min ?? null, big: why.length > 0, why: why.join(', ') });
  }
  for (const c of changes) {
    if (c.type === 'batch' && c.before && !c.after) out.push({ batch: c.id, big: true, why: `удалена закупка «${c.before.name || c.id}»` });
    const def = c.type === 'set' ? SET_FIELDS[c.path] : c.type === 'limit' ? LIMIT_FIELDS[c.path] : null;
    if (def?.big && !(c.path === 'stop' && c.after)) out.push({ path: c.path, big: true, why: `${def.name}: было ${editValue(c, 'before')}, стало ${editValue(c, 'after')}` });
  }
  return out;
}

// ---------- доставка DBS по актам СДЭК ----------
// Ассистент разбирает месячный акт и присылает delivery/<ГГГГ-ММ>-<метка>.json без персональных данных:
// { id, month: 'ГГГГ-ММ', created, by, source, comment, orders: [{ order, shipment, rub, kind }], unmatched: [{ shipment, rub, kind }] }
// order – номер заказа Маркета, rub – сколько заплатили СДЭК (минус – вернули). Новый файл за тот же месяц заменяет старый целиком.
export const SHIP_KINDS = ['доставка', 'возврат', 'доплата', 'страховка', 'хранение', 'прочее'];
const PHONE = /(\+7|\b8)[\s(-]*\d{3}[\s)-]*\d{3}[\s-]*\d{2}[\s-]*\d{2}/;
export function parseDelivery(x) {
  const e = [], orders = [], unmatched = [];
  if (!x || typeof x !== 'object' || Array.isArray(x)) return { errors: ['Файл доставки не похож на JSON-объект'], orders, unmatched };
  // только эти поля: файл попадает в репу как есть, лишнего (имён, адресов, телефонов) в нём быть не должно
  const TOP = ['id', 'month', 'created', 'by', 'source', 'comment', 'orders', 'unmatched'], ROWK = ['order', 'shipment', 'rub', 'kind'];
  for (const k of Object.keys(x)) if (!TOP.includes(k)) e.push(`Лишнее поле ${k}: можно только ${TOP.join(', ')}`);
  for (const [list, keys] of [[x.orders, ROWK], [x.unmatched, ROWK.slice(1)]]) for (const r of Array.isArray(list) ? list : []) for (const k of Object.keys(r || {})) if (!keys.includes(k)) { e.push(`Лишнее поле ${k} в строке: можно только ${keys.join(', ')}`); break; }
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(x.month) ? x.month : null;
  if (!month) e.push('month – месяц акта ГГГГ-ММ');
  const free = [text(x.source, 200), text(x.comment, 500)];
  if ([...free, text(x.by, 40)].some((t) => PHONE.test(t))) e.push('В source, comment или by похоже на телефон: персональные данные в файл не пишем');
  const kind = (k) => (SHIP_KINDS.includes(k) ? k : 'прочее');
  const ship = (v) => (v == null || v === '' ? null : /^[\w-]{3,40}$/.test(String(v)) ? String(v) : false);
  (Array.isArray(x.orders) ? x.orders : []).slice(0, 3000).forEach((r, i) => {
    const order = String(r?.order ?? '').trim(), rub = num(r?.rub), sh = ship(r?.shipment);
    if (!/^\d{5,20}$/.test(order)) { e.push(`orders[${i}]: order – номер заказа Маркета, только цифры`); return; }
    if (rub == null || rub === 0 || Math.abs(rub) > 1e5) { e.push(`orders[${i}]: rub – сумма, не ноль, не больше 100 000 по модулю`); return; }
    if (sh === false) { e.push(`orders[${i}]: shipment – номер отправления, латиница и цифры`); return; }
    orders.push({ order, shipment: sh, rub: r2(rub), kind: kind(r?.kind) });
  });
  (Array.isArray(x.unmatched) ? x.unmatched : []).slice(0, 1000).forEach((r, i) => {
    const rub = num(r?.rub), sh = ship(r?.shipment);
    if (rub == null || Math.abs(rub) > 1e5 || sh === false) { e.push(`unmatched[${i}]: нужны shipment и rub`); return; }
    unmatched.push({ shipment: sh, rub: r2(rub), kind: kind(r?.kind) });
  });
  if (!orders.length && !unmatched.length) e.push('В файле нет ни orders, ни unmatched');
  return { id: text(x.id, 60), month, created: x.created || null, by: text(x.by, 40) || 'Ассистент', source: free[0], comment: free[1], errors: e, orders, unmatched };
}

// Последний файл за каждый месяц → Map(номер заказа → рубли за все строки). files: [{ file, data }]
export function shipByOrder(files) {
  const last = new Map();
  for (const f of [...(files || [])].sort((a, b) => (a.file < b.file ? -1 : 1))) {
    const p = f?.data ? parseDelivery(f.data) : null;
    if (p && !p.errors.length) last.set(p.month, { ...p, file: f.file });
  }
  const by = new Map(), monthOf = new Map();
  for (const p of last.values()) for (const r of p.orders) { by.set(r.order, r2((by.get(r.order) || 0) + r.rub)); monthOf.set(r.order, p.month); }
  // строки без номера заказа – суммой за месяц, их делят по доставленным заказам DBS
  const lump = [...last.values()].map((p) => ({ month: p.month, rub: r2(p.unmatched.reduce((t, r) => t + r.rub, 0)) })).filter((x) => x.rub);
  return { by, monthOf, lump, months: [...last.values()].map((p) => ({ month: p.month, file: p.file, orders: p.orders.length, rub: r2(p.orders.reduce((t, r) => t + r.rub, 0)), unmatched: p.unmatched.length, unmatchedRub: r2(p.unmatched.reduce((t, r) => t + r.rub, 0)) })).sort((a, b) => (a.month < b.month ? -1 : 1)) };
}

// ---------- совет по цене ----------
// Возвращает { action, price, title, text, level }. level: 3 — срочно, 2 — стоит сделать, 1 — к сведению, 0 — всё хорошо.
export const rub = (x) => `${Math.round(x).toLocaleString('ru-RU').replace(/\s/g, '\u00a0')}\u00a0₽`;
const pc = (x) => `${(Math.round(x * 10) / 10).toLocaleString('ru-RU')}%`;

// Конкурент. Сначала проверенный ассистентом продавец настоящего товара (product.verified, см. attachVerified),
// потом лучшая цена из отчёта Маркета. Ей не верим вслепую: часто это подделка в разы дешевле.
export function rival(product) {
  const v = product.verified;
  if (v) return pos(v.price) ? { price: v.price, where: v.seller ? `проверенный продавец «${v.seller}»` : 'проверенный продавец', verified: true, link: v.link || null } : null;
  const c = product.comp || {};
  const list = [];
  if (pos(c.market) && !c.marketIsUs) list.push({ price: c.market, where: c.marketShop ? `магазин «${c.marketShop}» на Маркете` : 'другой магазин на Маркете' });
  if (!list.length && pos(c.outside)) list.push({ price: c.outside, where: c.outsideName ? `площадка «${c.outsideName}»` : 'другая площадка' });
  if (!list.length && pos(c.lowest) && !c.marketIsUs) list.push({ price: c.lowest, where: 'лучшая цена на рынке' });
  return list[0] ? { ...list[0], verified: false, link: null } : null;
}

// ---------- проверенные цены конкурентов ----------
// Ассистент сам ищет продавцов настоящего товара и присылает файл research/<id>.json:
// { id, created, by, items: [{ sku, checked: 'ГГГГ-ММ-ДД', price, seller, link, note, sellers: [{ name, price, years, stock, verdict, why, link }] }] }
// price – самая низкая цена настоящего товара у надёжного продавца. null – настоящих продавцов, кроме нас, не нашёл.
export const VERIFIED_DAYS = 14;
export const VERDICTS = ['оригинал', 'подделка', 'не ясно'];
const day = (x) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && !Number.isNaN(Date.parse(x));
const url = (x) => typeof x === 'string' && /^https:\/\/[^\s"'<>]+$/.test(x);
const text = (x, n) => String(x ?? '').trim().slice(0, n);
export function parseResearch(x) {
  const e = [], items = [], seen = new Set();
  if (!x || typeof x !== 'object' || !Array.isArray(x.items) || !x.items.length) return { errors: ['В файле нет списка items'], items };
  for (const it of x.items.slice(0, 100)) {
    const sku = text(it?.sku, 80);
    if (!sku) { e.push('Есть строка без sku'); continue; }
    if (seen.has(sku)) { e.push(`Товар ${sku} повторяется`); continue; }
    seen.add(sku);
    const price = it.price == null ? null : num(it.price);
    if (it.price != null && !pos(price)) { e.push(`${sku}: price – число больше нуля или null`); continue; }
    if (!day(it.checked)) { e.push(`${sku}: checked – дата проверки ГГГГ-ММ-ДД`); continue; }
    if (price != null && !url(it.link)) { e.push(`${sku}: нужна ссылка link на предложение проверенного продавца`); continue; }
    const sellers = (Array.isArray(it.sellers) ? it.sellers : []).slice(0, 30).map((y) => ({ name: text(y?.name, 80), price: num(y?.price), years: num(y?.years), stock: num(y?.stock), verdict: VERDICTS.includes(y?.verdict) ? y.verdict : 'не ясно', why: text(y?.why, 300), link: url(y?.link) ? y.link : null }));
    if (!sellers.length) { e.push(`${sku}: в sellers нет ни одного проверенного продавца`); continue; }
    if (price != null && !sellers.some((y) => y.verdict === 'оригинал' && y.price != null && Math.abs(y.price - price) < 1)) { e.push(`${sku}: price должна быть ценой одного из продавцов с вердиктом «оригинал»`); continue; }
    items.push({ sku, checked: it.checked, price: price == null ? null : Math.round(price), seller: text(it.seller, 80), link: url(it.link) ? it.link : null, note: text(it.note, 500), sellers });
  }
  return { errors: e, items };
}

// Свежие проверенные цены → product.verified. files: [{ file, data }]. Берём самую позднюю проверку каждого товара.
export function attachVerified(products, files, today, days = VERIFIED_DAYS) {
  const best = new Map();
  for (const f of [...(files || [])].sort((a, b) => (a.file < b.file ? -1 : 1))) {
    if (!f?.data) continue;
    for (const it of parseResearch(f.data).items) {
      const age = (Date.parse(today) - Date.parse(it.checked)) / 864e5;
      if (age < 0 || age > days) continue;
      const was = best.get(it.sku);
      if (!was || it.checked >= was.checked) best.set(it.sku, { ...it, file: f.file });
    }
  }
  for (const p of products) { const v = best.get(p.sku); if (v) p.verified = v; else delete p.verified; }
  return best.size;
}

export function advise(product, c, ctx) {
  const s = { ...DEFAULT_SETTINGS, ...ctx.settings };
  const price = product.price;
  const own = s.sku?.[product.sku] || {};
  const R = rival(product);
  const green = pos(product.green) ? product.green : null;
  const a = (action, level, title, text, to) => ({ action, level, title, text, price: to ? Math.round(to) : null, rival: R });
  if (own.hold) return a('hold', 0, 'Не трогаем', 'Товар закреплён в настройках, советов по нему нет.');
  if (!pos(price)) return a('none', 1, 'Нет цены', 'На Маркете у товара не указана цена.');
  if (c.why === 'cost') return a('cost', 2, 'Нужна себестоимость', 'Добавьте товар в закупку или задайте себестоимость вручную.');
  if (c.why === 'fees') return a('fees', 1, 'Нет тарифов Маркета', 'Маркет не посчитал услуги. Проверьте категорию, вес и габариты в карточке.');
  if (c.why === 'target') return a('target', 2, 'Цель недостижима', `Комиссии, налог, продвижение и прибыль ${pc(c.terms.pct)} вместе забирают всю цену. Снизьте цель или ставку буста.`);
  if (price < c.min) {
    const p = c.now.profit;
    const state = p < 0 ? `Сейчас убыток ${rub(-p)} с каждой продажи.` : `Сейчас остаётся ${rub(p)}, это ${pc(c.terms.mode === 'cost' ? c.now.pctCost : c.now.pctPrice)} вместо ${pc(c.terms.pct)}.`;
    const alt = c.minNoPromo != null && price >= c.minNoPromo ? ' Или уберите продвижение: без него цена проходит.' : '';
    const low = R && R.price < c.min ? ` ${cap(R.where)} продаёт за ${rub(R.price)}, это ниже вашего минимума: после повышения заказов может стать меньше.` : '';
    return a('raise', 3, p < 0 ? 'Продаём в убыток' : 'Цена ниже минимума', `${state} Минимум с учётом продвижения – ${rub(c.min)}.${alt}${low}`, c.min);
  }
  if (!R) {
    if (green && price > green && green >= c.min) return a('lower', 2, 'Можно попасть в выгодные', `Маркет считает цену выгодной до ${rub(green)}. Это выше минимума.`, green);
    return a('ok', 0, 'Цена в порядке', 'Цен конкурентов по товару нет, минимум соблюдён.');
  }
  const meet = R.price - (s.undercutRub || 0);
  const fake = !R.verified && (R.price < price * 0.7 || R.price < c.cost.value) ? ' Цена подозрительно низкая: возможно, это подделка.' : '';
  if (price > R.price && !R.verified) {
    // по непроверенной цене не снижаем: сначала ассистент ищет продавцов настоящего товара
    const left = breakdown(R.price, c.cost.value, c.fees, c.terms);
    const what = left.profit < 0 ? `убыток ${rub(-left.profit)}` : `останется ${rub(left.profit)}`;
    return a('check', meet >= c.min ? 2 : 1, 'Проверить конкурента', `По отчёту Маркета ${R.where} продаёт за ${rub(R.price)}, при такой цене ${what}.${fake} Снижать по непроверенной цене не советую: пусть ассистент найдёт продавцов настоящего товара.`);
  }
  if (price > R.price) {
    if (meet >= c.min) {
      const to = green && green >= c.min && green < meet ? green : meet;
      const left = breakdown(to, c.cost.value, c.fees, c.terms);
      return a('lower', 2, 'Можно догнать конкурента', `${cap(R.where)} продаёт за ${rub(R.price)}. При цене ${rub(to)} останется ${rub(left.profit)} (${pc(left.pctPrice)} от цены).`, to);
    }
    const left = breakdown(R.price, c.cost.value, c.fees, c.terms);
    const alt = c.minNoPromo != null && meet >= c.minNoPromo ? ` Без продвижения минимум ${rub(c.minNoPromo)}, тогда догнать можно.` : '';
    const what = left.profit < 0 ? `убыток ${rub(-left.profit)}` : `останется ${rub(left.profit)}`;
    return a('wait', 1, 'За конкурентом не гнаться', `${cap(R.where)} продаёт за ${rub(R.price)}, это ниже вашего минимума. При такой цене ${what}.${alt}`);
  }
  // мы не дороже конкурента: есть ли запас, чтобы поднять
  const top = green && price <= green ? Math.min(R.price, green) : R.price;
  const up = top - (s.undercutRub || 0);
  if (up >= price * 1.03) return a('raise', 2, 'Можно поднять', `Ближайшая цена – ${rub(R.price)} (${R.where}). До ${rub(up)} вы останетесь не дороже${green && price <= green ? ' и сохраните выгодную цену по оценке Маркета' : ''}.`, up);
  return a('ok', 0, 'Цена в порядке', `Минимум соблюдён, вы не дороже конкурента (${rub(R.price)}).`);
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// Ближайший разрешённый шаг к цене
export function step(from, to, limits = DEFAULT_LIMITS) {
  const k = (limits.maxStepPct ?? DEFAULT_LIMITS.maxStepPct) / 100;
  const lo = Math.ceil(from * (1 - k)), hi = Math.floor(from * (1 + k));
  const p = Math.min(hi, Math.max(lo, Math.round(to)));
  return { price: p, partial: p !== Math.round(to) };
}

// Акция: стоит ли участвовать
export function promoVerdict(promo, product, c) {
  const cap1 = promo.max;
  if (c.min == null) return { ok: null, text: 'Нет минимума' };
  if (!pos(cap1)) return { ok: product.price >= c.min, text: product.price >= c.min ? 'Можно: ограничения по цене нет' : 'Цена ниже минимума' };
  if (cap1 < c.min) return { ok: false, text: `Не входить: нужна цена до ${rub(cap1)}, а минимум ${rub(c.min)}` };
  const left = breakdown(Math.min(cap1, product.price || cap1), c.cost.value, c.fees, c.terms);
  return { ok: true, price: Math.min(cap1, product.price || cap1), text: `Можно до ${rub(cap1)}, останется ${rub(left.profit)}` };
}

// ---------- проверка изменения цены ----------
// Общая для интерфейса и исполнителя. ch: { sku, from, to, min, cost }, env: { limits, now, current, last, today, kind }
export function checkChange(ch, env) {
  const L = { ...DEFAULT_LIMITS, ...env.limits };
  const e = [];
  const back = env.kind === 'rollback';
  if (L.stop) e.push('Включён стоп-кран');
  if (!ch.sku) e.push('Не указан товар');
  if (!pos(ch.to) || !Number.isInteger(ch.to)) e.push('Новая цена должна быть целым числом больше нуля');
  if (!pos(ch.from)) e.push('Не указана прежняя цена');
  if (e.length) return e;
  if (L.blocked?.includes(ch.sku)) e.push('Товар в списке «не трогать»');
  if (ch.to === ch.from) e.push('Цена не меняется');
  if (env.current != null && env.current !== ch.from) e.push(`Цена на Маркете уже другая: ${rub(env.current)} вместо ${rub(ch.from)}`);
  if (!back) {
    const d = (Math.abs(ch.to - ch.from) / ch.from) * 100;
    if (d > L.maxStepPct + 0.01) e.push(`Шаг ${pc(d)} больше разрешённых ${pc(L.maxStepPct)}`);
    if (!L.allowBelowMin) {
      if (!pos(ch.min)) e.push('Нет минимальной цены');
      // поднимать цену к минимуму можно и по шагам, опускать ниже минимума нельзя
      else if (ch.to < ch.min && ch.to < ch.from) e.push(`Ниже минимальной цены ${rub(ch.min)}`);
    }
    if (env.last && env.now) {
      const h = (Date.parse(env.now) - Date.parse(env.last)) / 3600e3;
      if (h < L.minHours) e.push(`Товар меняли ${h < 1 ? 'меньше часа' : `${Math.floor(h)} ч`} назад, можно раз в ${L.minHours} ч`);
    }
  }
  if (isNum(env.today) && env.today >= L.maxPerDay) e.push(`Дневной лимит изменений исчерпан (${L.maxPerDay})`);
  return e;
}

// ---------- проверка файла заявки от ассистента ----------
export function parseProposal(p) {
  const e = [];
  if (!p || typeof p !== 'object') return { errors: ['Файл заявки не похож на JSON-объект'], items: [] };
  if (!Array.isArray(p.items) || !p.items.length) e.push('В заявке нет списка items');
  const items = [];
  const seen = new Set();
  for (const it of Array.isArray(p.items) ? p.items.slice(0, 200) : []) {
    const x = { sku: String(it?.sku ?? ''), from: num(it?.from), to: num(it?.to), reason: String(it?.reason ?? '').slice(0, 600), links: [] };
    for (const l of Array.isArray(it?.links) ? it.links.slice(0, 5) : []) if (/^https:\/\/[^\s"'<>]+$/.test(l)) x.links.push(l);
    if (!x.sku || x.from == null || x.to == null) { e.push('Есть строка без sku, from или to'); continue; }
    if (seen.has(x.sku)) { e.push(`Товар ${x.sku} повторяется`); continue; }
    seen.add(x.sku);
    x.to = Math.round(x.to);
    items.push(x);
  }
  return { id: String(p.id ?? ''), created: p.created || null, by: String(p.by ?? 'ассистент').slice(0, 40), comment: String(p.comment ?? '').slice(0, 1000), errors: e, items };
}

// ---------- сводка по всем товарам ----------
export function computeAll(products, ctx) {
  const weights = Object.fromEntries(products.map((p) => [p.sku, p.dims?.weight || 0]));
  const full = { ...ctx, weights };
  return products.map((p) => {
    const c = calc(p, full);
    return { p, c, a: advise(p, c, full) };
  });
}

// Откуда взят процент буста в расчёте
export const BOOST_SRC = { billed: 'списания из отчёта буста за 30 дней', bid: 'ставки, списанные в заказах за 40 дней', ratio: 'доля расходов на буст из отчёта', own: 'задано у товара', manual: 'из настроек', off: 'не считаем', none: 'данных нет' };

// Короткий файл для ассистента: строка на товар, понятные имена полей.
export function aiSummary(rows, { settings, limits, status, now, edits = null }) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  return {
    'версия_формул': CORE_VERSION,
    'обновлено': now,
    'данные_маркета_от': status?.updated || null,
    ...(edits ? { 'правки_ассистента': edits } : {}),
    'настройки': {
      'цель_прибыли_процент': s.target.pct,
      'цель_считается_от': s.target.mode === 'cost' ? 'себестоимости' : 'цены продажи',
      'усн_процент': s.tax.usn,
      'ндс_процент': s.tax.vat,
      'шаг_цены_максимум_процент': limits?.maxStepPct ?? DEFAULT_LIMITS.maxStepPct,
      'не_трогать': limits?.blocked || [],
      'стоп_кран': !!limits?.stop,
      'можно_ниже_минимума': !!limits?.allowBelowMin,
      'партия_едет_дней': s.supply?.lead ?? 30,
      'брать_на_дней_продаж': s.supply?.cover ?? 30,
      'остатки': SET_FIELDS.stockMode.list[s.stockMode] || s.stockMode,
      'постоянные_расходы_мимо_маркета': s.fixed || [],
      'свои_надписи': s.texts || {},
    },
    'товары': rows.map(({ p, c, a }) => ({
      sku: p.sku,
      'название': p.name,
      'ссылка': p.url || null,
      'цена_сейчас': p.price ?? null,
      'себестоимость': c.cost?.value ?? null,
      'себестоимость_откуда': c.cost?.label ?? null,
      // круглая ручная себестоимость часто приблизительная: повод попросить документы и посчитать закупку
      'себестоимость_круглая': c.cost?.src === 'manual' && c.cost.value % 50 === 0,
      'свои_значения_товара': s.sku?.[p.sku] || null,
      'минимальная_цена': c.min,
      'минимальная_без_продвижения': c.minNoPromo,
      'цена_в_ноль': c.zero,
      'прибыль_руб': c.now?.profit ?? null,
      'прибыль_процент_от_цены': c.now ? r2(c.now.pctPrice) : null,
      'буст_продаж_процент': r2(c.terms.boost.value),
      'буст_показов_руб_на_штуку': r2(c.terms.shows.value),
      'невыкупы_руб_на_штуку': r2(c.terms.loss.value),
      'упаковка_руб_на_штуку': r2(c.terms.extra),
      'цель_процент': c.terms.pct,
      'цель_от': c.terms.mode === 'cost' ? 'себестоимости' : 'цены продажи',
      'модель_работы_для_минимума': c.model,
      'буст_процент_откуда': BOOST_SRC[c.terms.boost.src === 'fact' ? p.fact?.boostSrc || 'billed' : c.terms.boost.src] || null,
      'буст_списанная_ставка_процент': p.fact?.bidSetPct ?? null,
      'буст_факт_с_продаж_через_буст_процент': !p.fact?.boostSrc || p.fact.boostSrc === 'billed' ? p.fact?.boostPct ?? null : null,
      'буст_доля_выручки_через_буст_процент': p.fact?.boostSharePct ?? null,
      'буст_в_среднем_на_любую_продажу_процент': p.fact?.boostAllPct ?? null,
      'проверенная_цена_конкурента': p.verified ? p.verified.price : null,
      'проверенный_продавец': p.verified?.seller || null,
      'проверено': p.verified?.checked || null,
      'проверенная_ссылка': p.verified?.link || null,
      'лучшая_цена_на_маркете': p.comp?.market ?? null,
      'магазин_с_лучшей_ценой': p.comp?.marketIsUs ? 'это наш магазин' : p.comp?.marketShop ?? null,
      'лучшая_цена_вне_маркета': p.comp?.outside ?? null,
      'площадка_вне_маркета': p.comp?.outsideName ?? null,
      'порог_выгодной_цены': p.green ?? null,
      'макс_ставка_буста_при_цене_сейчас': boostRoom(p, c, p.price),
      'совет_макс_ставка_буста': pos(a.price) ? boostRoom(p, c, a.price) : null,
      'минимальная_цена_при_ставке_буста': floorsByBoost(p, c),
      'минимум_для_акций_в_кабинете': p.minPromo ?? null,
      'акции': (p.promos || []).map((x) => ({ 'название': x.name ?? null, 'до': x.to ?? null, 'участвуем': !!x.in, 'порог_цены': x.max ?? null, 'наша_цена_в_акции': x.price ?? null, 'вывод': promoVerdict(x, p, c).text })),
      'остаток': p.stock ?? null,
      'остаток_по_магазинам': p.stocks || null,
      'показы_при_ставке': p.bidRec?.length ? Object.fromEntries(p.bidRec.map(([b, share]) => [String(b), share])) : null,
      'продажи_30_дней': p.s30?.ordered ?? null,
      'показы_30_дней': p.s30?.shows ?? null,
      'расчётный_совет': a.title,
      'совет_цена': a.price,
      'совет_почему': a.text,
    })),
  };
}

// ---------- ответы на отзывы 5★ ----------
// Публикует исполнитель только тексты из утверждённого владельцем набора, по кругу. Здесь – общие правила для интерфейса и исполнителя.
export const REVIEW_MAX = 1000; // Маркет допускает до 4096, длинный ответ на «спасибо» не нужен
export const REVIEW_DRAFTS = [
  'Спасибо за пять звёзд! 🌟 Очень рады, что покупка понравилась. Подписывайтесь на наш магазин на Маркете, чтобы не пропустить новинки и скидки 💛 Ваш EL VITA',
  'Благодарим за отличную оценку! 😊 Для нас это лучшая награда. Будем рады видеть вас снова – заглядывайте в EL VITA за новыми находками ✨',
  'Ура, пятёрка! 🎉 Спасибо, что выбрали EL VITA и нашли время написать отзыв. Подпишитесь на магазин – так новинки и акции будут у вас первыми 💫',
  'Спасибо за тёплый отзыв и высокую оценку! 💐 Рады, что всё понравилось. Возвращайтесь за покупками – мы всегда вам рады. Команда EL VITA',
  'Огромное спасибо за 5 звёзд! ⭐ Такие отзывы очень вдохновляют. Подписывайтесь на EL VITA на Маркете, впереди много приятного 🛍️',
  'Спасибо, что поделились впечатлениями! 🥰 Пусть покупка радует как можно дольше. Ждём вас снова в EL VITA 💛',
];
// Маркет не пропускает в ответах контакты магазина и ссылки не на Маркет
export function reviewTextErrors(t) {
  const s = String(t ?? '').trim(), e = [];
  if (!s) return ['пустой текст'];
  if (s.length > REVIEW_MAX) e.push(`длиннее ${REVIEW_MAX} знаков`);
  if (/https?:|www\.|\b[\w-]+\.(ru|com|рф|net|org|me|su|online|shop|store|info|io)\b/i.test(s)) e.push('ссылка: Маркет запрещает ссылки на другие сайты');
  if (/@|\+?\d[\d\s()-]{8,}\d/.test(s)) e.push('похоже на контакт: почта или телефон');
  if (/[{}<>]/.test(s)) e.push('лишние символы { } < >');
  return e;
}
// Набор шаблонов: тексты без пустых, без повторов, каждый проходит проверку. → { texts, errors }
export function reviewSet(list) {
  const texts = [...new Set((list || []).map((t) => String(t ?? '').trim()).filter(Boolean))];
  const errors = texts.flatMap((t, i) => reviewTextErrors(t).map((x) => `вариант ${i + 1}: ${x}`));
  if (!texts.length) errors.push('нет ни одного варианта');
  return { texts, errors };
}
// Следующий вариант по кругу. Новая версия набора начинает сначала.
export const nextTemplate = (active, state) => { const n = active?.texts?.length || 0; if (!n) return null; const i = state?.v === active.v ? (state.next || 0) % n : 0; return { i, text: active.texts[i] }; };
