// Аналитика: всё, что считается из продаж, заказов, цен, остатков и закупок. Одна на интерфейс и на сводку для ассистента.
// Основа – «накопитель» за день по товару. Любая группировка складывает накопители, проценты считаются уже из сумм.
import { batchCost, boostRoom, breakdown, costOf, fixedOf, isNum, r2, rival, rub, taxShare } from './core.js';

export const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
export const listDays = (from, to) => Array.from({ length: Math.max(0, daysBetween(from, to) + 1) }, (_, i) => addDays(from, i));

// За столько дней почти все заказы успевают доехать или отмениться
export const RIPE = 21;
const F = { shows: 0, all: 1, clicks: 2, cart: 3, ordered: 4, orderedSum: 5, delivered: 6, deliveredSum: 7, cancelled: 8, returned: 9 };
const KEYS = ['shows', 'clicks', 'cart', 'ordered', 'orderedSum', 'cancelled', 'returned', 'got', 'rev', 'fee', 'boost', 'ads', 'loss', 'ship', 'tax', 'extra', 'cogs', 'profit', 'org', 'orgRev', 'blind', 'known', 'knownGot', 'knownPromo', 'later', 'laterRev', 'laterProfit', 'guess', 'outDays', 'missed', 'missedProfit'];
export const zero = () => Object.fromEntries(KEYS.map((k) => [k, 0]));
export const add = (t, x) => { for (const k of KEYS) t[k] += x[k]; return t; };
const div = (a, b) => (b > 0 ? a / b : null);
const pc = (a, b) => (b > 0 ? (a / b) * 100 : null);

// ---------- бренды и категории ----------
// Продавцы пишут один бренд по-разному: «Лумика» и «ЛУМИКА», «ТихийДом» и «Тихий Дом». Сводим к самому частому написанию.
export const NO_BRAND = 'Без бренда', NO_CAT = 'Без категории';
const brandKey = (s) => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, '');
export function brandNames(products) {
  const seen = new Map();
  for (const p of products) { const k = brandKey(p.brand); if (k) { const m = seen.get(k) || seen.set(k, new Map()).get(k), n = p.brand.trim(); m.set(n, (m.get(n) || 0) + 1); } }
  const best = new Map([...seen].map(([k, m]) => [k, [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : -1))[0][0]]));
  return new Map(products.map((p) => [p.sku, best.get(brandKey(p.brand)) || NO_BRAND]));
}
export const catOf = (p) => p?.category || NO_CAT;

// ---------- подготовка ----------
// src: { rows (computeAll), sales, orders, done, hist, settings, batches, today }
// orders – заказы по дню оформления (выкуп, ставки, что едет), done – деньги по дню доставки, отмены, возврата.
// Необязательные: svc { days, sheets } – услуги Маркета по дням и видам, shop – отчёты по магазину, returns – невыкупы и возвраты,
// reviews – отзывы, stock – записи склада, shops – магазины кабинета.
export function prepare(src) {
  const A = { ...src, sales: src.sales || {}, orders: src.orders || {}, done: src.done || {}, hist: src.hist || {}, batches: src.batches || [], cache: new Map(), paces: new Map(), svc: src.svc || { days: {}, sheets: {} }, shop: src.shop || {}, returns: src.returns || [], reviews: src.reviews || { skus: {}, last: [] }, stock: src.stock || [], shops: src.shops || [] };
  A.yday = addDays(A.today, -1);
  A.by = new Map(A.rows.map((r) => [r.p.sku, r]));
  A.brands = brandNames(A.rows.map((r) => r.p));
  A.first = Object.keys(A.sales).sort()[0] || null;
  A.firstOrders = Object.keys(A.orders).sort()[0] || null;
  A.lastOrders = Object.keys(A.orders).sort().at(-1) || null;
  // деньги по дню доставки – со дня первого заказа: дни до первой доставки тоже из них, иначе заказ посчитается дважды
  A.firstDone = Object.keys(A.done).length ? [A.firstOrders, Object.keys(A.done).sort()[0]].filter(Boolean).sort()[0] : null;
  A.weights = Object.fromEntries(A.rows.map(({ p }) => [p.sku, p.dims?.weight || 0]));
  A.costAt = costLine(A);
  A.all = Object.fromEntries(Object.entries(A.sales).map(([d, s]) => [d, Object.values(s).reduce((t, f) => t + f[F.ordered], 0)]));
  const tot = { o: 0, g: 0 }, per = new Map();
  for (const d of listDays(addDays(A.today, -90), addDays(A.today, -RIPE - 1))) {
    if (!A.firstOrders || d < A.firstOrders) continue;
    for (const [sku, f] of Object.entries(A.sales[d] || {})) {
      const x = per.get(sku) || per.set(sku, { o: 0, g: 0 }).get(sku), g = A.orders[d]?.[sku]?.got || 0;
      x.o += f[F.ordered]; x.g += g; tot.o += f[F.ordered]; tot.g += g;
    }
  }
  const common = tot.o >= 20 ? Math.min(1, tot.g / tot.o) : 0.9;
  A.adsOf = adsLine(A);
  A.buyout = (sku) => { const x = per.get(sku); return x && x.o >= 20 ? Math.min(1, x.g / x.o) : common; };
  return A;
}

// Буст показов, ₽ на доставленную штуку. По дням и товарам Маркет его не отдаёт, но сумму за месяц – да (отчёт по услугам,
// деньги и баллы, без бонусов подписки). Поэтому за месяц у магазина выходит ровно столько, сколько списали, а между товарами
// делим так: пока идёт окно в 30 дней – по нынешнему расходу товара, раньше – поровну на штуку.
function adsLine(A) {
  const paid = new Map(), units = new Map(), days = Object.keys(A.svc.days).sort(), from = days[0], near = addDays(A.today, -30).slice(0, 7), now = (sku) => A.by.get(sku)?.p.fact?.showsRub || 0;
  for (const d of days) for (const [k, v] of Object.entries(A.svc.days[d])) if (A.svc.sheets[k]?.kind === 'ads') paid.set(d.slice(0, 7), (paid.get(d.slice(0, 7)) || 0) + v[0] + v[1]);
  for (const [d, l] of Object.entries(A.done)) for (const [sku, e] of Object.entries(l)) if (e.got) { const m = d.slice(0, 7), u = units.get(m) || units.set(m, { n: 0, w: 0 }).get(m); u.n += e.got; u.w += now(sku) * e.got; }
  return (sku, day) => {
    const m = day.slice(0, 7), u = units.get(m);
    if (!from || from > `${m}-01` || !u?.n) return now(sku);
    const sum = paid.get(m) || 0;
    return m >= near && u.w > 0 ? (now(sku) * sum) / u.w : sum / u.n;
  };
}

// Себестоимость на дату: партия, которая к этому дню уже пришла. Для самых ранних дней – первая известная.
function costLine({ batches, settings, weights, by }) {
  const line = new Map();
  for (const b of batches) {
    const c = batchCost(b, weights);
    for (const i of c?.items || []) (line.get(i.sku) || line.set(i.sku, []).get(i.sku)).push([b.arrives || b.date, i.unit]);
  }
  for (const l of line.values()) l.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  return (sku, day) => {
    const l = line.get(sku), now = by.get(sku)?.c.cost ?? costOf(sku, { batches, settings, weights });
    if (!l || now?.src === 'manual' || now?.src === 'avg') return now?.value ?? null;
    let v = l[0][1];
    for (const [d, u] of l) if (d <= day) v = u;
    return v;
  };
}

// Сколько останется с одной штуки при такой цене: по тарифам Маркета и расходам за последние 30 дней
export function unitAt(A, sku, price, cost = A.costAt(sku, A.today)) {
  const r = A.by.get(sku);
  if (!r?.c.fees || !(price > 0)) return null;
  const b = breakdown(price, cost || 0, r.c.fees, r.c.terms);
  const sum = (f) => b.rows.filter(f).reduce((s, x) => s + x.sum, 0);
  return {
    fee: sum((x) => x.group === 'market' && x.id !== 'loss'), loss: sum((x) => x.id === 'loss'), boost: sum((x) => x.id === 'boost'), ads: sum((x) => x.id === 'shows'),
    extra: sum((x) => x.group === 'own'), tax: sum((x) => x.group === 'tax'), cogs: cost || 0, net: b.profit + (cost || 0), profit: cost > 0 ? b.profit : null,
  };
}

// ---------- день ----------
export function day(A, d) {
  if (A.cache.has(d)) return A.cache.get(d);
  const out = new Map(), S = A.sales[d] || {}, O = A.orders[d] || {}, H = A.hist[d] || {}, D = A.done[d] || {};
  for (const sku of new Set([...Object.keys(S), ...Object.keys(O), ...Object.keys(H), ...Object.keys(D)])) {
    const t = zero(), f = S[sku], o = O[sku], r = A.by.get(sku), terms = r?.c.terms, cost = A.costAt(sku, d);
    if (f) for (const k of ['shows', 'clicks', 'cart', 'ordered', 'orderedSum', 'cancelled', 'returned']) t[k] = f[F[k]] || 0;
    const tax = terms ? taxShare(terms.usn, terms.vat) : taxShare(A.settings.tax.usn, A.settings.tax.vat);
    const put = (n, rev, x) => {
      x.ship ||= 0;
      const spent = x.fee + x.boost + x.ads + x.loss + x.ship + x.tax + x.extra;
      t.got += n; t.rev += rev;
      for (const k of ['fee', 'boost', 'ads', 'loss', 'ship', 'tax', 'extra']) t[k] += x[k];
      if (cost > 0) { t.cogs += cost * n; t.known += rev; t.knownGot += n; t.knownPromo += x.boost + x.ads; t.profit += rev - spent - cost * n; return rev - spent - cost * n; }
      t.blind += rev - spent;
      return 0;
    };
    const times = (u, n) => Object.fromEntries(Object.entries(u).map(([k, v]) => [k, v * n]));
    const e = D[sku];
    if (A.firstDone && d >= A.firstDone) {
      // деньги – в день, когда покупатель получил заказ (или отменил, вернул)
      if (e) { put(e.got, e.rev, { fee: e.fee, boost: e.boost || e.bid || 0, loss: e.loss, ship: e.ship || 0, ads: A.adsOf(sku, d) * e.got, tax: e.rev * tax, extra: (terms?.extra || 0) * e.got }); t.org += e.org || 0; t.orgRev += e.orgRev || 0; }
    } else if (A.firstOrders && d >= A.firstOrders) {
      if (o) put(o.got, o.rev, { fee: o.fee, boost: o.boost || o.bid || 0, loss: o.loss, ads: A.adsOf(sku, d) * o.got, tax: o.rev * tax, extra: (terms?.extra || 0) * o.got });
    } else if (f?.[F.delivered] > 0) {
      // заказов с комиссиями за эти дни нет: считаем по нынешним тарифам
      const n = f[F.delivered], rev = f[F.deliveredSum], u = unitAt(A, sku, rev / n, cost);
      if (u) { put(n, rev, times(u, n)); t.guess += rev; }
    }
    // Часть заказов ещё едет. Берём их из статусов Маркета с долей, которую обычно выкупают, и показываем отдельно:
    // в прибыль, выручку и штуки они не входят, пока покупатель их не получил. Заказов за эти дни ещё не собрали – едут все.
    const blank = d > (A.lastOrders || '') && d > addDays(A.today, -RIPE), way = blank ? t.ordered : o?.way || 0;
    if (way > 0) {
      const n = way * A.buyout(sku), price = (blank ? t.orderedSum : o.wayRev) / way, u = n > 0.01 && unitAt(A, sku, price, cost);
      if (u) { t.later = n; t.laterRev = price * n; t.laterProfit = u.profit != null ? u.profit * n : 0; }
    }

    if (H[sku]?.[4] === 0 && !t.ordered) {
      const w = pace(A, sku);
      t.outDays = 1; t.missed = w;
      const u = w > 0 && unitAt(A, sku, H[sku][0] || r?.p.price);
      if (u?.profit > 0) t.missedProfit = u.profit * w * A.buyout(sku);
    }
    out.set(sku, t);
  }
  A.cache.set(d, out);
  return out;
}

// Обычный спрос: заказов в день, пока товар был в наличии
export function pace(A, sku) {
  if (A.paces.has(sku)) return A.paces.get(sku);
  let v = 0;
  for (const n of [28, 60, 90]) {
    let o = 0, k = 0;
    for (const d of listDays(addDays(A.today, -n), A.yday)) {
      if (!A.sales[d]) continue;
      const q = A.sales[d][sku]?.[F.ordered] || 0;
      if (A.hist[d]?.[sku]?.[4] === 0 && !q) continue;
      o += q; k++;
    }
    if (k >= 7 || n === 90) { v = k ? o / k : 0; break; }
  }
  A.paces.set(sku, v);
  return v;
}

// ---------- периоды ----------
const monthStart = (d) => `${d.slice(0, 7)}-01`;
export function period(id, today, custom) {
  const y = addDays(today, -1);
  const before = (from, to) => { const n = daysBetween(from, to) + 1; return { from: addDays(from, -n), to: addDays(from, -1) }; };
  if (id === 'month') {
    const from = monthStart(y), prev = monthStart(addDays(from, -1)), end = addDays(from, -1), to = addDays(prev, daysBetween(from, y));
    return { id, from, to: y, prev: { from: prev, to: to < end ? to : end } };
  }
  if (id === 'last') {
    const to = addDays(monthStart(y), -1), from = monthStart(to), e = addDays(from, -1);
    return { id, from, to, prev: { from: monthStart(e), to: e } };
  }
  if (id === 'own' && custom?.from && custom.to && custom.from <= custom.to) {
    const to = custom.to > y ? y : custom.to, from = custom.from > to ? to : custom.from;
    return { id, from, to, prev: before(from, to) };
  }
  const n = [7, 30, 90].includes(+id) ? +id : 30, from = addDays(y, 1 - n);
  return { id: String(n), from, to: y, prev: before(from, y) };
}
// Сравнивать можно, только если прошлый период закрыт данными целиком
export const canCompare = (A, p) => !!A.first && A.first <= p.prev.from;

// ---------- группировка ----------
const week = (d) => addDays(d, -((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7));
export const GROUPS = { sku: 'Товары', brand: 'Бренды', category: 'Категории', day: 'Дни', week: 'Недели', month: 'Месяцы' };
export const isTime = (g) => g === 'day' || g === 'week' || g === 'month';

// к какой строке относится товар
const bucket = (A, by, s) => (by === 'sku' ? s : by === 'brand' ? A.brands.get(s) || NO_BRAND : catOf(A.by.get(s)?.p));
export function group(A, by, { from, to }, keep) {
  const out = new Map();
  const own = (d, s) => bucket(A, by, s), key = { sku: own, brand: own, category: own, day: (d) => d, week, month: (d) => d.slice(0, 7), all: () => 'all' }[by];
  const get = (k) => out.get(k) || out.set(k, zero()).get(k);
  if (key === own) for (const [s, { p }] of A.by) if (!keep || keep(s)) get(key(null, p.sku));
  for (const d of listDays(from, to)) {
    if (isTime(by)) get(key(d));
    for (const [s, t] of day(A, d)) if (!keep || keep(s)) add(get(key(d, s)), t);
  }
  return out;
}
export const total = (A, range, keep) => group(A, 'all', range, keep).get('all') || zero();

// Состояние на сейчас: остаток, спрос, замороженные деньги. Прикладывается к накопителю товаров и категорий.
export function snapshot(A, skus) {
  const s = { stock: 0, pace: 0, frozen: 0, price: null, min: null, rival: null, rating: null, reviews: null, n: 0 };
  for (const sku of skus) {
    const r = A.by.get(sku);
    if (!r) continue;
    s.n++;
    if (skus.length === 1) { const v = A.reviews.skus?.[sku]; s.rating = v?.n ? v.avg : null; s.reviews = v?.n ?? null; }
    s.stock += r.p.stock || 0; s.pace += pace(A, sku); s.frozen += (r.p.stock || 0) * (A.costAt(sku, A.today) || 0);
    if (skus.length === 1) { s.price = r.p.price ?? null; s.min = r.c.min; s.rival = rival(r.p)?.price ?? null; }
  }
  return s;
}

// ---------- показатели ----------
// f: вид числа. up: 1 – рост хорошо, -1 – рост плохо, 0 – просто число. goods: только для товаров и категорий.
const M = (id, g, name, f, up, get, hint, more) => ({ id, g, name, f, up, get, hint, ...more });
const promo = (t) => t.boost + t.ads;
export const METRICS = [
  M('profit', 'Деньги', 'Прибыль', 'rub', 1, (t) => (t.knownGot > 0 || t.profit ? t.profit : null), 'По доставленным: выручка минус закупка, услуги Маркета, реклама, невыкупы, доставка DBS, упаковка и налог. Считается в день доставки, едущие заказы не входят. Товары без себестоимости не входят'),
  M('rev', 'Деньги', 'Выручка', 'rub', 1, (t) => t.rev, 'За доставленные заказы, вместе с баллами Маркета, в день доставки'),
  M('laterProfit', 'Деньги', 'Прибыль в пути', 'rub', 1, (t) => t.laterProfit, 'Оценка: сколько принесут заказы, которые ещё едут, если их выкупят как обычно. В «Прибыль» не входит'),
  M('margin', 'Деньги', 'Маржа', 'pct', 1, (t) => pc(t.profit, t.known), 'Прибыль к выручке'),
  M('roi', 'Деньги', 'Отдача закупки', 'pct', 1, (t) => pc(t.profit, t.cogs), 'Прибыль на рубль, вложенный в проданный товар'),
  M('unit', 'Деньги', 'Прибыль со штуки', 'rub', 1, (t) => div(t.profit, t.knownGot), 'Прибыль на полученную штуку'),
  M('cogs', 'Деньги', 'Закупка', 'rub', 0, (t) => t.cogs, 'Себестоимость проданного'),
  M('fee', 'Деньги', 'Услуги Маркета', 'rub', 0, (t) => t.fee, 'Размещение, доставка, приём платежа'),
  M('feePct', 'Деньги', 'Услуги, % выручки', 'pct', -1, (t) => pc(t.fee, t.rev), ''),
  M('loss', 'Деньги', 'Потери на невыкупах', 'rub', -1, (t) => t.loss, 'Что Маркет списал за отмены и возвраты'),
  M('ship', 'Деньги', 'Доставка DBS', 'rub', 0, (t) => t.ship, 'Что заплатили СДЭК по актам. Нет акта за месяц – ноль'),
  M('tax', 'Деньги', 'Налог', 'rub', 0, (t) => t.tax, ''),
  M('ordered', 'Продажи', 'Заказали, шт.', 'n', 1, (t) => t.ordered, ''),
  M('orderedSum', 'Продажи', 'Заказали на', 'rub', 1, (t) => t.orderedSum, ''),
  M('got', 'Продажи', 'Доставили, шт.', 'n', 1, (t) => t.got, 'Покупатель получил, в день доставки'),
  M('later', 'Продажи', 'Едет, шт.', 'n1', 0, (t) => t.later, 'Заказы в пути с поправкой на обычный выкуп. В «Доставили» не входят'),
  M('avg', 'Продажи', 'Средняя цена', 'rub', 0, (t) => div(t.orderedSum, t.ordered), 'Сумма заказов на штуку'),
  M('buyout', 'Продажи', 'Выкуп', 'pct', 1, (t) => (t.ordered > 0 ? Math.min(100, pc(t.got, t.ordered)) : null), 'Доставили к заказанному за тот же период, примерно: часть заказов доезжает позже'),
  M('lost', 'Продажи', 'Отменили и вернули, шт.', 'n', -1, (t) => t.cancelled + t.returned, ''),
  M('shows', 'Воронка', 'Показы', 'n', 1, (t) => t.shows, ''),
  M('clicks', 'Воронка', 'Клики', 'n', 1, (t) => t.clicks, ''),
  M('cart', 'Воронка', 'В корзину', 'n', 1, (t) => t.cart, ''),
  M('ctr', 'Воронка', 'Из показа в клик', 'pct', 1, (t) => pc(t.clicks, t.shows), ''),
  M('toCart', 'Воронка', 'Из клика в корзину', 'pct', 1, (t) => pc(t.cart, t.clicks), ''),
  M('toOrder', 'Воронка', 'Из корзины в заказ', 'pct', 1, (t) => pc(t.ordered, t.cart), ''),
  M('conv', 'Воронка', 'Из показа в заказ', 'pct2', 1, (t) => pc(t.ordered, t.shows), ''),
  M('promo', 'Реклама', 'Реклама', 'rub', 0, promo, 'Буст продаж и буст показов'),
  M('boost', 'Реклама', 'Буст продаж', 'rub', 0, (t) => t.boost, ''),
  M('ads', 'Реклама', 'Буст показов', 'rub', 0, (t) => t.ads, 'По расходу на штуку за последние 30 дней'),
  M('drr', 'Реклама', 'Реклама, % выручки', 'pct', -1, (t) => pc(promo(t), t.rev), ''),
  M('org', 'Реклама', 'Органика, шт.', 'n', 1, (t) => t.org, 'Доставлено без списания за буст продаж'),
  M('orgShare', 'Реклама', 'Органика, % штук', 'pct', 1, (t) => pc(t.org, t.got), 'Доля доставленных штук без буста продаж'),
  M('orgRev', 'Реклама', 'Органика, выручка', 'rub', 1, (t) => t.orgRev, 'Выручка доставленного без буста продаж'),
  M('orgRevShare', 'Реклама', 'Органика, % выручки', 'pct', 1, (t) => pc(t.orgRev, t.rev), ''),
  M('eat', 'Реклама', 'Реклама, % прибыли до неё', 'pct', -1, (t) => pc(t.knownPromo, t.profit + t.knownPromo), 'Больше 100 – реклама съела всю прибыль'),
  M('outDays', 'Запасы', 'Дней без товара', 'n', -1, (t) => t.outDays, 'Считается с первого дня сбора', { goods: true }),
  M('missedProfit', 'Запасы', 'Потеряли без товара', 'rub', -1, (t) => t.missedProfit, 'Обычный спрос за дни без товара, умноженный на прибыль со штуки'),
  M('stock', 'Запасы', 'Остаток сейчас', 'n', 0, (t) => t.s?.stock ?? null, '', { goods: true }),
  M('pace', 'Запасы', 'Спрос в день', 'n1', 1, (t) => t.s?.pace ?? null, 'Заказов в день, пока товар был в наличии', { goods: true }),
  M('left', 'Запасы', 'Хватит на, дней', 'n', 0, (t) => div(t.s?.stock, t.s?.pace), '', { goods: true }),
  M('frozen', 'Запасы', 'Денег в остатке', 'rub', 0, (t) => t.s?.frozen ?? null, 'Остаток по себестоимости', { goods: true }),
  M('rating', 'Отзывы', 'Оценка', 'n1', 1, (t) => t.s?.rating ?? null, 'Средняя оценка в отзывах за полгода', { goods: true, one: true }),
  M('reviews', 'Отзывы', 'Отзывов за полгода', 'n', 1, (t) => t.s?.reviews ?? null, '', { goods: true, one: true }),
  M('price', 'Цена', 'Цена сейчас', 'rub', 0, (t) => t.s?.price ?? null, '', { goods: true, one: true }),
  M('min', 'Цена', 'Минимальная цена', 'rub', 0, (t) => t.s?.min ?? null, '', { goods: true, one: true }),
  M('rival', 'Цена', 'Цена конкурента', 'rub', 0, (t) => t.s?.rival ?? null, '', { goods: true, one: true }),
  M('vsRival', 'Цена', 'Мы к конкуренту', 'pct', 0, (t) => (t.s?.price && t.s.rival ? (t.s.price / t.s.rival - 1) * 100 : null), 'Плюс – мы дороже', { goods: true, one: true }),
];
export const metric = (id) => METRICS.find((m) => m.id === id);

// ---------- таблица показателей ----------
// view: { by, cols, q, brand, category, abc, conds: [{ m, op, v }], sort, dir }
export function table(A, range, view) {
  const abcs = abc(A, range), q = (view.q || '').trim().toLowerCase();
  const keep = (s) => { const p = A.by.get(s)?.p; return (!q || `${p?.name || ''} ${s}`.toLowerCase().includes(q)) && (!view.brand || A.brands.get(s) === view.brand) && (!view.category || catOf(p) === view.category) && (!view.abc || (abcs.get(s) || 'C') === view.abc); };
  const g = group(A, view.by, range, keep), prev = canCompare(A, range) && !isTime(view.by) ? group(A, view.by, range.prev, keep) : null;
  const skusOf = (k) => (view.by === 'sku' ? [k] : [...A.by.keys()].filter((s) => keep(s) && bucket(A, view.by, s) === k));
  let rows = [...g].map(([key, t]) => {
    if (!isTime(view.by)) t.s = snapshot(A, skusOf(key));
    return { key, name: view.by === 'sku' ? A.by.get(key)?.p.name || key : key, abc: view.by === 'sku' ? abcs.get(key) : null, t, was: prev?.get(key) || null };
  });
  for (const c of view.conds || []) {
    const m = metric(c.m);
    if (!m || !isNum(c.v)) continue;
    rows = rows.filter((r) => { const x = m.get(r.t); return x != null && (c.op === '<' ? x < c.v : x > c.v); });
  }
  const sum = rows.reduce((t, r) => add(t, r.t), zero());
  if (!isTime(view.by)) sum.s = { ...snapshot(A, rows.flatMap((r) => skusOf(r.key))), price: null, min: null, rival: null, rating: null, reviews: null };
  const m = metric(view.sort), dir = view.dir === 'up' ? 1 : -1;
  rows.sort((a, b) => {
    if (!m) return (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) * (view.sort === 'name' ? dir : 1);
    const x = m.get(a.t), y = m.get(b.t);
    return x == null ? (y == null ? 0 : 1) : y == null ? -1 : (x - y) * dir;
  });
  return { rows, sum };
}

// ---------- модели работы ----------
// FBS, DBS и Экспресс берут разные услуги. Деньги по доставленным, из заказов по дню доставки.
export const MODELS = { FBS: 'FBS', DBS: 'DBS', EXPRESS: 'Экспресс', FBY: 'FBY', '?': 'Модель не известна' };
export function byModel(A, { from, to }) {
  const out = new Map();
  for (const d of listDays(from, to)) for (const [sku, e] of Object.entries(A.done[d] || {})) {
    const r = A.by.get(sku), terms = r?.c.terms, cost = A.costAt(sku, d), tax = terms ? taxShare(terms.usn, terms.vat) : taxShare(A.settings.tax.usn, A.settings.tax.vat);
    for (const [m, b] of Object.entries(e.by || {})) {
      const t = out.get(m) || out.set(m, { got: 0, rev: 0, fee: 0, boost: 0, loss: 0, ship: 0, ads: 0, tax: 0, extra: 0, cogs: 0, profit: 0, known: 0, blind: 0, org: 0 }).get(m);
      const x = { fee: b.fee, boost: b.boost, loss: b.loss, ship: b.ship, ads: A.adsOf(sku, d) * b.got, tax: b.rev * tax, extra: (terms?.extra || 0) * b.got };
      t.got += b.got; t.rev += b.rev; t.org += b.org || 0;
      for (const k of Object.keys(x)) t[k] += x[k];
      const left = b.rev - Object.values(x).reduce((s, v) => s + v, 0);
      if (cost > 0) { t.cogs += cost * b.got; t.profit += left - cost * b.got; t.known += b.rev; } else t.blind += left;
    }
  }
  return [...out].map(([m, t]) => ({ m, name: MODELS[m] || m, ...t, margin: pc(t.profit, t.known), feePct: pc(t.fee, t.rev) })).sort((a, b) => b.rev - a.rev);
}

// ---------- ABC ----------
// A – товары, дающие первые 80% прибыли, B – следующие 15%, C – остальное, в том числе убыточное
export function abc(A, range) {
  const list = [...group(A, 'sku', range)].sort((a, b) => b[1].profit - a[1].profit), out = new Map();
  const all = list.reduce((s, [, t]) => s + Math.max(0, t.profit), 0);
  let run = 0;
  for (const [sku, t] of list) {
    const k = all > 0 ? run / all : 1;
    out.set(sku, t.profit > 0 ? (k < 0.8 ? 'A' : k < 0.95 ? 'B' : 'C') : t.known > 0 || t.rev === 0 ? 'C' : null);
    run += Math.max(0, t.profit);
  }
  return out;
}

// ---------- запасы ----------
export const STOCK = {
  none: ['Нет в наличии', 3], late: ['Не успеет приехать', 3], soon: ['Пора заказывать', 2], dead: ['Лежит без продаж', 2], over: ['Слишком много', 1], ok: ['Хватает', 0],
};
export function supply(A) {
  const { lead, cover } = { lead: 30, cover: 30, ...A.settings.supply }, way = new Map();
  for (const b of A.batches) if (b.arrives > A.today) for (const i of b.items) way.set(i.sku, (way.get(i.sku) || 0) + i.qty);
  return A.rows.map(({ p, c }) => {
    const stock = p.stock || 0, coming = way.get(p.sku) || 0, v = pace(A, p.sku), left = v > 0 ? stock / v : null, full = v > 0 ? (stock + coming) / v : null;
    const u = unitAt(A, p.sku, p.price), cost = A.costAt(p.sku, A.today);
    const state = !stock && v > 0 ? 'none' : !v ? (stock ? 'dead' : null) : full < lead ? 'late' : full < lead + 14 ? 'soon' : left > 180 ? 'over' : 'ok';
    const need = v > 0 ? Math.max(0, Math.ceil(v * (lead + cover) - stock - coming)) : 0;
    return {
      sku: p.sku, name: p.name, stock, coming, pace: v, left, state, need, needRub: cost ? need * cost : null, frozen: cost ? stock * cost : null,
      endsAt: left != null ? addDays(A.today, Math.floor(left)) : null, orderBy: full != null ? addDays(A.today, Math.max(0, Math.floor(full - lead))) : null,
      lostDay: state === 'none' && u?.profit > 0 ? u.profit * v * A.buyout(p.sku) : 0, losing: !!(c.now && c.now.profit < 0),
    };
  }).filter((x) => x.state);
}

// ---------- склад: свой учёт против Маркета ----------
// Точка отсчёта – последняя инвентаризация товара: сколько было на полке на конец того дня. Дальше сами считаем:
// плюс закупки, которые пришли позже, плюс приход и минус списания, минус штуки в заказах, оформленных позже (кроме отменённых до отправки),
// плюс невыкупы и возвраты, которые уже забрали. Получается свободный остаток, его и сравниваем с тем, что показывает Маркет.
export function ledger(A) {
  const base = new Map(), by = (l) => { const m = new Map(); for (const x of l) (m.get(x.sku) || m.set(x.sku, []).get(x.sku)).push(x); return m; };
  for (const r of A.stock) if (r.kind === 'count') { const was = base.get(r.sku); if (!was || r.date > was.date || (r.date === was.date && r.id > was.id)) base.set(r.sku, r); }
  const moves = by(A.stock.filter((r) => r.kind !== 'count')), back = by(A.returns.filter((x) => x.st === 'PICKED').flatMap((x) => x.items.map((i) => ({ sku: i.sku, n: i.n, day: x.upd, order: x.order, made: x.made }))));
  const ship = new Map();
  const start = [...base.values()].reduce((m, r) => (r.date < m ? r.date : m), '9999');
  for (const d of Object.keys(A.orders)) if (d > start) for (const [sku, o] of Object.entries(A.orders[d])) if (o.out && d > (base.get(sku)?.date || '9999')) ship.set(sku, (ship.get(sku) || 0) + o.out);
  return A.rows.map(({ p }) => {
    const b = base.get(p.sku), market = p.stock || 0, cost = A.costAt(p.sku, A.today);
    if (!b) return { sku: p.sku, name: p.name, base: null, market, cost };
    const sum = (l, f) => (l || []).filter((x) => f(x)).reduce((t, x) => t + (x.qty ?? x.n), 0), mine = moves.get(p.sku);
    let came = 0;
    for (const x of A.batches) { const at = x.arrives || x.date; if (at > b.date && at <= A.today) for (const i of x.items) if (i.sku === p.sku) came += i.qty; }
    const extra = sum(mine, (x) => x.kind === 'in' && x.date > b.date), off = sum(mine, (x) => x.kind === 'out' && x.date > b.date), returned = sum(back.get(p.sku), (x) => x.day > b.date), out = ship.get(p.sku) || 0;
    const left = b.qty + came + extra - off - out + returned, diff = market - left;
    return { sku: p.sku, name: p.name, base: b.qty, date: b.date, came, extra, off, out, back: returned, left, market, diff, cost, value: cost ? left * cost : null, diffRub: cost ? diff * cost : null };
  });
}
// Инвентаризация старше стольких дней – пора пересчитать
export const COUNT_DAYS = 60;

// Магазины кабинета показывают разный остаток одного и того же товара: там, где больше, можно продать лишнее
export function stockGaps(A) {
  if (A.settings.stockMode === 'sum') return [];
  return A.rows.filter(({ p }) => p.stocks && Object.keys(p.stocks).length > 1).map(({ p }) => {
    const l = A.shops.filter((x) => p.stocks[x.id] != null).map((x) => ({ name: x.name, n: p.stocks[x.id] })), max = Math.max(...l.map((x) => x.n)), over = max - (p.stock || 0);
    return { sku: p.sku, name: p.name, shops: l, over };
  }).filter((x) => x.over >= 2).sort((a, b) => b.over - a.over);
}

// ---------- месяцы: прибыль магазина и сверка с Маркетом ----------
const MON = ['январ', 'феврал', 'март', 'апрел', 'ма', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр'];
// «Ноябрь 2026» → 2026-11, остальное (итоги, недели) → null
export function monthKey(x) {
  const m = String(x || '').trim().toLowerCase().match(/^([а-яё]+)\s+(\d{4})$/), i = m ? MON.findIndex((n, k) => (k === 4 ? /^ма[йя]$/.test(m[1]) : m[1].startsWith(n))) : -1;
  return i < 0 ? null : `${m[2]}-${String(i + 1).padStart(2, '0')}`;
}
const monthEnd = (m) => addDays(`${addDays(`${m}-01`, 32).slice(0, 7)}-01`, -1);
const nm = (x) => { const v = Number(String(x ?? '').replace(/\s/g, '').replace(',', '.')); return x == null || x === '' || !Number.isFinite(v) ? null : v; };
export function months(A, count = 13) {
  if (!A.firstDone) return [];
  const out = [], ki = new Map((A.shop.months || []).map((r) => [monthKey(r.period), r]).filter((x) => x[0])), svcFrom = Object.keys(A.svc.days).sort()[0];
  for (let m = A.yday.slice(0, 7), i = 0; i < count && monthEnd(m) >= A.firstDone; m = addDays(`${m}-01`, -1).slice(0, 7), i++) {
    const from = `${m}-01`, end = monthEnd(m), to = end < A.yday ? end : A.yday, t = total(A, { from, to });
    const known = !!svcFrom && svcFrom <= from, open = end > A.yday;
    // первый месяц истории неполный: в нём доставляли и заказы, оформленные раньше
    const short = A.firstDone > from || (A.firstOrders || A.firstDone) > addDays(from, -10);
    // вернули после получения: у Маркета они остались в показателях месяца, у нас вычтены
    const back = { n: 0, rev: 0, boost: 0 };
    for (const d of listDays(from, to)) for (const e of Object.values(A.done[d] || {})) if (e.back) { back.n += e.back; back.rev += e.backRev || 0; back.boost += e.backBoost || 0; }
    if (short && !t.got && out.length) continue; // история началась в последние дни месяца: показывать нечего
    const g = new Map();
    for (const d of listDays(from, to)) for (const [k, v] of Object.entries(A.svc.days[d] || {})) { const x = g.get(k) || g.set(k, [0, 0, 0]).get(k); v.forEach((n, j) => (x[j] += n)); }
    const sheet = (f) => [...g].filter(([k]) => f(A.svc.sheets[k]?.kind, k)).map(([k, v]) => ({ id: k, name: A.svc.sheets[k]?.name || k, rub: r2(v[0] + v[1]), points: r2(v[1]), bonus: r2(v[2]) })), sum = (l) => l.reduce((s, x) => s + x.rub, 0);
    const market = sheet((k) => k === 'store').filter((x) => x.rub), own = fixedOf(A.settings, m).map((x) => ({ id: x.id, name: x.name, rub: x.rub })), costs = sum(market) + sum(own);
    const k = ki.get(m), check = [];
    const put = (name, ours, theirs, src, f = 'rub', add = 0) => { if (theirs != null && ours != null) { const diff = ours + add - theirs; check.push({ name, ours: ours + add, theirs, src, f, diff, pct: theirs ? (diff / Math.abs(theirs)) * 100 : ours ? 100 : 0 }); } };
    if (!short) {
      if (k) { put('Выручка', t.rev, nm(k.gmv), 'ключевые показатели', 'rub', back.rev); put('Доставили, шт.', t.got, nm(k.orderItemsDelivered), 'ключевые показатели', 'n', back.n); put('Буст продаж', t.boost, nm(k.boost), 'ключевые показатели', 'rub', back.boost); }
      if (known) { put('Услуги Маркета и невыкупы', t.fee + t.loss - back.boost, sum(sheet((x, id) => x === 'order' && id !== 'boost')), 'отчёт по услугам'); put('Буст показов', t.ads, sum(sheet((x) => x === 'ads')), 'отчёт по услугам'); }
    }
    // строка расходится, если разница заметна и в процентах, и в деньгах (штуки – если больше одной)
    for (const c of check) c.bad = !open && Math.abs(c.pct) > 3 && Math.abs(c.diff) > (c.f === 'n' ? 1 : 500);
    out.push({ m, from, to, open, short, t, market, own, costs, known, net: t.profit - costs, back, check, due: [] });
  }
  // месяц ещё идёт: что Маркет списал в прошлом, а в этом пока нет (менеджера списывают в последний день)
  if (out[0]?.open && out[0].known && out[1]) out[0].due = out[1].market.filter((x) => x.id !== 'early_payout' && !out[0].market.some((y) => y.id === x.id)).map(({ name, rub }) => ({ name, rub }));
  return out;
}

// ---------- ставка буста ----------
// Маркет говорит, какую долю показов даёт ставка, а формулы – до какой ставки держится цель. Вместе это и есть совет.
// Ставку из кабинета Маркет через API не отдаёт, поэтому сравниваем с тем, что реально списали в заказах (аукцион берёт не больше ставки).
export const shareAt = (rec, b) => { const l = [[0, 0], ...(rec || [])].sort((x, y) => x[0] - y[0]); for (let i = 1; i < l.length; i++) if (b <= l[i][0]) return l[i - 1][1] + ((l[i][1] - l[i - 1][1]) * (b - l[i - 1][0])) / (l[i][0] - l[i - 1][0] || 1); return l.at(-1)[1]; };
const down1 = (x) => Math.floor(x * 10 + 1e-6) / 10;
export const BIDS = { off: ['Буст не окупается', 'bad'], down: ['Снизить ставку', 'warn'], up: ['Можно поднять ставку', 'good'], ok: ['Ставка в порядке', 'good'] };
export function bidAdvice(A, sku) {
  const r = A.by.get(sku), room = r?.c.cost ? boostRoom(r.p, r.c, r.p.price) : null;
  if (room == null) return null;
  const { p } = r, paid = p.fact?.bidSetPct ?? null, rec = p.bidRec || [], v = pace(A, sku), share = (b) => (rec.length ? Math.round(shareAt(rec, b)) : null);
  const x = { sku, name: p.name, room, paid, now: paid == null ? null : share(paid), top: share(room), to: null, state: 'ok', text: '' };
  const pct = (n) => `${String(Math.round(n * 10) / 10).replace('.', ',')}%`;
  if (room <= 0) return paid > 0 || p.fact?.boostPct > 0 ? { ...x, state: 'off', to: 0, text: 'При нынешней цене цель не выполняется даже без буста: сначала цена, потом реклама' } : null;
  if (paid != null && paid > room + 0.05) return { ...x, state: 'down', to: down1(room), text: `Списывают в среднем ${pct(paid)}, а цель держится до ${pct(room)}` };
  const best = rec.filter(([b]) => b <= room).sort((a, b) => b[1] - a[1])[0];
  if (best && p.stock > 0 && (!v || p.stock / v > 14) && best[0] > (paid ?? 0) + 1) return { ...x, state: 'up', to: best[0], text: `Цель держится до ${pct(room)}. Ставка ${pct(best[0])} даёт около ${best[1]}% показов${x.now != null ? `, сейчас около ${x.now}%` : ''}` };
  return paid == null && !rec.length ? null : { ...x, text: `Цель держится до ${pct(room)}` };
}

// ---------- невыкупы и возвраты ----------
export const RETURN_WHY = { BAD_QUALITY: 'брак', DOES_NOT_FIT: 'не подошёл', WRONG_ITEM: 'привезли не то', DAMAGE_DELIVERY: 'повредили в доставке', LOYALTY_FAIL: 'виновного не нашли', CONTENT_FAIL: 'ошибка в описании', DELIVERY_FAIL: 'не привезли', UNKNOWN: 'причина не указана' };
export const RETURN_ST = { CREATED: 'оформлен', RECEIVED: 'принят у покупателя', IN_TRANSIT: 'едет назад', READY_FOR_PICKUP: 'можно забирать', PICKED: 'забрали', LOST: 'утерян', EXPIRED: 'покупатель не принёс', CANCELLED: 'отменён', NOT_IN_DEMAND: 'не забрали с почты', UTILIZED: 'утилизирован', PREPARED_FOR_UTILIZATION: 'готовят к утилизации', FULFILMENT_RECEIVED: 'на складе Маркета' };
export function returnStats(A, { from, to }) {
  const by = new Map(), why = new Map();
  for (const x of A.returns) if (x.made >= from && x.made <= to) for (const i of x.items) {
    const t = by.get(i.sku) || by.set(i.sku, { sku: i.sku, name: A.by.get(i.sku)?.p.name || i.sku, unbought: 0, returned: 0, why: {} }).get(i.sku);
    if (x.type === 'RETURN') { t.returned += i.n; const w = i.why || 'UNKNOWN'; t.why[w] = (t.why[w] || 0) + i.n; why.set(w, (why.get(w) || 0) + i.n); } else t.unbought += i.n;
  }
  const g = group(A, 'sku', { from, to });
  const list = [...by.values()].map((t) => ({ ...t, ordered: g.get(t.sku)?.ordered || 0, share: pc(t.unbought + t.returned, g.get(t.sku)?.ordered || 0) })).sort((a, b) => b.unbought + b.returned - a.unbought - a.returned);
  return { list, why: [...why].sort((a, b) => b[1] - a[1]) };
}
// Что лежит в пункте выдачи и ждёт: не забрать вовремя – Маркет утилизирует или возьмёт за хранение
export const toPickUp = (A) => A.returns.filter((x) => x.st === 'READY_FOR_PICKUP').sort((a, b) => ((a.till || '9') < (b.till || '9') ? -1 : 1));

// ---------- отдача закупок ----------
// Старые партии продаются первыми. Что продали до начала истории, выводим из остатка и дальнейших продаж.
export function paybacks(A) {
  const list = A.batches.map((b) => ({ b, c: batchCost(b, A.weights), at: b.arrives || b.date })).filter((x) => x.c).sort((x, y) => (x.at < y.at ? -1 : 1));
  const acc = new Map(list.map((x) => [x.b.id, { sold: 0, back: 0, left: 0, leftNet: 0, speed: 0, early: 0 }]));
  const skus = new Set(list.flatMap((x) => x.c.items.map((i) => i.sku)));
  const start = A.first || A.today, range = listDays(start, A.yday);
  for (const sku of skus) {
    const q = list.filter((x) => x.at <= A.today).map((x) => ({ x, i: x.c.items.find((i) => i.sku === sku) })).filter((y) => y.i).map((y) => ({ id: y.x.b.id, at: y.x.at, qty: y.i.qty, rem: y.i.qty }));
    let n = 0, net = 0;
    const sold = [];
    for (const d of range) { const t = day(A, d).get(sku); if (!t?.got) continue; const m = t.rev - t.fee - t.boost - t.ads - t.loss - t.ship - t.tax - t.extra; sold.push([d, t.got, m / t.got]); n += t.got; net += m; }
    const now = unitAt(A, sku, A.by.get(sku)?.p.price), avg = n > 0 ? net / n : now?.net ?? 0;
    const stock = A.by.get(sku)?.p.stock || 0, fresh = q.filter((y) => y.at >= start).reduce((s, y) => s + y.qty, 0);
    let pool = Math.max(0, stock + n - fresh);
    for (const y of [...q].reverse()) if (y.at < start) { y.rem = Math.min(y.qty, pool); pool -= y.rem; const was = y.qty - y.rem, a = acc.get(y.id); a.sold += was; a.back += was * avg; a.early += was; }
    for (const [d, k, m] of sold) {
      let need = k;
      for (const y of q) { if (need <= 0) break; if (y.at > d || y.rem <= 0) continue; const t = Math.min(y.rem, need); y.rem -= t; need -= t; const a = acc.get(y.id); a.sold += t; a.back += t * m; }
    }
    const v = pace(A, sku) * A.buyout(sku), cur = q.find((y) => y.rem > 0), unit = now?.net ?? avg;
    for (const y of q) { const a = acc.get(y.id); a.left += y.rem; a.leftNet += y.rem * unit; if (y === cur) a.speed += v * unit; }
  }
  return list.map(({ b, c, at }) => {
    const a = acc.get(b.id), waiting = at > A.today;
    if (waiting) return { id: b.id, name: b.name, at, waiting, invested: c.total, qty: c.qty, sold: 0, back: 0, left: c.qty };
    const rest = c.total - a.back;
    return { id: b.id, name: b.name, at, waiting, invested: c.total, qty: c.qty, sold: a.sold, back: a.back, left: a.left, end: a.back + a.leftNet - c.total, days: rest <= 0 ? 0 : a.speed > 0 && a.leftNet >= rest ? Math.ceil(rest / a.speed) : null, rough: a.early > c.qty * 0.1 };
  }).reverse();
}

// ---------- реклама ----------
export function adsList(A, range) {
  return [...group(A, 'sku', range)].filter(([, t]) => promo(t) > 0).map(([sku, t]) => {
    const spent = promo(t), before = t.knownGot > 0 ? t.profit + spent : null;
    const state = before == null ? 'blind' : before <= 0 ? 'bad' : t.profit <= 0 ? 'all' : spent > before / 2 ? 'half' : 'ok';
    return { sku, name: A.by.get(sku)?.p.name || sku, spent, rev: t.rev, drr: pc(spent, t.rev), before, profit: before == null ? null : t.profit, state };
  }).sort((a, b) => b.spent - a.spent);
}
export const ADS = { bad: ['Убыток и без рекламы', 'bad'], all: ['Реклама съела всю прибыль', 'bad'], half: ['Съедает больше половины', 'warn'], ok: ['Прибыль остаётся', 'good'], blind: ['Нет себестоимости', ''] };

// ---------- слабые места воронки ----------
const STEPS = [
  ['ctr', 'shows', 500, 'Мало кликов', 'Видят, но не открывают. Обычно дело в первом фото, цене или названии.'],
  ['toCart', 'clicks', 60, 'Открывают, но не берут', 'Смотрят карточку и уходят. Проверьте описание, фото, отзывы и цену рядом с похожими.'],
  ['toOrder', 'cart', 25, 'Бросают корзину', 'Кладут, но не заказывают. Чаще всего цена, срок доставки или сравнивают с другими.'],
  ['buyout', 'ordered', 25, 'Не забирают', 'Заказывают и отказываются. Проверьте сроки, упаковку и соответствие описанию.'],
];
export function weakSpots(A, range) {
  const g = group(A, 'sku', range), all = [...g.values()].reduce(add, zero()), out = [];
  for (const [sku, t] of g) {
    let worst = null;
    for (const [m, base, enough, title, text] of STEPS) {
      const x = metric(m).get(t), avg = metric(m).get(all);
      if (x == null || !avg || t[base] < enough) continue;
      const k = x / avg;
      if (k < (m === 'buyout' ? 0.85 : 0.65) && (!worst || k < worst.k)) worst = { sku, name: A.by.get(sku)?.p.name || sku, m, value: x, avg, k, title, text, extra: t.ordered * (1 / k - 1) };
    }
    if (worst) out.push(worst);
  }
  return out.sort((a, b) => b.extra - a.extra);
}

// ---------- до и после смены цены ----------
// Сравниваем равные отрезки, не пересекая другие смены цены, и только дни, когда товар был.
export function priceMoves(A, { max = 14, least = 5 } = {}) {
  const days = Object.keys(A.hist).sort(), out = [];
  for (const { p } of A.rows) {
    const ev = [];
    let was = null;
    for (const d of days) { const v = A.hist[d]?.[p.sku]?.[0]; if (!v) continue; if (was && Math.abs(v / was - 1) >= 0.01) ev.push({ d, from: was, to: v }); was = v; }
    ev.forEach((e, i) => {
      // снимок делается утром, поэтому цену меняли накануне: этот день не берём
      const room = Math.min(max, i ? daysBetween(ev[i - 1].d, e.d) - 1 : daysBetween(A.first || e.d, e.d) - 1, daysBetween(e.d, i + 1 < ev.length ? addDays(ev[i + 1].d, -2) : A.yday) + 1);
      const r = { sku: p.sku, name: p.name, day: e.d, from: e.from, to: e.to, days: Math.max(0, room) };
      if (room < least) return out.push({ ...r, state: 'early' });
      const side = (a, b, price) => {
        let o = 0, k = 0, rest = 0;
        for (const d of listDays(a, b)) { const q = A.sales[d]?.[p.sku]?.[F.ordered] || 0; rest += (A.all[d] || 0) - q; if (A.hist[d]?.[p.sku]?.[4] === 0 && !q) continue; o += q; k++; }
        const u = unitAt(A, p.sku, price);
        return { orders: o, k, perDay: k ? o / k : null, profit: k && u?.profit != null ? (o / k) * A.buyout(p.sku) * u.profit : null, rest };
      };
      const b = side(addDays(e.d, -1 - room), addDays(e.d, -2), e.from), a = side(e.d, addDays(e.d, room - 1), e.to);
      if (b.k < least || a.k < least) return out.push({ ...r, state: 'early' });
      const few = a.orders + b.orders < 20, ch = pc(a.perDay - b.perDay, b.perDay), gain = a.profit != null && b.profit != null ? a.profit - b.profit : null;
      const size = Math.max(Math.abs(a.profit || 0), Math.abs(b.profit || 0));
      out.push({ ...r, before: b, after: a, orders: ch, shop: pc(a.rest - b.rest, b.rest), gain, noise: Math.abs(a.orders - b.orders) < 2 * Math.sqrt(a.orders + b.orders), state: few ? 'few' : gain == null ? 'blind' : Math.abs(gain) < size * 0.1 ? 'same' : gain > 0 ? 'better' : 'worse' });
    });
  }
  return out.sort((a, b) => (a.day < b.day ? 1 : -1));
}
export const MOVES = { better: ['Прибыль выросла', 'good'], worse: ['Прибыль упала', 'bad'], same: ['Почти без разницы', ''], few: ['Мало заказов для вывода', ''], early: ['Рано судить', ''], blind: ['Нет себестоимости', ''] };

// ---------- здоровье самой Моржи ----------
// Одно и то же видят владелец на «Обзоре» и ассистент в ai/health.json. level: 3 – срочно, 2 – надо сделать, 1 – к сведению. who – кто может починить.
// exec – { keys, state, reviews } исполнителя (ассистенту их пересказывает выписка owner/exec.json), ship – месяцы, за которые есть акты СДЭК.
export function problems({ status = {}, exec = {}, A = null, ship = null, till = null, now = new Date().toISOString() }) {
  const out = [], T = new Date(Date.parse(now) + 3 * 3600e3).toISOString().slice(0, 10), hours = (iso) => (Date.parse(now) - Date.parse(iso)) / 3600e3, ru = (d) => d.split('-').reverse().join('.');
  const put = (id, level, title, text, who = 'владелец', href) => out.push({ id, level, title, text, who, href }), P = status.parts || {};
  const old = status.updated ? hours(status.updated) : null;
  if (P.shops?.error && /ключ не подош/.test(P.shops.error)) put('key-read', 3, 'Ключ на чтение не работает', 'Маркет его не принял, данные не обновляются. Нужен новый ключ «все методы, только чтение» в секрете YM_KEY');
  else if (old == null) put('data', 3, 'Данные ещё не собирались', 'Запустите сбор');
  else if (old > 36) put('data', 3, `Данным ${Math.floor(old / 24)} дн.`, 'Сбор не проходит или не запускается');
  for (const [k, p] of Object.entries(P)) if (p.error && k !== 'shops' && k !== 'key') { const stale = !p.ok || hours(p.ok) > 72; put(`part-${k}`, stale ? 2 : 1, `Не обновилось: ${p.title}`, `${p.error}${p.ok ? `. Данные от ${ru(p.ok.slice(0, 10))}` : ''}`, 'разработчик'); }
  if (status.key && status.key.readOnly === false) put('key-wide', 2, 'Ключ на чтение умеет лишнее', 'Перевыпустите его с доступом «все методы, только чтение»');
  for (const x of status.api?.soon || []) { const left = daysBetween(T, x.off); put(`api-${x.id}`, left < 45 ? 3 : 2, `Маркет отключит метод: ${x.title}`, `${left >= 0 ? `Перестанет работать ${ru(x.off)}` : `Отключён ${ru(x.off)}`}${x.instead ? `, замена – ${x.instead}` : ''}. Без правки кода эти данные пропадут`, 'разработчик'); }
  const K = exec.keys;
  if (K?.price?.set && !K.price.ok) put('key-price', 3, 'Ключ на смену цен не работает', K.price.error || 'Маркет его не принял');
  else if (K && !K.price?.set) put('key-price', 1, 'Цены из Моржи пока не меняются', 'Не подключён ключ на смену цен');
  if (exec.reviews?.on && K && !K.feedback?.ok) put('key-feedback', 3, 'Ответы на отзывы не работают', K.feedback?.error || 'Не подключён ключ для отзывов');
  else if (exec.reviews?.on && exec.reviews.state?.ok === false) put('replies', 2, 'Ответы на отзывы остановились', exec.reviews.state.error || 'Последний запуск сорвался');
  if (exec.state && exec.state.ok === false && !(K && !K.price?.ok)) put('exec', 2, 'Последняя смена цен сорвалась', exec.state.error || 'Причина в журнале');
  if (till) { const d = daysBetween(T, till); if (d <= 14) put('token', d <= 3 ? 3 : 2, d < 0 ? 'Токен GitHub истёк' : `Токен GitHub истекает ${ru(till)}`, 'Выпустите новый и войдите заново'); }
  const day0 = +T.slice(8), prev = addDays(`${T.slice(0, 7)}-01`, -1).slice(0, 7);
  if (ship && day0 >= 5 && A) { const dbs = byModel(A, { from: `${prev}-01`, to: addDays(`${T.slice(0, 7)}-01`, -1) }).find((x) => x.m === 'DBS'); if (dbs?.got && !ship.includes(prev)) put('sdek', 2, `Нет акта СДЭК за ${prev.split('-').reverse().join('.')}`, `Доставлено по DBS ${dbs.got} шт., доставка не вычтена: прибыль завышена. Пришлите акт ассистенту`); }
  if (day0 >= 12 && status.closing?.[prev] && !status.closing[prev].done) put('closing', 1, `Закрывающие документы за ${prev.split('-').reverse().join('.')} скачаны не все`, 'Маркет ещё готовит, Моржа докачает сама');
  const min = status.actions;
  if (min?.month === T.slice(0, 7) && min.minutes > 1500) put('minutes', 2, 'Заканчиваются бесплатные минуты GitHub', `За месяц ушло около ${min.minutes} из 2000. Когда кончатся, сбор встанет до следующего месяца`, 'разработчик');
  for (const [id, q] of Object.entries(A?.shop.quality || {})) if (q.rating < 90) put(`quality-${id}`, q.rating < 70 ? 3 : 2, `Индекс качества ${q.rating} из 100`, `${A.shops.find((x) => String(x.id) === id)?.name || 'Магазин'}: при низком индексе Маркет ограничивает заказы`);
  return out.sort((a, b) => b.level - a.level);
}

// ---------- что сделать ----------
// sum – сколько рублей в месяц стоит вопрос, по нему и порядок
export function todo(A, { open = 0, edits = null, health = [] } = {}) {
  const R = period('30', A.today), g = group(A, 'sku', R), out = [], S = supply(A);
  const put = (id, level, skus, title, text, sum, href) => { if (skus.length || id === 'ask') out.push({ id, level, n: skus.length, skus, title, text, sum: sum || 0, href }); };
  const list = (f) => A.rows.filter(f).map((r) => r.p.sku), got = (s) => g.get(s)?.got || 0, sumOf = (a, f) => a.reduce((s, x) => s + f(x), 0);
  const eat = adsList(A, R).filter((x) => x.state === 'all'), eaten = new Set(eat.map((x) => x.sku));
  const lossy = list((r) => r.c.now?.profit < 0 && r.p.stock > 0 && r.a.level === 3 && !eaten.has(r.p.sku));
  put('loss', 3, lossy, 'Продаются в убыток', 'Поднять цену или убрать рекламу', sumOf(lossy, (s) => -A.by.get(s).c.now.profit * got(s)), '#/goods/hot');
  const low = list((r) => r.a.level === 3 && !(r.c.now?.profit < 0) && !eaten.has(r.p.sku));
  put('low', 2, low, 'Цена ниже минимума', 'Прибыль есть, но меньше цели', sumOf(low, (s) => { const { p, c } = A.by.get(s); const u = unitAt(A, s, c.min); return Math.max(0, (u?.profit || 0) - c.now.profit) * got(s) * (p.stock ? 1 : 0); }), '#/goods/hot');
  const none = S.filter((x) => x.state === 'none');
  put('none', 3, none.map((x) => x.sku), 'Нет в наличии', 'Спрос есть, продавать нечего', sumOf(none, (x) => x.lostDay * 30), '#/a/stock');
  const late = S.filter((x) => (x.state === 'late' || x.state === 'soon') && !x.losing);
  put('late', late.some((x) => x.state === 'late') ? 3 : 2, late.map((x) => x.sku), 'Пора заказывать партию', 'Запас кончится раньше, чем приедет новый', 0, '#/a/stock');
  put('ads', 3, eat.map((x) => x.sku), 'Реклама съедает прибыль', 'Без неё эти товары были бы в плюсе', sumOf(eat, (x) => -x.profit), '#/a/ads');
  const q = list((r) => r.p.quarantine);
  put('quarantine', 3, q, 'Цена в карантине', 'Товар скрыт, подтвердите цену в кабинете Маркета', 0, '#/goods');
  if (open) out.push({ id: 'ask', level: 2, n: open, skus: [], title: 'Ассистент предложил цены', text: 'Посмотрите и решите', sum: 0, href: '#/requests' });
  if (edits?.n) out.push({ id: 'edits', level: edits.big ? 3 : 1, n: edits.n, skus: [], title: edits.big ? 'Ассистент сильно поменял себестоимость' : 'Ассистент поменял данные', text: edits.big ? 'Проверьте и, если не согласны, верните' : 'Себестоимость, закупки или свои значения товара', sum: 0, href: '#/requests' });
  // то, что касается не товаров, а самой Моржи: сбор упал, ключ отозвали
  for (const h of health) out.push({ id: `h-${h.id}`, level: h.level, n: 1, skus: [], title: h.title, text: h.text, sum: 0, href: h.href || '#/settings' });
  const gaps = stockGaps(A);
  put('gap', 2, gaps.map((x) => x.sku), 'Остатки в магазинах расходятся', 'В одном магазине показано больше, чем в другом: можно продать то, чего нет', 0, '#/stock');
  const led = ledger(A).filter((x) => x.base != null && Math.abs(x.diff) >= 1);
  put('ledger', 2, led.filter((x) => Math.abs(x.diff) >= 2 || x.left < 0).map((x) => x.sku), 'Склад не сходится с Маркетом', 'Пересчитайте на полке или поправьте остаток в кабинете', 0, '#/stock');
  const early = Object.entries(A.svc.days).filter(([d, l]) => d >= addDays(A.today, -30) && l.early_payout?.[0] > 0).map(([, l]) => l.early_payout[0]), fast = sumOf(early, (x) => x);
  if (fast >= 500) out.push({ id: 'payout', level: 2, n: early.length, skus: [], title: 'Досрочные выплаты съедают прибыль', text: `За 30 дней Маркет взял ${rub(fast)} за то, что деньги забрали раньше срока. Дождаться обычной выплаты дешевле`, sum: fast, href: '#/a/months' });
  const pick = toPickUp(A);
  if (pick.length) out.push({ id: 'pick', level: pick.some((x) => x.till && x.till <= addDays(A.today, 3)) ? 3 : 2, n: pick.length, skus: [], title: 'Забрать невыкупы и возвраты', text: `Лежат в пункте выдачи${pick[0].till ? `, первый до ${pick[0].till.split('-').reverse().join('.')}` : ''}`, sum: 0, href: '#/stock' });
  const bad = (A.reviews.last || []).filter((x) => x.rating <= 3 && !x.answered && x.at >= addDays(A.today, -30));
  if (bad.length) out.push({ id: 'reviews', level: 2, n: bad.length, skus: [...new Set(bad.map((x) => x.sku))].filter((s) => A.by.has(s)), title: 'Плохие отзывы без ответа', text: 'Ответьте в кабинете: на оценки ниже пяти Моржа сама не отвечает', sum: 0, href: '#/a/reviews' });
  const bids = A.rows.map((r) => bidAdvice(A, r.p.sku)).filter((x) => x?.state === 'down');
  put('bids', 2, bids.map((x) => x.sku), 'Ставка буста выше, чем держит цель', 'Снизьте ставку в кабинете или поднимите цену', 0, '#/a/ads');
  const up = list((r) => r.a.level === 2 && r.a.action === 'raise');
  put('up', 2, up, 'Можно поднять цену', 'Вы останетесь не дороже конкурентов', sumOf(up, (s) => { const { c, a } = A.by.get(s); const u = unitAt(A, s, a.price); return Math.max(0, (u?.profit || 0) - c.now.profit) * got(s); }), '#/goods/do');
  const dead = S.filter((x) => x.state === 'dead' && x.frozen > 0);
  put('dead', 1, dead.map((x) => x.sku), 'Лежат без продаж', `В них заморожено ${rub(sumOf(dead, (x) => x.frozen))}`, 0, '#/a/stock');
  const nc = list((r) => r.a.action === 'cost');
  put('cost', 2, nc, 'Нет себестоимости', 'Прибыль по ним не считается', 0, '#/goods/cost');
  return out.sort((a, b) => b.level - a.level || b.sum - a.sum);
}

// ---------- файлы для ассистента ----------
const round = (x, f) => (x == null || !Number.isFinite(x) ? null : f === 'pct' || f === 'n1' ? Math.round(x * 10) / 10 : f === 'pct2' ? Math.round(x * 100) / 100 : Math.round(x));
const cell = (x) => { const s = x == null ? '' : String(x); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const csv = (rows) => `${rows.map((r) => r.map(cell).join(',')).join('\n')}\n`;
const unitName = { rub: ', руб', pct: ', %', pct2: ', %', n: '', n1: '' };
const head = (m) => (/%|шт\.|дней|₽/.test(m.name) ? m.name : m.name + unitName[m.f]);

export function aiAnalytics(A, now) {
  const pack = (t) => Object.fromEntries(METRICS.filter((m) => !m.goods).map((m) => [head(m), round(m.get(t), m.f)]));
  const per = (id) => { const R = period(id, A.today), t = total(A, R); return { 'с': R.from, 'по': R.to, 'данные_полные': !!A.first && A.first <= R.from, 'итоги': pack(t), 'в_пути_в_итоги_не_входит': { 'штук': round(t.later, 'n1'), 'выручка': Math.round(t.laterRev), 'прибыль_оценка': Math.round(t.laterProfit) }, 'по_моделям_работы': byModel(A, R).map((x) => ({ 'модель': x.name, 'доставлено_шт': x.got, 'выручка': Math.round(x.rev), 'услуги_маркета': Math.round(x.fee), 'услуги_процент_выручки': round(x.feePct, 'pct'), 'буст_продаж': Math.round(x.boost), 'буст_показов': Math.round(x.ads), 'невыкупы': Math.round(x.loss), 'доставка_DBS_по_актам': Math.round(x.ship), 'налог': Math.round(x.tax), 'упаковка': Math.round(x.extra), 'закупка': Math.round(x.cogs), 'прибыль': Math.round(x.profit), 'маржа_процент': round(x.margin, 'pct'), 'выручка_без_себестоимости': Math.round(x.blind > 0 || x.blind < 0 ? x.rev - x.known : 0), 'органика_шт': x.got ? x.org : null })), 'прошлый_такой_же_период': canCompare(A, R) ? pack(total(A, R.prev)) : null }; };
  const R30 = period('30', A.today), abcs = abc(A, R30), m30 = METRICS;
  const goods = table(A, R30, { by: 'sku', sort: 'profit', conds: [] });
  const st = new Map(supply(A).map((x) => [x.sku, x])), ad = new Map(adsList(A, R30).map((x) => [x.sku, x])), weak = new Map(weakSpots(A, R30).map((x) => [x.sku, x]));
  const first = [A.first, addDays(A.today, -180)].filter(Boolean).sort().at(-1), time = METRICS.filter((m) => !m.goods);
  const days = A.first ? [...group(A, 'day', { from: first, to: A.yday })] : [];
  const L = ledger(A), rs = returnStats(A, period('90', A.today));
  return {
    months: { 'обновлено': now, 'что_это': 'Прибыль магазина по месяцам: прибыль с продаж минус то, что Маркет берёт с магазина целиком (подписка, менеджер, досрочные выплаты), минус постоянные расходы из настроек. ещё_спишут – что Маркет в прошлом месяце списал, а в этом пока нет: в прибыли его ещё не хватает. Сверка – наши суммы против отчётов Маркета, расходится больше 3% и 500 ₽ – отмечено.', 'месяцы': months(A).map((x) => ({
      'месяц': x.m, 'не_закончен': x.open, 'данные_не_за_весь_месяц': x.short, 'выручка': Math.round(x.t.rev), 'доставлено_шт': x.t.got, 'прибыль_с_продаж': Math.round(x.t.profit), 'маржа_процент': round(pc(x.t.profit, x.t.known), 'pct'), 'доставка_DBS_учтена': Math.round(x.t.ship),
      'маркет_с_магазина': x.known ? x.market.map((y) => ({ 'за_что': y.name, 'руб': y.rub })) : null, ...(x.due.length ? { 'ещё_спишут': x.due.map((y) => ({ 'за_что': y.name, 'руб': y.rub })) } : {}), 'постоянные_расходы': x.own.map((y) => ({ 'за_что': y.name, 'руб': y.rub })), 'прибыль_магазина': x.known ? Math.round(x.net) : null,
      'сверка': x.check.map((c) => ({ 'что': c.name, 'в_морже': r2(c.ours), 'у_маркета': r2(c.theirs), 'разница_процент': round(c.pct, 'pct'), 'откуда': c.src, 'расходится': c.bad })), ...(x.back.n ? { 'вернули_после_получения': { 'штук': x.back.n, 'руб': Math.round(x.back.rev), 'зачем': 'в сверке прибавлены: Маркет оставляет их в показателях месяца; из прибыли вычтены' } } : {}),
    })) },
    stock: { 'обновлено': now, 'что_это': 'Склад: свой учёт от последней инвентаризации против остатка на Маркете. Нет инвентаризации – сравнивать не с чем.', 'инвентаризации_нет_у_товаров': L.filter((x) => x.base == null).length, 'товары': L.filter((x) => x.base != null).map((x) => ({ sku: x.sku, 'инвентаризация': x.date, 'было': x.base, 'пришло_закупок': x.came, 'приход_прочий': x.extra, 'списали': x.off, 'ушло_в_заказах': x.out, 'вернулось': x.back, 'должно_быть': x.left, 'на_маркете': x.market, 'расхождение': x.diff })),
      'магазины_показывают_разное': stockGaps(A).map((x) => ({ sku: x.sku, 'остатки': Object.fromEntries(x.shops.map((y) => [y.name, y.n])) })), 'забрать_из_пункта_выдачи': toPickUp(A).map((x) => ({ 'заказ': x.order, 'до': x.till, 'товары': x.items.map((i) => ({ sku: i.sku, 'шт': i.n })) })) },
    overview: {
      'обновлено': now, 'история_продаж_с': A.first, 'деньги_по_дню_доставки_с': A.firstDone, 'история_цен_и_остатков_с': Object.keys(A.hist).sort()[0] || null,
      'периоды': { '7_дней': per('7'), '30_дней': per('30'), '90_дней': per('90') },
      'что_сделать': todo(A).map((x) => ({ 'вопрос': x.title, 'что_делать': x.text, 'цена_вопроса_руб_в_месяц': Math.round(x.sum) || null, sku: x.skus.slice(0, 50), 'всего_товаров': x.n })),
      ...Object.fromEntries([['бренды_30_дней', 'brand', 'бренд'], ['категории_30_дней', 'category', 'категория']].map(([k, by, n]) => [k, table(A, R30, { by, sort: 'profit', conds: [] }).rows.map((r) => ({ [n]: r.name, 'товаров': r.t.s.n, ...Object.fromEntries(['profit', 'rev', 'margin', 'roi', 'ordered', 'buyout', 'drr', 'frozen'].map((id) => [head(metric(id)), round(metric(id).get(r.t), metric(id).f)])) }))])),
      'невыкупы_и_возвраты_90_дней': rs.list.slice(0, 40).map((x) => ({ sku: x.sku, 'заказали': x.ordered, 'не_выкупили': x.unbought, 'вернули': x.returned, 'доля_процент': round(x.share, 'pct'), 'причины_возвратов': Object.fromEntries(Object.entries(x.why).map(([k, n]) => [RETURN_WHY[k] || k, n])) })),
      'закупки': paybacks(A).map((b) => ({ 'партия': b.name || b.id, 'пришла': b.at, 'в_пути': b.waiting, 'вложено_руб': Math.round(b.invested), 'штук': b.qty, 'продано': Math.round(b.sold), 'вернулось_руб': Math.round(b.back), 'итог_если_продать_остаток_руб': round(b.end), 'дней_до_окупаемости': b.days ?? null, 'грубая_оценка': !!b.rough })),
      'смены_цен': priceMoves(A).slice(0, 60).map((x) => ({ sku: x.sku, 'день': x.day, 'было': x.from, 'стало': x.to, 'дней_сравнения': x.days, 'заказов_в_день_до': round(x.before?.perDay, 'n1'), 'заказов_в_день_после': round(x.after?.perDay, 'n1'), 'заказы_остального_магазина_изменились_на_%': round(x.shop, 'pct'), 'прибыль_в_день_изменилась_на_руб': round(x.gain), 'вывод': MOVES[x.state][0], 'разница_в_заказах_может_быть_случайной': x.noise ?? null })),
    },
    products: csv([
      ['sku', 'Название', 'Бренд', 'Категория', 'Класс ABC', ...m30.map(head), 'Прибыль за прошлые 30 дней, руб', 'Заказали за прошлые 30 дней, шт.', 'Запас', 'Едет, шт.', 'Заказать до', 'Сколько заказать, шт.', 'Реклама: вывод', 'Слабое место воронки', 'Ставка буста: совет', 'Ставка буста: до какой, %', 'Ставка буста: почему'],
      ...goods.rows.map((r) => { const s = st.get(r.key); return [r.key, r.name, A.brands.get(r.key), A.by.get(r.key)?.p.category || '', abcs.get(r.key) || '', ...m30.map((m) => round(m.get(r.t), m.f)), r.was ? round(metric('profit').get(r.was)) : null, r.was?.ordered ?? null, s ? STOCK[s.state][0] : '', s?.coming || 0, s?.orderBy || '', s?.need || 0, ad.has(r.key) ? ADS[ad.get(r.key).state][0] : '', weak.get(r.key)?.title || '', ...((b) => [b ? BIDS[b.state][0] : '', b?.to ?? null, b?.text || ''])(bidAdvice(A, r.key))]; }),
    ]),
    days: csv([['День', ...time.map(head)], ...days.map(([d, t]) => [d, ...time.map((m) => round(m.get(t), m.f))])]),
  };
}
