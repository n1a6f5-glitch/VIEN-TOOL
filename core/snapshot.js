// core/snapshot.js – automatic safety snapshots (backup v3 ZIPs) kept in an OPFS-style directory.
// Layout: snapshots/<pid>/<yyyymmdd-hhmmss>-<slug>.vien.zip, newest KEEP per project.
// dirProvider() returns (or resolves to) a directory handle with getDirectoryHandle / getFileHandle /
// removeEntry / entries(), whose file handles offer createWritable() and getFile(); null means "no storage",
// in which case snapshots are skipped instead of failing. The manager is created by the app and passed in
// through options, so core holds no hidden global and tests can supply an in-memory directory.
import { exportProject, importProject } from './backup.js';

const ROOT = 'snapshots';
const KEEP = 3;
const NAME_RE = /^(\d{8})-(\d{6})-(.+)\.vien\.zip$/;
const pad = n => String(n).padStart(2, '0');

const stamp = d => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
const slugify = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'snapshot';

function parseName(name) {
  const m = NAME_RE.exec(name);
  if (!m) return null;
  const [, d, t, label] = m;
  const ts = new Date(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8), +t.slice(0, 2), +t.slice(2, 4), +t.slice(4, 6)).getTime();
  return { name, ts, label };
}

// Human-readable time used in the restored project's name, e.g. "2026-12-01 14:05".
export function formatSnapshotTime(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Real provider: the origin private file system, when the browser has one.
export function opfsDirProvider() {
  const s = globalThis.navigator ? globalThis.navigator.storage : null;
  return s && typeof s.getDirectory === 'function' ? s.getDirectory() : null;
}

const isNotFound = e => e && (e.name === 'NotFoundError' || e.name === 'TypeMismatchError');

// opts.now() is injectable so tests get distinct, ordered stamps without waiting a second per snapshot.
export function createSnapshotManager(dirProvider, { now = () => new Date() } = {}) {
  const root = async () => (dirProvider ? (await dirProvider()) || null : null);

  async function projectDir(pid, create) {
    const r = await root();
    if (!r) return null;
    try {
      const snaps = await r.getDirectoryHandle(ROOT, { create });
      return await snaps.getDirectoryHandle(pid, { create });
    } catch (e) {
      if (!create && isNotFound(e)) return null;
      throw e;
    }
  }

  async function listIn(dir) {
    const out = [];
    for await (const [name, handle] of dir.entries()) {
      if (handle.kind !== 'file') continue;
      const info = parseName(name);
      if (info) out.push(info);
    }
    // Stamps are fixed-width, so name order is time order.
    return out.sort((a, b) => (a.name < b.name ? 1 : a.name > b.name ? -1 : 0));
  }

  async function available() { return !!(await root()); }

  async function snapshotProject(store, pid, label = 'snapshot') {
    const dir = await projectDir(pid, true);
    if (!dir) return { skipped: true, reason: 'Penyimpanan snapshot (OPFS) tidak tersedia' };
    const blob = await exportProject(store, pid);
    const slug = slugify(label);
    const existing = new Set((await listIn(dir)).map(s => s.name));
    // Two snapshots in the same second would collide; nudge the stamp forward so names stay unique and ordered.
    let d = now(), name = `${stamp(d)}-${slug}.vien.zip`;
    while (existing.has(name)) { d = new Date(d.getTime() + 1000); name = `${stamp(d)}-${slug}.vien.zip`; }
    const fh = await dir.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    try {
      await w.write(blob);
      await w.close();
    } catch (e) {
      try { if (w.abort) await w.abort(); } catch { /* keep the original error */ }
      try { await dir.removeEntry(name); } catch { /* keep the original error */ }
      throw e;
    }
    const all = await listIn(dir);
    for (const old of all.slice(KEEP)) await dir.removeEntry(old.name);
    return { name, size: blob.size };
  }

  async function listSnapshots(pid) {
    const dir = await projectDir(pid, false);
    if (!dir) return [];
    const out = [];
    for (const s of await listIn(dir)) {
      const f = await (await dir.getFileHandle(s.name)).getFile();
      out.push({ ...s, size: f.size });
    }
    return out;
  }

  // Restores into a new project (the original is left untouched) and returns its pid.
  async function restoreSnapshot(store, pid, name) {
    const dir = await projectDir(pid, false);
    const info = parseName(name);
    if (!dir || !info) throw new Error(`Snapshot "${name}" tidak ditemukan`);
    const file = await (await dir.getFileHandle(name)).getFile();
    const cur = await store.get('projects', pid);
    const base = (cur && cur.name) || 'Workspace';
    return importProject(store, file, { name: `${base} (snapshot ${formatSnapshotTime(info.ts)})` });
  }

  async function deleteProjectSnapshots(pid) {
    const r = await root();
    if (!r) return false;
    let snaps;
    try { snaps = await r.getDirectoryHandle(ROOT, { create: false }); } catch (e) { if (isNotFound(e)) return false; throw e; }
    try { await snaps.removeEntry(pid, { recursive: true }); } catch (e) { if (isNotFound(e)) return false; throw e; }
    return true;
  }

  return { available, snapshotProject, listSnapshots, restoreSnapshot, deleteProjectSnapshots };
}
