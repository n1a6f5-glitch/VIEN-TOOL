// core/backup.js – full project export/import so users can back up outside IndexedDB.
// v3 (current): a ZIP holding manifest.json, project.json, files.json, blobs/<fid>.bin, entries.ndjson, orphans.ndjson.
// Written one blob at a time into a Blob so a large project is never materialised as one giant buffer.
// v2 / kopipe (legacy): one JSON document (optionally gzipped) with base64 blobs; still importable.
import { uid } from './db.js';
import { getFileBlob, recount, normPath } from './project.js';
import { createZipWriter, readZip } from './zip.js';
import { VERSION } from './version.js';

const FORMAT = 'vien-tool-backup';
const LEGACY_FORMATS = new Set(['kopipe-backup', 'kopipe-legacy-backup']);
const INVALID = 'Bukan file backup VIEN TOOL yang valid';
const ENTRY_CHUNK = 2000;
const NDJSON_CHUNK_CHARS = 1 << 20;
const enc = new TextEncoder();
const b64enc = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
const b64dec = str => { const s = atob(str), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };
const pipe = async (b, st) => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(st)).arrayBuffer());

// Async-iterates parsed NDJSON records in arrays of up to `size`, from a stream of byte chunks.
// Lines may straddle chunk boundaries, so only the unfinished tail is carried over.
async function* parseNdjson(chunks, size = ENTRY_CHUNK) {
  const dec = new TextDecoder('utf-8');
  let rest = new Uint8Array(0), out = [];
  for await (const chunk of chunks) {
    let buf = chunk;
    if (rest.length) { buf = new Uint8Array(rest.length + chunk.length); buf.set(rest); buf.set(chunk, rest.length); }
    let start = 0;
    for (let nl = buf.indexOf(0x0A); nl >= 0; nl = buf.indexOf(0x0A, start)) {
      if (nl > start) out.push(JSON.parse(dec.decode(buf.subarray(start, nl))));
      start = nl + 1;
      if (out.length >= size) { yield out; out = []; }
    }
    rest = buf.slice(start);
  }
  if (rest.length) out.push(JSON.parse(dec.decode(rest)));
  if (out.length) yield out;
}

// onProgress({ done, total, label }) is optional and purely informational; output bytes do not depend on it.
export async function exportProject(store, pid, { deflate = true, onProgress } = {}) {
  const project = await store.get('projects', pid); if (!project) throw new Error('Project not found');
  const { lastUndo: _undo, ...proj } = project;
  const rawFiles = await store.where('files', 'pid', pid);
  const w = createZipWriter({ blobParts: true });
  const json = (name, v) => w.add(name, enc.encode(JSON.stringify(v)), { deflate });
  // Entries are read per file and compressed as they are produced, so neither the full entry list nor the
  // full NDJSON text is ever held at once. Entries always belong to a file (removeFile drops them by fid).
  const nd = w.openStream('entries.ndjson', { deflate });
  const filesMeta = [];
  let entryCount = 0, buf = [], len = 0;
  const flush = async () => { if (buf.length) { await nd.write(enc.encode(buf.join('\n') + '\n')); buf = []; len = 0; } };
  try {
    for (const [i, f] of rawFiles.entries()) {
      const blob = await getFileBlob(store, f);
      // Old file records may still carry inline bytes; those belong in blobs/, not files.json.
      const { bytes: _b, tagStore: _t, ...meta } = f;
      filesMeta.push({ ...meta, path: normPath(f.path || f.name), tagStore: (blob && blob.tagStore) || {} });
      w.add(`blobs/${f.id}.bin`, (blob && blob.bytes) || new Uint8Array(0));
      for (const e of await store.where('entries', 'fid', f.id)) {
        if (e.pid !== pid) continue;
        const line = JSON.stringify(e);
        buf.push(line); len += line.length + 1; entryCount++;
        if (len >= NDJSON_CHUNK_CHARS) await flush();
      }
      if (onProgress) onProgress({ done: i + 1, total: rawFiles.length, label: 'file' });
    }
    await flush();
  } finally { await nd.close(); }
  const orphans = await store.where('orphans', 'pid', pid);
  w.add('orphans.ndjson', enc.encode(orphans.map(o => JSON.stringify(o) + '\n').join('')), { deflate });
  await json('project.json', proj);
  await json('files.json', filesMeta);
  await json('manifest.json', { format: FORMAT, version: 3, app: VERSION, exportedAt: Date.now(), counts: { files: rawFiles.length, entries: entryCount, orphans: orphans.length } });
  return w.toBlob();
}

// Legacy single-JSON export (v2). Kept only so tests can produce old-format backups; the UI uses exportProject.
export async function exportProjectLegacy(store, pid, { gzip = typeof CompressionStream !== 'undefined' } = {}) {
  const project = await store.get('projects', pid); if (!project) throw new Error('Project not found');
  const rawFiles = await store.where('files', 'pid', pid);
  const files = [];
  for (const f of rawFiles) {
    const blob = await getFileBlob(store, f);
    files.push({ ...f, path: normPath(f.path || f.name), bytes: b64enc(blob.bytes || new Uint8Array(0)), tagStore: blob.tagStore || {} });
  }
  const entries = await store.where('entries', 'pid', pid);
  const raw = enc.encode(JSON.stringify({ format: FORMAT, version: 2, exportedAt: Date.now(), project, files, entries }));
  return gzip ? pipe(raw, new CompressionStream('gzip')) : raw;
}

// Writes a restored project under a fresh pid. The project record goes in last so a half-written restore is
// never listed; on any failure every row carrying the new pid is removed and the original error is rethrown.
async function writeRestored(store, src, onProgress, nameOverride) {
  const pid = uid(), fmap = new Map();
  const name = nameOverride || (src.project.name + (await store.get('projects', src.project.id) ? ' (pulih)' : ''));
  try {
    const fMeta = [];
    for (const f of src.files) {
      const fid = uid(); fmap.set(f.id, fid);
      if (onProgress) onProgress({ done: fMeta.length, total: src.files.length, label: 'file' });
      const { bytes: _b, tagStore, ...rest } = f;
      await store.put('blobs', { id: fid, pid, bytes: await src.blobBytes(f), tagStore: tagStore || {} });
      fMeta.push({ ...rest, id: fid, pid, path: normPath(f.path || f.name) });
    }
    if (onProgress) onProgress({ done: fMeta.length, total: src.files.length, label: 'file' });
    if (fMeta.length) await store.putMany('files', fMeta);
    let written = 0;
    for await (const chunk of src.entryChunks()) {
      await store.putMany('entries', chunk.map(e => ({ ...e, id: uid(), pid, fid: fmap.get(e.fid) || e.fid })));
      written += chunk.length;
      if (onProgress) onProgress({ done: written, total: src.entryTotal || 0, label: 'baris' });
    }
    if (src.orphanChunks) {
      for await (const chunk of src.orphanChunks()) {
        await store.putMany('orphans', chunk.map(o => ({ ...o, id: uid(), pid, fid: fmap.get(o.fid) || o.fid })));
      }
    }
    const proj = { ...src.project, id: pid, name, updatedAt: Date.now() };
    delete proj.lastUndo;
    await store.put('projects', proj);
    await recount(store, pid);
    return pid;
  } catch (err) {
    for (const tb of ['entries', 'orphans', 'files', 'blobs']) {
      try { await store.deleteWhere(tb, 'pid', pid); } catch { /* keep the original error */ }
    }
    try { await store.delete('projects', pid); } catch { /* keep the original error */ }
    throw err;
  }
}

async function importV3(store, input, onProgress, name) {
  let z, manifest, project, files;
  try {
    z = await readZip(input);
    if (!z.has('manifest.json')) throw new Error('manifest.json tidak ada');
    manifest = JSON.parse(await z.readText('manifest.json'));
  } catch (err) { throw new Error(`${INVALID} (${err.message})`); }
  if (!manifest || manifest.format !== FORMAT) throw new Error(INVALID);
  if (manifest.version !== 3) throw new Error(`Versi backup ${manifest.version} tidak didukung`);
  try {
    project = JSON.parse(await z.readText('project.json'));
    files = JSON.parse(await z.readText('files.json'));
  } catch (err) { throw new Error(`${INVALID} (${err.message})`); }
  if (!project || !Array.isArray(files)) throw new Error(INVALID);
  return writeRestored(store, {
    project, files,
    blobBytes: f => z.read(`blobs/${f.id}.bin`),
    entryTotal: manifest.counts && manifest.counts.entries,
    entryChunks: () => (z.has('entries.ndjson') ? parseNdjson(z.stream('entries.ndjson')) : []),
    orphanChunks: () => (z.has('orphans.ndjson') ? parseNdjson(z.stream('orphans.ndjson')) : [])
  }, onProgress, name);
}

async function importLegacy(store, bytes, onProgress, name) {
  if (bytes[0] === 0x1F && bytes[1] === 0x8B) {
    if (typeof DecompressionStream === 'undefined') throw new Error('Browser does not support DecompressionStream');
    bytes = await pipe(bytes, new DecompressionStream('gzip'));
  }
  let d; try { d = JSON.parse(new TextDecoder('utf-8').decode(bytes)); } catch { throw new Error(INVALID); }
  if (!d || (d.format !== FORMAT && !LEGACY_FORMATS.has(d.format)) || !d.project) throw new Error(INVALID);
  const entries = d.entries || [];
  return writeRestored(store, {
    project: d.project,
    files: d.files || [],
    blobBytes: async f => b64dec(f.bytes || ''),
    entryTotal: entries.length,
    entryChunks: function* () { for (let i = 0; i < entries.length; i += ENTRY_CHUNK) yield entries.slice(i, i + ENTRY_CHUNK); }
  }, onProgress, name);
}

// input: Uint8Array | ArrayBuffer | Blob/File. Detected by magic: PK\x03\x04 → v3 ZIP, 1f 8b → gzip JSON, else JSON.
// opts.name replaces the restored project's name (snapshot restores label their copy instead of " (pulih)").
export async function importProject(store, input, { onProgress, name } = {}) {
  const isBlob = typeof Blob !== 'undefined' && input instanceof Blob;
  if (!isBlob && !(input instanceof Uint8Array)) input = new Uint8Array(input);
  const head = isBlob ? new Uint8Array(await input.slice(0, 4).arrayBuffer()) : input.subarray(0, 4);
  if (head.length === 4 && head[0] === 0x50 && head[1] === 0x4B && head[2] === 0x03 && head[3] === 0x04) return importV3(store, input, onProgress, name);
  return importLegacy(store, isBlob ? new Uint8Array(await input.arrayBuffer()) : input, onProgress, name);
}
