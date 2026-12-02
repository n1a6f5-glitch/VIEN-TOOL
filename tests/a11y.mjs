// Accessibility gate for F2-G: axe finds no serious or critical violation on Beranda, Pengaturan and Impor,
// in the light and the dark colour scheme, with a project that has files (so Beranda shows its stats).
// Run: node tests/a11y.mjs (part of npm run smoke).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { AxeBuilder } from '@axe-core/playwright';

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
const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n     ' + String(e.message).split('\n').slice(0, 20).join('\n     ')); } };
const assert = (ok, msg) => { if (!ok) throw new Error(msg); };

async function waitRoute(pg, id) {
  await pg.waitForFunction(r => {
    if (location.hash !== '#/' + r) return false;
    const host = document.querySelector(`.legacy-host[data-route="${r}"]`);
    if (host) return host.querySelector('.container') && host.querySelector('.container').childElementCount > 0;
    return !!document.querySelector('#view .v-page:not([aria-busy])');
  }, id, { timeout: 10000 });
}

const b = await chromium.launch();
for (const colorScheme of ['light', 'dark']) {
  const bctx = await b.newContext({ colorScheme, viewport: { width: 1280, height: 800 } });
  const pg = await bctx.newPage();
  await pg.goto(base + '#/beranda');
  await pg.waitForSelector('[data-testid="project-picker"]');
  await pg.evaluate(async () => {
    const P = await import('/core/project.js');
    const { ctx, render } = await import('/ui/state.js');
    const bytes = new Uint8Array(await (await fetch('/tests/fixtures/sample.ks')).arrayBuffer());
    await P.addFile(ctx.store, ctx.proj.id, 'sample.ks', bytes, { path: 'scenario/sample.ks' });
    await render();
  });
  for (const route of ['beranda', 'pengaturan', 'impor']) {
    await t(`[${colorScheme}] ${route}: no serious/critical axe violations`, async () => {
      await pg.evaluate(r => { location.hash = '#/' + r; }, route);
      await waitRoute(pg, route);
      // Let transitions settle so colour-contrast reads final colours.
      await pg.waitForTimeout(300);
      const res = await new AxeBuilder({ page: pg }).analyze();
      const bad = res.violations.filter(v => v.impact === 'serious' || v.impact === 'critical');
      assert(!bad.length, bad.map(v => `${v.impact} ${v.id}: ${v.help}\n  ` + v.nodes.slice(0, 4).map(n => n.target.join(' ') + ' — ' + (n.failureSummary || '').replace(/\s+/g, ' ').slice(0, 160)).join('\n  ')).join('\n'));
    });
  }
  await bctx.close();
}

await b.close();
srv.close();
console.log(`\na11y tests: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
