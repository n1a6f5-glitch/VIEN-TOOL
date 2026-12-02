// Browser checks for the app shell (ui/shell/): every hash route renders without console errors, the
// browser Back button returns to the previous screen, the old vien.tool/vien.subtab keys migrate to a
// route once, render() redraws only the old screen's container (header and nav nodes stay the same, also
// after saving a line in the old editor, and overlapping renders never double the screen), one toast
// region, and the legacy variables follow the colour scheme. Run: node tests/shell.mjs (part of npm run smoke).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { ROUTES } from '../ui/router.js';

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

// A route is drawn when its old screen filled the host, or a new screen rendered its content.
async function waitRoute(pg, id) {
  await pg.waitForFunction(r => {
    const host = document.querySelector(`.legacy-host[data-route="${r}"]`);
    if (host) return host.querySelector('.container') && host.querySelector('.container').childElementCount > 0;
    return !!document.querySelector('#view .v-page');
  }, id, { timeout: 10000 });
}

const b = await chromium.launch();

for (const viewport of [{ width: 390, height: 800 }, { width: 1280, height: 800 }]) {
  const tag = `[${viewport.width}]`;
  const bctx = await b.newContext({ viewport });
  const pg = await bctx.newPage();
  const errors = [];
  pg.on('pageerror', e => errors.push(String(e)));
  pg.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await pg.goto(base);
  await pg.waitForSelector(tid('project-picker'));

  await t(`${tag} every route renders from its hash`, async () => {
    for (const r of ROUTES) {
      await pg.evaluate(id => { location.hash = '#/' + id; }, r.id);
      await waitRoute(pg, r.id);
    }
  });

  await t(`${tag} browser Back returns to the previous route`, async () => {
    await pg.evaluate(() => { location.hash = '#/impor'; });
    await waitRoute(pg, 'impor');
    await pg.evaluate(() => { location.hash = '#/build'; });
    await waitRoute(pg, 'build');
    await pg.goBack();
    await waitRoute(pg, 'impor');
    assert(await pg.evaluate(() => location.hash) === '#/impor', 'hash after Back');
  });

  await t(`${tag} nav items are links to their routes and mark the current one`, async () => {
    const cur = pg.locator(tid('nav-beranda'));
    assert(await cur.getAttribute('href') === '#/beranda', 'href');
    await pg.evaluate(() => { location.hash = '#/editor'; });
    await waitRoute(pg, 'editor');
    assert(await pg.locator(tid('nav-editor')).getAttribute('aria-current') === 'page', 'aria-current');
  });

  await t(`${tag} old sub-tab buttons stay in the DOM but hidden`, async () => {
    for (const id of ['subtab-batch', 'subtab-glossary', 'subtab-editor']) {
      const el = pg.locator(tid(id));
      assert(await el.count() === 1, id + ' missing');
      assert(!(await el.isVisible()), id + ' visible');
    }
  });

  await t(`${tag} render() keeps header/nav nodes and overlapping renders draw one screen`, async () => {
    await pg.evaluate(() => { location.hash = '#/impor'; });
    await waitRoute(pg, 'impor');
    const res = await pg.evaluate(async () => {
      const header = document.querySelector('.v-header');
      const nav = document.querySelector('.v-rail, .v-bottom-nav');
      const before = document.querySelector('.legacy-host .container');
      const m = await import('/ui/state.js');
      await Promise.all([m.render(), m.render(), m.render()]);
      return {
        header: header === document.querySelector('.v-header'),
        nav: nav === document.querySelector('.v-rail, .v-bottom-nav'),
        fresh: before !== document.querySelector('.legacy-host .container'),
        containers: document.querySelectorAll('.legacy-host .container').length,
        inputs: document.querySelectorAll('[data-testid="import-file-input"]').length
      };
    });
    assert(res.header && res.nav, 'shell nodes were recreated: ' + JSON.stringify(res));
    assert(res.fresh, 'render() should draw a fresh container');
    assert(res.containers === 1 && res.inputs === 1, 'screen doubled: ' + JSON.stringify(res));
  });

  await t(`${tag} saving a line in the old editor keeps rail/header/bottom nav nodes; the pill follows the store`, async () => {
    await pg.evaluate(async () => {
      const P = await import('/core/project.js');
      const { ctx } = await import('/ui/state.js');
      const bytes = new Uint8Array(await (await fetch('/tests/fixtures/sample.ks')).arrayBuffer());
      await P.addFile(ctx.store, ctx.proj.id, 'sample.ks', bytes, { path: 'scenario/sample.ks' });
      location.hash = '#/editor';
    });
    await pg.waitForSelector(tid('entry-card'));
    // Keep the nodes on window so the check compares the very same objects after the save.
    const pillBefore = await pg.evaluate(() => {
      window.__shellNodes = {
        header: document.querySelector('.v-header'),
        nav: document.querySelector('.v-rail, .v-bottom-nav'),
        pill: document.querySelector('[data-testid="progress-pill"]')
      };
      return window.__shellNodes.pill.textContent;
    });
    const card = pg.locator(tid('entry-card')).first();
    await card.locator(tid('entry-tgt')).fill('Selamat pagi');
    await card.locator(tid('entry-done')).click();
    await pg.waitForFunction(b => document.querySelector('[data-testid="progress-pill"]').textContent !== b, pillBefore);
    const res = await pg.evaluate(async () => {
      const n = window.__shellNodes;
      const { appStore } = await import('/ui/store.js');
      return {
        header: n.header === document.querySelector('.v-header'),
        nav: n.nav === document.querySelector('.v-rail, .v-bottom-nav') && n.nav.isConnected,
        navKind: n.nav.className,
        pill: n.pill === document.querySelector('[data-testid="progress-pill"]'),
        storeDone: appStore.get().stats.done,
        pillText: n.pill.textContent
      };
    });
    assert(res.header && res.nav && res.pill, 'shell nodes were recreated: ' + JSON.stringify(res));
    assert(res.navKind.includes(viewport.width >= 900 ? 'v-rail' : 'v-bottom-nav'), 'nav kind: ' + res.navKind);
    assert(res.storeDone === 1 && res.pillText.includes('1/'), 'pill not from store: ' + JSON.stringify(res));
  });

  await t(`${tag} exactly one toast region; old toast() shows there`, async () => {
    assert(await pg.locator(tid('toast')).count() === 1, 'toast count');
    await pg.evaluate(async () => (await import('/ui/dom.js')).toast('Uji toast'));
    await pg.waitForFunction(() => document.querySelector('[data-testid="toast"]').textContent.trim() === 'Uji toast');
  });

  await t(`${tag} Log sheet shows the log; an [ERR] line marks the Log button until opened`, async () => {
    await pg.evaluate(async () => (await import('/ui/dom.js')).logOut('[ERR] uji galat'));
    await pg.waitForSelector('.v-log-dot');
    await pg.click(tid('log-open'));
    await pg.waitForFunction(() => /uji galat/.test((document.querySelector('[data-testid="log-body"]') || {}).textContent || ''));
    await pg.keyboard.press('Escape');
    await pg.waitForSelector('.v-log-dot', { state: 'detached' });
  });

  await t(`${tag} a toast shows above an open Sheet (top layer)`, async () => {
    await pg.click(tid('log-open'));
    await pg.waitForSelector(`${tid('log-sheet')}[open]`);
    await pg.evaluate(async () => (await import('/ui/dom.js')).toast('Di atas sheet'));
    await pg.waitForFunction(() => document.querySelector('[data-testid="toast"]').textContent.trim() === 'Di atas sheet');
    // Wait out the fade-in, then hit-test the toast's centre: the topmost element must be the toast itself.
    await pg.waitForFunction(() => getComputedStyle(document.querySelector('#toast')).opacity === '1');
    const hit = await pg.evaluate(() => {
      const el = document.querySelector('[data-testid="toast"]');
      const r = el.getBoundingClientRect();
      // The toast ignores pointer events (clicks pass through it), which also hides it from hit-testing;
      // turn them on for the probe so the check measures stacking only.
      el.style.pointerEvents = 'auto';
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      el.style.pointerEvents = '';
      return { onTop: !!top && el.contains(top), top: top ? top.outerHTML.slice(0, 80) : null, w: r.width };
    });
    assert(hit.w > 0 && hit.onTop, 'toast is covered by ' + hit.top);
    await pg.keyboard.press('Escape');
    await pg.waitForSelector(`${tid('log-sheet')}[open]`, { state: 'detached' });
  });

  await t(`${tag} no console/page errors`, async () => {
    assert(!errors.length, errors.join(' | '));
  });
  await bctx.close();
}

await t('old vien.tool/vien.subtab migrate to a route once', async () => {
  const bctx = await b.newContext();
  const pg = await bctx.newPage();
  await pg.goto(base + '#/impor');
  await pg.waitForSelector(tid('project-picker'));
  await pg.evaluate(() => {
    localStorage.removeItem('vien.routeMigrated');
    localStorage.removeItem('vien.route');
    localStorage.setItem('vien.tool', 'translate');
    localStorage.setItem('vien.subtab', 'glossary');
  });
  await pg.goto(base);
  await waitRoute(pg, 'kamus');
  assert(await pg.evaluate(() => location.hash) === '#/kamus', 'migrated route');
  await pg.evaluate(() => localStorage.setItem('vien.tool', 'repack'));
  await pg.goto(base);
  await waitRoute(pg, 'kamus');
  assert(await pg.evaluate(() => location.hash) === '#/kamus', 'second load uses the last route, not the old keys');
  await bctx.close();
});

await t('legacy variables follow the colour scheme', async () => {
  const bg = {};
  for (const colorScheme of ['light', 'dark']) {
    const bctx = await b.newContext({ colorScheme });
    const pg = await bctx.newPage();
    await pg.goto(base + '#/impor');
    await waitRoute(pg, 'impor');
    bg[colorScheme] = await pg.evaluate(() => [getComputedStyle(document.body).backgroundColor, getComputedStyle(document.documentElement).getPropertyValue('--v-bg').trim()]);
    await bctx.close();
  }
  assert(bg.light[0] !== bg.dark[0], 'body background is the same in both schemes: ' + JSON.stringify(bg));
  assert(bg.light[0] === 'rgb(243, 239, 231)', 'light body uses --v-bg: ' + bg.light[0]);
});

await b.close();
srv.close();
console.log(`\nshell tests: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
