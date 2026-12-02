// Screenshots of the real app for manual review: every route x 3 widths x light/dark, with a small sample
// project so Beranda and the Editor have content. Output goes to docs/design/shots/ (gitignored).
// Dev-only (not part of npm test): npm run shots
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { ROUTES } from '../ui/router.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'docs/design/shots');
const MODES = [['terang', 'light'], ['gelap', 'dark']];
const SIZES = [[360, 800], [768, 1024], [1440, 900]];

const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, r) => {
  let p = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]));
  if (p.endsWith(path.sep) || p.endsWith('/')) p = path.join(p, 'index.html');
  fs.readFile(p, (e, d) => {
    if (e) { r.writeHead(404); r.end(); return; }
    r.writeHead(200, { 'content-type': types[path.extname(p)] || 'application/octet-stream' });
    r.end(d);
  });
}).listen(0);
const base = `http://localhost:${srv.address().port}/`;

async function waitRoute(pg, id) {
  await pg.waitForFunction(r => {
    if (location.hash !== '#/' + r) return false;
    const host = document.querySelector(`.legacy-host[data-route="${r}"]`);
    if (host) return host.querySelector('.container') && host.querySelector('.container').childElementCount > 0;
    return !!document.querySelector('#view .v-page:not([aria-busy])');
  }, id, { timeout: 15000 });
}

async function seed(pg) {
  await pg.evaluate(async () => {
    const P = await import('/core/project.js');
    const { ctx, render } = await import('/ui/state.js');
    const bytes = new Uint8Array(await (await fetch('/tests/fixtures/sample.ks')).arrayBuffer());
    await P.addFile(ctx.store, ctx.proj.id, 'sample.ks', bytes, { path: 'scenario/prolog/sample.ks' });
    await P.addFile(ctx.store, ctx.proj.id, 'sample.ks', bytes, { path: 'scenario/bab1/sample.ks' });
    const entries = await P.listEntries(ctx.store, ctx.proj.id, {});
    await P.setTranslation(ctx.store, entries[0].id, { tgt: 'Selamat pagi.', status: 'done' });
    await P.setTranslation(ctx.store, entries[1].id, { tgt: 'Hari ini cerah, ya.', status: 'draft' });
    await render();
  });
}

fs.mkdirSync(OUT, { recursive: true });
for (const f of fs.readdirSync(OUT)) if (f.endsWith('.png')) fs.unlinkSync(path.join(OUT, f));
const browser = await chromium.launch();
let n = 0;
try {
  for (const [mode, colorScheme] of MODES) {
    for (const [width, height] of SIZES) {
      const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme });
      const pg = await ctx.newPage();
      const errors = [];
      pg.on('pageerror', e => errors.push(String(e)));
      pg.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
      await pg.goto(base + '#/beranda');
      await pg.waitForSelector('[data-testid="project-picker"]');
      await seed(pg);
      for (const r of ROUTES) {
        await pg.evaluate(id => { location.hash = '#/' + id; }, r.id);
        await waitRoute(pg, r.id);
        await pg.waitForTimeout(250);
        await pg.screenshot({ path: path.join(OUT, `${r.id}-${width}-${mode}.png`), fullPage: true });
        n++;
      }
      if (errors.length) throw new Error(`console errors (${mode}, ${width}px): ${errors.join('; ')}`);
      await ctx.close();
    }
  }
  console.log(`${n} screenshots in ${path.relative(ROOT, OUT)}`);
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await browser.close();
  srv.close();
}
