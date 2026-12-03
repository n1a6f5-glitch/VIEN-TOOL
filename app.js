// VIEN — Minimalist VN Script & Archive Localization Workstation.
import { createStore } from './core/db.js';
import { createSnapshotManager, opfsDirProvider } from './core/snapshot.js';
import { VERSION } from './core/version.js';
import { listFiles } from './core/project.js';
import { html, render as mount } from './ui/components/preact.js';
import { subscribeToasts } from './ui/components/toast.js';
import { lsGet, lsSet, logOut } from './ui/dom.js';
import { ctx, ensureWorkspace, registerRoutes } from './ui/state.js';
import { appStore } from './ui/store.js';
import { initialRoute, navigate, parseHash } from './ui/router.js';
import { initSwUpdates } from './ui/shell/sw-update.js';
import { applyDisplayPrefs } from './ui/shell/display.js';
import { App } from './ui/shell/app.js';
import { initAutosave, recoverDrafts } from './ui/editor/autosave.js';
import { renderExtract } from './ui/extract.js';
import { renderTranslate } from './ui/batch.js';
import { renderRepack } from './ui/repack.js';
import { renderArchive } from './ui/archive.js';

registerRoutes({
  extract: renderExtract,
  translate: renderTranslate,
  repack: renderRepack,
  archive: renderArchive
});

// Theme, density and script size apply before anything is drawn, so the page never flashes the default.
applyDisplayPrefs();

// The toast queue lives in the app store; the shell shows it in #toast.
subscribeToasts(list => appStore.set({ toasts: list }));

// Persistent notice for IndexedDB conflicts with other tabs; null removes it.
function dbBanner(text) {
  let el = document.getElementById('db-banner');
  if (text == null) { if (el) el.remove(); return; }
  if (!el) {
    el = document.createElement('div');
    el.id = 'db-banner';
    el.setAttribute('role', 'alert');
    document.body.prepend(el);
  }
  el.textContent = text;
}

(async () => {
  ctx.store = await createStore('vien', {
    onBlocked: () => dbBanner('Tutup tab VIEN yang lain, lalu muat ulang.'),
    onVersionChange: () => dbBanner('VIEN diperbarui di tab lain. Muat ulang halaman ini.')
  });
  // The open (and any upgrade it waited for) has finished, so a "blocked" notice is stale now.
  dbBanner(null);
  ctx.snapshots = createSnapshotManager(opfsDirProvider);
  try {
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
  } catch (e) { /* ignore */ }

  initSwUpdates();

  await ensureWorkspace();
  logOut(`VIEN v${VERSION} siap.`);
  initAutosave();
  // Before anything is drawn, so no screen shows the text without it. The journal is kept on failure.
  await recoverDrafts().catch(err => logOut(`[ERR] ${err && err.message ? err.message : String(err)}`));
  if (!parseHash(location.hash)) {
    const hasFiles = (await listFiles(ctx.store, ctx.proj.id)).length > 0;
    navigate(initialRoute(location.hash, { get: lsGet, set: lsSet }, { hasFiles }), { replace: true });
  }
  mount(html`<${App} />`, document.getElementById('root'));
})();
