// Tests for core/zip.js readZip and core/backup.js v3 (ZIP) backups, legacy import and failure cleanup.
// Storage-dependent cases run on both the memory store and the IndexedDB store (fake-indexeddb).
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { createMemoryStore, createIdbStore } from '../core/db.js';
import * as P from '../core/project.js';
import * as B from '../core/backup.js';
import { createZipWriter, readZip, zip, crc32 } from '../core/zip.js';
import { VERSION } from '../core/version.js';

let pass = 0, fail = 0;
const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n     ' + String(e.stack || e.message).split('\n').slice(0, 6).join('\n     ')); } };
const enc = s => new TextEncoder().encode(s);
const KS = 'ふふ[heart]ですね[p]\r\n\r\n#太郎\r\n「やあ」[l][r]\r\n続き[p]\r\n';
const TXT = '【太郎】\n「やあ」\n【花子】\n「こんにちは」\n';
const TABLES = ['projects', 'files', 'blobs', 'entries', 'orphans'];
const INVALID = /Bukan file backup VIEN TOOL yang valid/;

let dbSeq = 0;
const ADAPTERS = [
  ['memory', () => createMemoryStore()],
  ['indexeddb', () => createIdbStore('vien-backup-test-' + (++dbSeq))]
];

const sha = v => createHash('sha256').update(typeof v === 'string' ? v : JSON.stringify(v)).digest('hex');
const canonEntries = es => sha([...es].sort((a, b) => a.gid - b.gid).map(e => [e.gid, e.idx, e.name, e.src, e.tgt, e.tgtName, e.status, e.kind, e.note ?? null]));
const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const dump = async st => {
  const out = {};
  for (const tb of TABLES) out[tb] = (await st.all(tb)).sort(byId).map(r => (r.bytes ? { ...r, bytes: [...r.bytes] } : r));
  return sha(out);
};
const pidRows = async (st, pid) => { let n = 0; for (const tb of TABLES) n += (await st.all(tb)).filter(r => r.pid === pid || (tb === 'projects' && r.id === pid)).length; return n; };

async function seed(st, name = 'Proyek Backup') {
  const p = await P.createProject(st, name);
  await P.addFile(st, p.id, 'a.ks', enc(KS), { path: 'scn/日本/a.ks' });
  await P.addFile(st, p.id, 'b.txt', enc(TXT));
  const es = await P.listEntries(st, p.id);
  await P.setTranslation(st, es[0].id, { tgt: 'Fufu<T1>desu', status: 'done' });
  await P.setTranslation(st, es[1].id, { tgt: 'Hai' });
  const e2 = await st.get('entries', es[2].id); e2.note = 'cek nama'; e2.status = 'flag'; await st.put('entries', e2);
  await P.recount(st, p.id);
  const proj = await st.get('projects', p.id); proj.lastUndo = { items: [] }; await st.put('projects', proj);
  return p;
}

// Hand-built single-entry ZIP so DEFLATE data comes from zlib, not from our own writer.
function rawZip(name, data, { method = 8, payload = method === 8 ? zlib.deflateRawSync(data) : data } = {}) {
  const nm = enc(name), crc = crc32(data);
  const lh = Buffer.alloc(30), ch = Buffer.alloc(46), end = Buffer.alloc(22);
  lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(method, 8);
  lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(payload.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nm.length, 26);
  ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(method, 10);
  ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(payload.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(0, 42);
  const cdOff = 30 + nm.length + payload.length;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(46 + nm.length, 12); end.writeUInt32LE(cdOff, 16);
  return new Uint8Array(Buffer.concat([lh, nm, payload, ch, nm, end]));
}
const cdPos = z => { for (let i = z.length - 22; i >= 0; i--) if (z[i] === 0x50 && z[i + 1] === 0x4B && z[i + 2] === 0x01 && z[i + 3] === 0x02) return i; return -1; };

// ---------- readZip ----------

await t('readZip ↔ writer: STORE + deflate, Japanese names, Uint8Array and Blob sources', async () => {
  const big = enc('テキスト '.repeat(5000));
  const w = createZipWriter();
  w.add('a/日本語.txt', enc('halo'));
  w.add('bin/x.bin', new Uint8Array([0, 1, 2, 255]));
  w.add('empty', new Uint8Array(0));
  await w.add('big.txt', big, { deflate: true });
  await w.addParts('parts.ndjson', [enc('{"a":1}\n'), enc('{"b":2}\n')], { deflate: true });
  await w.addParts('stored.ndjson', [enc('x\n'), enc('y\n')]);
  const blob = w.toBlob();
  for (const src of [blob, new Uint8Array(await blob.arrayBuffer())]) {
    const z = await readZip(src);
    assert.deepEqual(z.names, ['a/日本語.txt', 'bin/x.bin', 'empty', 'big.txt', 'parts.ndjson', 'stored.ndjson']);
    assert.equal(await z.readText('a/日本語.txt'), 'halo');
    assert.deepEqual([...await z.read('bin/x.bin')], [0, 1, 2, 255]);
    assert.equal((await z.read('empty')).length, 0);
    assert.deepEqual(await z.read('big.txt'), big);
    assert.equal(z.size('big.txt'), big.length);
    assert.equal(await z.readText('parts.ndjson'), '{"a":1}\n{"b":2}\n');
    assert.equal(await z.readText('stored.ndjson'), 'x\ny\n');
    assert.equal(z.has('nope'), false);
    await assert.rejects(() => z.read('nope'), /tidak ada/);
  }
  // The deflated member really is compressed (method 8), not silently stored.
  const u8 = new Uint8Array(await blob.arrayBuffer());
  assert.ok(u8.length < big.length / 2, 'deflate shrinks repetitive text');
});

await t('readZip reads a DEFLATE member produced by zlib.deflateRawSync', async () => {
  const data = enc('こんにちは世界\n'.repeat(200));
  const z = await readZip(rawZip('scn/会話.txt', data));
  assert.deepEqual(await z.read('scn/会話.txt'), data);
});

await t('readZip rejects corrupt CRC, zip-slip names, ZIP64 and encryption', async () => {
  const good = zip([{ name: 'a.txt', bytes: enc('abcdef') }]);
  const bad = good.slice(); bad[30 + 5] ^= 0xFF;
  await assert.rejects(async () => (await readZip(bad)).read('a.txt'), /CRC/);
  await assert.rejects(() => readZip(zip([{ name: '../x', bytes: enc('x') }])), /tidak aman/);
  await assert.rejects(() => readZip(zip([{ name: 'a/../../x', bytes: enc('x') }])), /tidak aman/);
  await assert.rejects(() => readZip(rawZip('/etc/x', enc('x'), { method: 0 })), /tidak aman/);
  const enc1 = good.slice(); enc1[cdPos(enc1) + 8] |= 1;
  await assert.rejects(() => readZip(enc1), /terenkripsi/);
  const z64 = good.slice(); new DataView(z64.buffer).setUint32(cdPos(z64) + 20, 0xFFFFFFFF, true);
  await assert.rejects(() => readZip(z64), /ZIP64/);
  await assert.rejects(() => readZip(enc('bukan zip sama sekali, cukup panjang')), /rusak/);
});

await t('readZip.stream yields multi-slice members (STORE + deflate) and checks CRC at the end', async () => {
  const big = new Uint8Array(3 * 1024 * 1024 + 123); for (let i = 0; i < big.length; i++) big[i] = (i * 7919) & 0xFF;
  const w = createZipWriter({ blobParts: true });
  const s1 = w.openStream('s.bin'), s2 = w.openStream('d.bin', { deflate: true });
  for (let o = 0; o < big.length; o += 100_000) { await s1.write(big.subarray(o, o + 100_000)); await s2.write(big.subarray(o, o + 100_000)); }
  await s1.close(); await s2.close();
  const blob = w.toBlob();
  const collect = async it => { const parts = []; for await (const c of it) parts.push(c); return Buffer.concat(parts); };
  for (const src of [blob, new Uint8Array(await blob.arrayBuffer())]) {
    const z = await readZip(src);
    assert.ok((await collect(z.stream('s.bin'))).equals(Buffer.from(big)));
    assert.ok((await collect(z.stream('d.bin'))).equals(Buffer.from(big)));
  }
  const bad = zip([{ name: 'a.txt', bytes: enc('abcdef') }]); bad[30 + 5 + 2] ^= 0xFF;
  await assert.rejects(async () => collect((await readZip(bad)).stream('a.txt')), /CRC/);
  assert.throws(() => { const w2 = createZipWriter(); w2.openStream('x'); w2.toBlob(); }, /still being written/);
});

// ---------- backup v3 ----------

for (const [label, mk] of ADAPTERS) {
  await t(`${label}: backup v3 → restore keeps files, entries, blobs, tagStore; original untouched`, async () => {
    const st = mk(), p = await seed(st);
    const before = await dump(st);
    const blob = await B.exportProject(st, p.id);
    assert.ok(blob instanceof Blob);
    assert.equal(await dump(st), before, 'export does not write');

    const z = await readZip(blob);
    for (const n of ['manifest.json', 'project.json', 'files.json', 'entries.ndjson', 'orphans.ndjson']) assert.ok(z.has(n), n);
    const man = JSON.parse(await z.readText('manifest.json'));
    const e1 = await P.listEntries(st, p.id), f1 = await P.listFiles(st, p.id);
    assert.equal(man.format, 'vien-tool-backup'); assert.equal(man.version, 3); assert.equal(man.app, VERSION);
    assert.deepEqual(man.counts, { files: 2, entries: e1.length, orphans: 0 });
    assert.equal(JSON.parse(await z.readText('project.json')).lastUndo, undefined);
    assert.ok(JSON.parse(await z.readText('files.json')).every(f => f.bytes === undefined && f.tagStore));
    for (const f of f1) assert.ok(z.has(`blobs/${f.id}.bin`));

    for (const [dst, src] of [[mk(), blob], [mk(), new Uint8Array(await blob.arrayBuffer())], [st, blob]]) {
      const np = await B.importProject(dst, src);
      assert.notEqual(np, p.id);
      const p2 = await dst.get('projects', np);
      assert.equal(p2.name, dst === st ? 'Proyek Backup (pulih)' : 'Proyek Backup');
      assert.equal(p2.lastUndo, undefined);
      const e2 = await P.listEntries(dst, np), f2 = await P.listFiles(dst, np);
      assert.equal(e2.length, e1.length); assert.equal(f2.length, f1.length);
      assert.equal(canonEntries(e2), canonEntries(e1));
      assert.ok(e2.every(e => e.pid === np && f2.some(f => f.id === e.fid)));
      for (const f of f1) {
        const g = f2.find(x => x.path === f.path);
        const b1 = await st.get('blobs', f.id), b2 = await dst.get('blobs', g.id);
        assert.deepEqual([...b2.bytes], [...b1.bytes], 'blob bytes ' + f.path);
        assert.deepEqual(b2.tagStore, b1.tagStore, 'tagStore ' + f.path);
        assert.equal(b2.pid, np);
      }
      assert.deepEqual(await P.stats(dst, np), await P.stats(st, p.id));
    }
    assert.equal(canonEntries(await P.listEntries(st, p.id)), canonEntries(e1), 'original entries unchanged');
    assert.equal(f1.find(f => f.name === 'a.ks').path, 'scn/日本/a.ks');
  });
}

// ---------- legacy compatibility ----------

for (const [label, mk] of ADAPTERS) {
  await t(`${label}: legacy JSON v2, gzip and kopipe-backup still restore; garbage is rejected`, async () => {
    const st = mk(), p = await seed(st);
    const e1 = await P.listEntries(st, p.id);
    const plain = await B.exportProjectLegacy(st, p.id, { gzip: false });
    const gz = await B.exportProjectLegacy(st, p.id, { gzip: true });
    assert.equal(gz[0], 0x1F);
    const d = JSON.parse(new TextDecoder().decode(plain)); d.format = 'kopipe-backup';
    const kop = enc(JSON.stringify(d));
    for (const src of [plain, gz, kop, new Blob([gz])]) {
      const dst = mk(), np = await B.importProject(dst, src);
      assert.equal(canonEntries(await P.listEntries(dst, np)), canonEntries(e1));
      assert.equal((await P.listFiles(dst, np)).length, 2);
      assert.equal((await dst.get('projects', np)).lastUndo, undefined);
    }
    const nonVien = zip([{ name: 'a.txt', bytes: enc('x') }]);
    const wrongFmt = zip([{ name: 'manifest.json', bytes: enc('{"format":"lain","version":3}') }]);
    for (const junk of [enc('bukan json'), enc('{"hello":1}'), enc(''), nonVien, wrongFmt, new Blob([enc('sampah')])]) {
      const dst = mk();
      await assert.rejects(() => B.importProject(dst, junk), INVALID);
      assert.equal((await dst.all('projects')).length, 0);
    }
  });
}

// ---------- failure injection ----------

// Wraps a store so the N-th write call (put/putMany) throws; reads and deletes (cleanup) keep working.
function failingStore(st, n) {
  let calls = 0;
  const boom = () => { if (++calls === n) throw new Error('injected failure #' + n); };
  return {
    ...st,
    put: async (...a) => { boom(); return st.put(...a); },
    putMany: async (...a) => { boom(); return st.putMany(...a); },
    get calls() { return calls; }
  };
}

for (const [label, mk] of ADAPTERS) {
  await t(`${label}: restore failing at every write step leaves no orphan rows and no new project`, async () => {
    const st = mk(), p = await seed(st);
    const blob = await B.exportProject(st, p.id);
    const legacy = await B.exportProjectLegacy(st, p.id, { gzip: false });
    for (const src of [blob, legacy]) {
      const before = await dump(st);
      let n = 1, failures = 0;
      for (;; n++) {
        const fs = failingStore(st, n);
        try {
          const np = await B.importProject(fs, src);
          // First N with no injected throw: the restore completed; clean it up for the next source.
          assert.ok(failures >= 4, 'restore issues at least blob/blob/files/entries/project writes');
          assert.ok(await pidRows(st, np) > 0);
          await P.deleteProject(st, np);
          break;
        } catch (err) {
          assert.match(err.message, /injected failure/);
          failures++;
          assert.equal(await dump(st), before, `store unchanged after failure at write #${n}`);
        }
      }
      assert.equal((await st.all('projects')).length, 1);
    }
  });
}

for (const [label, mk] of ADAPTERS) {
  await t(`${label}: corrupt entries.ndjson (CRC fails after entries were written) leaves nothing behind`, async () => {
    const st = mk(), p = await seed(st);
    // > ENTRY_CHUNK (2000) entries so at least one putMany lands before the CRC check at the end of the stream.
    let long = ''; for (let i = 0; i < 2500; i++) long += `【太郎】\n「行${i}」\n`;
    await P.addFile(st, p.id, 'long.txt', enc(long));
    assert.ok((await P.listEntries(st, p.id)).length > 2000);
    const u8 = new Uint8Array(await (await B.exportProject(st, p.id, { deflate: false })).arrayBuffer());
    // Flip a byte inside the stored NDJSON payload, past the first line, so earlier lines parse fine.
    const name = enc('entries.ndjson');
    let at = -1;
    for (let i = 0; i < u8.length - name.length && at < 0; i++) {
      if (u8[i] === 0x50 && u8[i + 1] === 0x4B && u8[i + 2] === 0x03 && u8[i + 3] === 0x04 && Buffer.from(u8.subarray(i + 30, i + 30 + name.length)).equals(Buffer.from(name))) at = i;
    }
    assert.ok(at >= 0);
    const dataStart = at + 30 + name.length, nl = u8.indexOf(0x0A, dataStart);
    const target = u8.indexOf(0x22, nl + 2); // a quote char inside line 2 → replace with another quote-safe char
    u8[target + 1] = u8[target + 1] === 0x61 ? 0x62 : 0x61;
    const before = await dump(st);
    let puts = 0;
    const counting = { ...st, putMany: async (tb, recs) => { if (tb === 'entries') puts++; return st.putMany(tb, recs); } };
    await assert.rejects(() => B.importProject(counting, u8), /CRC/);
    assert.ok(puts >= 1, 'entries were partially written before the failure');
    assert.equal(await dump(st), before);
  });
}

// ---------- progress callback ----------

await t('onProgress: export and import (v3 + legacy) report monotonic progress ending at done === total', async () => {
  const st = createMemoryStore(), p = await seed(st);
  const nEntries = (await P.listEntries(st, p.id)).length;
  const check = (calls, label, total) => {
    const xs = calls.filter(c => c.label === label);
    assert.ok(xs.length > 0, 'no ' + label + ' progress');
    for (let i = 1; i < xs.length; i++) assert.ok(xs[i].done >= xs[i - 1].done, label + ' not monotonic');
    assert.ok(xs.every(c => c.total === total), label + ' total');
    assert.equal(xs.at(-1).done, total, label + ' last');
  };
  const exp = [];
  const blob = await B.exportProject(st, p.id, { onProgress: c => exp.push(c) });
  check(exp, 'file', 2);
  for (const src of [blob, await B.exportProjectLegacy(st, p.id, { gzip: false })]) {
    const imp = [], dst = createMemoryStore();
    const np = await B.importProject(dst, src, { onProgress: c => imp.push(c) });
    check(imp, 'file', 2);
    check(imp, 'baris', nEntries);
    assert.equal((await P.listEntries(dst, np)).length, nEntries);
  }
});

// ---------- orphans (schema v3) ----------

for (const [label, mk] of ADAPTERS) {
  await t(`${label}: orphans travel through backup v3 with remapped pid/fid; a failed orphan write rolls back`, async () => {
    const st = mk(), p = await seed(st);
    const fa = (await P.listFiles(st, p.id)).find(f => f.name === 'a.ks');
    const orphans = [
      { id: 'o1', pid: p.id, fid: fa.id, ts: 1, gid: 99, idx: '9', name: '太郎', src: '消えた行', tgt: 'Baris hilang', tgtName: 'Taro', status: 'done', reason: 'unmatched' },
      { id: 'o2', pid: p.id, fid: fa.id, ts: 2, gid: 98, idx: '8', name: '', src: '別の行', tgt: 'Lain', tgtName: '', status: 'flag', reason: 'unmatched' }
    ];
    await st.putMany('orphans', orphans);
    await st.put('orphans', { id: 'ox', pid: 'other', fid: 'fx', tgt: 'bukan milik proyek ini' });
    const blob = await B.exportProject(st, p.id);
    const z = await readZip(blob);
    assert.equal(JSON.parse(await z.readText('manifest.json')).counts.orphans, 2);

    const dst = mk(), np = await B.importProject(dst, blob);
    const fb = (await P.listFiles(dst, np)).find(f => f.name === 'a.ks');
    const got = (await dst.where('orphans', 'pid', np)).sort((a, b) => a.ts - b.ts);
    const strip = o => { const r = { ...o }; delete r.id; delete r.pid; delete r.fid; return r; };
    assert.deepEqual(got.map(strip), orphans.map(strip));
    assert.ok(got.every(o => o.fid === fb.id && o.id !== 'o1' && o.id !== 'o2'));

    // The orphan putMany is the last bulk write before the project record; failing it must leave nothing.
    const before = await dump(st);
    const fs = { ...st, putMany: async (tb, recs) => { if (tb === 'orphans') throw new Error('injected orphan failure'); return st.putMany(tb, recs); } };
    await assert.rejects(() => B.importProject(fs, blob), /injected orphan failure/);
    assert.equal(await dump(st), before);
  });
}

console.log(`\nbackup tests: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
