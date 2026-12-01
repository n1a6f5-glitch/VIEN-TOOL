// Contract tests for core/db.js store adapters. Every case runs against both the in-memory store and
// the IndexedDB store (via fake-indexeddb) so the two adapters cannot drift apart.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { createMemoryStore, createIdbStore } from '../core/db.js';

let pass = 0, fail = 0;
const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n     ' + String(e.stack || e.message).split('\n').slice(0, 6).join('\n     ')); } };

const TABLES = ['projects', 'files', 'blobs', 'entries', 'handles', 'history', 'batches', 'orphans'];
let dbSeq = 0;
const ADAPTERS = [
  ['memory', () => createMemoryStore()],
  ['indexeddb', () => createIdbStore('vien-test-' + (++dbSeq))]
];

const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const snapshot = async st => {
  const out = {};
  for (const tb of TABLES) out[tb] = (await st.all(tb)).sort(byId);
  return out;
};

const entry = (id, pid, fid, gid, extra = {}) => ({ id, pid, fid, idx: gid, gid, name: '', src: 'src ' + id, tgt: '', tgtName: '', status: 'todo', kind: 'D', ...extra });

async function seed(st) {
  await st.put('projects', { id: 'p1', name: 'P1' });
  await st.put('projects', { id: 'p2', name: 'P2' });
  await st.putMany('files', [{ id: 'f1', pid: 'p1', name: 'a.ks' }, { id: 'f2', pid: 'p1', name: 'b.ks' }, { id: 'f3', pid: 'p2', name: 'c.ks' }]);
  await st.putMany('blobs', [{ id: 'f1', pid: 'p1', bytes: new Uint8Array([1, 2, 3]) }, { id: 'f2', pid: 'p1', bytes: new Uint8Array([4]) }]);
  await st.putMany('entries', [
    entry('e1', 'p1', 'f1', 1, { status: 'done', tgt: 'Halo' }),
    entry('e2', 'p1', 'f1', 2, { src: 'Choice line', kind: 'C', name: 'choice' }),
    entry('e3', 'p1', 'f2', 3, { status: 'flag', note: 'cek' }),
    entry('e4', 'p1', 'f2', 4, { src: 'ふふ<T1>ですね' }),
    entry('e5', 'p2', 'f3', 1)
  ]);
  await st.putMany('history', [{ id: 'h1', pid: 'p1', kind: 'batch', items: [] }, { id: 'h2', pid: 'p2', kind: 'batch', items: [] }]);
  await st.put('batches', { id: 'b1', pid: 'p1' });
  await st.putMany('orphans', [{ id: 'o1', pid: 'p1', fid: 'f1', tgt: 'yatim' }, { id: 'o2', pid: 'p1', fid: 'f2', tgt: 'yatim' }]);
}

for (const [label, make] of ADAPTERS) {
  await t(`[${label}] get/put/putMany/delete/all/where`, async () => {
    const st = make();
    await seed(st);
    assert.equal((await st.get('projects', 'p1')).name, 'P1');
    assert.equal(await st.get('projects', 'nope'), undefined);
    assert.equal((await st.all('files')).length, 3);
    assert.deepEqual((await st.where('files', 'pid', 'p1')).map(f => f.id).sort(), ['f1', 'f2']);
    assert.deepEqual([...(await st.get('blobs', 'f1')).bytes], [1, 2, 3]);
    await st.delete('files', 'f2');
    assert.equal(await st.get('files', 'f2'), undefined);
    assert.equal((await st.all('files')).length, 2);
  });

  await t(`[${label}] returned records are copies (mutation does not leak into the store)`, async () => {
    const st = make();
    const rec = { id: 'p1', name: 'A', settings: { q: 'keep' } };
    await st.put('projects', rec);
    rec.name = 'mutated-after-put';
    const got = await st.get('projects', 'p1');
    assert.equal(got.name, 'A');
    got.settings.q = 'mutated-after-get';
    assert.equal((await st.get('projects', 'p1')).settings.q, 'keep');
  });

  await t(`[${label}] queryEntries: gid order, fid/status/q/onlyChoices filters, offset/limit`, async () => {
    const st = make();
    await seed(st);
    const all = await st.queryEntries('p1');
    assert.deepEqual(all.items.map(e => e.gid), [1, 2, 3, 4]);
    assert.equal(all.total, 4);
    assert.deepEqual((await st.queryEntries('p1', { fid: 'f2' })).items.map(e => e.id), ['e3', 'e4']);
    assert.deepEqual((await st.queryEntries('p1', { status: 'done' })).items.map(e => e.id), ['e1']);
    assert.deepEqual((await st.queryEntries('p1', { q: 'halo' })).items.map(e => e.id), ['e1']);
    // Masked tags are searchable without the <T#> marker.
    assert.deepEqual((await st.queryEntries('p1', { q: 'ふふですね' })).items.map(e => e.id), ['e4']);
    assert.deepEqual((await st.queryEntries('p1', { onlyChoices: true })).items.map(e => e.id), ['e2']);
    assert.deepEqual((await st.queryEntries('p1', { fids: ['f1'] })).items.map(e => e.id), ['e1', 'e2']);
    const page = await st.queryEntries('p1', { offset: 1, limit: 2 });
    assert.deepEqual(page.items.map(e => e.id), ['e2', 'e3']);
    assert.equal(page.total, 4);
    const fast = await st.queryEntries('p1', { offset: 2, limit: 5, knownTotal: 4 });
    assert.deepEqual(fast.items.map(e => e.id), ['e3', 'e4']);
    assert.equal(fast.total, 4);
    assert.deepEqual((await st.queryEntries('p2')).items.map(e => e.id), ['e5']);
  });

  await t(`[${label}] deleteWhere removes only matching rows, reports progress, supports chunking`, async () => {
    const st = make();
    await seed(st);
    const progress = [];
    assert.equal(await st.deleteWhere('entries', 'fid', 'f1', { onProgress: p => progress.push(p) }), 2);
    assert.deepEqual(progress.at(-1), { deleted: 2, total: 2 });
    assert.deepEqual((await st.all('entries')).map(e => e.id).sort(), ['e3', 'e4', 'e5']);
    assert.equal(await st.deleteWhere('entries', 'fid', 'missing'), 0);
    const many = Array.from({ length: 25 }, (_, i) => entry('m' + i, 'p3', 'fm', i + 1));
    await st.putMany('entries', many);
    assert.equal(await st.deleteWhere('entries', 'pid', 'p3', { chunkSize: 7 }), 25);
    assert.deepEqual((await st.all('entries')).map(e => e.id).sort(), ['e3', 'e4', 'e5']);
  });

  await t(`[${label}] batch: mixed ops across tables commit together and return per-op results`, async () => {
    const st = make();
    await seed(st);
    const res = await st.batch([
      { op: 'deleteWhere', table: 'entries', field: 'fid', value: 'f1' },
      { op: 'put', table: 'blobs', rec: { id: 'f1', pid: 'p1', bytes: new Uint8Array([9, 9]) } },
      { op: 'put', table: 'files', rec: { id: 'f1', pid: 'p1', name: 'a.ks', entryCount: 1 } },
      { op: 'putMany', table: 'entries', recs: [entry('n1', 'p1', 'f1', 10), entry('n2', 'p1', 'f1', 11)] },
      { op: 'delete', table: 'files', id: 'f2' },
      { op: 'put', table: 'projects', rec: { id: 'p1', name: 'P1', nextGid: 12 } }
    ]);
    assert.deepEqual(res, [2, 'f1', 'f1', 2, undefined, 'p1']);
    assert.deepEqual((await st.where('entries', 'fid', 'f1')).map(e => e.id).sort(), ['n1', 'n2']);
    assert.deepEqual([...(await st.get('blobs', 'f1')).bytes], [9, 9]);
    assert.equal((await st.get('files', 'f1')).entryCount, 1);
    assert.equal(await st.get('files', 'f2'), undefined);
    assert.equal((await st.get('projects', 'p1')).nextGid, 12);
    // Rows outside the batch are untouched.
    assert.deepEqual((await st.all('entries')).map(e => e.id).sort(), ['e3', 'e4', 'e5', 'n1', 'n2']);
  });

  await t(`[${label}] batch: ops apply in order (put then deleteWhere sees the new row)`, async () => {
    const st = make();
    await seed(st);
    const res = await st.batch([
      { op: 'put', table: 'entries', rec: entry('x1', 'p1', 'fx', 20) },
      { op: 'putMany', table: 'entries', recs: [entry('x2', 'p1', 'fx', 21)] },
      { op: 'deleteWhere', table: 'entries', field: 'fid', value: 'fx' },
      { op: 'put', table: 'entries', rec: entry('x3', 'p1', 'fx', 22) }
    ]);
    assert.deepEqual(res, ['x1', 1, 2, 'x3']);
    assert.deepEqual((await st.where('entries', 'fid', 'fx')).map(e => e.id), ['x3']);
  });

  await t(`[${label}] batch: empty op list resolves to [] and changes nothing`, async () => {
    const st = make();
    await seed(st);
    const before = await snapshot(st);
    assert.deepEqual(await st.batch([]), []);
    assert.deepEqual(await snapshot(st), before);
  });

  await t(`[${label}] batch: stored values are copies of the inputs`, async () => {
    const st = make();
    const rec = { id: 'p9', name: 'orig' };
    await st.batch([{ op: 'put', table: 'projects', rec }]);
    rec.name = 'mutated';
    assert.equal((await st.get('projects', 'p9')).name, 'orig');
  });

  await t(`[${label}] schema v3 tables: history/batches by pid, orphans by pid and fid`, async () => {
    const st = make();
    await seed(st);
    assert.deepEqual((await st.where('history', 'pid', 'p1')).map(r => r.id), ['h1']);
    assert.deepEqual((await st.where('batches', 'pid', 'p1')).map(r => r.id), ['b1']);
    assert.deepEqual((await st.where('orphans', 'fid', 'f2')).map(r => r.id), ['o2']);
    assert.deepEqual(await st.batch([
      { op: 'deleteWhere', table: 'orphans', field: 'fid', value: 'f1' },
      { op: 'deleteWhere', table: 'history', field: 'pid', value: 'p1' }
    ]), [1, 1]);
    assert.deepEqual((await st.all('orphans')).map(r => r.id), ['o2']);
    assert.deepEqual((await st.all('history')).map(r => r.id), ['h2']);
    assert.equal(await st.deleteWhere('orphans', 'pid', 'p1'), 1);
  });

  await t(`[${label}] batch failure injection: DataCloneError at the end leaves every table unchanged`, async () => {
    const st = make();
    await seed(st);
    const before = await snapshot(st);
    await assert.rejects(st.batch([
      { op: 'put', table: 'projects', rec: { id: 'p1', name: 'CHANGED' } },
      { op: 'putMany', table: 'entries', recs: [entry('n1', 'p1', 'f1', 10), entry('e1', 'p1', 'f1', 1, { tgt: 'CHANGED' })] },
      { op: 'delete', table: 'files', id: 'f2' },
      { op: 'deleteWhere', table: 'entries', field: 'pid', value: 'p2' },
      { op: 'put', table: 'blobs', rec: { id: 'f3', pid: 'p2', bytes: new Uint8Array([7]) } },
      { op: 'deleteWhere', table: 'orphans', field: 'fid', value: 'f1' },
      { op: 'put', table: 'history', rec: { id: 'h9', pid: 'p1', items: [] } },
      { op: 'put', table: 'handles', rec: { id: 'h1', fn: () => 1 } }
    ]), e => e && e.name === 'DataCloneError');
    assert.deepEqual(await snapshot(st), before);
    // The store stays usable after an aborted batch.
    await st.batch([{ op: 'put', table: 'handles', rec: { id: 'h2' } }]);
    assert.equal((await st.get('handles', 'h2')).id, 'h2');
  });

  await t(`[${label}] batch: unknown op or table rejects without side effects`, async () => {
    const st = make();
    await seed(st);
    const before = await snapshot(st);
    await assert.rejects(st.batch([
      { op: 'put', table: 'projects', rec: { id: 'p1', name: 'CHANGED' } },
      { op: 'upsert', table: 'projects', rec: { id: 'p2' } }
    ]), /unknown op/);
    await assert.rejects(st.batch([
      { op: 'put', table: 'projects', rec: { id: 'p1', name: 'CHANGED' } },
      { op: 'put', table: 'nope', rec: { id: 'x' } }
    ]), /unknown table/);
    assert.deepEqual(await snapshot(st), before);
  });

  // IndexedDB can only deleteWhere through an index; the memory store must refuse the same input
  // or memory-only tests would pass on code that fails in the browser.
  await t(`[${label}] batch: deleteWhere on a non-index field rejects without side effects`, async () => {
    const st = make();
    await seed(st);
    const before = await snapshot(st);
    await assert.rejects(st.batch([
      { op: 'put', table: 'projects', rec: { id: 'p1', name: 'CHANGED' } },
      { op: 'deleteWhere', table: 'entries', field: 'status', value: 'todo' }
    ]), /not an index/);
    await assert.rejects(st.batch([
      { op: 'deleteWhere', table: 'projects', field: 'pid', value: 'p1' }
    ]), /not an index/);
    assert.deepEqual(await snapshot(st), before);
  });
}

console.log(`store tests: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
