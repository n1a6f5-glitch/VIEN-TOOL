// ui/router.js — hash router (#/beranda, #/impor, …) for the shell.
// ROUTES: id, icon, strings key, and `legacy` (the old screen's tool id) when the route still shows an old screen.
import { useEffect, useState } from './components/preact.js';

export const ROUTES = [
  { id: 'beranda', icon: 'home', legacy: null },
  { id: 'impor', icon: 'import', legacy: 'extract' },
  { id: 'editor', icon: 'editor', legacy: null },
  { id: 'batch', icon: 'batch', legacy: 'translate' },
  { id: 'cek', icon: 'check', legacy: null },
  { id: 'kamus', icon: 'book', legacy: null },
  { id: 'build', icon: 'build', legacy: 'repack' },
  { id: 'arsip', icon: 'archive', legacy: 'archive' },
  { id: 'pengaturan', icon: 'settings', legacy: null }
];

const BY_ID = new Map(ROUTES.map(r => [r.id, r]));
export const DEFAULT_ROUTE = 'impor';

export const isRoute = id => BY_ID.has(id);
export const routeInfo = id => BY_ID.get(id) || null;
export const legacyFor = id => (BY_ID.get(id) || {}).legacy || null;

export function parseHash(hash) {
  const m = /^#\/([\w-]+)/.exec(hash || '');
  return m && isRoute(m[1]) ? m[1] : null;
}

// Old screen selection → route: carries the last screen (vien.tool / vien.subtab) over once, and serves old screens
// that switch by changing S.tool (no subtab).
export function routeFromLegacy(tool, subtab) {
  if (tool === 'extract') return 'impor';
  if (tool === 'repack') return 'build';
  if (tool === 'archive') return 'arsip';
  if (tool === 'translate') return subtab === 'glossary' ? 'kamus' : subtab === 'editor' ? 'editor' : 'batch';
  return null;
}

// ls: { get(key), set(key, value) }. Hash wins; then a one-time migration of the old keys (the old keys
// are kept); then the last route; then Beranda when the project has files, Impor when it is empty.
export function initialRoute(hash, ls, { hasFiles = false } = {}) {
  const fromHash = parseHash(hash);
  if (fromHash) return fromHash;
  if (ls.get('vien.routeMigrated') !== '1') {
    ls.set('vien.routeMigrated', '1');
    const migrated = routeFromLegacy(ls.get('vien.tool'), ls.get('vien.subtab'));
    if (migrated) return migrated;
  }
  const last = ls.get('vien.route');
  if (isRoute(last)) return last;
  return hasFiles ? 'beranda' : DEFAULT_ROUTE;
}

export function currentRoute() {
  return parseHash(globalThis.location && location.hash) || DEFAULT_ROUTE;
}

// Value of a parameter in the address, as in #/editor?gid=12; null when absent.
export const hashParam = name => new URLSearchParams(location.hash.split('?')[1] || '').get(name);

export function navigate(id, { replace = false, query = '' } = {}) {
  if (!isRoute(id)) return;
  const hash = '#/' + id + (query && '?' + query);
  if (location.hash === hash) return;
  if (replace) {
    history.replaceState(history.state, '', hash);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else {
    location.hash = hash;
  }
}

export function useRoute() {
  const [route, setRoute] = useState(currentRoute);
  useEffect(() => {
    const on = () => setRoute(currentRoute());
    window.addEventListener('hashchange', on);
    on();
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}
