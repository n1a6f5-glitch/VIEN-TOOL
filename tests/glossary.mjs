// core/services/glossary.js on both store adapters.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { createMemoryStore, createIdbStore } from '../core/db.js';
import * as P from '../core/project.js';
import { formatGlossaryText, listSpeakers, parseGlossaryText } from '../core/services/glossary.js';

let pass = 0, fail = 0;
const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n     ' + String(e.stack || e.message).split('\n').slice(0, 12).join('\n     ')); } };
const enc = s => new TextEncoder().encode(s);

await t('text export reads back as the same glossary; what does not fit is counted', async () => {
  const g = { 宗冬: 'Munefuyu', '美玖 先輩': 'Kak Miku', 式: 'a=b', 'A#': 'x # y' };
  const out = formatGlossaryText(g);
  assert.equal(out.skipped, 0);
  assert.deepEqual(parseGlossaryText(out.text), g);
  const odd = formatGlossaryText({ ...g, 'a=b': 'x', '#c': 'y', 'd\te': 'z', 空: '' });
  assert.equal(odd.skipped, 3);
  assert.deepEqual(parseGlossaryText(odd.text), g);
  assert.deepEqual(formatGlossaryText(undefined), { text: '', skipped: 0 });
});

let dbSeq = 0;
for (const [label, make] of [['memory', () => createMemoryStore()], ['indexeddb', () => createIdbStore('vien-glossary-' + (++dbSeq))]]) {
  await t(`[${label}] listSpeakers: the names of scanSpeakerNames with their lines, also after renames`, async () => {
    const st = make(), p = await P.createProject(st, 'x');
    await P.addFile(st, p.id, 'b.txt', enc('【花子】\n「一」\n【花子】\n「二」\n【花子】\n「三」\n【華子】\n「四」\n【華子】\n「五」\n【太郎】\n「六」\n'));
    const rows = async () => (await listSpeakers(st, p.id)).map(s => [s.name, s.count, s.tl, s.settled]);
    assert.deepEqual(await rows(), [['花子', 3, '', true], ['華子', 2, '', true], ['太郎', 1, '', true]]);
    assert.deepEqual((await rows()).map(r => r[0]), await P.scanSpeakerNames(st, p.id));

    const es = await P.listEntries(st, p.id);
    await P.setTranslation(st, es[0].id, { tgt: 'Satu', tgtName: 'Hana' });
    assert.deepEqual((await rows())[0], ['花子', 3, 'Hana', false]);
    // Untranslated lines of both speakers now carry the same translated name.
    await P.renameSpeakerGlobally(st, p.id, '花子', 'Hanako');
    await P.renameSpeakerGlobally(st, p.id, '華子', 'Hanako');
    assert.deepEqual(await rows(), [['花子', 3, 'Hanako', true], ['華子', 2, 'Hanako', true], ['太郎', 1, '', true]]);
  });
}

console.log(`\nglossary tests: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
