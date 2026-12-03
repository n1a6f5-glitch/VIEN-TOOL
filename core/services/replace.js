// core/services/replace.js — checks and preview for replaceInTranslations (core/project.js), which takes the same options.
import { TAG_RE } from '../match.js';
import { buildFindRegex, ensureMigrated, listFiles, replaceInEntry, resolveScopeFids } from '../project.js';

const hasTag = text => text.search(TAG_RE) >= 0;
const isWholeMatch = (re, text) => (text.match(re) || []).includes(text);

// { re, error, tagInFind }. error: '' | 'none' (nothing to find) | 'regex' | 'blank' (matches empty text) | 'tag' (the
// replacement would add a tag). tagInFind: the pattern looks for a tag, and tags are never searched.
export function checkReplace({ findText, replaceText = '', ...opts }) {
  const re = buildFindRegex(findText, opts);
  if (!re) return { re, error: findText ? 'regex' : 'none', tagInFind: false };
  const tagInFind = hasTag(findText) || (findText.includes('<') && ['<T1>', '<BR>'].some(tag => isWholeMatch(re, tag)));
  // The sample has word, space and line borders, for patterns such as \b that need text around the empty match.
  const blank = ['', 'a 1'].some(text => (text.match(re) || []).includes(''));
  return { re, error: blank ? 'blank' : hasTag(replaceText) ? 'tag' : '', tagInFind };
}

// What replaceInTranslations would change, without its excludeIds: { rows, lines, occurrences }. rows holds the first
// `limit` changes in gid order, as { id, gid, before, after }; the two counts cover all of them.
// Aborting rejects. onProgress({ scanned, lines }) runs after every chunk; scanned counts the rows in scope. The chunks are small so that the page can
// answer a click in between.
export async function previewReplace(store, pid, opts, { limit = 200, signal, onProgress, chunk = 500 } = {}) {
  const out = { rows: [], lines: 0, occurrences: 0 };
  const { re, error } = checkReplace(opts);
  if (error) return out;
  await ensureMigrated(store, pid);
  const fids = opts.fids || resolveScopeFids(await listFiles(store, pid), opts);
  // scanEntries reads an empty list as "no filter".
  if (fids && !fids.length) return out;
  let scanned = 0;
  await store.scanEntries(pid, fids && fids.length === 1 ? { fid: fids[0] } : { fids }, part => {
    if (signal) signal.throwIfAborted();
    for (const e of part) {
      const r = replaceInEntry(e, re, opts.replaceText, opts);
      if (!r) continue;
      out.lines++;
      out.occurrences += r.count;
      if (out.rows.length < limit) out.rows.push({ id: e.id, gid: e.gid, before: r.before, after: r.after });
    }
    // A folder is read through the index of the whole project, so the rows read would exceed the folder's own.
    scanned += part.length;
    if (onProgress) onProgress({ scanned, lines: out.lines });
  }, { chunk });
  if (signal) signal.throwIfAborted();
  return out;
}
