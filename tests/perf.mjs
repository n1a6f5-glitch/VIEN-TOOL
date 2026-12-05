// Browser performance benchmark & regression gate on a 22,024-entry project across 100 .scn files (5 MB blobs).
// Verifies: (1) route switch <= 100ms on 1x CPU and <= 300ms on 4x CPU throttle, (2) bounded DOM card count,
// (3) O(1) single-card status toggle & progress pill update, (4) jump to #gid on 22,024 entries.
// Heavy, so not part of npm run smoke: npm run perf:ui
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { waitAsync } from './wait.mjs';

const root = path.resolve('.');
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, r) => {
  let p = path.join(root, decodeURIComponent(q.url.split('?')[0]));
  if (p.endsWith(path.sep) || q.url === '/') p = path.join(root, 'index.html');
  fs.readFile(p, (e, d) => {
    if (e) { r.writeHead(404); r.end(); }
    else { r.writeHead(200, { 'content-type': types[path.extname(p)] || 'application/octet-stream' }); r.end(d); }
  });
}).listen(0);

const port = srv.address().port;
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
const pg = await ctx.newPage();
const errs = [];
pg.on('pageerror', e => errs.push(String(e)));

await pg.goto(`http://localhost:${port}/#/impor`);
await pg.waitForSelector('[data-testid="project-picker"]');

const seedMs = await pg.evaluate(async () => {
  const t0 = performance.now();
  const { uid } = await import('./core/db.js');
  const P = await import('./core/project.js');
  // The app's own store (DB "vien"), so the reload below opens this project.
  const st = (await import('./ui/state.js')).ctx.store;
  const proj = await P.createProject(st, 'Senren Banka 22024');
  localStorage.setItem('vien.pid', proj.id);

  const files = [], blobs = [], entries = [];
  const pStats = { total: 0, todo: 0, draft: 0, done: 0, flag: 0 };
  let gid = 1;
  const dummyBytes = new Uint8Array(50000); // 50 KB per .scn file = 5 MB total binary payload

  for (let f = 0; f < 100; f++) {
    const fid = uid();
    const count = f < 24 ? 221 : 220; // 24*221 + 76*220 = 22,024 entries
    const fStats = { total: count, todo: 0, draft: 0, done: 0, flag: 0 };
    const relPath = `scn/ch${String(Math.floor(f / 10)).padStart(2, '0')}/scene_${String(f).padStart(3, '0')}.scn`;
    for (let i = 0; i < count; i++) {
      const stName = gid % 3 === 0 ? 'done' : gid % 5 === 0 ? 'draft' : gid % 17 === 0 ? 'flag' : 'todo';
      fStats[stName]++;
      pStats[stName]++;
      pStats.total++;
      entries.push({
        id: uid(), pid: proj.id, fid, idx: String(i), gid: gid++,
        name: i % 2 === 0 ? '芳乃' : 'Narasi',
        src: '「おはようございます！今日もいい天気ですね。」<T1>',
        tgt: stName === 'todo' ? '' : 'Selamat pagi! Hari ini cuacanya cerah sekali ya.<T1>',
        tgtName: stName === 'todo' ? '' : (i % 2 === 0 ? 'Yoshino' : ''),
        status: stName, kind: i % 2 === 0 ? 'D' : 'N'
      });
    }
    blobs.push({ id: fid, pid: proj.id, bytes: dummyBytes, tagStore: {} });
    files.push({
      id: fid, pid: proj.id, name: `scene_${String(f).padStart(3, '0')}.scn`, path: relPath,
      size: dummyBytes.length, kind: 'scn', meta: { mdf: false, strategy: 'shape-a' },
      order: f + 1, entryCount: count, stats: fStats, logStatus: 'ok',
      importLog: { entries: [{ t: 1.2, level: 'info', step: 'entries', msg: `${count} entri` }], status: 'ok' }
    });
  }
  proj.nextGid = gid;
  proj.nextOrder = 101;
  proj.stats = pStats;
  await st.put('projects', proj);
  await st.putMany('blobs', blobs);
  await st.putMany('files', files);
  for (let i = 0; i < entries.length; i += 2500) {
    await st.putMany('entries', entries.slice(i, i + 2500));
  }
  return Math.round(performance.now() - t0);
});
console.log(`  ok  seeded 22,024 entries across 100 .scn files (5 MB blobs) in ${seedMs} ms`);

await pg.goto(`http://localhost:${port}/#/editor`);
await pg.reload();
await pg.waitForSelector('[data-testid="editor-row"]');

const cardCount = await pg.$$eval('[data-testid="editor-row"]', els => els.length);
assert.ok(cardCount > 0 && cardCount <= 50, `Expected <= 50 cards in DOM, got ${cardCount}`);
console.log(`  ok  Edit DOM bounded to ${cardCount} cards (out of 22,024 entries)`);

// Cek is left out: it scans the whole project when opened.
const ROUTES = ['batch', 'kamus', 'impor', 'build', 'arsip', 'editor'];

async function measureAllRoutes() {
  const res = {};
  for (const route of ROUTES) {
    res[route] = await pg.evaluate(async r => {
      const t0 = performance.now();
      location.hash = '#/' + r;
      const drawn = () => {
        const host = document.querySelector(`.legacy-host[data-route="${r}"]`);
        const own = { editor: '[data-testid="editor-row"] textarea', kamus: '[data-testid="kamus"]' }[r];
        if (own) return !!document.querySelector(own);
        if (!host) return false;
        const c = host.querySelector('.container');
        return c && c.childElementCount > 0;
      };
      while (!drawn()) await new Promise(ok => setTimeout(ok, 2));
      await new Promise(ok => requestAnimationFrame(ok));
      return Math.round(performance.now() - t0);
    }, route);
  }
  return res;
}

// The first visit builds the search index in the background, and its reads delay opening the editor again (about 400 ms
// here). Route switches are timed after that; F3-H measures the build itself.
await waitAsync(pg, async () => {
  const { currentIndex } = await import('/ui/editor/search-cache.js');
  const { ctx: app } = await import('/ui/state.js');
  return !!currentIndex(app.proj.id);
}, null, { timeout: 60000 });
const desktopMs = await measureAllRoutes();
console.log('  ok  1x CPU route switch (ms):', JSON.stringify(desktopMs));
for (const [route, ms] of Object.entries(desktopMs)) {
  assert.ok(ms <= 100, `1x CPU route switch for ${route} took ${ms}ms (> 100ms limit)`);
}

// Single-card status toggle on 22,024 entries; the pill reads the store that refreshStats() fills.
const toggleMs = await pg.evaluate(async () => {
  const pill = document.querySelector('[data-testid="progress-pill"]');
  const before = pill.textContent;
  const btn = document.querySelector('[data-testid="editor-row"][data-gid="3"] [data-testid="editor-done"]');
  const t0 = performance.now();
  btn.click();
  while (pill.textContent === before) await new Promise(r => setTimeout(r, 2));
  return Math.round(performance.now() - t0);
});
console.log(`  ok  single-card status toggle + progress pill update: ${toggleMs} ms`);
assert.ok(toggleMs <= 100, `Single-card toggle took ${toggleMs}ms`);

// Jump to #15000 on 22,024 entries.
await pg.fill('[data-testid="editor-gid"]', '15000');
await pg.click('[data-testid="editor-go-gid"]');
await pg.waitForSelector('[data-testid="editor-row"][data-gid="15000"]');
console.log('  ok  jump to #15000 on 22,024 entries');

// 4x CPU throttling benchmark
const cdp = await ctx.newCDPSession(pg);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
const throttledMs = await measureAllRoutes();
console.log('  ok  4x CPU throttle route switch (ms):', JSON.stringify(throttledMs));
for (const [route, ms] of Object.entries(throttledMs)) {
  assert.ok(ms <= 300, `4x CPU route switch for ${route} took ${ms}ms (> 300ms limit)`);
}

assert.deepEqual(errs, [], 'No page errors during perf benchmark');
await b.close();
srv.close();
console.log('PERF OK');
