// Table tests for core/match.js: tier order, single use of old entries, nearest candidate, edge cases.
import assert from 'node:assert/strict';
import { normalizeForMatch, matchEntries, diceSimilarity } from '../core/match.js';

let pass = 0, fail = 0;
const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n     ' + String(e.stack || e.message).split('\n').slice(0, 6).join('\n     ')); } };

let seq = 0;
const old = (idx, name, src, tgt = '') => ({ id: 'o' + (++seq), idx: String(idx), name, src, tgt });
const nl = (idx, name, src) => ({ idx: String(idx), name, src });
// Compact view: one [newIndex, old.id, tier] per pair.
const view = r => r.pairs.map(p => [p.newIndex, p.old.id, p.tier]);

await t('normalizeForMatch: NFKC, tags, spaces, punctuation, case', async () => {
  assert.equal(normalizeForMatch('<T1>「Ｈｅｌｌｏ、 World！」<BR>'), 'helloworld');
  assert.equal(normalizeForMatch('おはよう……。'), 'おはよう');
  assert.equal(normalizeForMatch('「……」'), '');
  assert.equal(normalizeForMatch(undefined), '');
});

await t('diceSimilarity: identical 1, disjoint 0, under two chars never similar', async () => {
  assert.equal(diceSimilarity('abcd', 'abcd'), 1);
  assert.equal(diceSimilarity('abcd', 'wxyz'), 0);
  assert.equal(diceSimilarity('a', 'a'), 0);
  assert.equal(diceSimilarity('', 'ab'), 0);
});

await t('exact: same idx + same src, name may differ; untranslated entries pair too (id reuse)', async () => {
  const a = old(0, '太郎', 'やあ'), b = old(1, '花子', 'こんにちは', 'Halo');
  const r = matchEntries([a, b], [nl(0, 'タロウ', 'やあ'), nl(1, '花子', 'こんにちは')]);
  assert.deepEqual(view(r), [[0, a.id, 'exact'], [1, b.id, 'exact']]);
  assert.deepEqual(r.unmatchedOld, []);
});

await t('moved: line inserted at the top keeps translations with their lines', async () => {
  const a = old(0, '太郎', 'やあ', 'Hai'), b = old(1, '花子', 'こんにちは', 'Halo');
  const r = matchEntries([a, b], [nl(0, '', '新しい行'), nl(1, '太郎', 'やあ'), nl(2, '花子', 'こんにちは')]);
  assert.deepEqual(view(r), [[1, a.id, 'moved'], [2, b.id, 'moved']]);
  assert.deepEqual(r.unmatchedOld, []);
});

await t('moved: picks the nearest of several candidates', async () => {
  const a = old(0, 'A', 'うん', 'ya1'), b = old(5, 'A', 'うん', 'ya2'), c = old(9, 'A', 'うん', 'ya3');
  const r = matchEntries([a, b, c], [nl(10, 'X', 'ほか'), nl(11, 'X', 'ほか'), nl(12, 'A', 'うん')]);
  // new position 2 is nearest to old position 2 (c).
  assert.deepEqual(view(r), [[2, c.id, 'moved']]);
});

await t('moved/normalized/similar skip untranslated old entries: an empty twin cannot steal or orphan a translation', async () => {
  const done = old(0, 'A', '同じ台詞', 'Kalimat sama'), empty = old(1, 'A', '同じ台詞');
  // Both lines move; the new line sits nearer the untranslated twin.
  const r = matchEntries([done, empty], [nl(7, 'B', '別'), nl(8, 'B', '別'), nl(9, 'A', '同じ台詞')]);
  assert.deepEqual(view(r), [[2, done.id, 'moved']]);
  assert.deepEqual(r.unmatchedOld.map(e => e.id), [empty.id]);
  // Same for the normalized and similar tiers.
  const d2 = old(3, 'A', '「やあ、元気？」', 'Hai'), e2 = old(4, 'A', '「やあ、元気？」');
  const r2 = matchEntries([d2, e2], [nl(4, 'B', 'やあ元気')]);
  assert.deepEqual(view(r2), [[0, d2.id, 'normalized']]);
  const e3 = old(2, 'A', 'あいうえおかきくけこさしすせ');
  assert.deepEqual(view(matchEntries([e3], [nl(2, 'A', 'あいうえおかきくけこさしすそ')])), []);
});

await t('normalized: punctuation/space/full-width differences; empty keys never pair', async () => {
  const a = old(0, 'A', '「Ｈｅｌｌｏ」', 'Halo'), b = old(1, 'A', '「……」', '...');
  const r = matchEntries([a, b], [nl(5, 'B', 'hello!'), nl(6, 'B', '――')]);
  assert.deepEqual(view(r), [[0, a.id, 'normalized']]);
  assert.deepEqual(r.unmatchedOld.map(e => e.id), [b.id]);
});

await t('similar: same idx with Dice >= 0.8; below threshold or other idx → no pair', async () => {
  const a = old(3, 'A', 'あいうえおかきくけこさしすせ', 'TL');
  assert.deepEqual(view(matchEntries([a], [nl(3, 'A', 'あいうえおかきくけこさしすそ')])), [[0, a.id, 'similar']]);
  assert.deepEqual(view(matchEntries([a], [nl(4, 'A', 'あいうえおかきくけこさしすそ')])), []);
  assert.deepEqual(view(matchEntries([a], [nl(3, 'A', 'まったく違う文')])), []);
});

await t('similar: normalized strings under two characters never pair', async () => {
  const a = old(0, 'A', 'あ', 'Ah'), b = old(1, 'A', '「……」', '...');
  const r = matchEntries([a, b], [nl(0, 'A', 'い'), nl(1, 'A', '「――」')]);
  assert.deepEqual(view(r), []);
  assert.equal(r.unmatchedOld.length, 2);
});

await t('tier priority: an exact match claims before a moved candidate elsewhere', async () => {
  const a = old(0, 'A', 'うん', 'ya-0'), b = old(1, 'A', 'うん', 'ya-1');
  // new line 0 could take b by "moved" (nearest?) but line 1 exact-matches b first.
  const r = matchEntries([a, b], [nl(9, 'A', 'うん'), nl(1, 'A', 'うん')]);
  assert.deepEqual(view(r).sort((x, y) => x[0] - y[0]), [[0, a.id, 'moved'], [1, b.id, 'exact']]);
});

await t('each old entry is used at most once', async () => {
  const a = old(0, 'A', 'うん', 'ya');
  const r = matchEntries([a], [nl(5, 'A', 'うん'), nl(6, 'A', 'うん'), nl(7, 'A', 'うん')]);
  assert.equal(r.pairs.length, 1);
  assert.equal(new Set(r.pairs.map(p => p.old.id)).size, 1);
});

await t('unmatched old entries are reported in their original order', async () => {
  const a = old(0, 'A', '一', 'x'), b = old(1, 'A', '二'), c = old(2, 'A', '三', 'z');
  const r = matchEntries([a, b, c], [nl(0, 'A', '全然違う')]);
  assert.deepEqual(r.unmatchedOld.map(e => e.id), [a.id, b.id, c.id]);
});

console.log(`match tests: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
