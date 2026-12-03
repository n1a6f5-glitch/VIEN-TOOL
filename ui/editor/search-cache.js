// ui/editor/search-cache.js — owns the editor's in-memory search index (core/search.js createSearchIndex).
//   openIndex(pid)     the editor is open: build the index in the background unless a current one exists
//   closeIndex()       the editor was closed: drop the index after KEEP ms
//   currentIndex(pid)  the index when it is complete and matches the database, else null (search the database)
//   indexSaved(entry)  one entry was saved; call right after markQcDirty()
// Every other write only raises ctx.qcRev, which makes the index stale; the editor then calls openIndex again.
import { createSearchIndex } from '../../core/search.js';
import { logOut } from '../dom.js';
import { ctx } from '../state.js';
import { appStore } from '../store.js';
import { t } from '../strings.js';

const KEEP = 5 * 60 * 1000;
const MB = 1024 * 1024;
// deviceMemory (GB) exists in Chromium only. Phones close background tabs that use much memory.
const MAX_BYTES = (globalThis.navigator && navigator.deviceMemory <= 4 ? 24 : 48) * MB;

// { pid, rev, index, ready, ac }; index is null when the project is too big, so it is not tried again until data changes.
let cur = null;
let timer = 0;

export function releaseIndex() {
  clearTimeout(timer);
  if (cur) cur.ac.abort();
  cur = null;
}

function drop(c) {
  c.ac.abort();
  c.index = null;
  c.ready = false;
}

export function openIndex(pid) {
  clearTimeout(timer);
  if (cur && cur.pid === pid && cur.rev === ctx.qcRev) return;
  releaseIndex();
  const c = cur = { pid, rev: ctx.qcRev, index: createSearchIndex(ctx.store, pid, { maxBytes: MAX_BYTES }), ready: false, ac: new AbortController() };
  c.index.build({ signal: c.ac.signal }).then(fits => {
    if (cur !== c || !c.index) return;
    if (fits) c.ready = true; else drop(c);
  }).catch(err => {
    if (cur !== c || c.ac.signal.aborted) return;
    cur = null;
    logOut(`[ERR] ${t('editor.indexFailed')}: ${err && err.message ? err.message : String(err)}`);
  });
}

export function closeIndex() {
  clearTimeout(timer);
  timer = setTimeout(releaseIndex, KEEP);
}

export const currentIndex = pid => (cur && cur.ready && cur.pid === pid && cur.rev === ctx.qcRev ? cur.index : null);

export function indexSaved(entry) {
  // Any other write since the index was current leaves a larger gap, and the index stays stale.
  if (!cur || cur.pid !== entry.pid || cur.rev !== ctx.qcRev - 1) return;
  cur.rev = ctx.qcRev;
  if (!cur.index) return;
  cur.index.put(entry);
  if (cur.index.bytes > MAX_BYTES) drop(cur);
}

appStore.subscribe(s => { if (cur && s.project && s.project.id !== cur.pid) releaseIndex(); });
