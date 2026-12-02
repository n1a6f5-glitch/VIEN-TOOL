// Regenerates the VERSION/SHELL block in sw.js. sw.js is a classic script and cannot import
// core/version.js, so the version and precache list are written into it here instead.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const BEGIN = '// <GENERATED:BEGIN>';
export const END = '// <GENERATED:END>';

const walk = (dir, test) => {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return [];
  return fs.readdirSync(abs, { recursive: true, withFileTypes: true })
    .filter(d => d.isFile() && test(d.name))
    .map(d => path.relative(ROOT, path.join(d.parentPath ?? d.path, d.name)).split(path.sep).join('/'));
};

export function listShellFiles() {
  const files = [
    ...['index.html', 'app.js', 'manifest.json'].filter(f => fs.existsSync(path.join(ROOT, f))),
    ...walk('core', n => n.endsWith('.js')),
    ...walk('ui', n => /\.(js|css)$/.test(n)),
    ...walk('vendor', n => n.endsWith('.js')),
    ...walk('icons', () => true)
  ];
  return ['./', ...[...new Set(files)].sort().map(f => './' + f)];
}

export async function readVersion() {
  return (await import(pathToFileURL(path.join(ROOT, 'core/version.js')).href)).VERSION;
}

export function renderBlock(version, shell, eol = '\n') {
  return [
    BEGIN,
    `const VERSION = 'vien-v${version}';`,
    'const SHELL = [',
    ...shell.map((f, i) => `  '${f}'${i < shell.length - 1 ? ',' : ''}`),
    '];',
    END
  ].join(eol);
}

async function main() {
  const swPath = path.join(ROOT, 'sw.js');
  const src = fs.readFileSync(swPath, 'utf8');
  const eol = src.includes('\r\n') ? '\r\n' : '\n';
  const a = src.indexOf(BEGIN), b = src.indexOf(END);
  if (a < 0 || b < a) throw new Error(`sw.js is missing ${BEGIN} / ${END} markers`);
  const shell = listShellFiles();
  const out = src.slice(0, a) + renderBlock(await readVersion(), shell, eol) + src.slice(b + END.length);
  if (out !== src) fs.writeFileSync(swPath, out);
  console.log(`sw.js: ${shell.length} shell entries${out === src ? ' (unchanged)' : ''}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
