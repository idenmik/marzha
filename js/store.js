// Данные: живое хранилище в двух приватных репах или демо в памяти. Оба с одинаковыми методами.
import { DEFAULT_LIMITS, DEFAULT_SETTINGS, attachVerified } from './core.js';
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
    const [cat, status, shop, h, settings, batches, limits, decisions, state, journal, plist, rlist] = await Promise.all([
      D('market/products.json'), D('status.json'), D('market/shop.json'), this.days([...this.months]),
      E('settings.json'), E('batches.json'), E('limits.json'), E('decisions.json'), E('state.json'),
      Promise.all(lastMonths(3).map((m) => E(`journal/${m}.json`))), this.data.list('proposals'), this.data.list('research').catch(() => []),
    ]);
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
      decisions: decisions?.decisions || {}, state, journal: entries,
    };
  }

  // История по дням: файл на месяц, грузим только нужные месяцы
  async days(months) {
    const get = async (dir) => Object.assign({}, ...(await Promise.all(months.map((m) => this.data.getJSON(`market/${dir}/${m}.json`)))).map((x) => x?.data.days || {}));
    const [hist, sales, orders] = await Promise.all([get('hist'), get('sales'), get('orders')]);
    return { hist, sales, orders };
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
  async owner(file, fn, init, msg) {
    const r = await this.exec.mutateJSON(file, fn, msg, init);
    try { await this.data.mutateJSON(`owner/${file}`, () => r.data, msg, init); } catch (e) { e.message = `Сохранено, но копия для ассистента не обновилась: ${e.message}`; e.partial = r.data; throw e; }
    return r.data;
  }
  saveSettings(fn) { return this.owner('settings.json', (s) => fn({ ...DEFAULT_SETTINGS, ...s }), {}, 'Настройки расчёта'); }
  saveLimits(fn) { return this.owner('limits.json', (s) => fn({ ...DEFAULT_LIMITS, ...s }), {}, 'Лимиты смены цен'); }
  async saveBatches(fn) { return (await this.owner('batches.json', (s) => ({ batches: fn(s.batches || []) }), { batches: [] }, 'Закупки')).batches; }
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
