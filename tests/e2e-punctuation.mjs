// Browser checks for the punctuation cleanup in the Find & Replace sheet (ui/ganti/): opened from the palette and from
// Cek, preview with per-rule counts, one row left out, undo, accessibility, a phone width, and a 40,000-row project.
// Run: node tests/e2e-punctuation.mjs (part of npm run smoke).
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

const START = ['Satu。<T1>dua、 tiga・・・', 'Ｈａｌｏ！<BR>ya　ya', 'ジョン・スミス datang。'];
const seed = () => pg.evaluate(async list => {
  const P = await import('/core/project.js');
  const { ctx, markDataChanged, refreshStats, switchProject } = await import('/ui/state.js');
  const p = await P.createProject(ctx.store, 'Uji', {});
  await P.addFile(ctx.store, p.id, 'a.txt', new TextEncoder().encode('【花子】\n「一」\n【花子】\n「二」\n【花子】\n「三」\n'));
  for (const [i, e] of (await P.listEntries(ctx.store, p.id)).entries()) if (list[i]) await ctx.store.put('entries', { ...e, tgt: list[i], tgtName: 'Hana。', status: 'draft' });
  await P.recount(ctx.store, p.id);
  await switchProject(p.id);
  markDataChanged();
  await refreshStats();
}, START);
const rows = () => pg.evaluate(async () => {
  const { ctx } = await import('/ui/state.js');
  return (await ctx.store.where('entries', 'pid', ctx.proj.id)).sort((x, y) => x.gid - y.gid).slice(0, 3).map(e => [e.tgt, e.tgtName, e.src]);
});
const texts = async () => (await rows()).map(r => r[0]);
const openFromPalette = async () => {
  await pg.keyboard.press('Control+k');
  await pg.keyboard.type('Rapikan tanda baca');
  await pg.keyboard.press('Enter');
  await pg.waitForSelector(tid('punct-rule-kuten'));
};
const close = async () => {
  await pg.keyboard.press('Escape');
  await pg.waitForSelector(tid('fr-scope'), { state: 'detached' });
};
const info = text => pg.locator(`${tid('fr-info')}:has-text("${text}")`).waitFor();
const rowBox = gid => pg.locator(`${tid('fr-preview-row')}[data-gid="${gid}"] input`);
const same = (a, b2) => assert(JSON.stringify(a) === JSON.stringify(b2), JSON.stringify(a));

await pg.goto(`http://localhost:${srv.address().port}/#/beranda`);
await pg.waitForSelector(tid('home-import'));
await seed();

await t('palette: preview with rule counts, one row left out, apply, undo; names and sources stay', async () => {
  const before = await rows();
  await openFromPalette();
  assert(await pg.locator(tid('fr-mode-punct')).getAttribute('aria-pressed') === 'true', 'mode');
  assert(!await pg.locator(tid('fr-find')).count(), 'the find box is hidden');
  for (const [id, on] of [['ellipsis-dots', true], ['kuten', true], ['touten', true], ['fullwidth', true], ['ideo-space', true], ['ellipsis-char', false], ['prolonged', false]]) {
    assert(await pg.locator(tid('punct-rule-' + id)).isChecked() === on, id);
  }
  assert(await pg.locator(tid('fr-apply')).isDisabled(), 'apply before the preview');
  await info('10 tanda baca di 3 baris');
  same(await pg.locator(tid('fr-after')).allTextContents(), ['Satu.<T1>dua, tiga...', 'Halo!<BR>ya ya', 'ジョン・スミス datang.']);
  same(await pg.locator(tid('punct-count')).allTextContents(), ['1', '2', '1', '5', '1']);
  await pg.locator(`${tid('punct-single')}:has-text("1 baris berisi ・ tunggal")`).waitFor();
  await rowBox(2).uncheck();
  await pg.locator(tid('fr-apply')).dblclick();
  await pg.locator(`${tid('fr-result')}:has-text("4 tanda baca di 2 baris")`).waitFor();
  same(await texts(), ['Satu.<T1>dua, tiga...', START[1], 'ジョン・スミス datang.']);
  const after = await rows();
  same(after.map(r => r.slice(1)), before.map(r => r.slice(1)));
  await info('6 tanda baca di 1 baris');
  assert(!await rowBox(2).isChecked() && await pg.locator(tid('fr-apply')).isDisabled(), 'left-out row');
  await pg.locator(`${tid('fr-undo')}:has-text("Rapikan tanda baca")`).click();
  await info('10 tanda baca di 3 baris');
  same(await texts(), START);
  // A change of the rules clears the choices and the counts follow.
  await pg.uncheck(tid('punct-rule-fullwidth'));
  await info('5 tanda baca di 3 baris');
  assert(await rowBox(2).isChecked(), 'exclusion kept for other rules');
  for (const id of ['ellipsis-dots', 'kuten', 'touten', 'ideo-space']) await pg.uncheck(tid('punct-rule-' + id));
  await pg.locator('p:has-text("Pilih minimal satu aturan")').waitFor();
  assert(await pg.locator(tid('fr-apply')).isDisabled(), 'no rule');
  await close();
});

await t('the Cek screen opens the sheet on the cleanup; the mode can be switched back to Ganti', async () => {
  await pg.evaluate(() => { location.hash = '#/cek'; });
  await pg.click(tid('qc-punct'));
  await pg.waitForSelector(tid('punct-rule-kuten'));
  await info('10 tanda baca di 3 baris');
  await pg.click(tid('fr-mode-replace'));
  await pg.waitForSelector(tid('fr-find'));
  assert(!await pg.locator(tid('punct-rule-kuten')).count(), 'rules hidden');
  // A Find & Replace preview has no per-rule counts; the sheet must still draw it.
  await pg.fill(tid('fr-find'), 'datang');
  await info('1 kemunculan di 1 baris');
  await pg.click(tid('fr-mode-punct'));
  await info('10 tanda baca di 3 baris');
  await close();
  // Ctrl+H still opens Find & Replace.
  await pg.keyboard.press('Control+h');
  await pg.waitForSelector(tid('fr-find'));
  await close();
});

await t('no serious accessibility problems, and it fits a phone', async () => {
  for (const width of [1366, 360]) {
    await pg.setViewportSize({ width, height: 800 });
    await openFromPalette();
    await info('baris');
    const bad = (await new AxeBuilder({ page: pg }).include(tid('replace-sheet')).analyze()).violations.filter(v => ['serious', 'critical'].includes(v.impact));
    assert(!bad.length, `${width}: ` + bad.map(v => v.id + ' ' + v.nodes[0].html).join(' | '));
    const over = await pg.evaluate(() => { const el = document.querySelector('[data-testid="replace-sheet"] .v-modal-body'); return el.scrollWidth - el.clientWidth; });
    assert(over <= 0, `${width}: ${over}px too wide`);
    await close();
  }
  await pg.setViewportSize({ width: 1366, height: 800 });
});

await t('40,000 rows: Batal answers within 200 ms, counts cover every row', async () => {
  await pg.evaluate(() => { location.hash = '#/beranda'; });
  await pg.waitForSelector(tid('home-import'));
  await pg.evaluate(async () => {
    const P = await import('/core/project.js');
    const { ctx, markDataChanged, refreshStats, S, switchProject } = await import('/ui/state.js');
    const p = await P.createProject(ctx.store, 'Besar', {});
    const { file } = await P.addFile(ctx.store, p.id, 'a.txt', new TextEncoder().encode('「一」\n'));
    const [e] = await P.listEntries(ctx.store, p.id);
    for (let i = 0; i < 40000; i += 4000) {
      await ctx.store.putMany('entries', Array.from({ length: 4000 }, (_, k) => ({
        ...e, id: i + k ? `big-${i + k}` : e.id, idx: String(i + k), gid: i + k + 1, fid: file.id, src: '「今日もいい天気ですね。」<T1>',
        tgt: (i + k) % 10 ? `Hari ini cerah ya、 kata ${i + k}。<T1>` : `Tuan ジョン・スミス ${i + k}。`, status: 'draft' })));
    }
    await P.recount(ctx.store, p.id);
    await switchProject(p.id);
    markDataChanged();
    await refreshStats();
    Object.assign(S, { fid: '', folder: '' });
  });
  await openFromPalette();
  await pg.locator(`${tid('fr-progress')}:has-text("Memindai")`).waitFor();
  const ms = await pg.evaluate(() => new Promise(done => {
    const btn = document.querySelector('[data-testid="fr-cancel"]');
    const due = performance.now() + 50;
    setTimeout(() => {
      new MutationObserver(() => { if (document.querySelector('[data-testid="fr-stopped"]')) done(performance.now() - due); })
        .observe(document.body, { subtree: true, childList: true });
      btn.click();
    }, 50);
  }));
  assert(ms < 200, `Batal took ${Math.round(ms)} ms`);
  const t0 = Date.now();
  await pg.click(tid('fr-again'));
  await pg.locator(tid('fr-info')).waitFor({ timeout: 60000 });
  console.log(`      scan of 40,000 rows: ${Date.now() - t0 - 500} ms; Batal: ${Math.round(ms)} ms`);
  await info('76000 tanda baca di 40000 baris');
  await pg.locator(`${tid('punct-single')}:has-text("4000 baris")`).waitFor();
  assert(await pg.locator(tid('fr-preview-row')).count() === 200, 'rows shown');
  assert((await pg.textContent(tid('fr-more'))).includes('39800'), 'rest');
  await close();
});

await t('no page errors', async () => { assert(!errors.length, errors.join(' | ')); });

await b.close();
srv.close();
console.log(`\ne2e-punctuation tests: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
