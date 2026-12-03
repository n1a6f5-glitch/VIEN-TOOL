// core/services/review.js — helpers of the check screen that work on single entries instead of a whole qcRun.
import { CRIT_TYPES, validate } from '../qc.js';

// The result qcRun would give for this entry ({ entry, issues, critical }), or null when it has no issue.
// rules: glossaryRules(project.glossary)
export function checkEntry(entry, rules) {
  if (!entry.tgt || !entry.tgt.trim()) return null;
  const issues = validate({ text: entry.src, name: entry.name }, { text: entry.tgt, name: entry.tgtName || entry.name }, { maxLen: 0, rules })
    .filter(x => x.type !== 'overflow' && x.type !== 'quote');
  return issues.length ? { entry, issues, critical: issues.some(x => CRIT_TYPES.includes(x.type)) } : null;
}

// Entries whose source changed since they were translated (srcWas), in gid order. Aborting rejects.
// fids: file ids to look in; leave out for the whole project.
export async function listChangedSource(store, pid, { fids, signal } = {}) {
  const out = [];
  // scanEntries reads an empty list as "no filter".
  if (fids && !fids.length) return out;
  await store.scanEntries(pid, fids && fids.length === 1 ? { fid: fids[0] } : { fids }, chunk => {
    if (signal) signal.throwIfAborted();
    for (const e of chunk) if (e.srcWas !== undefined) out.push(e);
  });
  if (signal) signal.throwIfAborted();
  return out;
}
