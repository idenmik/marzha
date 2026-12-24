import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../js/core.js';

const t = (o = {}) => ({ mode: 'price', pct: 25, usn: 6, vat: 0, extra: 0, boost: { value: 0 }, shows: { value: 0 }, loss: { value: 0 }, ...o });
const fees = [{ type: 'FEE', kind: 'pct', value: 20 }, { type: 'DELIVERY_TO_CUSTOMER', kind: 'rub', value: 150 }];
const product = (o = {}) => ({ sku: 'A', name: 'Товар', price: 3000, fees: { FBS: fees }, comp: {}, ...o });
const settings = (o = {}) => ({ ...C.DEFAULT_SETTINGS, boost: { mode: 'off' }, shows: { mode: 'off' }, loss: { mode: 'off' }, sku: { A: { cost: 1000 } }, ...o });
const run = (p, s) => C.computeAll([p], { settings: s, batches: [] })[0];

test('числа из плана: минимальная цена', () => {
  assert.equal(C.minPrice(1000, fees, t()), 2347);
  assert.equal(C.minPrice(1000, fees, t({ boost: { value: 8 } })), 2805);
  assert.equal(C.minPrice(1000, fees, t({ boost: { value: 8 }, shows: { value: 60 } })), 2952);
  assert.equal(C.minPrice(1000, fees, t({ mode: 'cost', boost: { value: 8 } })), 2122);
});

test('на минимуме цель выполнена, на рубль ниже — нет', () => {
  for (const cost of [37, 412.55, 1000, 25990]) for (const mode of ['price', 'cost']) for (const vat of [0, 5, 22]) {
    const f = [{ type: 'FEE', kind: 'pct', value: 17.5 }, { type: 'DELIVERY_TO_CUSTOMER', kind: 'pct', value: 5, min: 80, max: 500 }, { type: 'SORTING', kind: 'rub', value: 45 }];
    const tt = t({ mode, vat, pct: 20, boost: { value: 6 }, shows: { value: 12 }, loss: { value: 9 }, extra: 15 });
    const p = C.minPrice(cost, f, tt);
    const share = (x) => { const b = C.breakdown(x, cost, f, tt); return mode === 'cost' ? b.pctCost : b.pctPrice; };
    assert.ok(share(p) >= 20 - 0.05, `${cost} ${mode} ${vat}: ${share(p)}`);
    assert.ok(share(p - 1) < 20 + 0.01);
  }
});

test('недостижимая цель', () => {
  assert.equal(C.minPrice(1000, [{ type: 'FEE', kind: 'pct', value: 60 }], t({ boost: { value: 15 } })), null);
  const r = run(product({ fees: { FBS: [{ type: 'FEE', kind: 'pct', value: 75 }] } }), settings());
  assert.equal(r.c.why, 'target');
  assert.equal(r.a.action, 'target');
});

test('НДС внутри цены: 5% и УСН 6%', () => {
  const b = C.breakdown(1050, 0, [], t({ vat: 5 }));
  assert.equal(b.rows.find((r) => r.id === 'vat').sum, 50);
  assert.equal(b.rows.find((r) => r.id === 'usn').sum, 60);
  assert.ok(Math.abs(C.taxShare(6, 5) * 1050 - 110) < 1e-9);
});

const batch = (o = {}) => ({ id: 'b1', date: '2026-12-01', cur: 'USD', rates: { USD: 100 }, items: [{ sku: 'A', qty: 100, price: 8 }], expenses: [{ name: 'Доставка', amount: 15000, cur: 'RUB' }, { name: 'Прочее', amount: 5000, cur: 'RUB' }], ...o });

test('себестоимость партии из плана: 1000 ₽', () => {
  const c = C.batchCost(batch());
  assert.equal(c.total, 100000);
  assert.equal(c.items[0].unit, 1000);
});

test('несколько товаров: расходы делятся без остатка при любом способе', () => {
  const b = batch({ items: [{ sku: 'A', qty: 30, price: 10 }, { sku: 'B', qty: 70, price: 2.5 }], expenses: [{ name: 'Доставка', amount: 120, cur: 'USD' }, { name: 'Пошлина', amount: 3333, cur: 'RUB' }] });
  for (const alloc of ['value', 'qty', 'weight']) {
    const c = C.batchCost({ ...b, alloc }, { A: 0.5, B: 2 });
    const sum = c.items.reduce((s, i) => s + i.unit * i.qty, 0);
    assert.ok(Math.abs(sum - c.total) < 1, `${alloc}: ${sum} ≠ ${c.total}`);
    assert.equal(c.alloc, alloc);
  }
  assert.equal(C.batchCost({ ...b, alloc: 'weight' }, { A: 0.5 }).alloc, 'value');
});

test('ошибки партии', () => {
  assert.ok(C.batchErrors(batch({ rates: {} })).some((x) => /курс/.test(x)));
  assert.ok(C.batchErrors(batch({ items: [{ sku: 'A', qty: 1.5, price: 1 }] })).length);
  assert.ok(C.batchErrors(batch({ items: [{ sku: 'A', qty: 1, price: 1 }, { sku: 'A', qty: 2, price: 1 }] })).length);
  assert.equal(C.batchCost(batch({ items: [] })), null);
});

test('последняя партия и среднее', () => {
  const bs = [batch({ expenses: [] }), batch({ id: 'b2', date: '2026-12-05', expenses: [], items: [{ sku: 'A', qty: 300, price: 10 }] })];
  assert.equal(C.costOf('A', { batches: bs, settings: C.DEFAULT_SETTINGS }).value, 1000);
  assert.equal(C.costOf('A', { batches: bs, settings: { ...C.DEFAULT_SETTINGS, costMethod: 'avg' } }).value, 950);
  assert.equal(C.costOf('Z', { batches: bs, settings: C.DEFAULT_SETTINGS }), null);
});

test('тарифы Маркета: процент, рубли, границы и запасной путь', () => {
  const tar = (type, amount, par) => ({ type, amount, parameters: Object.entries(par).map(([name, value]) => ({ name, value: String(value) })) });
  const at = (p) => [
    tar('FEE', p * 0.15, { value: 15, valueType: 'relative' }),
    tar('SORTING', 20, { value: 20, valueType: 'absolute' }), tar('SORTING', 45, { value: 45, valueType: 'absolute' }),
    tar('DELIVERY_TO_CUSTOMER', Math.min(500, Math.max(80, p * 0.05)), { value: 5, valueType: 'relative', minValue: 80, maxValue: 500 }),
    tar('AGENCY_COMMISSION', 10 + p * 0.012, { value: 999, valueType: 'relative' }),
  ];
  const f = C.normalizeFees(at(1000), 1000, at(2000), 2000);
  const sum = (p) => f.reduce((s, x) => s + C.feeAt(x, p), 0);
  for (const p of [500, 1000, 5000, 20000]) assert.ok(Math.abs(sum(p) - (p * 0.15 + 45 + Math.min(500, Math.max(80, p * 0.05)) + 10 + p * 0.012)) < 0.01, p);
  assert.equal(f.find((x) => x.type === 'AGENCY_COMMISSION').kind, 'lin');
});

test('советы', () => {
  const s = settings(); // минимум 2347
  assert.equal(run(product({ price: 2000 }), s).a.action, 'raise');
  assert.equal(run(product({ price: 2000 }), s).a.price, 2347);
  assert.match(run(product({ price: 1200 }), s).a.title, /убыток/);
  // по непроверенной цене из отчёта Маркета не снижаем: там бывают подделки
  let r = run(product({ comp: { market: 2600, marketShop: 'X' } }), s).a;
  assert.deepEqual([r.action, r.price, r.level], ['check', null, 2]);
  assert.match(run(product({ comp: { market: 1500, marketShop: 'X' } }), s).a.text, /подделка/);
  // по проверенной – как раньше
  const v = (price, o = {}) => product({ comp: { market: 1500, marketShop: 'Паль' }, verified: { price, seller: 'Y', checked: '2026-12-14', sellers: [] }, ...o });
  r = run(v(2600), s).a;
  assert.deepEqual([r.action, r.price], ['lower', 2600]);
  assert.match(r.text, /[Пп]роверенный продавец «Y»/);
  r = run(v(2600, { green: 2500 }), s).a;
  assert.deepEqual([r.action, r.price], ['lower', 2500]);
  r = run(v(2600, { green: 2100 }), s).a;
  assert.equal(r.price, 2600, 'порог Маркета ниже минимума — не опускаемся к нему');
  assert.equal(run(v(2000), s).a.action, 'wait');
  assert.equal(run(v(null), s).a.action, 'ok', 'настоящих продавцов, кроме нас, нет – дешёвая паль не считается');
  r = run(product({ price: 2500, comp: { market: 3000 } }), s).a;
  assert.deepEqual([r.action, r.price], ['raise', 3000]);
  assert.equal(run(product({ comp: { market: 2000, marketIsUs: true } }), s).a.action, 'ok');
  assert.equal(run(product(), { ...s, sku: {} }).a.action, 'cost');
  assert.equal(run(product({ fees: {} }), s).a.action, 'fees');
  assert.equal(run(product({ price: 2000 }), { ...s, sku: { A: { cost: 1000, hold: true } } }).a.action, 'hold');
});

test('совет никогда не предлагает цену ниже минимума', () => {
  let n = 0;
  for (let i = 0; i < 4000; i++) {
    const rnd = (a, b) => Math.round(a + ((Math.sin(++n * 12.9898) * 43758.5453) % 1 + 1) % 1 * (b - a));
    const p = product({ price: rnd(300, 6000), green: rnd(0, 1) ? rnd(300, 6000) : null, comp: rnd(0, 3) ? { market: rnd(300, 6000) } : { outside: rnd(300, 6000) } });
    const { c, a } = run(p, settings({ undercutRub: rnd(0, 50), sku: { A: { cost: rnd(100, 2500), boostPct: rnd(0, 15) } } }));
    if (a.price != null && c.min != null) assert.ok(a.price >= c.min, JSON.stringify({ p, min: c.min, a }));
  }
});

test('самая дорогая модель работы задаёт минимум', () => {
  const r = run(product({ fees: { FBY: [{ type: 'FEE', kind: 'pct', value: 10 }], FBS: fees } }), settings());
  assert.equal(r.c.model, 'FBS');
  assert.equal(r.c.min, 2347);
});

test('проверка изменения цены', () => {
  const env = { limits: C.DEFAULT_LIMITS, now: '2026-12-08T12:00:00Z' };
  const ok = { sku: 'A', from: 1000, to: 1100, min: 900 };
  assert.deepEqual(C.checkChange(ok, env), []);
  const bad = (ch, e = {}) => C.checkChange({ ...ok, ...ch }, { ...env, ...e }).join('; ');
  assert.match(bad({ to: 10 }), /Шаг/);
  assert.match(bad({ to: 880 }), /Ниже минимальной/);
  assert.match(bad({ min: null }), /Нет минимальной/);
  assert.match(bad({ to: 1100.5 }), /целым/);
  assert.match(bad({}, { current: 990 }), /уже другая/);
  assert.match(bad({}, { last: '2026-12-08T10:00:00Z' }), /можно раз/);
  assert.match(bad({}, { today: 100 }), /лимит/);
  assert.match(bad({}, { limits: { ...C.DEFAULT_LIMITS, stop: true } }), /стоп-кран/);
  assert.match(bad({}, { limits: { ...C.DEFAULT_LIMITS, blocked: ['A'] } }), /не трогать/);
  assert.deepEqual(C.checkChange({ ...ok, min: 1300 }, env), [], 'поднимать к минимуму по шагам можно');
  assert.deepEqual(C.checkChange({ ...ok, from: 1000, to: 600, min: null }, { ...env, kind: 'rollback' }), []);
});

test('шаг не выходит за лимит', () => {
  for (const from of [99, 101, 1003, 2599]) for (const to of [1, from * 3]) {
    const s = C.step(from, to);
    assert.ok(s.partial);
    assert.ok((Math.abs(s.price - from) / from) * 100 <= 15.0001);
  }
  assert.deepEqual(C.step(1000, 1050), { price: 1050, partial: false });
});

test('заявка ассистента: мусор и опасные ссылки отбрасываются', () => {
  const p = C.parseProposal({ id: 'x', items: [{ sku: 'A', from: '1 000', to: 1099.6, reason: '<b>', links: ['javascript:alert(1)', 'https://market.yandex.ru/x', 'https://a"onclick=1'] }, { sku: 'A', from: 1, to: 2 }, {}] });
  assert.equal(p.items.length, 1);
  assert.deepEqual([p.items[0].from, p.items[0].to, p.items[0].links.length], [1000, 1100, 1]);
  assert.equal(p.errors.length, 2);
  assert.ok(C.parseProposal(null).errors.length);
  assert.ok(C.parseProposal({ items: 'x' }).errors.length);
});

test('акции', () => {
  const { p, c } = run(product(), settings());
  assert.equal(C.promoVerdict({ max: 2000 }, p, c).ok, false);
  assert.equal(C.promoVerdict({ max: 2500 }, p, c).ok, true);
  assert.equal(C.promoVerdict({ max: null }, p, c).ok, true);
});

test('разбор чисел', () => {
  assert.equal(C.num('1 234,50 ₽'), 1234.5);
  assert.equal(C.num('12%'), 12);
  assert.equal(C.num(''), null);
  assert.equal(C.num('abc'), null);
  assert.equal(C.num('1.2.3'), null);
});

test('цена в ноль: на рубль ниже уже убыток', () => {
  const { c } = run(product(), settings());
  assert.ok(C.breakdown(c.zero, 1000, c.fees, c.terms).profit >= 0);
  assert.ok(C.breakdown(c.zero - 1, 1000, c.fees, c.terms).profit < 0);
  assert.ok(c.zero > 1000 && c.zero < c.min);
});

test('партия в пути не меняет себестоимость, пока не придёт', () => {
  const b = (date, price, arrives) => ({ id: date, date, arrives, cur: 'RUB', rates: {}, items: [{ sku: 'A', qty: 10, price }], expenses: [] });
  const at = (today, batches) => C.costOf('A', { batches, today }).value;
  const l = [b('2026-10-01', 300), b('2026-11-01', 500, '2026-12-20')];
  assert.equal(at('2026-12-08', l), 300); assert.equal(at('2026-12-20', l), 500); assert.equal(at('2026-12-08', [l[1]]), 500, 'других партий нет');
});

test('потолок ставки буста: числа, посчитанные вручную', () => {
  // себестоимость 1000, услуги 20% + 150 ₽, УСН 6%, цель 25% от цены: запас без буста = 0,49·P − 1150
  assert.equal(C.maxBoost(2805, 1000, fees, t()), 8); // 224,45 / 2805 = 8,0018%
  assert.equal(C.maxBoost(3000, 1000, fees, t()), 10.66); // 320 / 3000 = 10,667%
  assert.equal(C.maxBoost(2347, 1000, fees, t()), 0, 'на минимуме без буста места нет');
  assert.equal(C.maxBoost(2000, 1000, fees, t()), 0, 'ниже минимума – тоже 0, а не минус');
  assert.equal(C.maxBoost(3000, 1000, fees, t({ boost: { value: 50 } })), 10.66, 'текущая ставка на потолок не влияет');
  assert.equal(C.maxBoost(3000, null, fees, t()), null);
  // с потолком цель держится, на сотую больше – уже нет
  const share = (b) => C.breakdown(3000, 1000, fees, t({ boost: { value: b } })).pctPrice;
  assert.ok(share(10.66) >= 25 && share(10.67) < 25);
});

test('лесенка «ставка буста → минимум для акций»', () => {
  const r = run(product(), settings());
  // P ≥ 1150 / (0,49 − ставка)
  assert.deepEqual(C.floorsByBoost(product(), r.c), { 0: 2347, 2: 2447, 4: 2556, 6: 2675, 8: 2805, 10: 2949, 12: 3109, 15: 3383, 20: 3966 });
  for (const [b, p] of Object.entries(C.floorsByBoost(product(), r.c))) {
    assert.ok(C.maxBoost(p, 1000, fees, r.c.terms) >= +b, `на ${p} ставка ${b} помещается`);
    assert.ok(C.maxBoost(p - 1, 1000, fees, r.c.terms) < +b || +b === 0, `на ${p - 1} ставка ${b} уже не помещается`);
  }
  assert.equal(C.boostRoom(product(), r.c, 3000), 10.66);
  // две модели работы: берём самую дорогую
  const two = product({ fees: { FBS: fees, FBY: [{ type: 'FEE', kind: 'pct', value: 25 }, { type: 'SORTING', kind: 'rub', value: 150 }] } });
  const r2 = run(two, settings());
  assert.equal(C.boostRoom(two, r2.c, 3000), 5.66); // FBY: 0,44·3000 − 1150 = 170 → 5,67% вниз до 5,66
  assert.equal(C.floorsByBoost(two, r2.c)['0'], 2614); // 1150 / 0,44 = 2613,6
  assert.equal(C.floorsByBoost(product({ fees: {} }), run(product({ fees: {} }), settings()).c), null);
});

test('«что если»: свой себес, цена и ставка, настройки не меняются', () => {
  const s = settings();
  const w = C.whatIf(product(), { settings: s, batches: [] }, { cost: 1200, price: 3100, boost: 5 });
  assert.equal(w.c.cost.value, 1200);
  assert.equal(w.c.min, 3069); // (1200 + 150) / (0,49 − 0,05) = 3068,2
  assert.equal(w.room, 5.45); // (0,49·3100 − 1350) / 3100 = 5,45%
  assert.equal(w.floors['0'], 2756); // 1350 / 0,49 = 2755,1
  assert.equal(w.c.now.price, 3100);
  const same = C.whatIf(product(), { settings: s, batches: [] });
  assert.equal(same.c.min, run(product(), s).c.min, 'без вводных – обычный расчёт');
  assert.equal(s.sku.A.cost, 1000, 'настройки не тронуты');
});

test('сводка для ассистента: новые поля сходятся с расчётом', () => {
  const p = product({ promos: [{ id: 'x', name: 'Скидки', to: '2026-12-30', in: false, max: 2500, price: null }], minPromo: 2000 });
  const s = settings({ boost: { mode: 'manual', pct: 4 } });
  const rows = C.computeAll([p], { settings: s, batches: [] });
  const r = C.aiSummary(rows, { settings: s, limits: C.DEFAULT_LIMITS, status: {}, now: 'x' })['товары'][0];
  assert.equal(r['минимальная_цена'], 2556); // 1150 / 0,45
  assert.equal(r['минимальная_цена_при_ставке_буста']['4'], r['минимальная_цена'], 'ступень с текущей ставкой = минимум');
  assert.equal(r['макс_ставка_буста_при_цене_сейчас'], 10.66);
  assert.equal(r['минимум_для_акций_в_кабинете'], 2000);
  assert.equal(r['акции'][0]['вывод'], 'Не входить: нужна цена до 2 500 ₽, а минимум 2 556 ₽');
  assert.deepEqual([r['цель_процент'], r['цель_от'], r['модель_работы_для_минимума'], r['невыкупы_руб_на_штуку'], r['упаковка_руб_на_штуку']], [25, 'цены продажи', 'FBS', 0, 0]);
});

test('проверенные цены конкурентов: проверка файла и свежесть', () => {
  const item = (o = {}) => ({ sku: 'A', checked: '2026-12-10', price: 5000, seller: 'Y', link: 'https://market.yandex.ru/x', sellers: [{ name: 'Y', price: 5000, years: 4, verdict: 'оригинал', why: 'официальный дистрибьютор' }, { name: 'Z', price: 1900, verdict: 'подделка', why: 'в 3 раза дешевле, из-за рубежа' }], ...o });
  assert.deepEqual(C.parseResearch({ items: [item()] }).errors, []);
  const bad = (o) => C.parseResearch({ items: [item(o)] }).errors.join();
  assert.match(bad({ checked: '10.12.2026' }), /ГГГГ-ММ-ДД/);
  assert.match(bad({ price: 4000 }), /одного из продавцов с вердиктом «оригинал»/);
  assert.match(bad({ link: 'javascript:alert(1)' }), /ссылка/);
  assert.match(bad({ sellers: [] }), /sellers/);
  assert.deepEqual(C.parseResearch({ items: [item({ price: null, link: null, sellers: [{ name: 'Z', price: 1900, verdict: 'подделка' }] })] }).errors, [], 'настоящих не нашёл – тоже результат');
  assert.match(C.parseResearch({}).errors.join(), /items/);
  const ps = [{ sku: 'A' }, { sku: 'B', verified: { price: 1 } }];
  const files = [{ file: '20261201-1000.json', data: { items: [item({ checked: '2026-12-01', price: 4800, sellers: [{ name: 'Y', price: 4800, verdict: 'оригинал' }] })] } }, { file: '20261210-1000.json', data: { items: [item()] } }];
  assert.equal(C.attachVerified(ps, files, '2026-12-14'), 1);
  assert.equal(ps[0].verified.price, 5000, 'берём самую свежую проверку');
  assert.equal(ps[1].verified, undefined, 'устаревшее снимается');
  C.attachVerified(ps, files, '2026-12-30');
  assert.equal(ps[0].verified, undefined, 'старше двух недель не берём');
});

test('правки ассистента: проверка файла', () => {
  const ok = { id: '20261214-1900', by: 'Ассистент', asked: 'поправь себес Gisou', items: [{ sku: 'A', set: { cost: '2 025', extraRub: 175, boostPct: null }, why: 'накладная' }], batches: [{ op: 'put', batch: { id: 'g1', date: '2026-12-01', name: 'Gisou', cur: 'RUB', items: [{ sku: 'A', qty: 20, price: 2000 }], expenses: [{ name: 'Доставка', amount: 500 }] }, why: 'накладная' }] };
  const p = C.parseEdits(ok);
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.items[0].set, { cost: 2025, extraRub: 175, boostPct: null });
  assert.equal(C.batchCost(p.batches[0].batch).items[0].unit, 2025, '2000 ₽ и 500 ₽ доставки на 20 штук');
  const bad = C.parseEdits({ id: 'x', items: [{ sku: 'A', set: { price: 1, cost: -5 }, why: '' }], batches: [{ op: 'put', batch: { date: 'вчера', items: [] }, why: 'x' }, { op: 'drop', why: 'x' }] });
  assert.ok(bad.errors.some((e) => /price менять нельзя/.test(e)) && bad.errors.some((e) => /cost – число/.test(e)) && bad.errors.some((e) => /нужна причина/.test(e)));
  assert.ok(bad.errors.some((e) => /дату закупки/.test(e)) && bad.errors.some((e) => /put или del/.test(e)));
  assert.ok(C.parseEdits({ asked: ok.asked, items: ok.items }).errors.some((e) => /^id/.test(e)), 'без id нельзя');
  assert.ok(C.parseEdits({ ...ok, asked: '' }).errors.some((e) => /^asked/.test(e)), 'без просьбы владельца ничего не меняем');
});

test('правки ассистента: применить, вернуть, повторить без вреда', () => {
  const s0 = { ...C.DEFAULT_SETTINGS, sku: { A: { cost: 2200, targetPct: 20 } } }, b0 = [{ id: 'old', date: '2026-10-01', cur: 'RUB', items: [{ sku: 'B', qty: 5, price: 100 }], expenses: [] }];
  const files = [
    { file: '2.json', data: { id: '2', asked: 'верни общую цель', items: [{ sku: 'A', set: { targetPct: null }, why: 'общая цель' }] } },
    { file: '1.json', data: { id: '1', asked: 'себес по накладной', items: [{ sku: 'A', set: { cost: 2025, hold: true }, why: 'накладная' }], batches: [{ op: 'del', id: 'old', why: 'дубль' }, { op: 'del', id: 'nope', why: 'нет такой' }] } },
    { file: '3.json', data: { id: '3', asked: 'что-то ещё', items: [{ sku: 'A', set: { foo: 1 }, why: 'x' }] } },
  ];
  const st0 = C.editState({ settings: s0, batches: b0 }), r = C.applyEdits(st0, files);
  assert.deepEqual(r.applied.map((a) => a.id), ['1', '2'], 'по порядку имён, файл с ошибкой пропущен');
  assert.deepEqual(r.state.settings.sku.A, { cost: 2025, hold: true });
  assert.deepEqual(r.state.batches, []);
  assert.deepEqual(s0.sku.A, { cost: 2200, targetPct: 20 }, 'исходные не тронуты');
  assert.equal(r.applied[0].changes.length, 3, 'несуществующую закупку не удаляем');
  // повтор по тем же значениям ничего не портит, применённые второй раз не берём
  assert.deepEqual(C.putChanges(r.state, r.applied[0].changes), r.state);
  assert.deepEqual(C.applyEdits(r.state, files, new Set(['1', '2'])).applied, []);
  // вернуть по очереди с конца – получится как было
  let x = r.state;
  for (const a of [...r.applied].reverse()) x = C.putChanges(x, [...a.changes].reverse(), 'before');
  assert.deepEqual(x.settings.sku, s0.sku); assert.deepEqual(x.batches, b0);
  // после правки руками меняли – видно, что именно
  const hand = { ...r.state, settings: { ...r.state.settings, sku: { A: { ...r.state.settings.sku.A, cost: 2100 } } } };
  assert.deepEqual(C.changedSince(hand, r.applied[0].changes).map((c) => c.field), ['cost']);
});

test('правки по просьбе владельца: настройки, лимиты, склад, надписи, отзывы', () => {
  const f = { id: 'e-1', asked: 'Цель 20%, ассистент 9000 в месяц, шаг 20, спиши одну битую, Обзор назови Главная', items: [],
    settings: [{ path: 'target.pct', to: '20', why: 'просил' }, { path: 'fixed', to: [{ name: 'Ассистент', rub: 9000, from: '2026-12' }], why: 'просил' }],
    limits: [{ path: 'maxStepPct', to: 20, why: 'просил' }, { path: 'stop', to: true, why: 'просил' }],
    stock: [{ op: 'put', rec: { date: '2026-12-20', kind: 'out', sku: 'A', qty: 1, note: 'брак' }, why: 'разбили' }],
    texts: [{ from: 'Обзор', to: 'Главная' }], reviews: { texts: ['Спасибо!'] } };
  assert.deepEqual(C.parseEdits(f).errors, []);
  const st = C.editState({ settings: { target: { mode: 'price', pct: 15 } } }), r = C.applyEdits(st, [{ file: 'e-1.json', data: f }]), s = r.state;
  assert.deepEqual([s.settings.target, s.settings.fixed[0].rub, s.limits.maxStepPct, s.limits.stop, s.stock[0].id, s.settings.texts], [{ mode: 'price', pct: 20 }, 9000, 20, true, 'e-1-s1', { 'Обзор': 'Главная' }]);
  assert.deepEqual(s.reviews.draft.texts, ['Спасибо!']); assert.equal(s.reviews.active, undefined, 'набор ответов утверждает только владелец');
  const back = C.putChanges(s, [...r.applied[0].changes].reverse(), 'before');
  assert.deepEqual([back.settings.target.pct, back.settings.fixed, back.limits, back.stock, back.settings.texts], [15, [], C.DEFAULT_LIMITS, [], {}], 'всё возвращается');
  const imp = C.editImpact([], st, s, r.applied[0].changes).map((x) => x.path);
  assert.deepEqual(imp, ['target.pct', 'maxStepPct'], 'цель и лимит – крупное, включить стоп-кран – нет');
  const bad = (o) => C.parseEdits({ id: 'e-2', asked: 'сделай так', ...o }).errors.join('; ');
  assert.match(bad({ settings: [{ path: 'sku', to: {}, why: 'x' }] }), /sku менять нельзя/);
  assert.match(bad({ settings: [{ path: '__proto__', to: 1, why: 'x' }] }), /менять нельзя/);
  assert.match(bad({ settings: [{ path: 'target.pct', to: -1, why: 'x' }] }), /число от 0/);
  assert.match(bad({ limits: [{ path: 'maxStepPct', to: 90, why: 'x' }] }), /число от 1 до 50/);
  assert.match(bad({ settings: [{ path: 'fixed', to: [{ name: 'X', rub: 5, from: 'декабрь' }], why: 'x' }] }), /ГГГГ-ММ/);
  assert.match(bad({ stock: [{ op: 'put', rec: { date: '2026-12-20', kind: 'out', sku: 'A', qty: 1 }, why: 'x' }] }), /почему списали/);
  assert.match(bad({ texts: [{ from: 'Обзор', to: '<img src=x>' }] }), /нельзя < и >/);
  assert.match(bad({ keys: { YM_KEY: 'x' } }), /ни одной правки/, 'ключей среди правок нет');
});

test('правки ассистента: крупные изменения помечаются', () => {
  const p = { sku: 'A', price: 5000, fees: { FBS: [{ type: 'FEE', kind: 'pct', value: 10 }] }, fact: {} };
  const before = { settings: { ...C.DEFAULT_SETTINGS, sku: { A: { cost: 2200 } } }, batches: [] };
  const small = { settings: { ...C.DEFAULT_SETTINGS, sku: { A: { cost: 2025 } } }, batches: [] };
  const big = { settings: { ...C.DEFAULT_SETTINGS, sku: { A: { cost: 1200 } } }, batches: [] };
  const ch = [{ type: 'sku', sku: 'A', field: 'cost', before: 2200, after: 2025 }];
  const i1 = C.editImpact([p], before, small, ch)[0];
  assert.equal(i1.big, false); assert.equal(i1.costAfter, 2025); assert.ok(i1.minAfter < i1.minBefore);
  const i2 = C.editImpact([p], before, big, [{ ...ch[0], after: 1200 }])[0];
  assert.equal(i2.big, true); assert.match(i2.why, /себестоимость упала на 45%/);
});

test('доставка DBS по актам СДЭК: проверка файла и последний акт за месяц', () => {
  const a = { id: 'a', month: '2026-11', source: 'Акт СДЭК за ноябрь', orders: [{ order: '65359754561', shipment: '1234567890', rub: 450.5, kind: 'доставка' }, { order: '65359754561', rub: 120, kind: 'возврат' }], unmatched: [{ shipment: null, rub: 300 }] };
  assert.deepEqual(C.parseDelivery(a).errors, []);
  const bad = C.parseDelivery({ ...a, orders: [{ order: 'abc', rub: 0 }, { order: '1234567', rub: 10, phone: '+79211234567' }], comment: 'звонить 8 921 123-45-67' });
  assert.ok(bad.errors.some((e) => /order – номер/.test(e)) && bad.errors.some((e) => /Лишнее поле phone/.test(e)) && bad.errors.some((e) => /телефон/.test(e)));
  const r = C.shipByOrder([{ file: '2026-11-1.json', data: a }, { file: '2026-11-2.json', data: { ...a, orders: [{ order: '65359754561', rub: 500 }], unmatched: [] } }, { file: '2026-10-1.json', data: { ...a, month: '2026-10', orders: [{ order: '1111111', rub: 200 }] } }]);
  assert.deepEqual([...r.by], [['1111111', 200], ['65359754561', 500]], 'за ноябрь – только последний файл');
  assert.deepEqual(r.lump, [{ month: '2026-10', rub: 300 }]);
});
