// core/services/punctuation.js on both store adapters: rule cases, tags kept, idempotence, and a preview that equals
// what normalizePunctuationInTranslations then does.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { createMemoryStore, createIdbStore } from '../core/db.js';
import { TAG_RE } from '../core/match.js';
import * as P from '../core/project.js';
import { DEFAULT_PUNCT_RULES, PUNCT_RULES, normalizePunctuation, previewPunctuation } from '../core/services/punctuation.js';

let pass = 0, fail = 0;
const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n     ' + String(e.stack || e.message).split('\n').slice(0, 12).join('\n     ')); } };
const enc = s => new TextEncoder().encode(s);
const ALL = PUNCT_RULES.map(r => r.id);
const norm = (text, rules) => normalizePunctuation(text, rules ? { rules } : undefined);

// [text, rules (default when absent), out, byRule counts that are not 0]
const CASES = [
  ['Tunggu・・・ dulu', null, 'Tunggu... dulu', { 'ellipsis-dots': 1 }],
  ['Hmm･･･ ya', null, 'Hmm... ya', { 'ellipsis-dots': 1 }],
  ['Eh。。。 masa', null, 'Eh... masa', { 'ellipsis-dots': 1 }],
  ['Ya。 Begitu。', null, 'Ya. Begitu.', { kuten: 2 }],
  ['Satu、 dua、 tiga', null, 'Satu, dua, tiga', { touten: 2 }],
  ['Apa！？ （tidak）', null, 'Apa!? (tidak)', { fullwidth: 4 }],
  ['Jam １２：３０．', null, 'Jam 12:30.', { fullwidth: 6 }],
  ['ＡＢＣ ｘｙｚ ～；，', null, 'ABC xyz ~;,', { fullwidth: 9 }],
  ['Kata　kata', null, 'Kata kata', { 'ideo-space': 1 }],
  ['Hm…… ya…', null, 'Hm…… ya…', {}],
  ['Hm…… ya…', ['ellipsis-char'], 'Hm... ya...', { 'ellipsis-char': 2 }],
  ['Hm……… ya', ['ellipsis-char'], 'Hm...... ya', { 'ellipsis-char': 2 }],
  ['Sa－ya ラーメン', ALL, 'Sa-ya ラ-メン', { fullwidth: 1, prolonged: 1 }],
  ['ラーメン', null, 'ラーメン', {}],
  ['Tunggu・・・', ['kuten'], 'Tunggu・・・', {}],
  ['Eh。。', ['kuten'], 'Eh..', { kuten: 2 }],
  ['Ya。<T1>Tidak、<BR>Hmm・・・<T12>', null, 'Ya.<T1>Tidak,<BR>Hmm...<T12>', { kuten: 1, touten: 1, 'ellipsis-dots': 1 }],
  ['Ａ<T1>Ｂ', null, 'A <T1>B', { fullwidth: 2 }],
  ['Kata<T1>kata', null, 'Kata<T1>kata', {}],
  ['「Halo。」『Ya』', null, '「Halo.」『Ya』', { kuten: 1 }],
  ['ジョン・スミス', null, 'ジョン・スミス', {}],
  // Full-width angle brackets are kept only where converting them would make a tag, judged between real tags.
  ['１＜２<T1>', null, '1<2<T1>', { fullwidth: 3 }],
  ['＜Ｔ１＞ dan ＜ＢＲ＞', null, '＜T1＞ dan ＜BR＞', { fullwidth: 4 }],
  ['＜Ｔ１＞<BR>a＜b', null, '＜T1＞<BR>a<b', { fullwidth: 3 }],
  ['a<T1＞', null, 'a<T1＞', {}],
  ['', null, '', {}]
];

await t('every rule turns its characters into the Latin form, in table order', async () => {
  for (const [text, rules, out, counts] of CASES) {
    const r = norm(text, rules);
    assert.equal(r.out, out, text);
    const nonZero = Object.fromEntries(Object.entries(r.byRule).filter(([, n]) => n));
    assert.deepEqual(nonZero, counts, text);
    assert.equal(r.count, Object.values(counts).reduce((a, b) => a + b, 0), text);
  }
  assert.deepEqual(DEFAULT_PUNCT_RULES, ['ellipsis-dots', 'kuten', 'touten', 'fullwidth', 'ideo-space']);
  assert.deepEqual(Object.keys(norm('a', ['prolonged', 'kuten']).byRule), ['kuten', 'prolonged'], 'byRule lists the given rules in table order');
});

await t('tags never change, a second run changes nothing, and quotes or plain text stay as they are', async () => {
  const tagged = ['。<T1>。', '<BR>、、<BR>', 'Ａ<T3>ｂ<T44>Ｃ', '<T1>・・・<T2>', '<T1><BR>', '、<T1>Ｘ<T2>y', '<T1>T1<BR>BR。', '<T1>＜ＢＲ＞', '＜T1>a', 'x<＜Ｔ２＞>'];
  for (const text of [...CASES.map(c => c[0]), ...tagged]) {
    for (const rules of [DEFAULT_PUNCT_RULES, ALL, ['fullwidth'], []]) {
      const once = norm(text, rules);
      assert.deepEqual(once.out.match(TAG_RE), text.match(TAG_RE), `tags of ${text}`);
      const twice = norm(once.out, rules);
      assert.equal(twice.out, once.out, `idempotent ${text}`);
      assert.equal(twice.count, 0, `nothing left in ${text}`);
    }
  }
  for (const text of ['Halo, apa kabar? (Baik.) 12:30', 'a<T1>b c<BR>d', 'Kata...  dua', '「」『』「x」']) assert.equal(norm(text, ALL).out, text);
  const q = norm('「Ya。」『Tidak、』', ALL).out;
  assert.deepEqual(q.match(/[「」『』]/g), ['「', '」', '『', '』']);
});

await t('a lone middle dot is counted and left alone; runs are not lone dots', async () => {
  assert.deepEqual([norm('ジョン・スミス').single, norm('ジョン・スミス').out], [1, 'ジョン・スミス']);
  assert.equal(norm('A・B･C・・・D').single, 2);
  assert.equal(norm('Hmm・・・').single, 0);
  assert.equal(norm('A・<T1>・B').single, 2, 'a tag ends a run');
  assert.equal(norm('Hmm・・・', ['kuten']).single, 0, 'a run left in place is not counted');
});

let dbSeq = 0;
for (const [label, make] of [['memory', () => createMemoryStore()], ['indexeddb', () => createIdbStore('vien-punct-' + (++dbSeq))]]) {
  const project = async () => {
    const st = make(), p = await P.createProject(st, 'x');
    const a = await P.addFile(st, p.id, 'bab/a.txt', enc('【花子】\n「一。」\n【花子】\n「二」\n【太郎】\n「三」\n'), { path: 'bab/a.txt' });
    await P.addFile(st, p.id, 'b.txt', enc('【花子】\n「四、」\n【太郎】\n「五」\n'));
    const es = await P.listEntries(st, p.id);
    const tl = [[0, 'Satu。 Dua、 tiga・・・<T1>'], [1, 'Ｈａｌｏ！<BR>ya　ya…'], [2, 'ジョン・スミス datang。'], [3, 'Tanpa masalah.'], [4, 'ラーメン enak……']];
    for (const [i, tgt] of tl) await P.setTranslation(st, es[i].id, { tgt, tgtName: i ? '' : 'Hana。' });
    return { st, pid: p.id, fid: a.file.id, ids: es.map(e => e.id) };
  };
  const rows = async (st, pid) => new Map((await P.listEntries(st, pid)).map(e => [e.id, [e.tgt, e.tgtName || '', e.name, e.src, e.status]]));

  await t(`[${label}] the preview is what the bulk action does, for every rule set and scope; undo restores`, async () => {
    const { st, pid, fid, ids } = await project();
    const ruleSets = [DEFAULT_PUNCT_RULES, ALL, ['kuten'], ['ellipsis-char', 'prolonged'], ['ideo-space', 'fullwidth'], []];
    const scopes = [{}, { fid }, { folder: 'bab' }, { folder: 'tidak-ada' }, { fids: [] }, { fids: [fid] }];
    let changed = 0;
    for (const rules of ruleSets) for (const scope of scopes) {
      const opts = { rules, ...scope }, name = JSON.stringify(opts);
      const pre = await previewPunctuation(st, pid, opts);
      const before = await rows(st, pid);
      const r = await P.normalizePunctuationInTranslations(st, pid, opts);
      assert.deepEqual([pre.lines, pre.occurrences], [r.replacedEntries, r.occurrences], name);
      const after = await rows(st, pid);
      const diff = [...after].filter(([id, v]) => v[0] !== before.get(id)[0]).map(([id, v]) => [id, before.get(id)[0], v[0]]);
      assert.deepEqual(pre.rows.map(x => [x.id, x.before, x.after]), diff, name);
      for (const [id, v] of after) assert.deepEqual(v.slice(1), before.get(id).slice(1), `speaker, source and status of ${id}: ${name}`);
      for (const [, was, now] of diff) assert.deepEqual(now.match(TAG_RE), was.match(TAG_RE), `tags ${name}: ${now}`);
      changed += diff.length;
      if (r.replacedEntries) {
        const [h] = (await st.where('history', 'pid', pid)).sort((x, y) => y.ts - x.ts);
        assert.equal(h.label, `Rapikan tanda baca (${r.replacedEntries} baris)`);
        await P.undoApply(st, pid);
      }
      assert.deepEqual(await rows(st, pid), before, name);
    }
    assert.ok(changed > 15, 'the cases change something: ' + changed);
    const pre = await previewPunctuation(st, pid, {});
    assert.deepEqual([pre.lines, pre.occurrences, pre.singleLines], [3, 10, 1]);
    assert.deepEqual(pre.byRule, { 'ellipsis-dots': 1, kuten: 2, touten: 1, fullwidth: 5, 'ideo-space': 1 });
    assert.equal(pre.rows.find(x => x.id === ids[0]).after, 'Satu. Dua, tiga...<T1>');
  });

  await t(`[${label}] excluded rows are left as they are, and a second run finds nothing`, async () => {
    const { st, pid, ids } = await project();
    const before = await rows(st, pid);
    const r = await P.normalizePunctuationInTranslations(st, pid, { excludeIds: [ids[1]] });
    assert.equal(r.replacedEntries, 2);
    const after = await rows(st, pid);
    assert.equal(after.get(ids[1])[0], before.get(ids[1])[0]);
    assert.equal(after.get(ids[0])[0], 'Satu. Dua, tiga...<T1>');
    assert.equal(after.get(ids[0])[1], 'Hana。', 'the speaker name is not touched');
    assert.equal(after.get(ids[0])[3], before.get(ids[0])[3], 'the source is not touched');
    assert.deepEqual((await previewPunctuation(st, pid, {})).rows.map(x => x.id), [ids[1]]);
    await P.normalizePunctuationInTranslations(st, pid, {});
    const again = await P.normalizePunctuationInTranslations(st, pid, {});
    assert.deepEqual([again.replacedEntries, again.canUndo], [0, false]);
  });

  await t(`[${label}] limit caps the rows, not the counts; aborting rejects within a chunk`, async () => {
    const { st, pid } = await project();
    const pre = await previewPunctuation(st, pid, {}, { limit: 1, chunk: 2 });
    assert.deepEqual([pre.rows.length, pre.lines, pre.occurrences], [1, 3, 10]);
    let scanned = 0;
    await previewPunctuation(st, pid, { folder: 'bab' }, { chunk: 2, onProgress: p => { scanned = p.scanned; } });
    assert.equal(scanned, 3, 'a folder counts its own rows only');
    const ac = new AbortController();
    let calls = 0;
    await assert.rejects(previewPunctuation(st, pid, {}, { chunk: 1, signal: ac.signal, onProgress: () => { calls++; ac.abort(); } }), { name: 'AbortError' });
    assert.equal(calls, 1);
  });
}

await t('the limit of 200 rows keeps the full totals', async () => {
  const st = createMemoryStore(), p = await P.createProject(st, 'x');
  const { file } = await P.addFile(st, p.id, 'a.txt', enc('「一」\n'));
  const [e] = await P.listEntries(st, p.id);
  await st.putMany('entries', Array.from({ length: 450 }, (_, k) => ({ ...e, id: k ? 'e' + k : e.id, idx: String(k), gid: k + 1, fid: file.id, tgt: `Baris ${k}。`, status: 'draft' })));
  const pre = await previewPunctuation(st, p.id, {});
  assert.deepEqual([pre.rows.length, pre.lines, pre.occurrences], [200, 450, 450]);
  assert.deepEqual(pre.rows.slice(0, 2).map(r => r.gid), [1, 2]);
});

console.log(`\npunctuation tests: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
