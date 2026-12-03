// Browser checks for the F2-D screens: Beranda shows the project's own numbers, Pengaturan writes to the
// active project only, the old vien.engine choice moves into the project once, and the command palette
// works with the keyboard alone. Run: node tests/home-settings.mjs (part of npm run smoke).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { waitAsync } from './wait.mjs';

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
  const pill = await pg.locator(tid('progress-pill')).textContent();
  assert(pill.includes(`/${res.want.total} baris`), 'header pill is stale: ' + pill);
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

const projectSettings = () => pg.evaluate(async () => {
  const P = await import('/core/project.js');
  const { ctx } = await import('/ui/state.js');
  const list = await P.listProjects(ctx.store);
  return Object.fromEntries(list.map(p => [p.name, { ...p.settings, active: p.id === ctx.proj.id }]));
});

await t('changing the target language in Pengaturan writes the active project only', async () => {
  await pg.evaluate(async () => {
    const P = await import('/core/project.js');
    const { ctx } = await import('/ui/state.js');
    await P.createProject(ctx.store, 'Proyek Lain', { promptLang: 'id', qcPromptLang: 'id' });
  });
  await go('pengaturan');
  const before = await projectSettings();
  const active = Object.keys(before).find(k => before[k].active);
  const next = before[active].promptLang === 'en' ? 'id' : 'en';
  await pg.selectOption(`select${tid('settings-lang')}`, next);
  await waitAsync(pg, async n => {
    const { ctx } = await import('/ui/state.js');
    const P = await import('/core/project.js');
    const rec = await ctx.store.get('projects', ctx.proj.id);
    return rec.settings.promptLang === n && rec.settings.qcPromptLang === n && (await P.listProjects(ctx.store)).length === 2;
  }, next);
  const after = await projectSettings();
  assert(after['Proyek Lain'].promptLang === 'id' && after['Proyek Lain'].qcPromptLang === 'id', 'other project changed: ' + JSON.stringify(after));
  assert(await pg.evaluate(async () => (await import('/ui/state.js')).S.lang) === next, 'S.lang does not follow the project');
});

await t('Pengaturan saves each change at once and says "Tersimpan"', async () => {
  await go('pengaturan');
  for (const sec of ['project', 'translate', 'wrap', 'import', 'display', 'storage', 'about']) {
    assert(await pg.locator(tid(`settings-${sec}-section`)).count() === 1, sec + ' section missing');
  }
  await pg.selectOption(`select${tid('settings-wrap-sep')}`, 'custom');
  await pg.waitForSelector(tid('settings-saved') + ':has-text("Tersimpan")');
  await pg.fill(`input${tid('settings-wrap-sep-custom')}`, '[n]\\n');
  await pg.locator(`input${tid('settings-wrap-sep-custom')}`).press('Tab');
  await pg.fill(`input${tid('settings-batch-size')}`, '5');
  await pg.locator(`input${tid('settings-batch-size')}`).press('Tab');
  await pg.selectOption(`select${tid('settings-engine')}`, 'artemis');
  await waitAsync(pg, async () => {
    const { ctx } = await import('/ui/state.js');
    const s = (await ctx.store.get('projects', ctx.proj.id)).settings;
    return s.wrapSep === 'custom' && s.wrapSepCustom === '[n]\\n' && s.batchSize === 10 && s.txtHint === 'artemis';
  });
  assert(await pg.evaluate(async () => (await import('/ui/state.js')).getEnginePrefs().txtHint) === 'artemis', 'getEnginePrefs');
});

await t('Pengaturan: a value being typed survives the redraw after an earlier change was saved', async () => {
  await pg.selectOption(`select${tid('settings-quote')}`, 'ascii');
  await pg.waitForSelector(tid('settings-saved') + ':has-text("Tersimpan")');
  const size = pg.locator(`input${tid('settings-batch-size')}`);
  await size.fill('120');
  // The notice disappears after a while, which draws the screen again.
  await pg.waitForFunction(x => !(document.querySelector(x) || {}).textContent?.includes('Tersimpan'), tid('settings-saved'));
  assert(await size.inputValue() === '120', 'typed value replaced by ' + await size.inputValue());
  await size.press('Tab');
  await waitAsync(pg, async () => {
    const { ctx } = await import('/ui/state.js');
    return (await ctx.store.get('projects', ctx.proj.id)).settings.batchSize === 120;
  });
});

await t('Pengaturan: rename shows in the header; theme, density and script size apply to the page', async () => {
  await pg.fill(`input${tid('settings-name')}`, 'Novel Uji');
  await pg.locator(`input${tid('settings-name')}`).press('Tab');
  await pg.waitForFunction(() => document.querySelector('[data-testid="project-picker"]').textContent.includes('Novel Uji'));
  await pg.selectOption(`select${tid('settings-theme')}`, 'dark');
  await pg.selectOption(`select${tid('settings-density')}`, 'compact');
  await pg.selectOption(`select${tid('settings-script-size')}`, '20');
  const r = await pg.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    density: document.documentElement.dataset.density,
    size: getComputedStyle(document.documentElement).getPropertyValue('--v-fs-script').trim(),
    ls: [localStorage.getItem('vien.theme'), localStorage.getItem('vien.density'), localStorage.getItem('vien.scriptSize')]
  }));
  assert(r.theme === 'dark' && r.density === 'compact' && r.size === '20px', JSON.stringify(r));
  await pg.reload();
  await pg.waitForSelector(tid('settings-theme'));
  assert(await pg.evaluate(() => document.documentElement.dataset.theme) === 'dark', 'theme not restored after reload');
  await pg.selectOption(`select${tid('settings-theme')}`, 'auto');
  assert(await pg.evaluate(() => document.documentElement.hasAttribute('data-theme')) === false, 'auto keeps data-theme');
});

await t('Pengaturan: delete asks first and then opens the remaining project', async () => {
  await go('pengaturan');
  await pg.click(tid('settings-delete'));
  await pg.waitForSelector(`${tid('settings-delete-dialog')}[open]`);
  await pg.click(tid('settings-delete-confirm'));
  await pg.waitForFunction(() => document.querySelector('[data-testid="project-picker"]').textContent.includes('Proyek Lain'));
  // The picker updates before Pengaturan has redrawn for the remaining project, so wait for the button
  // state instead of reading it once.
  await pg.waitForSelector(`${tid('settings-delete')}:disabled`, { timeout: 5000 })
    .catch(() => { throw new Error('the only project can be deleted'); });
});

await t('command palette works with the keyboard only', async () => {
  await go('beranda');
  await pg.locator('body').focus();
  // The input must already have focus the moment the dialog is open, or the first keys are lost.
  const paletteOpen = async () => {
    await pg.waitForSelector(`${tid('palette')}[open]`);
    const focused = await pg.evaluate(() => document.activeElement && document.activeElement.dataset.testid);
    assert(focused === 'palette-input', 'input not focused on open: ' + focused);
  };
  const paletteClosed = () => pg.waitForSelector(`${tid('palette')}[open]`, { state: 'detached' });

  // Navigate: Ctrl+K, type, Enter.
  await pg.keyboard.press('Control+K');
  await paletteOpen();
  await pg.keyboard.type('buka build');
  assert(await pg.locator(tid('palette-item')).count() === 1, 'filter');
  await pg.keyboard.press('Enter');
  await paletteClosed();
  await pg.waitForFunction(() => location.hash === '#/build');

  // Arrow keys move the active option (wrapping) and Enter runs it.
  await pg.keyboard.press('Control+K');
  await paletteOpen();
  await pg.keyboard.type('tema');
  const ids = await pg.locator(tid('palette-item')).evaluateAll(els => els.map(e => e.dataset.command));
  assert(JSON.stringify(ids) === JSON.stringify(['theme-light', 'theme-dark', 'theme-auto']), JSON.stringify(ids));
  await pg.keyboard.press('ArrowUp');
  await pg.keyboard.press('ArrowUp');
  const sel = await pg.evaluate(() => {
    const input = document.querySelector('[data-testid="palette-input"]');
    return document.getElementById(input.getAttribute('aria-activedescendant')).dataset.command;
  });
  assert(sel === 'theme-dark', 'active after ArrowUp ×2: ' + sel);
  await pg.keyboard.press('Enter');
  await paletteClosed();
  await pg.waitForFunction(() => document.documentElement.dataset.theme === 'dark');

  // Esc closes without running anything.
  await pg.keyboard.press('Control+K');
  await paletteOpen();
  await pg.keyboard.press('Escape');
  await paletteClosed();

  // Open the Log from the palette.
  await pg.keyboard.press('Control+K');
  await paletteOpen();
  await pg.keyboard.type('log');
  await pg.keyboard.press('Enter');
  await pg.waitForSelector(`${tid('log-sheet')}[open]`);
  await pg.keyboard.press('Escape');
  await pg.waitForSelector(`${tid('log-sheet')}[open]`, { state: 'detached' });
  await pg.evaluate(async () => (await import('/ui/shell/display.js')).setDisplayPref('theme', 'auto'));
});

await t('palette runs Fix All Tags and opens Find & Replace on the active project', async () => {
  await pg.keyboard.press('Control+K');
  await pg.waitForSelector(`${tid('palette')}[open]`);
  await pg.keyboard.type('fix all tags');
  await pg.keyboard.press('Enter');
  await pg.waitForFunction(() => /Tag diperbaiki di \d+ baris/.test(document.querySelector('[data-testid="toast"]').textContent));
  await pg.keyboard.press('Control+K');
  await pg.waitForSelector(`${tid('palette')}[open]`);
  await pg.keyboard.type('find');
  await pg.keyboard.press('Enter');
  await pg.waitForSelector(`${tid('replace-sheet')}[open]`);
  await pg.keyboard.press('Escape');
  await pg.waitForSelector(`${tid('replace-sheet')}[open]`, { state: 'detached' });
});

await t('no console/page errors', async () => {
  assert(!errors.length, errors.join(' | '));
});

await bctx.close();

await t('old vien.engine moves into the active project once', async () => {
  const c = await b.newContext();
  const p2 = await c.newPage();
  await p2.goto(base + '#/impor');
  await p2.waitForSelector(tid('project-picker'));
  await p2.evaluate(() => {
    localStorage.removeItem('vien.prefsMigrated');
    localStorage.setItem('vien.engine', 'kirikiri');
  });
  await p2.reload();
  await p2.waitForSelector(tid('project-picker'));
  const read = () => p2.evaluate(async () => {
    const { ctx, getEnginePrefs } = await import('/ui/state.js');
    const rec = await ctx.store.get('projects', ctx.proj.id);
    return { stored: rec.settings.txtHint, used: getEnginePrefs().txtHint, flag: localStorage.getItem('vien.prefsMigrated'), old: localStorage.getItem('vien.engine') };
  });
  const first = await read();
  assert(first.stored === 'kirikiri' && first.used === 'kirikiri' && first.flag === '1' && first.old === 'kirikiri', JSON.stringify(first));
  await p2.evaluate(async () => (await import('/ui/state.js')).saveProjectSettings({ txtHint: 'auto' }));
  await p2.reload();
  await p2.waitForSelector(tid('project-picker'));
  const second = await read();
  assert(second.stored === 'auto' && second.used === 'auto', 'migrated again: ' + JSON.stringify(second));
  await c.close();
});

await b.close();
srv.close();
console.log(`\nhome-settings tests: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
