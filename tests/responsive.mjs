// Browser checks for F2-E: at 360×800, 768×1024 and 1440×900 no route scrolls the page sideways; on a
// touch screen (pointer: coarse) every visible interactive element in the shell, the old screens and the
// old modals is at least 44px tall; the rail shows labels only from 1200px; the bottom nav and its
// "Lainnya" sheet work below 900px; the header stays one line at 360px.
// Run: node tests/responsive.mjs (part of npm run smoke).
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
const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n     ' + String(e.message).split('\n').slice(0, 12).join('\n     ')); } };
const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
const tid = id => `[data-testid="${id}"]`;

async function waitRoute(pg, id) {
  await pg.waitForFunction(r => {
    if (location.hash !== '#/' + r) return false;
    const host = document.querySelector(`.legacy-host[data-route="${r}"]`);
    if (host) return host.querySelector('.container') && host.querySelector('.container').childElementCount > 0;
    return !!document.querySelector('#view .v-page:not([aria-busy])');
  }, id, { timeout: 10000 });
}

async function go(pg, id) {
  await pg.evaluate(r => { location.hash = '#/' + r; }, id);
  await waitRoute(pg, id);
}

// Files with long paths so the old file tables are as wide as they get in real projects.
async function seed(pg) {
  await pg.evaluate(async () => {
    const P = await import('/core/project.js');
    const { ctx, render } = await import('/ui/state.js');
    const bytes = new Uint8Array(await (await fetch('/tests/fixtures/sample.ks')).arrayBuffer());
    const files = await P.listFiles(ctx.store, ctx.proj.id);
    if (!files.length) {
      await P.addFile(ctx.store, ctx.proj.id, 'sample.ks', bytes, { path: 'scenario/chapter_01_prologue_long_folder_name/sample_scene_with_a_long_name.ks' });
      await P.addFile(ctx.store, ctx.proj.id, 'sample.ks', bytes, { path: 'scenario/b/sample.ks' });
    }
    await render();
  });
}

// Visible interactive elements under `scope` that are shorter than 44px. A checkbox or radio inside a
// <label> is measured by its label, which is what the finger hits.
function shortTargets(scope) {
  const sel = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [tabindex]:not([tabindex="-1"])';
  const out = [];
  for (const root of document.querySelectorAll(scope)) {
    for (const el of root.querySelectorAll(sel)) {
      if (el.disabled && el.closest('.subtabs')) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || !el.getClientRects().length) continue;
      let target = el;
      if ((el.type === 'checkbox' || el.type === 'radio') && el.closest('label')) target = el.closest('label');
      if (el.type === 'file' && el.closest('label')) target = el.closest('label');
      const r = target.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.height < 43.5) {
        const id = el.getAttribute('data-testid') || el.id || el.className || '';
        out.push(`${el.tagName.toLowerCase()}${el.type ? '[' + el.type + ']' : ''} "${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 24)}" ${id} ${Math.round(r.height)}px`);
      }
    }
  }
  return out;
}

const b = await chromium.launch();

for (const viewport of [{ width: 360, height: 800 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }]) {
  const tag = `[${viewport.width}]`;
  const bctx = await b.newContext({ viewport, hasTouch: true, isMobile: viewport.width < 900 });
  const pg = await bctx.newPage();
  const errors = [];
  pg.on('pageerror', e => errors.push(String(e)));
  pg.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await pg.goto(base + '#/impor');
  await pg.waitForSelector(tid('project-picker'));
  await seed(pg);

  await t(`${tag} pointer: coarse is emulated`, async () => {
    assert(await pg.evaluate(() => matchMedia('(pointer: coarse)').matches), 'pointer is not coarse');
  });

  for (const r of ROUTES) {
    await t(`${tag} #/${r.id}: no horizontal page scroll, touch targets ≥ 44px`, async () => {
      await go(pg, r.id);
      const res = await pg.evaluate(fn => {
        const short = new Function('return ' + fn)()('.v-app');
        const main = document.querySelector('#view');
        return { sw: document.documentElement.scrollWidth, iw: window.innerWidth, msw: main.scrollWidth, mcw: main.clientWidth, short };
      }, shortTargets.toString());
      assert(res.sw <= res.iw, `scrollWidth ${res.sw} > innerWidth ${res.iw}`);
      // Wide tables scroll inside their own wrapper, never the whole screen area.
      assert(res.msw <= res.mcw, `#view scrolls sideways: ${res.msw} > ${res.mcw}`);
      assert(!res.short.length, 'short targets:\n' + res.short.join('\n'));
    });
  }

  await t(`${tag} old modals fit the screen and keep 44px targets`, async () => {
    await go(pg, 'editor');
    for (const open of ['workspace', 'find']) {
      try {
        await openAndCheck(open);
      } finally {
        await pg.evaluate(() => document.querySelectorAll('.modal-bg').forEach(m => m.remove()));
      }
    }
    async function openAndCheck(open) {
      await pg.evaluate(async which => {
        const M = await import('/ui/modal.js');
        const P = await import('/core/project.js');
        const { ctx } = await import('/ui/state.js');
        if (which === 'workspace') M.openWorkspaceModal();
        else M.openFindReplaceModal(await P.listFiles(ctx.store, ctx.proj.id));
      }, open);
      await pg.waitForSelector('.modal-bg .modal-card');
      const res = await pg.evaluate(fn => {
        const card = document.querySelector('.modal-bg .modal-card').getBoundingClientRect();
        const short = new Function('return ' + fn)()('.modal-bg');
        return { left: card.left, right: card.right, iw: window.innerWidth, sw: document.documentElement.scrollWidth, short };
      }, shortTargets.toString());
      assert(res.left >= 0 && res.right <= res.iw && res.sw <= res.iw, `${open} modal overflows: ` + JSON.stringify(res));
      assert(!res.short.length, `${open} short targets:\n` + res.short.join('\n'));
    }
  });

  if (viewport.width < 900) {
    await t(`${tag} bottom nav: five routes + Lainnya, which opens a sheet that navigates`, async () => {
      assert(await pg.locator('.v-rail').count() === 0, 'rail shown below 900px');
      assert(await pg.locator('.v-bottom-nav .v-nav-item').count() === 6, 'bottom nav items');
      const pad = await pg.evaluate(() => getComputedStyle(document.querySelector('.v-bottom-nav')).paddingBottom);
      assert(pad !== '', 'no padding');
      await pg.click(tid('nav-more'));
      await pg.waitForSelector(`${tid('more-sheet')}[open]`);
      await pg.click(tid('nav-arsip'));
      await waitRoute(pg, 'arsip');
      await pg.waitForSelector(`${tid('more-sheet')}[open]`, { state: 'detached' });
      assert(await pg.locator(tid('nav-more')).getAttribute('aria-current') === 'page', 'Lainnya not marked for a route it holds');
    });
  } else {
    await t(`${tag} rail present with labels at this width`, async () => {
      assert(await pg.locator('.v-bottom-nav').count() === 0, 'bottom nav shown');
      assert(await pg.locator('.v-rail').count() === 1, 'rail missing');
      assert(await pg.locator('.v-rail .v-nav-label').first().isVisible(), 'labels hidden at 1440');
    });
  }

  if (viewport.width === 360) {
    await t(`${tag} header stays one line; pill is short and Log fits`, async () => {
      await go(pg, 'beranda');
      const res = await pg.evaluate(() => {
        const head = document.querySelector('.v-header').getBoundingClientRect();
        const log = document.querySelector('[data-testid="log-open"]').getBoundingClientRect();
        const pill = document.querySelector('[data-testid="progress-pill"]');
        const shown = [...pill.children].filter(e => e.getAttribute('aria-hidden') === 'true').filter(e => e.getClientRects().length).map(e => e.textContent.trim());
        return { h: head.height, logRight: log.right, iw: window.innerWidth, shown, label: pill.textContent };
      });
      assert(res.h <= 57, 'header height ' + res.h);
      assert(res.logRight <= res.iw, 'Log button off screen');
      assert(res.shown.length === 1 && /^\d+%$/.test(res.shown[0]), 'pill not shortened: ' + JSON.stringify(res.shown));
      assert(/Progres proyek/.test(res.label), 'full label lost for screen readers');
    });
  }

  await t(`${tag} no console/page errors`, async () => {
    assert(!errors.length, errors.join(' | '));
  });
  await bctx.close();
}

await t('rail: icons only at 900–1199px, labels from 1200px, labels stay for screen readers', async () => {
  const bctx = await b.newContext({ viewport: { width: 1000, height: 800 } });
  const pg = await bctx.newPage();
  await pg.goto(base + '#/beranda');
  await pg.waitForSelector('.v-rail');
  const narrow = await pg.evaluate(() => ({
    w: document.querySelector('.v-rail').getBoundingClientRect().width,
    visible: document.querySelector('.v-rail .v-nav-label').getBoundingClientRect().width > 2,
    text: document.querySelector('[data-testid="nav-beranda"]').textContent.trim()
  }));
  assert(!narrow.visible, 'labels visible at 1000px');
  assert(narrow.text === 'Beranda', 'accessible name lost: ' + narrow.text);
  await pg.setViewportSize({ width: 1300, height: 800 });
  await pg.waitForFunction(() => document.querySelector('.v-rail .v-nav-label').getBoundingClientRect().width > 2);
  const wide = await pg.evaluate(() => document.querySelector('.v-rail').getBoundingClientRect().width);
  assert(wide > narrow.w, `rail did not widen: ${narrow.w} → ${wide}`);
  await bctx.close();
});

await b.close();
srv.close();
console.log(`\nresponsive tests: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
