// Browser checks for the component gallery (ui/gallery.html): every component renders without console
// errors, controls are reachable by keyboard with a visible focus ring, Dialog/Sheet close on Esc and
// return focus, VirtualList keeps the DOM small with 40,000 items, and all visible text meets 4.5:1 in
// light/dark x comfy/compact. Run: node tests/ui-components.mjs (part of npm run smoke).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const root = path.resolve('.');
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml' };
const srv = http.createServer((q, r) => {
  const p = path.join(root, decodeURIComponent(q.url.split('?')[0]));
  fs.readFile(p, (e, d) => {
    if (e) { r.writeHead(404); r.end(); return; }
    r.writeHead(200, { 'content-type': types[path.extname(p)] || 'application/octet-stream' });
    r.end(d);
  });
}).listen(0);
const url = `http://localhost:${srv.address().port}/ui/gallery.html`;

let pass = 0, fail = 0;
const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n     ' + String(e.message).split('\n').slice(0, 12).join('\n     ')); } };
const assert = (ok, msg) => { if (!ok) throw new Error(msg); };

const COMPONENTS = ['Button', 'IconButton', 'Field', 'Select', 'Tabs', 'Dialog', 'Sheet', 'Toast', 'Progress', 'Chip', 'EmptyState', 'Tree', 'VirtualList', 'Typography'];

// Runs in the page: every visible element with its own text, contrast against its composited background.
function lowContrast() {
  const parse = c => {
    const m = /rgba?\(([^)]+)\)/.exec(c);
    if (!m) return null;
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return [p[0], p[1], p[2], p[3] ?? 1];
  };
  const over = (top, bot) => [0, 1, 2].map(i => top[i] * top[3] + bot[i] * (1 - top[3])).concat(1);
  const lum = c => {
    const f = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
  };
  const bgOf = el => {
    const layers = [];
    for (let e = el; e; e = e.parentElement) {
      const c = parse(getComputedStyle(e).backgroundColor);
      if (c && c[3] > 0) { layers.push(c); if (c[3] >= 1) break; }
    }
    let col = parse(getComputedStyle(document.documentElement).backgroundColor) || [255, 255, 255, 1];
    if (col[3] < 1) col = over(col, [255, 255, 255, 1]);
    for (let i = layers.length - 1; i >= 0; i--) col = over(layers[i], col);
    return col;
  };
  const bad = [];
  for (const el of document.body.querySelectorAll('*')) {
    if (!['SCRIPT', 'STYLE'].includes(el.tagName) && [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (r.width <= 1 || r.height <= 1 || cs.visibility === 'hidden' || !el.checkVisibility()) continue;
      const bg = bgOf(el);
      const fg = over(parse(cs.color), bg);
      const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
      const ratio = (a + 0.05) / (b + 0.05);
      if (ratio < 4.5) bad.push(`${ratio.toFixed(2)} "${el.textContent.trim().slice(0, 40)}" <${el.tagName.toLowerCase()} class="${el.className}">`);
    }
  }
  return bad;
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const pg = await ctx.newPage();
const errors = [];
pg.on('pageerror', e => errors.push(String(e)));
pg.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

try {
  await pg.goto(url);
  await pg.waitForSelector('body[data-ready="1"]', { timeout: 10000 });

  await t('every component section renders content', async () => {
    for (const name of COMPONENTS) {
      const n = await pg.$$eval(`[data-component="${name}"] *`, els => els.length);
      assert(n > 2, `${name}: section missing or empty (${n} nodes)`);
    }
  });

  await t('buttons, inputs, textarea and select are reachable with Tab and show a focus ring', async () => {
    const want = new Set(['g-btn-primary', 'g-input', 'g-textarea', 'g-select']);
    await pg.evaluate(() => document.activeElement && document.activeElement.blur());
    for (let i = 0; i < 80 && want.size; i++) {
      await pg.keyboard.press('Tab');
      const info = await pg.evaluate(() => {
        const el = document.activeElement;
        const cs = getComputedStyle(el);
        return { id: el.getAttribute('data-testid'), outline: cs.outlineStyle, width: parseFloat(cs.outlineWidth) };
      });
      if (want.has(info.id)) {
        assert(info.outline !== 'none' && info.width >= 2, `${info.id}: focus ring missing (${info.outline} ${info.width}px)`);
        want.delete(info.id);
      }
    }
    assert(!want.size, `not reached by Tab: ${[...want].join(', ')}`);
  });

  await t('Dialog and Sheet open, close on Esc, and return focus to the opener', async () => {
    for (const [btn, dlg] of [['g-open-dialog', 'g-dialog'], ['g-open-sheet', 'g-sheet']]) {
      await pg.focus(`[data-testid="${btn}"]`);
      await pg.keyboard.press('Enter');
      await pg.waitForSelector(`[data-testid="${dlg}"][open]`);
      const inside = await pg.evaluate(id => document.querySelector(`[data-testid="${id}"]`).contains(document.activeElement), dlg);
      assert(inside, `${dlg}: focus did not move into the dialog`);
      await pg.keyboard.press('Escape');
      await pg.waitForSelector(`[data-testid="${dlg}"]:not([open])`, { state: 'attached' });
      const back = await pg.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-testid'));
      assert(back === btn, `${dlg}: focus returned to ${back}, expected ${btn}`);
    }
  });

  await t('VirtualList with 40,000 items keeps fewer than 100 DOM nodes while scrolling', async () => {
    const sel = '[data-testid="g-vlist"]';
    const count = () => pg.$$eval(`${sel} *`, els => els.length);
    const n0 = await count();
    const size = await pg.$eval(`${sel} [role="listitem"]`, el => el.getAttribute('aria-setsize'));
    assert(size === '40000', `aria-setsize ${size}`);
    assert(n0 < 100, `top: ${n0} nodes`);
    for (const frac of [0.5, 1]) {
      // Newly measured rows change the total height, so repeat the scroll until it settles (as a user would).
      for (let k = 0; k < 4; k++) {
        await pg.$eval(sel, (el, f) => { el.scrollTop = (el.scrollHeight - el.clientHeight) * f; }, frac);
        await pg.waitForTimeout(150);
      }
      const n = await count();
      const idx = await pg.$$eval(`${sel} [data-index]`, els => Math.max(...els.map(e => +e.dataset.index)));
      assert(n < 100, `scroll ${frac}: ${n} nodes`);
      assert(frac === 1 ? idx === 39999 : idx > 15000 && idx < 25000, `scroll ${frac}: last rendered index ${idx}`);
    }
  });

  for (const theme of ['light', 'dark']) {
    for (const density of ['', 'compact']) {
      await t(`all visible text >= 4.5:1 (${theme}${density ? ', ' + density : ''})`, async () => {
        await pg.selectOption('[data-testid="g-theme"]', theme);
        await pg.selectOption('[data-testid="g-density"]', density);
        await pg.waitForFunction(([th, de]) => document.documentElement.getAttribute('data-theme') === th &&
          (document.documentElement.getAttribute('data-density') || '') === de, [theme, density]);
        await pg.waitForTimeout(400); // let color transitions (≤ 200 ms) finish before measuring
        const bad = await pg.evaluate(lowContrast);
        assert(!bad.length, bad.join('\n'));
      });
    }
  }

  await t('no console errors', async () => assert(!errors.length, errors.join('\n')));
} finally {
  await browser.close();
  srv.close();
}

console.log(`ui-components: ${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
