// Node checks for the shell store (ui/store.js) and the pure parts of the hash router (ui/router.js).
import assert from 'node:assert/strict';
import { createStore } from '../ui/store.js';
import { ROUTES, parseHash, routeFromLegacy, routeForLegacyState, initialRoute, legacyFor } from '../ui/router.js';

let pass = 0, fail = 0;
const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n     ' + String(e.stack || e.message).split('\n').slice(0, 6).join('\n     ')); } };

const memLs = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { get: k => (m.has(k) ? m.get(k) : null), set: (k, v) => m.set(k, String(v)), map: m };
};

await t('store: get/set merge and notify subscribers', async () => {
  const s = createStore({ a: 1, b: 2 });
  const seen = [];
  const off = s.subscribe(st => seen.push(st));
  s.set({ a: 3 });
  assert.deepEqual(s.get(), { a: 3, b: 2 });
  assert.equal(seen.length, 1);
  s.set(st => ({ b: st.b + 1 }));
  assert.equal(s.get().b, 3);
  off();
  s.set({ a: 9 });
  assert.equal(seen.length, 2, 'no calls after unsubscribe');
});

await t('store: a set without real change does not notify', async () => {
  const obj = { x: 1 };
  const s = createStore({ a: 1, o: obj });
  let n = 0;
  s.subscribe(() => n++);
  s.set({ a: 1, o: obj });
  s.set({});
  s.set(null);
  assert.equal(n, 0);
  s.set({ o: { x: 1 } });
  assert.equal(n, 1, 'a new object is a change');
});

await t('store: state object is replaced, not mutated', async () => {
  const s = createStore({ a: 1 });
  const before = s.get();
  s.set({ a: 2 });
  assert.equal(before.a, 1);
  assert.notEqual(s.get(), before);
});

await t('router: every route id parses from its hash; junk does not', async () => {
  for (const r of ROUTES) assert.equal(parseHash('#/' + r.id), r.id);
  assert.equal(parseHash('#/nope'), null);
  assert.equal(parseHash(''), null);
  assert.equal(parseHash('#beranda'), null);
});

await t('router: old screen keys map to routes', async () => {
  assert.equal(routeFromLegacy('extract', 'batch'), 'impor');
  assert.equal(routeFromLegacy('translate', 'batch'), 'batch');
  assert.equal(routeFromLegacy('translate', 'glossary'), 'kamus');
  assert.equal(routeFromLegacy('translate', 'editor'), 'editor');
  assert.equal(routeFromLegacy('translate', null), 'batch');
  assert.equal(routeFromLegacy('repack'), 'build');
  assert.equal(routeFromLegacy('archive'), 'arsip');
  assert.equal(routeFromLegacy('bogus'), null);
});

await t('router: editor and cek both open translate/editor', async () => {
  assert.deepEqual(legacyFor('editor'), { tool: 'translate', subtab: 'editor' });
  assert.deepEqual(legacyFor('cek'), { tool: 'translate', subtab: 'editor' });
  assert.equal(legacyFor('beranda'), null);
  assert.equal(legacyFor('pengaturan'), null);
});

await t('router: legacy state change keeps a route that already shows the screen', async () => {
  assert.equal(routeForLegacyState('cek', 'translate', 'editor'), 'cek');
  assert.equal(routeForLegacyState('arsip', 'extract', 'batch'), 'impor');
  assert.equal(routeForLegacyState('batch', 'translate', 'glossary'), 'kamus');
  assert.equal(routeForLegacyState('beranda', 'repack', null), 'build');
});

await t('router: initial route migrates vien.tool/vien.subtab once and keeps the old keys', async () => {
  const ls = memLs({ 'vien.tool': 'translate', 'vien.subtab': 'glossary' });
  assert.equal(initialRoute('', ls), 'kamus');
  assert.equal(ls.get('vien.routeMigrated'), '1');
  assert.equal(ls.get('vien.tool'), 'translate');
  assert.equal(ls.get('vien.subtab'), 'glossary');
  assert.equal(initialRoute('', ls), 'impor', 'second load does not migrate again');
  ls.set('vien.route', 'build');
  assert.equal(initialRoute('', ls), 'build');
  assert.equal(initialRoute('#/arsip', ls), 'arsip', 'hash wins');
});

await t('router: a hash on first load still marks nothing and wins', async () => {
  const ls = memLs({ 'vien.tool': 'repack' });
  assert.equal(initialRoute('#/editor', ls), 'editor');
  assert.equal(ls.get('vien.routeMigrated'), null);
  assert.equal(initialRoute('', ls), 'build');
});

console.log(`\nui-store tests: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
