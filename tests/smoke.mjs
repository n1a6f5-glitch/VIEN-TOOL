// Browser smoke: workspace -> import -> translate with the keyboard -> backup/restore -> Cek: fix tags -> find & replace
// + undo -> repack.
// Real IndexedDB + service worker, headless Chromium, run once per viewport. Selectors use data-testid only.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { waitAsync, waitRoute } from './wait.mjs';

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

const VIEWPORTS = [{ width: 390, height: 800 }, { width: 1280, height: 800 }];
const TL = 'Selamat pagi';
// Line 4 has a tag inside its text.
const SCRIPT = Buffer.concat([fs.readFileSync('tests/fixtures/sample.ks'), Buffer.from('「今日は[heart]晴れ」[l][r]')]);
const checks = [];
const ck = (label, ok, extra = '') => { checks.push(ok); console.log((ok ? '  ok  ' : 'FAIL  ') + label + (ok ? '' : ' ' + extra)); };
const tid = id => `[data-testid="${id}"]`;

// Repacked scripts keep the source encoding; sniff the BOM so the check works for UTF-8 and UTF-16LE alike.
function decode(buf) {
  if (buf[0] === 0xFF && buf[1] === 0xFE) return new TextDecoder('utf-16le').decode(buf.subarray(2));
  return new TextDecoder('utf-8').decode(buf);
}

async function waitToast(pg, re) {
  await pg.waitForFunction(src => new RegExp(src).test(document.querySelector('[data-testid="toast"]').textContent), re.source, { timeout: 10000 });
  return pg.textContent(tid('toast'));
}

// A small restore finishes faster than polling can catch, so record overlay appearances with a MutationObserver.
async function watchBusy(pg) {
  await pg.evaluate(() => {
    window.__busySeen = false;
    if (window.__busyObs) window.__busyObs.disconnect();
    window.__busyObs = new MutationObserver(() => { if (document.querySelector('[data-testid="busy"]')) window.__busySeen = true; });
    window.__busyObs.observe(document.body, { childList: true, subtree: true });
  });
}
const busySeen = pg => pg.evaluate(() => window.__busySeen === true);

// Shell navigation: the rail (wide) or bottom nav holds nav-<route>; on narrow screens the rest sits in
// the "Lainnya" sheet behind nav-more.
async function go(pg, route) {
  const item = pg.locator(tid('nav-' + route));
  if (!(await item.isVisible())) await pg.click(tid('nav-more'));
  await pg.click(tid('nav-' + route));
  await waitRoute(pg, route);
}

async function openWorkspaceModal(pg) {
  await pg.click(tid('project-picker'));
  await pg.click(tid('ws-open'));
  await pg.waitForSelector(tid('modal-workspace'));
}

async function newWorkspace(pg, name) {
  await openWorkspaceModal(pg);
  await pg.fill(tid('ws-new-name'), name);
  await pg.click(tid('ws-new'));
  await pg.waitForSelector(tid('modal-workspace'), { state: 'detached' });
}

async function openEditor(pg) {
  await go(pg, 'editor');
  await pg.waitForSelector(tid('editor-row'));
}

const tl = (pg, gid) => pg.locator(`${tid('editor-row')}[data-gid="${gid}"] ${tid('editor-tl')}`);
// Stored translation and status per line.
const stored = pg => pg.evaluate(async () => {
  const { ctx } = await import('/ui/state.js');
  return (await ctx.store.where('entries', 'pid', ctx.proj.id)).sort((a, b) => a.gid - b.gid).map(e => [e.tgt, e.status]);
});

async function run(viewport) {
  const tag = `[${viewport.width}x${viewport.height}]`;
  const b = await chromium.launch();
  const bctx = await b.newContext({ acceptDownloads: true, viewport });
  const pg = await bctx.newPage();
  const errors = [];
  pg.on('pageerror', e => errors.push(String(e)));
  pg.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

  try {
    await pg.goto(base);
    await pg.waitForSelector(tid('project-picker'));

    await newWorkspace(pg, 'Tes');
    await go(pg, 'impor');
    await watchBusy(pg);
    await pg.setInputFiles(tid('import-file-input'), { name: 'sample.ks', mimeType: 'text/plain', buffer: SCRIPT });
    const imp = await waitToast(pg, /baris dimuat/);
    const lines = parseInt(imp, 10);
    ck(`${tag} import yields 4 lines`, lines === 4, imp);
    await pg.waitForSelector(tid('busy'), { state: 'detached', timeout: 10000 });
    ck(`${tag} import shows busy overlay and hides it afterwards`, await busySeen(pg) && !(await pg.$(tid('busy'))));

    await openEditor(pg);
    ck(`${tag} editor shows 4 rows`, await pg.locator(tid('editor-row')).count() === 4);
    await tl(pg, 2).focus();
    for (const [gid, text] of [[2, TL], [3, 'Ini narasi'], [4, 'Hari ini cerah']]) {
      await pg.waitForFunction(g => document.activeElement.matches(`[data-gid="${g}"] [data-testid="editor-tl"]`), gid);
      await pg.keyboard.type(text);
      await pg.keyboard.press('Control+Enter');
    }
    await waitAsync(pg, async () => {
      const { ctx } = await import('/ui/state.js');
      return (await ctx.store.where('entries', 'pid', ctx.proj.id)).filter(e => e.tgt).length === 3;
    });
    const typed = await stored(pg);
    ck(`${tag} lines translated and finished with the keyboard`, typed[1].join() === TL + ',done' && typed[2][1] === 'done', JSON.stringify(typed));

    await openWorkspaceModal(pg);
    await pg.waitForFunction(() => /^Penyimpanan: [\d.]+ MB dari [\d.]+ MB \(persist: (ya|tidak)\)/.test((document.querySelector('[data-testid="ws-storage"]') || {}).textContent || ''), null, { timeout: 10000 });
    ck(`${tag} workspace modal shows storage usage and persist state`, true);
    const [bk] = await Promise.all([
      pg.waitForEvent('download'),
      pg.click(`${tid('ws-row')}[data-ws-name="Tes"] ${tid('ws-backup')}`)
    ]);
    const bkPath = await bk.path();
    const bkBytes = fs.readFileSync(bkPath);
    ck(`${tag} backup download is a non-empty ZIP`, bkBytes.length > 0 && bkBytes[0] === 0x50 && bkBytes[1] === 0x4B, String(bkBytes.length));
    await pg.keyboard.press('Escape');

    await newWorkspace(pg, 'Tes 2');
    await openWorkspaceModal(pg);
    await watchBusy(pg);
    await pg.setInputFiles(tid('ws-restore-input'), { name: 'rusak.zip', mimeType: 'application/zip', buffer: Buffer.from('bukan backup') });
    const bad = await waitToast(pg, /Bukan file backup VIEN TOOL yang valid/);
    await pg.waitForSelector(tid('busy'), { state: 'detached', timeout: 10000 });
    ck(`${tag} failed restore shows busy overlay, then hides it and toasts the error`, await busySeen(pg) && !(await pg.$(tid('busy'))), bad);

    await watchBusy(pg);
    await pg.setInputFiles(tid('ws-restore-input'), bkPath);
    const rs = await waitToast(pg, /Dipulihkan "/);
    const m = /\((\d+) baris\)/.exec(rs);
    ck(`${tag} restore toast reports the same line count`, !!m && Number(m[1]) === lines, rs);
    await pg.waitForSelector(tid('busy'), { state: 'detached', timeout: 10000 });
    ck(`${tag} restore shows busy overlay and hides it afterwards`, await busySeen(pg) && !(await pg.$(tid('busy'))));

    await openEditor(pg);
    ck(`${tag} restored workspace keeps the translation`, await tl(pg, 2).inputValue() === TL);

    await go(pg, 'cek');
    const tagIssues = n => pg.locator(`${tid('qc-group-tag')} ${tid('qc-count')}`, { hasText: new RegExp(`^${n}$`) }).waitFor({ timeout: 10000 });
    await tagIssues(1);
    await pg.click(tid('qc-group-tag'));
    await pg.click(tid('qc-fix-all'));
    await tagIssues(0);
    const fixed = await stored(pg);
    ck(`${tag} Cek finds the missing tag and repairs it`, /<T1>/.test(fixed[3][0]), JSON.stringify(fixed));

    await pg.keyboard.press('Control+h');
    await pg.fill(tid('fr-find'), 'Selamat');
    await pg.fill(tid('fr-replace'), 'Halo');
    await pg.locator(`${tid('fr-info')}:has-text("1 kemunculan di 1 baris")`).waitFor();
    await pg.click(tid('fr-apply'));
    await pg.locator(`${tid('fr-result')}:has-text("1 kemunculan di 1 baris")`).waitFor();
    ck(`${tag} find & replace changes the line`, (await stored(pg))[1][0] === 'Halo pagi');
    await pg.locator(`${tid('fr-undo')}:has-text("Selamat")`).click();
    await waitAsync(pg, async () => {
      const { ctx } = await import('/ui/state.js');
      return (await ctx.store.where('entries', 'pid', ctx.proj.id)).some(e => e.tgt === 'Selamat pagi');
    });
    ck(`${tag} undo brings back every line`, JSON.stringify(await stored(pg)) === JSON.stringify(fixed), JSON.stringify(await stored(pg)));
    await pg.keyboard.press('Escape');
    await pg.waitForSelector(tid('fr-find'), { state: 'detached' });

    await go(pg, 'build');
    const [dl] = await Promise.all([pg.waitForEvent('download'), pg.click(tid('repack-file'))]);
    const out = decode(fs.readFileSync(await dl.path()));
    ck(`${tag} repacked script contains the translation`, out.includes(TL), out.slice(0, 160));
  } catch (err) {
    ck(`${tag} scenario completed`, false, String(err && err.stack || err));
  } finally {
    ck(`${tag} no console/page errors`, !errors.length, errors.join(' | '));
    await b.close();
  }
}

for (const vp of VIEWPORTS) await run(vp);
srv.close();
const ok = checks.every(Boolean);
console.log(ok ? 'SMOKE OK' : 'SMOKE FAIL');
process.exit(ok ? 0 : 1);
