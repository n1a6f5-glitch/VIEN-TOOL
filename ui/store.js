// ui/store.js — tiny reactive store for the shell (no dependencies beyond the vendored Preact hooks).
// createStore(initial) → { get, set(partial), subscribe(fn) → unsubscribe }. set() shallow-merges and
// only notifies when a key actually changed (Object.is), so callers can write freely.
// useStore(selector, store = appStore): re-renders the component only when the selected value changes.
import { useEffect, useRef, useState } from './components/preact.js';

export function createStore(initial = {}) {
  let state = { ...initial };
  const subs = new Set();
  return {
    get: () => state,
    set(partial) {
      const next = typeof partial === 'function' ? partial(state) : partial;
      if (!next || !Object.keys(next).some(k => !Object.is(state[k], next[k]))) return;
      state = { ...state, ...next };
      for (const fn of [...subs]) fn(state);
    },
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    }
  };
}

export const appStore = createStore({
  project: null,                                   // { id, name } of the active workspace
  stats: { files: 0, total: 0, done: 0, todo: 0, draft: 0, flag: 0, pct: 0 },
  dataRev: 0,                                      // bumped when a bulk action rewrote entries (markDataChanged)
  qcStamp: 0,                                      // bumped when the QC result changed (ui/qc/qc-cache.js)
  badges: {},                                      // route id → count shown on the nav item
  theme: 'auto',
  density: 'comfy',
  scriptSize: 16,
  sw: { update: false },
  toasts: [],
  log: '',
  logErr: false,                                   // an [ERR] line arrived since the Log was last opened
  replaceSheet: null,                              // mode of the open Find & Replace sheet: 'replace' | 'punct', or null
  status: { text: '', mode: 'ready' }
});

export function useStore(selector, store = appStore) {
  const [value, setValue] = useState(() => selector(store.get()));
  // The latest selector is read through a ref so an inline arrow does not resubscribe every render.
  const sel = useRef(selector);
  sel.current = selector;
  useEffect(() => {
    const sync = s => setValue(prev => { const v = sel.current(s); return Object.is(prev, v) ? prev : v; });
    sync(store.get());
    return store.subscribe(sync);
  }, [store]);
  return value;
}
