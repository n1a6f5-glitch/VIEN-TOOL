// Accessibility gate (F2-G, F3-H): axe finds no serious or critical violation on Beranda, Pengaturan, Impor,
// Editor (with its shortcut help sheet), Cek (with issues and the row panel) and Kamus (all three tabs), and in the
// phone focus sheet at 390 px, in the light and the dark colour scheme, with a project that has files.
// Run: node tests/a11y.mjs (part of npm run smoke).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { waitRoute } from './wait.mjs';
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
const tid = id => `[data-testid="${id}"]`;

async function axe(page) {
  // Let transitions settle so colour-contrast reads final colours.
  await page.waitForTimeout(300);
  const res = await new AxeBuilder({ page }).analyze();
  const bad = res.violations.filter(v => v.impact === 'serious' || v.impact === 'critical');
  assert(!bad.length, bad.map(v => `${v.impact} ${v.id}: ${v.help}\n  ` + v.nodes.slice(0, 4).map(n => n.target.join(' ') + ' — ' + (n.failureSummary || '').replace(/\s+/g, ' ').slice(0, 160)).join('\n  ')).join('\n'));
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
      await axe(pg);
    });
  }

  // A translation that dropped a line break gives Cek an issue to list; a glossary fills Kamus.
  await pg.evaluate(async () => {
    const P = await import('/core/project.js');
    const { ctx, markDataChanged, refreshStats } = await import('/ui/state.js');
    await P.addFile(ctx.store, ctx.proj.id, 'cek.ks', new TextEncoder().encode('*start\n【花子】\n「一[r]一」[l][r]\n「二」[l][r]\n'), { path: 'scenario/cek.ks' });
    const e = (await P.listEntries(ctx.store, ctx.proj.id)).find(x => x.src.includes('一<BR>一'));
    await P.setTranslation(ctx.store, e.id, { tgt: 'Satu satu', status: 'draft' });
    await P.setGlossary(ctx.store, ctx.proj.id, { 花子: 'Hanako', 学校: 'sekolah' });
    markDataChanged();
    await refreshStats();
  });

  await t(`[${colorScheme}] editor with a focused row: no serious/critical axe violations`, async () => {
    await pg.evaluate(() => { location.hash = '#/editor'; });
    await waitRoute(pg, 'editor');
    await pg.locator(`${tid('editor-row')} ${tid('editor-tl')}`).first().focus();
    await pg.locator(tid('editor-context')).first().waitFor();
    await axe(pg);
  });

  await t(`[${colorScheme}] editor shortcut help sheet: no serious/critical axe violations`, async () => {
    await pg.click(tid('editor-help'));
    await pg.waitForSelector(`${tid('editor-help-sheet')}[open] ${tid('keys-general')}`);
    await axe(pg);
    await pg.keyboard.press('Escape');
    await pg.waitForSelector(`${tid('editor-help-sheet')}[open]`, { state: 'detached' });
  });

  await t(`[${colorScheme}] cek with issues and the row panel: no serious/critical axe violations`, async () => {
    await pg.evaluate(() => { location.hash = '#/cek'; });
    await waitRoute(pg, 'cek');
    await pg.locator(tid('qc-issue')).first().click();
    await pg.waitForSelector(`${tid('qc-panel')} ${tid('editor-row')}`);
    await axe(pg);
  });

  for (const tab of ['terms', 'speakers', 'vndb']) {
    await t(`[${colorScheme}] kamus ${tab}: no serious/critical axe violations`, async () => {
      await pg.evaluate(() => { location.hash = '#/kamus'; });
      await waitRoute(pg, 'kamus');
      await pg.click('#kamus-' + tab);
      await pg.waitForSelector(tid({ terms: 'glossary-row', speakers: 'speaker-row', vndb: 'vndb-id' }[tab]));
      await axe(pg);
    });
  }
  await bctx.close();

  await t(`[${colorScheme}] phone focus sheet at 390 px: no serious/critical axe violations`, async () => {
    const phone = await b.newContext({ colorScheme, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    const ph = await phone.newPage();
    await ph.goto(base + '#/beranda');
    await ph.waitForSelector(tid('project-picker'));
    await ph.evaluate(async () => {
      const P = await import('/core/project.js');
      const { ctx } = await import('/ui/state.js');
      await P.addFile(ctx.store, ctx.proj.id, 'a.ks', new TextEncoder().encode('*start\n' + Array.from({ length: 6 }, (_, i) => `「行${i}」[l][r]`).join('\n')), {});
      location.hash = '#/editor';
    });
    await ph.locator(`${tid('editor-row')}[data-gid="2"] ${tid('editor-tl')}`).tap();
    await ph.locator(`${tid('editor-focus')}[open] ${tid('editor-context')}`).first().waitFor();
    await axe(ph);
    await phone.close();
  });
}

await b.close();
srv.close();
console.log(`\na11y tests: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
