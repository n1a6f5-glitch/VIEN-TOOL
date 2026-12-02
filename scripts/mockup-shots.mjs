// Screenshots of the F2-A design mockups: 2 mockups x 4 screens x 2 color schemes x 3 widths.
// Fails fast when a page overflows horizontally at 360px or any visible text is below 4.5:1.
// Dev-only (not part of npm test): node scripts/mockup-shots.mjs
/* global document, window, getComputedStyle -- lowContrast() runs inside the page */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'docs/design/mockups');
const OUT = path.join(DIR, 'shots');
const MOCKS = ['hangat', 'netral'];
const SCREENS = ['beranda', 'editor', 'cek', 'build'];
const MODES = [['terang', 'light'], ['gelap', 'dark']];
const SIZES = [[360, 800], [768, 1024], [1440, 900]];
const MAX_BYTES = 15_000_000;

// Runs in the page. Resolves each text node's background by compositing ancestor backgrounds.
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
    let col = [255, 255, 255, 1];
    for (let i = layers.length - 1; i >= 0; i--) col = over(layers[i], col);
    return col;
  };
  const bad = [];
  for (const el of document.body.querySelectorAll('*')) {
    const own = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
    if (!own) continue;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    if (r.width <= 1 || r.height <= 1 || cs.visibility === 'hidden' || !el.checkVisibility()) continue;
    const bg = bgOf(el);
    const fg = over(parse(cs.color), bg);
    const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05);
    if (ratio < 4.5) bad.push(`${ratio.toFixed(2)} "${el.textContent.trim().slice(0, 40)}" <${el.tagName.toLowerCase()} class="${el.className}">`);
  }
  return bad;
}

async function shootAll(browser, wideScale) {
  let bytes = 0;
  for (const [mode, scheme] of MODES) {
    for (const [w, h] of SIZES) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: w === 1440 ? wideScale : 2, colorScheme: scheme });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(String(e)));
      page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
      for (const m of MOCKS) {
        for (const s of SCREENS) {
          const name = `${m}-${s}-${mode}-${w}`;
          await page.goto(pathToFileURL(path.join(DIR, m, `${s}.html`)).href);
          await page.evaluate(() => document.fonts.ready);
          if (w === 360) {
            const { sw, iw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
            if (sw > iw) throw new Error(`horizontal overflow on ${m}/${s}.html (${mode}, 360px): scrollWidth ${sw} > innerWidth ${iw}`);
          }
          const bad = await page.evaluate(lowContrast);
          if (bad.length) throw new Error(`text below 4.5:1 on ${m}/${s}.html (${mode}, ${w}px):\n  ${bad.join('\n  ')}`);
          if (errors.length) throw new Error(`console errors on ${m}/${s}.html: ${errors.join('; ')}`);
          const file = path.join(OUT, `${name}.png`);
          // Grow the viewport to the page height so sticky rail/bottom nav land where a
          // reader expects them; fullPage alone pins them to the original viewport.
          const full = await page.evaluate(() => document.documentElement.scrollHeight);
          await page.setViewportSize({ width: w, height: Math.max(h, full) });
          await page.screenshot({ path: file, fullPage: true });
          await page.setViewportSize({ width: w, height: h });
          bytes += fs.statSync(file).size;
        }
      }
      await ctx.close();
    }
  }
  return bytes;
}

fs.mkdirSync(OUT, { recursive: true });
for (const f of fs.readdirSync(OUT)) if (f.endsWith('.png')) fs.unlinkSync(path.join(OUT, f));
const browser = await chromium.launch();
try {
  let bytes = await shootAll(browser, 2);
  let note = '1440px at 2x';
  if (bytes > MAX_BYTES) {
    // Keep the repo light: the widest shots are the largest and still readable at 1x.
    bytes = await shootAll(browser, 1);
    note = '1440px at 1x (2x exceeded 15 MB)';
  }
  const n = fs.readdirSync(OUT).filter(f => f.endsWith('.png')).length;
  console.log(`${n} screenshots, ${(bytes / 1e6).toFixed(1)} MB, ${note}`);
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await browser.close();
}
