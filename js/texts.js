// Свои надписи владельца: { 'как в Морже': 'как надо' }. Меняем только видимый текст после отрисовки.
// Новое значение ставится как текст, поэтому разметку, ссылки и скрипты так не вставить.
const flat = (s) => s.replace(/\s+/g, ' ').trim();
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE']), ATTRS = ['placeholder', 'title', 'aria-label'];
const was = new WeakMap(); // что стояло до нас: чтобы вернуть, когда надпись уберут
export function retext(root, texts) {
  const map = new Map(Object.entries(texts || {}).filter(([k, v]) => k && typeof v === 'string'));
  let n = 0;
  const swap = (key, id, cur, set) => {
    const old = was.get(key)?.[id], base = old && old.now === cur ? old.was : cur, to = map.get(flat(base));
    const next = to == null ? base : base.replace(/\S(?:[\s\S]*\S)?/, () => to);
    if (next !== cur) set(next);
    if (to != null) { was.set(key, { ...was.get(key), [id]: { was: base, now: next } }); n++; }
  };
  const walk = document.createTreeWalker(root, 4), list = [];
  while (walk.nextNode()) list.push(walk.currentNode);
  for (const t of list) { const p = t.parentElement; if (p && !SKIP.has(p.tagName) && !p.closest('[data-own]') && flat(t.nodeValue)) swap(t, 'text', t.nodeValue, (v) => { t.nodeValue = v; }); }
  for (const el of root.querySelectorAll('[placeholder],[title],[aria-label]')) if (!el.closest('[data-own]')) for (const a of ATTRS) if (el.hasAttribute(a)) swap(el, a, el.getAttribute(a), (v) => el.setAttribute(a, v));
  return n;
}
