// Large-list support: getMany / scanEntries, searchEntryIds and getEntryWindow on both store adapters.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { buildSearchHaystack, createMemoryStore, createIdbStore, matchEntryFilter } from '../core/db.js';
import * as P from '../core/project.js';
import { createSearchIndex, searchEntryIds } from '../core/search.js';

let pass = 0, fail = 0;
const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n     ' + String(e.stack || e.message).split('\n').slice(0, 6).join('\n     ')); } };

let dbSeq = 0;
const ADAPTERS = [
  ['memory', () => createMemoryStore()],
  ['indexeddb', () => createIdbStore('vien-search-' + (++dbSeq))]
];

const entry = (n, extra = {}) => ({ id: 'e' + n, pid: 'p1', fid: n % 2 ? 'f1' : 'f2', idx: n, gid: n, name: '', src: 'src ' + n, tgt: '', tgtName: '', status: n % 3 ? 'todo' : 'done', kind: 'D', ...extra });
const range = (n, f) => Array.from({ length: n }, (_, i) => f(i + 1));

// Three files in two folders, mixed statuses, choices, tags and translations; counters rebuilt by recount.
async function project(st, n = 30) {
  await st.put('projects', { id: 'p1', name: 'P1', settings: {}, glossary: {} });
  await st.putMany('files', ['ch1/a.ks', 'ch1/b.ks', 'ch2/c.ks'].map((path, i) => ({ id: 'f' + i, pid: 'p1', name: path, path, order: i, kind: 'ks' })));
  await st.putMany('entries', range(n, i => entry(i, {
    fid: 'f' + Math.floor((i - 1) * 3 / n),
    src: i % 5 ? 'ふふ<T1>ですね ' + i : 'つづき<BR>' + i,
    tgt: i % 2 ? 'Halo dunia ' + i : '',
    name: i % 7 ? '花子' : 'choice',
    kind: i % 7 ? 'D' : 'C',
    status: P.STATUS[i % 4]
  })).reverse());
  await P.recount(st, 'p1');
}

async function scan(st, pid, filter, opts) {
  const chunks = [];
  await st.scanEntries(pid, filter, c => { chunks.push(c.map(e => e.id)); }, opts);
  return chunks;
}

for (const [label, make] of ADAPTERS) {
  await t(`[${label}] getMany: follows ids order, undefined for missing, duplicates and empty list`, async () => {
    const st = make();
    await st.putMany('entries', range(4, n => entry(n)));
    const got = await st.getMany('entries', ['e3', 'nope', 'e1', 'e3']);
    assert.deepEqual(got.map(e => e && e.id), ['e3', undefined, 'e1', 'e3']);
    assert.deepEqual(await st.getMany('entries', []), []);
  });

  await t(`[${label}] scanEntries: gid order, every filter, never another project`, async () => {
    const st = make();
    // Inserted in reverse so the order must come from gid, not from insertion.
    await st.putMany('entries', [...range(25, n => entry(n)).reverse(), entry(3, { id: 'other', pid: 'p2', fid: 'f9' })]);
    const all = range(25, n => entry(n));
    const cases = [
      [{}, () => true],
      [undefined, () => true],
      [{ fid: 'f1' }, e => e.fid === 'f1'],
      [{ fid: 'f1', status: 'done' }, e => e.fid === 'f1' && e.status === 'done'],
      [{ status: 'done' }, e => e.status === 'done'],
      [{ fids: ['f2'] }, e => e.fid === 'f2'],
      [{ fids: ['f1', 'f2'], status: 'todo' }, e => e.status === 'todo'],
      [{ gidFrom: 9 }, e => e.gid >= 9],
      [{ fid: 'f9' }, () => false]
    ];
    for (const [filter, want] of cases) {
      const chunks = await scan(st, 'p1', filter, { chunk: 4 });
      assert.deepEqual(chunks.flat(), all.filter(want).map(e => e.id), JSON.stringify(filter));
      assert.ok(chunks.every(c => c.length <= 4), 'chunk size');
    }
  });

  await t(`[${label}] scanEntries: duplicate gids across chunk boundaries are neither lost nor repeated`, async () => {
    const st = make();
    await st.putMany('entries', range(20, n => entry(n, { id: 'd' + String(n).padStart(2, '0'), gid: n <= 3 ? n : n <= 14 ? 4 : n })));
    for (const chunk of [1, 2, 3, 5, 20, 21]) {
      const chunks = await scan(st, 'p1', {}, { chunk });
      assert.deepEqual(chunks.flat(), range(20, n => 'd' + String(n).padStart(2, '0')), 'chunk ' + chunk);
      assert.ok(chunks.every(c => c.length <= chunk));
    }
  });

  await t(`[${label}] scanEntries: deleting delivered rows between chunks skips nothing`, async () => {
    const st = make();
    await st.putMany('entries', range(12, n => entry(n)));
    const got = [];
    await st.scanEntries('p1', {}, async c => {
      got.push(...c.map(e => e.gid));
      for (const e of c) await st.delete('entries', e.id);
    }, { chunk: 5 });
    assert.deepEqual(got, range(12, n => n));
  });

  await t(`[${label}] scanEntries: returning false stops; a throwing callback rejects`, async () => {
    const st = make();
    await st.putMany('entries', range(20, n => entry(n)));
    let calls = 0;
    await st.scanEntries('p1', {}, () => { calls++; return calls < 2; }, { chunk: 5 });
    assert.equal(calls, 2);
    await assert.rejects(st.scanEntries('p1', {}, () => { throw new Error('boom'); }), /boom/);
  });

  await t(`[${label}] searchEntryIds equals listEntries for every scope, status, text and choice filter`, async () => {
    const st = make();
    await project(st);
    const scopes = [{}, { fid: 'f1' }, { fids: ['f0', 'f2'] }, { fids: ['f2'] }, { fids: [] }, { folder: 'ch1' }, { folder: 'ch2' }, { folder: 'none' }];
    let nonEmpty = 0;
    for (const scope of scopes) for (const status of [undefined, ...P.STATUS]) for (const q of [undefined, '  ', 'HALO', 'ふふですね', '花子', '#000007', 'pilihan', 'tidak ada']) for (const onlyChoices of [false, true]) {
      const f = { ...scope, status, q, onlyChoices };
      const want = (await P.listEntries(st, 'p1', f)).map(e => e.id);
      if (want.length) nonEmpty++;
      assert.deepEqual(await searchEntryIds(st, 'p1', f), { ids: want, total: want.length }, JSON.stringify(f));
    }
    assert.ok(nonEmpty > 100, 'filters that match something: ' + nonEmpty);
    const es = await st.getMany('entries', (await searchEntryIds(st, 'p1')).ids);
    assert.deepEqual(es.map(e => e.gid), range(30, n => n));
  });

  await t(`[${label}] searchEntryIds: abort rejects and reads no further chunk`, async () => {
    const st = make();
    await project(st);
    const ac = new AbortController();
    let chunks = 0;
    const spy = { ...st, scanEntries: (pid, f, cb) => st.scanEntries(pid, f, (c, read) => { chunks++; if (chunks === 2) ac.abort(); return cb(c, read); }, { chunk: 3 }) };
    await assert.rejects(searchEntryIds(spy, 'p1', { signal: ac.signal }), { name: 'AbortError' });
    assert.equal(chunks, 2);
    await assert.rejects(searchEntryIds(spy, 'p1', { signal: ac.signal }), { name: 'AbortError' });
    assert.equal(chunks, 2, 'already aborted: nothing is read');
  });

  await t(`[${label}] searchEntryIds: onProgress per chunk adds up to the final ids; abort stops the calls`, async () => {
    const st = make();
    await project(st);
    const small = { ...st, scanEntries: (pid, f, cb) => st.scanEntries(pid, f, cb, { chunk: 7 }) };
    for (const f of [{}, { q: 'halo' }, { q: 'tidak ada' }, { fids: ['f0', 'f2'], status: 'done' }]) {
      const calls = [];
      const r = await searchEntryIds(small, 'p1', { ...f, onProgress: x => calls.push(x) });
      assert.deepEqual(r, await searchEntryIds(st, 'p1', f), 'result unchanged');
      assert.deepEqual(calls.flatMap(c => c.newIds), r.ids);
      let sum = 0;
      for (const c of calls) assert.equal(c.matched, sum += c.newIds.length);
      if (!f.status) assert.deepEqual(calls.map(c => c.scanned), [7, 14, 21, 28, 30]);
    }
    const ac = new AbortController();
    let n = 0;
    await assert.rejects(searchEntryIds(small, 'p1', { signal: ac.signal, onProgress: () => { if (++n === 2) ac.abort(); } }), { name: 'AbortError' });
    assert.equal(n, 2);
  });

  await t(`[${label}] search index equals searchEntryIds for every scope, status, text and choice filter`, async () => {
    const st = make();
    await project(st);
    const ix = createSearchIndex(st, 'p1', { chunk: 7 });
    assert.equal(await ix.build(), true);
    const scopes = [{}, { fid: 'f1' }, { fids: ['f0', 'f2'] }, { fids: ['f2'] }, { fids: [] }, { folder: 'ch1' }, { folder: 'ch2' }, { folder: 'none' }];
    for (const scope of scopes) for (const status of [undefined, ...P.STATUS]) for (const q of [undefined, '  ', 'HALO', 'ふふですね', '花子', '#000007', 'pilihan', 'tidak ada']) for (const onlyChoices of [false, true]) {
      const f = { ...scope, status, q, onlyChoices };
      assert.deepEqual(await ix.search(f), await searchEntryIds(st, 'p1', f), JSON.stringify(f));
    }
  });

  await t(`[${label}] search index: rows saved during and after the build are found by their new text and status`, async () => {
    const st = make();
    await project(st);
    let calls = 0, early, late;
    const ix = createSearchIndex({ ...st, scanEntries: (pid, f, cb, o) => st.scanEntries(pid, f, async (c, read) => {
      // The chunk was read before these saves: e2 was indexed already, e12 is in this stale chunk.
      if (++calls === 2) {
        early = await P.setTranslation(st, 'e2', { tgt: 'awal baru', status: 'done' });
        late = await P.setTranslation(st, 'e12', { tgt: 'akhir baru', status: 'done' });
        ix.put(early); ix.put(late);
      }
      return cb(c, read);
    }, o) }, 'p1', { chunk: 10 });
    await ix.build();
    const same = async f => { const r = await ix.search(f); assert.deepEqual(r, await searchEntryIds(st, 'p1', f), JSON.stringify(f)); return r.ids; };
    assert.deepEqual(await same({ q: 'baru' }), ['e2', 'e12']);
    ix.put(await P.setTranslation(st, 'e20', { tgt: 'susulan baru', status: 'draft' }));
    assert.deepEqual(await same({ q: 'baru' }), ['e2', 'e12', 'e20']);
    for (const status of P.STATUS) await same({ status });
  });

  await t(`[${label}] search index: stops at the size limit and on abort`, async () => {
    const st = make();
    await project(st);
    let chunks = 0;
    const spy = { ...st, scanEntries: (pid, f, cb, o) => st.scanEntries(pid, f, (c, read) => { chunks++; return cb(c, read); }, o) };
    const small = createSearchIndex(spy, 'p1', { chunk: 5, maxBytes: 1500 });
    assert.equal(await small.build(), false);
    assert.ok(small.bytes > 1500 && chunks < 6, `${small.bytes} bytes, ${chunks} chunks`);
    const ac = new AbortController();
    chunks = 0;
    const stop = { ...st, scanEntries: (pid, f, cb, o) => st.scanEntries(pid, f, (c, read) => { if (++chunks === 2) ac.abort(); return cb(c, read); }, o) };
    await assert.rejects(createSearchIndex(stop, 'p1', { chunk: 5 }).build({ signal: ac.signal }), { name: 'AbortError' });
    assert.equal(chunks, 2);
  });

  await t(`[${label}] getEntryWindow: context at the start, middle and end, with and without ids`, async () => {
    const st = make();
    await project(st);
    const { ids } = await searchEntryIds(st, 'p1');
    const show = r => r.rows.map(x => (x.context ? '~' : '') + x.index + ':' + x.entry.gid).join(' ');
    for (const src of [{ ids }, {}]) {
      const win = o => P.getEntryWindow(st, 'p1', { ...src, ...o });
      assert.equal(show(await win({ start: 0, count: 3 })), '0:1 1:2 2:3 ~3:4 ~4:5');
      assert.equal(show(await win({ start: 1, count: 1 })), '~0:1 1:2 ~2:3 ~3:4');
      assert.equal(show(await win({ start: 10, count: 2 })), '~8:9 ~9:10 10:11 11:12 ~12:13 ~13:14');
      assert.equal(show(await win({ start: 28, count: 5 })), '~26:27 ~27:28 28:29 29:30');
      assert.equal(show(await win({ start: 5, count: 1, context: 0 })), '5:6');
      assert.deepEqual((await win({ start: 99, count: 5 })).rows, []);
      assert.equal((await win({ start: 0, count: 1 })).total, 30);
    }
    const scoped = await P.getEntryWindow(st, 'p1', { fid: 'f1', start: 0, count: 1 });
    assert.equal(show(scoped), '0:11 ~1:12 ~2:13');
    assert.equal(scoped.total, 10);
    await st.delete('entries', ids[1]);
    const gone = await P.getEntryWindow(st, 'p1', { ids, start: 0, count: 3, context: 0 });
    assert.deepEqual(gone.rows.map(r => r.entry && r.entry.gid), [1, undefined, 3]);
  });
}

await t('buildSearchHaystack is the text matchEntryFilter searches', async () => {
  const e = entry(7, { src: 'ふふ<T1>ですね<BR>はい', tgt: 'Hehe<T1> ya', name: 'Choice', tgtName: 'Pilihan' });
  const hay = buildSearchHaystack(e);
  assert.equal(hay, hay.toLowerCase());
  for (const q of ['ふふですね はい', '<t1>', 'hehe ya', '#7', '#000007', 'select', 'tidak ada']) {
    assert.equal(hay.includes(q), matchEntryFilter(e, { qLow: q }), q);
  }
  assert.ok(hay.includes('ふふですね はい') && hay.includes('#000007') && !hay.includes('tidak ada'));
});

await t('[indexeddb] scanEntries never reads the whole index at once', async () => {
  const st = createIdbStore('vien-search-' + (++dbSeq));
  await st.putMany('entries', range(1000, n => entry(n)));
  const proto = globalThis.IDBIndex.prototype, orig = proto.getAll, reads = [];
  proto.getAll = function (...args) {
    const r = orig.apply(this, args);
    r.addEventListener('success', () => reads.push(r.result.length));
    return r;
  };
  try { assert.equal((await scan(st, 'p1', {}, { chunk: 100 })).flat().length, 1000); } finally { proto.getAll = orig; }
  assert.ok(reads.length >= 10, 'reads: ' + reads.length);
  // One extra row: the boundary entry is re-read so duplicate gids stay safe.
  assert.ok(Math.max(...reads) <= 101, 'largest read: ' + Math.max(...reads));
});

console.log(`search tests: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
