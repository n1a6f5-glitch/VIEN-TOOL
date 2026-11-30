// ui/extract.js – Clean Extract Script tool (no cluttered boxes, TRex-style flat inputs).
import * as P from '../core/project.js';
import { detectArchive, getArchiveAcceptExts } from '../core/archives/index.js';
import { createArchiveSource } from '../core/io/source.js';
import { h, toast, toastError, copyText, download, withBusy, createProgressBox, collectDroppedItems, logOut, lsSet } from './dom.js';
import { ctx, S, getEnginePrefs, markQcDirty, render, renderNav, resolveScopeFids } from './state.js';
import { confirmModal, openLogModal } from './modal.js';

const SCRIPT_EXT_RE = /\.(ks|txt|ast|scn|json)$/i;

function stripTopFolder(p) {
  const s = String(p || '').replace(/\\/g, '/');
  const i = s.indexOf('/');
  return i >= 0 ? s.slice(i + 1) : s;
}

export async function renderExtract(v) {
  const files = await P.listFiles(ctx.store, ctx.proj.id);
  const progHolder = h('div');

  const pathInp = h('input', {
    class: 'inp grow',
    readOnly: true,
    placeholder: 'Pilih atau drag folder / file script (.ast, .scn, .ks, .pfs, .xp3) ke sini...',
    value: files.length ? `${files.length} file dimuat (${ctx.proj.stats ? ctx.proj.stats.total : 0} baris)` : ''
  });

  async function importItems(items, isFolder = false) {
    if (!items.length) return;
    if (!isFolder && items.length === 1 && /\.(pfs(?:\.\d+)?|xp3)$/i.test(items[0].name)) {
      const f = items[0].file || items[0];
      const src = createArchiveSource(f instanceof Blob ? f : new Uint8Array(await f.arrayBuffer()), items[0].name);
      const handler = await detectArchive(src);
      if (handler) {
        logOut(`Membuka arsip ${handler.label}: ${items[0].name}...`);
        const info = await handler.inspect(src);
        const scriptEntries = info.entries.filter(e => SCRIPT_EXT_RE.test(e.path));
        if (!scriptEntries.length) {
          logOut(`Tidak ada file script di dalam ${items[0].name}.`);
          return toast('Tidak ada script di arsip');
        }
        const extracted = [];
        for (const ent of scriptEntries) {
          extracted.push({ name: ent.path.split('/').pop(), path: ent.path, bytes: await handler.extract(src, ent) });
        }
        logOut(`Mengekstrak ${extracted.length} script dari ${items[0].name}...`);
        await runImport(extracted);
        return;
      }
    }
    await runImport(items);
  }

  async function runImport(items) {
    const { txtHint } = getEnginePrefs();
    const pb = createProgressBox('Mengekstrak script');
    progHolder.replaceChildren(pb.box);
    const t0 = performance.now();
    try {
      const sum = await P.importFolderBatch(ctx.store, ctx.proj.id, items, {
        txtHint,
        vntpFilter: false,
        scnLang: S.scnLang,
        astLang: S.astLang,
        onDuplicate: 'update',
        dryRun: false,
        onProgress: p => pb.update(p.index, p.total, p.path)
      });
      markQcDirty();
      ctx.proj = await P.ensureMigrated(ctx.store, ctx.proj.id);
      const ms = (performance.now() - t0).toFixed(0);
      logOut(`Selesai dalam ${ms}ms: +${sum.importedFiles} baru, ${sum.updatedFiles} diperbarui, ${sum.totalEntries} baris (${sum.warnCount} warn, ${sum.errorCount} err).`);
      toast(`${sum.totalEntries} baris dimuat`);
      await render();
    } catch (err) {
      toastError('Extract gagal', err);
      await renderNav();
    }
  }

  const fileInp = h('input', {
    type: 'file',
    multiple: true,
    accept: '.ks,.txt,.ast,.scn,.json,' + getArchiveAcceptExts(),
    hidden: true,
    onchange: () => {
      const list = [...fileInp.files];
      fileInp.value = '';
      if (list.length) importItems(list.map(f => ({ name: f.name, path: f.name, file: f })), false);
    }
  });

  const dirInp = h('input', {
    type: 'file',
    webkitdirectory: true,
    multiple: true,
    hidden: true,
    onchange: () => {
      const list = [...dirInp.files].map(f => ({
        name: f.name,
        path: f.webkitRelativePath ? stripTopFolder(f.webkitRelativePath) : f.name,
        file: f
      }));
      dirInp.value = '';
      if (list.length) importItems(list, true);
    }
  });

  const astLangSel = h('select', {
    class: 'inp',
    onchange: () => { S.astLang = astLangSel.value; lsSet('vien.astLang', S.astLang); }
  },
    h('option', { value: 'ja', selected: S.astLang === 'ja' }, 'AST: Overwrite ja'),
    h('option', { value: 'en', selected: S.astLang === 'en' }, 'AST: Multi-Lang en'),
    h('option', { value: 'id', selected: S.astLang === 'id' }, 'AST: Multi-Lang id')
  );

  const scnLangSel = h('select', {
    class: 'inp',
    onchange: () => { S.scnLang = parseInt(scnLangSel.value, 10) || 0; lsSet('vien.scnLang', String(S.scnLang)); }
  },
    h('option', { value: '0', selected: S.scnLang === 0 }, 'SCN: Slot 0 (JP)'),
    h('option', { value: '1', selected: S.scnLang === 1 }, 'SCN: Slot 1 (EN)'),
    h('option', { value: '2', selected: S.scnLang === 2 }, 'SCN: Slot 2'),
    h('option', { value: '3', selected: S.scnLang === 3 }, 'SCN: Slot 3')
  );

  const taglessChk = h('input', {
    type: 'checkbox',
    checked: S.tagless,
    onchange: () => { S.tagless = taglessChk.checked; lsSet('vien.tagless', S.tagless ? '1' : '0'); }
  });

  const exportTxtBtn = h('button', {
    class: 'btn primary',
    disabled: !files.length,
    onclick: () => withBusy(exportTxtBtn, 'Exporting...', async () => {
      const fids = resolveScopeFids(files);
      const b = await P.exportBatch(ctx.store, ctx.proj.id, {
        fids, status: 'all', from: 1, count: 999999, tagless: S.tagless,
        promptLang: S.lang === 'en' ? 'en' : 'id'
      });
      download(`${ctx.proj.name || 'vien'}-extracted.txt`, b.text, 'text/plain;charset=utf-8');
      logOut(`Exported ${b.count} baris ke .txt.`);
    })
  }, 'Extract (.txt)');

  const copyPromptBtn = h('button', {
    class: 'btn',
    disabled: !files.length,
    onclick: () => withBusy(copyPromptBtn, 'Copying...', async () => {
      const fids = resolveScopeFids(files);
      const b = await P.exportBatch(ctx.store, ctx.proj.id, {
        fids, status: 'todo', from: 1, count: ctx.proj.settings.batchSize || 300, tagless: S.tagless,
        promptLang: S.lang === 'en' ? 'en' : 'id'
      });
      if (!b.count) return toast('Semua baris sudah diterjemahkan');
      await copyText(b.text, `Copied ${b.count} lines + prompt`);
      logOut(`Disalin batch AI: ${b.count} baris (#${b.firstId}–#${b.lastId}).`);
    })
  }, 'Copy AI Batch');

  const reparseBtn = h('button', {
    class: 'btn',
    disabled: !files.length,
    onclick: () => withBusy(reparseBtn, 'Re-parsing...', async () => {
      const pb = createProgressBox('Re-parsing');
      progHolder.replaceChildren(pb.box);
      const r = await P.reparseStoredFiles(ctx.store, ctx.proj.id, {
        scnLang: S.scnLang, astLang: S.astLang,
        onProgress: p => pb.update(p.index, p.total, p.name)
      });
      markQcDirty();
      ctx.proj = await P.ensureMigrated(ctx.store, ctx.proj.id);
      logOut(`Re-parse ${r.updatedFiles} file (+${r.addedLines} baris baru, ${r.keptLines} TL dipertahankan).`);
      await render();
    })
  }, 'Re-parse');

  const clearBtn = h('button', {
    class: 'btn danger',
    disabled: !files.length,
    onclick: async () => {
      const ok = await confirmModal({
        title: 'Hapus Semua File',
        message: `Hapus ${files.length} file script dan terjemahannya dari workspace?`,
        confirmLabel: 'Hapus',
        danger: true
      });
      if (!ok) return;
      await withBusy(clearBtn, 'Menghapus...', async () => {
        await P.removeAllFiles(ctx.store, ctx.proj.id);
        markQcDirty();
        ctx.proj = await P.ensureMigrated(ctx.store, ctx.proj.id);
        logOut(`Semua ${files.length} file dihapus.`);
        await render();
      });
    }
  }, 'Clear');

  const dropZone = h('div', {
    class: 'form-stack',
    ondragover: e => { e.preventDefault(); pathInp.style.borderColor = '#fafafa'; },
    ondragleave: () => { pathInp.style.borderColor = ''; },
    ondrop: async e => {
      e.preventDefault();
      pathInp.style.borderColor = '';
      const { items, isFolder } = await collectDroppedItems(e.dataTransfer);
      await importItems(items, isFolder);
    }
  },
    h('div', { class: 'field-group' },
      h('label', { class: 'field-label' }, 'Folder / File Script atau Arsip (.ast, .scn, .ks, .pfs, .xp3)'),
      h('div', { class: 'input-row' },
        pathInp,
        h('button', { class: 'btn', onclick: () => fileInp.click() }, 'File'),
        h('button', { class: 'btn', onclick: () => dirInp.click() }, 'Folder'),
        fileInp, dirInp
      )
    ),
    h('div', { class: 'check-row' },
      astLangSel,
      scnLangSel,
      h('label', { class: 'chk' }, taglessChk, 'Strip edge <T#> tags untuk AI')
    ),
    h('div', { class: 'btn-row' }, exportTxtBtn, copyPromptBtn, reparseBtn, clearBtn),
    progHolder
  );

  v.append(dropZone);

  if (files.length) {
    const tbody = h('tbody', {}, ...files.map(f => {
      const s = f.stats || { total: f.entryCount || 0, done: 0 };
      const st = f.logStatus === 'error' ? 'error' : f.logStatus === 'warn' ? 'warn' : 'ok';
      return h('tr', {},
        h('td', { class: 'mono' }, h('span', { class: 'dot ' + st }), f.path || f.name),
        h('td', {}, h('span', { class: 'badge' }, f.kind), f.meta && f.meta.strategy ? ' ' + f.meta.strategy : ''),
        h('td', { class: 'mono' }, `${s.done}/${f.entryCount}`),
        h('td', { style: 'text-align:right;white-space:nowrap' },
          h('button', { class: 'btn sm', onclick: async () => openLogModal(await ctx.store.get('files', f.id) || f, false) }, 'Log'),
          ' ',
          h('button', { class: 'btn sm danger', onclick: async () => {
            await P.removeFile(ctx.store, f.id);
            markQcDirty();
            ctx.proj = await P.ensureMigrated(ctx.store, ctx.proj.id);
            logOut(`Dihapus: ${f.path || f.name}.`);
            await render();
          } }, '×')
        )
      );
    }));
    v.append(
      h('div', { class: 'tbl-wrap', style: 'margin-top:16px;max-width:980px' },
        h('table', {},
          h('thead', {}, h('tr', {}, h('th', {}, 'File'), h('th', {}, 'Format'), h('th', {}, 'Translated'), h('th', { style: 'text-align:right' }, 'Action'))),
          tbody
        )
      )
    );
  }
}
