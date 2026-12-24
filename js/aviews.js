// Экраны аналитики. Как и views.js, только строят разметку. Подсказки графиков складываются в S.tips, app.js их подключает.
import * as A from './analytics.js';
import { chart, scatter } from './charts.js';
import { hidden } from './instock.js';
import { addDays, date, esc, icon, n0, ok, pct, plural, rub } from './ui.js';

const n1 = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 }), n2 = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
export const fmt = (f, v) => (!ok(v) ? '–' : f === 'rub' ? rub(v) : f === 'pct' ? pct(v) : f === 'pct2' ? `${n2.format(v)}%` : f === 'n1' ? n1.format(v) : n0(Math.round(v)));
const MON = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'], MONTH = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const dm = (d) => `${+d.slice(8)} ${MON[+d.slice(5, 7) - 1]}`;
const link = (sku) => `#/p/${encodeURIComponent(sku)}`;
export const width = () => Math.max(300, Math.min(1180, (document.querySelector('#view')?.clientWidth || 800) - (innerWidth > 860 ? 56 : 32)));
export const keyName = (by, k) => (by === 'day' ? `${+k.slice(8)}.${k.slice(5, 7)}.${k.slice(0, 4)}` : by === 'week' ? `${+k.slice(8)}.${k.slice(5, 7)} – ${((e) => `${+e.slice(8)}.${e.slice(5, 7)}`)(addDays(k, 6))}` : by === 'month' ? `${MONTH[+k.slice(5) - 1]} ${k.slice(0, 4)}` : k);

// ---------- только в наличии ----------
export const liveBox = (S) => `<label class="sw live"><input type="checkbox" data-in="live" ${S.live ? 'checked' : ''}><span>Убрать товары без остатков</span></label>`;
function liveNote(S) {
  if (!S.live) return '';
  const h = hidden(S.full, S.an, S.range);
  return h.n ? `<p class="note">Показаны только товары в наличии. Скрыто ${h.n} ${plural(h.n, 'товар', 'товара', 'товаров')} без остатка${h.rev >= 1 ? `, за этот период они принесли ${rub(h.rev)} выручки${Math.abs(h.profit) >= 1 ? ` и ${rub(h.profit)} прибыли` : ''}. В цифры ниже это не входит` : ', продаж за этот период у них не было'}.</p>` : '';
}
// запасы, закупки и карточка товара всегда считаются по всему каталогу
const whole = (S) => ({ ...S, an: S.full, live: false });

// ---------- период ----------
const PER = [['7', '7 дней'], ['30', '30 дней'], ['90', '90 дней'], ['month', 'Этот месяц'], ['last', 'Прошлый месяц'], ['own', 'Свои даты']];
export function ranges(S, box = true) {
  const R = S.range, cmp = A.canCompare(S.an, R), part = S.an.first && S.an.first > R.from;
  return `<div class="ranges"><div class="chips" role="group" aria-label="Период">${PER.map(([id, n]) => `<button class="chip" data-act="range" data-v="${id}" aria-pressed="${R.id === id}">${n}</button>`).join('')}</div>
  ${R.id === 'own' ? `<form class="own-dates" data-form="dates"><label>с <input type="date" name="from" value="${R.from}" max="${S.an.yday}" required></label><label>по <input type="date" name="to" value="${R.to}" max="${S.an.yday}" required></label><button class="btn small">Показать</button></form>` : ''}
  <p class="quiet">${dm(R.from)} – ${dm(R.to)}${cmp ? `, в сравнении с ${dm(R.prev.from)} – ${dm(R.prev.to)}` : '. Сравнить не с чем: история короче'}${part ? `. Продажи известны только с ${dm(S.an.first)}` : ''}.</p>${box ? liveBox(S) + liveNote(S) : ''}</div>`;
}

// изменение: у процентов разница в пунктах, у остального в процентах
export function delta(m, x, was) {
  if (!ok(x) || !ok(was)) return '';
  const p = m.f === 'pct' || m.f === 'pct2', d = p ? x - was : was ? ((x - was) / Math.abs(was)) * 100 : null;
  if (d == null) return '';
  if (Math.abs(d) < (p ? 0.05 : 0.5)) return '<b class="same">как было</b>';
  return `<b class="${!m.up ? 'same' : d * m.up > 0 ? 'good' : 'bad'}">${d > 0 ? '+' : '−'}${p ? n1.format(Math.abs(d)) : n0(Math.round(Math.abs(d)))}${p ? ' п.п.' : '%'}</b>`;
}
export function kpis(S, ids, t, was) {
  return `<div class="kpis n${ids.length}">${ids.map((id) => { const m = A.metric(id), x = m.get(t), y = was && m.get(was); return `<div class="kpi" ${m.hint ? `title="${esc(m.hint)}"` : ''}><span>${m.name}</span><strong>${fmt(m.f, x)}</strong><small>${was ? ((d) => `${d}${ok(y) ? (d.includes('как было') ? `, ${fmt(m.f, y)}` : ` было ${fmt(m.f, y)}`) : ''}`)(delta(m, x, y)) : ''}</small></div>`; }).join('')}</div>`;
}
const pair = (S, keep) => [A.total(S.an, S.range, keep), A.canCompare(S.an, S.range) ? A.total(S.an, S.range.prev, keep) : null];
const notes = (S, t) => {
  const out = [];
  if (t.later > 0.5) out.push(`Прибыль и выручка – по доставленным. Ещё едут ${n0(Math.round(t.later))} шт.: если выкупят как обычно, это ${rub(t.laterRev)} выручки и ${rub(t.laterProfit)} прибыли, в итоги они не входят`);
  const dbs = S.an.firstDone ? A.byModel(S.an, S.range).find((x) => x.m === 'DBS') : null;
  if (dbs?.got && !dbs.ship) out.push('Доставка DBS (СДЭК) за этот период не учтена: акта нет. Прибыль по DBS завышена');
  if (t.blind) out.push(`Товары без себестоимости в прибыль не входят, их выручка ${rub(t.rev - t.known)}`);
  if (t.guess) out.push('За самые старые дни списаний Маркета нет, там комиссии посчитаны по нынешним тарифам');
  return out.length ? `<p class="quiet foot-note">${out.join('. ')}.</p>` : '';
};

// ---------- графики по времени ----------
const stepOf = (R) => { const n = A.daysBetween(R.from, R.to) + 1; return n > 200 ? 'month' : n > 62 ? 'week' : 'day'; };
export function timeChart(S, name, id, { keep, height = 220, by = stepOf(S.range), range = S.range } = {}) {
  const m = A.metric(id), g = [...A.group(S.an, by, range, keep)], vals = g.map(([, t]) => m.get(t));
  S.tips[name] = (i) => `<b>${keyName(by, g[i][0])}</b><span>${m.name}: ${fmt(m.f, vals[i])}</span>${id === 'profit' && g[i][1].laterProfit > 1 ? `<span>ещё едет, не входит: ${rub(g[i][1].laterProfit)}</span>` : ''}`;
  const bar = m.f === 'rub' || m.f === 'n';
  if (!vals.some((v) => v)) return '<p class="quiet">За этот период данных нет.</p>';
  return `<div data-chart="${name}">${chart(g.map(([k]) => k), [{ name: m.name, cls: bar ? 'c-bar' : 'c-price', type: bar ? 'bar' : 'line', values: vals, soft: (i) => (id === 'profit' || id === 'rev') && g[i][1].laterRev > g[i][1].rev / 2 }], { width: width(), height, zero: bar, title: `${m.name} по ${{ day: 'дням', week: 'неделям', month: 'месяцам' }[by]}` })}</div>`;
}
// тренд по неделям: не меньше 12 недель, даже если выбран короткий период
const long = (S) => { const a = addDays(S.an.yday, -83); return { from: S.range.from < a ? S.range.from : a, to: S.range.to }; };
const soft = (t) => (t.later > 0.5 ? '<p class="quiet">Бледные столбцы – дни, где больше половины заказов ещё в пути.</p>' : '');
const bars = (list, f, cls = '') => { const m = Math.max(...list.map((x) => Math.abs(x[1])), 1); return `<ul class="bars ${cls}">${list.map(([n, v, href, sub]) => `<li>${href ? `<a href="${href}">${esc(n)}</a>` : `<span>${esc(n)}</span>`}<i><b class="${v < 0 ? 'neg' : ''}" data-w="${(Math.abs(v) / m) * 100}"></b></i><span class="num">${f(v)}${sub ? `<small>${sub}</small>` : ''}</span></li>`).join('')}</ul>`; };

// ---------- обзор ----------
// Что пора заказать, видно всегда, даже когда распроданные скрыты: иначе про них забудут
function todos(S, open) {
  const order = (x) => x.id === 'none' || x.id === 'late';
  const fresh = (S.db.editLog || []).filter((e) => !e.seen && e.state === 'applied'), edits = { n: fresh.length, big: fresh.some((e) => (e.impact || []).some((x) => x.big)) };
  return S.live ? [...A.todo(S.full).filter(order), ...A.todo(S.an, { open, edits, health: healthOf(S) }).filter((x) => !order(x))].sort((a, b) => b.level - a.level || b.sum - a.sum) : A.todo(S.full, { open, edits, health: healthOf(S) });
}
// Что не так с самой Моржей: считаем здесь же, чтобы не ждать сводки
const healthOf = (S) => (S.demo ? [] : A.problems({ status: S.db.status, exec: { keys: S.db.keys, state: S.db.state, reviews: { on: S.db.reviews?.cfg.on, state: S.db.reviews?.state } }, A: S.full, ship: null, till: S.conn?.till, now: new Date().toISOString() }).filter((x) => x.level > 1));
export function overview(S, open) {
  if (!S.full.rows.length) return `<header class="head"><h1>Обзор</h1></header><div class="empty-box"><img class="mascot sm" src="icons/morzh.svg" alt="" width="88" height="74"><h2>Данных пока нет</h2><p>Сборщик ещё не принёс каталог. Запустите сбор на GitHub: репа с данными, вкладка Actions, «Сбор данных Маркета», Run workflow.</p><a class="btn" href="#/settings">Проверить состояние</a></div>`;
  const [t, was] = pair(S), list = todos(S, open), sum = list.reduce((s, x) => s + x.sum, 0);
  return `<header class="head"><h1>Обзор</h1></header>${ranges(S)}
  ${kpis(S, ['profit', 'rev', 'margin', 'ordered', 'buyout', 'drr'], t, was)}${notes(S, t)}
  <section><h2>Что сделать</h2>${list.length ? `<p class="quiet">По порядку важности${sum > 0 ? '. Сумма справа – примерная цена вопроса в месяц, если спрос не изменится' : ''}.</p><ol class="todo">${list.map((x) => `<li class="lv${x.level}"><a href="${x.href}"><span class="cnt">${x.n}</span><span class="what"><strong>${x.title}</strong><small>${esc(x.text)}${x.skus.length ? `: ${esc(x.skus.slice(0, 2).map((s) => S.full.by.get(s).p.name).join(', '))}${x.n > 2 ? ` и ещё ${x.n - 2}` : ''}` : ''}</small></span><span class="num">${x.sum > 0 ? rub(x.sum) : ''}</span>${icon('to')}</a></li>`).join('')}</ol>` : '<p class="quiet">Срочного нет: цены, запасы и реклама в порядке.</p>'}</section>
  <section><h2>Прибыль по ${{ day: 'дням', week: 'неделям', month: 'месяцам' }[stepOf(S.range)]}</h2>${timeChart(S, 'ov', 'profit')}${soft(t)}</section>
  ${was ? `<section><h2>Что изменило прибыль</h2>${movers(S)}</section>` : ''}`;
}

function movers(S) {
  const a = A.group(S.an, 'sku', S.range), b = A.group(S.an, 'sku', S.range.prev);
  const d = [...a].map(([s, t]) => [S.an.by.get(s)?.p.name || s, t.profit - (b.get(s)?.profit || 0), link(s)]).filter((x) => Math.abs(x[1]) >= 1);
  const up = d.filter((x) => x[1] > 0).sort((x, y) => y[1] - x[1]).slice(0, 5), down = d.filter((x) => x[1] < 0).sort((x, y) => x[1] - y[1]).slice(0, 5);
  return `<div class="cols"><div><h3>Принесли больше</h3>${up.length ? bars(up, (v) => `+${rub(v)}`) : '<p class="quiet">Таких товаров нет.</p>'}</div><div><h3>Принесли меньше</h3>${down.length ? bars(down, rub) : '<p class="quiet">Таких товаров нет.</p>'}</div></div>`;
}

// ---------- разделы ----------
export const TABS = [['money', 'Деньги'], ['months', 'Месяцы'], ['goods', 'Товары'], ['stock', 'Запасы'], ['ads', 'Реклама'], ['reviews', 'Отзывы и возвраты'], ['prices', 'Смены цен'], ['table', 'Таблица'], ['shop', 'Магазин']];
export function analytics(S, tab, extra) {
  const t = TABS.some((x) => x[0] === tab) ? tab : 'money', body = { money, months: (x) => months(whole(x)), goods, stock: (x) => stock(whole(x)), ads, reviews: (x) => reviews(whole(x)), prices, table, shop: () => extra() }[t](S);
  return `<header class="head"><h1>Аналитика</h1></header><div class="tabs" role="navigation" aria-label="Разделы аналитики">${TABS.map(([id, n]) => `<a href="#/a/${id}" ${id === t ? 'aria-current="page"' : ''}>${n}</a>`).join('')}</div>${['stock', 'prices', 'shop', 'months'].includes(t) ? '' : ranges(S)}${body}`;
}

function money(S) {
  const [t, was] = pair(S);
  const rows = [['Выручка', t.rev, 'in'], ['Закупка', -t.cogs], ['Услуги Маркета', -t.fee], ['Буст продаж', -t.boost, 'ad'], ['Буст показов', -t.ads, 'ad'], ['Невыкупы', -t.loss], ['Доставка DBS (СДЭК)', -t.ship], ['Упаковка и путь до склада', -t.extra], ['Налог', -t.tax], ...(t.blind ? [['Товары без себестоимости', -t.blind]] : [])].filter((x) => Math.abs(x[1]) >= 0.5);
  let run = 0;
  const w = (v) => (t.rev > 0 ? (v / t.rev) * 100 : 0);
  const li = (n, v, l, r, cls) => `<li class="${cls}"><span>${n}</span><i><b data-l="${Math.max(0, l)}" data-w="${Math.max(0.4, Math.min(100, r - l))}"></b></i><span class="num">${rub(v)}</span><span class="num sh">${t.rev > 0 ? pct((v / t.rev) * 100) : ''}</span></li>`;
  const steps = rows.map(([n, v, c]) => { const a = run; run += v; return c === 'in' ? li(n, v, 0, 100, 'in') : li(n, v, w(run), w(a), c || ''); }).join('');
  const split = (by) => { const l = A.table(S.an, S.range, { by, sort: 'profit', conds: [] }).rows.filter((r) => r.t.rev > 0 || r.t.profit); return l.length ? `${bars(l.slice(0, 12).map((r) => [r.name, r.t.profit, null, `маржа ${pct(A.metric('margin').get(r.t))}`]), rub)}${l.length > 12 ? `<p class="quiet">Показаны 12 из ${l.length}, остальные в разделе «Таблица».</p>` : ''}` : '<p class="quiet">Данных нет.</p>'; };
  const by = stepOf(S.range);
  return `${kpis(S, ['profit', 'rev', 'margin', 'roi'], t, was)}${notes(S, t)}
  <section><h2>Куда ушла выручка</h2>${t.rev > 0 ? `<ul class="fall">${steps}${li(t.profit < 0 ? 'Убыток' : 'Прибыль', t.profit, 0, Math.max(0, w(t.profit)), `total ${t.profit < 0 ? 'bad' : 'good'}`)}</ul>` : '<p class="quiet">За этот период продаж нет.</p>'}</section>
  ${models(S)}
  <section><h2>Прибыль по ${{ day: 'дням', week: 'неделям', month: 'месяцам' }[by]}</h2>${timeChart(S, 'mp', 'profit')}${soft(t)}</section>
  <section><h2>Маржа по неделям</h2>${timeChart(S, 'mm', 'margin', { by: 'week', height: 170, range: long(S) })}</section>
  ${was ? `<section><h2>Что изменило прибыль</h2>${movers(S)}</section>` : ''}
  <section><h2>Прибыль по брендам</h2>${split('brand')}</section>
  <section><h2>Прибыль по категориям</h2>${split('category')}</section>`;
}

// ---------- месяцы ----------
// Прибыль магазина: с продаж минус подписка, менеджер и постоянные расходы. И сверка наших сумм с отчётами Маркета.
const mName = (m) => `${MONTH[+m.slice(5) - 1]} ${m.slice(0, 4)}`;
function months(S) {
  const l = A.months(S.an);
  if (!l.length) return '<div class="empty-box"><h2>Данных пока нет</h2><p>Появятся после первых доставленных заказов.</p></div>';
  const cost = (x) => [...x.market, ...x.own], tip = (x) => cost(x).map((y) => `${y.name} ${rub(y.rub)}`).join(', ');
  const cur = l.find((x) => !x.open && !x.short) || l[0], bad = l.filter((x) => x.check.some((c) => c.bad));
  return `<section class="first"><p class="lead">Сколько осталось магазину после всего: прибыль с продаж минус то, что Маркет берёт с магазина целиком (подписка, менеджер, досрочные выплаты), минус ваши <a href="#/settings">постоянные расходы</a>.</p>
  <div class="scroll"><table class="wide sticky"><thead><tr><th>Месяц</th><th class="num">Выручка</th><th class="num">Штук</th><th class="num">С продаж</th><th class="num">Маржа</th><th class="num" title="Подписка, персональный менеджер, комиссия за досрочные выплаты – всё, что Маркет берёт с магазина, а не с заказа">Маркет с магазина</th><th class="num" title="Постоянные расходы из настроек">Свои расходы</th><th class="num">Магазину</th><th>Сверка</th></tr></thead><tbody>${l.map((x) => `<tr><td>${mName(x.m)}<small>${x.open ? 'ещё идёт' : x.short ? 'данные не за весь месяц' : ''}</small></td><td class="num">${rub(x.t.rev)}</td><td class="num">${n0(x.t.got)}</td><td class="num">${rub(x.t.profit)}</td><td class="num">${pct(A.metric('margin').get(x.t))}</td><td class="num">${x.known ? rub(x.market.reduce((s, y) => s + y.rub, 0)) : '–'}${x.due.length ? `<small title="${esc(x.due.map((y) => y.name).join(', '))}">ещё спишут ${rub(x.due.reduce((s, y) => s + y.rub, 0))}</small>` : ''}</td><td class="num">${rub(x.own.reduce((s, y) => s + y.rub, 0))}</td><td class="num ${x.net < 0 ? 'bad' : ''}" title="${esc(tip(x))}"><strong>${x.known ? rub(x.net) : '–'}</strong></td><td>${!x.check.length ? '<span class="quiet">не с чем</span>' : x.open ? '<span class="quiet">после конца месяца</span>' : x.check.some((c) => c.bad) ? `<span class="dot bad"></span><span title="${esc(x.check.filter((c) => c.bad).map((c) => c.name).join(', '))}">расходится, ${n0(x.check.filter((c) => c.bad).length)} из ${n0(x.check.length)}</span>` : '<span class="dot good"></span>сходится'}</td></tr>`).join('')}</tbody></table></div>
  <p class="quiet">Прибыль с продаж – по дню доставки, как везде в Морже. Расходы магазина берём из отчёта Маркета по дню списания.</p></section>
  ${[cur, ...bad.filter((x) => x !== cur).slice(0, 2)].filter((x) => x.check.length).map((x) => `<section><h2>Сверка: ${mName(x.m).toLowerCase()}</h2><div class="scroll"><table class="wide"><thead><tr><th>Что</th><th class="num">В Морже</th><th class="num">У Маркета</th><th class="num">Разница</th><th>Откуда у Маркета</th></tr></thead><tbody>${x.check.map((c) => `<tr><td><span class="dot ${c.bad ? 'bad' : 'good'}"></span>${c.name}</td><td class="num">${fmt(c.f, c.ours)}</td><td class="num">${fmt(c.f, c.theirs)}</td><td class="num">${Math.abs(c.pct) < 0.05 ? 'нет' : `${c.diff > 0 ? '+' : ''}${pct(c.pct)}`}</td><td>${c.src}</td></tr>`).join('')}</tbody></table></div>${x.back.n ? `<p class="quiet">Вернули после получения: ${n0(x.back.n)} шт. на ${rub(x.back.rev)}. Маркет оставляет их в показателях месяца, поэтому здесь они прибавлены, а из прибыли вычтены.</p>` : ''}${cost(x).length ? `<p class="quiet">С магазина в этом месяце: ${esc(tip(x))}.</p>` : ''}</section>`).join('')}
  <p class="quiet foot-note">Разницу до 3% обычно даёт граница месяца: заказ доставлен в одном, а услугу Маркет записал в другом.</p>`;
}

// ---------- отзывы и возвраты ----------
function reviews(S) {
  const F = S.an.reviews, l = Object.entries(F.skus || {}).map(([sku, v]) => ({ sku, name: S.an.by.get(sku)?.p.name, ...v })).filter((x) => x.name && x.n), all = l.reduce((t, x) => ({ n: t.n + x.n, s: t.s + x.avg * x.n }), { n: 0, s: 0 });
  const low = l.filter((x) => x.avg < 4.5).sort((a, b) => a.avg - b.avg), last = (F.last || []).slice(0, 12), R = A.returnStats(S.an, S.range), un = R.list.reduce((s, x) => s + x.unbought, 0), back = R.list.reduce((s, x) => s + x.returned, 0);
  const card = (n, v, sub) => `<div class="kpi"><span>${n}</span><strong>${v}</strong><small>${sub}</small></div>`, star = (x) => String(Math.round(x * 10) / 10).replace('.', ',');
  return `<div class="kpis n4">${card('Средняя оценка', all.n ? star(all.s / all.n) : '–', all.n ? `${n0(all.n)} ${plural(all.n, 'отзыв', 'отзыва', 'отзывов')} за полгода` : 'отзывов ещё нет')}${card('Плохих без ответа', (F.last || []).filter((x) => x.rating <= 3 && !x.answered).length, 'оценка 3 и ниже')}${card('Не выкупили', `${n0(un)} шт.`, 'за выбранный период')}${card('Вернули', `${n0(back)} шт.`, R.why[0] ? `чаще всего: ${A.RETURN_WHY[R.why[0][0]] || 'другое'}` : 'возвратов нет')}</div>
  <section><h2>Отзывы ниже пяти</h2>${last.length ? `<ul class="weak">${last.map((x) => `<li><span><a href="${link(x.sku)}">${esc(S.an.by.get(x.sku)?.p.name || x.sku)}</a><small>${esc(x.text || 'без текста')}</small></span><span><strong>${x.rating} из 5</strong><small>${date(x.at)}, ${x.answered ? 'ответили' : '<b class="bad">без ответа</b>'}</small></span></li>`).join('')}</ul>` : '<p class="quiet">Таких отзывов нет.</p>'}</section>
  ${low.length ? `<section><h2>Товары с оценкой ниже 4,5</h2><div class="scroll"><table class="wide"><thead><tr><th>Товар</th><th class="num">Оценка</th><th class="num">За 90 дней</th><th class="num">Отзывов</th></tr></thead><tbody>${low.slice(0, 20).map((x) => `<tr><td><a href="${link(x.sku)}">${esc(x.name)}</a></td><td class="num">${star(x.avg)}</td><td class="num">${x.n90 ? star(x.avg90) : '–'}</td><td class="num">${n0(x.n)}</td></tr>`).join('')}</tbody></table></div></section>` : ''}
  <section><h2>Невыкупы и возвраты по товарам</h2>${R.list.length ? `<div class="scroll"><table class="wide sticky"><thead><tr><th>Товар</th><th class="num">Заказали</th><th class="num">Не выкупили</th><th class="num">Вернули</th><th class="num">Доля</th><th>Почему вернули</th></tr></thead><tbody>${R.list.slice(0, 40).map((x) => `<tr><td><a href="${link(x.sku)}">${esc(x.name)}</a></td><td class="num">${n0(x.ordered)}</td><td class="num">${n0(x.unbought)}</td><td class="num">${n0(x.returned)}</td><td class="num">${pct(x.share)}</td><td>${esc(Object.entries(x.why).map(([k, n]) => `${A.RETURN_WHY[k] || k}${n > 1 ? ` (${n})` : ''}`).join(', '))}</td></tr>`).join('')}</tbody></table></div><p class="quiet">Причину покупатель называет только при возврате, у невыкупа её нет.</p>` : '<p class="quiet">За этот период их не было.</p>'}</section>`;
}

// FBS, DBS и Экспресс: у каждой модели свои услуги Маркета, у DBS ещё доставка СДЭК
function models(S) {
  if (!S.an.firstDone) return '';
  const l = A.byModel(S.an, S.range).filter((x) => x.got || x.loss);
  if (l.length < 2 && !(l[0] && l[0].m === 'DBS')) return '';
  return `<section><h2>По моделям работы</h2><div class="scroll"><table class="wide"><thead><tr><th>Модель</th><th class="num">Доставили</th><th class="num">Выручка</th><th class="num">Услуги Маркета</th><th class="num">Доставка СДЭК</th><th class="num">Прибыль</th><th class="num">Маржа</th></tr></thead><tbody>${l.map((x) => `<tr><td>${esc(x.name)}</td><td class="num">${n0(x.got)} шт.</td><td class="num">${rub(x.rev)}</td><td class="num">${rub(x.fee)}<small> ${pct(x.feePct)}</small></td><td class="num">${x.m === 'DBS' ? (x.ship ? rub(x.ship) : '<em>нет акта</em>') : '–'}</td><td class="num">${rub(x.profit)}</td><td class="num">${pct(x.margin)}</td></tr>`).join('')}</tbody></table></div></section>`;
}

// ---------- товары ----------
function goods(S) {
  const g = A.group(S.an, 'sku', S.range), abcs = A.abc(S.an, S.range), all = [...g.values()].reduce(A.add, A.zero()), set = S.db.settings;
  const pts = [...g].filter(([, t]) => t.ordered > 0 && t.known > 0).map(([s, t]) => ({ s, t, x: t.ordered, y: (t.profit / t.known) * 100 }));
  const top = Math.max(...pts.map((p) => p.t.rev), 1), line = set.target.mode === 'price' ? set.target.pct : null;
  const full = pts.map((p) => ({ ...p, r: (innerWidth < 860 ? 4 : 5) + Math.sqrt(p.t.rev / top) * (innerWidth < 860 ? 9 : 15), cls: p.y < 0 ? 'neg' : `k${abcs.get(p.s)}`, name: S.an.by.get(p.s)?.p.name || p.s, href: link(p.s) }));
  S.tips.map = (i) => { const p = full[i]; return `<b>${esc(p.name)}</b><span>Заказали: ${n0(p.x)} шт.</span><span>Маржа: ${pct(p.y)}</span><span>Выручка: ${rub(p.t.rev)}</span><span>Прибыль: ${rub(p.t.profit)}</span><span>Класс ${abcs.get(p.s)}</span>`; };
  const ws = full.map((p) => p.x).sort((a, b) => a - b), mid = ws[Math.floor(ws.length / 2)] ?? 0, goal = line ?? A.metric('margin').get(all) ?? 0;
  const box = (title, text, f) => { const l = full.filter(f).sort((a, b) => b.t.rev - a.t.rev); return `<div><h3>${title} <span>${l.length}</span></h3><p class="quiet">${text}</p>${l.length ? `<ul>${l.slice(0, 5).map((p) => `<li><a href="${p.href}">${esc(p.name)}</a></li>`).join('')}${l.length > 5 ? `<li class="quiet">и ещё ${l.length - 5}</li>` : ''}</ul>` : ''}</div>`; };
  const cls = ['A', 'B', 'C'].map((k) => { const l = [...abcs].filter((x) => x[1] === k).map((x) => x[0]), t = l.reduce((s, x) => A.add(s, g.get(x)), A.zero()); return { k, l, t, fr: A.snapshot(S.an, l).frozen }; });
  const weak = A.weakSpots(S.an, S.range);
  return `<section><h2>Карта товаров</h2><p class="quiet">Правее – больше заказов, выше – больше маржа, крупнее – больше выручка. Нажмите на точку, чтобы открыть товар.</p><div class="key"><span class="k dA">класс A</span><span class="k dB">класс B</span><span class="k dC">класс C</span><span class="k dN">в убыток</span></div><div data-chart="map">${scatter(full, { width: width(), height: innerWidth < 860 ? 340 : 400, xName: 'заказали, шт.', yName: 'маржа', line })}</div>
  ${full.length > 1 ? `<div class="quad">${box('Сильные', 'Продаются хорошо, цель по прибыли выполнена. Следить, чтобы не кончились.', (p) => p.x >= mid && p.y >= goal)}${box('Мало зарабатывают', 'Берут часто, но прибыль ниже цели. Поднимать цену, снижать закупку или рекламу.', (p) => p.x >= mid && p.y < goal)}${box('Можно продвигать', 'Маржа хорошая, а заказов мало. Тут реклама и работа с карточкой окупаются лучше.', (p) => p.x < mid && p.y >= goal)}${box('Кандидаты на вывод', 'И продаются слабо, и зарабатывают мало.', (p) => p.x < mid && p.y < goal)}</div>` : ''}</section>
  <section><h2>На чём держится прибыль</h2><p class="quiet">A – товары, которые дают первые 80% прибыли, B – следующие 15%, C – остальные.</p><div class="scroll"><table class="wide"><thead><tr><th>Класс</th><th class="num">Товаров</th><th class="num">Прибыль</th><th class="num">Доля прибыли</th><th class="num">Маржа</th><th class="num">Денег в остатке</th></tr></thead><tbody>${cls.map((c) => `<tr><td><a href="#/a/table" data-act="view-abc" data-v="${c.k}">${c.k}</a></td><td class="num">${c.l.length}</td><td class="num">${rub(c.t.profit)}</td><td class="num">${all.profit > 0 ? pct((c.t.profit / all.profit) * 100) : '–'}</td><td class="num">${pct(A.metric('margin').get(c.t))}</td><td class="num">${rub(c.fr)}</td></tr>`).join('')}</tbody></table></div></section>
  <section><h2>Где теряются покупатели</h2><p class="quiet">Товары, у которых один из шагов заметно хуже среднего по магазину.</p>${weak.length ? `<ul class="weak">${weak.slice(0, 12).map((w) => `<li><span><a href="${link(w.sku)}">${esc(w.name)}</a><small>${w.text}</small></span><span><strong>${w.title}</strong><small>${A.metric(w.m).name.toLowerCase()} ${pct(w.value)}, в среднем ${pct(w.avg)}</small></span></li>`).join('')}</ul>` : '<p class="quiet">Явных провалов нет.</p>'}</section>
  <section><h2>Путь покупателя ${S.live ? 'по товарам в наличии' : 'по всему магазину'}</h2>${steps(all, A.canCompare(S.an, S.range) ? A.total(S.an, S.range.prev) : null)}</section>`;
}
export function steps(t, was) {
  const l = [['Показы', t.shows, null], ['Клики', t.clicks, 'ctr'], ['В корзину', t.cart, 'toCart'], ['Заказали', t.ordered, 'toOrder'], ['Купили', t.got, 'buyout']];
  return `<ol class="funnel">${l.map(([n, v, id]) => { const m = id && A.metric(id), x = m?.get(t), y = was && m?.get(was); return `<li><span>${n}</span><strong>${n0(Math.round(v))}</strong><small>${m ? `${pct(x)} от прошлого шага${ok(y) ? `, было ${pct(y)}` : ''}` : '&nbsp;'}</small></li>`; }).join('')}</ol>`;
}

// ---------- запасы ----------
function stock(S) {
  const l = A.supply(S.an).sort((a, b) => A.STOCK[b.state][1] - A.STOCK[a.state][1] || (a.left ?? 1e9) - (b.left ?? 1e9)), is = (...s) => l.filter((x) => s.includes(x.state)), sum = (a, k) => a.reduce((s, x) => s + (x[k] || 0), 0);
  const none = is('none'), need = is('none', 'late', 'soon').filter((x) => !x.losing && x.need > 0), dead = is('dead', 'over'), s = { lead: 30, cover: 30, ...S.db.settings.supply };
  const card = (n, v, sub) => `<div class="kpi"><span>${n}</span><strong>${v}</strong><small>${sub}</small></div>`;
  return `<div class="kpis n4">${card('Денег в остатках', rub(sum(l, 'frozen')), 'по себестоимости')}${card('Нет в наличии', none.length, none.length ? `теряем около ${rub(sum(none, 'lostDay'))} прибыли в день` : 'всё на месте')}${card('Пора заказать', need.length, need.length ? `на ${rub(sum(need, 'needRub'))}` : 'запаса хватает')}${card('Лежит лишнее', dead.length, dead.length ? `в этом ${rub(sum(dead, 'frozen'))}` : 'нет')}</div>
  <p class="quiet foot-note">Считаем, что новая партия едет ${s.lead} ${plural(s.lead, 'день', 'дня', 'дней')}, а брать её надо на ${s.cover} ${plural(s.cover, 'день', 'дня', 'дней')} продаж. <a href="#/settings">Изменить</a></p>
  <section><h2>По товарам</h2><div class="scroll"><table class="wide sticky"><thead><tr><th>Товар</th><th>Состояние</th><th class="num">Остаток</th><th class="num">Едет</th><th class="num">Спрос в день</th><th class="num">Хватит до</th><th class="num">Заказать до</th><th class="num">Сколько</th><th class="num">На сумму</th></tr></thead><tbody>${l.map((x) => `<tr><td><a href="${link(x.sku)}">${esc(x.name)}</a></td><td><span class="dot ${['ok', 'over'].includes(x.state) ? (x.state === 'ok' ? 'good' : '') : A.STOCK[x.state][1] === 3 ? 'bad' : 'amber'}"></span>${A.STOCK[x.state][0]}${x.losing ? '<small>сначала поправьте цену: продаётся в убыток</small>' : ''}</td><td class="num">${n0(x.stock)}</td><td class="num">${x.coming ? n0(x.coming) : ''}</td><td class="num">${fmt('n1', x.pace)}</td><td class="num">${x.endsAt && x.stock ? (x.left > 365 ? 'больше года' : date(x.endsAt)) : ''}</td><td class="num">${x.need && x.orderBy ? (x.orderBy <= S.an.today ? '<b class="bad">сейчас</b>' : date(x.orderBy)) : ''}</td><td class="num">${x.need ? n0(x.need) : ''}</td><td class="num">${x.need && x.needRub ? rub(x.needRub) : ''}</td></tr>`).join('')}</tbody></table></div></section>
  <section><h2>Сколько теряли без товара</h2>${timeChart(S, 'ms', 'missedProfit', { by: 'week', height: 170, range: { from: addDays(S.an.yday, -89), to: S.an.yday } })}<p class="quiet">Обычный спрос за дни без товара, умноженный на прибыль со штуки. Остатки известны с первого дня сбора.</p></section>`;
}

// ---------- реклама ----------
function ads(S) {
  const [t, was] = pair(S), l = A.adsList(S.an, S.range);
  return `${kpis(S, ['promo', 'drr', 'eat', 'profit'], t, was)}
  ${S.an.firstDone ? `<section><h2>Органика</h2>${kpis(S, ['org', 'orgShare', 'orgRev', 'orgRevShare'], t, was)}<p class="quiet">Доставленное, за которое Маркет не списал за буст продаж. Продажу он приписывает бусту, если покупатель пришёл с продвигаемого места. Это не значит, что без буста её бы не было.</p></section>` : ''}
  <section><h2>Реклама, % выручки по неделям</h2>${timeChart(S, 'ad', 'drr', { by: 'week', height: 170, range: long(S) })}</section>
  ${bidsBox(S)}
  <section><h2>По товарам</h2><p class="quiet">Маркет не говорит, сколько заказов было бы без рекламы. Здесь видно, сколько прибыли она забирает и остаётся ли что-то после неё.</p>${l.length ? `<div class="scroll"><table class="wide sticky"><thead><tr><th>Товар</th><th>Итог</th><th class="num">Потратили</th><th class="num">% выручки</th><th class="num">Прибыль до рекламы</th><th class="num">Осталось</th></tr></thead><tbody>${l.map((x) => `<tr><td><a href="${link(x.sku)}">${esc(x.name)}</a></td><td><span class="dot ${{ good: 'good', bad: 'bad', warn: 'amber' }[A.ADS[x.state][1]] || ''}"></span>${A.ADS[x.state][0]}</td><td class="num">${rub(x.spent)}</td><td class="num">${pct(x.drr)}</td><td class="num">${rub(x.before)}</td><td class="num ${x.profit < 0 ? 'bad' : ''}">${rub(x.profit)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="quiet">За этот период расходов на рекламу нет.</p>'}</section>`;
}

// Какую ставку держит цель и сколько показов она даёт
function bidsBox(S) {
  const l = S.an.rows.map((r) => A.bidAdvice(S.an, r.p.sku)).filter((x) => x && x.state !== 'ok').sort((a, b) => ({ off: 0, down: 1, up: 2 })[a.state] - ({ off: 0, down: 1, up: 2 })[b.state] || (S.an.by.get(b.sku).p.s30?.ordered || 0) - (S.an.by.get(a.sku).p.s30?.ordered || 0));
  return `<section id="bids"><h2>Ставки буста</h2><p class="quiet">До какой ставки держится ваша цель по прибыли и сколько показов она даёт, по оценке Маркета. Ставите вы сами в кабинете. Ставку из кабинета Маркет не отдаёт, поэтому «списывают» – это средняя по заказам.</p>${l.length ? `<div class="scroll"><table class="wide sticky"><thead><tr><th>Товар</th><th>Совет</th><th class="num">Списывают</th><th class="num">Цель держится до</th><th class="num">Поставить</th><th class="num">Доля показов</th></tr></thead><tbody>${l.slice(0, 40).map((x) => `<tr><td><a href="${link(x.sku)}">${esc(x.name)}</a></td><td title="${esc(x.text)}"><span class="dot ${{ good: 'good', bad: 'bad', warn: 'amber' }[A.BIDS[x.state][1]]}"></span>${A.BIDS[x.state][0]}</td><td class="num">${pct(x.paid)}</td><td class="num">${pct(x.room)}</td><td class="num"><strong>${x.state === 'off' ? 'без буста' : pct(x.to)}</strong></td><td class="num">${x.state === 'off' ? '' : (() => { const s = A.shareAt(S.an.by.get(x.sku).p.bidRec, x.to); return s ? `${x.now != null ? `${n0(x.now)} → ` : ''}${n0(Math.round(s))}%` : '–'; })()}</td></tr>`).join('')}</tbody></table></div>` : '<p class="quiet">Все ставки в порядке.</p>'}</section>`;
}

// ---------- смены цен ----------
export function moveList(S, list) {
  return `<ul class="moves">${list.map((x) => { const [t, c] = A.MOVES[x.state]; return `<li><div class="when">${date(x.day)}<small>${x.days >= 5 && x.before ? `по ${x.days} ${plural(x.days, 'дню', 'дня', 'дней')} до и после` : ''}</small></div><div><a href="${link(x.sku)}">${esc(x.name)}</a><span class="move">${rub(x.from)} ${icon('to')} ${rub(x.to)}</span>${x.before ? `<small>Заказов в день: ${fmt('n1', x.before.perDay)} → ${fmt('n1', x.after.perDay)}${x.noise && x.state !== 'few' ? ', разница может быть случайной' : ''}. Остальной магазин за то же время: ${x.shop > 0 ? '+' : ''}${pct(x.shop)}</small>` : '<small>Нужно хотя бы 5 дней после смены, без других смен рядом</small>'}</div><div class="num"><span><span class="dot ${c}"></span>${t}</span>${ok(x.gain) && x.state !== 'few' ? `<small>${x.gain > 0 ? '+' : ''}${rub(x.gain)} в день</small>` : ''}</div></li>`; }).join('')}</ul>`;
}
function prices(S) {
  const l = A.priceMoves(S.an), done = l.filter((x) => ['better', 'worse', 'same'].includes(x.state)), n = (s) => done.filter((x) => x.state === s).length;
  return `${liveBox(S)}<section class="first"><p class="lead">Что стало с заказами и прибылью после каждой смены цены. Сравниваем одинаковые отрезки до двух недель, только дни, когда товар был в наличии.${done.length ? ` Из ${done.length} смен, по которым можно судить, прибыль выросла в ${n('better')}, упала в ${n('worse')}, почти не изменилась в ${n('same')}.` : ''}</p>${l.length ? moveList(S, l.slice(0, 80)) : '<div class="empty-box"><h2>Смен цен пока не было</h2><p>Сборщик запоминает цены каждый день. Как только цена изменится, здесь появится сравнение.</p></div>'}</section>`;
}

// ---------- таблица ----------
export const PRESETS = [
  ['profit', 'Прибыль', { by: 'sku', cols: ['profit', 'rev', 'margin', 'roi', 'unit', 'got', 'fee', 'promo'], sort: 'profit', dir: 'down' }],
  ['sales', 'Продажи и воронка', { by: 'sku', cols: ['shows', 'clicks', 'ctr', 'cart', 'toCart', 'ordered', 'toOrder', 'buyout'], sort: 'ordered', dir: 'down' }],
  ['ads', 'Реклама', { by: 'sku', cols: ['promo', 'boost', 'ads', 'drr', 'eat', 'profit', 'ordered'], sort: 'promo', dir: 'down' }],
  ['stock', 'Запасы', { by: 'sku', cols: ['stock', 'pace', 'left', 'frozen', 'outDays', 'missedProfit', 'profit'], sort: 'left', dir: 'up' }],
  ['prices', 'Цены', { by: 'sku', cols: ['price', 'min', 'rival', 'vsRival', 'margin', 'unit', 'ordered'], sort: 'ordered', dir: 'down' }],
  ['brands', 'Бренды', { by: 'brand', cols: ['profit', 'rev', 'margin', 'roi', 'ordered', 'buyout', 'drr', 'frozen'], sort: 'profit', dir: 'down' }],
  ['cats', 'Категории', { by: 'category', cols: ['profit', 'rev', 'margin', 'roi', 'ordered', 'buyout', 'drr', 'frozen'], sort: 'profit', dir: 'down' }],
  ['days', 'По дням', { by: 'day', cols: ['profit', 'rev', 'ordered', 'margin', 'drr', 'shows', 'conv'], sort: 'name', dir: 'up' }],
];
export const clean = (v) => ({ q: '', brand: '', category: '', abc: '', conds: [], chart: null, ...structuredClone(v) });
// показатели, которые имеют смысл при такой группировке
export const fits = (v, m) => !((m.goods && A.isTime(v.by)) || (m.one && v.by !== 'sku'));
export const cols = (v) => v.cols.map(A.metric).filter((m) => m && fits(v, m));

function table(S) {
  const v = S.view, own = S.db.settings.views || [], names = (f) => [...new Set(S.an.rows.map(f))].sort((a, b) => a.localeCompare(b, 'ru', { sensitivity: 'base' })), cats = names((r) => A.catOf(r.p)), brands = names((r) => S.an.brands.get(r.p.sku));
  const opt = (l, cur) => l.map(([x, n]) => `<option value="${esc(x)}" ${x === cur ? 'selected' : ''}>${esc(n)}</option>`).join('');
  const ms = (cur) => [...new Set(A.METRICS.map((m) => m.g))].map((g) => `<optgroup label="${g}">${opt(A.METRICS.filter((m) => m.g === g && fits(v, m)).map((m) => [m.id, m.name]), cur)}</optgroup>`).join('');
  return `<div class="views"><div class="chips" role="group" aria-label="Готовые виды">${PRESETS.map(([id, n]) => `<button class="chip" data-act="preset" data-v="${id}" aria-pressed="${S.viewId === id}">${n}</button>`).join('')}${own.map((x) => `<span class="chip mine" ${S.viewId === `own:${x.id}` ? 'data-on' : ''}><button data-act="preset" data-v="own:${esc(x.id)}">${esc(x.name)}</button><button data-act="view-del" data-v="${esc(x.id)}" aria-label="Удалить вид ${esc(x.name)}">${icon('x')}</button></span>`).join('')}</div></div>
  <div class="tools build"><label class="f"><span>Строки</span><select data-view="by">${opt(Object.entries(A.GROUPS), v.by)}</select></label>
    <label class="f"><span>Бренд</span><select data-view="brand">${opt([['', 'Все'], ...brands.map((c) => [c, c])], v.brand)}</select></label>
    <label class="f"><span>Категория</span><select data-view="category">${opt([['', 'Все'], ...cats.map((c) => [c, c])], v.category)}</select></label>
    <label class="f"><span>Класс</span><select data-view="abc">${opt([['', 'Все'], ['A', 'A'], ['B', 'B'], ['C', 'C']], v.abc)}</select></label>
    <label class="f grow"><span>Товар</span><input type="search" data-view="q" value="${esc(v.q)}" placeholder="Название или SKU"></label>
    <button class="btn ghost" data-act="cols">Показатели: ${cols(v).length}</button></div>
  ${v.conds.map((c, i) => `<div class="cond"><span>${i ? 'и' : 'Только где'}</span><select data-cond="${i}" data-k="m" aria-label="Показатель">${ms(c.m)}</select><select data-cond="${i}" data-k="op" aria-label="Сравнение">${opt([['>', 'больше'], ['<', 'меньше']], c.op)}</select><input inputmode="decimal" data-cond="${i}" data-k="v" value="${esc(c.v ?? '')}" placeholder="число" aria-label="Число"><button class="x" data-act="cond-del" data-v="${i}" aria-label="Убрать условие">${icon('x')}</button></div>`).join('')}
  <div class="acts"><button class="btn small ghost" data-act="cond-add">Добавить условие</button><button class="btn small ghost" data-act="view-save">Сохранить вид</button><button class="btn small ghost" data-act="xlsx">Скачать Excel</button></div>
  <div id="tbl">${tableBody(S)}</div>`;
}

export function tableBody(S) {
  const v = S.view, C = cols(v), { rows, sum } = A.table(S.an, S.range, v), time = A.isTime(v.by);
  if (!C.length) return '<p class="quiet pad">Выберите хотя бы один показатель.</p>';
  if (!rows.length) return '<p class="quiet pad">Под эти условия ничего не подошло.</p>';
  const cm = C.find((m) => m.id === v.chart) || C[0], th = (id, n, hint, cls) => `<th class="${cls}" aria-sort="${v.sort === id ? (v.dir === 'up' ? 'ascending' : 'descending') : 'none'}"><button data-act="sort" data-v="${id}" ${hint ? `title="${esc(hint)}"` : ''}>${n}${v.sort === id ? (v.dir === 'up' ? ' ↑' : ' ↓') : ''}</button></th>`;
  let pic;
  if (time) {
    const l = [...rows].sort((a, b) => (a.key < b.key ? -1 : 1)), bar = cm.f === 'rub' || cm.f === 'n';
    S.tips.tbl = (i) => `<b>${keyName(v.by, l[i].key)}</b>${C.slice(0, 6).map((m) => `<span>${m.name}: ${fmt(m.f, m.get(l[i].t))}</span>`).join('')}`;
    pic = `<div data-chart="tbl">${chart(l.map((r) => r.key), [{ name: cm.name, cls: bar ? 'c-bar' : 'c-price', type: bar ? 'bar' : 'line', values: l.map((r) => cm.get(r.t)) }], { width: width(), zero: bar, title: cm.name })}</div>`;
  } else {
    const l = rows.map((r) => [r.name, cm.get(r.t), v.by === 'sku' ? link(r.key) : null]).filter((x) => ok(x[1]) && x[1] !== 0).sort((a, b) => b[1] - a[1]), k = l.length > 14 ? [...l.slice(0, 11), ...(l.at(-1)[1] < 0 ? l.slice(-3) : [])] : l;
    pic = k.length ? `${bars(k, (x) => fmt(cm.f, x))}${l.length > k.length ? `<p class="quiet">Показаны ${k.length} из ${l.length}, остальные в таблице.</p>` : ''}` : '<p class="quiet">По этому показателю данных нет.</p>';
  }
  const cell = (m, r) => { const x = m.get(r.t), d = r.was && !m.goods ? delta(m, x, m.get(r.was)) : ''; return `<td class="num ${ok(x) && x < 0 && m.up ? 'bad' : ''}">${fmt(m.f, x)}${d ? `<small>${d}</small>` : ''}</td>`; };
  return `<section><div class="row-h"><h2>${cm.name}</h2><label class="f inline"><span>На графике</span><select data-view="chart">${C.map((m) => `<option value="${m.id}" ${m === cm ? 'selected' : ''}>${m.name}</option>`).join('')}</select></label></div>${pic}</section>
  <section><div class="scroll"><table class="wide sticky data"><thead><tr>${th('name', A.GROUPS[v.by], '', '')}${C.map((m) => th(m.id, m.name, m.hint, 'num')).join('')}</tr></thead>
  <tbody>${rows.slice(0, S.limit).map((r) => `<tr><td>${v.by === 'sku' ? `<a href="${link(r.key)}">${esc(r.name)}</a><small>${esc(r.key)}${r.abc ? `, класс ${r.abc}` : ''}</small>` : esc(keyName(v.by, r.name))}</td>${C.map((m) => cell(m, r)).join('')}</tr>`).join('')}</tbody>
  <tfoot><tr><td>Итого, ${rows.length}</td>${C.map((m) => `<td class="num">${fmt(m.f, m.one ? null : m.get(sum))}</td>`).join('')}</tr></tfoot></table></div>${rows.length > S.limit ? `<button class="btn ghost more" data-act="tmore">Показать ещё ${Math.min(60, rows.length - S.limit)}</button>` : ''}</section>`;
}

export function colsBox(S) {
  const v = S.view;
  return `<form data-form="cols"><h2>Показатели</h2>${[...new Set(A.METRICS.map((m) => m.g))].map((g) => { const l = A.METRICS.filter((m) => m.g === g && fits(v, m)); return l.length ? `<fieldset><legend>${g}</legend>${l.map((m) => `<label class="sw"><input type="checkbox" name="m" value="${m.id}" ${v.cols.includes(m.id) ? 'checked' : ''}><span>${m.name}${m.hint ? `<small>${m.hint}</small>` : ''}</span></label>`).join('')}</fieldset>` : ''; }).join('')}<div class="acts stick"><button class="btn">Показать</button><button type="button" class="btn ghost" data-act="close">Отмена</button></div></form>`;
}

// Лист Excel с тем же, что на экране, без ограничения по строкам
export function sheet(S) {
  const v = S.view, C = cols(v), { rows, sum } = A.table(S.an, S.range, v), r2 = (x) => (ok(x) ? Math.round(x * 100) / 100 : null), sku = v.by === 'sku';
  const line = (name, key, k, t) => [name, ...(sku ? [key, k] : []), ...C.map((m) => r2(m.get(t)))];
  return { name: 'Показатели', widths: [sku ? 42 : 24, ...(sku ? [16, 8] : []), ...C.map(() => 18)], rows: [[A.GROUPS[v.by], ...(sku ? ['SKU', 'Класс'] : []), ...C.map((m) => m.name + (m.f === 'rub' ? ', ₽' : /^pct/.test(m.f) && !m.name.includes('%') ? ', %' : ''))], ...rows.map((r) => line(keyName(v.by, r.name), r.key, r.abc || '', r.t)), line('Итого', '', '', sum)] };
}

// ---------- кусочки для других экранов ----------
export function productStats(all, sku) {
  const S = whole(all);
  const keep = (s) => s === sku, [t, was] = pair(S, keep), mv = A.priceMoves(S.an).filter((x) => x.sku === sku), st = A.supply(S.an).find((x) => x.sku === sku), k = A.abc(S.an, S.range).get(sku), w = A.weakSpots(S.an, S.range).find((x) => x.sku === sku), bid = A.bidAdvice(S.an, sku), rv = S.an.reviews.skus?.[sku];
  return `<section><h2>Показатели</h2>${ranges(S, false)}${kpis(S, ['profit', 'rev', 'margin', 'roi', 'ordered', 'buyout', 'drr', 'unit'], t, was)}
  <ul class="facts">${k ? `<li>Класс ${k}: ${{ A: 'один из главных источников прибыли', B: 'средний вклад в прибыль', C: 'вклад в прибыль маленький' }[k]}.</li>` : ''}${st ? `<li>Запас: ${A.STOCK[st.state][0].toLowerCase()}${st.stock && st.left != null ? `, хватит примерно на ${n0(Math.round(st.left))} ${plural(Math.round(st.left), 'день', 'дня', 'дней')}` : ''}${st.coming ? `, едет ещё ${n0(st.coming)}` : ''}${st.need && !st.losing ? `. Заказать ${n0(st.need)} ${st.need % 1 ? '' : plural(st.need, 'штуку', 'штуки', 'штук')} ${st.orderBy <= S.an.today ? 'сейчас' : `до ${date(st.orderBy)}`}` : ''}.</li>` : ''}${w ? `<li>${w.title}: ${A.metric(w.m).name.toLowerCase()} ${pct(w.value)}, в среднем по магазину ${pct(w.avg)}. ${w.text}</li>` : ''}${bid ? `<li>${A.BIDS[bid.state][0]}. ${esc(bid.text)}.</li>` : ''}${rv?.n ? `<li>Оценка ${String(Math.round(rv.avg * 10) / 10).replace('.', ',')} по ${n0(rv.n)} ${plural(rv.n, 'отзыву', 'отзывам', 'отзывам')} за полгода.</li>` : ''}</ul></section>
  <section><h2>Прибыль по ${{ day: 'дням', week: 'неделям', month: 'месяцам' }[stepOf(S.range)]}</h2>${timeChart(S, 'pp', 'profit', { keep, height: 180 })}</section>
  <section><h2>Путь покупателя</h2>${steps(t, was)}</section>
  ${mv.length ? `<section><h2>После смены цены</h2>${moveList(S, mv)}</section>` : ''}`;
}

export function payback(S) {
  return new Map(A.paybacks(S.full).map((b) => [b.id, b.waiting ? `<span class="pay">Едет, придёт ${date(b.at)}</span>` : `<span class="pay"><i><b data-w="${Math.min(100, (b.back / b.invested) * 100)}"></b></i><small>Продано ${n0(Math.round(b.sold))} из ${n0(b.qty)}. Вернулось ${rub(b.back)} из ${rub(b.invested)}. ${b.days === 0 ? `Окупилась${b.left < 0.5 ? `, заработала ${rub(b.end)}` : `, к концу заработает около ${rub(b.end)}`}` : b.end < 0 ? `Не окупится при нынешних ценах: не хватит ${rub(-b.end)}` : b.days != null ? `Окупится примерно через ${n0(b.days)} ${plural(b.days, 'день', 'дня', 'дней')}, к концу заработает около ${rub(b.end)}` : `К концу заработает около ${rub(b.end)}`}.${b.rough ? ' Оценка грубая: часть продали раньше, чем началась история.' : ''}</small></span>`]));
}
