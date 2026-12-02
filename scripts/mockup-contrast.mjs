// WCAG 2.x contrast for every text/background token pair used by the F2-A mockups.
// Reads docs/design/mockups/{hangat,netral}/style.css, prints a Markdown table, exits 1 on any failure.
// The per-element check in scripts/mockup-shots.mjs covers what this pair list might miss.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'docs/design/mockups');
const MOCKS = ['hangat', 'netral'];
const DARK = '@media (prefers-color-scheme: dark)';

// [foreground, background, minimum, where it appears]
export const PAIRS = [
  ['text', 'bg', 4.5, 'Teks utama di latar halaman'],
  ['text', 'surface', 4.5, 'Teks utama di kartu'],
  ['text', 'surface-2', 4.5, 'Teks utama di pill/bilah status'],
  ['text', 'field', 4.5, 'Teks naskah di kotak TL'],
  ['text', 'mark', 4.5, 'Teks yang disorot di Cek'],
  ['muted', 'bg', 4.5, 'Teks redup di latar halaman'],
  ['muted', 'surface', 4.5, 'Teks redup di kartu'],
  ['muted', 'surface-2', 4.5, 'Teks redup di pill/kepala tabel'],
  ['muted', 'ctx', 4.5, 'ID baris di baris konteks'],
  ['ctx-text', 'ctx', 4.5, 'Naskah baris konteks'],
  ['accent', 'bg', 4.5, 'Tautan aksen di latar halaman'],
  ['accent', 'surface', 4.5, 'Tautan/tombol ghost di kartu'],
  ['on-accent', 'accent', 4.5, 'Label tombol utama'],
  ['on-accent', 'accent-hover', 4.5, 'Label tombol utama (hover)'],
  ['on-accent-soft', 'accent-soft', 4.5, 'Navigasi aktif, chip filter aktif'],
  ['todo-fg', 'todo-bg', 4.5, 'Lencana todo'],
  ['draft-fg', 'draft-bg', 4.5, 'Lencana draft'],
  ['done-fg', 'done-bg', 4.5, 'Lencana done'],
  ['flag-fg', 'flag-bg', 4.5, 'Lencana flag'],
  ['draft-text', 'surface', 4.5, 'Teks peringatan di kartu'],
  ['draft-text', 'surface-2', 4.5, 'Teks peringatan di bilah status'],
  ['done-text', 'surface', 4.5, 'Teks OK di kartu'],
  ['done-text', 'surface-2', 4.5, 'Teks OK di bilah status'],
  ['flag-text', 'surface', 4.5, 'Teks galat/lewat wrap di kartu'],
  ['flag-text', 'ctx', 4.5, 'Meter lewat wrap di baris konteks'],
  ['tag-fg', 'tag-bg', 4.5, 'Chip tag <T1>/<BR>'],
  ['focus', 'bg', 3, 'Cincin fokus (non-teks) di latar'],
  ['focus', 'surface', 3, 'Cincin fokus (non-teks) di kartu'],
  ['accent', 'field', 3, 'Bingkai kotak TL aktif (non-teks)']
];

export function readTokens(css) {
  const at = css.indexOf(DARK);
  if (at < 0) throw new Error('dark media block missing');
  const grab = s => Object.fromEntries([...s.matchAll(/--v-([\w-]+):\s*(#[0-9a-f]{6})\s*;/gi)].map(m => [m[1], m[2].toLowerCase()]));
  const light = grab(css.slice(0, at));
  return { terang: light, gelap: { ...light, ...grab(css.slice(at)) } };
}

const lum = hex => {
  const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
export const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

function main() {
  const cols = [];
  for (const m of MOCKS) {
    const t = readTokens(fs.readFileSync(path.join(DIR, m, 'style.css'), 'utf8'));
    for (const mode of ['terang', 'gelap']) cols.push({ name: `${m[0].toUpperCase()}${m.slice(1)} ${mode}`, tok: t[mode] });
  }
  const fails = [];
  const rows = PAIRS.map(([fg, bg, min, where]) => {
    const cells = cols.map(c => {
      if (!c.tok[fg] || !c.tok[bg]) throw new Error(`${c.name}: missing --v-${fg} or --v-${bg}`);
      const r = ratio(c.tok[fg], c.tok[bg]);
      if (r < min) fails.push(`${c.name}: ${fg} on ${bg} = ${r.toFixed(2)} (< ${min})`);
      return `${r.toFixed(2)}${r < min ? ' ✗' : ''}`;
    });
    return `| ${where} | \`${fg}\` / \`${bg}\` | ${min}:1 | ${cells.join(' | ')} |`;
  });
  console.log(`| Pemakaian | Token (teks / latar) | Min | ${cols.map(c => c.name).join(' | ')} |`);
  console.log(`|---|---|---|${cols.map(() => '---:').join('|')}|`);
  console.log(rows.join('\n'));
  if (fails.length) {
    console.error(`\n${fails.length} pair(s) below minimum:\n  ${fails.join('\n  ')}`);
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
