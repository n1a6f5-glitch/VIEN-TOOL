// Node checks for the shell store (ui/store.js) and the pure parts of the hash router (ui/router.js).
import assert from 'node:assert/strict';
import { createStore } from '../ui/store.js';
import { ROUTES, parseHash, routeFromLegacy, routeForLegacyState, initialRoute, legacyFor } from '../ui/router.js';
import { groupByFolder, firstUnfinished } from '../ui/shell/home-data.js';
import { filterCommands, isPaletteKey } from '../ui/shell/commands.js';
import { diffText, tagUse, wrapPreview } from '../ui/editor/text-tools.js';
import { shortcutOf } from '../ui/editor/shortcuts.js';
import { exportScript, importScript } from '../core/engines/index.js';
import { migrateLegacyPrefs, runPrefsMigration, txtHintOf, langOf, newProjectSettings } from '../ui/prefs.js';

let pass = 0, fail = 0;
const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n     ' + String(e.stack || e.message).split('\n').slice(0, 6).join('\n     ')); } };

const memLs = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { get: k => (m.has(k) ? m.get(k) : null), set: (k, v) => m.set(k, String(v)), map: m };
};

await t('editor text: tag use per source tag, first missing tag, extra tags', async () => {
  assert.deepEqual(tagUse('<T1>あ<T2>い<BR>う<T1>', '<T1>a b'), { used: [true, false, false, false], missing: 'T2', extra: [] });
  assert.deepEqual(tagUse('<T1>あ', '<T1>a<T1><BR>'), { used: [true], missing: '', extra: ['T1', 'BR'] });
  assert.deepEqual(tagUse('あ', ''), { used: [], missing: '', extra: [] });
});

await t('editor text: diff keeps tags and surrogate pairs whole', async () => {
  assert.deepEqual(diffText('あ<T1>い', 'あ<T2>い'), { start: 'あ', a: '<T1>', b: '<T2>', end: 'い' });
  assert.deepEqual(diffText('𠮷野', '𠮷野家'), { start: '𠮷野', a: '', b: '家', end: '' });
  assert.deepEqual(diffText('同じ', '同じ'), { start: '同じ', a: '', b: '', end: '' });
});

await t('editor text: the wrap preview shows the line breaks a .ks build writes', async () => {
  const bytes = new TextEncoder().encode('*start\n「これはテストです。」[l][r]\n');
  const ex = await importScript('a.ks', bytes, {});
  for (const tl of ['Kalimat uji yang cukup panjang supaya harus dipotong', 'Baris satu<BR>baris dua yang lebih panjang dari batas']) {
    const out = new TextDecoder().decode(await exportScript({ kind: ex.kind, meta: ex.meta, bytes, tagStore: ex.tagStore }, { 0: ['Narasi', tl] }, { wrapWidth: 20 }));
    const want = wrapPreview(ex.kind, tl, 20).split('\n').join('[r]\n');
    assert.ok(want.includes('[r]\n') && out.includes(want), `${JSON.stringify(out)} lacks ${JSON.stringify(want)}`);
  }
  assert.equal(wrapPreview('scn', 'satu<BR>dua tiga', 8), 'satu dua\ntiga');
});

await t('editor shortcuts: keys map to actions, and an IME keeps its own keys', async () => {
  const k = o => shortcutOf({ ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, isComposing: false, code: '', ...o });
  assert.equal(k({ key: 'Enter', ctrlKey: true }), 'done');
  assert.equal(k({ key: 'Enter', ctrlKey: true, shiftKey: true }), 'doneTodo');
  assert.equal(k({ key: 't', code: 'KeyT', altKey: true }), 'tag');
  assert.equal(k({ key: 'T', code: 'KeyT', ctrlKey: true, shiftKey: true }), 'tag');
  assert.equal(k({ key: 't', code: 'KeyT', altKey: true, ctrlKey: true }), '', 'AltGr types characters');
  assert.equal(k({ key: 'Enter' }), '');
  assert.equal(k({ key: 'Escape', isComposing: true }), '');
});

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

await t('router: without hash or last route, Beranda when the project has files, Impor when empty', async () => {
  const ls = memLs({ 'vien.routeMigrated': '1' });
  assert.equal(initialRoute('', ls, { hasFiles: true }), 'beranda');
  assert.equal(initialRoute('', ls, { hasFiles: false }), 'impor');
  assert.equal(initialRoute('', ls), 'impor');
  ls.set('vien.route', 'kamus');
  assert.equal(initialRoute('', ls, { hasFiles: true }), 'kamus', 'the last route still wins');
});

await t('home: files group by folder with summed stats; resume picks the first file with todo', async () => {
  const st = (todo, done) => ({ total: todo + done, todo, draft: 0, done, flag: 0 });
  const files = [
    { id: 'a', path: 'a.ks', stats: st(0, 3) },
    { id: 'b', path: 'scn/b.ks', stats: st(0, 2) },
    { id: 'c', path: 'scn/c.ks', stats: st(4, 1) },
    { id: 'd', path: 'd.ks', stats: st(2, 0) }
  ];
  const groups = groupByFolder(files);
  assert.deepEqual(groups.map(g => [g.dir, g.files.map(f => f.id)]), [['', ['a', 'd']], ['scn', ['b', 'c']]]);
  assert.deepEqual(groups[1].stats, { total: 7, todo: 4, draft: 0, done: 3, flag: 0 });
  assert.equal(firstUnfinished(files).id, 'c');
  assert.equal(firstUnfinished([files[0]]), null);
});

await t('prefs: vien.engine/vien.lang move into projects once and the old keys stay', async () => {
  const ls = memLs({ 'vien.engine': 'kirikiri', 'vien.lang': 'en' });
  const writes = [];
  const writers = { writeOthers: async p => { writes.push(['others', p]); }, writeActive: async p => { writes.push(['active', p]); } };
  const mig = await runPrefsMigration({ promptLang: 'id' }, ls, writers);
  assert.deepEqual(mig, { active: { txtHint: 'kirikiri' }, every: { promptLang: 'en', qcPromptLang: 'en' } });
  assert.deepEqual(writes, [['others', { promptLang: 'en', qcPromptLang: 'en' }], ['active', { promptLang: 'en', qcPromptLang: 'en', txtHint: 'kirikiri' }]]);
  assert.equal(ls.get('vien.prefsMigrated'), '1');
  assert.equal(ls.get('vien.engine'), 'kirikiri');
  assert.equal(ls.get('vien.lang'), 'en');
  assert.equal(await runPrefsMigration({}, ls, writers), null, 'second run does nothing');
  assert.equal(writes.length, 2);
});

await t('prefs: a failed project write leaves the migration unmarked so the next load retries it', async () => {
  const ls = memLs({ 'vien.engine': 'artemis', 'vien.lang': 'en' });
  const ok = async () => {};
  const boom = async () => { throw new Error('put failed'); };
  await assert.rejects(runPrefsMigration({}, ls, { writeOthers: boom, writeActive: ok }), /put failed/);
  assert.equal(ls.get('vien.prefsMigrated'), null, 'marked after a failed write to the other projects');
  await assert.rejects(runPrefsMigration({}, ls, { writeOthers: ok, writeActive: boom }), /put failed/);
  assert.equal(ls.get('vien.prefsMigrated'), null, 'marked after a failed write to the active project');
  let active = null;
  const mig = await runPrefsMigration({}, ls, { writeOthers: ok, writeActive: async p => { active = p; } });
  assert.deepEqual(active, { promptLang: 'en', qcPromptLang: 'en', txtHint: 'artemis' }, 'the retry writes the same patch');
  assert.ok(mig);
  assert.equal(ls.get('vien.prefsMigrated'), '1');
});

await t('prefs: without old keys the language stays id (the old default) and .txt is auto', async () => {
  const mig = migrateLegacyPrefs({ promptLang: 'en' }, memLs({ 'vien.engine': 'vntp' }));
  assert.deepEqual(mig, { active: { txtHint: 'auto' }, every: { promptLang: 'id', qcPromptLang: 'id' } });
  assert.deepEqual(migrateLegacyPrefs({ txtHint: 'artemis' }, memLs()).active, {}, 'a set hint is kept');
});

await t('prefs: readers fall back safely; new projects take vien.lang', async () => {
  assert.equal(txtHintOf(undefined), 'auto');
  assert.equal(txtHintOf({ txtHint: 'vntp' }), 'auto');
  assert.equal(txtHintOf({ txtHint: 'artemis' }), 'artemis');
  assert.equal(langOf({ promptLang: 'en' }), 'en');
  assert.equal(langOf({ promptLang: 'custom' }), 'id');
  assert.equal(newProjectSettings(memLs({ 'vien.lang': 'en' })).promptLang, 'en');
  assert.equal(newProjectSettings(memLs()).qcPromptLang, 'id');
});

await t('palette: every query word must match label or keywords, case and accents ignored, order kept', async () => {
  const list = [
    { id: 'a', label: 'Buka Beranda', keywords: 'home' },
    { id: 'b', label: 'Buka Build' },
    { id: 'c', label: 'Tema: gelap', keywords: 'theme dark' },
    { id: 'd', label: 'Café Mode' }
  ];
  assert.deepEqual(filterCommands(list, '').map(c => c.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(filterCommands(list, 'buka').map(c => c.id), ['a', 'b']);
  assert.deepEqual(filterCommands(list, '  BU   build ').map(c => c.id), ['b']);
  assert.deepEqual(filterCommands(list, 'dark').map(c => c.id), ['c']);
  assert.deepEqual(filterCommands(list, 'cafe').map(c => c.id), ['d']);
  assert.deepEqual(filterCommands(list, 'zzz'), []);
});

await t('palette: Ctrl+K and Cmd+K open it; Shift or Alt combinations do not', async () => {
  assert.ok(isPaletteKey({ ctrlKey: true, key: 'k' }));
  assert.ok(isPaletteKey({ metaKey: true, key: 'K' }));
  assert.ok(!isPaletteKey({ ctrlKey: true, shiftKey: true, key: 'K' }));
  assert.ok(!isPaletteKey({ ctrlKey: true, altKey: true, key: 'k' }));
  assert.ok(!isPaletteKey({ key: 'k' }));
});

console.log(`\nui-store tests: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
