// ui/qc/qc-cache.js — the last QC result, kept up to date while rows are saved.
//   currentQc(pid)      { issues, changed } when it matches the database and the current scope (S.fid / S.folder), else null
//   scanQc(pid, opts)   runs QC for the current scope; opts { signal, onProgress({ done, total }) }. Rejects when aborted,
//                       so a partial result is never kept
//   qcSaved(entries)    these entries were written; call right after markQcDirty() or markDataChanged()
//   dropQc()            forget the result, so the next visit scans again
// Every other write only raises ctx.qcRev, which makes the result stale. appStore.qcStamp changes with the result.
import * as P from '../../core/project.js';
import { glossaryRules } from '../../core/qc.js';
import { checkEntry, listChangedSource } from '../../core/services/review.js';
import { ctx, resolveScopeFids, S, sanitizeScope } from '../state.js';
import { appStore } from '../store.js';

let cur = null;
// The running scan. Rows saved meanwhile may have been read before the save, so they are checked again at the end.
let run = null;

const scopeKey = () => JSON.stringify([S.fid, S.folder]);
const changedRow = e => (e.srcWas === undefined ? null : { entry: e, issues: [] });
const byGid = (a, b) => a.entry.gid - b.entry.gid;

function publish() {
  ctx.qcCache = cur;
  appStore.set(s => ({ qcStamp: s.qcStamp + 1 }));
}

function replaceRows(list, entries, make) {
  const ids = new Set(entries.map(e => e.id));
  return [...list.filter(x => !ids.has(x.entry.id)), ...entries.map(make).filter(Boolean)].sort(byGid);
}

function recheck(c, entries) {
  const mine = entries.filter(e => !c.fids || c.fids.has(e.fid));
  if (!mine.length) return;
  c.issues = replaceRows(c.issues, mine, e => checkEntry(e, c.rules));
  c.changed = replaceRows(c.changed, mine, changedRow);
}

export const currentQc = pid => (cur && cur.pid === pid && cur.rev === ctx.qcRev && cur.scope === scopeKey() ? cur : null);

export function dropQc() {
  cur = null;
  publish();
}

export function qcSaved(entries) {
  // Any other write since the result was current leaves a larger gap, and the result stays stale.
  const follows = c => c && c.rev === ctx.qcRev - 1;
  if (follows(run)) {
    run.rev = ctx.qcRev;
    for (const e of entries) if (e.pid === run.pid) run.late.set(e.id, e);
  }
  if (!follows(cur)) return;
  cur.rev = ctx.qcRev;
  recheck(cur, entries.filter(e => e.pid === cur.pid));
  publish();
}

export async function scanQc(pid, { signal, onProgress }) {
  const files = await P.listFiles(ctx.store, pid);
  signal.throwIfAborted();
  sanitizeScope(files);
  const r = run = { pid, rev: ctx.qcRev, late: new Map() };
  try {
    const scope = scopeKey(), fids = resolveScopeFids(files);
    const { glossary } = await P.ensureMigrated(ctx.store, pid);
    // qcRun reads the whole index again for every page of a multi-file scope, so files are checked one by one.
    const parts = fids ? files.filter(f => fids.includes(f.id)) : [null];
    const total = (fids ? parts : files).reduce((n, f) => n + f.stats.total, 0);
    let issues = [], before = 0;
    for (const f of parts) {
      const found = await P.qcRun(ctx.store, pid, {
        fid: f ? f.id : undefined,
        signal,
        onProgress: p => { if (!signal.aborted) onProgress({ done: before + p.done, total }); }
      });
      // An aborted qcRun resolves with what it has so far.
      signal.throwIfAborted();
      issues = issues.concat(found);
      if (f) before += f.stats.total;
    }
    const changed = (await listChangedSource(ctx.store, pid, { fids: fids || undefined, signal })).map(changedRow);
    if (r.rev === ctx.qcRev) {
      cur = { pid, rev: r.rev, scope, fids: fids && new Set(fids), rules: glossaryRules(glossary), issues: issues.sort(byGid), changed };
      recheck(cur, [...r.late.values()]);
      publish();
      return cur;
    }
  } finally {
    if (run === r) run = null;
  }
  // A bulk action ran meanwhile.
  return scanQc(pid, { signal, onProgress });
}
