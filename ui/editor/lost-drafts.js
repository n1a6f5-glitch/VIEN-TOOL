// ui/editor/lost-drafts.js — drafts that could not be put back at startup, kept until the user deletes them.
//   { id, pid, gid, text, ts }   gid is null when the journal did not record one
import { lsGet, lsSet } from '../dom.js';

const KEY = 'vien.editorDraftsLost';
const MAX = 50;

export function listLostDrafts() {
  try {
    const v = JSON.parse(lsGet(KEY) || '[]');
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}

// Throws when the browser did not store it, so the caller keeps its own copy.
export function addLostDraft(item) {
  // The same draft can come twice if the page closed before its journal entry was removed.
  const list = [...listLostDrafts().filter(x => x.id !== item.id), item].sort((a, b) => a.ts - b.ts).slice(-MAX);
  const json = JSON.stringify(list);
  lsSet(KEY, json);
  if (lsGet(KEY) !== json) throw new Error('localStorage');
}

export function removeLostDraft(id) {
  lsSet(KEY, JSON.stringify(listLostDrafts().filter(x => x.id !== id)));
}
