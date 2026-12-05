// VIEN service worker – network-first for app shell (fresh updates automatically, offline cache fallback).
// <GENERATED:BEGIN>
const VERSION = 'vien-v3.5.0';
const SHELL = [
  './',
  './app.js',
  './core/archives/index.js',
  './core/archives/pfs.js',
  './core/archives/xp3.js',
  './core/backup.js',
  './core/batch.js',
  './core/db.js',
  './core/engine-bridge.js',
  './core/engine-worker.js',
  './core/engines/artemis.js',
  './core/engines/index.js',
  './core/engines/kirikiri.js',
  './core/engines/scn.js',
  './core/engines/txt.js',
  './core/engines/vntp.js',
  './core/io/source.js',
  './core/log.js',
  './core/match.js',
  './core/project.js',
  './core/qc.js',
  './core/search.js',
  './core/services/glossary.js',
  './core/services/punctuation.js',
  './core/services/replace.js',
  './core/services/review.js',
  './core/services/workspace.js',
  './core/snapshot.js',
  './core/util.js',
  './core/version.js',
  './core/vndb.js',
  './core/zip.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/icon.svg',
  './icons/vn-bg.svg',
  './index.html',
  './manifest.json',
  './ui/archive.js',
  './ui/base.css',
  './ui/batch.js',
  './ui/components.css',
  './ui/components/button.js',
  './ui/components/chip.js',
  './ui/components/dialog.js',
  './ui/components/field.js',
  './ui/components/icon.js',
  './ui/components/index.js',
  './ui/components/preact.js',
  './ui/components/progress.js',
  './ui/components/tabs.js',
  './ui/components/toast.js',
  './ui/components/tree.js',
  './ui/components/virtual-list.js',
  './ui/dom.js',
  './ui/editor/EditorList.js',
  './ui/editor/EntryRow.js',
  './ui/editor/FilesPanel.js',
  './ui/editor/FilterBar.js',
  './ui/editor/FocusSheet.js',
  './ui/editor/autosave.js',
  './ui/editor/entry-source.js',
  './ui/editor/lost-drafts.js',
  './ui/editor/search-cache.js',
  './ui/editor/shortcuts.js',
  './ui/editor/text-tools.js',
  './ui/extract.js',
  './ui/ganti/ReplaceSheet.js',
  './ui/kamus/KamusScreen.js',
  './ui/kamus/Speakers.js',
  './ui/kamus/Terms.js',
  './ui/kamus/Vndb.js',
  './ui/kamus/glossary-data.js',
  './ui/media.js',
  './ui/modal.js',
  './ui/prefs.js',
  './ui/qc/BatchSheet.js',
  './ui/qc/QcScreen.js',
  './ui/qc/orphans.js',
  './ui/qc/qc-cache.js',
  './ui/repack.js',
  './ui/router.js',
  './ui/shell.css',
  './ui/shell/app.js',
  './ui/shell/commands.js',
  './ui/shell/display.js',
  './ui/shell/header.js',
  './ui/shell/home-data.js',
  './ui/shell/home.js',
  './ui/shell/legacy-host.js',
  './ui/shell/log-sheet.js',
  './ui/shell/palette.js',
  './ui/shell/settings.js',
  './ui/shell/sw-update.js',
  './ui/state.js',
  './ui/store.js',
  './ui/strings.js',
  './ui/styles.css',
  './ui/tokens.css',
  './ui/undo-button.js',
  './ui/workspace-actions.js',
  './vendor/preact/standalone.module.js'
];
// <GENERATED:END>
self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(
    caches.open(VERSION).then(c => c.addAll(SHELL).catch(() => {}))
  );
});
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' })
      .then(res => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then(c => c.put(e.request, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});

self.addEventListener('message', e => { if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting(); });
