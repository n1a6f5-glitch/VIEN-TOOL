// ui/extract.js – Clean Extract view: load scripts or archives, parse/re-parse, export raw lines.
import * as P from '../core/project.js';
import { detectArchive, getArchiveAcceptExts } from '../core/archives/index.js';
import { createArchiveSource } from '../core/io/source.js';
import { h, toast, toastError, download, withBusy, createProgressBox, collectDroppedItems, logOut, lsGet, lsSet } from './dom.js';
import { ctx, S, getEnginePrefs, markQcDirty, render, refreshStats, resolveScopeFids } from './state.js';
import { confirmModal, openLogModal } from './modal.js';

const SNAP_TEXT = 'Membuat snapshot pengaman…';

// Options for destructive bulk operations: a safety snapshot is taken first and the overlay shows that phase,
// then returns to the operation's own label. "vien.snapshotRequired" = '1' makes a missing snapshot abort.
function snapshotOpts(progress, label) {
  return {
    snapshots: ctx.snapshots,
    requireSnapshot: lsGet('vien.snapshotRequired') === '1',
    onSnapshot: e => progress({ text: e.phase === 'start' ? SNAP_TEXT : label })
  };
}

function reportSnapshot(res) {
  if (res && !res.ok) logOut(`Peringatan: snapshot pengaman ${res.skipped ? 'dilewati' : 'gagal'} (${res.reason || res.error}); operasi tetap dijalankan.`);
}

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
    placeholder: 'Pilih atau drag folder, file script, atau file arsip ke sini...',
    value: files.length ? `${files.length} file dimuat (${ctx.proj.stats ? ctx.proj.stats.total : 0} baris)` : ''
  });

  // One overlay spans archive inspection, script extraction and the import itself.
  function importItemsBusy(items, isFolder = false) {
    if (!items.length) return undefined;
    return withBusy('Mengimpor file…', progress => importItems(items, isFolder, progress));
  }

  async function importItems(items, isFolder, progress) {
    if (!isFolder && items.length === 1 && /\.(pfs(?:\.\d+)?|xp3)$/i.test(items[0].name)) {
      const f = items[0].file || items[0];
      const src = createArchiveSource(f instanceof Blob ? f : new Uint8Array(await f.arrayBuffer()), items[0].name);
      const handler = await detectArchive(src);
      if (handler) {
        logOut(`Membuka arsip ${handler.label}: ${items[0].name}...`);
        const info = await handler.inspect(src);
        const scriptEntries = info.entries.filter(e => SCRIPT_EXT_RE.test(e.path));
        if (!scriptEntries.length) {
          logOut(`Tidak ada script di dalam ${items[0].name}.`);
          return toast('Tidak ada script di arsip');
        }
        const extracted = [];
        for (let i = 0; i < scriptEntries.length; i++) {
          const ent = scriptEntries[i];
          progress({ done: i + 1, total: scriptEntries.length, label: 'script' });
          extracted.push({ name: ent.path.split('/').pop(), path: ent.path, bytes: await handler.extract(src, ent) });
        }
        logOut(`Mengekstrak ${extracted.length} script dari ${items[0].name}...`);
        await runImport(extracted, progress);
        return;
      }
    }
    await runImport(items, progress);
  }

  async function runImport(items, progress) {
    const { txtHint } = getEnginePrefs();
    const pb = createProgressBox('Mengekstrak');
    progHolder.replaceChildren(pb.box);
    const t0 = performance.now();
    try {
      const sum = await P.importFolderBatch(ctx.store, ctx.proj.id, items, {
        txtHint, vntpFilter: false, scnLang: S.scnLang, astLang: S.astLang,
        onDuplicate: 'update', dryRun: false,
        onProgress: p => {
          pb.update(p.index, p.total, p.path);
          progress({ done: p.index, total: p.total, label: 'file' });
        }
      });
      markQcDirty();
      ctx.proj = await P.ensureMigrated(ctx.store, ctx.proj.id);
      const ms = (performance.now() - t0).toFixed(0);
      logOut(`Ekstrak selesai (${ms}ms): +${sum.importedFiles} baru, ${sum.updatedFiles} diperbarui, ${sum.totalEntries} baris.`);
      if (sum.updatedFiles) {
        const line = P.formatReimportSummary(sum.reimport);
        logOut(`Impor ulang: ${line}.`);
        toast(line);
      } else toast(`${sum.totalEntries} baris dimuat`);
      await render();
    } catch (err) {
      toastError('Ekstrak gagal', err);
      await refreshStats();
    }
  }

  const fileInp = h('input', {
    type: 'file', multiple: true, accept: '.ks,.txt,.ast,.scn,.json,' + getArchiveAcceptExts(), hidden: true, 'data-testid': 'import-file-input',
    onchange: () => {
      const list = [...fileInp.files]; fileInp.value = '';
      if (list.length) importItemsBusy(list.map(f => ({ name: f.name, path: f.name, file: f })), false);
    }
  });

  const dirInp = h('input', {
    type: 'file', webkitdirectory: true, multiple: true, hidden: true,
    onchange: () => {
      const list = [...dirInp.files].map(f => ({
        name: f.name, path: f.webkitRelativePath ? stripTopFolder(f.webkitRelativePath) : f.name, file: f
      }));
      dirInp.value = '';
      if (list.length) importItemsBusy(list, true);
    }
  });

  const astLangSel = h('select', {
    class: 'inp', 'aria-label': 'Bahasa AST saat impor',
    onchange: () => { S.astLang = astLangSel.value; lsSet('vien.astLang', S.astLang); }
  },
    h('option', { value: 'ja', selected: S.astLang === 'ja' }, 'AST: timpa ja'),
    h('option', { value: 'en', selected: S.astLang === 'en' }, 'AST: multi-bahasa en'),
    h('option', { value: 'id', selected: S.astLang === 'id' }, 'AST: multi-bahasa id')
  );

  const scnLangSel = h('select', {
    class: 'inp', 'aria-label': 'Slot bahasa SCN saat impor',
    onchange: () => { S.scnLang = parseInt(scnLangSel.value, 10) || 0; lsSet('vien.scnLang', String(S.scnLang)); }
  },
    h('option', { value: '0', selected: S.scnLang === 0 }, 'SCN: Slot 0'),
    h('option', { value: '1', selected: S.scnLang === 1 }, 'SCN: Slot 1'),
    h('option', { value: '2', selected: S.scnLang === 2 }, 'SCN: Slot 2'),
    h('option', { value: '3', selected: S.scnLang === 3 }, 'SCN: Slot 3')
  );

  const exportTxtBtn = h('button', {
    class: 'btn primary', disabled: !files.length,
    onclick: () => withBusy(exportTxtBtn, 'Mengekspor…', async () => {
      const fids = resolveScopeFids(files);
      const b = await P.exportBatch(ctx.store, ctx.proj.id, {
        fids, onlyStatus: '', from: 1, count: 999999, tagless: S.tagless, promptLang: S.lang
      });
      download(`${ctx.proj.name || 'vien'}-extracted.txt`, b.text, 'text/plain;charset=utf-8');
      logOut(`${b.count} baris diekspor ke .txt.`);
    })
  }, 'Ekspor (.txt)');

  const reparseBtn = h('button', {
    class: 'btn', disabled: !files.length,
    onclick: () => withBusy('Mem-parse ulang semua file…', async progress => {
      const pb = createProgressBox('Mem-parse ulang');
      progHolder.replaceChildren(pb.box);
      const r = await P.reparseStoredFiles(ctx.store, ctx.proj.id, {
        ...snapshotOpts(progress, 'Mem-parse ulang semua file…'),
        scnLang: S.scnLang, astLang: S.astLang,
        onProgress: p => {
          pb.update(p.index, p.total, p.name);
          progress({ done: p.index, total: p.total, label: 'file' });
        }
      });
      reportSnapshot(r.snapshot);
      markQcDirty();
      ctx.proj = await P.ensureMigrated(ctx.store, ctx.proj.id);
      logOut(`Parse ulang ${r.updatedFiles} file (+${r.addedLines} baru, ${r.keptLines} TL aman).`);
      const line = P.formatReimportSummary(r.reimport);
      logOut(`Parse ulang: ${line}.`);
      toast(line);
      await render();
    })
  }, 'Parse ulang');

  const clearBtn = h('button', {
    class: 'btn danger', disabled: !files.length,
    onclick: async () => {
      const ok = await confirmModal({
        title: 'Hapus Semua File',
        message: `Hapus ${files.length} file dan terjemahannya dari proyek?`,
        confirmLabel: 'Hapus',
        danger: true
      });
      if (!ok) return;
      await withBusy('Menghapus semua file…', async progress => {
        const r = await P.removeAllFiles(ctx.store, ctx.proj.id, snapshotOpts(progress, 'Menghapus semua file…'));
        reportSnapshot(r && r.snapshot);
        markQcDirty();
        ctx.proj = await P.ensureMigrated(ctx.store, ctx.proj.id);
        logOut(`Semua ${files.length} file dihapus.`);
        await render();
      });
    }
  }, 'Kosongkan');

  v.append(
    h('div', {
      class: 'panel',
      'data-testid': 'drop-zone',
      ondragover: e => { e.preventDefault(); pathInp.style.borderColor = 'var(--accent)'; },
      ondragleave: () => { pathInp.style.borderColor = ''; },
      ondrop: async e => {
        e.preventDefault(); pathInp.style.borderColor = '';
        const { items, isFolder } = await collectDroppedItems(e.dataTransfer);
        await importItemsBusy(items, isFolder);
      }
    },
      h('div', { class: 'panel-head' }, h('span', {}, 'Sumber'), files.length ? h('span', { class: 'badge ok' }, `${files.length} file`) : null),
      h('div', { class: 'panel-body' },
        h('div', { class: 'input-row' },
          pathInp,
          h('button', { class: 'btn', onclick: () => fileInp.click(), 'data-testid': 'import-file' }, 'File'),
          h('button', { class: 'btn', onclick: () => dirInp.click() }, 'Folder'),
          fileInp, dirInp
        ),
        h('div', { class: 'check-row' }, astLangSel, scnLangSel),
        h('div', { class: 'btn-row' }, exportTxtBtn, reparseBtn, clearBtn),
        progHolder
      )
    )
  );

  if (files.length) {
    const tbody = h('tbody', {}, ...files.map(f => {
      const s = f.stats || { total: f.entryCount || 0, done: 0 };
      const st = f.logStatus === 'error' ? 'error' : f.logStatus === 'warn' ? 'warn' : 'ok';
      return h('tr', {},
        h('td', { class: 'mono' }, h('span', { class: 'dot ' + st }), f.path || f.name),
        h('td', {}, h('span', { class: 'badge' }, f.kind)),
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
      h('div', { class: 'tbl-wrap' },
        h('table', {},
          h('thead', {}, h('tr', {}, h('th', {}, 'File'), h('th', {}, 'Format'), h('th', {}, 'Progres'), h('th', { style: 'text-align:right' }, 'Aksi'))),
          tbody
        )
      )
    );
  }
}
