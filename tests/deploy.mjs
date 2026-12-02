// Deploy check: the site works from a sub-path (GitHub Pages /<repo>/) and keeps working OFFLINE after the
// service worker took over: reload, open the project, import a script. (That the precache list covers every
// app file is checked by tests/sw-shell.mjs.) Run: node tests/deploy.mjs (part of npm run smoke).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const root = path.resolve('.');
const BASE = '/some-repo/';
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split('?')[0]);
  if (!u.startsWith(BASE)) { r.writeHead(404); r.end(); return; }
  let p = path.join(root, u.slice(BASE.length));
  if (p.endsWith(path.sep) || u === BASE) p = path.join(p, 'index.html');
  fs.readFile(p, (e, d) => {
    if (e) { r.writeHead(404); r.end(); return; }
    r.writeHead(200, { 'content-type': types[path.extname(p)] || 'application/octet-stream' });
    r.end(d);
  });
}).listen(0);
const tid = id => `[data-testid="${id}"]`;

const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
const pg = await ctx.newPage();
const errs = [];
pg.on('pageerror', e => errs.push(String(e)));
try {
  await pg.goto(`http://localhost:${srv.address().port}${BASE}`);
  await pg.evaluate(async () => { await navigator.serviceWorker.ready; });
  await pg.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 8000 }).catch(() => {});
  await pg.reload();
  await pg.waitForFunction(() => !!navigator.serviceWorker.controller);

  await pg.click(tid('project-picker'));
  await pg.click(tid('ws-open'));
  await pg.fill(tid('ws-new-name'), 'Offline');
  await pg.click(tid('ws-new'));
  await pg.waitForFunction(() => document.querySelector('[data-testid="project-picker"]').textContent.includes('Offline'));

  await ctx.setOffline(true);
  await pg.reload();
  // The header shows "Tanpa proyek" until the workspace has loaded, so wait for the name.
  await pg.waitForFunction(() => /Offline/.test((document.querySelector('[data-testid="project-picker"]') || {}).textContent || ''), null, { timeout: 8000 });
  await pg.evaluate(() => { location.hash = '#/impor'; });
  await pg.setInputFiles(tid('import-file-input'), 'tests/fixtures/sample.ks');
  await pg.waitForFunction(() => /baris dimuat/.test(document.querySelector('[data-testid="toast"]').textContent), null, { timeout: 10000 });
  await pg.evaluate(() => { location.hash = '#/editor'; });
  await pg.waitForSelector(tid('entry-card'));
  console.log('  ok  sub-path + offline reload + import while offline');
  assert.deepEqual(errs, []);
  console.log('DEPLOY OK');
} catch (e) {
  console.log('FAIL  ' + String(e.stack || e));
  process.exitCode = 1;
} finally {
  await b.close();
  srv.close();
}
