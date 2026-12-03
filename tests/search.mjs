// Large-list support: getMany / scanEntries on both store adapters.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { createMemoryStore, createIdbStore } from '../core/db.js';

let pass = 0, fail = 0;
const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n     ' + String(e.stack || e.message).split('\n').slice(0, 6).join('\n     ')); } };

let dbSeq = 0;
const ADAPTERS = [
  ['memory', () => createMemoryStore()],
  ['indexeddb', () => createIdbStore('vien-search-' + (++dbSeq))]
];

const entry = (n, extra = {}) => ({ id: 'e' + n, pid: 'p1', fid: n % 2 ? 'f1' : 'f2', idx: n, gid: n, name: '', src: 'src ' + n, tgt: '', tgtName: '', status: n % 3 ? 'todo' : 'done', kind: 'D', ...extra });
const range = (n, f) => Array.from({ length: n }, (_, i) => f(i + 1));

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
}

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
