// ui/editor/entry-source.js — rows for the editor list, read through core in windows of WINDOW entries.
// The whole project or one file uses the gid cursor. Any other filter uses a list of ids, which stays fixed while
// the list is open: a row that stops matching after an edit does not vanish under the user.
import * as P from '../../core/project.js';
import { searchEntryIds } from '../../core/search.js';
import { ctx } from '../state.js';

const WINDOW = 100;
const MARGIN = 20;
let cache = { key: '', ids: null };

async function readAt(store, pid, scope, index) {
  const { rows, total } = await P.getEntryWindow(store, pid, { ...scope, start: index, count: 1, context: 0 });
  return { entry: rows[0] && rows[0].entry, total };
}

// Position of the first entry with gid >= `gid` in a gid-ordered scope ({}, { fid }, { status } or { ids }).
// Gids rise by at least 1 per row, so the first probe is exact unless gids are missing in between.
export async function seekGid(store, pid, scope, gid) {
  const first = await readAt(store, pid, scope, 0);
  if (!first.entry || first.entry.gid >= gid) return { index: 0, entry: first.entry };
  let lo = 0, hi = first.total, found;
  let i = Math.min(hi - 1, gid - first.entry.gid);
  while (hi - lo > 1) {
    const { entry } = await readAt(store, pid, scope, i);
    if (entry && entry.gid === gid) return { index: i, entry };
    if (entry && entry.gid < gid) lo = i; else { hi = i; found = entry; }
    i = (lo + hi) >> 1;
  }
  return { index: hi, entry: found };
}

// The script lines around an entry: neighbours in its own file, whatever the list is filtered by.
export async function scriptContext(store, entry) {
  const scope = { fid: entry.fid };
  const { index } = await seekGid(store, entry.pid, scope, entry.gid);
  const { rows } = await P.getEntryWindow(store, entry.pid, { ...scope, start: index, count: 1, context: 2 });
  const side = test => rows.filter(r => r.entry && test(r.index)).map(r => r.entry);
  return { before: side(i => i < index), after: side(i => i > index) };
}

// filter: { fid, folder, status, q, onlyChoices }
export async function openSource(store, pid, filter, { signal } = {}) {
  const byId = !!(filter.folder || filter.status || (filter.q && filter.q.trim()) || filter.onlyChoices);
  let scope, items;
  if (byId) {
    const key = JSON.stringify([pid, filter, ctx.qcRev]);
    if (cache.key !== key) {
      const { ids } = await searchEntryIds(store, pid, { ...filter, signal });
      cache = { key, ids };
    }
    items = cache.ids;
    scope = { ids: items };
  } else {
    scope = filter.fid ? { fid: filter.fid } : {};
    const { total } = await readAt(store, pid, scope, 0);
    items = Array.from({ length: total }, (_, i) => i);
  }
  const n = items.length;
  let from = 0, rows = [], busy = false, next = null;

  const has = (a, b) => a >= from && b < from + rows.length;
  async function read(start, count) {
    const r = await P.getEntryWindow(store, pid, { ...scope, start, count, context: 0 });
    return r.rows.map(x => x.entry);
  }

  return {
    items,
    at: i => rows[i - from],
    // Makes rows first..last available; resolves to true when new rows were read. While one read runs, only the
    // latest request is remembered, so fast scrolling does not queue up reads for rows already passed.
    async load(first, last) {
      if (busy) { next = [first, last]; return false; }
      busy = true;
      let changed = false;
      try {
        for (next = [first, last]; next;) {
          const [a, b] = next;
          next = null;
          if (!n || has(Math.max(0, a - MARGIN), Math.min(n - 1, b + MARGIN))) continue;
          const start = Math.max(0, Math.min(((a + b) >> 1) - WINDOW / 2, n - WINDOW));
          rows = await read(start, WINDOW);
          from = start;
          changed = true;
        }
      } finally { busy = false; }
      return changed;
    },
    // Index of a gid in this list, or -1.
    async indexOfGid(gid) {
      const r = await seekGid(store, pid, scope, gid);
      return r.entry && r.entry.gid === gid ? r.index : -1;
    },
    // Next todo row after `index`, wrapping around; -1 when there is none.
    async nextTodo(index) {
      if (!byId && !filter.fid) {
        const cur = await readAt(store, pid, scope, Math.max(0, index));
        const todo = { status: 'todo' };
        let hit = index >= 0 && cur.entry ? (await seekGid(store, pid, todo, cur.entry.gid + 1)).entry : null;
        if (!hit) hit = (await readAt(store, pid, todo, 0)).entry;
        return hit ? this.indexOfGid(hit.gid) : -1;
      }
      for (const [a, b] of [[index + 1, n], [0, index + 1]]) {
        for (let i = a; i < b; i += WINDOW) {
          const k = (await read(i, Math.min(WINDOW, b - i))).findIndex(e => e && e.status === 'todo');
          if (k >= 0) return i + k;
        }
      }
      return -1;
    }
  };
}
