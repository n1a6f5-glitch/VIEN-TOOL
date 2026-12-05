// ui/editor/autosave.js — unsaved editor changes, kept per entry id so they outlive the row's DOM nodes.
//   edit(entry, patch, { now })  patch: { tgt, tgtName, status }; saved after 700 ms, or at once with now
//   markDone(entry)              saves the row as done; false, with a hint on the row, when its translation is empty
//   needsText(id)                that hint is showing
//   draftOf(id)                  { patch, state: 'typing' | 'saving' | 'failed' } or null
//   current(entry)               newest saved copy of an entry that the list loaded earlier
//   subscribe(id, fn)            fn() after every change of that entry's draft or saved copy
//   forgetSaved()                call before rows are read again; the function it returns drops the older saved copies,
//                                to be called when the new rows are shown
//   flushDrafts()                saves everything pending; null when there is nothing to wait for
//   queueWrite(fn)               runs another write of the project record in the same queue; flushDrafts waits for it
//   recoverDrafts()              run once at startup, before any screen is drawn
// All writes go through one queue: two setTranslation calls at the same time would both start from the same
// cached project record, and the later one would drop the earlier one's change to the counters.
import * as P from '../../core/project.js';
import { lsGet, lsSet, logOut, setBeforeBusy, toast } from '../dom.js';
import { ctx, markQcDirty, refreshStats } from '../state.js';
import { qcSaved } from '../qc/qc-cache.js';
import { showToast } from '../components/toast.js';
import { t } from '../strings.js';
import { addLostDraft } from './lost-drafts.js';
import { indexSaved } from './search-cache.js';

const DELAY = 700;
const KEY = 'vien.editorDrafts';
const drafts = new Map();
const saved = new Map();
const subs = new Map();
const hints = new Map();
let queue = Promise.resolve();
let others = 0;

function enqueue(fn) {
  const run = queue.then(fn);
  queue = run.catch(() => {});
  return run;
}

export function queueWrite(fn) {
  others++;
  return enqueue(fn).finally(() => { others--; });
}

const errText = err => (err && err.message ? err.message : String(err));
const notify = id => { for (const fn of [...(subs.get(id) || [])]) fn(); };
const isDirty = d => Object.keys(d.patch).length > 0;
const textOf = e => ({ tgt: e.tgt || '', tgtName: e.tgtName || '' });
const sameText = (a, b) => a.tgt === b.tgt && a.tgtName === b.tgtName;

export function subscribe(id, fn) {
  if (!subs.has(id)) subs.set(id, new Set());
  subs.get(id).add(fn);
  return () => {
    const set = subs.get(id);
    if (!set) return;
    set.delete(fn);
    if (!set.size) subs.delete(id);
  };
}

export const current = entry => saved.get(entry.id) || entry;
export const isSaved = id => saved.has(id) && !drafts.has(id);
// Old copies must not hide what a bulk action wrote. They stay until the new rows replace the old ones on screen:
// an old row without its saved copy would show, and then save again, the text from before that save.
export function forgetSaved() {
  const old = [...saved];
  return () => { for (const [id, e] of old) if (saved.get(id) === e) saved.delete(id); };
}

export function draftOf(id) {
  const d = drafts.get(id);
  return d ? { state: d.state, patch: { ...d.sent, ...d.patch } } : null;
}

// ── Journal: IndexedDB writes may not finish while a tab closes; localStorage writes do ──
function readJournal() {
  try {
    const v = JSON.parse(lsGet(KEY) || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch { return {}; }
}

function writeJournal(id, rec) {
  const all = readJournal();
  if (rec) all[id] = rec; else delete all[id];
  lsSet(KEY, JSON.stringify(all));
}

const journal = d => writeJournal(d.id, { pid: d.pid, id: d.id, gid: d.gid, base: d.base, patch: { ...d.sent, ...d.patch }, ts: Date.now() });

async function readEntry(pid, id) {
  const { rows } = await P.getEntryWindow(ctx.store, pid, { ids: [id], count: 1, context: 0 });
  return rows[0] && rows[0].entry;
}

// ── Saving ──
const HINT_TIME = 4000;
export const needsText = id => hints.has(id);

function clearHint(id) {
  clearTimeout(hints.get(id));
  if (hints.delete(id)) notify(id);
}

export function markDone(entry) {
  const { id } = entry, d = draftOf(id);
  const text = (d && d.patch.tgt) ?? current(entry).tgt ?? '';
  if (text.trim()) {
    edit(entry, { status: 'done' }, { now: true });
    return true;
  }
  clearTimeout(hints.get(id));
  hints.set(id, setTimeout(() => clearHint(id), HINT_TIME));
  notify(id);
  return false;
}

export function edit(entry, patch, { now = false } = {}) {
  clearHint(entry.id);
  let d = drafts.get(entry.id);
  if (!d) {
    d = { id: entry.id, pid: entry.pid, gid: entry.gid, base: textOf(current(entry)), patch: {}, sent: null, state: 'typing', timer: 0 };
    drafts.set(d.id, d);
  }
  Object.assign(d.patch, patch);
  d.state = 'typing';
  journal(d);
  clearTimeout(d.timer);
  if (now) save(d.id); else d.timer = setTimeout(() => save(d.id), DELAY);
  notify(d.id);
}

export function save(id, { auto = false } = {}) {
  return enqueue(async () => {
    const d = drafts.get(id);
    if (!d || !isDirty(d)) return;
    // A failed draft may be older than a bulk action that ran since; only the user may overwrite that.
    if (auto && d.state === 'failed') {
      const cur = await readEntry(d.pid, id).catch(() => null);
      if (!cur || !sameText(textOf(cur), d.base)) return;
    }
    clearTimeout(d.timer);
    d.sent = d.patch;
    d.patch = {};
    d.state = 'saving';
    notify(id);
    let e;
    try {
      e = await P.setTranslation(ctx.store, id, d.sent);
    } catch (err) {
      d.patch = { ...d.sent, ...d.patch };
      d.sent = null;
      d.state = 'failed';
      logOut(`[ERR] ${t('editor.saveFailed')}: ${errText(err)}`);
      // The changed-source panel stays as it was, so without a toast the click seems to do nothing.
      if (d.patch.reviewed) showToast(`${t('editor.srcOkFailed', { gid: '#' + d.gid })}: ${errText(err)}`, { tone: 'error' });
      notify(id);
      return;
    }
    d.sent = null;
    d.base = textOf(e);
    saved.set(id, e);
    if (isDirty(d)) {
      d.state = 'typing';
      journal(d);
    } else {
      drafts.delete(id);
      writeJournal(id, null);
    }
    markQcDirty();
    indexSaved(e);
    qcSaved([e]);
    notify(id);
    await refreshStats().catch(err => logOut(`[ERR] ${errText(err)}`));
  });
}

export function flushDrafts() {
  if (!drafts.size && !others) return null;
  for (const id of drafts.keys()) save(id, { auto: true });
  return queue;
}

// ── Startup ──
// → 'saved' (applied now), 'lost' (kept in the lost-drafts list), or '' (nothing left to do)
async function recoverOne(d) {
  const cur = await readEntry(d.pid, d.id);
  const now = cur && textOf(cur);
  const patch = d.patch || {};
  const want = { ...d.base, ...patch };
  const changesText = !sameText(textOf(want), d.base);
  // The save did finish; only its journal entry was left behind.
  if (cur && changesText && sameText(now, { tgt: P.fixTagSpacing(want.tgt), tgtName: want.tgtName || '' })) return '';
  if (cur && sameText(now, d.base)) {
    await P.setTranslation(ctx.store, d.id, patch);
    return 'saved';
  }
  const text = [patch.tgtName, patch.tgt].filter(Boolean).join('\n');
  if (!changesText || !text) return '';
  const gid = cur ? cur.gid : d.gid || null;
  addLostDraft({ id: `${d.id}-${d.ts}`, pid: d.pid, gid, text, ts: d.ts });
  logOut('[ERR] ' + t('editor.draftConflict', { row: gid ? '#' + gid : '-', text }));
  return 'lost';
}

export async function recoverDrafts() {
  const list = Object.entries(readJournal());
  if (!list.length) return 0;
  const alive = new Set((await P.listProjects(ctx.store)).map(p => p.id));
  let n = 0, lost = 0;
  for (const [id, d] of list) {
    if (d && alive.has(d.pid) && d.base) {
      try {
        const r = await enqueue(() => recoverOne(d));
        if (r === 'saved') n++;
        if (r === 'lost') lost++;
      } catch (err) {
        // Kept in the journal, so the next start tries again.
        logOut(`[ERR] ${t('editor.saveFailed')}: ${errText(err)}`);
        continue;
      }
    }
    writeJournal(id, null);
  }
  // Shown longer and first, so it is still there after the toast below.
  if (lost) showToast(t('editor.lost', { n: lost }), { tone: 'warn', timeout: 8000 });
  if (n) {
    markQcDirty();
    await refreshStats();
    toast(t('editor.recovered', { n }));
  }
  return n;
}

export function initAutosave() {
  setBeforeBusy(flushDrafts);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushDrafts(); });
  window.addEventListener('pagehide', flushDrafts);
  window.addEventListener('beforeunload', e => {
    if ([...drafts.values()].some(d => d.state === 'failed')) e.preventDefault();
  });
}
