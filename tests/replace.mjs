// core/services/replace.js on both store adapters: the preview must equal what replaceInTranslations then does.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { createMemoryStore, createIdbStore } from '../core/db.js';
import { TAG_RE } from '../core/match.js';
import * as P from '../core/project.js';
import { checkReplace, previewReplace } from '../core/services/replace.js';

let pass = 0, fail = 0;
const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n     ' + String(e.stack || e.message).split('\n').slice(0, 12).join('\n     ')); } };
const enc = s => new TextEncoder().encode(s);

await t('checkReplace: patterns that match empty text, invalid patterns and tags are refused', async () => {
  const err = (findText, o = {}) => checkReplace({ findText, ...o }).error;
  for (const p of ['a*', '^', '$', String.raw`\b`, 'x?', '(?:)', 'a|']) {
    assert.equal(err(p, { regex: true }), 'blank', p);
    assert.equal(err(p), '', 'as plain text ' + p);
  }
  assert.equal(err('a*', { regex: true, exactMatch: true }), 'blank');
  assert.equal(err(''), 'none');
  assert.equal(err('(', { regex: true }), 'regex');
  assert.equal(err('a+', { regex: true }), '');
  for (const replaceText of ['x<T1>', '<BR>']) for (let i = 0; i < 2; i++) assert.equal(err('a', { replaceText }), 'tag');
  const hint = (findText, regex = false) => checkReplace({ findText, regex }).tagInFind;
  assert.deepEqual([hint('a<T12>'), hint('<br>'), hint(String.raw`<T\d+>`, true), hint('a < b'), hint('T1')], [true, true, true, false, false]);
});

let dbSeq = 0;
for (const [label, make] of [['memory', () => createMemoryStore()], ['indexeddb', () => createIdbStore('vien-replace-' + (++dbSeq))]]) {
  const project = async () => {
    const st = make(), p = await P.createProject(st, 'x');
    const a = await P.addFile(st, p.id, 'bab/a.txt', enc('【花子】\n「一」\n【花子】\n「二」\n【太郎】\n「三」\n'), { path: 'bab/a.txt' });
    await P.addFile(st, p.id, 'b.txt', enc('【花子】\n「四」\n【太郎】\n「五」\n'));
    const es = await P.listEntries(st, p.id);
    for (const [i, tgt] of [[0, 'Kata kata'], [1, 'perkataan T1 <T1> kata<BR>KATA'], [3, 'kata']]) await P.setTranslation(st, es[i].id, { tgt, tgtName: i ? '' : 'Hana kata' });
    return { st, pid: p.id, fid: a.file.id };
  };
  const texts = async (st, pid) => new Map((await P.listEntries(st, pid)).map(e => [e.id, [e.tgt, e.tgtName || '', e.name]]));

  await t(`[${label}] the preview is what replaceInTranslations does, for every option and scope`, async () => {
    const { st, pid, fid } = await project();
    const cases = [{}, { matchCase: true }, { exactMatch: true }, { preserveCase: true }, { regex: true, findText: 'k.t' }, { findText: 'T1' }, { findText: '.', regex: true },
      { fid }, { folder: 'bab' }, { folder: 'tidak-ada' }, { fids: [] }, { findText: 'kata', replaceText: 'kata' },
      { targetField: 'speaker', findText: '花' }, { targetField: 'speaker', findText: '花', translatedOnly: true }, { targetField: 'speaker' }];
    let changed = 0;
    for (const c of cases) {
      const opts = { findText: 'kata', replaceText: 'ucap', ...c }, name = JSON.stringify(c);
      const pre = await previewReplace(st, pid, opts);
      const before = await texts(st, pid);
      const r = await P.replaceInTranslations(st, pid, opts);
      assert.deepEqual([pre.lines, pre.occurrences], [r.replacedEntries, r.occurrences], name);
      const after = await texts(st, pid), at = c.targetField === 'speaker' ? 1 : 0;
      const diff = [...after].filter(([id, v]) => v[at] !== before.get(id)[at]).map(([id, v]) => [id, before.get(id)[at] || before.get(id)[2], v[at]]);
      assert.deepEqual(pre.rows.map(x => [x.id, x.before, x.after]), diff, name);
      for (const [, was, now] of diff) assert.deepEqual(now.match(TAG_RE), was.match(TAG_RE), `tags ${name}: ${now}`);
      changed += diff.length;
      if (r.replacedEntries) await P.undoApply(st, pid);
      assert.deepEqual(await texts(st, pid), before, name);
    }
    assert.ok(changed > 20, 'the cases change something: ' + changed);
  });

  await t(`[${label}] limit caps the rows, not the counts; aborting rejects within a chunk`, async () => {
    const { st, pid } = await project();
    const pre = await previewReplace(st, pid, { findText: 'kata', replaceText: 'x' }, { limit: 1, chunk: 2 });
    assert.deepEqual([pre.rows.length, pre.lines], [1, 3]);
    let scanned = 0;
    await previewReplace(st, pid, { findText: 'kata', folder: 'bab' }, { chunk: 2, onProgress: p => { scanned = p.scanned; } });
    assert.equal(scanned, 3, 'a folder counts its own rows only');
    const ac = new AbortController();
    let calls = 0;
    await assert.rejects(previewReplace(st, pid, { findText: 'kata', replaceText: 'x' }, { chunk: 1, signal: ac.signal, onProgress: () => { calls++; ac.abort(); } }), { name: 'AbortError' });
    assert.equal(calls, 1);
  });
}

console.log(`\nreplace tests: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
