// core/search.js – one-pass entry search that returns ids only, so a virtual list never holds every entry.
//
// Text matching is matchEntryFilter (the editor's own filter), not the older copy inside listEntries. They differ
// in edge cases: matchEntryFilter collapses the spaces left around a masked <BR>, and because the two join the
// columns differently, a query that spans two columns can match in one and not in the other.
//
// The result is not an atomic snapshot: other writes can land between chunks. Callers that cache the ids must drop
// them on every write (ctx.qcRev).
import { matchEntryFilter } from './db.js';
import { ensureMigrated, listFiles, resolveScopeFids } from './project.js';

// Returns { ids, total } in gid order. Aborting rejects with the signal's reason instead of returning a partial
// list, which a caller could otherwise cache as complete.
// onProgress({ scanned, matched, newIds }) runs after every chunk: rows read and ids matched so far, plus the ids this
// chunk added. `scanned` counts the index being read: the file for one file, else the status, else the project.
export async function searchEntryIds(store, pid, { fid, fids, folder, status, q, onlyChoices = false, signal, onProgress } = {}) {
  if (signal) signal.throwIfAborted();
  await ensureMigrated(store, pid);
  let scope = fids;
  if (!scope && folder) {
    scope = resolveScopeFids(await listFiles(store, pid), { folder });
    if (!scope.length) return { ids: [], total: 0 };
  }
  const one = fid || (scope && scope.length === 1 ? scope[0] : undefined);
  const qLow = q ? q.trim().toLowerCase() : '';
  const ids = [];
  let scanned = 0;
  await store.scanEntries(pid, { fid: one, fids: one ? undefined : scope, status: status || undefined }, (chunk, read) => {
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
