// Данные: живое хранилище в двух приватных репах или демо в памяти. Оба с одинаковыми методами.
import { DEFAULT_LIMITS, DEFAULT_SETTINGS, attachVerified, putChanges } from './core.js';
import { Repo } from './gh.js';
import { addDays, today } from './ui.js';

const month = (iso) => iso.slice(0, 7);
function lastMonths(n) {
  const out = [];
  let d = `${month(today())}-01`;
  for (let i = 0; i < n; i++) { out.unshift(month(d)); d = `${month(addDays(d, -1))}-01`; }
  return out;
}
export const newId = () => `${new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}-${[...crypto.getRandomValues(new Uint8Array(3))].map((b) => b.toString(16).padStart(2, '0')).join('')}`;

// Каталог обновляется дважды в сутки. Цены, которые поменяли после последнего сбора, берём из журнала.
export function freshPrices(products, entries, since) {
  const now = new Map();
  for (const e of [...entries].sort((a, b) => (a.at < b.at ? -1 : 1))) if (!since || e.at > since) for (const i of e.items || []) if (i.result === 'applied') now.set(i.sku, i.to);
  return products.map((p) => (now.has(p.sku) && now.get(p.sku) !== p.price ? { ...p, price: now.get(p.sku) } : p));
}

export class Live {
  constructor({ owner, data, exec, token, name }) {
    this.data = new Repo({ owner, repo: data, token });
    this.exec = new Repo({ owner, repo: exec, token });
    this.by = name || owner;
  }

  // Проверить доступ и узнать основную ветку
  async check() {
    for (const [r, what] of [[this.data, 'с данными'], [this.exec, 'исполнителя']]) {
      const i = await r.check();
      if (!i) throw new Error(`Репа ${what} «${r.owner}/${r.repo}» не найдена, или у токена нет к ней доступа`);
      if (!i.private) throw new Error(`Репа «${r.repo}» публичная. Сделайте её приватной: в ней данные магазина`);
      if (i.permissions && !i.permissions.push) throw new Error(`Токен не может писать в «${r.repo}». Нужен доступ Contents: Read and write`);
      r.branch = i.default_branch;
    }
  }

  async load() {
    await this.check();
    const D = (p) => this.data.getJSON(p).then((r) => r?.data ?? null);
    const E = (p) => this.exec.getJSON(p).then((r) => r?.data ?? null);
    this.months = new Set(lastMonths(4));
    const [cat, status, shop, h, settings, batches, limits, decisions, state, journal, plist, rlist, elist, elog, rcfg, rstate, rlog] = await Promise.all([
      D('market/products.json'), D('status.json'), D('market/shop.json'), this.days([...this.months]),
      E('settings.json'), E('batches.json'), E('limits.json'), E('decisions.json'), E('state.json'),
      Promise.all(lastMonths(3).map((m) => E(`journal/${m}.json`))), this.data.list('proposals'), this.data.list('research').catch(() => []),
      this.data.list('edits').catch(() => []), E('edits.json'),
      E('reviews.json'), E('replies/state.json'), Promise.all(lastMonths(2).map((m) => E(`replies/${m}.json`))),
    ]);
    // правки ассистента: читаем только те, которых ещё нет в журнале (имя файла = id правки)
    const known = new Set((elog?.edits || []).map((e) => e.id));
    const enames = (elist || []).map((f) => f.name).filter((f) => /^[\w.-]+\.json$/.test(f) && !known.has(f.replace(/\.json$/, ''))).sort().slice(0, 100);
    const edits = await Promise.all(enames.map(async (f) => { try { return { file: f, data: await D(`edits/${f}`) }; } catch { return { file: f, data: null }; } }));
    const names = plist.map((f) => f.name).filter((f) => /^[\w.-]+\.json$/.test(f)).sort().reverse().slice(0, 15);
    const proposals = await Promise.all(names.map(async (f) => {
      try { return { file: f, data: await D(`proposals/${f}`) }; } catch { return { file: f, data: null }; }
    }));
    // проверки конкурентов ассистентом: хватит последних 40 файлов, старше двух недель всё равно не берутся
    const rnames = (rlist || []).map((f) => f.name).filter((f) => /^[\w.-]+\.json$/.test(f)).sort().reverse().slice(0, 40);
    const research = await Promise.all(rnames.map(async (f) => { try { return { file: f, data: await D(`research/${f}`) }; } catch { return { file: f, data: null }; } }));
    attachVerified(cat?.products || [], research, today());
    const entries = journal.flatMap((j) => j?.entries || []);
    return {
      products: freshPrices(cat?.products || [], entries, status?.parts?.catalog?.ok), meta: cat?.meta || {}, status: status || {}, shop: shop || {}, ...h, proposals,
      settings: { ...DEFAULT_SETTINGS, ...settings }, batches: batches?.batches || [], limits: { ...DEFAULT_LIMITS, ...limits },
      decisions: decisions?.decisions || {}, state, journal: entries, edits, editLog: elog?.edits || [],
      reviews: { cfg: rcfg || {}, state: rstate, log: rlog.flatMap((j) => j?.entries || []) },
    };
  }

  // История по дням: файл на месяц, грузим только нужные месяцы
  async days(months) {
    const get = async (dir) => Object.assign({}, ...(await Promise.all(months.map((m) => this.data.getJSON(`market/${dir}/${m}.json`)))).map((x) => x?.data.days || {}));
    const [hist, sales, orders, done] = await Promise.all([get('hist'), get('sales'), get('orders'), get('done')]);
    return { hist, sales, orders, done };
  }
  // Догрузить историю с указанного дня. null – всё уже есть.
  async more(from) {
    const need = [];
    for (let m = month(from); m < [...this.months].sort()[0]; m = month(addDays(`${m}-01`, 32))) need.push(m);
    if (!need.length) return null;
    const h = await this.days(need);
    for (const m of need) this.months.add(m);
    return h;
  }

  // Подлинник лежит у исполнителя, копия – в репе с данными: её видят сборщик и ассистент.
  // quiet: копию сохранить без пересчёта сводки – он уже был или будет следующим шагом.
  async owner(file, fn, init, msg, quiet = false) {
    const r = await this.exec.mutateJSON(file, fn, msg, init);
    try { await this.data.mutateJSON(`owner/${file}`, () => r.data, quiet ? `${msg} [skip ci]` : msg, init); } catch (e) { e.message = `Сохранено, но копия для ассистента не обновилась: ${e.message}`; e.partial = r.data; throw e; }
    return r.data;
  }

  // Правки ассистента. Журнал сначала пишется «применяется» со всеми «было», потом меняются закупки и настройки,
  // потом журнал «применено». Если оборвётся посередине, при следующем открытии допишется по тем же значениям.
  async applyEdits(entries) {
    const at = new Date().toISOString(), ids = new Set(entries.map((e) => e.id));
    await this.exec.mutateJSON('edits.json', (s) => ({ edits: [...(s.edits || []).filter((e) => !ids.has(e.id)), ...entries.map((e) => ({ ...e, state: 'applying', at }))].slice(-200) }), 'Правки ассистента: начало', { edits: [] });
    return this.putEdits(entries, 'after', 'applied', at);
  }
  async putEdits(entries, way, state, at) {
    const changes = entries.flatMap((e) => (way === 'after' ? e.changes : [...e.changes].reverse()));
    const ids = new Set(entries.map((e) => e.id)), msg = state === 'reverted' ? 'Правка ассистента отменена' : 'Правки ассистента';
    let batches = null, settings = null;
    if (changes.some((c) => c.type === 'batch')) batches = (await this.owner('batches.json', (s) => ({ batches: putChanges(DEFAULT_SETTINGS, s.batches || [], changes.filter((c) => c.type === 'batch'), way).batches }), { batches: [] }, msg, true)).batches;
    if (changes.some((c) => c.type === 'sku')) settings = await this.owner('settings.json', (s) => putChanges({ ...DEFAULT_SETTINGS, ...s }, [], changes.filter((c) => c.type === 'sku'), way).settings, {}, msg, true);
    // журнал – последним и с пересчётом сводки только при отмене: при применении сводка уже их учла
    const log = await this.owner('edits.json', (s) => ({ edits: (s.edits || []).map((e) => (ids.has(e.id) ? { ...e, state, ...(state === 'reverted' ? { revertedAt: at } : { at }) } : e)) }), { edits: [] }, msg, state !== 'reverted');
    return { batches, settings, log: log.edits };
  }
  revertEdit(entry) { return this.putEdits([entry], 'before', 'reverted', new Date().toISOString()); }
  async seenEdits(ids) { const set = new Set(ids); return (await this.owner('edits.json', (s) => ({ edits: (s.edits || []).map((e) => (set.has(e.id) ? { ...e, seen: true } : e)) }), { edits: [] }, 'Правки ассистента просмотрены', true)).edits; }
  saveSettings(fn) { return this.owner('settings.json', (s) => fn({ ...DEFAULT_SETTINGS, ...s }), {}, 'Настройки расчёта'); }
  saveLimits(fn) { return this.owner('limits.json', (s) => fn({ ...DEFAULT_LIMITS, ...s }), {}, 'Лимиты смены цен'); }
  async saveBatches(fn) { return (await this.owner('batches.json', (s) => ({ batches: fn(s.batches || []) }), { batches: [] }, 'Закупки')).batches; }
  // Ответы на отзывы: только у исполнителя, ассистенту копия не нужна
  async saveReviews(fn) { return (await this.exec.mutateJSON('reviews.json', fn, 'Ответы на отзывы', {})).data; }
  async decide(id, d) { return (await this.owner('decisions.json', (s) => ({ decisions: { ...s.decisions, [id]: d } }), { decisions: {} }, 'Решение по заявке')).decisions; }

  async approve({ items, kind = 'change', proposal = null }) {
    const a = { id: newId(), kind, created: new Date().toISOString(), by: this.by, proposal, items };
    await this.exec.putJSON(`approved/${a.id}.json`, a, null, kind === 'rollback' ? 'Откат цен' : 'Подтверждение цен');
    return a;
  }
  async result(id) {
    for (const m of lastMonths(2)) {
      const e = (await this.exec.getJSON(`journal/${m}.json`))?.data.entries.find((x) => x.id === id);
      if (e) return e;
    }
    return null;
  }
}
