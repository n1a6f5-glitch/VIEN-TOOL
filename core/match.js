// core/match.js – pure tiered matching of stored entries against freshly parsed lines (no store access).
// Used by re-import so a translation follows the line it was written for instead of sticking to an index.

export const TAG_RE = /<T\d+>|<BR>/g;
const NOISE_RE = /[\s\p{P}\p{S}]/gu;

export function normalizeForMatch(s) {
  return String(s || '').normalize('NFKC').replace(TAG_RE, '').replace(NOISE_RE, '').toLowerCase();
}

const hasTgt = e => !!(e && e.tgt && e.tgt.trim());

function bigrams(s) {
  const m = new Map();
  for (let i = 0; i < s.length - 1; i++) {
    const g = s.slice(i, i + 2);
    m.set(g, (m.get(g) || 0) + 1);
  }
  return m;
}

// Dice coefficient over character bigrams; strings without a bigram never count as similar.
export function diceSimilarity(a, b) {
  if (a.length < 2 || b.length < 2) return 0;
  const ga = bigrams(a), gb = bigrams(b);
  let common = 0;
  for (const [g, n] of ga) common += Math.min(n, gb.get(g) || 0);
  return (2 * common) / (a.length - 1 + b.length - 1);
}

// Removes and returns the position in the ascending array `arr` closest to `pos` (ties → the earlier one).
function takeNearest(arr, pos) {
  let lo = 0, hi = arr.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid] < pos) lo = mid + 1; else hi = mid; }
  let k = lo;
  if (lo > 0 && (lo === arr.length || pos - arr[lo - 1] <= arr[lo] - pos)) k = lo - 1;
  return arr.splice(k, 1)[0];
}

export const SIMILAR_MIN = 0.8;

// Each old entry is used at most once; tiers run in order over every still-unpaired new line, so an
// earlier tier always claims first. Only `exact` may pair an untranslated old entry (to keep its id);
// the looser tiers exist to carry translations and must not let an empty twin steal or orphan one.
export function matchEntries(oldEntries, newLines) {
  const claimed = new Array(oldEntries.length).fill(false);
  const pairOf = new Array(newLines.length).fill(null);

  const runTier = (tier, keyOld, keyNew, eligible = hasTgt) => {
    const index = new Map();
    oldEntries.forEach((e, j) => {
      if (claimed[j] || !eligible(e)) return;
      const k = keyOld(e);
      if (k === null) return;
      if (!index.has(k)) index.set(k, []);
      index.get(k).push(j);
    });
    newLines.forEach((l, i) => {
      if (pairOf[i]) return;
      const k = keyNew(l);
      if (k === null) return;
      const list = index.get(k);
      if (!list || !list.length) return;
      const j = takeNearest(list, i);
      claimed[j] = true;
      pairOf[i] = { newIndex: i, old: oldEntries[j], tier };
    });
  };

  const exactKey = (idx, src) => String(idx) + '\0' + src;
  runTier('exact', e => exactKey(e.idx, e.src), l => exactKey(l.idx, l.src), () => true);
  runTier('moved', e => (e.name || '') + '\0' + e.src, l => (l.name || '') + '\0' + l.src);
  const normKey = s => { const n = normalizeForMatch(s); return n ? n : null; };
  runTier('normalized', e => normKey(e.src), l => normKey(l.src));

  // similar: same idx only, so the work stays linear in the number of lines.
  const byIdx = new Map();
  oldEntries.forEach((e, j) => {
    if (claimed[j] || !hasTgt(e)) return;
    const k = String(e.idx);
    if (!byIdx.has(k)) byIdx.set(k, []);
    byIdx.get(k).push(j);
  });
  newLines.forEach((l, i) => {
    if (pairOf[i]) return;
    const list = byIdx.get(String(l.idx));
    if (!list || !list.length) return;
    const nl = normalizeForMatch(l.src);
    let best = -1, bestScore = 0;
    for (const j of list) {
      const score = diceSimilarity(nl, normalizeForMatch(oldEntries[j].src));
      if (score < SIMILAR_MIN) continue;
      if (score > bestScore || (score === bestScore && Math.abs(j - i) < Math.abs(best - i))) { best = j; bestScore = score; }
    }
    if (best < 0) return;
    list.splice(list.indexOf(best), 1);
    claimed[best] = true;
    pairOf[i] = { newIndex: i, old: oldEntries[best], tier: 'similar' };
  });

  return {
    pairs: pairOf.filter(Boolean),
    unmatchedOld: oldEntries.filter((_, j) => !claimed[j])
  };
}
