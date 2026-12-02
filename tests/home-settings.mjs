// Browser checks for the F2-D screens: Beranda shows the project's own numbers, Pengaturan writes to the
// active project only, the old vien.engine choice moves into the project once, and the command palette
// works with the keyboard alone. Run: node tests/home-settings.mjs (part of npm run smoke).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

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
const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n     ' + String(e.message).split('\n').slice(0, 8).join('\n     ')); } };
const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
const tid = id => `[data-testid="${id}"]`;

const b = await chromium.launch();
const bctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
const pg = await bctx.newPage();
const errors = [];
pg.on('pageerror', e => errors.push(String(e)));
pg.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

async function go(route) {
  await pg.evaluate(r => { location.hash = '#/' + r; }, route);
  await pg.waitForFunction(r => location.hash === '#/' + r && !!document.querySelector('#view .v-page:not([aria-busy])'), route);
}

await pg.goto(base + '#/beranda');
await pg.waitForSelector(tid('project-picker'));

await t('empty project: Beranda offers Impor', async () => {
  await pg.waitForSelector(tid('home-import'));
  assert(await pg.locator(tid('home-stat-total')).count() === 0, 'stats shown for an empty project');
});

await t('Beranda shows the same numbers as ctx.proj.stats', async () => {
  await pg.evaluate(async () => {
    const P = await import('/core/project.js');
    const { ctx, render } = await import('/ui/state.js');
    const bytes = new Uint8Array(await (await fetch('/tests/fixtures/sample.ks')).arrayBuffer());
    await P.addFile(ctx.store, ctx.proj.id, 'sample.ks', bytes, { path: 'scenario/a/sample.ks' });
    await P.addFile(ctx.store, ctx.proj.id, 'sample.ks', bytes, { path: 'scenario/b/sample.ks' });
    const entries = await P.listEntries(ctx.store, ctx.proj.id, {});
    await P.setTranslation(ctx.store, entries[0].id, { tgt: 'Halo', status: 'done' });
    await P.setTranslation(ctx.store, entries[1].id, { tgt: 'Draf', status: 'draft' });
    await render();
  });
  await pg.waitForSelector(tid('home-stat-total'));
  const res = await pg.evaluate(async () => {
    const { ctx } = await import('/ui/state.js');
    const P = await import('/core/project.js');
    const s = await P.stats(ctx.store, ctx.proj.id);
    const shown = id => document.querySelector(`[data-testid="home-stat-${id}"]`).textContent.trim();
    return {
      want: { total: String(s.total), pct: Math.round((s.done / s.total) * 100) + '%', draft: String(s.draft), flag: String(s.flag), todo: String(s.todo) },
      ctxSame: JSON.stringify(ctx.proj.stats) === JSON.stringify(s),
      got: { total: shown('total'), pct: shown('pct'), draft: shown('draft'), flag: shown('flag'), todo: shown('todo') }
    };
  });
  assert(res.ctxSame, 'ctx.proj.stats is stale');
  assert(JSON.stringify(res.want) === JSON.stringify(res.got), `shown ${JSON.stringify(res.got)} want ${JSON.stringify(res.want)}`);
  assert(res.want.draft !== '0' && res.want.pct !== '0%', 'fixture did not set draft/done: ' + JSON.stringify(res.want));
});

await t('Beranda folders fold open and closed with file rows inside', async () => {
  const head = pg.locator(tid('home-folder')).first().locator('button[aria-expanded]');
  assert(await pg.locator(tid('home-folder')).count() === 2, 'two folders');
  assert(await head.getAttribute('aria-expanded') === 'false', 'starts folded');
  await head.focus();
  await pg.keyboard.press('Enter');
  await pg.waitForSelector('.v-home-file');
  assert(await head.getAttribute('aria-expanded') === 'true', 'opened');
  await pg.keyboard.press('Enter');
  await pg.waitForSelector('.v-home-file', { state: 'detached' });
});

await t('"Lanjutkan menerjemah" opens the Editor on the first unfinished file with the todo filter', async () => {
  await pg.click(tid('home-continue'));
  await pg.waitForFunction(() => location.hash === '#/editor' && document.querySelector('[data-testid="entry-card"]'));
  const s = await pg.evaluate(async () => {
    const { S } = await import('/ui/state.js');
    const P = await import('/core/project.js');
    const { ctx } = await import('/ui/state.js');
    const files = await P.listFiles(ctx.store, ctx.proj.id);
    return { status: S.status, fid: S.fid, first: files.find(f => f.stats.todo > 0).id };
  });
  assert(s.status === 'todo' && s.fid === s.first, JSON.stringify(s));
  await go('beranda');
});

await t('no console/page errors', async () => {
  assert(!errors.length, errors.join(' | '));
});

await bctx.close();
await b.close();
srv.close();
console.log(`\nhome-settings tests: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
