// Performance gate for F3 on a synthetic 40,000-entry project written straight into IndexedDB (200 files × 200).
// Measures: opening the Editor and building its search index, frame gaps (requestAnimationFrame) while the list
// scrolls top to bottom in fixed steps, DOM nodes under the list, a text search (UI with the index, and the
// database path), a full Cek run, Cek "Perbaiki semua", Find & Replace on every row and its undo (with the size
// of the undo record), and a speaker rename on every other row and its undo.
// Gates: p95 frame < 50 ms in every scroll pass and list DOM < 400 nodes (the F3 phase gate; the owner's target is
// p95 < 16 ms). Everything else is reported, with limits loose enough to catch only a collapse.
// Measured 2026-12-05, Windows 11 laptop, headless Chromium, 1280×800, 60 Hz:
//   scroll p95 29.8 / 44.2 / 29.6 ms (top→bottom jumps / one screen per frame / 40 px per frame), p50 ≈ 16.7 ms;
//   list DOM 295 nodes; index built 4.2 s after opening; search 0.3 s with the index (incl. 250 ms debounce),
//   3.4 s on the database; Cek 13.8 s on screen (qcRun 9.8 s); Perbaiki semua 800 rows 3.6 s;
//   replace 40,000 rows 11.2 s, undo 13.1 s, undo record 5.6 MB; rename 20,000 speakers 17.1 s, undo 16.5 s, 2.8 MB.
// The whole run takes about 3 minutes.
// Run: npm run smoke:perf (heavy, so not part of npm run smoke or CI).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const N = 40000, FILES = 200;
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
const base = `http://localhost:${srv.address().port}/`;

let pass = 0, fail = 0;
const report = {};
const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n     ' + String(e.message).split('\n').slice(0, 8).join('\n     ')); } };
const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
const tid = id => `[data-testid="${id}"]`;
const note = (key, value) => { report[key] = value; console.log(`      ${key}: ${typeof value === 'object' ? JSON.stringify(value) : value}`); };

const b = await chromium.launch();
const bctx = await b.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
const pg = await bctx.newPage();
const errors = [];
pg.on('pageerror', e => errors.push(String(e)));

// Time in the page from the call until fn() is true, polled every 2 ms (rAF would wait for paint).
const until = (fn, arg, timeout = 120000) => pg.evaluate(async ([src, a, limit]) => {
  const check = new Function('a', 'return (' + src + ')(a)');
  const t0 = performance.now();
  while (!(await check(a))) {
    if (performance.now() - t0 > limit) throw new Error('timeout: ' + src);
    await new Promise(r => setTimeout(r, 2));
  }
  return Math.round(performance.now() - t0);
}, [fn.toString(), arg, timeout]);

// The newest undo record of the project, as stored: item count and its size as JSON (UTF-8 bytes, an estimate of
// what IndexedDB keeps; structured clone is close to it for plain strings).
const newestHistory = () => pg.evaluate(async () => {
  const { ctx } = await import('/ui/state.js');
  const list = (await ctx.store.where('history', 'pid', ctx.proj.id)).sort((x, y) => (y.ts || 0) - (x.ts || 0) || String(y.id).localeCompare(String(x.id)));
  const h = list[0];
  return h ? { label: h.label, items: (h.items || []).length, bytes: new Blob([JSON.stringify(h)]).size } : null;
});

await pg.goto(base + '#/beranda');
await pg.waitForSelector(tid('project-picker'));

// The one helper that builds the project: 200 real .ks scripts go through addFile (Cek, rename and the glossary
// re-read them), then the translations are written straight to the app's store and recount fills the counters.
// Every row is translated (so Find & Replace touches all 40,000); every 50th lost its <BR> (Cek has 800 issues to fix);
// every other row is spoken by 芳乃 (the rename touches 20,000).
const seedMs = await pg.evaluate(async ([n, files]) => {
  const t0 = performance.now();
  const P = await import('/core/project.js');
  const { ctx } = await import('/ui/state.js');
  const st = ctx.store;
  const p = await P.createProject(st, 'Perf 40000', {});
  const per = n / files;
  const lines = ['*start'];
  for (let i = 0; i < per; i++) lines.push((i % 2 ? '' : '[name text="芳乃"]') + '「おはようございます！[r]今日もいい天気ですね。」[l][r]');
  const bytes = new TextEncoder().encode(lines.join('\n') + '\n');
  for (let f = 0; f < files; f++) {
    const name = `scene_${String(f).padStart(3, '0')}.ks`;
    await P.addFile(st, p.id, name, bytes, { path: `scenario/ch${String(Math.floor(f / 20)).padStart(2, '0')}/${name}` });
  }
  const all = await st.where('entries', 'pid', p.id);
  if (all.length !== n) throw new Error('entries: ' + all.length);
  for (const e of all) {
    const lost = e.gid % 50 === 0;
    e.tgt = 'Selamat pagi!' + (lost ? ' ' : '<BR>') + `Hari ini cerah sekali ya, baris ${e.gid}.`;
    e.status = lost ? 'draft' : e.gid % 3 === 0 ? 'done' : 'draft';
  }
  for (let i = 0; i < all.length; i += 5000) await st.putMany('entries', all.slice(i, i + 5000));
  await P.recount(st, p.id);
  localStorage.setItem('vien.pid', p.id);
  return Math.round(performance.now() - t0);
}, [N, FILES]);
note('seed (ms)', seedMs);

await t('Editor opens on 40,000 rows; the search index is built in the background', async () => {
  await pg.evaluate(() => { location.hash = '#/editor'; });
  const t0 = Date.now();
  await pg.reload();
  await pg.waitForSelector(tid('editor-row'));
  note('editor open after reload (ms)', Date.now() - t0);
  const ms = await until(async () => {
    const { currentIndex } = await import('/ui/editor/search-cache.js');
    const { ctx } = await import('/ui/state.js');
    return !!currentIndex(ctx.proj.id);
  });
  note('search index ready after open (ms)', ms);
  assert(ms < 60000, 'index took ' + ms + ' ms');
});

// Scrolls the list by `step` px each frame, from `start` (a fraction of its height) for `frames` frames or, without
// `frames`, until the end. Returns frame gaps, and the most DOM nodes and drawn rows seen under the list.
const scroll = opts => pg.evaluate(async ({ start, step, frames }) => {
  const list = document.querySelector('[data-testid="editor-list"]');
  list.scrollTop = list.scrollHeight * start;
  await new Promise(r => setTimeout(r, 500));
  const px = step === 'screen' ? list.clientHeight : step;
  const gaps = [];
  let nodes = 0, rows = 0, last = performance.now(), i = 0;
  while (frames ? i < frames : list.scrollTop + list.clientHeight < list.scrollHeight - 1) {
    list.scrollTop += px;
    await new Promise(r => requestAnimationFrame(r));
    const now = performance.now();
    gaps.push(now - last);
    last = now;
    if (++i % 10 === 0) {
      nodes = Math.max(nodes, list.querySelectorAll('*').length);
      rows = Math.max(rows, list.querySelectorAll('[data-testid="editor-row"]').length);
    }
  }
  gaps.sort((x, y) => x - y);
  const q = f => Math.round(gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * f))] * 10) / 10;
  return { frames: gaps.length, p50: q(0.5), p95: q(0.95), max: q(1), nodes, rows };
}, opts);

await t('scrolling 40,000 rows: p95 frame < 50 ms, list DOM < 400 nodes', async () => {
  const height = await pg.$eval(tid('editor-list'), el => el.scrollHeight);
  // Top to bottom in 1,500 equal steps: each frame jumps past the whole window, so rows rarely finish loading.
  const jump = await scroll({ start: 0, step: Math.ceil(height / 1500) });
  note('scroll top→bottom, 1,500 equal steps (frame ms, nodes, rows)', jump);
  // One screen per frame from the middle: every frame draws a fresh window of real rows.
  const screen = await scroll({ start: 0.5, step: 'screen', frames: 600 });
  note('scroll one screen per frame, 600 frames (frame ms, nodes, rows)', screen);
  // 40 px per frame, as a wheel or a flick moves.
  const wheel = await scroll({ start: 0.25, step: 40, frames: 600 });
  note('scroll 40 px per frame, 600 frames (frame ms, nodes, rows)', wheel);
  assert(screen.rows > 0 && wheel.rows > 0, 'no rows were drawn');
  for (const r of [jump, screen, wheel]) assert(r.p95 < 50, `p95 ${r.p95} ms`);
  const nodes = Math.max(jump.nodes, screen.nodes, wheel.nodes);
  note('list DOM nodes, most seen', nodes);
  assert(nodes < 400, `list nodes ${nodes}`);
});

await t('text search on 40,000 rows: with the index (UI) and on the database', async () => {
  // "baris 1234" matches gid 1234 and 12340–12349: 11 rows.
  await pg.fill(tid('editor-search'), 'baris 1234');
  const ui = await until(() => /^11 /.test(document.querySelector('[data-testid="editor-count"]').textContent));
  note('search via index, UI incl. 250 ms debounce (ms)', ui);
  const db = await pg.evaluate(async () => {
    const { searchEntryIds } = await import('/core/search.js');
    const { ctx } = await import('/ui/state.js');
    const t0 = performance.now();
    const r = await searchEntryIds(ctx.store, ctx.proj.id, { q: 'baris 1234' });
    return { ms: Math.round(performance.now() - t0), total: r.total };
  });
  note('search on the database, searchEntryIds (ms)', db.ms);
  assert(db.total === 11, 'database search found ' + db.total);
  assert(ui < 5000 && db.ms < 30000, `search ${ui} / ${db.ms} ms`);
  await pg.fill(tid('editor-search'), '');
  await pg.waitForFunction(() => /^40000 /.test(document.querySelector('[data-testid="editor-count"]').textContent));
});

await t('Cek on 40,000 rows, then "Perbaiki semua" for the 800 line break issues', async () => {
  const run = await pg.evaluate(async () => {
    const t0 = performance.now();
    location.hash = '#/cek';
    const count = () => document.querySelector('[data-testid="qc-group-br"] [data-testid="qc-count"]');
    while (!count() || count().textContent === '–' || document.querySelector('[data-testid="qc-progress"]')) await new Promise(r => setTimeout(r, 5));
    return { ms: Math.round(performance.now() - t0), tag: +count().textContent };
  });
  note('Cek full run via the screen (ms)', run.ms);
  assert(run.tag === 800, 'line break issues: ' + run.tag);
  const direct = await pg.evaluate(async () => {
    const P = await import('/core/project.js');
    const { ctx } = await import('/ui/state.js');
    const t0 = performance.now();
    const r = await P.qcRun(ctx.store, ctx.proj.id);
    return { ms: Math.round(performance.now() - t0), rows: r.length };
  });
  note('qcRun direct (ms)', direct.ms);
  await pg.click(`${tid('qc-group-br')}`);
  await pg.click(tid('qc-fix-all'));
  const fix = await until(() => document.querySelector('[data-testid="qc-group-br"] [data-testid="qc-count"]').textContent === '0');
  note('Perbaiki semua, 800 rows, until the count is 0 (ms)', fix);
  note('undo record of Perbaiki semua', await newestHistory());
  assert(run.ms < 120000 && fix < 60000, `Cek ${run.ms} ms, fix ${fix} ms`);
});

await t('Find & Replace on all 40,000 rows through the sheet, then Urungkan', async () => {
  await pg.evaluate(() => { location.hash = '#/editor'; });
  await pg.waitForSelector(tid('editor-row'));
  await pg.keyboard.press('Control+h');
  await pg.waitForSelector(tid('fr-find'));
  await pg.fill(tid('fr-replace'), 'Halo');
  await pg.fill(tid('fr-find'), 'Selamat');
  const preview = await until(() => (document.querySelector('[data-testid="fr-info"]') || {}).textContent === '40000 kemunculan di 40000 baris');
  note('replace preview of 40,000 rows incl. debounce (ms)', preview);
  await pg.click(tid('fr-apply'));
  const apply = await until(() => document.querySelector('[data-testid="fr-result"]').textContent.includes('40000 baris'));
  note('replace 40,000 rows (ms)', apply);
  const h = await newestHistory();
  note('undo record of the replace', h);
  assert(h.items === 40000, 'history items ' + h.items);
  await pg.click(tid('fr-undo'));
  const undo = await until(() => document.querySelector('[data-testid="toast"]').textContent.includes('40000 baris dikembalikan'));
  const back = await pg.evaluate(async () => {
    const { ctx } = await import('/ui/state.js');
    const es = await ctx.store.where('entries', 'pid', ctx.proj.id);
    return es.filter(e => e.tgt.startsWith('Selamat')).length;
  });
  note('undo of the replace (ms)', undo);
  assert(back === 40000, 'rows restored: ' + back);
  assert(apply < 120000 && undo < 120000, `replace ${apply} ms, undo ${undo} ms`);
  await pg.keyboard.press('Escape');
  await pg.waitForSelector(tid('fr-find'), { state: 'detached' });
});

await t('speaker rename on 20,000 of 40,000 rows (renameSpeakerGlobally), then its undo', async () => {
  const r = await pg.evaluate(async () => {
    const P = await import('/core/project.js');
    const { ctx, markDataChanged } = await import('/ui/state.js');
    const pid = ctx.proj.id;
    let t0 = performance.now();
    const n = await P.renameSpeakerGlobally(ctx.store, pid, '芳乃', 'Yoshino');
    const rename = Math.round(performance.now() - t0);
    markDataChanged();
    const list = (await ctx.store.where('history', 'pid', pid)).sort((x, y) => (y.ts || 0) - (x.ts || 0) || String(y.id).localeCompare(String(x.id)));
    const h = list[0];
    const rec = { label: h.label, items: (h.items || []).length, bytes: new Blob([JSON.stringify(h)]).size };
    t0 = performance.now();
    const back = await P.undoApply(ctx.store, pid);
    const undo = Math.round(performance.now() - t0);
    markDataChanged();
    const left = (await ctx.store.where('entries', 'pid', pid)).filter(e => e.tgtName === 'Yoshino').length;
    return { n, rename, rec, undo, back, left };
  });
  note('rename speaker, rows changed', r.n);
  note('rename speaker (ms)', r.rename);
  note('undo record of the rename', r.rec);
  note('undo of the rename (ms)', r.undo);
  assert(r.n === 20000 && r.left === 0, JSON.stringify(r));
  assert(r.rename < 60000 && r.undo < 60000, `rename ${r.rename} ms, undo ${r.undo} ms`);
});

await t('no page errors', async () => { assert(!errors.length, errors.join(' | ')); });

await b.close();
srv.close();
console.log('\n' + JSON.stringify(report, null, 2));
console.log(`\ne2e-perf tests: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
