// core/search.js – one-pass entry search that returns ids only, so a virtual list never holds every entry.
//
// Text matching is matchEntryFilter (the editor's own filter), not the older copy inside listEntries. They differ
// in edge cases: matchEntryFilter collapses the spaces left around a masked <BR>, and because the two join the
// columns differently, a query that spans two columns can match in one and not in the other.
//
// The result is not an atomic snapshot: other writes can land between chunks. Callers that cache the ids must drop
// them on every write (ctx.qcRev).
import { buildSearchHaystack, matchEntryFilter } from './db.js';
import { ensureMigrated, listFiles, resolveScopeFids } from './project.js';

// Files to read for a filter: { one } for a single file, { many } for several, {} for all; null when nothing can match.
async function scopeFiles(store, pid, { fid, fids, folder }) {
  let many = fids;
  if (!many && folder) {
    many = resolveScopeFids(await listFiles(store, pid), { folder });
    if (!many.length) return null;
  }
  const one = fid || (many && many.length === 1 ? many[0] : undefined);
  return { one, many: one ? undefined : many };
}

// Returns { ids, total } in gid order. Aborting rejects with the signal's reason instead of returning a partial
// list, which a caller could otherwise cache as complete.
// onProgress({ scanned, matched, newIds }) runs after every chunk: rows read and ids matched so far, plus the ids this
// chunk added. `scanned` counts the index being read: the file for one file, else the status, else the project.
export async function searchEntryIds(store, pid, { fid, fids, folder, status, q, onlyChoices = false, signal, onProgress } = {}) {
  if (signal) signal.throwIfAborted();
  await ensureMigrated(store, pid);
  const scope = await scopeFiles(store, pid, { fid, fids, folder });
  if (!scope) return { ids: [], total: 0 };
  const qLow = q ? q.trim().toLowerCase() : '';
  const ids = [];
  let scanned = 0;
  await store.scanEntries(pid, { fid: scope.one, fids: scope.many, status: status || undefined }, (chunk, read) => {
    if (signal) signal.throwIfAborted();
    const newIds = [];
    for (const e of chunk) if (matchEntryFilter(e, { qLow, onlyChoices })) newIds.push(e.id);
    for (const id of newIds) ids.push(id);
    scanned += read;
    if (onProgress) onProgress({ scanned, matched: ids.length, newIds });
  });
  if (signal) signal.throwIfAborted();
  return { ids, total: ids.length };
}

// Search text of every entry of a project, kept in memory so a search does not read the database. It holds no
// entries, and its search() gives the same result as searchEntryIds.
//   build({ signal })   reads the project in small chunks; resolves to false when it needs more than maxBytes
//   put(entry)          replaces the text of one saved entry; also allowed while build() runs
//   search(filter)      { ids, total }; filter as for searchEntryIds. Only after build() resolved to true
//   bytes               estimated size
// Other writes are not seen: the owner has to build a new index after them.
const ROW_BYTES = 200;

export function createSearchIndex(store, pid, { maxBytes = Infinity, chunk = 500 } = {}) {
  const rows = [], byId = new Map(), shared = new Map();
  // Entries saved during build(): a chunk that was read before the save may still be on its way.
  let late = new Map();
  let bytes = 0;
  // Every row read from the database has its own copy of the same few status and file id strings.
  const share = s => { if (!shared.has(s)) shared.set(s, s); return shared.get(s); };
  const fill = (row, e) => {
    const text = buildSearchHaystack(e);
    bytes += (text.length - row.text.length) * 2;
    row.text = text;
    row.status = share(e.status);
    row.choice = matchEntryFilter(e, { onlyChoices: true });
  };
  return {
    get bytes() { return bytes; },
    async build({ signal } = {}) {
      await ensureMigrated(store, pid);
      await store.scanEntries(pid, {}, part => {
        if (signal) signal.throwIfAborted();
        for (const e of part) {
          const row = { id: e.id, fid: share(e.fid), status: '', choice: false, text: '' };
          fill(row, late.get(e.id) || e);
          bytes += ROW_BYTES;
          rows.push(row);
          byId.set(row.id, row);
        }
        return bytes <= maxBytes;
      }, { chunk });
      if (signal) signal.throwIfAborted();
      late = null;
      return bytes <= maxBytes;
    },
    put(entry) {
      if (late) late.set(entry.id, entry);
      const row = byId.get(entry.id);
      if (row) fill(row, entry);
    },
    async search({ fid, fids, folder, status, q, onlyChoices = false } = {}) {
      const scope = await scopeFiles(store, pid, { fid, fids, folder });
      if (!scope) return { ids: [], total: 0 };
      const { one } = scope, many = scope.many && scope.many.length ? new Set(scope.many) : null;
      const qLow = q ? q.trim().toLowerCase() : '';
      const ids = [];
      for (const r of rows) {
        if ((!one || r.fid === one) && (!many || many.has(r.fid)) && (!status || r.status === status)
          && (!onlyChoices || r.choice) && (!qLow || r.text.includes(qLow))) ids.push(r.id);
      }
      return { ids, total: ids.length };
    }
  };
}
