// Экраны. Функции только строят разметку из состояния S, ничего не меняют.
import { batchCost, batchErrors, breakdown, checkChange, editValue, minPrice, parseProposal, promoVerdict, reviewTextErrors, rival, step, BOOST_SRC, DEFAULT_SETTINGS, EDIT_NAMES, LIMIT_FIELDS, REVIEW_DRAFTS, REVIEW_MAX, SET_FIELDS, STOCK_KINDS } from './core.js';
import { chart } from './charts.js';
import { liveBox, payback, productStats, width } from './aviews.js';
import { COUNT_DAYS, catOf, daysBetween, ledger, monthKey, stockGaps, toPickUp } from './analytics.js';
import { has } from './instock.js';
import { ruler } from './ruler.js';
import { addDays, date, esc, icon, n0, ok, pct, plural, rub, rub2, today, when } from './ui.js';

export const FILTERS = [
  ['all', 'Все', () => true],
  ['hot', 'Ниже минимума', (r) => r.a.level === 3],
  ['do', 'Можно улучшить', (r) => r.a.level === 2 && r.a.action !== 'cost'],
  ['cost', 'Нет себестоимости', (r) => r.a.action === 'cost'],
  ['zero', 'Нет в наличии', (r) => !r.p.stock],
  ['fine', 'В порядке', (r) => r.a.level === 0],
];
const SORTS = [['level', 'Сначала важное'], ['sales', 'По продажам'], ['profit', 'По прибыли с продажи'], ['brand', 'По бренду'], ['category', 'По категории'], ['name', 'По названию']];
const ru = (a, b) => a.localeCompare(b, 'ru', { sensitivity: 'base' });
const MODEL = { FBS: 'FBS', FBY: 'FBY', DBS: 'DBS' };

const empty = (title, text, btn = '') => `<div class="empty-box"><img class="mascot sm" src="icons/morzh.svg" alt="" width="88" height="74"><h2>${title}</h2><p>${text}</p>${btn}</div>`;
const profitCls = (r) => (!r.c.now ? '' : r.c.now.profit < 0 ? 'bad' : r.c.min != null && r.p.price < r.c.min ? 'warn' : 'good');

// ---------- товары ----------
const brandOf = (S, r) => S.full.brands.get(r.p.sku), stocked = (S) => (S.live ? S.rows.filter(has) : S.rows);
const shown = (S) => stocked(S).filter((r) => (!S.brand || brandOf(S, r) === S.brand) && (!S.cat || catOf(r.p) === S.cat));
// Список для отбора. Числа считаются с учётом второго отбора, чтобы не выбрать пустое.
function choose(S, id, all, f, other) {
  const n = new Map();
  for (const r of stocked(S).filter(other)) n.set(f(r), (n.get(f(r)) || 0) + 1);
  if (S[id] && !n.has(S[id])) n.set(S[id], 0);
  return `<select data-in="${id}" aria-label="${all}"><option value="">${all}</option>${[...n].sort((a, b) => ru(a[0], b[0])).map(([x, k]) => `<option value="${esc(x)}" ${S[id] === x ? 'selected' : ''}>${esc(x)} (${k})</option>`).join('')}</select>`;
}
export function products(S) {
  if (!S.rows.length) return empty('Товаров пока нет', 'Сборщик ещё не принёс каталог. Запустите сбор на GitHub: репа с данными, вкладка Actions, «Сбор данных Маркета», Run workflow.', '<a class="btn" href="#/settings">Проверить состояние</a>');
  const all = shown(S), off = S.rows.length - stocked(S).length, hot = all.filter(FILTERS[1][2]).length, up = all.filter(FILTERS[2][2]).length, nc = all.filter(FILTERS[3][2]).length;
  const line = [hot && `<a href="#" data-act="filter" data-v="hot"><strong class="bad">${hot}</strong> ${plural(hot, 'товар продаётся', 'товара продаются', 'товаров продаются')} дешевле минимума</a>`, up && `<a href="#" data-act="filter" data-v="do">у <strong>${up}</strong> цену можно улучшить</a>`, nc && `<a href="#" data-act="filter" data-v="cost">у <strong>${nc}</strong> нет себестоимости</a>`].filter(Boolean);
  return `<header class="head"><h1>Товары</h1><p class="lead">${line.length ? line.join(', ') : 'Все цены в порядке'}.</p></header>
  <div class="tools">
    <div class="chips" role="group" aria-label="Показать">${FILTERS.filter((x) => !S.live || x[0] !== 'zero').map(([id, n, f]) => `<button class="chip" data-act="filter" data-v="${id}" aria-pressed="${S.filter === id}">${n} <span>${all.filter(f).length}</span></button>`).join('')}</div>
    <label class="search">${icon('search')}<input type="search" data-in="q" value="${esc(S.q)}" placeholder="Название или SKU" aria-label="Поиск товара"></label>
    ${choose(S, 'brand', 'Все бренды', (r) => brandOf(S, r), (r) => !S.cat || catOf(r.p) === S.cat)}${choose(S, 'cat', 'Все категории', (r) => catOf(r.p), (r) => !S.brand || brandOf(S, r) === S.brand)}
    <select data-in="sort" aria-label="Порядок">${SORTS.map(([v, n]) => `<option value="${v}" ${S.sort === v ? 'selected' : ''}>${n}</option>`).join('')}</select>
    ${liveBox(S)}${off ? `<span class="quiet">скрыто ${off}</span>` : ''}
  </div>
  <div class="key" aria-hidden="true"><span class="k loss">убыток</span><span class="k thin">прибыль меньше цели</span><span class="k good">цель выполнена</span><span class="k price">ваша цена</span><span class="k rival">конкурент</span></div>
  <div id="plist">${plist(S)}</div>`;
}

export function pick(S) {
  const f = FILTERS.find((x) => x[0] === S.filter)[2], q = S.q.trim().toLowerCase();
  const by = {
    level: (a, b) => b.a.level - a.a.level || (b.p.s30?.ordered || 0) - (a.p.s30?.ordered || 0),
    sales: (a, b) => (b.p.s30?.ordered || 0) - (a.p.s30?.ordered || 0),
    profit: (a, b) => (b.c.now?.profit ?? -1e9) - (a.c.now?.profit ?? -1e9),
    name: (a, b) => a.p.name.localeCompare(b.p.name, 'ru'),
  }, sales = by.sales;
  by.brand = (a, b) => ru(brandOf(S, a), brandOf(S, b)) || sales(a, b);
  by.category = (a, b) => ru(catOf(a.p), catOf(b.p)) || sales(a, b);
  return shown(S).filter((r) => f(r) && (!q || `${r.p.name} ${r.p.sku} ${r.p.brand || ''}`.toLowerCase().includes(q))).sort(by[S.sort]);
}

export function plist(S) {
  const list = pick(S);
  if (!list.length) return '<p class="quiet pad">Под этот отбор ничего не подошло.</p>';
  // при сортировке по бренду и категории список разбит заголовками
  const g = { brand: (r) => brandOf(S, r), category: (r) => catOf(r.p) }[S.sort], sizes = new Map();
  if (g) for (const r of list) sizes.set(g(r), (sizes.get(g(r)) || 0) + 1);
  const head = '<div class="row th" role="row"><span role="columnheader">Товар</span><span role="columnheader">Где стоит цена</span><span role="columnheader" class="num">Цена</span><span role="columnheader" class="num">Минимум</span><span role="columnheader" class="num">Прибыль</span><span role="columnheader" class="num">Продажи, 30 дн.</span><span role="columnheader">Совет</span></div>';
  return `<div class="table" role="table" aria-label="Товары">${head}${list.slice(0, S.limit).map((r, i, l) => (g && (!i || g(l[i - 1]) !== g(r)) ? `<div class="grp" role="row"><span role="cell"><strong>${esc(g(r))}</strong> ${sizes.get(g(r))}</span></div>` : '') + prow(S, r)).join('')}</div>${list.length > S.limit ? `<button class="btn ghost more" data-act="more">Показать ещё ${Math.min(60, list.length - S.limit)}</button>` : ''}`;
}

function prow(S, r) {
  const { p, c, a } = r, R = rival(p), d = delta(p);
  return `<div class="row lv${a.level}" role="row">
    <a class="who" role="cell" href="#/p/${encodeURIComponent(p.sku)}"><strong>${esc(p.name)}</strong><small>${esc(p.sku)}${p.stock ? `, остаток ${n0(p.stock)}` : ', <em>нет в наличии</em>'}${p.quarantine ? ', <em>карантин цены</em>' : ''}</small></a>
    <span role="cell" class="rl">${ruler({ zero: c.zero, min: c.min, price: p.price, rival: R?.price })}</span>
    <span role="cell" class="num" data-h="Цена">${rub(p.price)}</span>
    <span role="cell" class="num" data-h="Минимум">${rub(c.min)}</span>
    <span role="cell" class="num ${profitCls(r)}" data-h="Прибыль">${c.now ? `${rub(c.now.profit)}<small>${pct(c.now.pctPrice)}</small>` : '–'}</span>
    <span role="cell" class="num" data-h="Продажи">${p.s30 ? `${n0(p.s30.ordered)}<small>${d}</small>` : '–'}</span>
    <span role="cell" class="adv"><span class="t">${esc(a.title)}</span>${advBtn(S, r)}</span></div>`;
}

function delta(p) {
  if (!p.p30?.ordered || !p.s30) return '';
  const k = ((p.s30.ordered - p.p30.ordered) / p.p30.ordered) * 100;
  return Math.abs(k) < 1 ? 'как было' : `${k > 0 ? '+' : '−'}${Math.round(Math.abs(k))}%`;
}

export function advBtn(S, { p, a }) {
  if (S.cart.has(p.sku)) return `<button class="btn small on" data-act="uncart" data-sku="${esc(p.sku)}">${icon('check')}${rub(S.cart.get(p.sku).to)}</button>`;
  if (a.price == null) return a.action === 'cost' ? `<button class="btn small ghost" data-act="own" data-sku="${esc(p.sku)}">Указать</button>` : '';
  const s = step(p.price, a.price, S.db.limits);
  if (s.price === p.price) return '';
  return `<button class="btn small" data-act="cart" data-sku="${esc(p.sku)}" data-to="${s.price}" ${s.partial ? `title="До ${rub(a.price)} за один шаг нельзя: лимит ${pct(S.db.limits.maxStepPct)}"` : ''}>Поставить ${rub(s.price)}</button>`;
}

// Что ассистент нашёл у продавцов настоящего товара
function verifiedBox(p) {
  const v = p.verified;
  if (!v) return p.comp?.market && !p.comp.marketIsUs ? '<p class="note">Цену конкурента из отчёта Маркета ассистент ещё не проверял. Там бывают подделки, поэтому снижать по ней Моржа не советует.</p>' : '';
  const row = (y) => `<li><span class="dot ${y.verdict === 'оригинал' ? 'good' : y.verdict === 'подделка' ? 'bad' : ''}"></span><span><strong>${esc(y.name || 'продавец')}</strong>${y.price ? ` – ${rub(y.price)}` : ''}${y.years != null ? `, на Маркете ${esc(String(y.years).replace('.', ','))} г.` : ''}${y.stock != null ? `, в наличии ${n0(y.stock)} шт.` : ''}, ${esc(y.verdict)}${y.why ? `<br><span class="quiet">${esc(y.why)}</span>` : ''}${y.link ? ` <a href="${esc(y.link)}" target="_blank" rel="noopener noreferrer">открыть</a>` : ''}</span></li>`;
  return `<section><h2>Конкуренты, проверенные ассистентом</h2><p>${v.price ? `Самая низкая цена настоящего товара – <strong>${rub(v.price)}</strong>${v.seller ? ` у «${esc(v.seller)}»` : ''}.` : 'Других продавцов настоящего товара ассистент не нашёл.'} Проверено ${date(v.checked)}.${v.note ? ` ${esc(v.note)}` : ''}</p><ul class="plain">${v.sellers.map(row).join('')}</ul></section>`;
}

// ---------- карточка ----------
export function product(S, sku) {
  const r = S.by.get(sku);
  if (!r) return empty('Товар не найден', 'Возможно, его убрали в архив на Маркете.', '<a class="btn" href="#/goods">К товарам</a>');
  const { p, c, a } = r, R = rival(p);
  const s = step(p.price || 0, a.price || 0, S.db.limits);
  const warn = [];
  if (p.quarantine) warn.push('Цена в карантине: товар скрыт с витрины, пока вы не подтвердите или не измените цену в кабинете.');
  if (p.minPromo && c.min != null && p.minPromo < c.min) warn.push(`В кабинете указан минимум для акций ${rub(p.minPromo)}. Это ниже вашей минимальной цены: Маркет может сам опустить цену в акции до убыточной.`);
  return `<a class="back" href="#/goods">${icon('back')}Товары</a>
  <header class="head"><h1>${esc(p.name)}</h1><p class="lead">${esc(p.sku)}${p.category ? `, ${esc(p.category)}` : ''}, остаток ${n0(p.stock || 0)}${p.url ? `, <a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">на Маркете</a>` : ''}</p></header>
  ${warn.map((w) => `<p class="note bad">${w}</p>`).join('')}
  <section class="hero lv${a.level}">
    ${ruler({ zero: c.zero, min: c.min, price: p.price, rival: R?.price, green: p.green, big: true })}
    <div class="say"><div><h2>${esc(a.title)}</h2><p>${esc(a.text)}</p>${a.price != null && s.partial ? `<p class="quiet">До ${rub(a.price)} за один раз нельзя: шаг ограничен ${pct(S.db.limits.maxStepPct)}. Первый шаг – ${rub(s.price)}.</p>` : ''}</div>${advBtn(S, r)}</div>
  </section>
  ${verifiedBox(p)}
  <div class="cols">
    <section><h2>Куда уходит цена</h2>${split(r)}</section>
    <section><h2>Минимальная цена</h2>${scen(r)}
      <h3>Акции Маркета</h3>${p.promos?.length ? `<ul class="plain">${p.promos.map((x) => { const v = promoVerdict(x, p, c); return `<li><span class="dot ${v.ok ? 'good' : v.ok === false ? 'bad' : ''}"></span><span><strong>${esc(x.name)}</strong> до ${date(x.to)}${x.in ? ', вы участвуете' : ''}<br>${esc(v.text)}</span></li>`; }).join('')}</ul>` : '<p class="quiet">Подходящих акций сейчас нет.</p>'}
    </section>
  </div>
  <section><h2>Примерить другую цену</h2><div id="try">${tryBox(S, r)}</div></section>
  <section><h2>История цен</h2><div data-chart="price">${priceChart(S, p, c)}</div></section>
  ${productStats(S, p.sku)}
  <section><h2>Свои настройки товара</h2>${ownForm(S, r)}</section>`;
}

// процент буста не всегда из отчёта: пишем, откуда он на самом деле
const boostSrc = ({ p, c }) => (c.terms.boost.src === 'fact' && p.fact?.boostSrc && p.fact.boostSrc !== 'billed' ? BOOST_SRC[p.fact.boostSrc] : SRC[c.terms.boost.src]);
const SRC = { fact: 'по факту за 30 дней', own: 'задано для товара', manual: 'из настроек', none: 'данных нет', off: 'не считаем' };
function split(r) {
  const c = r.c;
  if (!c.now) return `<p class="quiet">${c.why === 'cost' ? 'Нужна себестоимость.' : 'Нет цены или тарифов Маркета.'}</p>`;
  const b = c.now, t = c.terms;
  const src = { boost: `${pct(t.boost.value)}, ${boostSrc(r)}`, shows: SRC[t.shows.src], loss: SRC[t.loss.src] };
  const rows = [{ name: 'Себестоимость', sum: b.cost, group: 'cost', sub: c.cost.label }, ...b.rows.map((x) => ({ ...x, sub: src[x.id] }))];
  return `<ul class="split">${rows.map((x) => `<li class="${x.group}"><span>${esc(x.name)}${x.sub ? `<small>${esc(x.sub)}</small>` : ''}</span><i><b data-w="${Math.min(100, (x.sum / b.price) * 100)}"></b></i><span class="num">${rub(x.sum)}</span></li>`).join('')}
  <li class="total ${b.profit < 0 ? 'bad' : 'good'}"><span>${b.profit < 0 ? 'Убыток' : 'Остаётся вам'}</span><i></i><span class="num">${rub(b.profit)}</span></li></ul>
  <p class="quiet">${pct(b.pctPrice)} от цены, ${pct(b.pctCost)} от себестоимости. Цель – ${pct(t.pct)} от ${t.mode === 'cost' ? 'себестоимости' : 'цены'}.${c.model ? ` Расчёт по модели ${MODEL[c.model] || esc(c.model)}.` : ''}</p>`;
}

function scen(r) {
  const { p, c } = r;
  if (c.why) return `<p class="quiet">${c.why === 'target' ? 'Цель недостижима: проценты вместе съедают всю цену.' : 'Посчитается, когда будут себестоимость и тарифы.'}</p>`;
  const t = c.terms, row = (n, v, sub) => `<tr><td>${n}<small>${sub}</small></td><td class="num">${rub(v)}</td><td>${ok(p.price) ? (p.price >= v ? '<span class="dot good"></span>проходит' : '<span class="dot bad"></span>не проходит') : ''}</td></tr>`;
  const real = p.fact?.feePct, own = c.now && c.now.rows.filter((r) => r.group === 'market' && r.id !== 'loss').reduce((s, r) => s + r.sum, 0) / c.now.price * 100;
  const off = ok(real) && Math.abs(real - own) > 4;
  return `<table class="mini"><tbody>${row('Без продвижения', c.minNoPromo, 'ни буста продаж, ни буста показов')}${row('С бустом продаж', c.minBoost, `${pct(t.boost.value)}, ${boostSrc(r)}`)}${row('Со всем продвижением', c.min, t.shows.value > 0 ? `ещё ${rub(t.shows.value)} на буст показов` : 'буст показов не тратит')}</tbody></table>
  ${off ? `<p class="note">Маркет на деле списывает ${pct(real)} от цены (${n0(p.fact.feeUnits)} шт.), а по тарифам выходит ${pct(own)}. Проверьте вес и габариты в карточке.</p>` : ''}`;
}

// Интерактивный расчёт: цена → прибыль и цель → цена
export function tryBox(S, r) {
  const { p, c } = r;
  if (!c.cost || !c.fees) return '<p class="quiet">Нужны себестоимость и тарифы.</p>';
  const x = S.trial?.sku === p.sku ? S.trial : { sku: p.sku, price: p.price, boost: c.terms.boost.value, shows: c.terms.shows.value, pct: c.terms.pct };
  return `<form class="try" data-form="try" data-sku="${esc(p.sku)}" autocomplete="off">
    ${field('Цена, ₽', 'price', x.price)}${field('Буст продаж, %', 'boost', round(x.boost))}${field('Буст показов, ₽ на штуку', 'shows', round(x.shows))}${field('Хочу прибыль, %', 'pct', x.pct)}
  </form><div id="try-out">${tryOut(r, x)}</div>`;
}
const round = (x) => Math.round((x || 0) * 100) / 100;
const field = (label, name, v, hint = '', attr = '') => `<label class="f"><span>${label}</span><input name="${name}" inputmode="decimal" value="${esc(v ?? '')}" ${attr}>${hint ? `<small>${hint}</small>` : ''}</label>`;

export function tryOut(r, x) {
  const t = { ...r.c.terms, pct: x.pct, boost: { value: x.boost }, shows: { value: x.shows } };
  const cost = r.c.cost.value, fees = r.c.fees, m = minPrice(cost, fees, t);
  if (!(x.price > 0)) return '<p class="quiet">Введите цену.</p>';
  const b = breakdown(x.price, cost, fees, t);
  return `${ruler({ zero: minPrice(cost, fees, { ...t, pct: 0 }), min: m, price: x.price, rival: rival(r.p)?.price, big: true })}
  <p class="sum">При цене ${rub(x.price)} ${b.profit < 0 ? `убыток <strong class="bad">${rub(-b.profit)}</strong>` : `останется <strong class="good">${rub(b.profit)}</strong>, это ${pct(b.pctPrice)} от цены и ${pct(b.pctCost)} от себестоимости`}. ${m == null ? 'Такая прибыль недостижима.' : `Для прибыли ${pct(x.pct)} от ${t.mode === 'cost' ? 'себестоимости' : 'цены'} нужно минимум <strong>${rub(m)}</strong>.`}</p>
  ${Number.isInteger(x.price) && x.price !== r.p.price && r.p.price ? `<button class="btn" data-act="cart" data-sku="${esc(r.p.sku)}" data-to="${x.price}">Добавить ${rub(x.price)} в изменения</button>` : ''}`;
}

const span = (n) => { const t = today(); return Array.from({ length: n }, (_, i) => addDays(t, i - n + 1)); };

export function priceSeries(S, p, c) {
  const days = span(60).filter((d) => S.db.hist[d]?.[p.sku]);
  const v = (i) => days.map((d) => S.db.hist[d][p.sku][i]);
  return { days, series: [{ name: 'Ваша цена', cls: 'c-price', values: v(0) }, { name: 'Конкурент', cls: 'c-rival', values: v(1) }, ...(c.min ? [{ name: 'Минимум сейчас', cls: 'c-min', values: days.map(() => c.min) }] : [])].filter((s) => s.values.some((x) => x != null)) };
}
const priceChart = (S, p, c) => { const { days, series } = priceSeries(S, p, c); return chart(days, series, { width: width(), title: 'Цена, конкурент и минимум по дням' }); };

export function ownForm(S, { p, c }) {
  const o = S.db.settings.sku?.[p.sku] || {}, t = c.terms;
  return `<form class="grid" data-form="own" data-sku="${esc(p.sku)}" autocomplete="off">
    ${field('Себестоимость вручную, ₽', 'cost', o.cost, c.cost && !o.cost ? `сейчас ${rub2(c.cost.value)}, ${esc(c.cost.label)}` : 'важнее закупок')}
    ${field('Цель по прибыли, %', 'targetPct', o.targetPct, `общая ${pct(S.db.settings.target.pct)}`)}
    ${field('Ставка буста продаж, %', 'boostPct', o.boostPct, `сейчас ${pct(t.boost.value)}, ${SRC[t.boost.src]}`)}
    ${field('Буст показов, ₽ на штуку', 'showsRub', o.showsRub, `сейчас ${rub(t.shows.value)}, ${SRC[t.shows.src]}`)}
    ${field('Упаковка, подарок и доставка до склада, ₽ на штуку', 'extraRub', o.extraRub, `общая ${rub(S.db.settings.extraRub)}`)}
    <label class="sw"><input type="checkbox" name="hold" ${o.hold ? 'checked' : ''}><span>Не давать советов по этому товару</span></label>
    <div class="acts"><button class="btn">Сохранить</button><span class="quiet">Пустое поле – берём общее значение.</span></div></form>`;
}

// ---------- закупки ----------
export function batches(S) {
  const list = [...S.db.batches].sort((a, b) => (a.date < b.date ? 1 : -1));
  const w = weights(S), pay = payback(S);
  return `<header class="head row-h"><div><h1>Закупки</h1><p class="lead">Отсюда берётся себестоимость: цена в валюте, курс, доставка и остальные расходы, поделённые на штуки.</p></div><button class="btn" data-act="batch-new">Добавить закупку</button></header>
  ${list.length ? `<div class="batches">${list.map((b) => { const c = batchCost(b, w); return `<button class="batch" data-act="batch" data-id="${esc(b.id)}"><span><strong>${esc(b.name || 'Без названия')}</strong><small>Заказали ${date(b.date)}, ${b.items.length} ${plural(b.items.length, 'товар', 'товара', 'товаров')}${c ? `, ${n0(c.qty)} шт.` : ''}</small></span><span class="num">${c ? `${rub(c.total)}<small>расходы ${pct(c.goods ? (c.expenses / c.goods) * 100 : 0)} к товару</small>` : '<em class="bad">есть ошибки</em>'}</span>${pay.get(b.id) || ''}</button>`; }).join('')}</div>` : empty('Закупок пока нет', 'Добавьте первую: товары, количество, цену в долларах и доставку. Себестоимость посчитается сама.')}`;
}
const weights = (S) => Object.fromEntries(S.db.products.map((p) => [p.sku, p.dims?.weight || 0]));
const CUR = ['USD', 'CNY', 'EUR', 'RUB'];
const curSel = (v, attr) => `<select ${attr} aria-label="Валюта">${CUR.map((c) => `<option ${c === v ? 'selected' : ''}>${c}</option>`).join('')}</select>`;

export function batchForm(S) {
  const b = S.batch;
  const used = [...new Set([b.cur, ...b.expenses.map((x) => x.cur)])].filter((c) => c !== 'RUB');
  return `<form data-form="batch" autocomplete="off"><h2>${S.db.batches.some((x) => x.id === b.id) ? 'Закупка' : 'Новая закупка'}</h2>
  <div class="grid"><label class="f"><span>Дата</span><input type="date" data-b="date" value="${esc(b.date)}" max="${today()}" required></label><label class="f"><span>Пришла на склад</span><input type="date" data-b="arrives" value="${esc(b.arrives || '')}"><small>или когда придёт, можно примерно</small></label><label class="f"><span>Название</span><input data-b="name" value="${esc(b.name)}" maxlength="80" placeholder="Например, партия 3, море"></label><label class="f"><span>Валюта закупки</span>${curSel(b.cur, 'data-b="cur"')}</label>
  ${used.map((c) => `<label class="f"><span>Курс ${c}, ₽</span><input inputmode="decimal" data-rate="${c}" value="${esc(b.rates[c] ?? '')}"><small>${S.rateNote?.[c] || 'ЦБ на дату закупки, можно поправить'}</small></label>`).join('')}</div>
  <h3>Товары</h3><div class="lines">${b.items.map((i, n) => `<div class="line"><label class="f grow"><span>Товар</span><input list="skus" data-i="${n}" data-k="sku" value="${esc(i.sku)}" placeholder="Начните вводить название или SKU"><small>${esc(S.by.get(i.sku)?.p.name || (i.sku ? 'такого SKU нет в каталоге' : ''))}</small></label><label class="f s"><span>Штук</span><input inputmode="numeric" data-i="${n}" data-k="qty" value="${esc(i.qty ?? '')}"></label><label class="f s"><span>Цена, ${b.cur}</span><input inputmode="decimal" data-i="${n}" data-k="price" value="${esc(i.price ?? '')}"></label><button type="button" class="x" data-act="line-del" data-n="${n}" aria-label="Убрать товар">${icon('x')}</button></div>`).join('')}</div>
  <button type="button" class="btn ghost small" data-act="line-add">Ещё товар</button>
  <h3>Расходы на партию</h3><div class="lines">${b.expenses.map((x, n) => `<div class="line"><label class="f grow"><span>За что</span><input data-e="${n}" data-k="name" value="${esc(x.name)}" maxlength="60" placeholder="Доставка, пошлина, комиссия"></label><label class="f s"><span>Сумма</span><input inputmode="decimal" data-e="${n}" data-k="amount" value="${esc(x.amount ?? '')}"></label><label class="f s"><span>Валюта</span>${curSel(x.cur, `data-e="${n}" data-k="cur"`)}</label><button type="button" class="x" data-act="exp-del" data-n="${n}" aria-label="Убрать расход">${icon('x')}</button></div>`).join('')}</div>
  <button type="button" class="btn ghost small" data-act="exp-add">Ещё расход</button>
  ${b.items.length > 1 ? `<label class="f mid"><span>Как делить расходы между товарами</span><select data-b="alloc"><option value="value" ${b.alloc === 'value' ? 'selected' : ''}>По стоимости закупки</option><option value="qty" ${b.alloc === 'qty' ? 'selected' : ''}>Поровну на каждую штуку</option><option value="weight" ${b.alloc === 'weight' ? 'selected' : ''}>По весу</option></select></label>` : ''}
  <div id="batch-out">${batchOut(S)}</div>
  <div class="acts"><button class="btn">Сохранить закупку</button><button type="button" class="btn ghost" data-act="close">Отмена</button>${S.db.batches.some((x) => x.id === b.id) ? '<button type="button" class="btn danger" data-act="batch-del">Удалить</button>' : ''}</div></form>
  <datalist id="skus">${S.db.products.slice(0, 2000).map((p) => `<option value="${esc(p.sku)}">${esc(p.name)}</option>`).join('')}</datalist>`;
}

export function batchOut(S) {
  const errs = batchErrors(S.batch);
  if (errs.length) return `<p class="quiet">Себестоимость появится, когда всё заполнено. ${esc(errs[0])}.</p>`;
  const c = batchCost(S.batch, weights(S));
  return `<table class="mini cost"><thead><tr><th>Товар</th><th class="num">Закупка</th><th class="num">Расходы</th><th class="num">Себестоимость</th></tr></thead><tbody>${c.items.map((i) => `<tr><td>${esc(S.by.get(i.sku)?.p.name || i.sku)}<small>${n0(i.qty)} шт.</small></td><td class="num">${rub2(i.goodsUnit)}</td><td class="num">${rub2(i.expUnit)}</td><td class="num"><strong>${rub2(i.unit)}</strong></td></tr>`).join('')}</tbody><tfoot><tr><td>Вся партия</td><td class="num">${rub(c.goods)}</td><td class="num">${rub(c.expenses)}</td><td class="num">${rub(c.total)}</td></tr></tfoot></table>${S.batch.alloc === 'weight' && c.alloc !== 'weight' ? '<p class="note">Вес указан не у всех товаров, поэтому расходы поделены по стоимости.</p>' : ''}`;
}

// ---------- показатели ----------
const KI = [['gmv', 'Выручка', rub], ['ordersDelivered', 'Доставлено заказов', n0], ['ordersAvgPrice', 'Средний чек', rub], ['servicesWithoutPromotion', 'Услуги Маркета', rub], ['promotionServices', 'Продвижение', rub], ['boost', 'из него буст продаж', rub], ['promotionWithShows', 'из него буст показов', rub], ['shows', 'Показы', n0], ['toCartConversion', 'Из показа в корзину', pct], ['toOrderConversion', 'Из корзины в заказ', pct]];
const num = (x) => (x == null || x === '' ? null : Number(String(x).replace(/\s/g, '').replace(',', '.')));

export function shop(S) {
  const bars = (list, f) => { const m = Math.max(...list.map((x) => x[1]), 1); return `<ul class="bars">${list.map(([n, v]) => `<li><span>${esc(n)}</span><i><b data-w="${(v / m) * 100}"></b></i><span class="num">${f(v)}</span></li>`).join('')}</ul>`; };
  const geo = (S.db.shop.geo || []).filter((x) => x.name && x.n).slice(0, 12).map((x) => [x.name, x.n]);
  // Маркет отдаёт периоды от новых к старым и первой строкой – итог за год: показываем последние восемь, старые слева
  const start = (r) => monthKey(r.period) || String(r.period || '').match(/^(\d{2})\.(\d{2})\.(\d{4})/)?.slice(1).reverse().join('-');
  const per = (S.period === 'months' ? S.db.shop.months : S.db.shop.weeks)?.filter(start).sort((x, y) => (start(x) < start(y) ? -1 : 1));
  const Q = S.db.shop.quality || {}, QN = { FBS_CANCELLATION_RATE: 'отмены по вине магазина', FBS_LATE_SHIP_RATE: 'поздние отгрузки', DBS_CANCELLATION_RATE: 'отмены по вине магазина', DBS_LATE_DELIVERY_RATE: 'поздние доставки', FBY_CANCELLATION_RATE: 'отмены', FBY_DELIVERY_DIFF_RATE: 'расхождения в поставках' };
  const quality = (S.db.meta.shops || []).filter((x) => Q[x.id]).map((x) => ({ ...x, ...Q[x.id] }));
  const ranks = Object.values(S.db.shop.rank || {}).map((x) => ({ ...x, last: [...(x.rows || [])].reverse().find((r) => num(r.position) > 0) })).filter((x) => x.last);
  return `<div class="cols"><section><h2>Куда уезжают товары</h2>${geo.length ? bars(geo, (v) => `${n0(v)} шт.`) : '<p class="quiet">Появится после ближайшего сбора.</p>'}<p class="quiet">Доставленные заказы за 90 дней, по региону покупателя.</p></section>
  <section><h2>Место среди продавцов</h2>${ranks.length ? `<ul class="plain">${ranks.map((x) => `<li><span><strong>${esc(x.name || 'Категория')}</strong><br>${n0(num(x.last.position))}-е место из ${n0(num(x.last.sellersCount))}${num(x.last.share) != null ? `, доля ${pct(num(x.last.share))}` : ''}</span></li>`).join('')}</ul>` : '<p class="quiet">Маркет сейчас не отдаёт места в ваших категориях.</p>'}
  <h2>Индекс качества</h2>${quality.length ? `<ul class="plain">${quality.map((x) => `<li><span class="dot ${x.rating >= 95 ? 'good' : x.rating >= 80 ? 'amber' : 'bad'}"></span><span><strong>${esc(x.name)}</strong>: ${n0(x.rating)} из 100<br><small>${(x.items || []).map(([k, v]) => `${esc(QN[k] || k)} ${pct(v)}`).join(', ')}</small></span></li>`).join('')}</ul>` : '<p class="quiet">Появится после ближайшего сбора.</p>'}</section></div>
  <section><div class="row-h"><h2>Отчёт Маркета</h2><div class="chips"><button class="chip" data-act="period" data-v="weeks" aria-pressed="${S.period !== 'months'}">Недели</button><button class="chip" data-act="period" data-v="months" aria-pressed="${S.period === 'months'}">Месяцы</button></div></div>
  ${per?.length ? `<div class="scroll"><table class="wide"><thead><tr><th>Показатель</th>${per.slice(-8).map((r) => `<th class="num">${esc(r.period)}</th>`).join('')}</tr></thead><tbody>${KI.filter(([k]) => per.some((r) => r[k] != null)).map(([k, n, f]) => `<tr><td>${n}</td>${per.slice(-8).map((r) => `<td class="num">${f(num(r[k]))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '<p class="quiet">Этого отчёта пока нет.</p>'}</section>`;
}

// ---------- заявки и журнал ----------
const RES = { applied: ['good', 'изменено'], pending: ['', 'Маркет применяет'], quarantine: ['bad', 'карантин'], rejected: ['bad', 'не применено'] };

export function openProposals(S) {
  return S.db.proposals.filter((x) => !S.db.decisions[x.file.replace(/\.json$/, '')] && !S.db.journal.some((e) => e.proposal === x.file.replace(/\.json$/, ''))).filter((x) => { const t = Date.parse(x.data?.created); return !(t && Date.now() - t > 7 * 864e5); });
}

export function requests(S) {
  const open = openProposals(S);
  return `<header class="head"><h1>Заявки</h1><p class="lead">Ассистент предлагает цены, вы решаете. Без вашего подтверждения на Маркете ничего не меняется.</p></header>
  ${S.db.limits.stop ? '<p class="note bad">Включён стоп-кран: цены не меняются, даже если подтвердить. Снять его можно в настройках.</p>' : ''}
  ${S.db.state && !S.db.state.ok ? `<p class="note bad">Последняя смена цен сорвалась: ${esc(S.db.state.error)}. ${when(S.db.state.at)}</p>` : ''}
  ${open.length ? open.map((x) => proposal(S, x)).join('') : empty('Новых заявок нет', 'Когда ассистент что-то предложит, заявка появится здесь.')}
  ${editsBox(S)}
  <section><h2>Журнал</h2>${S.db.journal.length ? `<ol class="log">${[...S.db.journal].sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 40).map((e) => entry(S, e)).join('')}</ol>` : '<p class="quiet">Цены ещё не меняли.</p>'}</section>`;
}

// ---------- правки данных от ассистента ----------
const val = (f, v) => (v == null ? `<em>${f === 'cost' ? 'по закупкам' : 'общее'}</em>` : f === 'hold' ? (v ? 'да' : 'нет') : f === 'cost' || f === 'showsRub' || f === 'extraRub' ? rub2(v) : pct(v));
function editChange(S, c) {
  const name = (sku) => `<a href="#/p/${encodeURIComponent(sku)}">${esc(S.by.get(sku)?.p.name || sku)}</a>`;
  if (c.type === 'sku') return `<li><span>${name(c.sku)}: ${esc(EDIT_NAMES[c.field] || c.field)}<span class="move">${val(c.field, c.before)} ${icon('to')} ${val(c.field, c.after)}</span></span><small>${esc(c.why)}</small></li>`;
  const line = (name, x, y) => `<li><span>${name}<span class="move">${x} ${icon('to')} ${y}</span></span><small>${esc(c.why)}</small></li>`;
  if (c.type === 'set' || c.type === 'limit') return line(`<a href="#/settings">${esc((c.type === 'set' ? SET_FIELDS : LIMIT_FIELDS)[c.path]?.name || c.path)}</a>`, esc(editValue(c, 'before')), esc(editValue(c, 'after')));
  if (c.type === 'text') return `<li data-own><span>Надпись<span class="move">«${esc(c.before ?? c.from)}» ${icon('to')} «${esc(c.after ?? c.from)}»</span></span><small>${esc(c.why)}</small></li>`;
  if (c.type === 'reviews') return `<li><span><a href="#/settings">Черновик ответов на отзывы 5★</a>: ${c.after?.length || 0} ${plural(c.after?.length || 0, 'вариант', 'варианта', 'вариантов')}. Утвердить – в «Настройках»</span><small>${esc(c.why)}</small></li>`;
  if (c.type === 'stock') { const x = c.after || c.before; return `<li><span>${name(x.sku)}: ${esc(STOCK_KINDS[x.kind] || x.kind).toLowerCase()} ${n0(x.qty)} шт. от ${date(x.date)}${c.after ? '' : ' – запись удалена'}</span><small>${esc(c.why)}</small></li>`; }
  const b = c.after || c.before, what = !c.before ? 'новая закупка' : !c.after ? 'закупка удалена' : 'закупка изменена';
  return `<li><span><a href="#/batches">${esc(b.name || c.id)}</a>: ${what}, ${b.items.length} ${plural(b.items.length, 'товар', 'товара', 'товаров')}</span><small>${esc(c.why)}</small></li>`;
}
function editsBox(S) {
  const log = [...(S.db.editLog || [])].sort((a, b) => ((a.at || '') < (b.at || '') ? 1 : -1)).slice(0, 20);
  if (!log.length) return '';
  const unseen = log.filter((e) => !e.seen).length;
  return `<section><h2>Правки ассистента</h2><p class="quiet">По вашей просьбе ассистент меняет себестоимость, закупки, настройки, лимиты, склад и надписи. Моржа применяет правку, когда вы её открываете, и записывает, что было. Не согласны – верните.</p>
  ${unseen ? `<p><button class="btn ghost small" data-act="edits-seen">Всё просмотрел</button></p>` : ''}
  <ol class="log edits">${log.map((e) => {
    const big = (e.impact || []).filter((x) => x.big), mins = (e.impact || []).filter((x) => x.sku && x.minBefore && x.minAfter && Math.round(x.minBefore) !== Math.round(x.minAfter));
    return `<li class="${e.state === 'reverted' ? 'off' : ''}"><div class="when">${when(e.at || e.created)}<small>${esc(e.by || 'Ассистент')}${e.state === 'reverted' ? ', отменена' : ''}${e.seen ? '' : ', новая'}</small></div>
    <div>${e.asked ? `<p class="quiet">Вы просили: «${esc(e.asked)}»</p>` : ''}${e.comment ? `<p>${esc(e.comment)}</p>` : ''}${big.length ? `<p class="note bad">Крупное изменение: ${esc(big.map((x) => `${x.sku ? `${S.by.get(x.sku)?.p.name || x.sku} – ` : ''}${x.why}`).join('; '))}. Проверьте.</p>` : ''}
    <ul>${e.changes.map((c) => editChange(S, c)).join('')}</ul>
    ${mins.length ? `<p class="quiet">Минимальная цена: ${mins.map((x) => `${esc(S.by.get(x.sku)?.p.name || x.sku)} ${rub(x.minBefore)} ${icon('to')} ${rub(x.minAfter)}`).join('; ')}.</p>` : ''}
    ${e.state === 'applied' ? `<button class="btn ghost small" data-act="edit-undo" data-id="${esc(e.id)}">Вернуть как было</button>` : ''}</div></li>`;
  }).join('')}</ol></section>`;
}

function proposal(S, { file, data }) {
  const id = file.replace(/\.json$/, ''), p = parseProposal(data);
  const rows = p.items.map((i) => {
    const r = S.by.get(i.sku);
    const bad = !r ? ['Товара нет в каталоге'] : check(S, r, i.to, i.from);
    const left = r?.c.cost && r.c.fees ? breakdown(i.to, r.c.cost.value, r.c.fees, r.c.terms) : null;
    return `<li class="${bad.length ? 'off' : ''}"><label><input type="checkbox" name="sku" value="${esc(i.sku)}" data-to="${i.to}" ${bad.length ? 'disabled' : 'checked'}><span><strong>${esc(r?.p.name || i.sku)}</strong><span class="move">${rub(i.from)} ${icon('to')} ${rub(i.to)}</span></span></label>
      <p>${esc(i.reason)}${i.links.map((l, n) => ` <a href="${esc(l)}" target="_blank" rel="noopener noreferrer">ссылка${i.links.length > 1 ? ` ${n + 1}` : ''}</a>`).join('')}</p>
      <p class="quiet">${left ? `Останется ${rub(left.profit)} (${pct(left.pctPrice)}), минимум ${rub(r.c.min)}.` : ''}</p>${bad.length ? `<p class="bad">${esc(bad.join('. '))}.</p>` : ''}</li>`;
  }).join('');
  return `<form class="prop" data-form="prop" data-id="${esc(id)}"><header><h2>${p.items.length ? esc(p.by) : esc(file)}</h2>${p.created ? `<span class="quiet">${when(p.created)}</span>` : ''}</header>${p.comment ? `<p>${esc(p.comment)}</p>` : ''}${p.errors.length ? `<p class="note">В файле заявки ошибки: ${esc(p.errors.join('; '))}.</p>` : ''}<ul>${rows}</ul>
  <div class="acts">${p.items.length ? '<button class="btn">Проверить выбранное</button>' : ''}<button type="button" class="btn ghost" data-act="reject" data-id="${esc(id)}">${p.items.length ? 'Отклонить всё' : 'Убрать'}</button></div></form>`;
}

function entry(S, e) {
  return `<li><div class="when">${when(e.at)}<small>${e.kind === 'rollback' ? 'откат' : e.proposal ? 'заявка ассистента' : 'вручную'}${e.by ? `, ${esc(e.by)}` : ''}</small></div><ul>${e.items.map((i) => { const [c, t] = RES[i.result] || ['', i.result]; const r = S.by.get(i.sku); const can = r && (i.result === 'applied' || i.result === 'quarantine') && r.p.price === i.to && e.kind !== 'rollback'; return `<li><span><a href="#/p/${encodeURIComponent(i.sku)}">${esc(r?.p.name || i.sku)}</a><span class="move">${rub(i.from)} ${icon('to')} ${rub(i.to)}</span></span><span class="st"><span class="dot ${c}"></span>${t}${can ? `<button class="btn ghost small" data-act="rollback" data-sku="${esc(i.sku)}" data-to="${i.from}">Вернуть ${rub(i.from)}</button>` : ''}</span>${i.why || i.note ? `<small>${esc(i.why || i.note)}</small>` : ''}</li>`; }).join('') || `<li><small>${esc(e.error || '')}</small></li>`}</ul></li>`;
}

// Предварительная проверка: те же правила, что у исполнителя
export function check(S, r, to, from = r.p.price, kind = 'change') {
  const last = S.db.journal.filter((e) => e.items.some((i) => i.sku === r.p.sku && i.result !== 'rejected')).map((e) => e.at).sort().pop();
  const day = S.db.journal.filter((e) => Date.now() - Date.parse(e.at) < 864e5).reduce((s, e) => s + e.items.filter((i) => i.result !== 'rejected').length, 0);
  return checkChange({ sku: r.p.sku, from, to, min: r.c.min }, { limits: S.db.limits, now: new Date().toISOString(), current: r.p.price, last, today: day, kind });
}

export function confirmBox(S) {
  const rows = [...S.cart].map(([sku, x]) => ({ r: S.by.get(sku), ...x })).filter((x) => x.r).map((x) => ({ ...x, bad: check(S, x.r, x.to) }));
  const good = rows.filter((x) => !x.bad.length);
  const dem = S.demo ? '<p class="note">Это демо: на Маркет ничего не уйдёт.</p>' : '';
  return `<h2>Изменить цены на Маркете</h2>${dem}${S.db.keys && !S.db.keys.price?.ok ? `<p class="note bad">Ключ на смену цен не работает: ${esc(S.db.keys.price?.error || 'не подключён')}. Цены не поменяются.</p>` : ''}<ul class="conf">${rows.map(({ r, to, bad }) => { const b = r.c.cost && r.c.fees ? breakdown(to, r.c.cost.value, r.c.fees, r.c.terms) : null; return `<li class="${bad.length ? 'off' : ''}"><span><strong>${esc(r.p.name)}</strong><span class="move">${rub(r.p.price)} ${icon('to')} ${rub(to)}</span>${b ? `<small>останется ${rub(b.profit)}, сейчас ${rub(r.c.now?.profit)}</small>` : ''}${bad.length ? `<small class="bad">${esc(bad.join('. '))}</small>` : ''}</span><button class="x" data-act="uncart" data-sku="${esc(r.p.sku)}" aria-label="Убрать">${icon('x')}</button></li>`; }).join('')}</ul>
  <div class="acts"><button class="btn" data-act="send" ${good.length ? '' : 'disabled'}>Изменить ${good.length} ${plural(good.length, 'цену', 'цены', 'цен')}</button><button class="btn ghost" data-act="close">Не сейчас</button></div>`;
}

// ---------- настройки ----------
export function settings(S) {
  const s = { ...DEFAULT_SETTINGS, ...S.db.settings }, L = S.db.limits, st = S.db.status;
  const mode = (name, v, manual, hint) => `<label class="f"><span>${hint}</span><select name="${name}"><option value="fact" ${v.mode === 'fact' ? 'selected' : ''}>По факту из отчётов Маркета</option><option value="manual" ${v.mode === 'manual' ? 'selected' : ''}>Своё значение</option><option value="off" ${v.mode === 'off' ? 'selected' : ''}>Не учитывать</option></select></label><div ${v.mode === 'manual' ? '' : 'hidden'}>${field(manual[0], manual[1], manual[2])}</div>`;
  return `<header class="head"><h1>Настройки</h1></header>
  <section><h2>Как считать минимальную цену</h2><form class="grid" data-form="settings" autocomplete="off">
    ${field('Цель по прибыли, %', 'pct', s.target.pct)}
    <label class="f"><span>Процент считать от</span><select name="mode"><option value="price" ${s.target.mode === 'price' ? 'selected' : ''}>цены продажи</option><option value="cost" ${s.target.mode === 'cost' ? 'selected' : ''}>себестоимости</option></select><small>от цены получается строже</small></label>
    ${field('УСН «Доходы», %', 'usn', s.tax.usn)}${field('НДС внутри цены, %', 'vat', s.tax.vat, '0, если не платите')}
    <label class="f"><span>Если закупок несколько</span><select name="costMethod"><option value="last" ${s.costMethod === 'last' ? 'selected' : ''}>себестоимость последней</option><option value="avg" ${s.costMethod === 'avg' ? 'selected' : ''}>средняя себестоимость</option></select></label>
    ${field('Упаковка и путь до склада, ₽', 'extraRub', s.extraRub, 'на штуку')}
    ${mode('boostMode', s.boost, ['Буст продаж, %', 'boostPct', s.boost.pct], 'Буст продаж')}
    ${mode('showsMode', s.shows, ['Буст показов, ₽ на штуку', 'showsRub', s.shows.rub], 'Буст показов')}
    ${mode('lossMode', s.loss, ['Невыкупы, ₽ на штуку', 'lossRub', s.loss.rub], 'Невыкупы и возвраты')}
    ${field('Вставать ниже конкурента на, ₽', 'undercutRub', s.undercutRub, '0 – вровень')}
    ${field('Сколько едет новая партия, дней', 'lead', s.supply?.lead ?? 30, 'от заказа до склада')}${field('На сколько дней продаж брать', 'cover', s.supply?.cover ?? 30, 'для подсказок по запасам')}
    <label class="f"><span>Остатки в магазинах кабинета</span><select name="stockMode"><option value="one" ${s.stockMode !== 'sum' ? 'selected' : ''}>один склад на все магазины</option><option value="sum" ${s.stockMode === 'sum' ? 'selected' : ''}>склады разные, складывать</option></select><small>FBS, DBS и Экспресс обычно продают одну и ту же полку</small></label>
    <div class="acts"><button class="btn">Сохранить расчёт</button></div></form></section>
  <section><h2>Ограничения на смену цен</h2><form class="grid" data-form="limits" autocomplete="off">
    <label class="sw stop"><input type="checkbox" name="stop" ${L.stop ? 'checked' : ''}><span><strong>Стоп-кран.</strong> Пока включён, цены на Маркете не меняются вообще</span></label>
    ${field('Максимальный шаг за раз, %', 'maxStepPct', L.maxStepPct, 'резкие скачки Маркет отправляет в карантин')}${field('Один товар не чаще, чем раз в, ч', 'minHours', L.minHours)}${field('Изменений в сутки на весь магазин', 'maxPerDay', L.maxPerDay)}
    <label class="f full"><span>Не трогать эти товары: SKU через запятую</span><input name="blocked" value="${esc((L.blocked || []).join(', '))}"></label>
    <label class="sw"><input type="checkbox" name="allowBelowMin" ${L.allowBelowMin ? 'checked' : ''}><span>Разрешать цену ниже минимальной, например для распродажи</span></label>
    <div class="acts"><button class="btn">Сохранить ограничения</button></div></form></section>
  ${fixedBox(S)}
  ${keysBox(S)}
  ${reviewsBox(S)}
  ${textsBox(S)}
  <section><h2>Данные Маркета</h2><p>${st.updated ? `Обновлены ${when(st.updated)}.` : 'Ещё не собирались.'} ${S.db.meta.business?.name ? `Кабинет «${esc(S.db.meta.business.name)}».` : ''}</p>
    ${S.db.meta.business?.onlyDefaultPrice === false ? '<p class="note">В кабинете включены отдельные цены для магазинов. Инструмент меняет только общую цену: там, где у магазина своя, она не подействует.</p>' : ''}
    <ul class="plain parts">${Object.values(st.parts || {}).map((p) => `<li><span class="dot ${p.error ? 'bad' : 'good'}"></span><span>${esc(p.title)}${p.error ? `<br><small class="bad">${esc(p.error)}. Показываем прежние данные${p.ok ? ` от ${when(p.ok)}` : ''}</small>` : `<small> ${when(p.ok)}${p.note ? `, ${esc(p.note)}` : ''}</small>`}</span></li>`).join('')}</ul></section>
  <section><h2>Вход</h2>${S.demo ? '<p>Вы смотрите демо с выдуманным магазином.</p><button class="btn" data-act="exit">Подключить свой магазин</button>' : `<p>Подключены репы ${esc(S.conn.owner)}/${esc(S.conn.data)} и ${esc(S.conn.exec)}. Токен хранится в этом браузере, зашифрован PIN-кодом.${S.conn.till ? ` Действует до ${date(S.conn.till)}.` : ''}</p><div class="acts"><button class="btn ghost" data-act="lock">Закрыть на PIN</button><button class="btn danger" data-act="forget">Забыть токен на этом устройстве</button></div>`}</section>`;
}

// ---------- постоянные расходы ----------
export const fixedDraft = (S) => S.fixed || S.db.settings.fixed || [];
function fixedBox(S) {
  const l = fixedDraft(S);
  return `<section id="fixed"><h2>Постоянные расходы магазина</h2><p class="quiet">То, что платите мимо Маркета каждый месяц: ассистент, зарплата, аренда. Подписку и персонального менеджера Моржа берёт из отчётов Маркета сама, сюда их не пишите. Итог – в «Аналитике», раздел «Месяцы».</p>
  <form data-form="fixed" autocomplete="off"><div class="lines">${l.map((x, i) => `<div class="line"><label class="f grow"><span>За что</span><input data-fx="${i}" data-k="name" value="${esc(x.name)}" maxlength="60"></label><label class="f s"><span>₽ в месяц</span><input inputmode="decimal" data-fx="${i}" data-k="rub" value="${esc(x.rub ?? '')}"></label><label class="f s mo"><span>С месяца</span><input type="month" data-fx="${i}" data-k="from" value="${esc(x.from || '')}"></label><label class="f s mo"><span>По месяц</span><input type="month" data-fx="${i}" data-k="to" value="${esc(x.to || '')}"></label><button type="button" class="x" data-act="fixed-del" data-n="${i}" aria-label="Убрать расход">${icon('x')}</button></div>`).join('') || '<p class="quiet">Пока ничего не записано.</p>'}</div>
  <p class="err" role="alert"></p><div class="acts"><button class="btn">Сохранить расходы</button><button type="button" class="btn ghost" data-act="fixed-add">Добавить расход</button>${S.fixed ? '<button type="button" class="btn ghost" data-act="fixed-reset">Отменить правки</button>' : ''}</div></form></section>`;
}

// ---------- ключи Маркета ----------
const KEYS = [['read', 'Чтение', 'собирает данные Маркета', 'YM_KEY'], ['price', 'Цены', 'меняет цены после вашего подтверждения', 'YM_PRICE_KEY'], ['feedback', 'Отзывы', 'отвечает на отзывы 5★', 'YM_FEEDBACK_KEY']];
export function keysBox(S) {
  const k = S.db.keys, r = S.db.status.key, st = { read: r ? { set: true, ok: !!r.readOnly && !S.db.status.parts?.shops?.error, error: S.db.status.parts?.shops?.error || S.db.status.parts?.key?.error } : null, price: k?.price, feedback: k?.feedback };
  return `<section id="keys"><h2>Ключи Маркета</h2><ul class="plain">${KEYS.map(([id, n, what, name]) => { const x = st[id]; return `<li><span class="dot ${x?.ok ? 'good' : x?.set ? 'bad' : ''}"></span><span><strong>${n}</strong> – ${what}<br><small class="${x?.set && !x.ok ? 'bad' : ''}">${x?.ok ? 'работает, права верные' : !x ? 'ещё не проверяли' : x.set ? esc(x.error || 'не работает') : `не подключён (секрет ${name})`}</small></span></li>`; }).join('')}</ul>
  <p class="quiet">${k?.at ? `Проверено ${when(k.at)}. ` : ''}Ключи лежат в секретах GitHub. Моржа и ассистент их не видят и поменять не могут.</p><div class="acts"><button class="btn ghost" data-act="keys-check">Проверить ключи</button></div></section>`;
}

// ---------- свои надписи ----------
function textsBox(S) {
  const l = Object.entries(S.db.settings.texts || {});
  return l.length ? `<section data-own><h2>Свои надписи</h2><p class="quiet">Их поменял ассистент по вашей просьбе.</p><ul class="plain">${l.map(([a, b]) => `<li><span>«${esc(a)}» ${icon('to')} «${esc(b)}» <button class="btn ghost small" data-act="text-del" data-v="${esc(a)}">Вернуть</button></span></li>`).join('')}</ul></section>` : '';
}

// ---------- склад ----------
export function stock(S) {
  const A = S.full, l = ledger(A), on = l.filter((x) => x.base != null), off = l.filter((x) => x.base == null), live = off.filter((x) => x.market > 0), bad = on.filter((x) => x.diff), gaps = stockGaps(A), pick = toPickUp(A), sum = (a, k) => a.reduce((s, x) => s + (x[k] || 0), 0);
  const link = (x) => `<a href="#/p/${encodeURIComponent(x.sku)}">${esc(x.name)}</a>`, card = (n, v, sub) => `<div class="kpi"><span>${n}</span><strong>${v}</strong><small>${sub}</small></div>`;
  const sign = (n) => `${n > 0 ? '+' : ''}${n0(n)}`, late = on.filter((x) => daysBetween(x.date, A.today) > COUNT_DAYS).length;
  const head = `<header class="head row-h"><div><h1>Склад</h1><p class="lead">Сколько товара должно лежать на полке и сходится ли это с Маркетом. В кабинете Моржа остатки не меняет.</p></div><div class="acts"><button class="btn" data-act="stock-new" data-v="count">Пересчитал на полке</button><button class="btn ghost" data-act="stock-new" data-v="out">Списать</button><button class="btn ghost" data-act="stock-new" data-v="in">Приход</button></div></header>`;
  if (!on.length) return `${head}${empty('Нужна точка отсчёта', 'Моржа посчитает приход и расход сама, но ей надо знать, с чего начать. Можно взять нынешние остатки Маркета, а потом поправить те товары, где на полке другое число.', '<button class="btn" data-act="stock-base">Начать с остатков Маркета</button>')}${gapBox(gaps)}${pickBox(S, pick)}`;
  const rows = [...on].sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff) || b.out - a.out);
  const log = [...S.db.stock].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)).slice(0, 12);
  return `${head}
  <div class="kpis n4">${card('Должно быть на полке', `${n0(sum(on, 'left'))} шт.`, `на ${rub(sum(on, 'value'))} по себестоимости`)}${card('Не сходится с Маркетом', bad.length, bad.length ? `${plural(bad.length, 'товар', 'товара', 'товаров')}, в сумме ${sign(sum(bad, 'diff'))} шт.` : 'всё сходится')}${card('Списали', `${n0(sum(on, 'off'))} шт.`, 'с последнего пересчёта')}${card('Забрать возвратов', pick.length, pick.length ? 'лежат в пункте выдачи' : 'ничего не ждёт')}</div>
  ${off.length ? `<p class="note">${off.length} ${plural(off.length, 'товар', 'товара', 'товаров')} без точки отсчёта${live.length ? `, из них ${live.length} в наличии` : ''}. <button class="btn ghost small" data-act="stock-base">Взять остатки Маркета</button></p>` : ''}
  ${late ? `<p class="quiet foot-note">${late} ${plural(late, 'товар пересчитывали', 'товара пересчитывали', 'товаров пересчитывали')} больше ${COUNT_DAYS} дней назад.</p>` : ''}
  ${gapBox(gaps)}${pickBox(S, pick)}
  <section><h2>По товарам</h2><p class="quiet">Было при пересчёте + закупки и приход − списания − заказы + вернувшиеся невыкупы = должно быть. Заказ вычитается сразу, как его оформили.</p><div class="scroll"><table class="wide sticky"><thead><tr><th>Товар</th><th class="num">Пересчёт</th><th class="num">Пришло</th><th class="num">Списали</th><th class="num">Заказы</th><th class="num">Вернулось</th><th class="num">Должно быть</th><th class="num">На Маркете</th><th class="num">Разница</th><th></th></tr></thead><tbody>${rows.map((x) => `<tr><td>${link(x)}<small>${esc(x.sku)}</small></td><td class="num">${n0(x.base)}<small>${date(x.date)}</small></td><td class="num">${x.came + x.extra ? `+${n0(x.came + x.extra)}` : ''}</td><td class="num">${x.off ? `−${n0(x.off)}` : ''}</td><td class="num">${x.out ? `−${n0(x.out)}` : ''}</td><td class="num">${x.back ? `+${n0(x.back)}` : ''}</td><td class="num ${x.left < 0 ? 'bad' : ''}"><strong>${n0(x.left)}</strong></td><td class="num">${n0(x.market)}</td><td class="num ${x.diff ? 'bad' : ''}">${x.diff ? sign(x.diff) : ''}</td><td><button class="btn ghost small" data-act="stock-new" data-v="count" data-sku="${esc(x.sku)}">Пересчитал</button></td></tr>`).join('')}</tbody></table></div></section>
  <section><h2>Журнал</h2>${log.length ? `<ul class="plain">${log.map((x) => `<li><span class="dot ${x.kind === 'out' ? 'bad' : x.kind === 'in' ? 'good' : ''}"></span><span>${date(x.date)}, ${esc(STOCK_KINDS[x.kind]).toLowerCase()}: <a href="#/p/${encodeURIComponent(x.sku)}">${esc(S.by.get(x.sku)?.p.name || x.sku)}</a>, ${n0(x.qty)} шт.${x.note ? ` <small>${esc(x.note)}</small>` : ''} <button class="x" data-act="stock-del" data-id="${esc(x.id)}" aria-label="Удалить запись">${icon('x')}</button></span></li>`).join('')}</ul>${S.db.stock.length > log.length ? `<p class="quiet">Показаны последние ${log.length} из ${S.db.stock.length}.</p>` : ''}` : '<p class="quiet">Записей нет.</p>'}</section>`;
}
const gapBox = (l) => (l.length ? `<section><h2>Магазины показывают разное</h2><p class="quiet">Один товар, одна полка, а остаток в магазинах разный. Где больше, чем есть, могут купить лишнее, и заказ придётся отменять. Поправьте в кабинете.</p><ul class="plain">${l.slice(0, 15).map((x) => `<li><span class="dot amber"></span><span><a href="#/p/${encodeURIComponent(x.sku)}">${esc(x.name)}</a><br><small>${x.shops.map((y) => `${esc(y.name)}: ${n0(y.n)}`).join(', ')}</small></span></li>`).join('')}</ul>${l.length > 15 ? `<p class="quiet">И ещё ${l.length - 15}.</p>` : ''}</section>` : '');
const pickBox = (S, l) => (l.length ? `<section><h2>Забрать из пункта выдачи</h2><ul class="plain">${l.slice(0, 20).map((x) => `<li><span class="dot ${x.till && x.till <= addDays(today(), 3) ? 'bad' : 'amber'}"></span><span>${x.items.map((i) => esc(S.by.get(i.sku)?.p.name || i.sku)).join(', ')}<br><small>заказ ${esc(String(x.order))}${x.till ? `, до ${date(x.till)}` : ''}</small></span></li>`).join('')}</ul></section>` : '');

export function stockForm(S) {
  const o = S.op;
  return `<form data-form="stock" autocomplete="off"><h2>Запись склада</h2><div class="grid">
  <label class="f"><span>Что записать</span><select name="kind">${[['count', 'Пересчитал на полке'], ['out', 'Списание'], ['in', 'Приход мимо закупок']].map(([v, n]) => `<option value="${v}" ${o.kind === v ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
  <label class="f"><span>Дата</span><input type="date" name="date" value="${esc(o.date)}" max="${today()}" required><small>для пересчёта – на конец дня</small></label>
  <label class="f full"><span>Товар</span><input list="skus2" name="sku" value="${esc(o.sku)}" placeholder="Начните вводить название или SKU" required></label>
  ${field('Сколько штук', 'qty', o.qty, '', 'required')}
  <label class="f"><span>Пометка</span><input name="note" value="${esc(o.note)}" maxlength="200" placeholder="брак, подарок, себе"><small>для списания обязательно</small></label></div>
  <p class="quiet">Закупки и заказы записывать не нужно: их Моржа считает сама.</p><p class="err" role="alert"></p>
  <div class="acts"><button class="btn">Записать</button><button type="button" class="btn ghost" data-act="close">Отмена</button></div></form>
  <datalist id="skus2">${S.db.products.slice(0, 2000).map((p) => `<option value="${esc(p.sku)}">${esc(p.name)}</option>`).join('')}</datalist>`;
}

// ---------- ответы на отзывы 5★ ----------
// Черновик на экране: то, что сейчас правят, иначе сохранённый черновик, иначе утверждённый набор, иначе варианты разработчика
export const reviewDraft = (S) => S.rvDraft || S.db.reviews?.cfg.draft?.texts || S.db.reviews?.cfg.active?.texts || REVIEW_DRAFTS;
const RV = { published: ['good', 'ответили'], skipped: ['', 'пропущен'], error: ['bad', 'не вышло'] };
export function reviewsBox(S) {
  const R = S.db.reviews || { cfg: {} }, c = R.cfg, a = c.active, st = R.state, texts = reviewDraft(S);
  const src = S.rvDraft ? 'Правите сейчас, не сохранено' : c.draft?.texts ? `Черновик${c.draft.by ? ` от ${esc(c.draft.by)}` : ''}, ${when(c.draft.at)}, не утверждён` : a ? 'Утверждённый набор' : 'Варианты от разработчика, не утверждены';
  const log = [...(R.log || [])].sort((x, y) => (x.at < y.at ? 1 : -1)).slice(0, 10);
  return `<section id="reviews"><h2>Ответы на отзывы 5★</h2>
  <p class="quiet">Моржа отвечает только на новые отзывы с оценкой 5 из 5 и только текстами, которые вы утвердили. Варианты идут по кругу, соседние ответы не повторяются. На один отзыв – один ответ. Отзывы ниже пяти и уже опубликованные ответы не трогает.</p>
  ${c.on ? `<p class="note">Включены с ${when(c.since)}${c.onBy ? `, ${esc(c.onBy)}` : ''}. Отвечаем на отзывы, оставленные после этого.</p>` : '<p>Сейчас выключены.</p>'}
  ${a ? `<p class="quiet">В работе набор №${a.v}: ${a.texts.length} ${plural(a.texts.length, 'вариант', 'варианта', 'вариантов')}, утвердил ${esc(a.approvedBy || '–')} ${when(a.approvedAt)}.</p>` : '<p class="quiet">Утверждённого набора нет: даже включённые ответы ничего не опубликуют.</p>'}
  ${st?.error ? `<p class="note bad">Последний запуск ${when(st.at)}: ${esc(st.error)}</p>` : st?.at ? `<p class="quiet">Последний запуск ${when(st.at)}: ${esc(st.note || 'всё в порядке')}.</p>` : ''}
  <div class="acts">${c.on ? '<button class="btn ghost" data-act="rv-off">Выключить ответы</button>' : `<button class="btn" data-act="rv-on" ${a ? '' : 'disabled'}>Включить ответы</button>`}</div>
  <form data-form="reviews" class="rv" autocomplete="off"><h3>Варианты ответа</h3><p class="quiet">${src}. До ${REVIEW_MAX} знаков, без ссылок, телефонов и почты: Маркет такие ответы не пропускает.</p>
  <ol class="rv-list">${texts.map((t, i) => { const e = reviewTextErrors(t); return `<li><label class="f"><span>Вариант ${i + 1}</span><textarea data-rv="${i}" rows="3" maxlength="${REVIEW_MAX}">${esc(t)}</textarea>${e.length ? `<small class="bad">${esc(e.join('; '))}</small>` : ''}</label><button type="button" class="x" data-act="rv-del" data-n="${i}" aria-label="Убрать вариант ${i + 1}">${icon('x')}</button></li>`; }).join('')}</ol>
  <p class="err" role="alert"></p>
  <div class="acts"><button class="btn">Утвердить набор</button><button type="button" class="btn ghost" data-act="rv-save">Сохранить черновик</button><button type="button" class="btn ghost" data-act="rv-add">Добавить вариант</button>${S.rvDraft ? '<button type="button" class="btn ghost" data-act="rv-reset">Отменить правки</button>' : ''}</div></form>
  ${log.length ? `<h3>Последние ответы</h3><ol class="log">${log.map((e) => { const [k, t] = RV[e.result] || ['', e.result]; return `<li><div class="when">${when(e.at)}<small>${e.n ? `вариант ${e.n}${e.v ? `, набор №${e.v}` : ''}` : ''}</small></div><ul><li><span><a href="#/p/${encodeURIComponent(e.sku || '')}">${esc(S.by.get(e.sku)?.p.name || e.sku || 'товар')}</a></span><span class="st"><span class="dot ${k}"></span>${t}</span>${e.why ? `<small>${esc(e.why)}</small>` : ''}</li></ul></li>`; }).join('')}</ol>` : ''}
  ${S.demo ? '' : '<p class="quiet">Для работы нужен отдельный ключ Маркета с доступом только «Общение с покупателями» (communication): секрет <code>YM_FEEDBACK_KEY</code> в репе исполнителя. С ключом шире Моржа отвечать откажется.</p>'}</section>`;
}

// ---------- вход ----------
export function connect(owner) {
  return `<div class="gate"><img class="mascot" src="icons/morzh.svg" alt="Морж утирает слёзы деньгами" width="160" height="135"><h1>Моржа</h1><p class="lead">Минимальная цена, прибыль и конкуренты по каждому товару на Яндекс Маркете.</p>
  <button class="btn big" data-act="demo">Посмотреть на примере</button>
  <form data-form="connect" autocomplete="off"><h2>Подключить свой магазин</h2>
  <div class="grid">${field('Владелец реп на GitHub', 'owner', owner, '', 'required autocapitalize="off" spellcheck="false"')}${field('Репа с данными', 'data', 'marzha-data', '', 'required autocapitalize="off" spellcheck="false"')}${field('Репа исполнителя', 'exec', 'marzha-exec', '', 'required autocapitalize="off" spellcheck="false"')}
  <label class="f full"><span>Токен GitHub</span><input name="token" type="password" required autocomplete="off" spellcheck="false"><small>Fine-grained токен только на эти две репы, право Contents: Read and write. Никуда, кроме GitHub, не уходит.</small></label>
  <label class="f"><span>Придумайте PIN, от 6 цифр</span><input name="pin" type="password" inputmode="numeric" minlength="6" required autocomplete="new-password"></label>
  <label class="f"><span>Ваше имя для журнала</span><input name="name" maxlength="40"></label>
  <label class="f"><span>Когда истекает токен</span><input name="till" type="date"><small>необязательно, напомню за две недели</small></label></div>
  <p class="err" role="alert"></p><button class="btn">Подключить</button></form></div>`;
}
export const lock = (c) => `<div class="gate"><img class="mascot" src="icons/morzh.svg" alt="Морж утирает слёзы деньгами" width="160" height="135"><h1>Моржа</h1><form data-form="unlock" autocomplete="off"><p class="lead">${esc(c.owner)}/${esc(c.data)}</p><label class="f"><span>PIN</span><input name="pin" type="password" inputmode="numeric" required autofocus autocomplete="current-password"></label><p class="err" role="alert"></p><div class="acts"><button class="btn">Открыть</button><button type="button" class="btn ghost" data-act="forget">Забыть токен</button></div></form><button class="btn ghost" data-act="demo">Посмотреть на примере</button></div>`;
