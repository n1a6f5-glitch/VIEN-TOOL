// tests/ui-contract.mjs — gagal bila UI/app memakai simbol yang tidak diekspor modul tujuannya.
// Menangkap: P.namaFungsi (namespace import), import { a, b } from '...', dan import * as X.
// Jalankan: node tests/ui-contract.mjs   (exit code 1 bila ada simbol hilang)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scanFiles = [
  path.join(root, 'app.js'),
  ...fs.readdirSync(path.join(root, 'ui'), { recursive: true }).filter(f => f.endsWith('.js')).map(f => path.join(root, 'ui', f))
];

const stripComments = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');

// Nama ekspor modul: modul core diimpor sungguhan (aman di Node), modul lain dibaca statis.
const exportCache = new Map();
async function exportsOf(file) {
  if (exportCache.has(file)) return exportCache.get(file);
  let names;
  const rel = path.relative(root, file).replace(/\\/g, '/');
  if (rel.startsWith('core/')) {
    names = new Set(Object.keys(await import(pathToFileURL(file).href)));
  } else {
    const src = stripComments(fs.readFileSync(file, 'utf8'));
    names = new Set();
    for (const m of src.matchAll(/export\s+(?:async\s+)?(?:function\*?|class|const|let|var)\s+([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
    for (const m of src.matchAll(/export\s*\{([^}]*)\}/g)) {
      for (const part of m[1].split(',')) {
        const p = part.trim(); if (!p) continue;
        const as = p.split(/\s+as\s+/);
        names.add((as[1] || as[0]).trim());
      }
    }
    if (/export\s+default\b/.test(src)) names.add('default');
  }
  exportCache.set(file, names);
  return names;
}

const problems = [];
let checked = 0;

for (const file of scanFiles) {
  const src = stripComments(fs.readFileSync(file, 'utf8'));
  const rel = path.relative(root, file).replace(/\\/g, '/');

  // import { a, b as c } from './x.js'
  for (const m of src.matchAll(/import\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/g)) {
    if (!m[2].startsWith('.')) continue;
    const target = path.resolve(path.dirname(file), m[2]);
    if (!fs.existsSync(target)) { problems.push(`${rel}: modul tidak ada: ${m[2]}`); continue; }
    const have = await exportsOf(target);
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/)[0].trim(); if (!name) continue;
      checked++;
      if (!have.has(name)) problems.push(`${rel}: import { ${name} } dari ${m[2]} tidak diekspor`);
    }
  }

  // import * as P from './x.js'  → semua P.nama harus ada
  for (const m of src.matchAll(/import\s*\*\s*as\s+([A-Za-z_$][\w$]*)\s+from\s*['"]([^'"]+)['"]/g)) {
    if (!m[2].startsWith('.')) continue;
    const alias = m[1];
    const target = path.resolve(path.dirname(file), m[2]);
    if (!fs.existsSync(target)) { problems.push(`${rel}: modul tidak ada: ${m[2]}`); continue; }
    const have = await exportsOf(target);
    const used = new Set([...src.matchAll(new RegExp(`\\b${alias.replace(/\$/g, '\\$')}\\.([A-Za-z_$][\\w$]*)`, 'g'))].map(x => x[1]));
    for (const name of used) {
      checked++;
      if (!have.has(name)) problems.push(`${rel}: ${alias}.${name} dipanggil tetapi ${m[2]} tidak mengekspornya`);
    }
  }
}

if (problems.length) {
  console.error(`ui-contract: ${problems.length} masalah dari ${checked} simbol diperiksa`);
  for (const p of problems) console.error('  GAGAL  ' + p);
  process.exit(1);
}
console.log(`ui-contract: ${checked} simbol diperiksa, semua ada.`);
