// IndexedDB upgrades across tabs: an open connection must close itself when another tab needs a newer
// version (versionchange), and a blocked open must be reported to the caller instead of hanging silently.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { createIdbStore, createStore } from '../core/db.js';

let pass = 0, fail = 0;
const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n     ' + String(e.stack || e.message).split('\n').slice(0, 6).join('\n     ')); } };

const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const tick = () => new Promise(r => setTimeout(r, 20));
// A hung open would otherwise stall the whole suite; fail loudly instead.
const within = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout: ' + what)), ms))]);

let seq = 0;

await t('old connection closes on versionchange and the newer open upgrades', async () => {
  const name = 'vien-upgrade-' + (++seq);
  let changed = 0;
  const st = createIdbStore(name, { onVersionChange: () => { changed++; } });
  await st.put('projects', { id: 'p1', name: 'A' });

  let blocked = 0;
  const rq = globalThis.indexedDB.open(name, 4);
  rq.onblocked = () => { blocked++; };
  rq.onupgradeneeded = () => { rq.result.createObjectStore('extra', { keyPath: 'id' }); };
  const db4 = await within(req(rq), 1000, 'open v4');
  assert.equal(db4.version, 4);
  assert.equal(changed, 1, 'onVersionChange called once');
  assert.equal(blocked, 0, 'newer open never blocked');
  const rows = await req(db4.transaction('projects').objectStore('projects').getAll());
  assert.deepEqual(rows, [{ id: 'p1', name: 'A' }]);
  db4.close();

  // The old connection is closed, so the old store can no longer run transactions.
  await assert.rejects(st.all('projects'));
});

await t('versionchange without a callback still closes the connection', async () => {
  const name = 'vien-upgrade-' + (++seq);
  const st = createIdbStore(name);
  await st.all('projects');
  const db4 = await within(req(globalThis.indexedDB.open(name, 4)), 1000, 'open v4');
  assert.equal(db4.version, 4);
  db4.close();
});

await t('blocked open calls onBlocked and finishes once the old connection closes', async () => {
  const name = 'vien-upgrade-' + (++seq);
  const old = await req(globalThis.indexedDB.open(name, 2)); // no onversionchange: plays an outdated tab
  let blocked = 0;
  const st = createIdbStore(name, { onBlocked: () => { blocked++; } });
  let done = false;
  const p = st.all('projects').then(v => { done = true; return v; });
  await tick();
  assert.equal(blocked, 1, 'onBlocked called');
  assert.equal(done, false, 'open still waiting while blocked');
  old.close();
  assert.deepEqual(await within(p, 1000, 'blocked open'), []);
  const db = await req(globalThis.indexedDB.open(name));
  assert.equal(db.version, 3);
  db.close();
});

await t('createStore passes the callbacks to the IndexedDB store', async () => {
  const name = 'vien-upgrade-' + (++seq);
  const old = await req(globalThis.indexedDB.open(name, 2));
  let blocked = 0;
  const p = createStore(name, { onBlocked: () => { blocked++; } });
  await tick();
  assert.equal(blocked, 1);
  old.close();
  const st = await within(p, 1000, 'createStore');
  assert.equal(st.kind, 'indexeddb');
});

console.log(`db-upgrade tests: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
