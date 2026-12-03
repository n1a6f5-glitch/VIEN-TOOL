// Browser checks for the new Editor (#/editor-baru): autosave, draft recovery, bulk actions, context, large lists.
// Run: node tests/e2e-editor.mjs (part of npm run smoke).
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
const bctx = await b.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block', permissions: ['clipboard-read', 'clipboard-write'] });
const pg = await bctx.newPage();
const errors = [];
pg.on('pageerror', e => errors.push(String(e)));

const row = gid => pg.locator(`${tid('editor-row')}[data-gid="${gid}"]`);
const tl = gid => row(gid).locator(tid('editor-tl'));
const savedText = gid => row(gid).locator(`${tid('editor-save-indicator')}:has-text("Tersimpan")`).waitFor();
const openEditor = async () => {
  await pg.evaluate(() => { location.hash = '#/beranda'; });
  await pg.waitForSelector(tid('editor'), { state: 'detached' });
  await pg.evaluate(() => { location.hash = '#/editor-baru'; });
  await pg.waitForSelector(tid('editor-row'));
};
const reload = async () => { await pg.reload(); await pg.waitForSelector(tid('editor-row')); };
const entryOf = gid => pg.evaluate(async g => {
  const P = await import('/core/project.js');
  const { ctx } = await import('/ui/state.js');
  return (await P.listEntries(ctx.store, ctx.proj.id)).find(e => e.gid === g);
}, gid);
const toastHas = txt => pg.waitForFunction(x => document.querySelector('[data-testid="toast"]').textContent.includes(x), txt);

await pg.goto(base + '#/beranda');
await pg.waitForSelector(tid('home-import'));
await pg.evaluate(async () => {
  const P = await import('/core/project.js');
  const { ctx } = await import('/ui/state.js');
  const bytes = new Uint8Array(await (await fetch('/tests/fixtures/sample.ks')).arrayBuffer());
  await P.addFile(ctx.store, ctx.proj.id, 'sample.ks', bytes, {});
  const line = n => Array.from({ length: n }, (_, i) => `「行${i + 1}」[l][r]`).join('\n');
  await P.addFile(ctx.store, ctx.proj.id, 'b.ks', new TextEncoder().encode('*start|B\n' + line(8)), {});
});
await openEditor();

await t('typed text is saved and survives a reload', async () => {
  await tl(1).fill('Selamat pagi');
  await savedText(1);
  await reload();
  assert(await tl(1).inputValue() === 'Selamat pagi', await tl(1).inputValue());
});

await t('a reload before the debounce ends loses nothing', async () => {
  await tl(1).fill('Belum sempat');
  await reload();
  assert(await tl(1).inputValue() === 'Belum sempat', await tl(1).inputValue());
  assert((await entryOf(1)).tgt === 'Belum sempat', 'not in the database');
  assert(await pg.evaluate(() => localStorage.getItem('vien.editorDrafts')) === '{}', 'journal not emptied');
});

await t('saving one row reads no window, keeps dataRev and the nodes of other rows; header follows', async () => {
  await tl(1).focus();
  await row(1).locator(tid('editor-context')).first().waitFor();
  await pg.evaluate(async () => {
    const { ctx } = await import('/ui/state.js');
    const { appStore } = await import('/ui/store.js');
    window.reads = 0;
    window.rev0 = appStore.get().dataRev;
    for (const k of ['queryEntries', 'getMany', 'scanEntries']) {
      const orig = ctx.store[k];
      ctx.store[k] = (...a) => { window.reads++; return orig(...a); };
    }
    window.nodes = [...document.querySelectorAll('[data-testid="editor-row"], [data-testid="editor-tl"]')];
  });
  await tl(1).fill('Halo');
  await savedText(1);
  await row(1).locator(tid('editor-done')).click();
  await pg.waitForFunction(() => document.querySelector('[data-testid="progress-pill"]').textContent.includes('1/'));
  const r = await pg.evaluate(async () => {
    const { appStore } = await import('/ui/store.js');
    const now = [...document.querySelectorAll('[data-testid="editor-row"], [data-testid="editor-tl"]')];
    return { reads: window.reads, rev: appStore.get().dataRev - window.rev0, same: now.length === window.nodes.length && now.every((n, i) => n === window.nodes[i]) };
  });
  assert(r.reads === 0 && r.rev === 0 && r.same, JSON.stringify(r));
});

await t('quick edits to several rows keep the counters equal to a recount', async () => {
  for (const g of [3, 4, 5]) await tl(g).fill('Baris ' + g);
  for (const g of [3, 4, 5]) await savedText(g);
  const r = await pg.evaluate(async () => {
    const P = await import('/core/project.js');
    const { ctx } = await import('/ui/state.js');
    return [await P.stats(ctx.store, ctx.proj.id), await P.recount(ctx.store, ctx.proj.id)].map(s => JSON.stringify(s));
  });
  assert(r[0] === r[1], r.join(' vs '));
});

await t('a failed save says so, keeps the text, and "Coba lagi" saves it', async () => {
  await pg.evaluate(async () => {
    const { ctx } = await import('/ui/state.js');
    window.orig = { put: ctx.store.put, batch: ctx.store.batch };
    ctx.store.put = ctx.store.batch = async () => { throw new Error('disabotase'); };
  });
  await tl(4).fill('Tetap ada');
  await row(4).locator(`${tid('editor-save-indicator')}:has-text("Gagal")`).waitFor();
  assert(await tl(4).inputValue() === 'Tetap ada', 'text lost');
  await pg.evaluate(async () => { Object.assign((await import('/ui/state.js')).ctx.store, window.orig); });
  await row(4).locator(tid('editor-retry')).click();
  await savedText(4);
  assert((await entryOf(4)).tgt === 'Tetap ada', 'not saved');
});

await t('Replace all right after typing wins over the pending draft', async () => {
  await tl(5).fill('kucing hitam');
  // No wait, and no blur: the modal opens and replaces within the debounce time.
  await pg.evaluate(async () => {
    const P = await import('/core/project.js');
    const { ctx } = await import('/ui/state.js');
    const { openFindReplaceModal } = await import('/ui/modal.js');
    openFindReplaceModal(await P.listFiles(ctx.store, ctx.proj.id));
    document.querySelector('[data-testid="fr-find"]').value = 'kucing';
    document.querySelector('[data-testid="fr-replace"]').value = 'anjing';
    document.querySelector('[data-testid="fr-apply"]').click();
  });
  await pg.waitForFunction(() => document.querySelector('[data-testid="fr-result"]').textContent.includes('1 baris'));
  await pg.click(tid('fr-close'));
  await pg.waitForFunction(() => document.querySelector('[data-gid="5"] [data-testid="editor-tl"]').value === 'anjing hitam');
  await pg.waitForTimeout(1000);
  assert((await entryOf(5)).tgt === 'anjing hitam', (await entryOf(5)).tgt);
});

// Drafts left behind by a closed tab. `base` is the database text when the draft was started.
const leaveDraft = (gid, patch, basePatch = {}, pid) => pg.evaluate(async ([g, patch2, base2, pid2]) => {
  const P = await import('/core/project.js');
  const { ctx } = await import('/ui/state.js');
  const e = (await P.listEntries(ctx.store, ctx.proj.id)).find(x => x.gid === g);
  localStorage.setItem('vien.editorDrafts', JSON.stringify({
    [e.id]: { pid: pid2 || e.pid, id: e.id, base: { tgt: e.tgt, tgtName: e.tgtName || '', ...base2 }, patch: patch2, ts: Date.now() }
  }));
}, [gid, patch, basePatch, pid]);
const journal = () => pg.evaluate(() => localStorage.getItem('vien.editorDrafts'));
const logText = () => pg.evaluate(async () => (await import('/ui/store.js')).appStore.get().log);

await t('recovery: database unchanged → draft applied with a toast', async () => {
  await leaveDraft(6, { tgt: 'Dipulihkan' });
  await reload();
  await toastHas('Memulihkan 1 terjemahan yang belum tersimpan');
  assert(await tl(6).inputValue() === 'Dipulihkan' && (await entryOf(6)).tgt === 'Dipulihkan', 'not applied');
  assert(await journal() === '{}', 'journal kept');
});

await t('recovery: database changed since → database kept, draft text in the Log', async () => {
  await leaveDraft(6, { tgt: 'Draf usang' }, { tgt: 'teks lama' });
  await reload();
  await pg.waitForFunction(async () => (await import('/ui/store.js')).appStore.get().log.includes('Draf usang'));
  assert((await entryOf(6)).tgt === 'Dipulihkan', 'database overwritten');
  assert(await journal() === '{}', 'journal kept');
});

const openLog = async () => { await pg.click(tid('log-open')); await pg.waitForSelector(`${tid('log-sheet')}[open]`); };
const closeLog = async () => { await pg.keyboard.press('Escape'); await pg.waitForSelector(`${tid('log-sheet')}[open]`, { state: 'detached' }); };
const lostTexts = () => pg.locator(`${tid('lost-draft')} .v-lost-text`).allTextContents();

await t('lost drafts: a conflict and a missing row stay listed after reloads; copy and delete work', async () => {
  // The previous test left "Draf usang" behind. This draft belongs to a row that no longer exists.
  await pg.evaluate(async () => {
    const { ctx } = await import('/ui/state.js');
    localStorage.setItem('vien.editorDrafts', JSON.stringify({
      hilang: { pid: ctx.proj.id, id: 'hilang', gid: 77, base: { tgt: '', tgtName: '' }, patch: { tgt: 'Baris hilang' }, ts: Date.now() }
    }));
  });
  await reload();
  await toastHas('1 terjemahan tidak bisa dipulihkan');
  await pg.waitForSelector('.v-log-dot');
  await reload();
  await openLog();
  assert(JSON.stringify(await lostTexts()) === JSON.stringify(['Baris hilang', 'Draf usang']), JSON.stringify(await lostTexts()));
  assert((await pg.locator(tid('lost-draft')).first().textContent()).includes('#77'), 'row number missing');
  await pg.locator(tid('lost-copy')).first().click();
  await pg.waitForFunction(async () => await navigator.clipboard.readText() === 'Baris hilang');
  await pg.locator(tid('lost-delete')).first().click();
  assert(JSON.stringify(await lostTexts()) === '["Draf usang"]', 'delete removed the wrong item');
  await closeLog();
  await reload();
  await openLog();
  assert(JSON.stringify(await lostTexts()) === '["Draf usang"]', 'delete did not last');
  await closeLog();
});

await t('lost drafts: at most 50 are kept, oldest dropped first', async () => {
  await pg.evaluate(async () => {
    const { ctx } = await import('/ui/state.js');
    localStorage.setItem('vien.editorDraftsLost', '[]');
    localStorage.setItem('vien.editorDrafts', JSON.stringify(Object.fromEntries(Array.from({ length: 53 }, (_, i) => ['x' + i,
      { pid: ctx.proj.id, id: 'x' + i, gid: i + 1, base: { tgt: '', tgtName: '' }, patch: { tgt: 'Teks ' + i }, ts: 1000 + i }]))));
  });
  await reload();
  const list = await pg.evaluate(() => JSON.parse(localStorage.getItem('vien.editorDraftsLost')));
  assert(list.length === 50 && list[0].text === 'Teks 3' && list[49].text === 'Teks 52', `${list.length} ${list[0].text}`);
  await pg.evaluate(() => localStorage.removeItem('vien.editorDraftsLost'));
});

await t('recovery: draft of a deleted project is dropped', async () => {
  await leaveDraft(6, { tgt: 'Proyek hilang' }, {}, 'proyek-terhapus');
  await reload();
  assert((await entryOf(6)).tgt === 'Dipulihkan', 'applied');
  assert(await journal() === '{}' && !(await logText()).includes('Proyek hilang'), 'not dropped silently');
});

await t('context is the neighbouring script lines, under a filter and across gid gaps', async () => {
  await pg.evaluate(async () => {
    const P = await import('/core/project.js');
    const { ctx, S } = await import('/ui/state.js');
    const all = await P.listEntries(ctx.store, ctx.proj.id);
    const last = all.filter(e => e.gid > 2).slice(-3);
    // A re-import that adds lines gives them gids far from the rest of the file.
    for (const e of last) await ctx.store.put('entries', { ...e, gid: e.gid + 500 });
    S.q = last[0].src;
  });
  await openEditor();
  assert(await pg.locator(tid('editor-row')).count() === 1, 'filter not applied');
  await pg.locator(tid('editor-tl')).focus();
  await pg.locator(tid('editor-context')).first().waitFor();
  const r = await pg.evaluate(async () => {
    const P = await import('/core/project.js');
    const { ctx } = await import('/ui/state.js');
    const gid = +document.querySelector('[data-testid="editor-row"]').dataset.gid;
    const me = (await P.listEntries(ctx.store, ctx.proj.id)).find(e => e.gid === gid);
    const file = await P.listEntries(ctx.store, ctx.proj.id, { fid: me.fid });
    const i = file.findIndex(e => e.gid === gid);
    return {
      got: [...document.querySelectorAll('[data-testid="editor-context"]')].map(n => +n.dataset.gid),
      want: [...file.slice(i - 2, i), ...file.slice(i + 1, i + 3)].map(e => e.gid)
    };
  });
  assert(r.want.length === 4 && JSON.stringify(r.got) === JSON.stringify(r.want), JSON.stringify(r));
  await pg.evaluate(async () => { (await import('/ui/state.js')).S.q = ''; });
});

const count = () => pg.textContent(tid('editor-count'));
const countIs = txt => pg.waitForFunction(x => document.querySelector('[data-testid="editor-count"]').textContent === x, txt);
const search = async (q, txt) => { await pg.fill(tid('editor-search'), q); await countIs(txt); };
// waitForFunction does not wait for an async predicate, so the loop runs in the page.
const indexReady = () => pg.evaluate(async () => {
  const { currentIndex } = await import('/ui/editor/search-cache.js');
  const { ctx } = await import('/ui/state.js');
  const end = Date.now() + 20000;
  while (!currentIndex(ctx.proj.id)) {
    if (Date.now() > end) throw new Error('no search index');
    await new Promise(r => setTimeout(r, 20));
  }
});

await t('file tree, status chips and search narrow the list; counters follow a save', async () => {
  await openEditor();
  const all = await count();
  await pg.locator('[data-node-id^="f:"]', { hasText: 'b.ks' }).click();
  await countIs('8 baris');
  await pg.click(tid('editor-filter-done'));
  await countIs('0 hasil');
  await pg.click(tid('editor-filter-all'));
  await countIs('8 baris');
  const chip = pg.locator(tid('editor-filter-done'));
  assert((await chip.textContent()).trim().endsWith('0'), await chip.textContent());
  await pg.locator(tid('editor-done')).first().click();
  await pg.waitForFunction(() => document.querySelector('[data-testid="editor-filter-done"]').textContent.trim().endsWith('1'));
  await pg.waitForFunction(() => [...document.querySelectorAll('.v-tree-item')].find(n => n.textContent.includes('b.ks')).textContent.includes('1/8'));
  await pg.locator('[data-node-id="all"]').click();
  await countIs(all);
});

await t('search finds a row right after it was saved and right after a bulk action', async () => {
  await indexReady();
  await tl(3).fill('zebra satu');
  await savedText(3);
  await indexReady();
  await search('ZEBRA', '1 hasil');
  assert(await row(3).count() === 1, 'wrong row');
  await pg.evaluate(async () => {
    const P = await import('/core/project.js');
    const { ctx, markDataChanged } = await import('/ui/state.js');
    await P.replaceInTranslations(ctx.store, ctx.proj.id, { findText: 'zebra', replaceText: 'jerapah' });
    markDataChanged();
  });
  await countIs('0 hasil');
  await search('jerapah', '1 hasil');
  assert(await tl(3).inputValue() === 'jerapah satu', await tl(3).inputValue());
  await search('', await pg.evaluate(async () => (await import('/ui/state.js')).ctx.proj.stats.total + ' baris'));
});

await t('40,000 rows: small DOM, exact jump to a gid and to the next todo', async () => {
  await pg.evaluate(async () => {
    const P = await import('/core/project.js');
    const { ctx } = await import('/ui/state.js');
    const p = await P.createProject(ctx.store, 'Besar', {});
    await ctx.store.put('files', { id: 'big', pid: p.id, name: 'big.ks', path: 'big.ks', order: 0, kind: 'ks', meta: {} });
    const es = Array.from({ length: 40000 }, (_, i) => ({
      id: 'big' + i, pid: p.id, fid: 'big', idx: String(i), gid: i + 1, name: 'ユウ', src: '「行' + (i + 1) + '」'.repeat(1 + i % 60),
      tgt: i === 34999 ? '' : 'x', tgtName: '', status: i === 34999 ? 'todo' : 'done', kind: 'D'
    }));
    for (let i = 0; i < es.length; i += 5000) await ctx.store.putMany('entries', es.slice(i, i + 5000));
    await P.recount(ctx.store, p.id);
    localStorage.setItem('vien.pid', p.id);
  });
  await reload();
  const inView = async gid => {
    await pg.waitForFunction(g => document.activeElement.closest('[data-gid]')?.dataset.gid === String(g), gid);
    await pg.waitForTimeout(500);
    return pg.evaluate(() => {
      const a = document.activeElement.getBoundingClientRect(), l = document.querySelector('[data-testid="editor-list"]').getBoundingClientRect();
      return a.top >= l.top && a.bottom <= l.bottom;
    });
  };
  // Slow CPU, fractional heights, and wide text (context lines taller than the row itself), as with other fonts.
  const cdp = await bctx.newCDPSession(pg);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const style = await pg.addStyleTag({ content: '.v-entry * { font-size: 17.3px !important; line-height: 1.63 !important; letter-spacing: 6px !important; }' });
  for (const gid of [12345, 35000, 20059, 20060, 25000]) {
    await pg.fill(tid('editor-gid'), '#' + gid);
    await pg.click(tid('editor-go-gid'));
    assert(await inView(gid), `row ${gid} is not in view`);
  }
  // Context lines appear above the text being edited; the text itself must not move on screen.
  const topOf = gid => tl(gid).evaluate(el => el.getBoundingClientRect().top);
  for (const gid of [25001, 25000, 25001, 25000]) {
    // At the top edge the row is also the browser's own scroll anchor, which must not correct the shift again.
    await row(gid).evaluate(el => {
      const list = el.closest('.v-vlist');
      list.scrollTop += el.getBoundingClientRect().top - list.getBoundingClientRect().top;
    });
    await pg.waitForTimeout(300);
    await tl(gid).evaluate(el => el.focus({ preventScroll: true }));
    const before = await topOf(gid);
    await row(gid).locator(tid('editor-context')).first().waitFor();
    await pg.waitForTimeout(500);
    const moved = Math.round(await topOf(gid) - before);
    assert(Math.abs(moved) <= 2, `row ${gid} moved ${moved}px when its context appeared`);
  }
  await style.evaluate(el => el.remove());
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await pg.click(tid('editor-go-todo'));
  assert(await inView(35000), 'row 35000 is not in view');
  const n = await pg.$$eval(`${tid('editor-list')} *`, els => els.length);
  assert(n < 1000, n + ' nodes');
  console.log('      list nodes: ' + n);
});

await t('40,000 rows without an index: results arrive in steps, and a newer search replaces a running one', async () => {
  await pg.evaluate(async () => {
    const { ctx, markQcDirty } = await import('/ui/state.js');
    const { releaseIndex } = await import('/ui/editor/search-cache.js');
    releaseIndex();
    markQcDirty();
    const orig = ctx.store.scanEntries;
    window.scans = 0;
    ctx.store.scanEntries = (pid, f, cb, o) => { window.scans++; return orig(pid, f, async (c, read) => { const r = await cb(c, read); await new Promise(x => setTimeout(x, 100)); return r; }, o); };
    window.restoreScan = () => { ctx.store.scanEntries = orig; };
    window.counts = [];
    new MutationObserver(() => window.counts.push(document.querySelector('[data-testid="editor-count"]').textContent))
      .observe(document.querySelector('[data-testid="editor-count"]'), { characterData: true, childList: true, subtree: true });
  });
  // Every row matches this one; it must be running, with rows on screen, when the next search starts.
  await pg.fill(tid('editor-search'), '行');
  await pg.waitForFunction(() => /^Mencari… \d{4,} hasil \(\d+\/40000 baris\)$/.test(document.querySelector('[data-testid="editor-count"]').textContent));
  await row(1).waitFor();
  await pg.fill(tid('editor-search'), '「行39999」');
  await countIs('1 hasil');
  await row(39999).waitFor();
  const r = await pg.evaluate(() => ({ counts: window.counts, scans: window.scans }));
  assert(!r.counts.includes('40000 hasil') && r.scans >= 2, JSON.stringify(r));
  await pg.evaluate(() => window.restoreScan());
  await pg.waitForTimeout(1500);
  assert(await count() === '1 hasil' && await pg.locator(tid('editor-row')).count() === 1, 'the old search came back');
  await search('', '40000 baris');
  await indexReady();
});

await t('the search index outlives the Editor by 5 minutes, but not a project switch', async () => {
  const r = await pg.evaluate(async () => {
    const { closeIndex, currentIndex, openIndex } = await import('/ui/editor/search-cache.js');
    const { ctx } = await import('/ui/state.js');
    const { appStore } = await import('/ui/store.js');
    const pid = ctx.proj.id, has = () => !!currentIndex(pid), out = [has()];
    const real = window.setTimeout;
    let release, delay;
    window.setTimeout = (fn, ms) => { release = fn; delay = ms; return 0; };
    closeIndex();
    window.setTimeout = real;
    out.push(delay, has());
    release();
    out.push(has());
    openIndex(pid);
    while (!has()) await new Promise(x => setTimeout(x, 20));
    const { project } = appStore.get();
    appStore.set({ project: { id: 'lain', name: 'Lain' } });
    out.push(has());
    appStore.set({ project });
    return JSON.stringify(out);
  });
  assert(r === '[true,300000,true,false,false]', r);
});

await t('narrow screen: files open in a sheet and choosing one sets the scope', async () => {
  await pg.setViewportSize({ width: 360, height: 740 });
  await pg.click(tid('editor-files-open'));
  await pg.locator(`${tid('editor-files-sheet')} [data-node-id="f:big"]`).click();
  await pg.waitForSelector(`${tid('editor-files-sheet')}[open]`, { state: 'detached' });
  await pg.waitForFunction(() => document.querySelector('[data-testid="editor-files-open"]').textContent.includes('big.ks'));
});

await t('narrow screen: columns stack and the page does not scroll sideways', async () => {
  await pg.setViewportSize({ width: 360, height: 740 });
  await pg.waitForTimeout(300);
  const r = await pg.evaluate(() => {
    const m = document.querySelector('.v-entry-main'), [x, y] = m.children;
    return { stacked: y.getBoundingClientRect().top >= x.getBoundingClientRect().bottom, wide: document.documentElement.scrollWidth > innerWidth || document.querySelector('[data-testid="editor-list"]').scrollWidth > document.querySelector('[data-testid="editor-list"]').clientWidth };
  });
  assert(r.stacked && !r.wide, JSON.stringify(r));
});

await t('no page errors', async () => { assert(!errors.length, errors.join(' | ')); });

await b.close();
srv.close();
console.log(`\ne2e-editor tests: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
