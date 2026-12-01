// Tests for core/services/workspace.js (backup/restore adapters) and project.fixAllTags.
import assert from 'node:assert/strict';
import { createMemoryStore } from '../core/db.js';
import * as P from '../core/project.js';
import * as B from '../core/backup.js';
import * as W from '../core/services/workspace.js';

let pass = 0, fail = 0;
const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n     ' + String(e.stack || e.message).split('\n').slice(0, 6).join('\n     ')); } };
const enc = s => new TextEncoder().encode(s);
const KS = 'ふふ[heart]ですね[p]\r\n\r\n「やあ」[p]\r\n';
const TXT = '【太郎】\n「やあ」\n【花子】\n「こんにちは」\n';

// Same invariant as tests/project.mjs: cached project/file stats must equal a full recount.
const assertCountersMatch = async (st, pid, label) => {
  const cached = await P.stats(st, pid);
  const fileSum = { total: 0, todo: 0, draft: 0, done: 0, flag: 0 };
  for (const f of await P.listFiles(st, pid)) for (const k of Object.keys(fileSum)) fileSum[k] += f.stats[k] || 0;
  const recounted = await P.recount(st, pid);
  assert.deepEqual(cached, recounted, 'project stats vs recount after ' + label);
  assert.deepEqual(fileSum, recounted, 'sum of file.stats vs recount after ' + label);
};

const entryKey = e => [e.gid, e.src, e.tgt, e.status, e.name];

async function seedProject(name = 'Proyek Uji #1') {
  const st = createMemoryStore(), p = await P.createProject(st, name);
  await P.addFile(st, p.id, 'a.ks', enc(KS));
  await P.addFile(st, p.id, 'b.txt', enc(TXT));
  const es = await P.listEntries(st, p.id);
  await P.setTranslation(st, es[1].id, { tgt: 'Halo', status: 'done' });
  await P.setTranslation(st, es[2].id, { tgt: 'Hai' });
  return { st, p };
}

await t('backupProject → restoreProject round-trips files and entries (zip + legacy gzip + plain)', async () => {
  const { st, p } = await seedProject();
  const e1 = await P.listEntries(st, p.id), f1 = await P.listFiles(st, p.id);

  const bk = await W.backupProject(st, p.id);
  assert.ok(bk.blob instanceof Blob && bk.blob.size > 0);
  const head = new Uint8Array(await bk.blob.slice(0, 4).arrayBuffer());
  assert.deepEqual([...head], [0x50, 0x4B, 0x03, 0x04]);
  assert.match(bk.filename, /^vien-proyek-uji-1-\d{8}-\d{4}\.vien\.zip$/);
  assert.equal(bk.mime, 'application/zip');

  const plain = await B.exportProjectLegacy(st, p.id, { gzip: false });
  const gz = await B.exportProjectLegacy(st, p.id, { gzip: true });
  for (const bytes of [bk.blob, plain, gz]) {
    const st2 = createMemoryStore();
    const res = await W.restoreProject(st2, bytes);
    assert.notEqual(res.project.id, p.id);
    assert.equal(res.project.name, 'Proyek Uji #1');
    assert.equal(res.entries, e1.length);
    assert.equal((await P.listFiles(st2, res.project.id)).length, f1.length);
    const e2 = await P.listEntries(st2, res.project.id);
    assert.deepEqual(e2.map(entryKey), e1.map(entryKey));
  }
});

await t('restoreProject into the same store creates a new project and leaves the original intact', async () => {
  const { st, p } = await seedProject();
  const before = (await P.listEntries(st, p.id)).map(entryKey);
  const res = await W.restoreProject(st, (await W.backupProject(st, p.id)).blob);
  assert.notEqual(res.project.id, p.id);
  assert.equal((await P.listProjects(st)).length, 2);
  assert.deepEqual((await P.listEntries(st, p.id)).map(entryKey), before);
});

await t('backupProject falls back to "workspace" slug for names without [a-z0-9]', async () => {
  const st = createMemoryStore(), p = await P.createProject(st, '翻訳！');
  const bk = await W.backupProject(st, p.id);
  assert.match(bk.filename, /^vien-workspace-\d{8}-\d{4}\.vien\.zip$/);
});

await t('restoreProject accepts legacy kopipe-backup format and rejects garbage', async () => {
  const { st, p } = await seedProject();
  const raw = await B.exportProjectLegacy(st, p.id, { gzip: false });
  const d = JSON.parse(new TextDecoder().decode(raw));
  d.format = 'kopipe-backup';
  const res = await W.restoreProject(createMemoryStore(), enc(JSON.stringify(d)));
  assert.equal(res.entries, (await P.listEntries(st, p.id)).length);

  await assert.rejects(() => W.restoreProject(createMemoryStore(), enc('bukan json')), /Bukan file backup VIEN TOOL yang valid/);
  await assert.rejects(() => W.restoreProject(createMemoryStore(), enc('{"hello":1}')), /Bukan file backup VIEN TOOL yang valid/);
});

await t('fixAllTags respects file scope, returns counts, flag → draft, counters stay consistent', async () => {
  const st = createMemoryStore(), p = await P.createProject(st, 'Tags');
  const fa = await P.addFile(st, p.id, 'a.ks', enc('ふふ[heart]ですね[p]\r\n'));
  const fb = await P.addFile(st, p.id, 'b.ks', enc(KS));
  const ea = await P.listEntries(st, p.id, { fid: fa.file.id });
  const eb = await P.listEntries(st, p.id, { fid: fb.file.id });
  assert.equal(ea.length, 1); assert.equal(eb.length, 2);
  await P.setTranslation(st, ea[0].id, { tgt: 'tanpa tag' });   // broken: missing <T1>
  await P.setTranslation(st, eb[0].id, { tgt: 'juga rusak' });  // broken: missing <T1>
  await P.setTranslation(st, eb[1].id, { tgt: 'Halo', status: 'done' }); // intact (no tags in src)
  const get = async id => (await P.listEntries(st, p.id)).find(e => e.id === id);
  assert.equal((await get(ea[0].id)).status, 'flag');
  await assertCountersMatch(st, p.id, 'setup');

  assert.equal(await P.fixAllTags(st, p.id, { fids: [] }), 0, 'empty scope fixes nothing');
  assert.equal((await get(eb[0].id)).tgt, 'juga rusak');

  assert.equal(await P.fixAllTags(st, p.id, { fids: [fa.file.id] }), 1);
  const a1 = await get(ea[0].id);
  assert.match(a1.tgt, /<T1>/);
  assert.equal(a1.status, 'draft');
  assert.equal((await get(eb[0].id)).tgt, 'juga rusak', 'other file untouched');
  await assertCountersMatch(st, p.id, 'fixAllTags(file a)');

  assert.equal(await P.fixAllTags(st, p.id), 1, 'whole project fixes the remaining broken entry');
  assert.match((await get(eb[0].id)).tgt, /<T1>/);
  const b2 = await get(eb[1].id);
  assert.equal(b2.tgt, 'Halo'); assert.equal(b2.status, 'done');
  await assertCountersMatch(st, p.id, 'fixAllTags(all)');

  assert.equal(await P.fixAllTags(st, p.id, { fid: fb.file.id }), 0, 'idempotent');
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
