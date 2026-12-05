// Browser checks for the Editor (#/editor): autosave, draft recovery, bulk actions, context, large lists.
// Run: node tests/e2e-editor.mjs (part of npm run smoke).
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
  await pg.evaluate(() => { location.hash = '#/editor'; });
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
  // No wait, and no blur: the replace starts within the debounce time, as any bulk action does.
  await pg.evaluate(async () => {
    const P = await import('/core/project.js');
    const { withBusy } = await import('/ui/dom.js');
    const { ctx, markDataChanged } = await import('/ui/state.js');
    await withBusy('Mengganti…', () => P.replaceInTranslations(ctx.store, ctx.proj.id, { findText: 'kucing', replaceText: 'anjing' }));
    markDataChanged();
  });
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
  await waitAsync(pg, async () => (await import('/ui/store.js')).appStore.get().log.includes('Draf usang'));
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
  await waitAsync(pg, async () => await navigator.clipboard.readText() === 'Baris hilang');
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
const indexReady = () => waitAsync(pg, async () => {
  const { currentIndex } = await import('/ui/editor/search-cache.js');
  const { ctx } = await import('/ui/state.js');
  return !!currentIndex(ctx.proj.id);
}, null, { timeout: 20000 });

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
  await pg.locator(tid('editor-tl')).first().fill('Isi');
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

const focusedGid = () => pg.evaluate(() => +(document.activeElement.closest('[data-gid]') || { dataset: {} }).dataset.gid);
const focusIs = gid => pg.waitForFunction(g => document.activeElement.matches('[data-testid="editor-tl"]') && document.activeElement.closest('[data-gid]').dataset.gid === String(g), gid);
// Changes stored rows directly, then lets the editor read them again.
const patchRows = patches => pg.evaluate(async list => {
  const P = await import('/core/project.js');
  const { ctx, markDataChanged } = await import('/ui/state.js');
  const all = await P.listEntries(ctx.store, ctx.proj.id);
  for (const [gid, patch] of list) await ctx.store.put('entries', { ...all.find(e => e.gid === gid), ...patch });
  await P.recount(ctx.store, ctx.proj.id);
  markDataChanged();
}, patches);

await t('shortcuts: done and next, next unfinished, previous and next row, search, leave, help', async () => {
  await patchRows([1, 2, 3, 4, 5, 6].map(g => [g, { src: 'あ' + g, tgt: 'b' + g, status: g === 3 || g === 4 ? 'done' : 'draft', note: undefined }]));
  await pg.waitForFunction(() => document.querySelector('[data-gid="6"] [data-testid="editor-tl"]').value === 'b6');
  await tl(1).focus();
  await pg.keyboard.press('Control+Enter');
  await focusIs(2);
  await pg.keyboard.press('Control+Shift+Enter');
  await focusIs(5);
  await waitAsync(pg, async () => {
    const P = await import('/core/project.js');
    const { ctx } = await import('/ui/state.js');
    return (await P.listEntries(ctx.store, ctx.proj.id)).filter(e => e.gid <= 5).map(e => e.status).join() === 'done,done,done,done,draft';
  });
  await pg.keyboard.press('Alt+ArrowUp');
  await focusIs(4);
  await pg.keyboard.press('Alt+ArrowDown');
  await focusIs(5);
  await pg.keyboard.press('Escape');
  assert(await pg.evaluate(() => document.activeElement.matches('[data-testid="editor-list"]')), 'Esc did not leave the field');
  await pg.keyboard.press('Control+f');
  assert(await pg.evaluate(() => document.activeElement.matches('[data-testid="editor-search"]')), 'Ctrl+F did not reach the search box');
  await pg.click(tid('editor-help'));
  await pg.waitForSelector(`${tid('editor-help-sheet')}[open] kbd`);
  // The sheet also documents moving through every screen without a mouse.
  const general = await pg.locator(`${tid('editor-help-sheet')} ${tid('keys-general')}`).innerText();
  for (const k of ['Tab', 'Shift', 'Enter', 'Esc', 'Home', 'Ctrl']) assert(general.includes(k), 'general keys lack ' + k);
  await pg.keyboard.press('Escape');
  await pg.waitForSelector(`${tid('editor-help-sheet')}[open]`, { state: 'detached' });
});

await t('an empty translation is never marked done: Ctrl+Enter and the button stay on the row and say why', async () => {
  await patchRows([[5, { tgt: '', status: 'todo', note: undefined }], [6, { tgt: 'b6', status: 'draft' }]]);
  await pg.waitForFunction(() => document.querySelector('[data-gid="5"] [data-testid="editor-tl"]').value === '');
  const state = async () => JSON.stringify([(await entryOf(5)).status, await pg.textContent(tid('progress-pill')), await pg.evaluate(async () => {
    const P = await import('/core/project.js');
    const { ctx } = await import('/ui/state.js');
    return P.stats(ctx.store, ctx.proj.id);
  })]);
  await pg.evaluate(async () => { await (await import('/ui/state.js')).refreshStats(); });
  const before = await state();
  const hint = row(5).locator(`${tid('editor-save-indicator')}:has-text("Isi terjemahan dulu")`);
  for (const text of ['', '   ']) for (const act of [() => pg.keyboard.press('Control+Enter'), () => pg.keyboard.press('Control+Shift+Enter'), () => row(5).locator(tid('editor-done')).click()]) {
    await tl(5).fill('x');
    await tl(5).fill(text);
    await hint.waitFor({ state: 'detached' });
    await act();
    await hint.waitFor({ timeout: 3000 });
    // Longer than the autosave delay.
    await pg.waitForTimeout(900);
    assert(await focusedGid() === 5, 'moved to row ' + await focusedGid());
    assert(await state() === before, `${await state()} instead of ${before}`);
  }
  await tl(5).fill('Terisi');
  await pg.keyboard.press('Control+Enter');
  await focusIs(6);
  await waitAsync(pg, async () => {
    const P = await import('/core/project.js');
    const { ctx } = await import('/ui/state.js');
    return (await P.listEntries(ctx.store, ctx.proj.id)).find(e => e.gid === 5).status === 'done';
  });
  await pg.waitForFunction(x => document.querySelector('[data-testid="progress-pill"]').textContent !== x, JSON.parse(before)[1]);
});

await t('tag chips insert at the caret, Alt+T adds the next missing tag, extra tags are named', async () => {
  await patchRows([[1, { src: '<T1>あ<T2>い', tgt: '', status: 'todo' }]]);
  await row(1).locator('.v-tag-btn').first().waitFor();
  await tl(1).fill('satu dua');
  await tl(1).evaluate(el => el.setSelectionRange(4, 4));
  await row(1).locator('.v-tag-btn', { hasText: '<T2>' }).click();
  assert(await tl(1).inputValue() === 'satu<T2> dua', await tl(1).inputValue());
  assert(await focusedGid() === 1, 'focus left the field');
  assert(await row(1).locator('.v-tag-used', { hasText: '<T2>' }).count() === 1 && await row(1).locator('.v-tag-missing svg').count() === 1, 'chip states');
  await tl(1).evaluate(el => el.setSelectionRange(0, 0));
  await pg.keyboard.press('Alt+t');
  assert(await tl(1).inputValue() === '<T1>satu<T2> dua', await tl(1).inputValue());
  await pg.keyboard.press('Alt+t');
  assert(await tl(1).inputValue() === '<T1>satu<T2> dua', 'a tag was added although none is missing');
  await pg.keyboard.press('Control+z');
  assert(await tl(1).inputValue() === 'satu<T2> dua', 'the insert cannot be undone');
  await tl(1).fill('<T1>satu<T2><T3>');
  await row(1).locator(`${tid('editor-extra-tags')}:has-text("<T3>")`).waitFor();
  await tl(1).fill('<T1>satu<T2>');
  await savedText(1);
});

await t('wrap meter warns above the limit; "Pratinjau wrap" shows lines and leaves the translation alone', async () => {
  await pg.evaluate(async () => (await import('/ui/state.js')).saveProjectSettings({ wrapWidth: 20 }));
  const long = 'Kalimat ini jelas lebih panjang daripada batas';
  await tl(2).fill('Pendek');
  await row(2).locator(`${tid('editor-meter')}:has-text("6/20")`).waitFor();
  await tl(2).fill(long);
  await row(2).locator(`${tid('editor-meter')}:has-text("46 dari 20")`).waitFor();
  const button = row(2).locator(tid('editor-wrap'));
  assert((await button.textContent()).trim() === 'Pratinjau wrap' && (await button.getAttribute('title')).includes('tidak diubah'), 'label');
  await button.click();
  const lines = (await row(2).locator(tid('editor-wrap-preview')).textContent()).split('\n');
  assert(lines.length === 3 && lines.every(l => l.length <= 20) && lines.join(' ') === long, JSON.stringify(lines));
  await savedText(2);
  assert(await tl(2).inputValue() === long && (await entryOf(2)).tgt === long, 'the translation changed');
  await pg.evaluate(async () => (await import('/ui/state.js')).saveProjectSettings({ wrapWidth: 0 }));
});

await t('changed source: the difference is shown; both answers work', async () => {
  const was = { src: 'おはよう！', srcWas: 'おはよう。', tgt: 'Pagi', status: 'flag', note: 'sumber berubah, periksa ulang' };
  await patchRows([[3, was], [4, was], [5, { status: 'flag', note: 'cek nama', srcWas: undefined }]]);
  await row(3).locator(tid('editor-srcwas')).waitFor();
  assert(await row(3).locator('del').textContent() === '。' && await row(3).locator('ins').textContent() === '！', 'diff');
  assert((await row(5).locator(tid('editor-note')).textContent()).includes('cek nama'), 'note');
  await row(3).locator(tid('editor-src-ok')).click();
  await row(3).locator(tid('editor-srcwas')).waitFor({ state: 'detached' });
  await row(4).locator(tid('editor-src-revise')).click();
  await savedText(4);
  assert(await focusedGid() === 4, 'focus');
  const [a, c] = [await entryOf(3), await entryOf(4)];
  assert(a.status === 'draft' && !('srcWas' in a) && !('note' in a) && a.tgt === 'Pagi', JSON.stringify(a));
  assert(c.status === 'draft' && c.srcWas === 'おはよう。', JSON.stringify(c));
});

await t('changed source: a failed "Terjemahan masih cocok" shows a toast and keeps the panel', async () => {
  await patchRows([[5, { src: 'おはよう！', srcWas: 'おはよう。', tgt: 'Pagi', status: 'flag', note: 'sumber berubah' }]]);
  await row(5).locator(tid('editor-srcwas')).waitFor();
  await pg.evaluate(async () => {
    const { ctx } = await import('/ui/state.js');
    window.orig = { put: ctx.store.put, batch: ctx.store.batch };
    ctx.store.put = ctx.store.batch = async () => { throw new Error('disabotase'); };
  });
  await row(5).locator(tid('editor-src-ok')).click();
  await toastHas('Gagal menandai baris #5 masih cocok: disabotase');
  await pg.evaluate(async () => { Object.assign((await import('/ui/state.js')).ctx.store, window.orig); });
  assert(await row(5).locator(tid('editor-srcwas')).count() === 1, 'panel gone');
  assert((await entryOf(5)).srcWas === 'おはよう。', 'database changed');
  // A pending automatic retry may save it first; either way the answer is stored in the end.
  await row(5).locator(tid('editor-retry')).click({ timeout: 2000 }).catch(() => {});
  await row(5).locator(tid('editor-srcwas')).waitFor({ state: 'detached' });
  assert(!('srcWas' in await entryOf(5)), 'not stored after the retry');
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

await t('phone: a tap opens the focus sheet; type, move, finish; it stays above the on-screen keyboard', async () => {
  const phone = await b.newContext({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  const ph = await phone.newPage();
  ph.on('pageerror', e => errors.push(String(e)));
  await ph.goto(base + '#/beranda');
  await ph.waitForSelector(tid('home-import'));
  await ph.evaluate(async () => {
    const P = await import('/core/project.js');
    const { ctx } = await import('/ui/state.js');
    await P.addFile(ctx.store, ctx.proj.id, 'a.ks', new TextEncoder().encode('*start\n' + Array.from({ length: 6 }, (_, i) => `「行${i}」[l][r]`).join('\n')), {});
    location.hash = '#/editor';
  });
  const sheet = ph.locator(`${tid('editor-focus')}[open]`), field = sheet.locator(tid('editor-tl'));
  const at = gid => sheet.locator(`${tid('editor-row')}[data-gid="${gid}"]`).waitFor();
  await ph.locator(`${tid('editor-row')}[data-gid="2"] ${tid('editor-tl')}`).tap();
  await at(2);
  await sheet.locator(tid('editor-context')).nth(2).waitFor();
  assert(JSON.stringify(await sheet.locator(tid('editor-context')).evaluateAll(els => els.map(e => +e.dataset.gid))) === '[1,3,4]', 'context');
  const size = l => l.evaluate(el => parseFloat(getComputedStyle(el).fontSize));
  assert(await size(field) > await size(ph.locator(`${tid('editor-list')} ${tid('editor-tl')}`).first()), 'text is not larger');
  await field.fill('Dua');
  await ph.tap(tid('editor-focus-next'));
  await at(3);
  await ph.waitForFunction(() => document.activeElement.matches('[data-focus-sheet] [data-testid="editor-tl"]'));
  await field.fill('Tiga');
  await ph.tap(tid('editor-focus-done'));
  await at(4);
  // Row 4 is empty: it stays open and unfinished.
  await ph.tap(tid('editor-focus-done'));
  await sheet.locator(`${tid('editor-save-indicator')}:has-text("Isi terjemahan dulu")`).waitFor({ timeout: 3000 });
  await at(4);
  assert(await sheet.locator('.v-entry-todo').count() === 1, 'the empty row was marked done');
  await ph.tap(tid('editor-focus-prev'));
  await at(3);
  await waitAsync(ph, async () => {
    const P = await import('/core/project.js');
    const { ctx } = await import('/ui/state.js');
    return (await P.listEntries(ctx.store, ctx.proj.id)).slice(1, 3).map(e => e.tgt + ':' + e.status).join() === 'Dua:draft,Tiga:done';
  });
  // The on-screen keyboard shrinks the visual viewport, not the page.
  await ph.evaluate(() => {
    Object.defineProperty(visualViewport, 'height', { configurable: true, value: 380 });
    visualViewport.dispatchEvent(new Event('resize'));
  });
  await ph.waitForFunction(() => document.querySelector('[data-testid="editor-focus"]').getBoundingClientRect().bottom <= 381);
  const r = await ph.evaluate(() => ['[data-focus-sheet] [data-testid="editor-tl"]', '[data-testid="editor-focus-done"]'].map(x => document.querySelector(x).getBoundingClientRect().bottom));
  assert(r.every(y => y <= 381), 'hidden behind the keyboard: ' + r);
  await sheet.locator('.v-modal-head button').tap();
  await sheet.waitFor({ state: 'detached' });
  await phone.close();
});

await t('import, translate, check, fix tags and build with the keyboard alone', async () => {
  await pg.setViewportSize({ width: 1280, height: 800 });
  await pg.evaluate(async () => {
    const P = await import('/core/project.js');
    const { ctx } = await import('/ui/state.js');
    localStorage.setItem('vien.pid', (await P.createProject(ctx.store, 'Papan ketik', {})).id);
    location.hash = '#/impor';
  });
  // Playwright starts intercepting file choosers with the first listener, which can take longer than the key press below.
  pg.on('filechooser', () => {});
  await pg.reload();
  await pg.waitForSelector(tid('import-file'));
  const tabTo = async id => {
    for (let i = 0; i < 80; i++) {
      if (await pg.evaluate(x => document.activeElement.matches(x), tid(id))) return;
      await pg.keyboard.press('Tab');
    }
    throw new Error('Tab never reached ' + id);
  };
  await tabTo('import-file');
  const chooser = pg.waitForEvent('filechooser');
  await pg.keyboard.press('Enter');
  await (await chooser).setFiles({ name: 'k.ks', mimeType: 'text/plain', buffer: Buffer.from('*start\n「一[r]一」[l][r]\n「二」[l][r]\n「三」[l][r]\n') });
  await waitAsync(pg, async () => (await import('/ui/state.js')).ctx.proj.stats.total === 3);
  await tabTo('nav-editor');
  await pg.keyboard.press('Enter');
  await pg.waitForSelector(tid('editor-row'));
  await pg.keyboard.press('Control+f');
  await tabTo('editor-tl');
  for (const text of ['Satu', 'Dua', 'Tiga']) {
    await pg.keyboard.type(text);
    const gid = await focusedGid();
    await pg.keyboard.press('Control+Enter');
    if (gid < 3) await focusIs(gid + 1);
  }
  await waitAsync(pg, async () => {
    const P = await import('/core/project.js');
    const { ctx } = await import('/ui/state.js');
    return (await P.listEntries(ctx.store, ctx.proj.id)).map(e => e.tgt + ':' + e.status).join() === 'Satu:done,Dua:done,Tiga:done';
  });
  // "Satu" lost the line break of row 1, so Cek has something to fix.
  await pg.keyboard.press('Escape');
  await tabTo('nav-cek');
  await pg.keyboard.press('Enter');
  await pg.waitForSelector(tid('qc'));
  await tabTo('qc-run');
  await pg.keyboard.press('Enter');
  await pg.waitForSelector(`${tid('qc-group-br')}[aria-pressed="true"] ${tid('qc-count')}:text-is("1")`);
  await tabTo('qc-fix-all');
  await pg.keyboard.press('Enter');
  await pg.waitForSelector(`${tid('qc-group-br')} ${tid('qc-count')}:text-is("0")`);
  const fixed = await pg.evaluate(async () => {
    const P = await import('/core/project.js');
    const { ctx } = await import('/ui/state.js');
    return (await P.listEntries(ctx.store, ctx.proj.id))[0].tgt;
  });
  assert(fixed.includes('<BR>'), 'row 1 not fixed: ' + fixed);
  await tabTo('nav-build');
  await pg.keyboard.press('Enter');
  await pg.waitForSelector(tid('repack-file'));
  await tabTo('repack-file');
  const download = pg.waitForEvent('download');
  await pg.keyboard.press('Enter');
  const file = await download;
  assert(file.suggestedFilename() === 'k.ks', file.suggestedFilename());
  const text = fs.readFileSync(await file.path(), 'utf8');
  assert(text.includes('Dua') && text.includes('Tiga'), text);
});

await t('no page errors', async () => { assert(!errors.length, errors.join(' | ')); });

await b.close();
srv.close();
console.log(`\ne2e-editor tests: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
