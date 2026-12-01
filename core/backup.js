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

// Encode records as NDJSON in ~1 MB chunks so no single string holds every entry.
function ndjsonChunks(recs) {
  const chunks = [];
  let buf = [], len = 0;
  for (const r of recs) {
    const line = JSON.stringify(r);
    buf.push(line); len += line.length + 1;
    if (len >= NDJSON_CHUNK_CHARS) { chunks.push(enc.encode(buf.join('\n') + '\n')); buf = []; len = 0; }
  }
  if (buf.length) chunks.push(enc.encode(buf.join('\n') + '\n'));
  return chunks;
}

// Yields arrays of up to `size` parsed records, decoding the NDJSON bytes a slice at a time.
function* parseNdjson(bytes, size = ENTRY_CHUNK) {
  const dec = new TextDecoder('utf-8');
  let start = 0, out = [];
  while (start < bytes.length) {
    let end = bytes.indexOf(0x0A, start);
    if (end < 0) end = bytes.length;
    if (end > start) out.push(JSON.parse(dec.decode(bytes.subarray(start, end))));
    start = end + 1;
    if (out.length >= size) { yield out; out = []; }
  }
  if (out.length) yield out;
}

export async function exportProject(store, pid, { deflate = true } = {}) {
  const project = await store.get('projects', pid); if (!project) throw new Error('Project not found');
  const { lastUndo: _undo, ...proj } = project;
  const rawFiles = await store.where('files', 'pid', pid);
  const entries = await store.where('entries', 'pid', pid);
  const w = createZipWriter({ blobParts: true });
  const json = (name, v) => w.add(name, enc.encode(JSON.stringify(v)), { deflate });
  await json('manifest.json', { format: FORMAT, version: 3, app: VERSION, exportedAt: Date.now(), counts: { files: rawFiles.length, entries: entries.length, orphans: 0 } });
  await json('project.json', proj);
  const filesMeta = [];
  for (const f of rawFiles) {
    const blob = await getFileBlob(store, f);
    // Old file records may still carry inline bytes; those belong in blobs/, not files.json.
    const { bytes: _b, tagStore: _t, ...meta } = f;
    filesMeta.push({ ...meta, path: normPath(f.path || f.name), tagStore: (blob && blob.tagStore) || {} });
    w.add(`blobs/${f.id}.bin`, (blob && blob.bytes) || new Uint8Array(0));
  }
  await json('files.json', filesMeta);
  await w.addParts('entries.ndjson', ndjsonChunks(entries), { deflate });
  w.add('orphans.ndjson', new Uint8Array(0));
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
async function writeRestored(store, src) {
  const pid = uid(), fmap = new Map();
  const name = src.project.name + (await store.get('projects', src.project.id) ? ' (pulih)' : '');
  try {
    const fMeta = [];
    for (const f of src.files) {
      const fid = uid(); fmap.set(f.id, fid);
      const { bytes: _b, tagStore, ...rest } = f;
      await store.put('blobs', { id: fid, pid, bytes: await src.blobBytes(f), tagStore: tagStore || {} });
      fMeta.push({ ...rest, id: fid, pid, path: normPath(f.path || f.name) });
    }
    if (fMeta.length) await store.putMany('files', fMeta);
    for (const chunk of src.entryChunks()) {
      await store.putMany('entries', chunk.map(e => ({ ...e, id: uid(), pid, fid: fmap.get(e.fid) || e.fid })));
    }
    const proj = { ...src.project, id: pid, name, updatedAt: Date.now() };
    delete proj.lastUndo;
    await store.put('projects', proj);
    await recount(store, pid);
    return pid;
  } catch (err) {
    for (const tb of ['entries', 'files', 'blobs']) {
      try { await store.deleteWhere(tb, 'pid', pid); } catch { /* keep the original error */ }
    }
    try { await store.delete('projects', pid); } catch { /* keep the original error */ }
    throw err;
  }
}

async function importV3(store, input) {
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
  const entryBytes = z.has('entries.ndjson') ? await z.read('entries.ndjson') : new Uint8Array(0);
  return writeRestored(store, {
    project, files,
    blobBytes: f => z.read(`blobs/${f.id}.bin`),
    entryChunks: () => parseNdjson(entryBytes)
  });
}

async function importLegacy(store, bytes) {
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
    entryChunks: function* () { for (let i = 0; i < entries.length; i += ENTRY_CHUNK) yield entries.slice(i, i + ENTRY_CHUNK); }
  });
}

// input: Uint8Array | ArrayBuffer | Blob/File. Detected by magic: PK\x03\x04 → v3 ZIP, 1f 8b → gzip JSON, else JSON.
export async function importProject(store, input) {
  const isBlob = typeof Blob !== 'undefined' && input instanceof Blob;
  if (!isBlob && !(input instanceof Uint8Array)) input = new Uint8Array(input);
  const head = isBlob ? new Uint8Array(await input.slice(0, 4).arrayBuffer()) : input.subarray(0, 4);
  if (head.length === 4 && head[0] === 0x50 && head[1] === 0x4B && head[2] === 0x03 && head[3] === 0x04) return importV3(store, input);
  return importLegacy(store, isBlob ? new Uint8Array(await input.arrayBuffer()) : input);
}
