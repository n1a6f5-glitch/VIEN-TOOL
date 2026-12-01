// VIEN — Minimalist VN Script & Archive Localization Workstation.
import { createStore } from './core/db.js';
import { createSnapshotManager, opfsDirProvider } from './core/snapshot.js';
import { VERSION } from './core/version.js';
import { $, lsSet, copyText, logOut, clearConsole } from './ui/dom.js';
import { ctx, S, ensureWorkspace, registerRoutes, render } from './ui/state.js';
import { openWorkspaceModal, openFormatsModal } from './ui/modal.js';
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

const engineSel = $('#engine-sel');
if (engineSel) {
  engineSel.value = S.engine;
  engineSel.onchange = () => {
    S.engine = engineSel.value;
    lsSet('vien.engine', S.engine);
    logOut(`Engine: ${S.engine}`);
  };
}

const langSel = $('#lang-sel');
if (langSel) {
  langSel.value = S.lang;
  langSel.onchange = async () => {
    S.lang = langSel.value === 'en' ? 'en' : 'id';
    lsSet('vien.lang', S.lang);
    if (ctx.proj) {
      ctx.proj.settings.promptLang = S.lang;
      ctx.proj.settings.qcPromptLang = S.lang;
      await ctx.store.put('projects', ctx.proj);
    }
    logOut(`Target language: ${S.lang.toUpperCase()}`);
    await render();
  };
}

$('#fmt-btn').onclick = () => openFormatsModal();
$('#ws-btn').onclick = () => openWorkspaceModal();
$('#log-toggle').onclick = () => {
  const body = $('#console-body');
  if (body) body.hidden = !body.hidden;
};
$('#con-copy').onclick = () => copyText($('#console-body').textContent || '', 'Log copied');
$('#con-clear').onclick = () => clearConsole();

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

  const updBtn = $('#upd-btn');
  let pendingSw = null;
  function showUpdate(sw) {
    pendingSw = sw || pendingSw;
    if (updBtn) updBtn.hidden = false;
  }
  if (updBtn) {
    updBtn.onclick = () => {
      if (pendingSw && pendingSw.state === 'installed') {
        pendingSw.postMessage({ type: 'SKIP_WAITING' });
      }
      location.reload();
    };
  }

  if ('serviceWorker' in navigator) {
    const hadCtrl = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadCtrl) showUpdate(null);
    });
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
      .then(reg => {
        if (reg.waiting && hadCtrl) showUpdate(reg.waiting);
        reg.addEventListener('updatefound', () => {
          const nw = reg.installing;
          if (!nw) return;
          nw.addEventListener('statechange', () => {
            if (nw.state === 'installed' && navigator.serviceWorker.controller) showUpdate(nw);
          });
        });
        reg.update().catch(() => {});
      })
      .catch(() => {});
  }

  await ensureWorkspace();
  logOut(`VIEN v${VERSION} ready.`);
  await render();
})();
