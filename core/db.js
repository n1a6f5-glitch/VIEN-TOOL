// core/db.js – storage adapters with one async API: IndexedDB (browser) and in-memory (tests / fallback).
// Tables: projects(id) · files(id, pid) · blobs(id, pid) · entries(id, pid, fid) · handles(id)
//         · history(id, pid) · batches(id, pid) · orphans(id, pid, fid)   (v3; upgrades are additive only).
//
// Atomic writes: store.batch(ops) runs a list of operations in ONE transaction over the union of the
// tables they name; either every op is applied or none is. It is an op list rather than a callback
// because an IndexedDB transaction auto-commits as soon as it waits on a non-IDB promise.
//   { op: 'put',         table, rec }            → rec.id
//   { op: 'putMany',     table, recs }           → number of records written
//   { op: 'delete',      table, id }             → undefined
//   { op: 'deleteWhere', table, field, value }   → number of rows deleted (field must be an index)
// Ops run in order (a later op sees earlier ones). Resolves to the per-op results; [] for no ops.
// Unknown op/table rejects before anything is touched; any other failure (e.g. DataCloneError)
// aborts the whole batch and rejects with the original error.
const DB_VERSION = 3;
const DELETE_CHUNK = 2000;
const SCAN_CHUNK = 2000;
const TABLES = {
  projects: [],
  files: ['pid'],
  blobs: ['pid'],
  entries: ['pid', 'fid'],
  handles: [],
  history: ['pid'],
  batches: ['pid'],
  orphans: ['pid', 'fid']
};
const ENTRY_COMPOUND_INDEXES = [
  ['pid_gid', ['pid', 'gid']],
  ['fid_gid', ['fid', 'gid']],
  ['pid_status_gid', ['pid', 'status', 'gid']]
];

export function uid() {
  return (globalThis.crypto && crypto.randomUUID) ? crypto.randomUUID() : 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}

const BATCH_OPS = new Set(['put', 'putMany', 'delete', 'deleteWhere']);

// Validates the whole op list up front so a typo can never leave a half-applied batch.
function batchTables(ops) {
  if (!Array.isArray(ops)) throw new TypeError('batch: ops must be an array');
  const tables = new Set();
  for (const o of ops) {
    if (!o || !BATCH_OPS.has(o.op)) throw new TypeError('batch: unknown op ' + JSON.stringify(o && o.op));
    if (!Object.prototype.hasOwnProperty.call(TABLES, o.table)) throw new TypeError('batch: unknown table ' + JSON.stringify(o.table));
    // IndexedDB can only find the rows through an index; enforce it here so both adapters agree.
    if (o.op === 'deleteWhere' && !TABLES[o.table].includes(o.field)) {
      throw new TypeError('batch: field ' + JSON.stringify(o.field) + ' is not an index of ' + o.table);
    }
    tables.add(o.table);
  }
  return [...tables];
}

export function buildSearchHaystack(e) {
  const isCh = e.kind === 'C' || (e.name || '').toLowerCase() === 'choice';
  const rawSrc = e.src || '';
  const rawTgt = e.tgt || '';
  const cleanSrc = rawSrc.indexOf('<') >= 0 ? rawSrc.replace(/<T\d+>/g, '').replace(/<BR>/g, ' ').replace(/\s{2,}/g, ' ') : '';
  const cleanTgt = rawTgt.indexOf('<') >= 0 ? rawTgt.replace(/<T\d+>/g, '').replace(/<BR>/g, ' ').replace(/\s{2,}/g, ' ') : '';
  const gidStr = e.gid ? `#${e.gid} #${String(e.gid).padStart(6, '0')}` : '';
  return (
    rawSrc + ' ' + cleanSrc + ' ' +
    rawTgt + ' ' + cleanTgt + ' ' +
    (e.name || '') + ' ' + (e.tgtName || '') + ' ' +
    gidStr + (isCh ? ' choice pilihan select' : '')
  ).toLowerCase();
}

export function matchEntryFilter(e, { fid, fidSet, status, qLow, gidFrom, onlyChoices }) {
  if (fid && e.fid !== fid) return false;
  if (fidSet && !fidSet.has(e.fid)) return false;
  if (status && e.status !== status) return false;
  if (onlyChoices && !(e.kind === 'C' || (e.name || '').toLowerCase() === 'choice')) return false;
  if (gidFrom && e.gid < gidFrom) return false;
  if (qLow) {
    const hay = buildSearchHaystack(e);
    if (!hay.includes(qLow)) return false;
  }
  return true;
}

// Shared scanEntries loop. readPage(fromGid, limit) returns rows with gid >= fromGid in (gid, id) order.
// Each page is its own read: an IndexedDB transaction commits during the pause between chunks, so one cursor
// cannot span the scan. Rows already delivered at the boundary gid are excluded by id rather than by position,
// so duplicate gids or a row deleted during the pause never make the scan skip or repeat another row.
async function scanPages(readPage, pid, { fid, fids, status, gidFrom = 0 } = {}, onChunk, { chunk = SCAN_CHUNK } = {}) {
  if (!(chunk > 0)) throw new RangeError('scanEntries: chunk must be positive');
  const fidSet = fids && fids.length ? new Set(fids) : null;
  let from = gidFrom || 0, seen = new Set();
  while (true) {
    const want = chunk + seen.size;
    const raw = await readPage(from, want);
    const fresh = raw.filter(e => !seen.has(e.id));
    const rows = fresh.slice(0, chunk);
    if (!rows.length) return;
    const last = rows[rows.length - 1].gid;
    if (last !== from) { from = last; seen = new Set(); }
    for (let i = rows.length - 1; i >= 0 && rows[i].gid === last; i--) seen.add(rows[i].id);
    // A chunk can be empty after filtering; it is still reported, with the number of rows read, so the caller
    // can cancel or show progress.
    const matched = rows.filter(e => e.pid === pid && matchEntryFilter(e, { fid, fidSet, status, gidFrom }));
    if (await onChunk(matched, rows.length) === false) return;
    if (raw.length < want && fresh.length <= chunk) return;
    await new Promise(r => setTimeout(r, 0));
  }
}

export function createMemoryStore() {
  const t = Object.fromEntries(Object.keys(TABLES).map(tb => [tb, new Map()]));
  const clone = v => (v === undefined ? v : structuredClone(v));
  return {
    kind: 'memory',
    async get(table, id) { return clone(t[table].get(id)); },
    async getMany(table, ids) { return ids.map(id => clone(t[table].get(id))); },
    async put(table, rec) { t[table].set(rec.id, clone(rec)); return rec.id; },
    async putMany(table, recs) { for (const r of recs) t[table].set(r.id, clone(r)); },
    async delete(table, id) { t[table].delete(id); },
    async all(table) { return [...t[table].values()].map(clone); },
    async where(table, field, value) { return [...t[table].values()].filter(r => r[field] === value).map(clone); },
    async deleteWhere(table, field, value, opts = {}) {
      const keys = [];
      for (const [k, r] of t[table]) if (r[field] === value) keys.push(k);
      const total = keys.length;
      for (let i = 0; i < total; i++) t[table].delete(keys[i]);
      if (opts && typeof opts.onProgress === 'function') opts.onProgress({ deleted: total, total });
      return total;
    },
    async batch(ops) {
      const tables = batchTables(ops);
      // Work on copies of the touched tables and swap them in only when every op succeeded.
      const work = {};
      for (const tb of tables) work[tb] = new Map(t[tb]);
      const out = [];
      for (const o of ops) {
        const m = work[o.table];
        if (o.op === 'put') { m.set(o.rec.id, clone(o.rec)); out.push(o.rec.id); }
        else if (o.op === 'putMany') { for (const r of o.recs) m.set(r.id, clone(r)); out.push(o.recs.length); }
        else if (o.op === 'delete') { m.delete(o.id); out.push(undefined); }
        else {
          let n = 0;
          for (const [k, r] of m) if (r[o.field] === o.value) { m.delete(k); n++; }
          out.push(n);
        }
      }
      for (const tb of tables) t[tb] = work[tb];
      return out;
    },
    scanEntries(pid, filter, onChunk, opts) {
      const { fid, status } = filter || {};
      return scanPages(async (from, limit) => [...t.entries.values()]
        .filter(e => e.gid >= from && (fid ? e.fid === fid : e.pid === pid && (!status || e.status === status)))
        .sort((a, b) => a.gid - b.gid || (a.id < b.id ? -1 : 1))
        .slice(0, limit).map(clone), pid, filter, onChunk, opts);
    },
    async queryEntries(pid, opts = {}) {
      const { fid, fids, status, q, onlyChoices = false, gidFrom = 0, offset = 0, limit = 0, knownTotal } = opts;
      const fidSet = fids && fids.length ? new Set(fids) : null;
      const qLow = q ? q.trim().toLowerCase() : '';
      const all = [];
      for (const r of t.entries.values()) {
        if (r.pid !== pid) continue;
        if (matchEntryFilter(r, { fid, fidSet, status, qLow, gidFrom, onlyChoices })) all.push(r);
      }
      all.sort((a, b) => a.gid - b.gid);
      const total = knownTotal != null && !qLow && !gidFrom && !onlyChoices ? knownTotal : all.length;
      const slice = limit > 0 ? all.slice(offset, offset + limit) : (offset > 0 ? all.slice(offset) : all);
      return { items: slice.map(clone), total };
    }
  };
}

// opts.onBlocked: another tab holds an older connection, so this open waits until that tab closes it.
// opts.onVersionChange: another tab needs a newer version; this connection has already been closed so
// that tab's upgrade can proceed, and this store can no longer be used until the page reloads.
export function createIdbStore(name = 'vien-tool', opts = {}) {
  const { onBlocked, onVersionChange } = opts || {};
  let dbp = null;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    const rq = indexedDB.open(name, DB_VERSION);
    rq.onblocked = () => { if (typeof onBlocked === 'function') onBlocked(); };
    rq.onupgradeneeded = () => {
      const db = rq.result;
      const tx = rq.transaction;
      for (const [tb, idx] of Object.entries(TABLES)) {
        const os = db.objectStoreNames.contains(tb) ? tx.objectStore(tb) : db.createObjectStore(tb, { keyPath: 'id' });
        idx.forEach(f => { if (!os.indexNames.contains(f)) os.createIndex(f, f); });
      }
      const eos = tx.objectStore('entries');
      for (const [iname, keyPath] of ENTRY_COMPOUND_INDEXES) {
        if (!eos.indexNames.contains(iname)) eos.createIndex(iname, keyPath);
      }
    };
    rq.onsuccess = () => {
      const db = rq.result;
      // Without closing, the other tab's upgrade stays blocked for as long as this tab is open.
      db.onversionchange = () => {
        db.close();
        if (typeof onVersionChange === 'function') onVersionChange();
      };
      res(db);
    };
    rq.onerror = () => rej(rq.error);
  }));
  const run = async (tables, mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      const tx = db.transaction(tables, mode); let out;
      Promise.resolve(fn(tx)).then(v => { out = v; }, rej);
      tx.oncomplete = () => res(out); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error);
    });
  };
  const rq = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  return {
    kind: 'indexeddb',
    get: (tb, id) => run([tb], 'readonly', tx => rq(tx.objectStore(tb).get(id))),
    getMany: (tb, ids) => run([tb], 'readonly', tx => { const os = tx.objectStore(tb); return Promise.all(ids.map(id => rq(os.get(id)))); }),
    put: (tb, rec) => run([tb], 'readwrite', tx => rq(tx.objectStore(tb).put(rec))),
    putMany: (tb, recs) => run([tb], 'readwrite', tx => { const os = tx.objectStore(tb); recs.forEach(r => os.put(r)); }),
    delete: (tb, id) => run([tb], 'readwrite', tx => rq(tx.objectStore(tb).delete(id))),
    all: tb => run([tb], 'readonly', tx => rq(tx.objectStore(tb).getAll())),
    where: (tb, f, v) => run([tb], 'readonly', tx => rq(tx.objectStore(tb).index(f).getAll(v))),
    deleteWhere: async (tb, f, v, opts = {}) => {
      const onProgress = opts && typeof opts.onProgress === 'function' ? opts.onProgress : null;
      const chunkSize = (opts && opts.chunkSize > 0) ? opts.chunkSize : DELETE_CHUNK;
      const keys = await run([tb], 'readonly', tx => rq(tx.objectStore(tb).index(f).getAllKeys(IDBKeyRange.only(v))));
      const total = keys ? keys.length : 0;
      if (!total) {
        if (onProgress) onProgress({ deleted: 0, total: 0 });
        return 0;
      }
      if (total <= chunkSize) {
        await run([tb], 'readwrite', tx => {
          const os = tx.objectStore(tb);
          for (let i = 0; i < total; i++) os.delete(keys[i]);
        });
        if (onProgress) onProgress({ deleted: total, total });
        return total;
      }
      let deleted = 0;
      for (let i = 0; i < total; i += chunkSize) {
        const slice = keys.slice(i, i + chunkSize);
        await run([tb], 'readwrite', tx => {
          const os = tx.objectStore(tb);
          for (let j = 0; j < slice.length; j++) os.delete(slice[j]);
        });
        deleted += slice.length;
        if (onProgress) onProgress({ deleted, total });
        if (deleted < total) await new Promise(r => setTimeout(r, 0));
      }
      return total;
    },
    batch: async ops => {
      const tables = batchTables(ops);
      if (!ops.length) return [];
      const db = await open();
      return new Promise((res, rej) => {
        const tx = db.transaction(tables, 'readwrite');
        const out = [];
        let failed = null;
        const fail = err => {
          if (failed) return;
          failed = err || new Error('batch: transaction failed');
          try { tx.abort(); } catch (e) { /* already finished */ }
          rej(failed);
        };
        tx.oncomplete = () => { if (!failed) res(out); };
        tx.onabort = () => fail(tx.error);
        tx.onerror = ev => { if (ev && ev.target && ev.target.error) fail(ev.target.error); };
        // Ops are chained through IDB callbacks only; awaiting anything else would let the tx commit early.
        const step = i => {
          if (failed) return;
          try {
            for (; i < ops.length; i++) {
              const o = ops[i], os = tx.objectStore(o.table);
              if (o.op === 'put') { os.put(o.rec); out.push(o.rec.id); }
              else if (o.op === 'putMany') { for (const r of o.recs) os.put(r); out.push(o.recs.length); }
              else if (o.op === 'delete') { os.delete(o.id); out.push(undefined); }
              else {
                const kr = os.index(o.field).getAllKeys(IDBKeyRange.only(o.value));
                kr.onsuccess = () => {
                  try {
                    const keys = kr.result || [];
                    for (const k of keys) os.delete(k);
                    out.push(keys.length);
                  } catch (e) { fail(e); return; }
                  step(i + 1);
                };
                return;
              }
            }
          } catch (e) { fail(e); }
        };
        step(0);
      });
    },
    scanEntries: (pid, filter, onChunk, opts) => {
      const { fid, status } = filter || {};
      const [index, prefix] = fid ? ['fid_gid', [fid]] : status ? ['pid_status_gid', [pid, status]] : ['pid_gid', [pid]];
      return scanPages((from, limit) => run(['entries'], 'readonly', tx => rq(tx.objectStore('entries').index(index)
        .getAll(IDBKeyRange.bound([...prefix, from], [...prefix, Number.MAX_SAFE_INTEGER]), limit))), pid, filter, onChunk, opts);
    },
    queryEntries: (pid, opts = {}) => run(['entries'], 'readonly', tx => new Promise((res, rej) => {
      const { fid, fids, status, q, onlyChoices = false, gidFrom = 0, offset = 0, limit = 0, knownTotal } = opts;
      const fidSet = fids && fids.length ? new Set(fids) : null;
      const qLow = q ? q.trim().toLowerCase() : '';
      const os = tx.objectStore('entries');

      // Fast indexed cursor path when no text filter or multi-file set filter is needed
      const canUseDirectIndex = !qLow && !fidSet && !onlyChoices && (
        (!fid && !status && os.indexNames.contains('pid_gid')) ||
        (!fid && status && os.indexNames.contains('pid_status_gid')) ||
        (fid && !status && os.indexNames.contains('fid_gid'))
      );

      if (canUseDirectIndex && limit > 0 && knownTotal != null) {
        let idx, range;
        if (!fid && !status) {
          idx = os.index('pid_gid');
          range = IDBKeyRange.bound([pid, gidFrom || 0], [pid, Number.MAX_SAFE_INTEGER]);
        } else if (!fid && status) {
          idx = os.index('pid_status_gid');
          range = IDBKeyRange.bound([pid, status, gidFrom || 0], [pid, status, Number.MAX_SAFE_INTEGER]);
        } else {
          idx = os.index('fid_gid');
          range = IDBKeyRange.bound([fid, gidFrom || 0], [fid, Number.MAX_SAFE_INTEGER]);
        }
        const items = [];
        let advanced = offset <= 0;
        const req = idx.openCursor(range);
        req.onsuccess = () => {
          const cur = req.result;
          if (!cur) { res({ items, total: knownTotal }); return; }
          if (!advanced) { advanced = true; cur.advance(offset); return; }
          items.push(cur.value);
          if (items.length < limit) cur.continue();
          else res({ items, total: knownTotal });
        };
        req.onerror = () => rej(req.error);
        return;
      }

      // Single bulk getAll() call on index (avoids 37,000+ sequential cursor IPC round-trips)
      let idx, range;
      if (fid && os.indexNames.contains('fid_gid')) {
        idx = os.index('fid_gid');
        range = IDBKeyRange.bound([fid, gidFrom || 0], [fid, Number.MAX_SAFE_INTEGER]);
      } else if (!fid && status && os.indexNames.contains('pid_status_gid')) {
        idx = os.index('pid_status_gid');
        range = IDBKeyRange.bound([pid, status, gidFrom || 0], [pid, status, Number.MAX_SAFE_INTEGER]);
      } else if (os.indexNames.contains('pid_gid')) {
        idx = os.index('pid_gid');
        range = IDBKeyRange.bound([pid, gidFrom || 0], [pid, Number.MAX_SAFE_INTEGER]);
      } else {
        idx = os.index('pid');
        range = IDBKeyRange.only(pid);
      }

      const req = idx.getAll(range);
      req.onsuccess = () => {
        const raw = req.result || [];
        const matched = [];
        for (let i = 0; i < raw.length; i++) {
          const val = raw[i];
          if (matchEntryFilter(val, { fid, fidSet, status, qLow, gidFrom, onlyChoices })) {
            matched.push(val);
          }
        }
        const total = knownTotal != null && !qLow && !gidFrom && !onlyChoices ? knownTotal : matched.length;
        const items = limit > 0 ? matched.slice(offset, offset + limit) : (offset > 0 ? matched.slice(offset) : matched);
        res({ items, total });
      };
      req.onerror = () => rej(req.error);
    })),
  };
}

export async function createStore(name, opts = {}) {
  try { if (globalThis.indexedDB) { const s = createIdbStore(name, opts); await s.all('projects'); return s; } } catch (e) { /* private mode etc. */ }
  return createMemoryStore();
}
