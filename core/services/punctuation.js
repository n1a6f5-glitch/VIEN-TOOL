// core/services/punctuation.js — Japanese punctuation in translations turned into its Latin form. The pure function is
// meant for any text (AI replies included); normalizePunctuationInTranslations (core/project.js) applies it to a project
// through punctInEntry, the same function the preview uses. 「」『』 are left alone: convertJpQuotes handles them on output.
import { ensureMigrated, fixTagSpacing, listFiles, resolveScopeFids, splitSafeSegments } from '../project.js';

// The order matters: runs of dots must become an ellipsis before kuten turns each 。 into a full stop.
const RULES = [
  { id: 'ellipsis-dots', on: true, re: /[・･]{2,}|。{2,}/g, to: '...' },
  { id: 'kuten', on: true, re: /。/g, to: '.' },
  { id: 'touten', on: true, re: /、/g, to: ',' },
  { id: 'fullwidth', on: true, re: /[！-～]/g, to: c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0) },
  { id: 'ideo-space', on: true, re: /　/g, to: ' ' },
  // Off by default: … is a proper character in Latin text, and ー can belong to a name.
  { id: 'ellipsis-char', on: false, re: /…{1,2}/g, to: '...' },
  { id: 'prolonged', on: false, re: /ー/g, to: '-' }
];

export const PUNCT_RULES = Object.freeze(RULES.map(({ id, on }) => Object.freeze({ id, on })));
export const DEFAULT_PUNCT_RULES = Object.freeze(RULES.filter(r => r.on).map(r => r.id));

// A lone middle dot often separates the parts of a name (ジョン・スミス): it is counted for a manual check, never changed.
const SINGLE_RE = /(?<![・･])[・･](?![・･])/g;
const TAG_TEST_RE = /<T\d+>|<BR>/;

// One piece of text between tags through the given rules: { text, counts }. keepAngles leaves ＜ and ＞ as they are.
function runRules(piece, on, keepAngles) {
  const counts = {};
  let text = piece;
  for (const r of on) {
    let n = 0;
    text = text.replace(r.re, m => {
      if (keepAngles && (m === '＜' || m === '＞')) return m;
      n++;
      return typeof r.to === 'function' ? r.to(m) : r.to;
    });
    counts[r.id] = n;
  }
  return { text, counts };
}

// { out, count, byRule, single }. rules: the ids to apply, run in the order of PUNCT_RULES. byRule has every given rule,
// single counts lone middle dots. Text with nothing to change comes back as it was.
export function normalizePunctuation(text, { rules = DEFAULT_PUNCT_RULES } = {}) {
  const on = RULES.filter(r => rules.includes(r.id));
  const byRule = Object.fromEntries(on.map(r => [r.id, 0]));
  const res = { out: text || '', count: 0, byRule, single: 0 };
  if (!text) return res;
  const parts = splitSafeSegments(text);
  for (let i = 0; i < parts.length; i += 2) {
    if (!parts[i]) continue;
    let piece = runRules(parts[i], on, false);
    // Full-width ＜Ｔ１＞ would turn into a real tag, which the engines would then read as markup.
    if (TAG_TEST_RE.test(piece.text)) piece = runRules(parts[i], on, true);
    parts[i] = piece.text;
    for (const id in piece.counts) byRule[id] += piece.counts[id];
    res.single += (parts[i].match(SINGLE_RE) || []).length;
  }
  res.count = on.reduce((n, r) => n + byRule[r.id], 0);
  // Same spacing fix as Find & Replace, only on text that was changed.
  if (res.count) res.out = fixTagSpacing(parts.join(''));
  return res;
}

// What the cleanup does to one entry's translation: { before, after, count, byRule, single, changed }, or null for an
// entry without a translation. Speaker names and source text are never read.
export function punctInEntry(e, rules = DEFAULT_PUNCT_RULES) {
  if (!(e.tgt && e.tgt.trim())) return null;
  const r = normalizePunctuation(e.tgt, { rules });
  return { before: e.tgt, after: r.out, count: r.count, byRule: r.byRule, single: r.single, changed: r.count > 0 && r.out !== e.tgt };
}

// What normalizePunctuationInTranslations would change, without its excludeIds: { rows, lines, occurrences, byRule,
// singleLines }. rows holds the first `limit` changes in gid order as { id, gid, before, after }; the counts cover all of
// them. singleLines counts the translated rows in scope with a lone middle dot. Aborting rejects; onProgress as in
// previewReplace.
export async function previewPunctuation(store, pid, opts = {}, { limit = 200, signal, onProgress, chunk = 500 } = {}) {
  const rules = opts.rules || DEFAULT_PUNCT_RULES;
  const out = { rows: [], lines: 0, occurrences: 0, byRule: Object.fromEntries(RULES.filter(r => rules.includes(r.id)).map(r => [r.id, 0])), singleLines: 0 };
  if (!Object.keys(out.byRule).length) return out;
  await ensureMigrated(store, pid);
  const fids = opts.fids || resolveScopeFids(await listFiles(store, pid), opts);
  // scanEntries reads an empty list as "no filter".
  if (fids && !fids.length) return out;
  let scanned = 0;
  await store.scanEntries(pid, fids && fids.length === 1 ? { fid: fids[0] } : { fids }, part => {
    if (signal) signal.throwIfAborted();
    for (const e of part) {
      const r = punctInEntry(e, rules);
      if (!r) continue;
      if (r.single) out.singleLines++;
      if (!r.changed) continue;
      out.lines++;
      out.occurrences += r.count;
      for (const id in r.byRule) out.byRule[id] += r.byRule[id];
      if (out.rows.length < limit) out.rows.push({ id: e.id, gid: e.gid, before: r.before, after: r.after });
    }
    scanned += part.length;
    if (onProgress) onProgress({ scanned, lines: out.lines });
  }, { chunk });
  if (signal) signal.throwIfAborted();
  return out;
}
