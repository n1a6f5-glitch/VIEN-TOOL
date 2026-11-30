// VIEN — Minimalist VN Archive & Script Workstation.
import { createStore } from './core/db.js';
import { $, lsSet, toast, copyText, logOut, clearConsole } from './ui/dom.js';
import { ctx, S, ensureWorkspace, registerRoutes, render } from './ui/state.js';
import { openWorkspaceModal } from './ui/modal.js';
import { renderExtract } from './ui/extract.js';
import { renderRepack } from './ui/repack.js';
import { renderArchive } from './ui/archive.js';
import { renderBatch } from './ui/batch.js';
import { renderEditor } from './ui/editor.js';

registerRoutes({
  extract: renderExtract,
  repack: renderRepack,
  archive: renderArchive,
  batch: renderBatch,
  editor: renderEditor
});

const engineSel = $('#engine-sel');
if (engineSel) {
  engineSel.value = S.engine;
  engineSel.onchange = () => {
    S.engine = engineSel.value;
    lsSet('vien.engine', S.engine);
    logOut(`Engine filter set to: ${S.engine}`);
  };
}

const langSel = $('#lang-sel');
if (langSel) {
  langSel.value = S.lang;
  langSel.onchange = async () => {
    S.lang = langSel.value;
    lsSet('vien.lang', S.lang);
    if (ctx.proj) {
      ctx.proj.settings.promptLang = S.lang === 'en' ? 'en' : 'id';
      ctx.proj.settings.qcPromptLang = S.lang === 'en' ? 'en' : 'id';
      await ctx.store.put('projects', ctx.proj);
    }
    logOut(`Target language set to: ${S.lang}`);
    await render();
  };
}

$('#ws-btn').onclick = () => openWorkspaceModal();
$('#con-copy').onclick = () => copyText($('#console-body').textContent || '', 'Output copied');
$('#con-clear').onclick = () => clearConsole();

(async () => {
  ctx.store = await createStore('vien');
  try {
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
  } catch (e) { /* ignore */ }

  if ('serviceWorker' in navigator) {
    const hadController = !!navigator.serviceWorker.controller;
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !reloading) { reloading = true; location.reload(); }
    });
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(reg => {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') reg.update().catch(() => {});
      });
      ctx.swReg = reg;
      const offer = w => {
        const btn = $('#upd');
        btn.hidden = false;
        btn.textContent = 'Update';
        btn.onclick = () => {
          btn.disabled = true;
          btn.textContent = 'Reloading...';
          try { w.postMessage('SKIP_WAITING'); } catch (e) { /* ignore */ }
          setTimeout(() => { if (!reloading) { reloading = true; location.reload(); } }, 600);
        };
      };
      if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        if (w) w.addEventListener('statechange', () => {
          if (w.state === 'installed' && navigator.serviceWorker.controller) {
            toast('Update available — click Update in sidebar');
            offer(w);
          }
        });
      });
    }).catch(() => {});
  }

  await ensureWorkspace();
  logOut('VIEN v3.0.0 ready (Web Worker + IndexedDB).');
  await render();
})();
