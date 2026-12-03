// Browser checks for the new check screen (#/cek-baru): issue groups, repairs and undo, result upkeep, AI batch.
// Run: node tests/e2e-qc.mjs (part of npm run smoke).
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
const bctx = await b.newContext({ viewport: { width: 1366, height: 800 }, serviceWorkers: 'block', permissions: ['clipboard-read', 'clipboard-write'] });
const pg = await bctx.newPage();
pg.setDefaultTimeout(10000);
const errors = [];
pg.on('pageerror', e => errors.push(String(e)));

const go = async hash => {
  await pg.evaluate(() => { location.hash = '#/beranda'; });
  await pg.waitForSelector(tid('home-import'));
  await pg.evaluate(h => { location.hash = h; }, hash);
};
const openQc = async () => { await go('#/cek-baru'); await pg.waitForSelector(tid('qc')); };
const groupCount = id => pg.locator(`${tid('qc-group-' + id)} ${tid('qc-count')}`).textContent();
const countIs = (id, n) => pg.locator(`${tid('qc-group-' + id)} ${tid('qc-count')}`, { hasText: new RegExp(`^${n}$`) }).waitFor();
const issue = gid => pg.locator(`${tid('qc-issue')}[data-gid="${gid}"]`);
const entryOf = gid => pg.evaluate(async g => {
  const P = await import('/core/project.js');
  const { ctx } = await import('/ui/state.js');
  return (await P.listEntries(ctx.store, ctx.proj.id)).find(e => e.gid === g);
}, gid);

// A new project with one entry per text, opened. rows: [src, tgt, extra]; a row is { src, tgt } in file `fid` f0 unless extra says so.
const seed = (rows, orphans = []) => pg.evaluate(async ([list, orph]) => {
  const P = await import('/core/project.js');
  const { ctx, markDataChanged, refreshStats, switchProject } = await import('/ui/state.js');
  const p = await P.createProject(ctx.store, 'Uji', {});
  await ctx.store.putMany('files', ['a.ks', 'b.ks'].map((path, i) => ({ id: p.id + i, pid: p.id, name: path, path, order: i, kind: 'ks', meta: {} })));
  const es = list.map(([src, tgt, { file = 0, ...extra } = {}], i) => ({
    id: p.id + 'e' + (i + 1), pid: p.id, fid: p.id + file, idx: String(i + 1), gid: i + 1, name: 'ユウ', src, tgt, tgtName: '', status: tgt ? 'draft' : 'todo', kind: 'D', ...extra
  }));
  for (let i = 0; i < es.length; i += 5000) await ctx.store.putMany('entries', es.slice(i, i + 5000));
  await ctx.store.putMany('orphans', orph.map((o, i) => ({ id: p.id + 'o' + i, pid: p.id, fid: p.id + 0, ts: i, idx: '1', name: 'ユウ', tgtName: '', status: 'done', reason: 'unmatched', ...o })));
  await P.recount(ctx.store, p.id);
  await switchProject(p.id);
  markDataChanged();
  await refreshStats();
}, [rows, orphans]);

// Counts database pages read by qcRun; delay (ms) slows them down.
const watch = (delay = 0) => pg.evaluate(ms => {
  return import('/ui/state.js').then(({ ctx }) => {
    if (!window.realQuery) {
      window.realQuery = ctx.store.queryEntries;
      ctx.store.queryEntries = async (...a) => {
        window.pages++;
        const r = await window.realQuery(...a);
        if (window.delay) await new Promise(res => setTimeout(res, window.delay));
        return r;
      };
    }
    window.pages = 0;
    window.delay = ms;
  });
}, delay);
const pages = () => pg.evaluate(() => window.pages);

// 1 clean with double spaces, 2 no tag, 3 malformed, 4 <BR>, 5 Japanese, 6 clean
const ROWS = [
  ['<T1>一', '<T1>dua  spasi'],
  ['<T1>二', 'tanpa tag'],
  ['<T1>三', '[T1]cacat'],
  ['四', 'ganti<BR>baris'],
  ['五つの言葉', 'こんにちは'],
  ['六', 'bersih']
];

await pg.goto(base + '#/beranda');
await pg.waitForSelector(tid('home-import'));

await t('the groups hold exactly what qcRun reports; a current result is not scanned again', async () => {
  await seed(ROWS);
  await openQc();
  await pg.waitForSelector(tid('qc-issue'));
  const want = await pg.evaluate(async () => {
    const P = await import('/core/project.js');
    const { ctx } = await import('/ui/state.js');
    const all = await P.qcRun(ctx.store, ctx.proj.id);
    const out = {};
    for (const r of all) for (const i of r.issues) (out[i.type] = out[i.type] || []).push(r.entry.gid);
    return { out, same: JSON.stringify(all) === JSON.stringify(ctx.qcCache.issues) };
  });
  assert(want.same, 'cache differs from qcRun');
  for (const id of ['tag', 'tag_malformed', 'br', 'jepang', 'gls']) {
    const gids = want.out[id] || [];
    assert(await groupCount(id) === String(gids.length), `${id}: ${await groupCount(id)} instead of ${gids.length}`);
    await pg.click(tid('qc-group-' + id));
    const shown = await pg.locator(tid('qc-issue')).evaluateAll(els => els.map(e => +e.dataset.gid));
    assert(shown.join() === gids.join(), `${id}: ${shown}`);
  }
  await watch();
  await openQc();
  await countIs('tag', (want.out.tag || []).length);
  assert(await pages() === 0, 'scanned again');
  await go('#/beranda');
  const home = await pg.locator(tid('home-qc')).textContent();
  assert(home.includes('jepang: 1') && !home.includes('undefined'), home);
});

await t('"Perbaiki semua" clears the tag issues without a new scan and changes only rows with an issue; undo restores', async () => {
  await seed(ROWS);
  await openQc();
  await pg.waitForSelector(tid('qc-issue'));
  const before = await Promise.all([1, 2, 3, 4, 5, 6].map(entryOf));
  await watch();
  for (const id of ['tag', 'tag_malformed', 'br']) {
    await pg.click(tid('qc-group-' + id));
    if (await groupCount(id) === '0') continue;
    await pg.click(tid('qc-fix-all'));
    await countIs(id, 0);
  }
  assert(await pages() === 0, 'scanned again');
  const after = await Promise.all([1, 2, 3, 4, 5, 6].map(entryOf));
  for (const i of [0, 4, 5]) assert(JSON.stringify(after[i]) === JSON.stringify(before[i]), 'changed: ' + JSON.stringify(after[i]));
  assert(after[0].tgt === '<T1>dua  spasi', after[0].tgt);
  assert(after[1].tgt !== before[1].tgt && after[2].tgt !== before[2].tgt && after[3].tgt !== before[3].tgt, 'not repaired');
  const left = await pg.evaluate(async () => {
    const P = await import('/core/project.js');
    const { ctx } = await import('/ui/state.js');
    const all = await P.qcRun(ctx.store, ctx.proj.id);
    return { types: all.flatMap(r => r.issues.map(i => i.type)).join(), same: JSON.stringify(all) === JSON.stringify(ctx.qcCache.issues) };
  });
  assert(left.types === 'jepang' && left.same, JSON.stringify(left));
  const steps = () => pg.evaluate(async () => {
    const P = await import('/core/project.js');
    const { ctx } = await import('/ui/state.js');
    return (await P.listHistory(ctx.store, ctx.proj.id)).length;
  });
  for (let n = await steps(); n > 0; n--) {
    await pg.click(`${tid('qc-undo')}:has-text("Fix tags")`);
    await waitAsync(pg, async want => {
      const P = await import('/core/project.js');
      const { ctx } = await import('/ui/state.js');
      return (await P.listHistory(ctx.store, ctx.proj.id)).length === want;
    }, n - 1);
    await pg.waitForSelector(tid('busy'), { state: 'detached' });
  }
  await pg.waitForSelector(`${tid('qc-undo')}[disabled]`);
  const back = await Promise.all([1, 2, 3, 4, 5, 6].map(entryOf));
  assert(back.map(e => e.tgt + e.status).join('|') === before.map(e => e.tgt + e.status).join('|'), 'undo: ' + back.map(e => e.tgt).join('|'));
  await countIs('br', 1);
});

await t('editing in the panel updates the counts; repairing one row leaves the others', async () => {
  await seed(ROWS);
  await openQc();
  await pg.click(tid('qc-group-jepang'));
  await issue(5).click();
  await watch();
  await pg.locator(`${tid('qc-panel')} ${tid('editor-tl')}`).fill('lima kata');
  await countIs('jepang', 0);
  assert((await entryOf(5)).tgt === 'lima kata', 'not saved');
  await pg.click(tid('qc-group-br'));
  await issue(4).click();
  await pg.click(tid('qc-fix-row'));
  await countIs('br', 0);
  assert(await pages() === 0, 'scanned again');
  assert((await entryOf(2)).tgt === 'tanpa tag', 'another row changed');
  // The panel shows the repaired text, and saving it again must not bring the old one back.
  const tl = pg.locator(`${tid('qc-panel')} ${tid('editor-tl')}`);
  await pg.waitForFunction(() => !document.querySelector('[data-testid="qc-panel"] [data-testid="editor-tl"]').value.includes('<BR>'));
  await tl.press('End');
  await tl.pressSequentially('!');
  await waitAsync(pg, async () => {
    const P = await import('/core/project.js');
    const { ctx } = await import('/ui/state.js');
    return (await P.listEntries(ctx.store, ctx.proj.id))[3].tgt === 'ganti baris!';
  });
});

await t('a row saved while the scan is running shows up in the result', async () => {
  const rows = Array.from({ length: 2600 }, (_, i) => ['<T1>行' + i, i === 0 ? 'rusak' : '<T1>baik']);
  await seed(rows);
  await openQc();
  await countIs('tag', 1);
  await issue(1).click();
  const tl = pg.locator(`${tid('qc-panel')} ${tid('editor-tl')}`);
  await tl.waitFor();
  await watch(400);
  await pg.click(tid('qc-run'));
  await pg.waitForFunction(() => window.pages >= 2);
  // Page 1, with this row, has been read with the old text.
  await tl.fill('<T1>sudah benar');
  await waitAsync(pg, async () => {
    const P = await import('/core/project.js');
    const { ctx } = await import('/ui/state.js');
    return (await P.getEntryWindow(ctx.store, ctx.proj.id, { ids: [ctx.proj.id + 'e1'], count: 1, context: 0 })).rows[0].entry.tgt === '<T1>sudah benar';
  });
  assert(await pg.locator(tid('qc-progress')).count() === 1, 'the scan ended before the save');
  await pg.waitForSelector(tid('qc-progress'), { state: 'detached' });
  await countIs('tag', 0);
  // Exactly one scan: 6 pages of 500 rows.
  assert(await pages() === 6, 'pages read: ' + await pages());
  // The other direction: a row that was clean when it was read.
  await pg.evaluate(() => { window.pages = 0; });
  await pg.click(tid('qc-run'));
  await pg.waitForFunction(() => window.pages >= 2);
  await tl.fill('rusak lagi');
  await pg.waitForSelector(tid('qc-progress'), { state: 'detached' });
  await countIs('tag', 1);
  const cached = await pg.evaluate(async () => (await import('/ui/state.js')).ctx.qcCache.issues.map(r => r.entry.tgt).join());
  assert(cached === 'rusak lagi', cached);
});

await t('cancelling stops reading; nothing partial is kept', async () => {
  await watch(200);
  await pg.click(tid('qc-run'));
  await pg.waitForFunction(() => window.pages >= 2);
  await pg.click(tid('qc-cancel'));
  await pg.waitForSelector(tid('qc-start'));
  const n = await pages();
  await pg.waitForTimeout(700);
  assert(await pages() <= n, `still reading: ${n} → ${await pages()}`);
  assert(await pg.evaluate(async () => (await import('/ui/state.js')).ctx.qcCache === null), 'partial result kept');
  await watch(0);
  await pg.click(tid('qc-start'));
  await countIs('tag', 1);
});

await t('an issue opens the editor on its row: button on wide screens, tap on narrow ones', async () => {
  const rows = Array.from({ length: 300 }, (_, i) => ['<T1>行' + i, i === 249 ? 'rusak' : '<T1>baik']);
  await seed(rows);
  // A filter left in the editor must not hide the row.
  await pg.evaluate(async () => { (await import('/ui/state.js')).S.status = 'done'; });
  const focused = () => pg.waitForFunction(() => {
    const r = document.activeElement && document.activeElement.closest('[data-testid="editor"] [data-testid="editor-row"]');
    return r && r.dataset.gid === '250';
  });
  await openQc();
  await issue(250).click();
  await pg.click(tid('qc-open-editor'));
  await focused();
  await pg.setViewportSize({ width: 1024, height: 800 });
  await openQc();
  assert(await pg.locator(tid('qc-panel')).count() === 0, 'panel on a narrow screen');
  await issue(250).click();
  await focused();
  await pg.setViewportSize({ width: 1366, height: 800 });
});

await t('AI batch: export respects filter and range, the answer is applied and can be undone', async () => {
  await seed(ROWS);
  await openQc();
  await countIs('jepang', 1);
  await pg.click(tid('qc-batch-open'));
  await pg.selectOption(tid('qc-batch-filter'), 'jepang');
  await pg.click(tid('qc-batch-build'));
  await pg.waitForFunction(() => document.querySelector('[data-testid="qc-batch-text"]').value.includes('こんにちは'));
  const text = await pg.inputValue(tid('qc-batch-text'));
  assert(!text.includes('tanpa tag'), text);
  await pg.selectOption(tid('qc-batch-filter'), 'all');
  await pg.fill(tid('qc-batch-from'), '3');
  await pg.fill(tid('qc-batch-count'), '1');
  await pg.click(tid('qc-batch-build'));
  await pg.waitForFunction(() => document.querySelector('[data-testid="qc-batch-text"]').value.includes('cacat'));
  assert(!/tanpa tag|こんにちは/.test(await pg.inputValue(tid('qc-batch-text'))), 'range ignored');
  await pg.fill(tid('qc-batch-reply'), text.replaceAll('こんにちは', 'halo'));
  await pg.click(tid('qc-batch-apply'));
  await pg.waitForFunction(() => document.querySelector('[data-testid="qc-batch-reply"]').value === '');
  assert((await entryOf(5)).tgt === 'halo', JSON.stringify(await entryOf(5)));
  await pg.keyboard.press('Escape');
  await countIs('jepang', 0);
  await pg.click(`${tid('qc-undo')}:has-text("Apply batch")`);
  await countIs('jepang', 1);
});

await t('changed source: accepting removes the row, revising keeps it and opens it', async () => {
  const was = { srcWas: '古い', status: 'flag', note: 'sumber berubah, periksa ulang' };
  await seed([['一', 'satu', was], ['二', 'dua', was], ['三', 'tiga']]);
  await openQc();
  await countIs('changed', 2);
  await pg.click(tid('qc-group-changed'));
  const row = gid => pg.locator('.v-qc-row', { has: issue(gid) });
  await row(1).locator(tid('editor-src-ok')).click();
  await countIs('changed', 1);
  const a = await entryOf(1);
  assert(a.status === 'draft' && !('srcWas' in a) && a.tgt === 'satu', JSON.stringify(a));
  await row(2).locator(tid('editor-src-revise')).click();
  await pg.locator(`${tid('qc-panel')} ${tid('editor-row')}[data-gid="2"]`).waitFor();
  await waitAsync(pg, async () => {
    const P = await import('/core/project.js');
    const { ctx } = await import('/ui/state.js');
    return (await P.listEntries(ctx.store, ctx.proj.id))[1].status === 'draft';
  });
  assert((await entryOf(2)).srcWas === '古い' && await groupCount('changed') === '1', 'revise dropped the row');
});

await t('orphans: attaching moves the translation; overwriting and discarding first show what is lost', async () => {
  const orphan = (gid, tgt) => ({ gid, src: '古い行' + gid, tgt });
  await seed([['一', ''], ['二', 'isi lama'], ['三', ''], ['別', 'b', { file: 1 }]], [orphan(1, 'yatim satu'), orphan(2, 'yatim dua'), orphan(3, 'yatim tiga')]);
  await openQc();
  await countIs('orphan', 3);
  await pg.click(tid('qc-group-orphan'));
  const at = text => pg.locator(tid('orphan'), { hasText: text });
  const target = gid => pg.locator(`${tid('orphan-target')}[data-gid="${gid}"]`);

  await at('yatim satu').locator(tid('orphan-attach')).click();
  await target(1).waitFor();
  assert(await target(4).count() === 0, 'rows of another file are offered');
  await pg.fill(tid('orphan-search'), '三');
  await target(1).waitFor({ state: 'detached' });
  await target(3).click();
  await countIs('orphan', 2);
  const e = await entryOf(3);
  assert(e.tgt === 'yatim satu' && e.status === 'draft', JSON.stringify(e));

  await at('yatim dua').locator(tid('orphan-attach')).click();
  await target(2).click();
  const box = pg.locator(tid('orphan-overwrite'));
  await box.locator(tid('orphan-lost')).waitFor();
  assert(await box.locator(tid('orphan-lost')).textContent() === 'isi lama' && await box.locator(tid('orphan-new')).textContent() === 'yatim dua', 'texts');
  assert((await entryOf(2)).tgt === 'isi lama' && await groupCount('orphan') === '2', 'written before confirming');
  await pg.click(tid('orphan-overwrite-ok'));
  await countIs('orphan', 1);
  assert((await entryOf(2)).tgt === 'yatim dua', 'not attached');

  const ask = pg.locator(tid('orphan-confirm'));
  await at('yatim tiga').locator(tid('orphan-discard')).click();
  assert(await ask.locator(tid('orphan-lost')).textContent() === 'yatim tiga', 'text not shown');
  await pg.click(tid('orphan-discard-no'));
  assert(await groupCount('orphan') === '1', 'discarded without confirmation');
  await at('yatim tiga').locator(tid('orphan-discard')).click();
  await pg.click(tid('orphan-discard-ok'));
  await countIs('orphan', 0);
});

await t('no page errors', async () => { assert(!errors.length, errors.join(' | ')); });

await b.close();
srv.close();
console.log(`\ne2e-qc tests: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
