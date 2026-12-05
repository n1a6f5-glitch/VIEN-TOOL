// ui/editor/text-tools.js — text helpers of the editor rows (pure; Node tests import them).
//   tagUse(src, tl)        { used: one boolean per tag of src, in order; missing: first tag TL still lacks, or '';
//                          extra: tags TL has too many of }. Tags are 'T1', 'BR', …
//   splitTags(text)        text pieces and tags: odd items are tags such as '<T1>'
//   wrapPreview(kind, tl, width)  TL as the repack of that file kind wraps it, one line per row
//   diffText(a, b)         { start, a, b, end }: common start and end around the part that differs
import { wrapText } from '../../core/util.js';
import { normalizeMalformedTags } from '../../core/qc.js';

export const splitTags = text => (text || '').split(/(<T\d+>|<BR>)/);
const tagsIn = text => splitTags(text).filter((_, i) => i % 2).map(s => s.slice(1, -1));

export function tagUse(src, tl) {
  const left = tagsIn(normalizeMalformedTags(tl));
  let missing = '';
  const used = tagsIn(src).map(tag => {
    const i = left.indexOf(tag);
    if (i >= 0) left.splice(i, 1); else missing = missing || tag;
    return i >= 0;
  });
  return { used, missing, extra: left };
}

// The engines treat the line breaks already in TL differently before they wrap.
export function wrapPreview(kind, tl, width) {
  const text = kind === 'scn' ? tl.replace(/\\n|<BR>|\r?\n/gi, ' ').replace(/ {2,}/g, ' ').trim()
    : kind === 'ks' ? tl.split('<BR>').join('\n') : tl;
  return wrapText(text, width, '\n').split('<BR>').join('\n');
}

export function diffText(a, b) {
  // Whole tags and whole characters, so neither is ever cut in half.
  const parts = s => s.match(/<T\d+>|<BR>|[^]/gu) || [];
  const x = parts(a), y = parts(b);
  let i = 0, j = 0;
  while (i < x.length && i < y.length && x[i] === y[i]) i++;
  while (j < x.length - i && j < y.length - i && x[x.length - 1 - j] === y[y.length - 1 - j]) j++;
  const mid = p => p.slice(i, p.length - j).join('');
  return { start: x.slice(0, i).join(''), a: mid(x), b: mid(y), end: x.slice(x.length - j).join('') };
}
