// VIEN — Minimalist VN Archive & Script Workstation.
import { createStore } from './core/db.js';
import { $, lsSet, copyText, logOut, clearConsole } from './ui/dom.js';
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
    logOut(`Engine: ${S.engine}`);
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
    logOut(`Bahasa: ${S.lang}`);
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
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
      .then(reg => reg.update().catch(() => {}))
      .catch(() => {});
  }

  await ensureWorkspace();
  logOut('VIEN v3.1.0 ready.');
  await render();
})();
