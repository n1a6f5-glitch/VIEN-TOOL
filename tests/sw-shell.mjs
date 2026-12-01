// Guards the service worker precache list and the single version source against drift.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, BEGIN, END, listShellFiles, readVersion } from '../scripts/gen-shell.mjs';

let pass = 0, fail = 0;
const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n     ' + String(e.stack || e.message).split('\n').slice(0, 6).join('\n     ')); } };

const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
const VERSION = await readVersion();
const block = sw.slice(sw.indexOf(BEGIN), sw.indexOf(END));
const SHELL = [...block.matchAll(/^\s*'([^']+)',?\s*$/gm)].map(m => m[1]);
const exists = f => f === './' || fs.existsSync(path.join(ROOT, f));

await t('sw.js SHELL matches the scanned files exactly (run npm run gen:shell)', async () => {
  assert.ok(sw.includes(BEGIN) && sw.includes(END), 'generated markers present');
  const want = listShellFiles();
  assert.deepEqual(want.filter(f => !SHELL.includes(f)), [], 'missing from SHELL');
  assert.deepEqual(SHELL.filter(f => !exists(f)), [], 'SHELL entries without a file');
  assert.deepEqual(SHELL, want);
});

await t('package.json version equals core/version.js', async () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.version, VERSION);
});

await t('sw.js cache name uses vien-v<VERSION>', async () => {
  assert.ok(sw.includes(`'vien-v${VERSION}'`), `expected vien-v${VERSION} in sw.js`);
});

await t('every manifest icon exists on disk and is precached', async () => {
  const mf = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const icons = (mf.icons || []).map(i => './' + i.src.replace(/^\.?\//, ''));
  assert.ok(icons.length > 0, 'manifest lists icons');
  assert.deepEqual(icons.filter(f => !exists(f)), [], 'manifest icons missing on disk');
  assert.deepEqual(icons.filter(f => !SHELL.includes(f)), [], 'manifest icons missing from SHELL');
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
