// core/services/review.js on both store adapters.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { createMemoryStore, createIdbStore } from '../core/db.js';
import * as P from '../core/project.js';
import { glossaryRules } from '../core/qc.js';
import { checkEntry, listChangedSource } from '../core/services/review.js';

let pass = 0, fail = 0;
const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n     ' + String(e.stack || e.message).split('\n').slice(0, 6).join('\n     ')); } };

// One translation per kind of result: clean, empty, missing tag, malformed tag, <BR>, Japanese, glossary, odd quote.
const TL = ['<T1>Halo', '', 'Halo', '<T1>Halo [T2]', '<T1>Halo<BR>dunia', '<T1>こんにちは', '<T1>Budi', '<T1>"Halo', '<T1>' + 'x'.repeat(200)];

async function project(st) {
  await st.put('projects', { id: 'p1', name: 'P1', settings: {}, glossary: { 花子: 'Hanako' } });
  await st.putMany('files', ['a/a.ks', 'a/b.ks', 'c.ks'].map((path, i) => ({ id: 'f' + i, pid: 'p1', name: path, path, order: i, kind: 'ks' })));
  await st.putMany('entries', Array.from({ length: 27 }, (_, i) => ({
    id: 'e' + (i + 1), pid: 'p1', fid: 'f' + Math.floor(i / 9), idx: String(i), gid: i + 1, name: 'ユウ', src: '<T1>花子です', tgt: TL[i % 9], tgtName: '', status: TL[i % 9] ? 'draft' : 'todo', kind: 'D'
  })).reverse());
  await P.recount(st, 'p1');
}

let dbSeq = 0;
for (const [label, make] of [['memory', () => createMemoryStore()], ['indexeddb', () => createIdbStore('vien-review-' + (++dbSeq))]]) {
  await t(`[${label}] checkEntry gives exactly what qcRun gives`, async () => {
    const st = make();
    await project(st);
    const rules = glossaryRules((await P.ensureMigrated(st, 'p1')).glossary);
    const mine = (await P.listEntries(st, 'p1')).map(e => checkEntry(e, rules)).filter(Boolean);
    const all = await P.qcRun(st, 'p1');
    assert.deepEqual(mine, all);
    assert.deepEqual([...new Set(all.flatMap(r => r.issues.map(i => i.type)))].sort(), ['br', 'gls', 'jepang', 'tag', 'tag_malformed']);
  });

  await t(`[${label}] listChangedSource: every status, gid order, file scope, abort`, async () => {
    const st = make();
    await project(st);
    for (const [n, status] of [[20, 'flag'], [2, 'done'], [11, 'todo'], [5, 'draft']]) {
      await st.put('entries', { ...(await st.get('entries', 'e' + n)), srcWas: 'lama', status });
    }
    const gids = async opts => (await listChangedSource(st, 'p1', opts)).map(e => e.gid);
    assert.deepEqual(await gids(), [2, 5, 11, 20]);
    assert.deepEqual(await gids({ fids: ['f1'] }), [11]);
    assert.deepEqual(await gids({ fids: ['f0', 'f2'] }), [2, 5, 20]);
    assert.deepEqual(await gids({ fids: [] }), []);
    await assert.rejects(() => listChangedSource(st, 'p1', { signal: AbortSignal.abort() }), { name: 'AbortError' });
  });
}

console.log(`\nreview tests: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
