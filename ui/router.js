// ui/router.js — hash router (#/beranda, #/impor, …) for the shell.
// ROUTES: id, icon, strings key, and `legacy` ({ tool, subtab }) when the route still shows an old screen.
// The old screens read S.tool / S.subtab, so the shell sets them from legacyFor(route) before drawing.
import { useEffect, useState } from './components/preact.js';

export const ROUTES = [
  { id: 'beranda', icon: 'home', legacy: null },
  { id: 'impor', icon: 'import', legacy: { tool: 'extract', subtab: null } },
  { id: 'editor', icon: 'editor', legacy: { tool: 'translate', subtab: 'editor' } },
  { id: 'batch', icon: 'batch', legacy: { tool: 'translate', subtab: 'batch' } },
  // Until F3 the check screen is the Editor & QC screen.
  { id: 'cek', icon: 'check', legacy: { tool: 'translate', subtab: 'editor' } },
  { id: 'kamus', icon: 'book', legacy: { tool: 'translate', subtab: 'glossary' } },
  { id: 'build', icon: 'build', legacy: { tool: 'repack', subtab: null } },
  { id: 'arsip', icon: 'archive', legacy: { tool: 'archive', subtab: null } },
  { id: 'pengaturan', icon: 'settings', legacy: null }
];

// Reachable by address only (no nav item, no palette command): the new screens until they replace the old ones in F3-G.
const PREVIEW_ROUTES = [{ id: 'editor-baru', icon: 'editor', legacy: null }, { id: 'cek-baru', icon: 'check', legacy: null }, { id: 'kamus-baru', icon: 'book', legacy: null }];

const BY_ID = new Map([...ROUTES, ...PREVIEW_ROUTES].map(r => [r.id, r]));
export const DEFAULT_ROUTE = 'impor';

export const isRoute = id => BY_ID.has(id);
export const routeInfo = id => BY_ID.get(id) || null;
export const legacyFor = id => (BY_ID.get(id) || {}).legacy || null;

export function parseHash(hash) {
  const m = /^#\/([\w-]+)/.exec(hash || '');
  return m && isRoute(m[1]) ? m[1] : null;
}

// Old screen selection (vien.tool / vien.subtab) → route; used once to carry the last screen over.
export function routeFromLegacy(tool, subtab) {
  if (tool === 'extract') return 'impor';
  if (tool === 'repack') return 'build';
  if (tool === 'archive') return 'arsip';
  if (tool === 'translate') return subtab === 'glossary' ? 'kamus' : subtab === 'editor' ? 'editor' : 'batch';
  return null;
}

// Which route an old screen asks for when it changes S.tool / S.subtab and calls render(). Keeps the
// current route when it already shows that screen (Editor and Cek share one).
export function routeForLegacyState(current, tool, subtab) {
  const cur = legacyFor(current);
  if (cur && cur.tool === tool && (tool !== 'translate' || cur.subtab === subtab)) return current;
  return routeFromLegacy(tool, subtab);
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

// Value of a parameter in the address, as in #/editor-baru?gid=12; null when absent.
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
