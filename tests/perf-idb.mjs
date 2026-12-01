// Browser measurement on real IndexedDB (headless Chromium): addFile on synthetic 50,000- and 100,000-entry
// Kirikiri scripts, and applyBatch with 20,000 lines. Not part of `npm test`; run with `npm run perf:idb`.
// Reports wall time and peak main-thread JS heap (CDP Performance.getMetrics, sampled every 50 ms; samples can
// only be taken when the page answers, so a long synchronous stretch may hide a short spike; parsing in the
// engine worker is not included in this heap figure). Exits 1 on any error or when an operation exceeds its limit.
//
// Limits = 1.5x the slower of two measured runs of this branch (Windows 11, Chromium headless, 2026-12-01):
//   addFile 50k: 7,788 / 7,938 ms -> 11,900 ms; addFile 100k: 16,678 / 17,108 ms -> 25,700 ms;
//   applyBatch 20k: 10,992 / 11,182 ms -> 16,800 ms. Heap peaks: 35 / 60 / 75-80 MB.
// The same script against main (3.2.8, before F1) measured 8,125-8,173 / 18,225-18,284 / 11,438-11,661 ms,
// so the atomic-batch rewrite is not slower. The original 5 s target is not met by either version: the cost
// is the IndexedDB write itself (one 50k-entry putMany ~7.1 s vs ~1.2 s parse); speeding that up is a
// separate task. These are regression gates against today's numbers, not a performance goal.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const LIMITS = { add50k: 11900, add100k: 25700, apply20k: 16800 };
const DB = 'vien-perf';
const root = path.resolve('.');
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, r) => {
  let p = path.join(root, decodeURIComponent(q.url.split('?')[0]));
  if (p.endsWith(path.sep) || p.endsWith('/')) p = path.join(p, 'index.html');
  fs.readFile(p, (e, d) => {
    if (e) { r.writeHead(404); r.end(); return; }
    r.writeHead(200, { 'content-type': types[path.extname(p)] || 'application/octet-stream' });
    r.end(d);
  });
}).listen(0);

const b = await chromium.launch();
const pg = await (await b.newContext()).newPage();
const cdp = await pg.context().newCDPSession(pg);
await cdp.send('Performance.enable');
const errors = [];
pg.on('pageerror', e => errors.push(String(e)));

const MB = n => (n / (1024 * 1024)).toFixed(1);
const heapNow = async () => (await cdp.send('Performance.getMetrics')).metrics.find(m => m.name === 'JSHeapUsedSize').value;

// Runs `fn` in the page while sampling the JS heap; returns { ms, base, peak, after, result }.
async function measure(fn, arg) {
  await cdp.send('HeapProfiler.collectGarbage');
  const base = await heapNow();
  let peak = base, sampling = true;
  const sampler = (async () => {
    while (sampling) {
      try { peak = Math.max(peak, await heapNow()); } catch { /* page busy or closing */ }
      await new Promise(r => setTimeout(r, 50));
    }
  })();
  let out;
  try { out = await pg.evaluate(fn, arg); } finally { sampling = false; await sampler; }
  peak = Math.max(peak, await heapNow());
  await cdp.send('HeapProfiler.collectGarbage');
  return { ms: out.ms, result: out.result, base, peak, after: await heapNow() };
}

const rows = [];
let failed = false;
const record = (label, limit, m, check) => {
  const slow = m.ms > limit;
  if (slow || !check.ok) failed = true;
  rows.push({ label, ms: m.ms, base: m.base, peak: m.peak, after: m.after, note: [slow ? `> ${limit} ms` : '', check.ok ? '' : check.msg].filter(Boolean).join('; ') });
};

try {
  await pg.goto(`http://localhost:${srv.address().port}/`);
  await pg.waitForSelector('[data-testid="nav-extract"]');
  await pg.evaluate(async db => {
    await new Promise(r => { const q = indexedDB.deleteDatabase(db); q.onsuccess = q.onerror = q.onblocked = () => r(); });
    const { createStore } = await import('./core/db.js');
    window.__P = await import('./core/project.js');
    window.__st = await createStore(db);
    if (!window.indexedDB || !(await window.__st.all('projects'))) throw new Error('IndexedDB not available');
    // Alternating narration / named lines, the common Kirikiri shape: one entry per text line.
    window.__ks = n => {
      const parts = [];
      for (let i = 0; i < n; i++) parts.push((i % 2 ? '#ユウ\n' : '') + `これはテスト用の台詞、番号${i}です。[l][r]\n`);
      return new TextEncoder().encode(parts.join(''));
    };
  }, DB);

  for (const n of [50000, 100000]) {
    const m = await measure(async n => {
      const P = window.__P, st = window.__st;
      const bytes = window.__ks(n);
      const p = await P.createProject(st, 'perf ' + n);
      window.__pid = p.id;
      const t0 = performance.now();
      await P.addFile(st, p.id, `perf-${n}.ks`, bytes);
      const ms = performance.now() - t0;
      const s = await P.stats(st, p.id);
      return { ms, result: { total: s.total, stored: (await st.where('entries', 'pid', p.id)).length } };
    }, n);
    record(`addFile ${n.toLocaleString('id-ID')} entri`, n === 50000 ? LIMITS.add50k : LIMITS.add100k, m, { ok: m.result.total === n && m.result.stored === n, msg: `entri ${m.result.stored}/${n}` });
  }

  // applyBatch on the 100k project: translate the first 20,000 todo lines in one batch.
  const m = await measure(async () => {
    const P = window.__P, st = window.__st, pid = window.__pid;
    const b = await P.exportBatch(st, pid, { count: 20000, onlyStatus: 'todo', tagless: false });
    const text = b.rawText.split('\n').map(l => l.replace(/^(\d+\. (?:\([^)]*\)|\[[^\]]*\]) ).*$/, (_, head) => `${head}Ini terjemahan uji.`)).join('\n');
    const t0 = performance.now();
    const r = await P.applyBatch(st, pid, text);
    const ms = performance.now() - t0;
    const s = await P.stats(st, pid);
    return { ms, result: { lines: b.count, applied: typeof r === 'number' ? r : (r && (r.applied ?? r.count ?? r.updated)), draft: s.draft, done: s.done, flag: s.flag } };
  });
  const changed = m.result.draft + m.result.done + m.result.flag;
  record('applyBatch 20.000 baris', LIMITS.apply20k, m, { ok: m.result.lines === 20000 && changed === 20000, msg: `baris ${m.result.lines}, berubah ${changed}` });
} catch (e) {
  failed = true;
  errors.push(String(e && e.stack ? e.stack : e));
} finally {
  try { await pg.evaluate(db => new Promise(r => { const q = indexedDB.deleteDatabase(db); q.onsuccess = q.onerror = q.onblocked = () => r(); }), DB); } catch { /* browser gone */ }
  await b.close();
  srv.close();
}

console.log('operasi                      waktu (ms)  heap awal  heap puncak  heap akhir  (MB)');
for (const r of rows) {
  console.log(`${r.label.padEnd(28)} ${r.ms.toFixed(0).padStart(10)} ${MB(r.base).padStart(10)} ${MB(r.peak).padStart(12)} ${MB(r.after).padStart(11)}${r.note ? '  ← ' + r.note : ''}`);
}
for (const e of errors) console.log('ERROR ' + e);
console.log(failed || errors.length ? 'PERF-IDB GAGAL (lihat batas di kepala skrip)' : 'PERF-IDB OK');
if (failed || errors.length) process.exit(1);
