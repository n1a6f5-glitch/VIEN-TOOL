// ui/editor/entry-source.js — rows for the editor list, read through core in windows of WINDOW entries.
// The whole project or one file uses the gid cursor. Any other filter uses a list of ids, which stays fixed while
// the list is open: a row that stops matching after an edit does not vanish under the user.
import * as P from '../../core/project.js';
import { searchEntryIds } from '../../core/search.js';
import { ctx } from '../state.js';
import { currentIndex } from './search-cache.js';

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

export const isFiltered = f => !!(f.folder || f.status || (f.q && f.q.trim()) || f.onlyChoices);

// filter: { fid, folder, status, q, onlyChoices }
// Filters are answered by the search index when it is current, else by reading the database. In that case
// onProgress(source, { scanned, matched }) runs after every chunk; `source` is the one returned at the end, and its
// `items` grows meanwhile.
export async function openSource(store, pid, filter, { signal, onProgress } = {}) {
  if (!isFiltered(filter)) {
    const scope = filter.fid ? { fid: filter.fid } : {};
    const { total } = await readAt(store, pid, scope, 0);
    return makeSource(store, pid, filter, scope, Array.from({ length: total }, (_, i) => i));
  }
  const index = currentIndex(pid);
  if (index) return makeSource(store, pid, filter, null, (await index.search(filter)).ids);
  const key = JSON.stringify([pid, filter, ctx.qcRev]);
  if (cache.key === key) return makeSource(store, pid, filter, null, cache.ids);
  const src = makeSource(store, pid, filter, null, []);
  const { ids } = await searchEntryIds(store, pid, {
    ...filter,
    signal,
    onProgress: ({ scanned, matched, newIds }) => {
      if (newIds.length) src.items = src.items.concat(newIds);
      if (onProgress) onProgress(src, { scanned, matched });
    }
  });
  cache = { key, ids };
  return src;
}

// fixed: { fid } or {} for rows read by position (items are positions); null when items are entry ids.
function makeSource(store, pid, filter, fixed, list) {
  const byId = !fixed;
  let items = list, scope = fixed || { ids: items };
  let from = 0, rows = [], busy = false, next = null;

  const has = (a, b) => a >= from && b < from + rows.length;
  async function read(start, count) {
    const r = await P.getEntryWindow(store, pid, { ...scope, start, count, context: 0 });
    return r.rows.map(x => x.entry);
  }

  return {
    get items() { return items; },
    set items(v) { items = v; scope = { ids: v }; },
    filter,
    at: i => rows[i - from],
    // One row, also outside the loaded window.
    async get(i) { return rows[i - from] || (await read(i, 1))[0]; },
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
          const n = items.length;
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
    // Index of an entry in this list, or -1.
    async indexOf(entry) { return byId ? items.indexOf(entry.id) : this.indexOfGid(entry.gid); },
    // Next row after `index` with one of the statuses, wrapping around; -1 when there is none.
    async nextTodo(index, statuses = ['todo']) {
      if (!byId && !filter.fid) {
        const cur = index >= 0 ? (await readAt(store, pid, scope, index)).entry : null;
        const after = [], first = [];
        for (const status of statuses) {
          if (cur) after.push((await seekGid(store, pid, { status }, cur.gid + 1)).entry);
          first.push((await readAt(store, pid, { status }, 0)).entry);
        }
        const nearest = list => list.filter(Boolean).sort((a, b) => a.gid - b.gid)[0];
        const hit = nearest(after) || nearest(first);
        return hit ? this.indexOfGid(hit.gid) : -1;
      }
      for (const [a, b] of [[index + 1, items.length], [0, index + 1]]) {
        for (let i = a; i < b; i += WINDOW) {
          const k = (await read(i, Math.min(WINDOW, b - i))).findIndex(e => e && statuses.includes(e.status));
          if (k >= 0) return i + k;
        }
      }
      return -1;
    }
  };
}
