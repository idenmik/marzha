// Состояние, переходы и действия.
import { applyEdits, batchErrors, changedSince, cleanFixed, cleanStock, computeAll, editImpact, editState, num, reviewSet } from './core.js';
import * as AN from './analytics.js';
import * as AV from './aviews.js';
import { hover, hoverMap } from './charts.js';
import { Demo } from './demo.js';
import { ApiError } from './gh.js';
import { inStock, remember, saved } from './instock.js';
import { place } from './ruler.js';
import { Live, newId } from './store.js';
import { $, $$, addDays, ask, closeSheet, date, n0, openSheet, plural, rub, toast, today } from './ui.js';
import { retext } from './texts.js';
import * as vault from './vault.js';
import * as V from './views.js';
import { makeXlsx } from './xlsx.js';

const S = { db: null, rows: [], by: new Map(), cart: new Map(), filter: 'all', q: '', brand: '', cat: '', sort: 'level', limit: 60, period: 'weeks', trial: null, batch: null, rateNote: {}, tips: {}, an: null, full: null, live: saved(), range: AN.period('30', today()), custom: null, view: AV.clean(AV.PRESETS[0][2]), viewId: 'profit', demo: false, conn: null, busy: false };
let store = null;

// ---------- загрузка ----------
function recompute() {
  S.rows = computeAll(S.db.products, { settings: S.db.settings, batches: S.db.batches });
  S.by = new Map(S.rows.map((r) => [r.p.sku, r]));
  S.full = AN.prepare({ rows: S.rows, sales: S.db.sales, orders: S.db.orders, done: S.db.done, hist: S.db.hist, settings: S.db.settings, batches: S.db.batches, svc: S.db.svc, shop: S.db.shop, returns: S.db.returns, reviews: S.db.feedback, stock: S.db.stock, shops: S.db.meta.shops, today: today() });
  S.an = S.live ? inStock(S.full) : S.full;
  S.range = AN.period(S.range.id, today(), S.custom);
}

// Правки ассистента: сводка их уже учла, а подлинник у исполнителя меняем здесь, при открытии Моржи
const now = () => editState({ settings: S.db.settings, batches: S.db.batches, limits: S.db.limits, stock: S.db.stock, reviews: S.db.reviews?.cfg });
function take(r) {
  if (r.settings) S.db.settings = { ...S.db.settings, ...r.settings };
  for (const k of ['batches', 'stock', 'limits']) if (r[k]) S.db[k] = r[k];
  if (r.reviews) S.db.reviews = { ...S.db.reviews, cfg: r.reviews };
  S.db.editLog = r.log;
}
async function syncEdits() {
  const log = S.db.editLog || [], stuck = log.filter((e) => e.state === 'applying');
  const before = now(), fresh = applyEdits(before, S.db.edits || [], new Set(log.map((e) => e.id)));
  if (!stuck.length && !fresh.applied.length) return 0;
  const entries = fresh.applied.map((e) => ({ ...e, impact: editImpact(S.db.products, before, fresh.state, e.changes) }));
  try {
    const r = stuck.length ? await store.putEdits(stuck, 'after', 'applied', new Date().toISOString()) : null;
    if (r) take(r);
    if (entries.length) take(await store.applyEdits(entries));
    return entries.length + stuck.length;
  } catch (e) { toast(`Правки ассистента не применились: ${say(e)}. Попробую при следующем открытии`, 'bad'); return 0; }
}

async function enter(st, { demo = false, conn = null } = {}) {
  store = st;
  S.demo = demo;
  S.conn = conn;
  $('#view').innerHTML = '<p class="loading">Загружаю данные…</p>';
  S.db = await store.load();
  S.cart.clear();
  const n = await syncEdits();
  recompute();
  if (n) toast(`Ассистент поменял данные: ${n} ${plural(n, 'правка', 'правки', 'правок')}. Подробности в «Заявках»`);
  document.body.classList.add('in');
  draw();
  touch();
  store.share?.(S.db).catch(() => {}); // выписка для ассистента, без неё всё работает
}

async function refresh(quiet) {
  if (!store || S.busy) return;
  S.busy = true;
  try {
    S.db = await store.load();
    const n = await syncEdits();
    recompute();
    draw();
    if (n) toast(`Ассистент поменял данные: ${n} ${plural(n, 'правка', 'правки', 'правок')}. Подробности в «Заявках»`);
    else if (!quiet) toast('Данные обновлены');
  } catch (e) { toast(say(e), 'bad'); } finally { S.busy = false; }
}

function say(e) {
  if (e instanceof ApiError && e.status === 401) return 'GitHub не принял токен: он просрочен или отозван. Выпустите новый и подключитесь заново';
  if (e instanceof ApiError && e.status === 403) return 'GitHub отказал в доступе: у токена не хватает прав или кончился лимит запросов';
  if (e instanceof TypeError) return 'Нет связи с GitHub. Проверьте интернет';
  return e.message || 'Что-то пошло не так';
}

// Автоматическое закрытие на PIN через 20 минут без действий
let idle;
function touch() {
  clearTimeout(idle);
  if (S.db && !S.demo) idle = setTimeout(() => leave(), 20 * 60000);
}
function leave() {
  store = null; S.db = null; S.cart.clear(); S.trial = S.batch = S.rvDraft = S.fixed = S.op = null;
  closeSheet();
  document.body.classList.remove('in');
  bar();
  gate();
}
function gate() {
  const v = vault.load();
  const guess = /^([\w-]+)\.github\.io$/.exec(location.hostname)?.[1] || '';
  $('#view').innerHTML = v ? V.lock(v.meta) : V.connect(guess);
  document.title = 'Моржа';
}

// ---------- отрисовка ----------
const TITLES = { '': 'Обзор', goods: 'Товары', a: 'Аналитика', batches: 'Закупки', stock: 'Склад', requests: 'Заявки', settings: 'Настройки' };
const route = () => location.hash.replace(/^#\/?/, '').split('/');

function draw({ keep } = {}) {
  if (!S.db) return gate();
  const [page, arg] = route(), y = scrollY, open = V.openProposals(S).length;
  S.tips = {};
  let sku = null;
  try { sku = page === 'p' ? decodeURIComponent(arg || '') : null; } catch { sku = ''; }
  const el = $('#view');
  el.innerHTML = page === 'p' ? V.product(S, sku) : page === 'batches' ? V.batches(S) : page === 'stock' ? V.stock(S) : page === 'a' ? AV.analytics(S, arg, () => V.shop(S)) : page === 'requests' ? V.requests(S) : page === 'settings' ? V.settings(S) : page === 'goods' ? V.products(S) : AV.overview(S, open);
  after(el, sku);
  retext(document.body, S.db.settings.texts);
  document.title = `${page === 'p' ? S.by.get(sku)?.p.name || 'Товар' : TITLES[page] || 'Обзор'} – Моржа`;
  for (const a of $$('nav a')) { if (a.getAttribute('href') === `#/${page === 'p' ? 'goods' : TITLES[page] ? page : ''}`) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
  $('#badge').textContent = open || '';
  $('#badge').hidden = !open;
  $('#fresh').innerHTML = fresh();
  bar();
  if (page === 'a' && arg === 'months') year();
  scrollTo(0, keep ? y : 0);
}

function after(el, sku) {
  place(el);
  const r = sku && S.by.get(sku);
  if (r) {
    const a = V.priceSeries(S, r.p, r.c);
    S.tips.price = (i) => `<b>${date(a.days[i])}</b>${a.series.map((s) => `<span class="${s.cls}">${s.name}: ${rub(s.values[i])}</span>`).join('')}`;
  }
  const tab = $('.tabs [aria-current]', el);
  if (tab) tab.parentNode.scrollLeft = tab.offsetLeft - tab.parentNode.offsetLeft - 60;
  for (const b of $$('[data-chart]', el)) { const c = $('.chart', b), f = S.tips[b.dataset.chart]; if (c && f) (c.classList.contains('map') ? hoverMap : hover)(c, f); }
}
const retable = () => { const t = $('#tbl'); if (t) { t.innerHTML = AV.tableBody(S); after(t); } };

// Догрузить историю с указанного дня. true – что-то пришло
async function pull(from) {
  const h = await store.more(from);
  if (!h || !S.db) return false;
  for (const k of ['sales', 'orders', 'done', 'hist']) S.db[k] = { ...h[k], ...S.db[k] };
  if (h.svc) S.db.svc = { days: { ...h.svc.days, ...S.db.svc?.days }, sheets: { ...h.svc.sheets, ...S.db.svc?.sheets } };
  return true;
}
// Разделу «Месяцы» нужен год: догружаем, только когда его открыли
let yearFor = null;
async function year() {
  if (yearFor === S.db || !store) return;
  yearFor = S.db;
  try { if (await pull(addDays(today(), -395))) { recompute(); if (route()[0] === 'a' && route()[1] === 'months') draw({ keep: true }); } } catch (e) { yearFor = null; toast(say(e), 'bad'); }
}

// Период шире загруженной истории – догружаем месяцы
async function setRange(id, custom) {
  const R = AN.period(id, today(), custom);
  S.custom = custom || S.custom;
  document.body.classList.add('saving');
  try {
    if (await pull(R.prev.from)) { S.range = R; recompute(); }
    S.range = R;
  } finally { document.body.classList.remove('saving'); }
  S.limit = 60;
  draw({ keep: true });
}

function fresh() {
  if (S.demo) return 'Демо, магазин выдуманный';
  const t = Date.parse(S.db.status.updated);
  if (!t) return 'Данных ещё нет';
  const h = Math.floor((Date.now() - t) / 3600e3);
  return h > 36 ? `<span class="bad">Данным ${Math.floor(h / 24)} ${plural(Math.floor(h / 24), 'день', 'дня', 'дней')}</span>` : h < 1 ? 'Обновлено только что' : `Обновлено ${h} ч назад`;
}

function bar() {
  const b = $('#cart');
  b.hidden = !S.db || !S.cart.size;
  if (!b.hidden) $('#cart-n').textContent = `${S.cart.size} ${plural(S.cart.size, 'изменение', 'изменения', 'изменений')} цены`;
}
const relist = () => { const l = $('#plist'); if (l) { l.innerHTML = V.plist(S); place(l); } };

// ---------- сохранение ----------
async function save(fn, msg) {
  if (S.busy) return false;
  S.busy = true;
  document.body.classList.add('saving');
  try {
    await fn();
    recompute();
    draw({ keep: true });
    toast(msg);
    return true;
  } catch (e) {
    if (e.partial) { await store.load().then((d) => { S.db = d; recompute(); draw({ keep: true }); }).catch(() => {}); }
    toast(say(e), 'bad');
    return false;
  } finally { S.busy = false; document.body.classList.remove('saving'); }
}

// число из поля: пусто → null, мусор → ошибка
function val(form, name, label, { min = 0, max = 1e8, req = false } = {}) {
  const raw = form.elements[name].value.trim();
  if (!raw) { if (req) throw new Error(`Заполните поле «${label}»`); return null; }
  const x = num(raw);
  if (x == null || x < min || x > max) { form.elements[name].focus(); throw new Error(`«${label}»: нужно число от ${min} до ${max}`); }
  return x;
}

const item = (sku, to, from) => {
  const { p, c } = S.by.get(sku);
  return { sku, from: from ?? p.price, to, min: c.min, check: { fees: p.fees, fact: p.fact || {}, marketCost: p.marketCost || null, marketExtra: p.marketExtra || null } };
};

async function send(items, opts) {
  const a = await store.approve({ items, ...opts });
  for (const i of items) S.cart.delete(i.sku);
  closeSheet();
  bar();
  toast(S.demo ? 'Готово' : 'Отправлено. Обычно занимает 1–3 минуты');
  track(a.id);
}

async function track(id) {
  for (let i = 0; i < 40 && store; i++) {
    const r = await store.result(id).catch(() => null);
    if (r) {
      const n = (x) => r.items.filter((y) => y.result === x).length;
      const bad = n('rejected') + n('quarantine');
      await refresh(true);
      toast([n('applied') && `Изменено: ${n('applied')}`, n('pending') && `Маркет ещё применяет: ${n('pending')}`, bad && `Не вышло: ${bad}, причины в журнале`].filter(Boolean).join('. ') || r.error || 'Готово', bad ? 'bad' : '');
      return;
    }
    await new Promise((ok) => setTimeout(ok, i < 3 ? 15000 : 10000));
  }
  if (store) toast('Ответа от исполнителя пока нет. Загляните в репу исполнителя, вкладка Actions', 'bad');
}

// ---------- курс ЦБ ----------
// Зеркало официальных курсов с доступом из браузера. Туда уходит только дата.
const rates = new Map();
async function cbr(d) {
  if (rates.has(d)) return rates.get(d);
  const get = async (u) => { const r = await fetch(`https://www.cbr-xml-daily.ru${u}`, { referrerPolicy: 'no-referrer', credentials: 'omit' }); return r.ok ? r.json() : null; };
  let j = null;
  if (d >= today()) j = await get('/daily_json.js');
  else for (let i = 0; i < 12 && !j; i++) j = await get(`/archive/${addDays(d, -i).replaceAll('-', '/')}/daily_json.js`); // в выходные файла нет, берём ближайший день раньше
  const out = j ? Object.fromEntries(Object.entries(j.Valute).map(([k, v]) => [k, Math.round((v.Value / v.Nominal) * 10000) / 10000])) : {};
  rates.set(d, out);
  return out;
}
async function fillRates(force) {
  const b = S.batch;
  const need = [...new Set([b.cur, ...b.expenses.map((x) => x.cur)])].filter((c) => c !== 'RUB' && (force || !b.rates[c]));
  if (!need.length || !b.date) return;
  try {
    const r = await cbr(b.date);
    if (S.batch !== b) return;
    for (const c of need) if (r[c]) { b.rates[c] = r[c]; S.rateNote[c] = `ЦБ на ${date(b.date)}, можно поправить`; }
  } catch { for (const c of need) S.rateNote[c] = 'курс не загрузился, введите вручную'; }
  if (S.batch === b) batchDraw();
}
function batchDraw() {
  const f = document.activeElement, key = f?.closest('#sheet') && ['b', 'i', 'k', 'e', 'rate'].map((k) => (f.dataset[k] != null ? `[data-${k}="${f.dataset[k]}"]` : '')).join('');
  const pos = f?.selectionStart;
  const el = openSheet(V.batchForm(S), { wide: true });
  if (key) { const n = $(key, el); n?.focus(); try { if (pos != null) n.setSelectionRange(pos, pos); } catch { /* не текстовое поле */ } }
}

// ---------- события ----------
// Ответы на отзывы: сохраняем и показываем свежий reviews.json
const rvSave = (fn, msg) => save(async () => { S.db.reviews = { ...S.db.reviews, cfg: await store.saveReviews((c) => fn({ ...c })) }; }, msg);

const acts = {
  'rv-on': async () => {
    if (!S.db.reviews?.cfg.active) return toast('Сначала утвердите набор вариантов', 'bad');
    if (!(await ask('Включить ответы на отзывы 5★?', { text: 'Ответы пойдут только на отзывы, оставленные с этой минуты. Старые отзывы не трогаем.', yes: 'Включить' }))) return;
    await rvSave((c) => ({ ...c, on: true, since: new Date().toISOString(), onBy: store.by }), 'Ответы включены. Первый запуск – в ближайшие 07:23, 13:23 или 19:23');
  },
  'rv-off': async () => { if (await ask('Выключить ответы на отзывы?', { text: 'Опубликованные ответы останутся. Отзывы, оставленные, пока ответы выключены, так и останутся без ответа.', yes: 'Выключить' })) await rvSave((c) => ({ ...c, on: false, offAt: new Date().toISOString(), offBy: store.by }), 'Ответы выключены'); },
  'rv-add': () => { S.rvDraft = [...V.reviewDraft(S), '']; draw({ keep: true }); $$('[data-rv]').at(-1)?.focus(); },
  'rv-del': (d) => { const l = [...V.reviewDraft(S)]; l.splice(+d.n, 1); S.rvDraft = l; draw({ keep: true }); },
  'rv-reset': () => { S.rvDraft = null; draw({ keep: true }); },
  'rv-save': async () => {
    const { texts } = reviewSet(V.reviewDraft(S));
    if (!texts.length) return toast('Нет ни одного варианта', 'bad');
    if (await rvSave((c) => ({ ...c, draft: { texts, by: store.by, at: new Date().toISOString() } }), 'Черновик сохранён. В работу он не идёт, пока не утвердите')) S.rvDraft = null;
    draw({ keep: true });
  },
  'edit-undo': async (d) => {
    const e = S.db.editLog.find((x) => x.id === d.id);
    if (!e) return;
    const late = changedSince(now(), e.changes);
    if (!(await ask('Вернуть как было до правки ассистента?', { text: late.length ? `После правки это уже меняли (${late.length} ${plural(late.length, 'значение', 'значения', 'значений')}). Вернуть всё равно?` : 'Всё, что от этого зависит, пересчитается.', yes: 'Вернуть' }))) return;
    await save(async () => { take(await store.revertEdit(e)); }, 'Вернул как было');
  },
  'edits-seen': async () => { const ids = S.db.editLog.filter((e) => !e.seen).map((e) => e.id); if (ids.length) await save(async () => { S.db.editLog = await store.seenEdits(ids); }, 'Отмечено'); },
  // склад
  'stock-new': (d) => { S.op = { id: newId(), kind: d.v || 'count', date: today(), sku: d.sku || '', qty: null, note: '' }; openSheet(V.stockForm(S)); },
  'stock-del': async (d) => { if (await ask('Удалить запись склада?', { text: 'Остаток пересчитается без неё.', yes: 'Удалить', danger: true })) await save(async () => { S.db.stock = await store.saveStock((l) => l.filter((x) => x.id !== d.id)); }, 'Запись удалена'); },
  'stock-base': async () => {
    const l = S.db.products.filter((p) => !S.db.stock.some((x) => x.kind === 'count' && x.sku === p.sku));
    if (!l.length) return toast('Точка отсчёта есть у всех товаров');
    if (!(await ask(`Взять остатки Маркета за точку отсчёта у ${l.length} ${plural(l.length, 'товара', 'товаров', 'товаров')}?`, { text: 'Моржа начнёт считать приход и расход с сегодняшнего дня. Где на полке на самом деле другое число, потом впишите инвентаризацию.', yes: 'Взять' }))) return;
    const date = today(), id = newId();
    await save(async () => { S.db.stock = await store.saveStock((s) => [...s, ...l.map((p, i) => ({ id: `${id}-${i + 1}`, date, kind: 'count', sku: p.sku, qty: p.stock || 0, note: 'остаток Маркета' }))]); }, 'Точка отсчёта поставлена');
  },
  // постоянные расходы
  'fixed-add': () => { S.fixed = [...V.fixedDraft(S), { id: newId(), name: '', rub: null, from: today().slice(0, 7), to: null }]; draw({ keep: true }); $$('[data-fx][data-k=name]').at(-1)?.focus(); },
  'fixed-del': (d) => { S.fixed = V.fixedDraft(S).filter((_, i) => i !== +d.n); draw({ keep: true }); },
  'fixed-reset': () => { S.fixed = null; draw({ keep: true }); },
  'text-del': async (d) => { await save(async () => { S.db.settings = await store.saveSettings((s) => { const t = { ...(s.texts || {}) }; delete t[d.v]; return { ...s, texts: t }; }); }, 'Надпись вернули'); },
  'keys-check': async (d, btn) => {
    btn.disabled = true;
    const at = await store.checkKeys();
    toast('Проверяю ключи, обычно около минуты');
    for (let i = 0; i < 20 && store; i++) {
      await new Promise((ok) => setTimeout(ok, i ? 8000 : 15000));
      const k = await store?.keys().catch(() => null);
      if (k?.at > at) { S.db.keys = k; draw({ keep: true }); toast('Ключи проверены'); store.share?.(S.db).catch(() => {}); return; }
    }
    btn.disabled = false;
    if (store) toast('Ответа пока нет. Загляните в репу исполнителя, вкладка Actions, «Проверка ключей»', 'bad');
  },
  demo: () => enter(new Demo(), { demo: true }),
  exit: () => leave(),
  lock: () => leave(),
  forget: async () => { if (await ask('Забыть токен на этом устройстве?', { text: 'Данные в репах останутся.', yes: 'Забыть', danger: true })) { vault.wipe(); leave(); } },
  refresh: () => refresh(),
  filter: (d) => { S.filter = S.filter === d.v && d.v !== 'all' ? 'all' : d.v; S.limit = 60; draw({ keep: true }); },
  more: () => { S.limit += 60; relist(); },
  range: (d) => { if (d.v !== 'own') return setRange(d.v); S.custom = { from: S.range.from, to: S.range.to }; return setRange('own', S.custom); },
  tmore: () => { S.limit += 60; retable(); },
  sort: (d) => { const v = S.view; if (v.sort === d.v) v.dir = v.dir === 'up' ? 'down' : 'up'; else { v.sort = d.v; v.dir = d.v === 'name' ? 'up' : 'down'; } retable(); },
  preset: (d) => { const own = d.v.startsWith('own:') && S.db.settings.views.find((x) => `own:${x.id}` === d.v); S.view = AV.clean(own ? own.view : AV.PRESETS.find((x) => x[0] === d.v)[2]); S.viewId = d.v; S.limit = 60; draw({ keep: true }); },
  'view-abc': (d) => { S.view = { ...AV.clean(AV.PRESETS[0][2]), abc: d.v }; S.viewId = null; location.hash = '#/a/table'; },
  cols: () => openSheet(AV.colsBox(S), { wide: true }),
  'cond-add': () => { S.view.conds.push({ m: AV.cols(S.view)[0]?.id || 'profit', op: '>', v: null }); S.viewId = null; draw({ keep: true }); $$('[data-cond][data-k=v]').at(-1)?.focus(); },
  'cond-del': (d) => { S.view.conds.splice(+d.v, 1); draw({ keep: true }); },
  'view-save': async () => {
    const name = (await ask('Сохранить вид таблицы', { text: 'Строки, показатели, условия и порядок запомнятся.', input: 'Название', yes: 'Сохранить' }))?.slice(0, 40);
    if (!name) return;
    const x = { id: newId(), name, view: structuredClone(S.view) };
    if (await save(async () => { S.db.settings = await store.saveSettings((s) => ({ ...s, views: [...(s.views || []).filter((v) => v.name !== name), x] })); S.viewId = `own:${x.id}`; }, 'Вид сохранён')) draw({ keep: true });
  },
  'view-del': async (d) => { if (await ask('Удалить этот вид таблицы?', { yes: 'Удалить', danger: true })) await save(async () => { S.db.settings = await store.saveSettings((s) => ({ ...s, views: (s.views || []).filter((v) => v.id !== d.v) })); if (S.viewId === `own:${d.v}`) S.viewId = null; }, 'Вид удалён'); },
  xlsx: () => {
    const url = URL.createObjectURL(makeXlsx([AV.sheet(S)])), a = document.createElement('a');
    a.href = url; a.download = `Показатели ${S.range.from} - ${S.range.to}.xlsx`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  },
  period: (d) => { S.period = d.v; draw({ keep: true }); },
  close: () => closeSheet(),
  cart: (d) => {
    const r = S.by.get(d.sku), to = Number(d.to), bad = V.check(S, r, to);
    if (bad.length) return toast(bad.join('. '), 'bad');
    S.cart.set(d.sku, { to });
    draw({ keep: true });
    toast(`Добавлено: ${rub(to)}. Цена изменится после подтверждения`);
  },
  uncart: (d) => { S.cart.delete(d.sku); if ($('#sheet').open) { if (S.cart.size) place(openSheet(V.confirmBox(S))); else closeSheet(); } draw({ keep: true }); },
  review: () => { openSheet(V.confirmBox(S)); },
  clear: () => { S.cart.clear(); S.proposal = null; draw({ keep: true }); },
  send: async (d, btn) => {
    btn.disabled = true;
    const good = [...S.cart].filter(([sku, x]) => S.by.has(sku) && !V.check(S, S.by.get(sku), x.to).length).map(([sku, x]) => item(sku, x.to));
    const prop = S.proposal;
    await send(good, { proposal: prop?.skus.some((s) => good.some((i) => i.sku === s)) ? prop.id : null });
    const took = new Set(good.map((i) => i.sku));
    if (prop?.skus.some((s) => took.has(s))) { S.db.decisions = await store.decide(prop.id, { at: new Date().toISOString(), by: store.by, items: Object.fromEntries(prop.skus.map((s) => [s, took.has(s) ? 'принято' : 'отклонено'])) }); S.proposal = null; draw({ keep: true }); }
  },
  reject: async (d) => {
    const why = await ask('Отклонить заявку?', { text: 'Ассистент увидит причину и учтёт её.', input: 'Почему, можно не писать', yes: 'Отклонить' });
    if (why === null) return;
    await save(async () => { S.db.decisions = await store.decide(d.id, { at: new Date().toISOString(), by: store.by, rejected: true, why: why.slice(0, 500) }); }, 'Заявка отклонена');
  },
  rollback: async (d) => {
    const r = S.by.get(d.sku);
    if (!(await ask(`Вернуть цену ${rub(+d.to)}?`, { text: r.p.name, yes: 'Вернуть' }))) return;
    const bad = V.check(S, r, +d.to, r.p.price, 'rollback');
    if (bad.length) return toast(bad.join('. '), 'bad');
    await send([item(d.sku, +d.to)], { kind: 'rollback' });
  },
  own: (d) => { location.hash = `#/p/${encodeURIComponent(d.sku)}`; setTimeout(() => { const f = $('form[data-form=own]'); f?.scrollIntoView({ block: 'center' }); f?.elements.cost.focus({ preventScroll: true }); }, 60); },
  'batch-new': () => { S.batch = { id: newId(), date: today(), name: '', cur: 'USD', rates: {}, alloc: 'value', items: [{ sku: '', qty: null, price: null }], expenses: [{ name: 'Доставка', amount: null, cur: 'RUB' }] }; S.rateNote = {}; batchDraw(); fillRates(); },
  batch: (d) => { S.batch = structuredClone(S.db.batches.find((b) => b.id === d.id)); S.batch.expenses ||= []; S.batch.rates ||= {}; S.batch.alloc ||= 'value'; S.rateNote = {}; batchDraw(); },
  'line-add': () => { S.batch.items.push({ sku: '', qty: null, price: null }); batchDraw(); $$('#sheet [data-k=sku]').at(-1).focus(); },
  'line-del': (d) => { S.batch.items.splice(+d.n, 1); if (!S.batch.items.length) S.batch.items.push({ sku: '', qty: null, price: null }); batchDraw(); },
  'exp-add': () => { S.batch.expenses.push({ name: '', amount: null, cur: 'RUB' }); batchDraw(); },
  'exp-del': (d) => { S.batch.expenses.splice(+d.n, 1); batchDraw(); },
  'batch-del': async () => { if (!(await ask('Удалить закупку?', { text: 'Себестоимость её товаров пересчитается.', yes: 'Удалить', danger: true }))) return; const id = S.batch.id; if (await save(async () => { S.db.batches = await store.saveBatches((l) => l.filter((b) => b.id !== id)); }, 'Закупка удалена')) closeSheet(); },
};

document.addEventListener('click', async (e) => {
  touch();
  if (e.target.id === 'sheet') return closeSheet();
  const b = e.target.closest('[data-act]');
  if (!b || !acts[b.dataset.act]) return;
  e.preventDefault();
  try { await acts[b.dataset.act](b.dataset, b); } catch (err) { b.disabled = false; console.error(err); toast(say(err), 'bad'); if (!S.db) gate(); }
});

const forms = {
  async connect(f) {
    const g = (n) => f.elements[n].value.trim();
    if (g('pin').length < 6) throw new Error('PIN – от 6 знаков');
    const meta = { owner: g('owner'), data: g('data'), exec: g('exec'), name: g('name'), till: g('till') || null };
    if (!/^[\w.-]+$/.test(meta.owner + meta.data + meta.exec)) throw new Error('В названиях реп и владельца только латиница, цифры, точка и дефис');
    const st = new Live({ ...meta, token: g('token') });
    await st.check();
    await vault.seal(g('token'), g('pin'), meta);
    await enter(st, { conn: meta });
  },
  async unlock(f) {
    const v = vault.load();
    const token = await vault.open(v, f.elements.pin.value);
    await enter(new Live({ ...v.meta, token }), { conn: v.meta });
  },
  async own(f) {
    const sku = f.dataset.sku;
    const o = { cost: val(f, 'cost', 'Себестоимость'), targetPct: val(f, 'targetPct', 'Цель', { max: 1000 }), boostPct: val(f, 'boostPct', 'Буст продаж', { max: 100 }), showsRub: val(f, 'showsRub', 'Буст показов'), extraRub: val(f, 'extraRub', 'Упаковка'), hold: f.elements.hold.checked || null };
    await save(async () => {
      S.db.settings = await store.saveSettings((s) => {
        const all = { ...s.sku }, next = { ...all[sku], ...o };
        for (const k of Object.keys(next)) if (next[k] == null) delete next[k];
        if (Object.keys(next).length) all[sku] = next; else delete all[sku];
        return { ...s, sku: all };
      });
      S.trial = null;
    }, 'Настройки товара сохранены');
  },
  async settings(f) {
    const n = (k, l, o) => val(f, k, l, { req: true, ...o }), g = (k) => f.elements[k].value;
    const x = {
      target: { mode: g('mode'), pct: n('pct', 'Цель', { max: 1000 }) }, tax: { usn: n('usn', 'УСН', { max: 50 }), vat: n('vat', 'НДС', { max: 50 }) }, costMethod: g('costMethod'), extraRub: n('extraRub', 'Упаковка'),
      boost: { mode: g('boostMode'), pct: n('boostPct', 'Буст продаж', { max: 100 }) }, shows: { mode: g('showsMode'), rub: n('showsRub', 'Буст показов') }, loss: { mode: g('lossMode'), rub: n('lossRub', 'Невыкупы') }, undercutRub: n('undercutRub', 'Ниже конкурента'),
      supply: { lead: n('lead', 'Сколько едет партия', { max: 365 }), cover: n('cover', 'На сколько дней брать', { min: 1, max: 365 }) }, stockMode: g('stockMode'),
    };
    S.trial = null;
    await save(async () => { S.db.settings = await store.saveSettings((s) => ({ ...s, ...x })); }, 'Расчёт обновлён');
  },
  async limits(f) {
    const n = (k, l, o) => val(f, k, l, { req: true, ...o });
    const x = { stop: f.elements.stop.checked, allowBelowMin: f.elements.allowBelowMin.checked, maxStepPct: n('maxStepPct', 'Шаг', { min: 1, max: 50 }), minHours: n('minHours', 'Частота', { max: 720 }), maxPerDay: n('maxPerDay', 'Изменений в сутки', { max: 10000 }), blocked: [...new Set(f.elements.blocked.value.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean))] };
    const miss = x.blocked.filter((s) => !S.by.has(s));
    if (miss.length && !(await ask('Таких SKU нет в каталоге', { text: miss.slice(0, 5).join(', '), yes: 'Всё равно сохранить' }))) return;
    await save(async () => { S.db.limits = await store.saveLimits((s) => ({ ...s, ...x })); }, x.stop ? 'Стоп-кран включён' : 'Ограничения сохранены');
  },
  async stock(f) {
    const g = (k) => f.elements[k].value.trim(), c = cleanStock({ id: S.op.id, kind: g('kind'), date: g('date'), sku: g('sku'), qty: num(g('qty')), note: g('note') });
    if (!S.by.has(c.rec.sku)) throw new Error('Такого SKU нет в каталоге');
    if (c.rec.date > today()) throw new Error('Дата ещё не наступила');
    if (c.errors.length) throw new Error({ q: 'Сколько штук – целое число', n: 'Напишите, почему списали' }[c.errors[0][0]] || c.errors[0]);
    if (await save(async () => { S.db.stock = await store.saveStock((l) => [...l.filter((x) => x.id !== c.rec.id), c.rec]); }, 'Записано')) closeSheet();
  },
  async fixed() {
    const { list, errors } = cleanFixed(V.fixedDraft(S).filter((x) => x.name || x.rub != null));
    if (errors.length) throw new Error(errors[0].replace('rub – ', '').replace('from – ', '').replace('to – ', ''));
    if (await save(async () => { S.db.settings = await store.saveSettings((s) => ({ ...s, fixed: list })); S.fixed = null; }, 'Постоянные расходы сохранены')) draw({ keep: true });
  },
  async batch() {
    const b = structuredClone(S.batch);
    b.expenses = b.expenses.filter((x) => x.name || x.amount != null);
    for (const x of b.expenses) x.name ||= 'Расход';
    for (const i of b.items) { const w = S.by.get(i.sku)?.p.dims?.weight; if (w) i.weight = w; }
    const e = batchErrors(b);
    if (e.length) throw new Error(e[0]);
    if (await save(async () => { S.db.batches = await store.saveBatches((l) => [...l.filter((x) => x.id !== b.id), b]); }, 'Закупка сохранена, себестоимость пересчитана')) closeSheet();
  },
  async prop(f) {
    const on = $$('input[name=sku]:checked', f);
    if (!on.length) throw new Error('Выберите хотя бы один товар или отклоните заявку');
    for (const i of $$('input[name=sku]', f)) S.cart.delete(i.value);
    for (const i of on) S.cart.set(i.value, { to: +i.dataset.to });
    S.proposal = { id: f.dataset.id, skus: $$('input[name=sku]', f).map((i) => i.value) };
    bar();
    openSheet(V.confirmBox(S));
  },
  async reviews() {
    const { texts, errors } = reviewSet(V.reviewDraft(S));
    if (errors.length) throw new Error(errors[0]);
    const a = S.db.reviews?.cfg.active;
    if (a && a.texts.join('\n') === texts.join('\n') && !S.db.reviews.cfg.draft) throw new Error('Этот набор уже утверждён');
    if (!(await ask(`Утвердить набор из ${texts.length} ${plural(texts.length, 'варианта', 'вариантов', 'вариантов')}?`, { text: S.db.reviews?.cfg.on ? 'Ответы включены: новые отзывы получат эти тексты, начиная с первого.' : 'Ответы пока выключены. Тексты начнут уходить, когда включите.', yes: 'Утвердить' }))) return;
    if (await rvSave((c) => ({ ...c, active: { v: (c.active?.v || 0) + 1, texts, approvedAt: new Date().toISOString(), approvedBy: store.by }, draft: null }), 'Набор утверждён')) S.rvDraft = null;
    draw({ keep: true });
  },
  async try() {},
  async dates(f) {
    const from = f.elements.from.value, to = f.elements.to.value;
    if (from > to) throw new Error('Начало периода позже конца');
    await setRange('own', { from, to });
  },
  async cols(f) {
    const on = new Set($$('input:checked', f).map((i) => i.value));
    if (!on.size) throw new Error('Выберите хотя бы один показатель');
    // порядок: прежние на своих местах, новые в конец
    S.view.cols = [...S.view.cols.filter((c) => on.has(c) || !$(`input[value="${c}"]`, f)), ...[...on].filter((c) => !S.view.cols.includes(c))];
    S.viewId = null;
    closeSheet();
    draw({ keep: true });
  },
};

document.addEventListener('submit', async (e) => {
  if (e.target.closest('#ask')) return;
  e.preventDefault();
  touch();
  const f = e.target, btn = $('button:not([type=button])', f), err = $('.err', f);
  if (!forms[f.dataset.form]) return;
  if (btn) btn.disabled = true;
  if (err) err.textContent = '';
  try { await forms[f.dataset.form](f); } catch (x) {
    console.error(x);
    if (!S.db && !f.isConnected) { gate(); toast(say(x), 'bad'); } else if (err) err.textContent = say(x); else toast(say(x), 'bad');
  } finally { if (btn) btn.disabled = false; }
});

document.addEventListener('input', (e) => {
  touch();
  const t = e.target, d = t.dataset;
  if (d.view === 'q') { S.view.q = t.value; S.limit = 60; retable(); return; }
  if (d.cond != null && d.k === 'v') { S.view.conds[d.cond].v = num(t.value); S.limit = 60; retable(); return; }
  if (d.in === 'q') { S.q = t.value; S.limit = 60; relist(); return; }
  if (d.fx != null) { S.fixed ||= structuredClone(V.fixedDraft(S)); S.fixed[+d.fx][d.k] = d.k === 'rub' ? num(t.value) : t.value || (d.k === 'to' ? null : ''); return; }
  if (d.rv != null) { S.rvDraft ||= [...V.reviewDraft(S)]; S.rvDraft[+d.rv] = t.value; return; }
  const tr = t.closest('form[data-form=try]');
  if (tr) {
    const r = S.by.get(tr.dataset.sku), g = (n) => num(tr.elements[n].value) ?? 0;
    S.trial = { sku: r.p.sku, price: g('price'), boost: g('boost'), shows: g('shows'), pct: g('pct') };
    $('#try-out').innerHTML = V.tryOut(r, S.trial);
    place($('#try-out'));
    return;
  }
  const b = S.batch;
  if (!b || !t.closest('form[data-form=batch]')) return;
  if (d.rate) b.rates[d.rate] = num(t.value);
  else if (d.b === 'name') b.name = t.value;
  else if (d.i != null && d.k) {
    b.items[d.i][d.k] = d.k === 'sku' ? t.value.trim() : num(t.value);
    if (d.k === 'sku') t.nextElementSibling.textContent = S.by.get(b.items[d.i].sku)?.p.name || (b.items[d.i].sku ? 'такого SKU нет в каталоге' : '');
  } else if (d.e != null && d.k && d.k !== 'cur') b.expenses[d.e][d.k] = d.k === 'name' ? t.value : num(t.value);
  else return;
  $('#batch-out').innerHTML = V.batchOut(S);
});

document.addEventListener('change', (e) => {
  const t = e.target, d = t.dataset, b = S.batch;
  if (d.in === 'live') {
    S.live = t.checked;
    remember(S.live);
    S.an = S.live ? inStock(S.full) : S.full;
    if (S.live && S.filter === 'zero') S.filter = 'all';
    S.limit = 60;
    draw({ keep: true });
    $('[data-in=live]')?.focus({ preventScroll: true });
    return;
  }
  if (d.view && d.view !== 'q') {
    S.view[d.view] = t.value;
    if (d.view === 'chart') return retable();
    if (d.view === 'by') { S.view.conds = S.view.conds.filter((c) => AV.fits(S.view, AN.metric(c.m))); if (AN.isTime(t.value)) { S.view.sort = 'name'; S.view.dir = 'up'; } else if (S.view.sort === 'name') { S.view.sort = AV.cols(S.view)[0]?.id; S.view.dir = 'down'; } }
    S.viewId = null; S.limit = 60;
    return draw({ keep: true });
  }
  if (d.cond != null && d.k !== 'v') { S.view.conds[d.cond][d.k] = t.value; retable(); return; }
  if (d.in === 'brand' || d.in === 'cat') { S[d.in] = t.value; S.limit = 60; draw({ keep: true }); $(`[data-in=${d.in}]`)?.focus({ preventScroll: true }); return; }
  if (d.in === 'sort') { S.sort = t.value; relist(); return; }
  if (/^(boost|shows|loss)Mode$/.test(t.name)) { t.closest('.f').nextElementSibling.hidden = t.value !== 'manual'; return; }
  if (!b || !t.closest('form[data-form=batch]')) return;
  if (d.b === 'arrives') { b.arrives = t.value || undefined; } else if (d.b === 'date') { b.date = t.value; fillRates(true); } else if (d.b === 'cur') { b.cur = t.value; batchDraw(); fillRates(); } else if (d.b === 'alloc') { b.alloc = t.value; $('#batch-out').innerHTML = V.batchOut(S); } else if (d.e != null && d.k === 'cur') { b.expenses[d.e].cur = t.value; batchDraw(); fillRates(); }
});

addEventListener('hashchange', () => {
  S.trial = null;
  S.limit = 60;
  const [page, arg] = route();
  if (page === 'goods' && arg && V.FILTERS.some((f) => f[0] === arg)) { S.filter = arg; S.brand = S.cat = ''; } // ссылка из «Что сделать»
  closeSheet();
  draw();
});
// окна и подсказки рисуются отдельно от страницы: свои надписи нужны и там
new MutationObserver((l) => { if (S.db && Object.keys(S.db.settings.texts || {}).length) for (const m of l) if (m.addedNodes.length && m.target.isConnected) retext(m.target, S.db.settings.texts); }).observe(document.body, { childList: true, subtree: true });
let rs;
addEventListener('resize', () => { clearTimeout(rs); rs = setTimeout(() => { if (S.db && $('.chart') && !$('#sheet').open && !document.activeElement?.matches('input')) draw({ keep: true }); }, 250); });
addEventListener('keydown', touch);

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
if (new URLSearchParams(location.search).has('demo')) acts.demo(); else gate();
