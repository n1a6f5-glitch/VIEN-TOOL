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
export async function searchEntryIds(store, pid, { fid, fids, folder, status, q, onlyChoices = false, signal } = {}) {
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
  await store.scanEntries(pid, { fid: one, fids: one ? undefined : scope, status: status || undefined }, chunk => {
    if (signal) signal.throwIfAborted();
    for (const e of chunk) if (matchEntryFilter(e, { qLow, onlyChoices })) ids.push(e.id);
  });
  if (signal) signal.throwIfAborted();
  return { ids, total: ids.length };
}
