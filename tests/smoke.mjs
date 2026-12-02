// Browser smoke: workspace -> import -> edit -> backup/restore -> fix tags -> find & replace + undo -> repack.
// Real IndexedDB + service worker, headless Chromium, run once per viewport. Selectors use data-testid only.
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

const VIEWPORTS = [{ width: 390, height: 800 }, { width: 1280, height: 800 }];
const TL = 'Selamat pagi';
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
  await pg.waitForSelector(`.legacy-host[data-route="${route}"]`);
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
  await pg.waitForSelector(tid('entry-card'));
}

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
    await pg.setInputFiles(tid('import-file-input'), 'tests/fixtures/sample.ks');
    const imp = await waitToast(pg, /baris dimuat/);
    const lines = parseInt(imp, 10);
    ck(`${tag} import sample.ks yields 3 lines`, lines === 3, imp);
    await pg.waitForSelector(tid('busy'), { state: 'detached', timeout: 10000 });
    ck(`${tag} import shows busy overlay and hides it afterwards`, await busySeen(pg) && !(await pg.$(tid('busy'))));

    await openEditor(pg);
    const cards = await pg.$$(tid('entry-card'));
    ck(`${tag} editor shows 3 cards`, cards.length === 3, String(cards.length));
    const card2 = pg.locator(tid('entry-card')).nth(1);
    await card2.locator(tid('entry-tgt')).fill(TL);
    await card2.locator(tid('entry-done')).click();
    await pg.waitForFunction(() => document.querySelectorAll('[data-testid="entry-card"]')[1].classList.contains('done'));
    ck(`${tag} second card marked done`, (await pg.locator(tid('entry-card')).nth(1).locator(tid('entry-done')).textContent()) === 'Buka lagi');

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
    ck(`${tag} restored workspace keeps the translation`, (await pg.locator(tid('entry-card')).nth(1).locator(tid('entry-tgt')).inputValue()) === TL);

    await pg.click(tid('fix-tags'));
    const fx = await waitToast(pg, /Tag diperbaiki di \d+ baris/);
    ck(`${tag} fix all tags runs`, /Tag diperbaiki di \d+ baris/.test(fx), fx);

    await pg.click(tid('find-replace-open'));
    await pg.fill(tid('fr-find'), 'Selamat');
    await pg.fill(tid('fr-replace'), 'Halo');
    await pg.waitForFunction(() => /1 kemunculan di 1 baris/.test(document.querySelector('[data-testid="fr-info"]').textContent));
    await pg.click(tid('fr-apply'));
    await pg.waitForFunction(() => /^Diganti/.test(document.querySelector('[data-testid="fr-result"]').textContent));
    ck(`${tag} find & replace replaces one occurrence`, /Diganti 1 kemunculan di 1 baris/.test(await pg.textContent(tid('fr-result'))), await pg.textContent(tid('fr-result')));
    await pg.click(tid('fr-undo'));
    await pg.waitForFunction(() => /^Dikembalikan/.test(document.querySelector('[data-testid="fr-result"]').textContent));
    ck(`${tag} undo restores one line`, /Dikembalikan 1 baris/.test(await pg.textContent(tid('fr-result'))), await pg.textContent(tid('fr-result')));
    await pg.click(tid('fr-close'));
    await pg.waitForSelector(tid('modal-find-replace'), { state: 'detached' });
    await pg.waitForSelector(tid('entry-card'));
    ck(`${tag} translation is back after undo`, (await pg.locator(tid('entry-card')).nth(1).locator(tid('entry-tgt')).inputValue()) === TL);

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
