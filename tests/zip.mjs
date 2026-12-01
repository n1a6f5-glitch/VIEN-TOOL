import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process'; import assert from 'node:assert/strict';
import { zip, zipBlob, createZipWriter, crc32, normZipPath } from '../core/zip.js';
assert.equal(crc32(new TextEncoder().encode('123456789')), 0xCBF43926);
assert.equal(normZipPath('\\scn\\ch01//a.scn'), 'scn/ch01/a.scn');
const z = zip([
  { name: 'a/日本語.txt', bytes: new TextEncoder().encode('halo') },
  { path: 'scn\\sub/ch01/scene10.scn', name: 'scene10.scn', bytes: new TextEncoder().encode('isi-scn') },
  { name: 'b.bin', bytes: new Uint8Array([0, 1, 2, 255]) },
  { name: 'empty', bytes: new Uint8Array(0) }
]);
// The external unzip CLI is the independent validator; it is often missing on Windows, so only that part is skipped.
const unzipProbe = spawnSync('unzip', ['-v']);
if (!unzipProbe.error && unzipProbe.status === 0) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vien-'));
  try {
    const zf = path.join(tmp, 't.zip');
    fs.writeFileSync(zf, z);
    const out = execFileSync('unzip', ['-t', zf]).toString(); assert.match(out, /No errors/);
    assert.equal(execFileSync('unzip', ['-p', zf, 'a/日本語.txt']).toString(), 'halo');
    assert.equal(execFileSync('unzip', ['-p', zf, 'scn/sub/ch01/scene10.scn']).toString(), 'isi-scn');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
} else {
  console.log('SKIP unzip check');
}
const blob = zipBlob([{ path: 'x/y/z.txt', bytes: new TextEncoder().encode('ok') }]);
assert.ok(blob.size > 30);
const w = createZipWriter(); w.add('dir/f.txt', new TextEncoder().encode('tes'));
assert.equal(w.toUint8Array().length > 30, true);
console.log('zip ok');
