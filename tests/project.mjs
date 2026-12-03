// End-to-end: import -> batch export -> "AI" translation -> apply -> repack -> re-import, for every engine, on the memory store.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { createMemoryStore, createIdbStore, uid } from '../core/db.js';
import * as P from '../core/project.js';
import { importScript } from '../core/engines/index.js';
import * as B from '../core/backup.js';
import { buildPsb, O, C, S, I, NUL } from './psb-builder.mjs';
import { scnMdfWrap } from '../core/engines/scn.js';

let pass = 0, fail = 0;
const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n     ' + String(e.stack || e.message).split('\n').slice(0, 6).join('\n     ')); } };
const enc = s => new TextEncoder().encode(s);
const dec = b => new TextDecoder('utf-8').decode(b);

const KS = '*start|プロローグ\r\n#太郎\r\n「おはよう」[l][r]\r\n続き[p]\r\n\r\n#花子\r\nこんにちは[r]\r\n世界[p]\r\n';
const TXT = '【太郎】\n「やあ」\n【花子】\n「こんにちは」\n';
const ARTTXT = '*a\n[name Taro]\nこんにちは\n\n[name Hana]\nおはよう\n\n';
const AST = 'astver = 2.0\nastname = "ast"\nast = {\n\tblock_00000 = {\n\t\ttext = {\n\t\t\tja = {\n\t\t\t\t{ name = {"妃愛"}, "「では、いってまいります」", {"rt2"}, },\n\t\t\t},\n\t\t},\n\t},\n\tblock_00001 = {\n\t\ttext = {\n\t\t\tja = { { "ナレーション" }, },\n\t\t},\n\t},\n}\n';
const VJ = JSON.stringify([{ name: 'アキラ', message: '「おはよう」' }, { message: '地の文です。' }, { name: 'ミオ', message: '「やあ」' }]);
const psbT = (n, m) => C(S(n), S(n), S(m), NUL, I(0), NUL);
const SCN = buildPsb(O([['scenes', C(O([['title', S('t')], ['texts', C(psbT('太郎', 'こんにちは'), psbT('', 'ナレーション'), psbT('花子', 'おはよう'))]]))]]));

const CASES = [['a.ks', KS, 'ks'], ['b.txt', TXT, 'txt'], ['c.txt', ARTTXT, 'artemis-txt'], ['d.ast', AST, 'ast'], ['e.json', VJ, 'vntp']];

for (const [name, text, kind] of CASES) {
  await t(`${kind}: import -> batch -> translate -> apply -> repack -> reimport`, async () => {
    const st = createMemoryStore(), p = await P.createProject(st, 'x');
    const { file, count } = await P.addFile(st, p.id, name, enc(text)); assert.equal(file.kind, kind); assert.ok(count > 0, 'entries');
    const b = await P.exportBatch(st, p.id, { count: 999 }); assert.equal(b.count, count);
    // fake AI: prefix every body with "~" (keeps ids/names/tags)
    const ai = b.text.split('\n').map(l => /^(\d{6}\. (?:\([^)]*\)\s*|\[[^\]]*\]\s*)*)(.*)$/.exec(l) ? l.replace(/^(\d{6}\. (?:\([^)]*\)\s*|\[[^\]]*\]\s*)*)/, '$1~') : l).join('\n');
    const ap = await P.applyBatch(st, p.id, ai); assert.equal(ap.applied, count); assert.equal(ap.unknown.length, 0); assert.equal(ap.flagged, 0);
    const s = await P.stats(st, p.id); assert.equal(s.draft, count);
    const out = await P.repackFile(st, file.id); assert.equal(out.translated, count);
    const again = await importScript(name, out.bytes);
    assert.equal(again.entryCount, count, 'entry count stable after repack');
    assert.ok(again.lines.every(l => /\] ~/.test(l)), again.lines.join('\n'));
  });
}

await t('scn (plain + MDF): import -> apply -> repack -> reimport', async () => {
  for (const wrap of [false, true]) {
    const st = createMemoryStore(), p = await P.createProject(st, 'x');
    const bytes = wrap ? await scnMdfWrap(SCN) : SCN;
    const { file, count } = await P.addFile(st, p.id, 'x.scn', bytes); assert.equal(file.kind, 'scn'); assert.equal(count, 3);
    assert.ok(file.importLog && file.importLog.entries.length >= 6, 'SCN import log persisted on file');
    const es = await P.listEntries(st, p.id);
    for (const e of es) await P.setTranslation(st, e.id, { tgt: '~' + e.src, tgtName: e.name && e.name !== 'Narasi' ? 'N' + e.gid : '' });
    const out = await P.repackFile(st, file.id);
    assert.equal(out.verifyOk, true, 'SCN repack self-verified');
    assert.ok(out.log && out.log.entries.length >= 4, 'SCN export log returned');
    const again = await importScript('x.scn', out.bytes); assert.equal(again.entryCount, 3); assert.ok(again.lines.every(l => /\] ~/.test(l)), again.lines.join('\n'));
  }
});

await t('untranslated repack is byte-identical for text formats', async () => {
  for (const [name, text] of [['a.ks', KS], ['b.txt', TXT], ['c.txt', ARTTXT]]) {
    const st = createMemoryStore(), p = await P.createProject(st, 'x');
    const { file } = await P.addFile(st, p.id, name, enc(text));
    assert.equal(dec((await P.repackFile(st, file.id)).bytes), text, name);
  }
});

await t('tag guard flags mismatched <T#>; fixing it clears the flag', async () => {
  const st = createMemoryStore(), p = await P.createProject(st, 'x'); await P.addFile(st, p.id, 'a.ks', enc('ふふ[heart]ですね[p]\r\n'));
  const e = (await P.listEntries(st, p.id)).find(x => /<T\d+>/.test(x.src)); assert.ok(e, 'has tag entry');
  let r = await P.setTranslation(st, e.id, { tgt: 'tanpa tag' }); assert.equal(r.status, 'flag');
  r = await P.setTranslation(st, e.id, { tgt: e.src }); assert.equal(r.status, 'draft');
});

await t('global ids continue across files; batch export respects from/count/status; names applied', async () => {
  const st = createMemoryStore(), p = await P.createProject(st, 'x');
  const a = await P.addFile(st, p.id, 'b.txt', enc(TXT)), b = await P.addFile(st, p.id, 'e.json', enc(VJ));
  const es = await P.listEntries(st, p.id); assert.deepEqual(es.map(e => e.gid), [1, 2, 3, 4, 5]);
  const bt = await P.exportBatch(st, p.id, { from: 3, count: 2 }); assert.equal(bt.count, 2); assert.equal(bt.firstGid, 3);
  await P.setTranslation(st, es[0].id, { tgt: 'Halo', tgtName: 'Taro' });
  const out = await P.repackFile(st, a.file.id); assert.ok(dec(out.bytes).includes('【Taro】') && dec(out.bytes).includes('Halo'));
  assert.equal((await P.exportBatch(st, p.id, { count: 99 })).count, 4);
});

await t('deleteProject / removeFile clean everything', async () => {
  const st = createMemoryStore(), p = await P.createProject(st, 'x'); const { file } = await P.addFile(st, p.id, 'a.ks', enc(KS));
  await P.removeFile(st, file.id); assert.equal((await P.stats(st, p.id)).total, 0);
  assert.equal((await st.all('blobs')).length, 0, 'blobs cleaned on removeFile');
  await P.addFile(st, p.id, 'a.ks', enc(KS)); await P.deleteProject(st, p.id);
  assert.equal((await P.listProjects(st)).length, 0); assert.equal((await st.all('entries')).length, 0);
  assert.equal((await st.all('blobs')).length, 0, 'blobs cleaned on deleteProject');
});

await t('tagless batch strips edge tags; apply auto-reattaches; QC finds + fixes problems', async () => {
  const st = createMemoryStore(), p = await P.createProject(st, 'x'); await P.addFile(st, p.id, 'a.ks', enc('ふふ[heart]ですね[p]\r\n\r\n「やあ」[heart][p]\r\n'));
  const es = await P.listEntries(st, p.id); assert.ok(es.every(e => /<T\d+>/.test(e.src)), es.map(e => e.src).join('|'));
  const b = await P.exportBatch(st, p.id, { count: 9 }); assert.ok(b.text.includes('<T'), 'mid tag kept visible');
  const tl = await P.exportBatch(st, p.id, { count: 9, tagless: true });
  const ap = await P.applyBatch(st, p.id, tl.text.replace(/ふふ/, 'hehe').replace(/ですね/, ' ya'));
  assert.equal(ap.flagged, 0);
  for (const e of await P.listEntries(st, p.id)) assert.equal((e.tgt.match(/<T\d+>/g) || []).length, (e.src.match(/<T\d+>/g) || []).length);
  // a broken translation shows up in QC and fixTags repairs it
  const e0 = es[0]; await P.setTranslation(st, e0.id, { tgt: 'broken [t1] text "x' });
  const q = await P.qcRun(st, p.id); const bad = q.find(x => x.entry.id === e0.id); assert.ok(bad && bad.critical, JSON.stringify(q.map(x => x.issues.map(i => i.type))));
  assert.ok(await P.qcFixTags(st, p.id, [e0.id]) >= 1);
  assert.ok(!(await P.qcRun(st, p.id)).some(x => x.entry.id === e0.id && x.issues.some(i => i.type === 'tag' || i.type === 'tag_malformed')));
});

await t('glossary: reapply only touches untranslated entries; VNDB draft from mock characters', async () => {
  const st = createMemoryStore(), p = await P.createProject(st, 'x'); await P.addFile(st, p.id, 'b.txt', enc('【太郎】\n「やあ」\n【花子】\n「こんにちは」\n'));
  const es = await P.listEntries(st, p.id); await P.setTranslation(st, es[0].id, { tgt: 'Halo' });
  await P.setGlossary(st, p.id, { やあ: 'hei', こんにちは: 'halo' });
  assert.equal(await P.reapplyGlossary(st, p.id), 1);
  const after = await P.listEntries(st, p.id); assert.equal(after[0].src, '「やあ」'); assert.ok(after[1].src.includes('halo'), after[1].src);
  const names = await P.scanSpeakerNames(st, p.id); assert.deepEqual(names.sort(), ['太郎', '花子'].sort());
  const chars = [{ id: 'c1', name: 'Hanako Yamada', original: '山田 花子', aliases: [] }, { id: 'c2', name: 'Taro Suzuki', original: '鈴木 太郎' }];
  const v = await P.vndbGlossaryDraft(st, p.id, chars); assert.ok(v.matched >= 1, JSON.stringify(v)); assert.ok(Object.values(v.draft).some(x => /Hanako|Taro/.test(x)), JSON.stringify(v.draft));
});

await t('quote mode: 「 」 → " on repack (txt/json/ks-guarded), stored TL untouched', async () => {
  const st = createMemoryStore(), p = await P.createProject(st, 'x'); p.settings.quoteMode = 'ascii'; await st.put('projects', p);
  const a = await P.addFile(st, p.id, 'b.txt', enc('【太郎】\n「やあ」\n')), k = await P.addFile(st, p.id, 'a.ks', enc('「おはよう」[p]\r\n@sel01 text="はい"\r\n'));
  for (const e of await P.listEntries(st, p.id)) await P.setTranslation(st, e.id, { tgt: e.src.includes('「') ? '「Halo」' : 'Ya 「x」' });
  assert.ok(dec((await P.repackFile(st, a.file.id)).bytes).includes('"Halo"'));
  const ks = dec((await P.repackFile(st, k.file.id)).bytes); assert.ok(ks.includes('"Halo"[p]'), ks); assert.ok(ks.includes('text="Ya 「x」"'), ks);
  assert.equal((await P.listEntries(st, p.id))[0].tgt, '「Halo」');
  assert.equal(P.convertJpQuotes('「a」『b』', 'curly'), '“a”‘b’');
});

await t('undo apply restores previous translations/status exactly', async () => {
  const st = createMemoryStore(), p = await P.createProject(st, 'x'); await P.addFile(st, p.id, 'b.txt', enc(TXT));
  const es = await P.listEntries(st, p.id); await P.setTranslation(st, es[0].id, { tgt: 'Lama', status: 'done' });
  const before = await P.listEntries(st, p.id);
  const b = await P.exportBatch(st, p.id, { count: 9, onlyStatus: '' });
  const r = await P.applyBatch(st, p.id, b.text.replace(/\] /g, '] baru ')); assert.ok(r.canUndo);
  assert.notDeepEqual((await P.listEntries(st, p.id)).map(e => e.tgt), before.map(e => e.tgt));
  assert.equal(await P.undoApply(st, p.id), 2);
  const after = await P.listEntries(st, p.id); assert.deepEqual(after.map(e => [e.tgt, e.status]), before.map(e => [e.tgt, e.status]));
  assert.equal(await P.undoApply(st, p.id), 0);
});

await t('backup → restore (zip + legacy gzip + plain) gives identical project; original untouched', async () => {
  const st = createMemoryStore(), p = await P.createProject(st, 'Asli'); p.glossary = { 太郎: 'Taro' }; p.settings.quoteMode = 'curly'; await st.put('projects', p);
  const a = await P.addFile(st, p.id, 'a.ks', enc(KS), { path: 'scn/ch1/a.ks' }), s2 = await P.addFile(st, p.id, 'x.scn', SCN, { path: 'scn/ch2/x.scn' });
  for (const e of (await P.listEntries(st, p.id)).slice(0, 4)) await P.setTranslation(st, e.id, { tgt: 'TL ' + e.gid, status: 'done' });
  for (const mode of ['zip', 'gzip', 'plain']) {
    const bytes = mode === 'zip' ? await B.exportProject(st, p.id) : await B.exportProjectLegacy(st, p.id, { gzip: mode === 'gzip' });
    if (mode === 'gzip') assert.equal(bytes[0], 0x1F);
    const st2 = createMemoryStore(), np = await B.importProject(st2, bytes);
    const p2 = await st2.get('projects', np); assert.deepEqual(p2.glossary, { 太郎: 'Taro' }); assert.equal(p2.settings.quoteMode, 'curly');
    const e1 = await P.listEntries(st, p.id), e2 = await P.listEntries(st2, np);
    assert.deepEqual(e2.map(e => [e.gid, e.src, e.tgt, e.status]), e1.map(e => [e.gid, e.src, e.tgt, e.status]));
    const f2 = await P.listFiles(st2, np); assert.equal(f2.length, 2);
    assert.equal(f2.find(f => f.name === 'a.ks').path, 'scn/ch1/a.ks');
    assert.equal(f2.find(f => f.name === 'x.scn').path, 'scn/ch2/x.scn');
    const o1 = await P.repackFile(st, a.file.id), o2 = await P.repackFile(st2, f2.find(f => f.name === 'a.ks').id);
    assert.deepEqual([...o2.bytes], [...o1.bytes]);
    const o3 = await P.repackFile(st, s2.file.id), o4 = await P.repackFile(st2, f2.find(f => f.name === 'x.scn').id);
    assert.deepEqual([...o4.bytes], [...o3.bytes]);
    assert.ok(e2.every(e => e.pid === np));
  }
  await assert.rejects(() => B.importProject(createMemoryStore(), enc('{"hello":1}')), /bukan file backup/i);
  assert.equal((await P.listProjects(st)).length, 1);
});

await t('exportTranslations lists only translated lines with translated names', async () => {
  const st = createMemoryStore(), p = await P.createProject(st, 'x'); await P.addFile(st, p.id, 'b.txt', enc(TXT));
  const es = await P.listEntries(st, p.id); await P.setTranslation(st, es[1].id, { tgt: 'Halo', tgtName: 'Hana' });
  const tx = await P.exportTranslations(st, p.id); assert.match(tx, /--- FILE: b\.txt ---\n000002\. \[Hana\] Halo\n$/);
});

// — Job A & Job B New Tests —
await t('cached counters match full recount() across all mutations + v0.4 lazy migration', async () => {
  const st = createMemoryStore(), p = await P.createProject(st, 'CounterTest');
  const f1 = await P.addFile(st, p.id, 'a.ks', enc('ふふ[heart]ですね[p]\r\n\r\n「やあ」[p]\r\n'));
  const f2 = await P.addFile(st, p.id, 'b.txt', enc(TXT));
  const assertCountersMatch = async label => {
    const cached = await P.stats(st, p.id);
    const filesBefore = await P.listFiles(st, p.id);
    const fileSum = { total: 0, todo: 0, draft: 0, done: 0, flag: 0 };
    for (const f of filesBefore) for (const k of Object.keys(fileSum)) fileSum[k] += f.stats[k] || 0;
    const recounted = await P.recount(st, p.id);
    assert.deepEqual(cached, recounted, 'project stats vs recount after ' + label);
    assert.deepEqual(fileSum, recounted, 'sum of file.stats vs recount after ' + label);
  };
  await assertCountersMatch('addFile');
  const es = await P.listEntries(st, p.id);
  await P.setTranslation(st, es[0].id, { tgt: 'tanpa tag' }); // flag
  await assertCountersMatch('setTranslation -> flag');
  await P.setTranslation(st, es[1].id, { tgt: 'Halo', status: 'done' }); // done
  await assertCountersMatch('setTranslation -> done');
  await P.qcFixTags(st, p.id, [es[0].id]); // flag -> draft
  await assertCountersMatch('qcFixTags -> draft');
  const b = await P.exportBatch(st, p.id, { onlyStatus: 'todo', count: 10 });
  await P.applyBatch(st, p.id, b.text.replace(/\] /g, '] ~'));
  await assertCountersMatch('applyBatch');
  await P.undoApply(st, p.id);
  await assertCountersMatch('undoApply');
  await P.removeFile(st, f2.file.id);
  await assertCountersMatch('removeFile');

  // Simulate v0.4 unmigrated project (no schemaVersion, no stats, inline file.bytes)
  const v04Pid = uid(), v04Fid = uid();
  await st.put('projects', { id: v04Pid, name: 'OldV04', createdAt: 1, updatedAt: 1, nextGid: 2, nextOrder: 2, glossary: {}, settings: {} });
  await st.put('files', { id: v04Fid, pid: v04Pid, name: 'old.txt', kind: 'txt', meta: { enc: 'utf-8' }, bytes: enc(TXT), tagStore: {}, order: 1, entryCount: 1 });
  await st.put('entries', { id: uid(), pid: v04Pid, fid: v04Fid, idx: '0', gid: 1, name: '太郎', src: '「やあ」', tgt: 'Halo', tgtName: 'Taro', status: 'done', kind: 'D' });
  const migStats = await P.stats(st, v04Pid);
  assert.deepEqual(migStats, { total: 1, todo: 0, draft: 0, done: 1, flag: 0 });
  const rawF = await st.get('files', v04Fid);
  assert.equal(rawF.bytes, undefined, 'inline bytes moved out of files record');
  const blob = await st.get('blobs', v04Fid);
  assert.ok(blob && blob.bytes.length > 0, 'bytes stored in blobs table');
});

await t('listEntriesPage + firstEntry + folder scope + folder batch import + dry-run', async () => {
  const st = createMemoryStore(), p = await P.createProject(st, 'FolderTest');
  const rawFolderItems = [
    { path: 'scn/ch01/scene10.txt', bytes: enc(TXT) },
    { path: 'scn/ch01/scene2.txt', bytes: enc(TXT) },
    { path: 'scn/ch02/sub/scene1.scn', bytes: SCN },
    { path: 'scn/config.json', bytes: enc('{"resolution":"1920x1080"}') }, // non-VNTP json -> skipped with reason
    { path: 'scn/bg/sky.png', bytes: new Uint8Array([1, 2, 3]) }, // non-script -> skipped
    { path: 'scn/broken.scn', bytes: new Uint8Array([9, 9, 9]) }, // corrupt -> error survived
  ];

  // Dry-run ("Uji folder") first: does not write to store
  const dry = await P.importFolderBatch(st, p.id, rawFolderItems, { dryRun: true });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.skippedNonScript, 1);
  assert.equal(dry.skippedNonVntpJson.length, 1);
  assert.equal(dry.errorCount, 1);
  assert.equal(dry.importedFiles, 3);
  assert.equal((await P.listFiles(st, p.id)).length, 0, 'dry-run leaves project untouched');

  // Real folder import
  const imp = await P.importFolderBatch(st, p.id, rawFolderItems);
  assert.equal(imp.importedFiles, 3);
  assert.equal(imp.errorCount, 1);
  const files = await P.listFiles(st, p.id);
  // Natural sort: scene2.txt before scene10.txt!
  assert.deepEqual(files.map(f => f.path), ['scn/ch01/scene2.txt', 'scn/ch01/scene10.txt', 'scn/ch02/sub/scene1.scn']);

  // Translate an entry in scene2.txt, then test re-import with 'skip' and 'update'
  const pg1 = await P.listEntriesPage(st, p.id, { folder: 'scn/ch01', offset: 0, limit: 2 });
  assert.equal(pg1.total, 4);
  assert.equal(pg1.items.length, 2);
  await P.setTranslation(st, pg1.items[0].id, { tgt: 'Terjemahan tetap', status: 'done' });

  const skipRun = await P.importFolderBatch(st, p.id, [{ path: 'scn/ch01/scene2.txt', bytes: enc(TXT) }], { onDuplicate: 'skip' });
  assert.equal(skipRun.skippedDuplicate.length, 1);

  const updTxt = '【太郎】\n「やあ」\n【花子】\n「新しいセリフ」\n';
  const updRun = await P.importFolderBatch(st, p.id, [{ path: 'scn/ch01/scene2.txt', bytes: enc(updTxt) }], { onDuplicate: 'update' });
  assert.equal(updRun.updatedFiles, 1);
  assert.equal(updRun.results[0].kept, 1, 'preserved 1 matching translation on update');
  const afterUpd = await P.listEntriesPage(st, p.id, { fid: files[0].id, offset: 0, limit: 10 });
  assert.equal(afterUpd.items[0].tgt, 'Terjemahan tetap');
  assert.equal(afterUpd.items[0].status, 'done');
  assert.equal(afterUpd.items[1].tgt, '');
  assert.equal(afterUpd.items[1].status, 'todo');

  const firstTodo = await P.firstEntry(st, p.id, { status: 'todo' });
  assert.equal(firstTodo.gid, 2);
});


await t('v0.5.3: exact EN/ID prompts, Markdown code-block stripping, Polish QC batch, no quote/overflow QC noise, and wrapSep rt2', async () => {
  const st = createMemoryStore(), p = await P.createProject(st, 'PromptWrapTest');
  await P.setGlossary(st, p.id, { 妃愛: 'Hiyori' });
  const { file } = await P.addFile(st, p.id, 'd.ast', enc(AST));
  const bEn = await P.exportBatch(st, p.id, { promptLang: 'en' });
  assert.match(bEn.text, /Translate the following Japanese Visual Novel script into natural, fluent English/);
  assert.match(bEn.text, /Wrap the entire translated output in a single Markdown code block/);
  assert.match(bEn.text, /--- FILE: d\.ast ---/);

  const bId = await P.exportBatch(st, p.id, { promptLang: 'id', stripAllTags: true });
  assert.match(bId.text, /Terjemahkan naskah Visual Novel Jepang berikut ke dalam Bahasa Indonesia/);

  // Applying a batch wrapped in a Markdown code block (```...```) with odd English quotes (>130 chars) must strip fences and NOT trigger quote/overflow QC
  const longText = "I'm sure this has 'odd single quotes and is a very long English translation line that exceeds ninety-five characters easily without being an error ".repeat(2);
  const aiOut = "```text\n" + bEn.rawText
    .replace(/000001\. \[[^\]]+\] .*$/m, `000001. [Hiyori] ${longText}`)
    .replace(/000002\. \([^)]+\) .*$/m, '000002. (Narasi) This still has 日本語テスト inside it') + "\n```";
  const ap = await P.applyBatch(st, p.id, aiOut);
  assert.equal(ap.applied, 2);
  assert.equal(ap.unreadable.length, 0, 'Markdown code block fences stripped without unreadable lines');

  const qcRes = await P.qcRun(st, p.id);
  assert.equal(qcRes.some(r => r.issues.some(i => i.type === 'overflow' || i.type === 'quote')), false, 'overflow and quote disabled in QC');
  assert.equal(qcRes.length, 1, 'only the leftover Japanese line is flagged in QC');

  // Export Polish QC batch (all translated lines paired with # JP: and Glossary) and apply polished output
  const polishBatch = await P.exportQcBatch(st, p.id, { targetMode: 'polish', from: 1, count: 50, promptLang: 'en' });
  assert.equal(polishBatch.count, 2);
  assert.match(polishBatch.text, /# JP:/);
  assert.doesNotMatch(bEn.text, /Glossary:/);
  const scnRuby = buildPsb(O([['scenes', C(O([['title', S('t')], ['texts', C(psbT('', '俺はカメラを[ruby text="パン"]振って'))]]))]]));
  const fScn = await P.addFile(st, p.id, 'lov.scn', scnRuby);
  const eScn = (await P.listEntries(st, p.id, { fid: fScn.file.id }))[0];
  await P.setTranslation(st, eScn.id, { tgt: 'Aku<T1>menggeser kamera secara horizontal' });
  const repScn = await P.repackFile(st, fScn.file.id);
  assert.equal(repScn.verifyOk, true, 'SCN ruby stripped cleanly and verified');
  const reScn = await importScript('lov.scn', repScn.bytes);
  assert.match(reScn.lines[0], /Aku menggeser kamera secara horizontal/, 'space preserved and ruby stripped on repack');
  const qcFixed = "```\n" + polishBatch.rawText.replace(/000002\. \(Narasi\) .*$/m, '000002. (Narasi) Clean polished narration without Japanese characters') + "\n```";
  const apQc = await P.applyBatch(st, p.id, qcFixed);
  assert.equal(apQc.applied, 2);
  assert.equal(apQc.unreadable.length, 0, '# JP: comments and Markdown fences stripped cleanly');
  assert.equal((await P.qcRun(st, p.id)).length, 0, 'all QC issues resolved');

  // Artemis .ast wrapWidth > 0 + wrapSep = 'rt2' produces {"rt2"} line-break nodes in repacked .ast
  const pReload = await st.get('projects', p.id);
  pReload.settings.wrapWidth = 25;
  pReload.settings.wrapSep = 'rt2';
  await st.put('projects', pReload);
  const rep = await P.repackFile(st, file.id);
  const astOut = dec(rep.bytes);
  assert.match(astOut, /\{"rt2"\}/, 'wrapped Artemis .ast uses {"rt2"} separator');
});

await t('quoteMode=keep restores 「」 / 『』 when AI outputs ASCII quotes or drops them', async () => {
  assert.equal(P.convertJpQuotes('"Yeah... I guess so."', 'keep', '「そうだね……」'), '「Yeah... I guess so.」');
  assert.equal(P.convertJpQuotes('“Yeah... I guess so.”', 'keep', '「そうだね……」'), '「Yeah... I guess so.」');
  assert.equal(P.convertJpQuotes('Yeah... I guess so.', 'keep', '「そうだね……」'), '「Yeah... I guess so.」');
  assert.equal(P.convertJpQuotes('"Inner thought"', 'keep', '『心の声』'), '『Inner thought』');
  assert.equal(P.convertJpQuotes('<T0>"Tagged"<T1>', 'keep', '<T0>「タグ付き」<T1>'), '<T0>「Tagged」<T1>');
  assert.equal(P.convertJpQuotes('Narration stays plain.', 'keep', 'ナレーション。'), 'Narration stays plain.');
  assert.equal(P.convertJpQuotes('「Already ok」', 'keep', '「そのまま」'), '「Already ok」');
  assert.equal(P.convertJpQuotes('「Hello」', 'ascii', '「こんにちは」'), '"Hello"');
});

await t('listEntriesPage onlyChoices returns only choice entries, never dialogue containing "choice"', async () => {
  const st = createMemoryStore();
  const p = await P.createProject(st, 'ch-filter');
  const ast = 'ast={\r\ntext={\r\n[1]={name={name="宗冬"},ja={{"「しかたない」"}}},\r\n[2]={select={ja={"選択肢A","選択肢B"}}},\r\n},\r\n}\r\n';
  const { file } = await P.addFile(st, p.id, 'ch.ast', enc(ast), { astLang: 'en' });
  const all = await P.listEntries(st, p.id, { fid: file.id });
  await P.setTranslation(st, all[0].id, { tgt: '「I have no other choice.」' });
  const onlyCh = await P.listEntriesPage(st, p.id, { onlyChoices: true, offset: 0, limit: 50 });
  assert.equal(onlyCh.total, 2);
  assert.equal(onlyCh.items.length, 2);
  assert.equal(onlyCh.items.every(e => e.kind === 'C'), true);
});

// — F0-B: Find & Replace safety —
const TAGKS = 'ふふ[heart]ですね[r]\r\nつづき[p]\r\n';
const tokensOf = s => (s.match(/<T\d+>|<BR>/g) || []).join('');

await t('replaceInTranslations never alters <T#>/<BR> tokens', async () => {
  const st = createMemoryStore(), p = await P.createProject(st, 'fr-tags');
  await P.addFile(st, p.id, 'a.ks', enc(TAGKS));
  const [e] = await P.listEntries(st, p.id); assert.equal(e.src, 'ふふ<T1>ですね<BR>つづき');
  const tgt = 'T1 BR <T1> T1 dan BR <BR> T1 BR akhir';
  await P.setTranslation(st, e.id, { tgt });
  const cases = [
    ['T1', 'X', {}], ['BR', 'X', {}], ['<T1>', 'X', {}], ['<BR>', 'X', {}],
    ['<[^>]+>', 'X', { regex: true }], ['T\\d+|BR', 'Y', { regex: true }], ['.', '', { regex: true }]
  ];
  for (const [findText, replaceText, o] of cases) {
    await P.setTranslation(st, e.id, { tgt });
    await P.replaceInTranslations(st, p.id, { findText, replaceText, ...o });
    const now = (await P.listEntries(st, p.id))[0].tgt;
    assert.equal(tokensOf(now), tokensOf(tgt), `tokens changed for ${findText}: ${now}`);
  }
});

await t('replaceInTranslations → undoApply restores tgt, status and stats', async () => {
  const st = createMemoryStore(), p = await P.createProject(st, 'fr-undo');
  await P.addFile(st, p.id, 'b.txt', enc(TXT));
  const es = await P.listEntries(st, p.id);
  await P.setTranslation(st, es[0].id, { tgt: 'Halo halo', status: 'done' });
  await P.setTranslation(st, es[1].id, { tgt: 'Halo dunia' });
  const before = (await P.listEntries(st, p.id)).map(e => [e.tgt, e.tgtName, e.status]);
  const statsBefore = await P.stats(st, p.id);
  const r = await P.replaceInTranslations(st, p.id, { findText: 'halo', replaceText: 'hai', preserveCase: true });
  assert.deepEqual(r, { replacedEntries: 2, occurrences: 3, canUndo: true });
  assert.deepEqual((await P.listEntries(st, p.id)).map(e => e.tgt), ['Hai hai', 'Hai dunia']);
  assert.equal(await P.undoApply(st, p.id), 2);
  assert.deepEqual((await P.listEntries(st, p.id)).map(e => [e.tgt, e.tgtName, e.status]), before);
  assert.deepEqual(await P.stats(st, p.id), statsBefore);
  assert.deepEqual(await P.stats(st, p.id), await P.recount(st, p.id));
});

await t('replaceInTranslations scope: fid only touches that file; empty fids touches nothing', async () => {
  const st = createMemoryStore(), p = await P.createProject(st, 'fr-scope');
  const a = await P.addFile(st, p.id, 'a.txt', enc(TXT)), b = await P.addFile(st, p.id, 'b.txt', enc(TXT));
  for (const e of await P.listEntries(st, p.id)) await P.setTranslation(st, e.id, { tgt: 'kata kata' });
  const r = await P.replaceInTranslations(st, p.id, { findText: 'kata', replaceText: 'word', fid: a.file.id });
  assert.equal(r.replacedEntries, 2);
  assert.deepEqual((await P.listEntries(st, p.id, { fid: a.file.id })).map(e => e.tgt), ['word word', 'word word']);
  assert.deepEqual((await P.listEntries(st, p.id, { fid: b.file.id })).map(e => e.tgt), ['kata kata', 'kata kata']);
  // listEntries treats fids: [] as "all entries"; an empty scope must never fall through to the whole project.
  const r2 = await P.replaceInTranslations(st, p.id, { findText: 'kata', replaceText: 'X', fids: [] });
  assert.deepEqual(r2, { replacedEntries: 0, occurrences: 0, canUndo: false });
  assert.deepEqual((await P.listEntries(st, p.id, { fid: b.file.id })).map(e => e.tgt), ['kata kata', 'kata kata']);
});

await t('removeFile / removeAllFiles / deleteProject clear history, batches and orphans rows', async () => {
  const st = createMemoryStore(), p = await P.createProject(st, 'x'), other = await P.createProject(st, 'y');
  const a = await P.addFile(st, p.id, 'a.ks', enc(KS)), b = await P.addFile(st, p.id, 'b.txt', enc(TXT));
  const side = pid => [
    ['history', { id: 'h-' + pid, pid, items: [] }],
    ['batches', { id: 'b-' + pid, pid }]
  ];
  for (const [tb, rec] of [...side(p.id), ...side(other.id)]) await st.put(tb, rec);
  await st.putMany('orphans', [
    { id: 'oa', pid: p.id, fid: a.file.id, tgt: 'x' }, { id: 'ob', pid: p.id, fid: b.file.id, tgt: 'y' },
    { id: 'oo', pid: other.id, fid: 'f-other', tgt: 'z' }
  ]);
  const ids = async tb => (await st.all(tb)).map(r => r.id).sort();
  await P.removeFile(st, a.file.id);
  assert.deepEqual(await ids('orphans'), ['ob', 'oo'], 'removeFile drops orphans of that file only');
  assert.equal((await ids('history')).length, 2);
  await P.removeAllFiles(st, p.id);
  for (const tb of ['history', 'batches']) assert.deepEqual(await ids(tb), [tb[0] + '-' + other.id], tb);
  assert.deepEqual(await ids('orphans'), ['oo']);
  await P.deleteProject(st, other.id);
  for (const tb of ['history', 'batches', 'orphans']) assert.deepEqual(await ids(tb), [], tb);
});

// — F1-C: entries and their counters are written in one atomic store.batch —
const ALL_TABLES = ['projects', 'files', 'blobs', 'entries', 'handles', 'history', 'batches', 'orphans'];
const snapAll = async st => {
  const out = {};
  for (const tb of ALL_TABLES) out[tb] = (await st.all(tb)).sort((a, b) => (a.id < b.id ? -1 : 1)).map(r => (r.bytes ? { ...r, bytes: [...r.bytes] } : r));
  return JSON.stringify(out);
};
const countersMatch = async (st, pid, label) => {
  const cached = await P.stats(st, pid);
  const fileSum = { total: 0, todo: 0, draft: 0, done: 0, flag: 0 };
  for (const f of await P.listFiles(st, pid)) for (const k of Object.keys(fileSum)) fileSum[k] += f.stats[k] || 0;
  const recounted = await P.recount(st, pid);
  assert.deepEqual(cached, recounted, 'project stats vs recount after ' + label);
  assert.deepEqual(fileSum, recounted, 'sum of file.stats vs recount after ' + label);
};
let atomicDbSeq = 0;
for (const [label, mk] of [['memory', () => createMemoryStore()], ['indexeddb', () => createIdbStore('vien-project-atomic-' + (++atomicDbSeq))]]) {
  await t(`${label}: addFile/setTranslation/qcFixTags/renameSpeakerGlobally change nothing when the batch fails`, async () => {
    const st = mk(), p = await P.createProject(st, 'Atomic');
    await P.addFile(st, p.id, 'a.ks', enc('ふふ[heart]ですね[p]\r\n\r\n「やあ」[p]\r\n'));
    await P.addFile(st, p.id, 'b.txt', enc(TXT));
    const es = await P.listEntries(st, p.id);
    await P.setTranslation(st, es[0].id, { tgt: 'tanpa tag' }); // flag: qcFixTags has a status change to make
    assert.equal((await st.get('entries', es[0].id)).status, 'flag');

    // A store whose batch always throws; its own meta cache is primed so a leaked in-memory change would show.
    const bad = { ...st, batch: async () => { throw new Error('injected batch failure'); } };
    const statsBefore = await P.stats(bad, p.id);
    const filesBefore = JSON.stringify(await P.listFiles(bad, p.id));
    const before = await snapAll(st);
    const unchanged = async what => {
      assert.equal(await snapAll(st), before, 'tables unchanged after failed ' + what);
      assert.deepEqual(await P.stats(bad, p.id), statsBefore, 'cached project stats unchanged after failed ' + what);
      assert.equal(JSON.stringify(await P.listFiles(bad, p.id)), filesBefore, 'cached files unchanged after failed ' + what);
    };
    await assert.rejects(() => P.addFile(bad, p.id, 'c.txt', enc(TXT)), /injected batch failure/);
    await unchanged('addFile');
    await assert.rejects(() => P.setTranslation(bad, es[3].id, { tgt: 'Halo', status: 'done' }), /injected batch failure/);
    await unchanged('setTranslation');
    await assert.rejects(() => P.qcFixTags(bad, p.id, [es[0].id]), /injected batch failure/);
    await unchanged('qcFixTags');
    await assert.rejects(() => P.renameSpeakerGlobally(bad, p.id, '花子', 'Hanako'), /injected batch failure/);
    await unchanged('renameSpeakerGlobally');

    // The same operations on the real store succeed and keep counters consistent.
    await P.addFile(st, p.id, 'c.txt', enc(TXT));
    await countersMatch(st, p.id, 'addFile');
    await P.setTranslation(st, es[3].id, { tgt: 'Halo', status: 'done' });
    await countersMatch(st, p.id, 'setTranslation');
    assert.equal(await P.qcFixTags(st, p.id, [es[0].id]), 1);
    assert.equal((await st.get('entries', es[0].id)).status, 'draft');
    await countersMatch(st, p.id, 'qcFixTags');
    assert.ok(await P.renameSpeakerGlobally(st, p.id, '花子', 'Hanako') > 0);
    assert.equal((await st.get('projects', p.id)).glossary['花子'], 'Hanako');
    assert.ok((await P.listEntries(st, p.id)).filter(e => e.name === '花子').every(e => e.tgtName === 'Hanako'));
    await countersMatch(st, p.id, 'renameSpeakerGlobally');
  });
}

// — F1-D: re-import keeps the Artemis language-switch and initialTranslations branches as they were —
const AST3 = 'ast={\r\ntext={\r\n[1]={name={name="宗冬"},ja={{"「しかたない」"}}},\r\n[2]={ja={{"地の文です"}}},\r\n[3]={name={name="花子"},ja={{"「やあ」"}}},\r\n},\r\n}\r\n';
// The same scene with an `en` translation on its first line, as written by repack in Multi-Lang en mode.
const astWithEn = async () => {
  const st = createMemoryStore(), p = await P.createProject(st, 'en-src');
  const { file } = await P.addFile(st, p.id, 'c.ast', enc(AST3), { astLang: 'en' });
  const [e0] = await P.listEntries(st, p.id);
  await P.setTranslation(st, e0.id, { tgt: '「No choice.」', tgtName: 'Munefuyu', status: 'done' });
  return (await P.repackFile(st, file.id)).bytes;
};
const rowsOf = async (st, pid) => (await P.listEntries(st, pid)).map(e => [e.idx, e.gid, e.tgt, e.tgtName, e.status]);

const SCN2 = buildPsb(O([['scenes', C(O([['title', S('t')], ['texts', C(
  C(S('太郎'), C(C(NUL, S('こんにちは'), I(5)), C(S('Taro'), S('Hello'), I(5)))),
  C(S('花子'), C(C(NUL, S('おはよう'), I(4)), C(S('Hanako'), S('Morning'), I(7))))
)]]))]]));
const VJ_NOISE = JSON.stringify([...Array(12).fill({ message: 'bg001' }), { name: '花子', message: 'やあ' }]);

await t('glossary: reapply extracts with the options of the import (SCN slot, AST language, VNTP filter)', async () => {
  const st = createMemoryStore(), p = await P.createProject(st, 'x');
  for (const [name, text] of CASES) await P.addFile(st, p.id, name, enc(text));
  const { file: scn } = await P.addFile(st, p.id, 'f.ks.scn', SCN2, { scnLang: 1 });
  const { file: ast } = await P.addFile(st, p.id, 'g.ast', enc(AST3), { astLang: 'en' });
  const { file: vntp } = await P.addFile(st, p.id, 'h.json', enc(VJ_NOISE), { vntpFilter: true });
  assert.equal(scn.meta.scnLang, 1);
  assert.ok(vntp.entryCount < 13, 'the filter skipped lines');
  const all = async () => [await st.where('entries', 'pid', p.id), await st.where('blobs', 'pid', p.id), await P.listFiles(st, p.id)];
  const before = structuredClone(await all());
  assert.equal(await P.reapplyGlossary(st, p.id), 0, 'empty glossary');
  assert.deepEqual(await all(), before);

  await P.setGlossary(st, p.id, { Morning: 'Pagi', やあ: 'hei', まいります: 'pergi', しかた: 'cara' });
  assert.equal(await P.reapplyGlossary(st, p.id), 7, 'b.txt, d.ast, e.json, f.ks.scn, g.ast (2), h.json');
  const src = async f => (await P.listEntries(st, p.id, { fid: f.id })).map(e => [e.name, e.src]);
  assert.deepEqual(await src(scn), [['Taro', 'Hello'], ['Hanako', 'Pagi']]);
  assert.equal((await src(vntp)).length, vntp.entryCount);
  const [e] = await P.listEntries(st, p.id, { fid: ast.id });
  await P.setTranslation(st, e.id, { tgt: 'Off I go.', status: 'done' });
  const out = dec((await P.repackFile(st, ast.id)).bytes);
  assert.ok(out.includes('「しかたない」') && out.includes('Off I go.'), out);
});

await t('re-import: AST language switch takes translations from the file, then keeps them on the next re-import', async () => {
  const enBytes = await astWithEn();
  const st = createMemoryStore(), p = await P.createProject(st, 'ast-lang');
  const { file } = await P.addFile(st, p.id, 'c.ast', enc(AST3), { astLang: 'ja' });
  const es = await P.listEntries(st, p.id);
  await P.setTranslation(st, es[1].id, { tgt: 'TL narasi' });
  await P.setTranslation(st, es[2].id, { tgt: 'TL hanako', status: 'done' });
  const r = await P.updateFileSource(st, file.id, enBytes, { astLang: 'en' });
  assert.equal(r.kept, 1);
  assert.deepEqual(await rowsOf(st, p.id), [['0', 1, '「No choice.」', 'Munefuyu', 'done'], ['1', 2, '', '', 'todo'], ['2', 3, '', '', 'todo']]);
  assert.deepEqual((await P.listEntries(st, p.id)).map(e => e.id), es.map(e => e.id), 'entry ids survive the switch');
  await P.setTranslation(st, es[1].id, { tgt: 'Narasi baru' });
  const r2 = await P.updateFileSource(st, file.id, enBytes, { astLang: 'en' });
  assert.equal(r2.kept, 2);
  assert.deepEqual(await rowsOf(st, p.id), [['0', 1, '「No choice.」', 'Munefuyu', 'done'], ['1', 2, 'Narasi baru', '', 'draft'], ['2', 3, '', '', 'todo']]);
  await countersMatch(st, p.id, 'ast language switch');
});

await t('re-import: initialTranslations fill lines whose stored entry has no translation', async () => {
  const enBytes = await astWithEn();
  const st = createMemoryStore(), p = await P.createProject(st, 'ast-init');
  const { file } = await P.addFile(st, p.id, 'c.ast', enc(AST3), { astLang: 'en' });
  const r = await P.updateFileSource(st, file.id, enBytes, { astLang: 'en' });
  assert.equal(r.kept, 1);
  assert.deepEqual(await rowsOf(st, p.id), [['0', 1, '「No choice.」', 'Munefuyu', 'done'], ['1', 2, '', '', 'todo'], ['2', 3, '', '', 'todo']]);
  await countersMatch(st, p.id, 'initialTranslations');
});

// — F1-D: tiered re-import, orphans, one atomic batch —
const RE_LINES = [['太郎', '「おはよう」'], ['花子', '「こんにちは」'], ['太郎', '「今日はいい天気ですね」'], ['花子', '「そうですね、散歩しましょう」']];
const txtOf = rows => rows.map(([n, s]) => `【${n}】\n${s}\n`).join('');
const RE_TL = ['Pagi', 'Halo', 'Cuaca bagus ya', 'Iya, ayo jalan'];
// Imports RE_LINES and translates each line: done, draft, flag (with a note), draft.
const seedReimport = async st => {
  const p = await P.createProject(st, 'reimport');
  const { file } = await P.addFile(st, p.id, 'r.txt', enc(txtOf(RE_LINES)));
  const es = await P.listEntries(st, p.id);
  await P.setTranslation(st, es[0].id, { tgt: RE_TL[0], status: 'done' });
  await P.setTranslation(st, es[1].id, { tgt: RE_TL[1] });
  await P.setTranslation(st, es[2].id, { tgt: RE_TL[2] });
  await P.setTranslation(st, es[3].id, { tgt: RE_TL[3] });
  // A reviewer's manual flag (setTranslation clears flags whose tags are fine), then resync the counters.
  await st.put('entries', { ...(await st.get('entries', es[2].id)), status: 'flag', note: 'cek nama' });
  await P.recount(st, p.id);
  return { p, file, es };
};
const bySrc = async (st, pid) => Object.fromEntries((await P.listEntries(st, pid)).map(e => [e.src, e]));

let reSeq = 0;
for (const [label, mk] of [['memory', () => createMemoryStore()], ['indexeddb', () => createIdbStore('vien-reimport-' + (++reSeq))]]) {
  await t(`${label}: re-import with a line inserted at the top keeps every translation on its own line`, async () => {
    const st = mk(), { p, file, es } = await seedReimport(st);
    const r = await P.updateFileSource(st, file.id, enc(txtOf([['次郎', '「新しい行」'], ...RE_LINES])));
    const m = await bySrc(st, p.id);
    RE_LINES.forEach(([, s], i) => assert.equal(m[s].tgt, RE_TL[i], s));
    assert.equal(m['「新しい行」'].tgt, '');
    assert.equal(m['「新しい行」'].status, 'todo');
    assert.deepEqual(RE_LINES.map(([, s]) => m[s].id), es.map(e => e.id), 'ids travel with their lines');
    assert.equal(m['「おはよう」'].status, 'done');
    assert.equal(m['「今日はいい天気ですね」'].status, 'flag');
    assert.equal(m['「今日はいい天気ですね」'].note, 'cek nama');
    assert.equal(r.report.moved, 4);
    assert.equal(r.report.added, 1);
    assert.equal(r.report.orphaned, 0);
    assert.equal((await st.all('orphans')).length, 0);
    await countersMatch(st, p.id, 'insert at top');
  });

  await t(`${label}: slightly changed source → flag + srcWas; fully changed source → orphan + todo row`, async () => {
    const st = mk(), { p, file, es } = await seedReimport(st);
    const rows = RE_LINES.map(r => [...r]);
    rows[1][1] = '「こんにちはー」'; // slight edit at the same idx
    rows[3][1] = '「まったく別の台詞になった」'; // replaced line
    const r = await P.updateFileSource(st, file.id, enc(txtOf(rows)));
    const m = await bySrc(st, p.id);
    const sim = m['「こんにちはー」'];
    assert.equal(sim.tgt, RE_TL[1]);
    assert.equal(sim.status, 'flag');
    assert.equal(sim.note, 'sumber berubah, periksa ulang');
    assert.equal(sim.srcWas, '「こんにちは」');
    assert.equal(sim.id, es[1].id);
    const gone = m['「まったく別の台詞になった」'];
    assert.equal(gone.tgt, '', 'old translation must not stick to a different line');
    assert.equal(gone.status, 'todo');
    const orphans = await st.all('orphans');
    assert.equal(orphans.length, 1);
    const [o] = orphans;
    assert.deepEqual([o.pid, o.fid, o.gid, o.idx, o.src, o.tgt, o.status, o.reason], [p.id, file.id, es[3].gid, es[3].idx, '「そうですね、散歩しましょう」', RE_TL[3], 'draft', 'unmatched']);
    assert.equal(typeof o.ts, 'number');
    assert.deepEqual([r.report.kept, r.report.flagged, r.report.orphaned, r.report.added, r.report.removed], [2, 1, 1, 1, 1]);
    assert.deepEqual(r.report.samples.orphaned, [{ idx: es[3].idx, src: '「そうですね、散歩しましょう」', tgt: RE_TL[3] }]);
    await countersMatch(st, p.id, 'similar + orphan');
    // Without `reviewed`, only `done` counts as a review.
    await P.setTranslation(st, sim.id, { status: 'draft' });
    let again = await st.get('entries', sim.id);
    assert.deepEqual([again.status, again.srcWas, again.note], ['draft', '「こんにちは」', 'sumber berubah, periksa ulang']);
    await P.setTranslation(st, sim.id, { status: 'draft', reviewed: true });
    again = await st.get('entries', sim.id);
    assert.deepEqual([again.status, 'srcWas' in again, 'note' in again, again.tgt], ['draft', false, false, RE_TL[1]]);
    await countersMatch(st, p.id, 'reviewed as draft');
    await st.put('entries', sim);
    await P.recount(st, p.id);
    // Reviewing the carried translation clears its srcWas and the re-import note, but no other note.
    await P.setTranslation(st, sim.id, { status: 'done' });
    const reviewed = await st.get('entries', sim.id);
    assert.equal(reviewed.srcWas, undefined);
    assert.equal(reviewed.note, undefined);
    const manual = m['「今日はいい天気ですね」'];
    assert.equal(manual.note, 'cek nama');
    await P.setTranslation(st, manual.id, { status: 'done' });
    assert.deepEqual([(await st.get('entries', manual.id)).status, (await st.get('entries', manual.id)).note], ['done', 'cek nama']);
    await countersMatch(st, p.id, 'review similar');
  });

  await t(`${label}: re-import of the same bytes keeps ids, gids, statuses and notes; nothing orphaned`, async () => {
    const st = mk(), { p, file } = await seedReimport(st);
    const before = (await P.listEntries(st, p.id)).map(e => [e.id, e.gid, e.tgt, e.status, e.note]);
    const r = await P.updateFileSource(st, file.id, enc(txtOf(RE_LINES)));
    assert.deepEqual((await P.listEntries(st, p.id)).map(e => [e.id, e.gid, e.tgt, e.status, e.note]), before);
    assert.deepEqual([r.report.total, r.report.kept, r.report.moved, r.report.normalized, r.report.flagged, r.report.orphaned, r.report.added, r.report.removed], [4, 4, 0, 0, 0, 0, 0, 0]);
    assert.equal((await st.all('orphans')).length, 0);
    await countersMatch(st, p.id, 'same bytes');
  });

  await t(`${label}: a failed re-import batch changes no table and no cached counter; preview writes nothing`, async () => {
    const st = mk(), { p, file } = await seedReimport(st);
    const rows = [['次郎', '「新しい行」'], ...RE_LINES.slice(0, 3), ['花子', '「別物」']];
    const bad = { ...st, batch: async () => { throw new Error('injected batch failure'); } };
    const statsBefore = await P.stats(bad, p.id);
    const before = await snapAll(st);
    await assert.rejects(() => P.updateFileSource(bad, file.id, enc(txtOf(rows))), /injected batch failure/);
    assert.equal(await snapAll(st), before, 'tables unchanged after failed re-import');
    assert.deepEqual(await P.stats(bad, p.id), statsBefore, 'cached stats unchanged after failed re-import');
    const preview = await P.previewFileSource(st, file.id, enc(txtOf(rows)));
    assert.equal(await snapAll(st), before, 'preview wrote nothing');
    const r = await P.updateFileSource(st, file.id, enc(txtOf(rows)));
    assert.deepEqual(preview, r.report);
    assert.equal(r.report.orphaned, 1);
    await countersMatch(st, p.id, 're-import after failure');
  });

  await t(`${label}: AST language switch keeps a dropped translation as a lang_changed orphan`, async () => {
    const enBytes = await astWithEn();
    const st = mk(), p = await P.createProject(st, 'ast-orphan');
    const { file } = await P.addFile(st, p.id, 'c.ast', enc(AST3), { astLang: 'ja' });
    const es = await P.listEntries(st, p.id);
    await P.setTranslation(st, es[0].id, { tgt: 'diganti file' });
    await P.setTranslation(st, es[1].id, { tgt: 'TL narasi' });
    const r = await P.updateFileSource(st, file.id, enBytes, { astLang: 'en' });
    assert.deepEqual(await rowsOf(st, p.id), [['0', 1, '「No choice.」', 'Munefuyu', 'done'], ['1', 2, '', '', 'todo'], ['2', 3, '', '', 'todo']]);
    const orphans = await st.all('orphans');
    assert.deepEqual(orphans.map(o => [o.idx, o.tgt, o.reason]), [['1', 'TL narasi', 'lang_changed']]);
    assert.equal(r.report.orphaned, 1);
    await countersMatch(st, p.id, 'ast lang orphan');
  });
}

let orphanSeq = 0;
for (const [label, mk] of [['memory', () => createMemoryStore()], ['indexeddb', () => createIdbStore('vien-orphan-' + (++orphanSeq))]]) {
  await t(`${label}: orphan API lists, reattaches atomically and discards`, async () => {
    const st = mk(), { p, file } = await seedReimport(st);
    const other = await P.addFile(st, p.id, 'o.txt', enc(txtOf(RE_LINES)));
    const oes = await P.listEntries(st, p.id, { fid: other.file.id });
    await P.setTranslation(st, oes[0].id, { tgt: 'yatim lain' });
    await P.updateFileSource(st, other.file.id, enc(txtOf([['花子', '「全部変わった」'], ...RE_LINES.slice(1)])));
    const rows = [...RE_LINES.slice(0, 2), ['太郎', '「別の文その一」'], ['花子', '「別の文その二」']];
    await P.updateFileSource(st, file.id, enc(txtOf(rows)));
    assert.equal((await P.listOrphans(st, p.id)).length, 3);
    const mine = await P.listOrphans(st, p.id, { fid: file.id });
    assert.deepEqual(mine.map(o => o.tgt), [RE_TL[2], RE_TL[3]], 'sorted by gid within one re-import');
    await countersMatch(st, p.id, 'before reattach');

    const target = (await bySrc(st, p.id))['「別の文その一」'];
    assert.equal(target.status, 'todo');
    // A failed batch leaves entry, orphan and counters untouched.
    const bad = { ...st, batch: async () => { throw new Error('injected batch failure'); } };
    const statsBefore = await P.stats(bad, p.id);
    const before = await snapAll(st);
    await assert.rejects(() => P.reattachOrphan(bad, mine[0].id, target.id), /injected batch failure/);
    assert.equal(await snapAll(st), before);
    assert.deepEqual(await P.stats(bad, p.id), statsBefore);

    const e = await P.reattachOrphan(st, mine[0].id, target.id);
    assert.deepEqual([e.tgt, e.status], [RE_TL[2], 'draft']);
    assert.deepEqual([(await st.get('entries', target.id)).tgt, (await st.get('entries', target.id)).status], [RE_TL[2], 'draft']);
    assert.equal(await st.get('orphans', mine[0].id), undefined);
    await countersMatch(st, p.id, 'reattachOrphan');

    assert.equal(await P.discardOrphans(st, p.id, { ids: [] }), 0, 'empty id list discards nothing');
    assert.equal(await P.discardOrphans(st, p.id, { fid: other.file.id }), 1);
    assert.deepEqual((await P.listOrphans(st, p.id)).map(o => o.id), [mine[1].id]);
    assert.equal(await P.discardOrphans(st, p.id, { ids: [mine[1].id] }), 1);
    assert.equal((await st.all('orphans')).length, 0);
  });
}

await t('folder import and re-parse report re-import counts', async () => {
  const st = createMemoryStore(), pr = await P.createProject(st, 'agg');
  await P.importFolderBatch(st, pr.id, [{ path: 'r.txt', bytes: enc(txtOf(RE_LINES)) }]);
  const es = await P.listEntries(st, pr.id);
  await P.setTranslation(st, es[3].id, { tgt: 'akan yatim' });
  const sum = await P.importFolderBatch(st, pr.id, [{ path: 'r.txt', bytes: enc(txtOf([...RE_LINES.slice(0, 3), ['花子', '「別物」']])) }]);
  assert.equal(sum.reimport.orphaned, 1);
  assert.equal(sum.reimport.kept, 3);
  assert.equal(sum.results[0].report.orphaned, 1);
  assert.equal(P.formatReimportSummary(sum.reimport), '3 baris dipertahankan, 0 dipindah, 0 perlu dicek, 1 yatim');
  const rp = await P.reparseStoredFiles(st, pr.id);
  assert.deepEqual([rp.reimport.kept, rp.reimport.orphaned, rp.reimport.flagged], [4, 0, 0]);
});

// — F1-E: stacked undo history in its own table —
const KS_TAG = 'ふふ[heart]ですね[p]\r\n\r\n「やあ」[p]\r\n';
const undoRows = async (st, pid) => (await P.listEntries(st, pid)).map(e => [e.id, e.tgt, e.tgtName, e.status, e.note ?? null]);
let histSeq = 0;
for (const [label, mk] of [['memory', () => createMemoryStore()], ['indexeddb', () => createIdbStore('vien-history-' + (++histSeq))]]) {
  await t(`${label}: undo is a stack — batch, replace, fix tags and speaker rename undo one by one`, async () => {
    const st = mk(), p = await P.createProject(st, 'Stack');
    await P.addFile(st, p.id, 'a.ks', enc(KS_TAG));
    await P.addFile(st, p.id, 'b.txt', enc(TXT));
    const es = await P.listEntries(st, p.id);
    await P.setTranslation(st, es[0].id, { tgt: 'tanpa tag' }); // flag, for qcFixTags
    assert.equal(await P.canUndo(st, p.id), null);
    const states = [await undoRows(st, p.id)];
    const b = await P.exportBatch(st, p.id, { count: 99 });
    assert.ok((await P.applyBatch(st, p.id, b.text.replace(/\] /g, '] ~'))).canUndo);
    states.push(await undoRows(st, p.id));
    const rr = await P.replaceInTranslations(st, p.id, { findText: '~', replaceText: '#' });
    assert.ok(rr.canUndo && rr.replacedEntries > 0);
    states.push(await undoRows(st, p.id));
    assert.equal(await P.qcFixTags(st, p.id, [es[0].id]), 1);
    states.push(await undoRows(st, p.id));
    assert.ok(await P.renameSpeakerGlobally(st, p.id, '花子', 'Hanako') > 0);
    states.push(await undoRows(st, p.id));
    for (let i = 1; i < states.length; i++) assert.notDeepEqual(states[i], states[i - 1], 'step ' + i + ' changed something');

    const hist = await P.listHistory(st, p.id);
    assert.deepEqual(hist.map(h => h.kind), ['speaker', 'fixtags', 'replace', 'batch']);
    assert.ok(hist.every(h => !('items' in h) && h.pid === p.id && typeof h.ts === 'number' && h.count > 0));
    assert.deepEqual(hist.map(h => h.label), [
      "Nama pembicara '花子' → 'Hanako' (1 baris)",
      'Fix tags (1 baris)',
      `Ganti '~' → '#' (${rr.replacedEntries} baris)`,
      `Apply batch (${b.count} baris)`
    ]);
    assert.deepEqual(await P.canUndo(st, p.id), { id: hist[0].id, label: hist[0].label, count: hist[0].count });
    await countersMatch(st, p.id, 'four undoable operations');

    for (let i = states.length - 2; i >= 0; i--) {
      assert.ok(await P.undoApply(st, p.id) > 0);
      assert.deepEqual(await undoRows(st, p.id), states[i], 'state after undo back to step ' + i);
      await countersMatch(st, p.id, 'undo to step ' + i);
    }
    assert.equal(await P.undoApply(st, p.id), 0);
    assert.equal(await P.canUndo(st, p.id), null);
    assert.equal((await st.where('history', 'pid', p.id)).length, 0);
    assert.equal((await st.get('projects', p.id)).lastUndo, undefined);
  });

  await t(`${label}: history keeps the 20 newest items per project`, async () => {
    const st = mk(), p = await P.createProject(st, 'Limit'), other = await P.createProject(st, 'Other');
    await P.addFile(st, p.id, 'b.txt', enc(TXT));
    await P.addFile(st, other.id, 'b.txt', enc(TXT));
    for (const pid of [p.id, other.id]) for (const e of await P.listEntries(st, pid)) await P.setTranslation(st, e.id, { tgt: 'a' });
    await P.replaceInTranslations(st, other.id, { findText: 'a', replaceText: 'z' });
    for (let i = 0; i < 22; i++) {
      const [from, to] = i % 2 ? ['b', 'a'] : ['a', 'b'];
      assert.equal((await P.replaceInTranslations(st, p.id, { findText: from, replaceText: to })).replacedEntries, 2);
    }
    const hist = await P.listHistory(st, p.id);
    assert.equal(hist.length, 20);
    assert.equal((await st.where('history', 'pid', p.id)).length, 20);
    assert.equal(hist[0].label, "Ganti 'b' → 'a' (2 baris)");
    assert.ok(hist.every((h, i) => i === 0 || h.ts < hist[i - 1].ts), 'newest first, strictly ordered');
    assert.equal((await P.listHistory(st, other.id)).length, 1, 'other project untouched by the trim');
    for (let i = 0; i < 20; i++) assert.equal(await P.undoApply(st, p.id), 2);
    assert.equal(await P.undoApply(st, p.id), 0);
    // 22 alternating replaces minus 20 undone leaves the first two: a→b→a.
    assert.ok((await P.listEntries(st, p.id)).every(e => e.tgt === 'a'));
    assert.ok((await P.listEntries(st, other.id)).every(e => e.tgt === 'z'));
    await countersMatch(st, p.id, 'limit');
  });

  await t(`${label}: a failed batch leaves no history item without its entry changes (and vice versa)`, async () => {
    const st = mk(), p = await P.createProject(st, 'AtomicUndo');
    await P.addFile(st, p.id, 'a.ks', enc(KS_TAG));
    await P.addFile(st, p.id, 'b.txt', enc(TXT));
    const es = await P.listEntries(st, p.id);
    await P.setTranslation(st, es[0].id, { tgt: 'tanpa tag' });
    await P.setTranslation(st, es[2].id, { tgt: 'Halo', status: 'done' });
    await P.replaceInTranslations(st, p.id, { findText: 'Halo', replaceText: 'Hai' }); // something to undo
    const bad = { ...st, batch: async () => { throw new Error('injected batch failure'); } };
    const statsBefore = await P.stats(bad, p.id);
    const before = await snapAll(st);
    const b = await P.exportBatch(st, p.id, { count: 99 });
    const attempts = [
      ['applyBatch', () => P.applyBatch(bad, p.id, b.text.replace(/\] /g, '] ~'))],
      ['replaceInTranslations', () => P.replaceInTranslations(bad, p.id, { findText: 'Hai', replaceText: 'Yo' })],
      ['qcFixTags', () => P.qcFixTags(bad, p.id, [es[0].id])],
      ['renameSpeakerGlobally', () => P.renameSpeakerGlobally(bad, p.id, '花子', 'Hanako')],
      ['undoApply', () => P.undoApply(bad, p.id)]
    ];
    for (const [what, run] of attempts) {
      await assert.rejects(run, /injected batch failure/, what);
      assert.equal(await snapAll(st), before, 'tables unchanged after failed ' + what);
      assert.deepEqual(await P.stats(bad, p.id), statsBefore, 'cached stats unchanged after failed ' + what);
    }
    assert.equal(await P.undoApply(st, p.id), 1);
    assert.equal((await st.get('entries', es[2].id)).tgt, 'Halo');
    await countersMatch(st, p.id, 'undo after failures');
  });
}

// 花子 and 華子 share a translated name; the second line of 花子 stays untranslated, so reapplying renames it.
const TXT_SPK = '【花子】\n「一」\n【花子】\n「二」\n【華子】\n「三」\n【Hana】\n「四」\n';
for (const [label, mk] of [['memory', () => createMemoryStore()], ['indexeddb', () => createIdbStore('vien-speaker-' + (++histSeq))]]) {
  const open = async () => {
    const st = mk(), p = await P.createProject(st, 'Speaker');
    await P.addFile(st, p.id, 'b.txt', enc(TXT_SPK));
    await P.setTranslation(st, (await P.listEntries(st, p.id))[0].id, { tgt: 'Satu' });
    const state = async () => [(await P.listEntries(st, p.id)).map(e => [e.name, e.src, e.tgtName]), (await st.get('projects', p.id)).glossary];
    return { st, pid: p.id, state, names: async () => (await P.listEntries(st, p.id)).map(e => e.tgtName) };
  };

  await t(`${label}: renaming a speaker again reaches every line of that speaker and no other speaker`, async () => {
    const { st, pid, names } = await open();
    await P.renameSpeakerGlobally(st, pid, '花子', 'Hanako');
    await P.renameSpeakerGlobally(st, pid, '華子', 'Hanako');
    assert.deepEqual(await names(), ['Hanako', 'Hanako', 'Hanako', '']);
    assert.equal(await P.renameSpeakerGlobally(st, pid, '花子', 'Hana'), 2);
    assert.deepEqual(await names(), ['Hana', 'Hana', 'Hanako', '']);
  });

  await t(`${label}: undoing a speaker rename restores names, source text and glossary`, async () => {
    const { st, pid, state } = await open();
    const states = [await state()];
    for (const name of ['Hanako', 'Hana', '']) {
      await P.renameSpeakerGlobally(st, pid, '花子', name);
      states.push(await state());
    }
    for (let i = 2; i >= 0; i--) {
      assert.ok(await P.undoApply(st, pid) > 0);
      assert.deepEqual(await state(), states[i], 'back to step ' + i);
    }
    // A term edited after the rename is the user's newer choice.
    await P.renameSpeakerGlobally(st, pid, '花子', 'Hanako');
    await P.setGlossary(st, pid, { 花子: 'Hana-chan' });
    await P.undoApply(st, pid);
    assert.deepEqual((await st.get('projects', pid)).glossary, { 花子: 'Hana-chan' });
  });

  await t(`${label}: a rename recorded before the glossary was kept restores the lines only`, async () => {
    const { st, pid, state, names } = await open();
    await P.renameSpeakerGlobally(st, pid, '花子', 'Hanako');
    const [h] = await st.where('history', 'pid', pid);
    delete h.glossary;
    await st.put('history', h);
    const [rows, glossary] = await state();
    assert.equal(await P.undoApply(st, pid), 2);
    assert.deepEqual(await names(), ['', '', '', '']);
    assert.deepEqual(await state(), [rows.map(([n, s]) => [n, s, '']), glossary]);
  });
}

await t('ensureMigrated moves a legacy lastUndo into one history item and drops the field', async () => {
  const st = createMemoryStore(), p = await P.createProject(st, 'Legacy');
  await P.addFile(st, p.id, 'b.txt', enc(TXT));
  const es = await P.listEntries(st, p.id);
  await P.setTranslation(st, es[0].id, { tgt: 'Baru', status: 'done' });
  const raw = await st.get('projects', p.id);
  raw.lastUndo = { ts: 1234, items: [{ id: es[0].id, tgt: '', tgtName: '', status: 'todo' }, { id: 'gone', tgt: 'x', tgtName: '', status: 'draft' }] };
  await st.put('projects', raw);
  const fresh = { ...st }; // new identity → empty meta cache, like a fresh app start
  const migrated = await P.ensureMigrated(fresh, p.id);
  assert.equal(migrated.lastUndo, undefined);
  assert.equal((await st.get('projects', p.id)).lastUndo, undefined);
  const hist = await st.where('history', 'pid', p.id);
  assert.equal(hist.length, 1);
  assert.deepEqual([hist[0].kind, hist[0].label, hist[0].ts, hist[0].items.length], ['batch', 'Perubahan sebelumnya', 1234, 2]);
  assert.deepEqual(await P.canUndo(fresh, p.id), { id: hist[0].id, label: 'Perubahan sebelumnya', count: 2 });
  assert.equal(await P.undoApply(fresh, p.id), 1, 'missing entries are skipped');
  const e0 = await st.get('entries', es[0].id);
  assert.deepEqual([e0.tgt, e0.status], ['', 'todo']);
  await countersMatch(fresh, p.id, 'legacy undo');
});

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
