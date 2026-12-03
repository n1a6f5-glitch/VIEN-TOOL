// ui/shell/app.js — App: the shell around every screen.
// ≥ 900px: left rail with all routes (labels from 1200px, icons only below; see shell.css). Below: bottom nav with five routes and a "Lainnya" sheet holding
// Impor, Kamus, Arsip, Pengaturan. Only one of the two navs is in the DOM at a time, so each route
// has exactly one `nav-<route>` button (data-testid) wherever it lives.
// Also hosts the header, the Log / project / Lainnya sheets and the single toast region (#toast).
import { html, render, useEffect, useLayoutEffect, useState } from '../components/preact.js';
import { Icon, IconButton, Sheet } from '../components/index.js';
import { appStore, useStore } from '../store.js';
import * as P from '../../core/project.js';
import { lsSet, logOut, toast, withBusy } from '../dom.js';
import { ctx, markDataChanged, render as redraw, setLegacyNavigator } from '../state.js';
import { openFindReplaceModal } from '../modal.js';
import { backupWorkspace } from '../workspace-actions.js';
import { ROUTES, routeInfo, navigate, currentRoute, routeForLegacyState, useRoute } from '../router.js';
import { dismissToast } from '../components/toast.js';
import { Header, ProjectSheet } from './header.js';
import { LogSheet } from './log-sheet.js';
import { LegacyHost } from './legacy-host.js';
import { Settings } from './settings.js';
import { EditorList } from '../editor/EditorList.js';
import { Home } from './home.js';
import { Palette } from './palette.js';
import { isPaletteKey } from './commands.js';
import { setDisplayPref } from './display.js';
import { t } from '../strings.js';

const BOTTOM = ['beranda', 'editor', 'batch', 'cek', 'build'];
const MORE = ['impor', 'kamus', 'arsip', 'pengaturan'];
const WIDE = '(min-width: 900px)';

function useMedia(query) {
  const mq = typeof matchMedia === 'function' ? matchMedia(query) : null;
  const [on, setOn] = useState(mq ? mq.matches : true);
  useEffect(() => {
    if (!mq) return undefined;
    const fn = () => setOn(mq.matches);
    mq.addEventListener('change', fn);
    fn();
    return () => mq.removeEventListener('change', fn);
  }, [query]);
  return on;
}

// An old screen that switches screens (S.tool / S.subtab + render()) becomes a route change.
setLegacyNavigator((tool, subtab) => {
  const cur = currentRoute();
  const target = routeForLegacyState(cur, tool, subtab);
  if (!target || target === cur) return false;
  navigate(target);
  return true;
});

function NavItem({ id, route, badge, onGo }) {
  const r = routeInfo(id);
  return html`<a href=${'#/' + id} class="v-nav-item" title=${t('nav.' + id)} aria-current=${route === id ? 'page' : undefined}
    data-testid=${'nav-' + id} onClick=${onGo}>
    <${Icon} name=${r.icon} />
    <span class="v-nav-label">${t('nav.' + id)}</span>
    ${badge ? html`<span class="v-nav-badge" aria-label=${String(badge)}>${badge}</span>` : null}
  </a>`;
}

function ToastContent({ cur }) {
  const sticky = cur && cur.tone === 'error';
  return html`<div id="toast" data-testid="toast" role="status" class=${(cur ? 'on' : '') + (sticky ? ' v-toast-sticky' : '')}>
    ${cur ? cur.message : ''}
    ${sticky ? html`<${IconButton} icon="close" label=${t('toast.dismiss')} variant="ghost" onClick=${() => dismissToast(cur.id)} />` : null}
  </div>`;
}

// An open modal <dialog> (Sheet, Dialog) sits in the top layer and makes the rest of the page inert, so
// a toast outside it is covered and its dismiss button unreachable. The toast therefore has its own render
// root, moved into the last open modal dialog (or back to <body>) whenever a toast arrives or a dialog
// opens or closes. Preact does not track where its root container lives, so moving it is safe.
let toastBox = null;
function placeToast() {
  if (!toastBox) return;
  const modals = [...document.querySelectorAll('dialog[open]')].filter(d => d.matches(':modal'));
  const parent = modals[modals.length - 1] || document.body;
  if (toastBox.parentNode !== parent) parent.append(toastBox);
}

function ToastView() {
  const toasts = useStore(s => s.toasts);
  const cur = toasts[toasts.length - 1];
  useLayoutEffect(() => {
    if (!toastBox) { toastBox = document.createElement('div'); toastBox.className = 'v-toast-box'; }
    placeToast();
    render(html`<${ToastContent} cur=${cur} />`, toastBox);
  }, [cur]);
  useEffect(() => {
    const mo = new MutationObserver(placeToast);
    mo.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
    return () => mo.disconnect();
  }, []);
  return null;
}

// Commands of the palette. Fix All Tags and Find & Replace act on the whole active project, like the
// Editor's buttons with "All Files" selected.
function paletteCommands({ openLog, openProjects }) {
  const go = ROUTES.map(r => ({
    id: 'go-' + r.id, label: t('palette.go', { name: t('nav.' + r.id) }), keywords: r.id, run: () => navigate(r.id)
  }));
  return [
    ...go,
    { id: 'switch', label: t('palette.switch'), keywords: 'workspace pilih', run: openProjects },
    { id: 'backup', label: t('palette.backup'), keywords: 'workspace simpan', run: () => ctx.proj && backupWorkspace(ctx.proj.id) },
    { id: 'fix-tags', label: t('palette.fixTags'), keywords: 'tag perbaiki', run: () => withBusy(t('palette.fixTagsBusy'), async () => {
      const n = await P.fixAllTags(ctx.store, ctx.proj.id, {});
      markDataChanged();
      logOut(`Tag <T#> diperbaiki otomatis di ${n} baris.`);
      toast(t('palette.fixTagsDone', { n }));
      await redraw();
    }) },
    { id: 'find-replace', label: t('palette.findReplace'), keywords: 'cari ganti', run: async () => openFindReplaceModal(await P.listFiles(ctx.store, ctx.proj.id)) },
    { id: 'theme-light', label: t('palette.theme.light'), keywords: 'theme light', run: () => setDisplayPref('theme', 'light') },
    { id: 'theme-dark', label: t('palette.theme.dark'), keywords: 'theme dark', run: () => setDisplayPref('theme', 'dark') },
    { id: 'theme-auto', label: t('palette.theme.auto'), keywords: 'theme auto sistem', run: () => setDisplayPref('theme', 'auto') },
    { id: 'log', label: t('palette.log'), keywords: 'console', run: openLog }
  ];
}

export function App() {
  const route = useRoute();
  const wide = useMedia(WIDE);
  const badges = useStore(s => s.badges);
  const [logOpen, setLogOpen] = useState(false);
  const [projOpen, setProjOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => { lsSet('vien.route', route); }, [route]);
  useEffect(() => {
    const onKey = e => {
      if (!isPaletteKey(e)) return;
      e.preventDefault();
      setPaletteOpen(true);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const openLog = () => { appStore.set({ logErr: false }); setLogOpen(true); };
  const commands = paletteCommands({ openLog, openProjects: () => setProjOpen(true) });
  const fromMore = () => setMoreOpen(false);

  let screen;
  if (route === 'beranda') screen = html`<${Home} />`;
  else if (route === 'pengaturan') screen = html`<${Settings} onOpenProjects=${() => setProjOpen(true)} />`;
  else if (route === 'editor-baru') screen = html`<${EditorList} />`;
  else screen = html`<${LegacyHost} key=${route} route=${route} />`;

  const moreActive = MORE.includes(route);

  return html`<div class=${'v-app' + (wide ? ' v-app-wide' : '')}>
    ${wide ? html`<nav class="v-rail" aria-label=${t('nav.main')}>
      ${ROUTES.map(r => html`<${NavItem} key=${r.id} id=${r.id} route=${route} badge=${badges[r.id]} />`)}
    </nav>` : null}
    <div class="v-app-col">
      <${Header} onOpenLog=${openLog} onOpenProjects=${() => setProjOpen(true)} onOpenPalette=${() => setPaletteOpen(true)} />
      <main id="view" class="v-main">${screen}</main>
      ${wide ? null : html`<nav class="v-bottom-nav" aria-label=${t('nav.main')}>
        ${BOTTOM.map(id => html`<${NavItem} key=${id} id=${id} route=${route} badge=${badges[id]} />`)}
        <button type="button" class="v-nav-item" data-testid="nav-more" aria-haspopup="dialog"
          aria-current=${moreActive ? 'page' : undefined} onClick=${() => setMoreOpen(true)}>
          <${Icon} name="more" />
          <span class="v-nav-label">${t('nav.more')}</span>
        </button>
      </nav>`}
    </div>
    ${wide ? null : html`<${Sheet} side="bottom" open=${moreOpen} onClose=${() => setMoreOpen(false)} title=${t('nav.moreTitle')} data-testid="more-sheet">
      <nav class="v-more-nav" aria-label=${t('nav.moreTitle')}>
        ${MORE.map(id => html`<${NavItem} key=${id} id=${id} route=${route} badge=${badges[id]} onGo=${fromMore} />`)}
      </nav>
    </${Sheet}>`}
    <${ProjectSheet} open=${projOpen} onClose=${() => setProjOpen(false)} />
    <${LogSheet} open=${logOpen} onClose=${() => setLogOpen(false)} />
    <${Palette} open=${paletteOpen} onClose=${() => setPaletteOpen(false)} commands=${commands} />
    <${ToastView} />
  </div>`;
}
