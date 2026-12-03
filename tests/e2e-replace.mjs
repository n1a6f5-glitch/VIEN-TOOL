// Browser checks for Find & Replace (ui/ganti/): preview, excluded rows, undo, refused patterns, and a 40,000-row project.
// Run: node tests/e2e-replace.mjs (part of npm run smoke).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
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

let pass = 0, fail = 0;
const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n     ' + String(e.message).split('\n').slice(0, 8).join('\n     ')); } };
const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
const tid = id => `[data-testid="${id}"]`;

const b = await chromium.launch();
const bctx = await b.newContext({ viewport: { width: 1366, height: 800 }, serviceWorkers: 'block' });
const pg = await bctx.newPage();
pg.setDefaultTimeout(15000);
const errors = [];
pg.on('pageerror', e => errors.push(String(e)));

const START = ['kata satu <T1>', 'dua kata<BR>kata', 'tiga kata'];
const seed = () => pg.evaluate(async list => {
  const P = await import('/core/project.js');
  const { ctx, markDataChanged, refreshStats, switchProject } = await import('/ui/state.js');
  const p = await P.createProject(ctx.store, 'Uji', {});
  await P.addFile(ctx.store, p.id, 'a.txt', new TextEncoder().encode('【花子】\n「一」\n【花子】\n「二」\n【花子】\n「三」\n'));
  await P.addFile(ctx.store, p.id, 'b.txt', new TextEncoder().encode('「四」\n'));
  for (const [i, e] of (await P.listEntries(ctx.store, p.id)).entries()) if (list[i]) await ctx.store.put('entries', { ...e, tgt: list[i], status: 'draft' });
  await P.recount(ctx.store, p.id);
  await switchProject(p.id);
  markDataChanged();
  await refreshStats();
}, START);
const texts = () => pg.evaluate(async () => {
  const { ctx } = await import('/ui/state.js');
  return (await ctx.store.where('entries', 'pid', ctx.proj.id)).sort((x, y) => x.gid - y.gid).slice(0, 3).map(e => e.tgt);
});
const open = async () => {
  await pg.keyboard.press('Control+h');
  await pg.waitForSelector(tid('fr-find'));
};
const close = async () => {
  await pg.keyboard.press('Escape');
  await pg.waitForSelector(tid('fr-find'), { state: 'detached' });
};
const info = text => pg.locator(`${tid('fr-info')}:has-text("${text}")`).waitFor();
const rowBox = gid => pg.locator(`${tid('fr-preview-row')}[data-gid="${gid}"] input`);
const same = (a, b2) => assert(JSON.stringify(a) === JSON.stringify(b2), JSON.stringify(a));

await pg.goto(`http://localhost:${srv.address().port}/#/beranda`);
await pg.waitForSelector(tid('home-import'));
await seed();

await t('Ctrl+H: preview, one row left out, replace with a double click, undo; the sheet stays open', async () => {
  await open();
  assert(await pg.evaluate(() => document.activeElement.dataset.testid) === 'fr-find', 'focus');
  await pg.keyboard.type('kata');
  await pg.fill(tid('fr-replace'), 'ucap');
  assert(await pg.locator(tid('fr-apply')).isDisabled(), 'replace before the preview');
  await info('4 kemunculan di 3 baris');
  same(await pg.locator(tid('fr-after')).allTextContents(), ['ucap satu <T1>', 'dua ucap<BR>ucap', 'tiga ucap']);
  await rowBox(3).uncheck();
  await pg.locator(tid('fr-apply')).dblclick();
  await pg.locator(`${tid('fr-result')}:has-text("3 kemunculan di 2 baris")`).waitFor();
  same(await texts(), ['ucap satu <T1>', 'dua ucap<BR>ucap', 'tiga kata']);
  // The preview is read again; the row that was left out is still left out.
  await info('1 kemunculan di 1 baris');
  assert(!await rowBox(3).isChecked() && await pg.locator(tid('fr-apply')).isDisabled(), 'left-out row');
  await pg.locator(`${tid('fr-undo')}:has-text("ucap")`).click();
  await info('4 kemunculan di 3 baris');
  same(await texts(), START);
  assert(!await rowBox(3).isChecked(), 'exclusion lost');
  // A change of the search clears the choices.
  await pg.fill(tid('fr-find'), 'kat');
  await info('4 kemunculan di 3 baris');
  assert(await rowBox(3).isChecked(), 'exclusion kept for another search');
});

await t('bad patterns and tags are refused with a message; nothing can be replaced', async () => {
  const refused = async (find, text, sel) => {
    await pg.fill(tid('fr-find'), find);
    await pg.locator(`${sel}:has-text("${text}")`).waitFor();
    assert(await pg.locator(tid('fr-apply')).isDisabled(), find);
  };
  await pg.check(tid('fr-regex'));
  await refused('(', 'tidak valid', '#fr-find-err');
  for (const p of ['a*', '^', '$']) await refused(p, 'teks kosong', '#fr-find-err');
  await pg.uncheck(tid('fr-regex'));
  await pg.fill(tid('fr-replace'), 'x<BR>');
  await refused('kata', 'tidak boleh', '#fr-replace-err');
  await pg.fill(tid('fr-replace'), 'x');
  await pg.fill(tid('fr-find'), '<T1>');
  await pg.locator('#fr-find-hint:has-text("tidak bisa dicari")').waitFor();
  await info('0 kemunculan');
  same(await texts(), START);
});

await t('the scope can be one file, without changing the editor\'s filter', async () => {
  await pg.fill(tid('fr-find'), 'kata');
  await info('di 3 baris');
  await pg.click(tid('fr-scope'));
  await pg.locator(`${tid('fr-scope-sheet')} [data-node-id^="f:"]`).last().click();
  await pg.locator(`${tid('fr-scope')}:has-text("b.txt")`).waitFor();
  await info('0 kemunculan');
  assert(await pg.evaluate(async () => (await import('/ui/state.js')).S.fid) === '', 'editor scope');
  await close();
});

await t('text typed a moment ago is in the preview', async () => {
  await pg.evaluate(() => { location.hash = '#/editor-baru'; });
  await pg.locator(`[data-gid="1"] ${tid('editor-tl')}`).fill('zebra');
  await open();
  await pg.keyboard.type('zebra');
  await info('1 kemunculan di 1 baris');
  await close();
});

await t('no serious accessibility problems, and it fits a phone', async () => {
  for (const width of [1366, 360]) {
    await pg.setViewportSize({ width, height: 800 });
    await open();
    await pg.keyboard.type('kata');
    await info('baris');
    const bad = (await new AxeBuilder({ page: pg }).include(tid('replace-sheet')).analyze()).violations.filter(v => ['serious', 'critical'].includes(v.impact));
    assert(!bad.length, `${width}: ` + bad.map(v => v.id + ' ' + v.nodes[0].html).join(' | '));
    const over = await pg.evaluate(() => { const el = document.querySelector('[data-testid="replace-sheet"] .v-modal-body'); return el.scrollWidth - el.clientWidth; });
    assert(over <= 0, `${width}: ${over}px too wide`);
    await close();
  }
  await pg.setViewportSize({ width: 1366, height: 800 });
});

await t('40,000 rows: one scan at a time, Batal answers within 200 ms, counts cover every row', async () => {
  await pg.evaluate(() => { location.hash = '#/beranda'; });
  await pg.waitForSelector(tid('home-import'));
  await pg.evaluate(async () => {
    const P = await import('/core/project.js');
    const { ctx, markDataChanged, refreshStats, S, switchProject } = await import('/ui/state.js');
    const p = await P.createProject(ctx.store, 'Besar', {});
    const { file } = await P.addFile(ctx.store, p.id, 'bab/a.txt', new TextEncoder().encode('「一」\n'));
    const [e] = await P.listEntries(ctx.store, p.id);
    for (let i = 0; i < 40000; i += 4000) {
      await ctx.store.putMany('entries', Array.from({ length: 4000 }, (_, k) => ({
        ...e, id: i + k ? `big-${i + k}` : e.id, idx: String(i + k), gid: i + k + 3, fid: file.id, src: '「今日もいい天気ですね。」<T1>', tgt: `Hari ini cerah ya, kata ${i + k}.<T1>`, status: 'draft' })));
    }
    // One more row outside the folder that is searched.
    await P.addFile(ctx.store, p.id, 'b.txt', new TextEncoder().encode('「二」'));
    await P.recount(ctx.store, p.id);
    await switchProject(p.id);
    markDataChanged();
    await refreshStats();
    Object.assign(S, { fid: '', folder: 'bab' });
    // Counts scans that run at the same time, and scans that were cut short.
    const scan = ctx.store.scanEntries;
    window.scans = { now: 0, most: 0, all: 0, cut: 0 };
    ctx.store.scanEntries = async (...a) => {
      const s = window.scans;
      s.all++; s.most = Math.max(s.most, ++s.now);
      try { return await scan.apply(ctx.store, a); } catch (err) { s.cut++; throw err; } finally { s.now--; }
    };
  });
  await open();
  await pg.fill(tid('fr-replace'), 'ucap');
  await pg.fill(tid('fr-find'), 'kat');
  await pg.locator(`${tid('fr-progress')}:has-text("Memindai")`).waitFor();
  await pg.fill(tid('fr-find'), 'kata');
  await pg.waitForFunction(() => window.scans.all === 2 && /Memindai/.test(document.querySelector('[data-testid="fr-progress"]').textContent));
  assert((await pg.textContent(tid('fr-progress'))).includes('/40000 baris'), 'total of the folder: ' + await pg.textContent(tid('fr-progress')));
  assert(await pg.evaluate(() => window.scans.cut) === 1, 'the first scan was not aborted');
  const ms = await pg.evaluate(() => new Promise(done => {
    const btn = document.querySelector('[data-testid="fr-cancel"]');
    // A timer, so the click waits for the page like a real one.
    const due = performance.now() + 50;
    setTimeout(() => {
      new MutationObserver(() => { if (document.querySelector('[data-testid="fr-stopped"]')) done(performance.now() - due); })
        .observe(document.body, { subtree: true, childList: true });
      btn.click();
    }, 50);
  }));
  assert(ms < 200, `Batal took ${Math.round(ms)} ms`);
  await pg.waitForFunction(() => window.scans.now === 0);
  const t0 = Date.now();
  await pg.click(tid('fr-again'));
  await pg.locator(tid('fr-info')).waitFor({ timeout: 60000 });
  console.log(`      scan of 40,000 rows: ${Date.now() - t0 - 500} ms; Batal: ${Math.round(ms)} ms`);
  await info('40000 kemunculan di 40000 baris');
  assert(await pg.locator(tid('fr-preview-row')).count() === 200, 'rows shown');
  assert((await pg.textContent(tid('fr-more'))).includes('39800'), 'rest');
  assert(await pg.evaluate(() => window.scans.most) === 1, 'scans overlapped');
});

await t('no page errors', async () => { assert(!errors.length, errors.join(' | ')); });

await b.close();
srv.close();
console.log(`\ne2e-replace tests: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
