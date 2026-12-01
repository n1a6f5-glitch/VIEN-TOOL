// Memory benchmark for backup v3: ~200 MB synthetic project (40 × 5 MB random blobs + 200k entries) is backed up
// and restored into a fresh memory store. Run with: npm run perf:backup (needs --expose-gc). Not part of npm test.
//
// rss is sampled every 5 ms; each phase starts from a gc()'d baseline. "retained" is what is still referenced
// after the phase and another gc() (the output Blob for backup, the restored project for restore).
//   backup : peak − baseline must stay ≤ BACKUP_LIMIT × output size (output itself is ~1×).
//   restore: a memory store must keep the whole restored project (≈1.8× output: blobs + entry objects), so
//            the bound is on the transient overhead peak − retained ≤ RESTORE_LIMIT × output size.
// Measured 2026-12-01, Windows 11, Node 26, output 206.5 MB (5 runs):
//   backup  delta 257 MB = 1.24–1.25× (retained 235–236 MB)
//   restore delta 373–467 MB, retained 371–455 MB, transient 0.01–0.10×
// The first version (all entries loaded and NDJSON built whole before deflate) measured backup delta 2.43×.
import { randomFillSync } from 'node:crypto';
import { createMemoryStore, uid } from '../core/db.js';
import * as B from '../core/backup.js';

if (typeof globalThis.gc !== 'function') { console.error('Run with node --expose-gc'); process.exit(2); }

const FILES = 40, BLOB_MB = 5, ENTRIES = 200_000;
const BACKUP_LIMIT = 1.4;
const RESTORE_LIMIT = 0.25;
const MB = 1024 * 1024;
const fmt = b => (b / MB).toFixed(1) + ' MB';

function sampler() {
  let peak = 0;
  const take = () => { const r = process.memoryUsage().rss; if (r > peak) peak = r; };
  const timer = setInterval(take, 5);
  return { take, stop() { clearInterval(timer); take(); return peak; } };
}

async function baseline() {
  for (let i = 0; i < 3; i++) { globalThis.gc(); await new Promise(r => setTimeout(r, 20)); }
  return process.memoryUsage().rss;
}

async function phase(name, fn) {
  const base = await baseline();
  const s = sampler();
  const out = await fn(s.take);
  const peak = s.stop();
  const retained = (await baseline()) - base; // still referenced after the phase (e.g. the output itself)
  return { name, base, peak, delta: peak - base, retained, out };
}

async function buildProject() {
  const st = createMemoryStore(), pid = uid();
  const files = [];
  for (let i = 0; i < FILES; i++) {
    const fid = uid();
    files.push({ id: fid, pid, name: `f${i}.ks`, path: `scn/f${i}.ks`, size: BLOB_MB * MB, kind: 'ks', meta: {}, order: i, entryCount: ENTRIES / FILES, stats: {} });
    const bytes = new Uint8Array(BLOB_MB * MB); randomFillSync(bytes);
    await st.put('blobs', { id: fid, pid, bytes, tagStore: { 1: '[p]' } });
  }
  await st.putMany('files', files);
  for (let i = 0; i < ENTRIES; i += 5000) {
    const chunk = [];
    for (let j = i; j < i + 5000; j++) {
      chunk.push({ id: uid(), pid, fid: files[j % FILES].id, idx: j, gid: j + 1, name: j % 3 ? '太郎' : '', src: `「これはテスト行 ${j} です」<T1>`, tgt: j % 2 ? `Ini baris uji ${j}<T1>` : '', tgtName: j % 3 ? 'Taro' : '', status: j % 2 ? 'draft' : 'todo', kind: 'D' });
    }
    await st.putMany('entries', chunk);
  }
  await st.put('projects', { id: pid, name: 'Perf', settings: {}, glossary: {}, stats: {}, nextGid: ENTRIES + 1, nextOrder: FILES, schemaVersion: 2, updatedAt: Date.now() });
  return { st, pid };
}

const { st, pid } = await buildProject();
const backup = await phase('backup', () => B.exportProject(st, pid));
const blob = backup.out;
const size = blob.size;
let dst = null;
const restore = await phase('restore', async () => {
  dst = createMemoryStore();
  const np = await B.importProject(dst, blob);
  return (await dst.queryEntries(np, { limit: 1 })).total;
});
if (restore.out !== ENTRIES) { console.error(`restore lost entries: ${restore.out}/${ENTRIES}`); process.exit(1); }

console.log(`output size: ${fmt(size)}`);
const checks = [
  [backup, backup.delta, BACKUP_LIMIT, 'delta'],
  [restore, restore.delta - restore.retained, RESTORE_LIMIT, 'transient']
];
let ok = true;
for (const [ph, v, limit, what] of checks) {
  const ratio = v / size, pass = ratio <= limit;
  ok = ok && pass;
  console.log(`${ph.name.padEnd(8)} baseline ${fmt(ph.base)}  peak ${fmt(ph.peak)}  delta ${fmt(ph.delta)}  retained ${fmt(ph.retained)}  ${what} ${(ratio).toFixed(2)}× output (limit ${limit}×) ${pass ? 'ok' : 'FAIL'}`);
}
process.exit(ok ? 0 : 1);
