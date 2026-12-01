// Tests for core/snapshot.js and the pre-operation snapshot hook in reparseStoredFiles / removeAllFiles.
// Uses an in-memory OPFS-style directory; storage-dependent cases run on the memory and IndexedDB adapters.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createMemoryStore, createIdbStore } from '../core/db.js';
import * as P from '../core/project.js';
import { createSnapshotManager } from '../core/snapshot.js';

let pass = 0, fail = 0;
const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n     ' + String(e.stack || e.message).split('\n').slice(0, 6).join('\n     ')); } };
const enc = s => new TextEncoder().encode(s);
const KS = 'ふふ[heart]ですね[p]\r\n\r\n#太郎\r\n「やあ」[l][r]\r\n続き[p]\r\n';
const TXT = '【太郎】\n「やあ」\n【花子】\n「こんにちは」\n';
const TABLES = ['projects', 'files', 'blobs', 'entries', 'orphans', 'history'];

let dbSeq = 0;
const ADAPTERS = [
  ['memory', () => createMemoryStore()],
  ['indexeddb', () => createIdbStore('vien-snapshot-test-' + (++dbSeq))]
];

// ---- In-memory OPFS-style directory (async API, like FileSystemDirectoryHandle) ----
const domErr = name => Object.assign(new Error(name), { name });
class FakeFile {
  constructor(name, opts = {}) { this.kind = 'file'; this.name = name; this.data = new Uint8Array(0); this.failWrite = opts.failWrite; }
  async createWritable() {
    const parts = [];
    return {
      write: async d => {
        if (this.failWrite) throw domErr('QuotaExceededError');
        parts.push(d instanceof Blob ? new Uint8Array(await d.arrayBuffer()) : new Uint8Array(d));
      },
      close: async () => { this.data = new Uint8Array(await new Blob(parts).arrayBuffer()); },
      abort: async () => {}
    };
  }
  async getFile() { return new File([this.data], this.name); }
}
class FakeDir {
  constructor(opts = {}) { this.kind = 'directory'; this.children = new Map(); this.opts = opts; }
  async getDirectoryHandle(n, { create = false } = {}) {
    let c = this.children.get(n);
    if (!c) { if (!create) throw domErr('NotFoundError'); c = new FakeDir(this.opts); this.children.set(n, c); }
    if (c.kind !== 'directory') throw domErr('TypeMismatchError');
    return c;
  }
  async getFileHandle(n, { create = false } = {}) {
    let c = this.children.get(n);
    if (!c) { if (!create) throw domErr('NotFoundError'); c = new FakeFile(n, this.opts); this.children.set(n, c); }
    if (c.kind !== 'file') throw domErr('TypeMismatchError');
    return c;
  }
  async removeEntry(n, { recursive = false } = {}) {
    const c = this.children.get(n);
    if (!c) throw domErr('NotFoundError');
    if (c.kind === 'directory' && c.children.size && !recursive) throw domErr('InvalidModificationError');
    this.children.delete(n);
  }
  async *entries() { for (const e of [...this.children]) yield e; }
}

// Distinct, increasing stamps without waiting a real second per snapshot.
const clock = () => { let s = 0; return () => new Date(2026, 11, 1, 10, 0, s++); };
const makeMgr = (dir = new FakeDir()) => ({ dir, mgr: createSnapshotManager(() => Promise.resolve(dir), { now: clock() }) });
const snapNames = (dir, pid) => {
  const s = dir.children.get('snapshots'); const d = s && s.children.get(pid);
  return d ? [...d.children.keys()].sort() : null;
};

// ---- Canonical project state ----
const sha = v => createHash('sha256').update(JSON.stringify(v)).digest('hex');
async function canonProject(st, pid) {
  const files = (await st.where('files', 'pid', pid)).sort((a, b) => (a.path < b.path ? -1 : 1));
  const fpath = new Map(files.map(f => [f.id, f.path]));
  const out = { files: [], entries: [] };
  for (const f of files) {
    const b = await st.get('blobs', f.id);
    out.files.push([f.path, f.name, f.kind, f.entryCount, f.stats, sha([...(b ? b.bytes : [])]), b ? b.tagStore : null]);
  }
  out.entries = (await st.where('entries', 'pid', pid)).sort((a, b) => a.gid - b.gid)
    .map(e => [fpath.get(e.fid), e.gid, e.idx, e.name, e.src, e.tgt, e.tgtName, e.status, e.kind, e.note ?? null]);
  return sha(out);
}
const dump = async st => {
  const out = {};
  for (const tb of TABLES) out[tb] = (await st.all(tb)).sort((a, b) => (a.id < b.id ? -1 : 1)).map(r => (r.bytes ? { ...r, bytes: [...r.bytes] } : r));
  return sha(out);
};
const assertCountersMatch = async (st, pid, label) => {
  const cached = await P.stats(st, pid);
  const fileSum = { total: 0, todo: 0, draft: 0, done: 0, flag: 0 };
  for (const f of await P.listFiles(st, pid)) for (const k of Object.keys(fileSum)) fileSum[k] += f.stats[k] || 0;
  const recounted = await P.recount(st, pid);
  assert.deepEqual(cached, recounted, 'project stats vs recount after ' + label);
  assert.deepEqual(fileSum, recounted, 'sum of file.stats vs recount after ' + label);
};

async function seed(st, name = 'Proyek Snapshot') {
  const p = await P.createProject(st, name);
  await P.addFile(st, p.id, 'a.ks', enc(KS), { path: 'scn/a.ks' });
  await P.addFile(st, p.id, 'b.txt', enc(TXT));
  const es = await P.listEntries(st, p.id);
  await P.setTranslation(st, es[0].id, { tgt: 'Fufu<T1>desu', status: 'done' });
  await P.setTranslation(st, es[1].id, { tgt: 'Hai' });
  return p;
}

// Records write calls on the store so tests can check that the snapshot finished before the first write.
const WRITES = ['put', 'putMany', 'delete', 'deleteWhere', 'batch'];
function recordingStore(st, log) {
  return new Proxy(st, {
    get(target, prop) {
      const v = target[prop];
      if (typeof v !== 'function') return v;
      return (...args) => { if (WRITES.includes(prop)) log.push('write:' + prop); return v.apply(target, args); };
    }
  });
}

for (const [label, mk] of ADAPTERS) {
  await t(`${label}: snapshot -> change -> restore gives identical canonical data in a new project`, async () => {
    const st = mk(); const p = await seed(st);
    const { dir, mgr } = makeMgr();
    const before = await canonProject(st, p.id);
    const r = await mgr.snapshotProject(st, p.id, 'Re-parse');
    assert.match(r.name, /^20261201-100000-re-parse\.vien\.zip$/);
    assert.deepEqual(snapNames(dir, p.id), [r.name]);

    const es = await P.listEntries(st, p.id);
    await P.setTranslation(st, es[2].id, { tgt: 'Berubah', status: 'done' });
    const files = await P.listFiles(st, p.id);
    await P.removeFile(st, files[1].id);
    const changed = await canonProject(st, p.id);
    assert.notEqual(changed, before);

    const list = await mgr.listSnapshots(p.id);
    assert.equal(list.length, 1);
    assert.equal(list[0].label, 're-parse');
    assert.ok(list[0].size > 0);
    const newPid = await mgr.restoreSnapshot(st, p.id, list[0].name);
    assert.notEqual(newPid, p.id);
    assert.equal(await canonProject(st, newPid), before);
    assert.equal(await canonProject(st, p.id), changed, 'original project untouched by restore');
    const np = await st.get('projects', newPid);
    assert.equal(np.name, 'Proyek Snapshot (snapshot 2026-12-01 10:00)');
    await assertCountersMatch(st, newPid, 'restoreSnapshot');
  });

  await t(`${label}: only the 3 newest snapshots are kept per project`, async () => {
    const st = mk(); const p = await seed(st); const q = await seed(st, 'Lain');
    const { dir, mgr } = makeMgr();
    const names = [];
    for (let i = 0; i < 5; i++) names.push((await mgr.snapshotProject(st, p.id, 'run ' + i)).name);
    await mgr.snapshotProject(st, q.id, 'lain');
    assert.deepEqual(snapNames(dir, p.id), names.slice(2));
    assert.deepEqual((await mgr.listSnapshots(p.id)).map(s => s.name), names.slice(2).reverse(), 'newest first');
    assert.equal(snapNames(dir, q.id).length, 1, 'other project not trimmed');
  });

  await t(`${label}: same-second snapshots get distinct, ordered names`, async () => {
    const st = mk(); const p = await seed(st);
    const dir = new FakeDir();
    const mgr = createSnapshotManager(() => Promise.resolve(dir), { now: () => new Date(2026, 11, 1, 10, 0, 0) });
    const a = (await mgr.snapshotProject(st, p.id, 'x')).name;
    const b = (await mgr.snapshotProject(st, p.id, 'x')).name;
    assert.notEqual(a, b);
    assert.equal((await mgr.listSnapshots(p.id))[0].name, b);
  });

  await t(`${label}: null dirProvider skips with a reason; reparse continues, requireSnapshot aborts untouched`, async () => {
    const st = mk(); const p = await seed(st);
    const mgr = createSnapshotManager(() => Promise.resolve(null));
    assert.equal(await mgr.available(), false);
    const r = await mgr.snapshotProject(st, p.id, 'x');
    assert.equal(r.skipped, true);
    assert.match(r.reason, /tidak tersedia/);
    assert.deepEqual(await mgr.listSnapshots(p.id), []);

    const before = await dump(st);
    await assert.rejects(P.reparseStoredFiles(st, p.id, { snapshots: mgr, requireSnapshot: true }), /Snapshot pengaman gagal/);
    await assert.rejects(P.removeAllFiles(st, p.id, { snapshots: mgr, requireSnapshot: true }), /Snapshot pengaman gagal/);
    assert.equal(await dump(st), before, 'required snapshot missing -> nothing written');

    const res = await P.reparseStoredFiles(st, p.id, { snapshots: mgr });
    assert.equal(res.snapshot.ok, false);
    assert.equal(res.snapshot.skipped, true);
    assert.equal(res.updatedFiles, 2);
    await assertCountersMatch(st, p.id, 'reparse after skipped snapshot');
  });

  await t(`${label}: a failing snapshot write warns and continues, or aborts when required`, async () => {
    const st = mk(); const p = await seed(st);
    const dir = new FakeDir({ failWrite: true });
    const mgr = createSnapshotManager(() => Promise.resolve(dir), { now: clock() });
    const before = await dump(st);
    await assert.rejects(P.removeAllFiles(st, p.id, { snapshots: mgr, requireSnapshot: true }), /QuotaExceededError/);
    assert.equal(await dump(st), before);
    assert.deepEqual(snapNames(dir, p.id), [], 'partial snapshot file removed');
    const res = await P.removeAllFiles(st, p.id, { snapshots: mgr });
    assert.equal(res.snapshot.ok, false);
    assert.match(res.snapshot.error, /QuotaExceededError/);
    assert.equal((await P.listFiles(st, p.id)).length, 0);
  });

  await t(`${label}: reparseStoredFiles and removeAllFiles snapshot before their first write`, async () => {
    for (const run of [
      (s, pid, o) => P.reparseStoredFiles(s, pid, o),
      (s, pid, o) => P.removeAllFiles(s, pid, o)
    ]) {
      const base = mk(); const p = await seed(base);
      const { dir, mgr } = makeMgr();
      const snapBefore = await canonProject(base, p.id);
      const log = [];
      const st = recordingStore(base, log);
      const res = await run(st, p.id, { snapshots: mgr, onSnapshot: e => log.push('snap:' + e.phase) });
      assert.equal(res.snapshot.ok, true);
      const start = log.indexOf('snap:start'), end = log.indexOf('snap:end');
      const firstWrite = log.findIndex(x => x.startsWith('write:'));
      assert.ok(start === 0, 'snapshot starts first: ' + log.join(','));
      assert.ok(end > start && firstWrite > end, 'first write after snapshot end: ' + log.join(','));
      assert.equal(log.slice(start, end).filter(x => x.startsWith('write:')).length, 0, 'snapshot itself writes nothing to the store');
      // The snapshot holds the pre-operation state.
      const [name] = snapNames(dir, p.id);
      const restored = await mgr.restoreSnapshot(base, p.id, name);
      assert.equal(await canonProject(base, restored), snapBefore);
    }
  });

  await t(`${label}: deleteProjectSnapshots removes only that project's snapshot folder`, async () => {
    const st = mk(); const p = await seed(st); const q = await seed(st, 'Tetap');
    const { dir, mgr } = makeMgr();
    await mgr.snapshotProject(st, p.id, 'a');
    await mgr.snapshotProject(st, p.id, 'b');
    await mgr.snapshotProject(st, q.id, 'c');
    await P.deleteProject(st, p.id);
    assert.equal(await mgr.deleteProjectSnapshots(p.id), true);
    assert.equal(snapNames(dir, p.id), null, 'snapshots/<pid> removed');
    assert.equal(snapNames(dir, q.id).length, 1, 'other project kept');
    assert.deepEqual(await mgr.listSnapshots(p.id), []);
    assert.equal(await mgr.deleteProjectSnapshots(p.id), false, 'second delete is a no-op');
    assert.equal(await createSnapshotManager(() => Promise.resolve(null)).deleteProjectSnapshots(q.id), false);
  });
}

console.log(`snapshot tests: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
