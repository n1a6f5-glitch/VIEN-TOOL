// IndexedDB schema migration v2 -> v3: a database written by the old schema must open through the current
// createIdbStore with every old row intact, the old indexes kept and the new tables added.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { createIdbStore } from '../core/db.js';
import * as P from '../core/project.js';

let pass = 0, fail = 0;
const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n     ' + String(e.stack || e.message).split('\n').slice(0, 6).join('\n     ')); } };

// Frozen copy of the v2 schema (core/db.js before F1-C). Do not update it when the live schema changes.
const V2_VERSION = 2;
const V2_TABLES = { projects: [], files: ['pid'], blobs: ['pid'], entries: ['pid', 'fid'], handles: [] };
const V2_ENTRY_COMPOUND = [['pid_gid', ['pid', 'gid']], ['fid_gid', ['fid', 'gid']], ['pid_status_gid', ['pid', 'status', 'gid']]];

const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

function openV2(name) {
  return new Promise((res, rej) => {
    const rq = globalThis.indexedDB.open(name, V2_VERSION);
    rq.onupgradeneeded = () => {
      const db = rq.result;
      for (const [tb, idx] of Object.entries(V2_TABLES)) {
        const os = db.createObjectStore(tb, { keyPath: 'id' });
        idx.forEach(f => os.createIndex(f, f));
      }
      const eos = rq.transaction.objectStore('entries');
      for (const [iname, keyPath] of V2_ENTRY_COMPOUND) eos.createIndex(iname, keyPath);
    };
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
}

const OLD = {
  projects: [{ id: 'p1', name: 'Lama', schemaVersion: 2, nextGid: 4, nextOrder: 2, stats: { total: 3, todo: 1, draft: 0, done: 1, flag: 1 }, glossary: { 太郎: 'Taro' }, settings: { fmt: 'v25b' }, lastUndo: { items: [{ id: 'e1', tgt: '', tgtName: '', status: 'todo' }] }, updatedAt: 5 }],
  files: [{ id: 'f1', pid: 'p1', name: 'a.ks', path: 'scn/a.ks', size: 3, kind: 'ks', meta: {}, order: 1, entryCount: 3, stats: { total: 3, todo: 1, draft: 0, done: 1, flag: 1 }, logStatus: 'ok' }],
  blobs: [{ id: 'f1', pid: 'p1', bytes: new Uint8Array([0xE3, 0x81, 0x82]), tagStore: { '1': { tags: ['[p]'] } } }],
  entries: [
    { id: 'e1', pid: 'p1', fid: 'f1', idx: '1', gid: 1, name: '太郎', src: 'やあ', tgt: 'Hai', tgtName: 'Taro', status: 'done', kind: 'D' },
    { id: 'e2', pid: 'p1', fid: 'f1', idx: '2', gid: 2, name: '', src: 'ふふ<T1>', tgt: 'fufu', tgtName: '', status: 'flag', kind: 'N', note: 'tag <T#> tidak cocok' },
    { id: 'e3', pid: 'p1', fid: 'f1', idx: '3', gid: 3, name: '', src: '続き', tgt: '', tgtName: '', status: 'todo', kind: 'N' }
  ],
  handles: [{ id: 'p1', name: 'folder' }]
};

await t('v2 database opens as v3: old rows intact, old indexes kept, new tables added', async () => {
  const name = 'vien-test';
  const db2 = await openV2(name);
  const tx = db2.transaction(Object.keys(OLD), 'readwrite');
  for (const [tb, rows] of Object.entries(OLD)) for (const r of rows) tx.objectStore(tb).put(r);
  await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
  db2.close();

  const st = createIdbStore(name);
  for (const [tb, rows] of Object.entries(OLD)) {
    const got = (await st.all(tb)).sort((a, b) => (a.id < b.id ? -1 : 1));
    assert.deepEqual(got, rows, 'table ' + tb);
  }
  assert.deepEqual((await st.where('entries', 'fid', 'f1')).length, 3);
  const { items } = await st.queryEntries('p1', { status: 'flag' });
  assert.deepEqual(items.map(e => e.id), ['e2']);
  for (const tb of ['history', 'batches', 'orphans']) assert.deepEqual(await st.all(tb), [], tb + ' is empty');
  await st.put('orphans', { id: 'o1', pid: 'p1', fid: 'f1' });
  assert.equal((await st.where('orphans', 'fid', 'f1')).length, 1);
  assert.equal((await st.where('history', 'pid', 'p1')).length, 0);

  // Inspect the upgraded schema directly.
  const db3 = await req(globalThis.indexedDB.open(name));
  assert.equal(db3.version, 3);
  const names = [...db3.objectStoreNames].sort();
  assert.deepEqual(names, ['batches', 'blobs', 'entries', 'files', 'handles', 'history', 'orphans', 'projects']);
  const rtx = db3.transaction(names, 'readonly');
  const idx = tb => [...rtx.objectStore(tb).indexNames].sort();
  assert.deepEqual(idx('entries'), ['fid', 'fid_gid', 'pid', 'pid_gid', 'pid_status_gid']);
  assert.deepEqual(idx('files'), ['pid']);
  assert.deepEqual(idx('blobs'), ['pid']);
  assert.deepEqual(idx('history'), ['pid']);
  assert.deepEqual(idx('batches'), ['pid']);
  assert.deepEqual(idx('orphans'), ['fid', 'pid']);
  db3.close();
});

await t('migrated project still works with project API (stats, listEntries)', async () => {
  const st = createIdbStore('vien-test');
  assert.deepEqual(await P.stats(st, 'p1'), OLD.projects[0].stats);
  assert.equal((await P.listEntries(st, 'p1')).length, 3);
});

console.log(`migrate tests: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
