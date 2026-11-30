// ui/repack.js – Insert / Repack tool: ALWAYS renders full form directly (load source scripts or use workspace, paste/load TL, repack).
import * as P from '../core/project.js';
import { zip } from '../core/zip.js';
import { ARCHIVE_PACK_TARGETS, packByTargetId } from '../core/archives/index.js';
import { h, toast, toastError, download, withBusy, createProgressBox, logOut } from './dom.js';
import { ctx, S, getEnginePrefs, markQcDirty, render, renderNav } from './state.js';
import { openLogModal } from './modal.js';

function stripTopFolder(p) {
  const s = String(p || '').replace(/\\/g, '/');
  const i = s.indexOf('/');
  return i >= 0 ? s.slice(i + 1) : s;
}

export async function renderRepack(v) {
  const files = await P.listFiles(ctx.store, ctx.proj.id);
  const p = ctx.proj;
  const s = p.settings || {};
  const progHolder = h('div');

  const srcPathInp = h('input', {
    class: 'inp grow',
    readOnly: true,
    placeholder: 'Pilih atau drag folder / file script sumber...',
    value: files.length ? `${files.length} file siap di workspace` : ''
  });

  async function loadSourceFiles(items) {
    if (!items.length) return;
    const { txtHint } = getEnginePrefs();
    const pb = createProgressBox('Memuat script sumber');
    progHolder.replaceChildren(pb.box);
    const sum = await P.importFolderBatch(ctx.store, p.id, items, {
      txtHint,
      scnLang: S.scnLang,
      astLang: S.astLang,
      onDuplicate: 'update',
      onProgress: pr => pb.update(pr.index, pr.total, pr.path)
    });
    markQcDirty();
    ctx.proj = await P.ensureMigrated(ctx.store, p.id);
    logOut(`Memuat ${sum.totalEntries} baris dari ${items.length} file.`);
    await render();
  }

  const srcFileInp = h('input', {
    type: 'file', multiple: true, accept: '.ks,.txt,.ast,.scn,.json', hidden: true,
    onchange: () => {
      const list = [...srcFileInp.files]; srcFileInp.value = '';
      if (list.length) loadSourceFiles(list.map(f => ({ name: f.name, path: f.name, file: f })));
    }
  });
  const srcDirInp = h('input', {
    type: 'file', webkitdirectory: true, multiple: true, hidden: true,
    onchange: () => {
      const list = [...srcDirInp.files].map(f => ({ name: f.name, path: f.webkitRelativePath ? stripTopFolder(f.webkitRelativePath) : f.name, file: f }));
      srcDirInp.value = '';
      if (list.length) loadSourceFiles(list);
    }
  });

  const pasteArea = h('textarea', {
    class: 'inp',
    rows: 4,
    placeholder: 'Tempel hasil terjemahan AI di sini (000001. ...) atau biarkan kosong jika sudah diterapkan di Batch / Editor...'
  });

  const txtLoadInp = h('input', {
    type: 'file', accept: '.txt', hidden: true,
    onchange: async () => {
      const f = txtLoadInp.files[0]; txtLoadInp.value = '';
      if (!f) return;
      pasteArea.value = await f.text();
      toast(`Memuat ${f.name}`);
    }
  });

  const qmSel = h('select', {
    class: 'inp',
    onchange: async () => { p.settings.quoteMode = qmSel.value; await ctx.store.put('projects', p); }
  },
    h('option', { value: 'keep', selected: (s.quoteMode || 'keep') === 'keep' }, 'Quotes: Keep 「」/『』'),
    h('option', { value: 'ascii', selected: s.quoteMode === 'ascii' }, 'Quotes: ASCII "..."'),
    h('option', { value: 'curly', selected: s.quoteMode === 'curly' }, 'Quotes: Curly “...”')
  );

  const wrapInp = h('input', {
    type: 'number', class: 'inp', style: 'width:84px', min: 0, max: 200,
    value: s.wrapWidth || 0,
    onchange: async () => { p.settings.wrapWidth = Math.max(0, parseInt(wrapInp.value, 10) || 0); await ctx.store.put('projects', p); }
  });

  const wrapSepSel = h('select', {
    class: 'inp',
    onchange: async () => { p.settings.wrapSep = wrapSepSel.value; await ctx.store.put('projects', p); }
  },
    h('option', { value: 'auto', selected: (s.wrapSep || 'auto') === 'auto' }, 'Wrap: Auto'),
    h('option', { value: 'rt2', selected: s.wrapSep === 'rt2' }, 'Wrap: {"rt2"} (.ast)'),
    h('option', { value: '[r]', selected: s.wrapSep === '[r]' }, 'Wrap: [r] (.ks)'),
    h('option', { value: 'lit-n', selected: s.wrapSep === 'lit-n' }, 'Wrap: \\n (.scn)')
  );

  const onlyTransChk = h('input', {
    type: 'checkbox', checked: S.onlyTranslatedZip,
    onchange: () => { S.onlyTranslatedZip = onlyTransChk.checked; }
  });

  function repackOpts() {
    return {
      wrapWidth: p.settings.wrapWidth || 0,
      wrapSep: p.settings.wrapSep || 'auto',
      scnLang: S.scnLang,
      astLang: S.astLang
    };
  }

  async function applyInlinePasteIfAny() {
    const raw = pasteArea.value.trim();
    if (!raw) return;
    const res = await P.applyBatch(ctx.store, p.id, raw);
    pasteArea.value = '';
    markQcDirty();
    ctx.proj = await P.ensureMigrated(ctx.store, p.id);
    logOut(`Diterapkan ${res.applied} baris dari input teks (${res.unreadable.length} tidak terbaca).`);
  }

  const repackZipBtn = h('button', {
    class: 'btn primary',
    disabled: !files.length,
    onclick: () => withBusy(repackZipBtn, 'Repacking...', async () => {
      await applyInlinePasteIfAny();
      const targetFiles = S.onlyTranslatedZip ? files.filter(f => f.stats && f.stats.done > 0) : files;
      if (!targetFiles.length) return toast('Belum ada file terjemahan');
      const pb = createProgressBox('Repacking');
      progHolder.replaceChildren(pb.box);
      const t0 = performance.now();
      const out = [];
      let failVerify = 0;
      for (let i = 0; i < targetFiles.length; i++) {
        const f = targetFiles[i];
        pb.update(i + 1, targetFiles.length, f.path || f.name);
        const r = await P.repackFile(ctx.store, f.id, repackOpts());
        if (r.verifyOk === false) failVerify++;
        out.push({ name: f.path || f.name, data: r.bytes });
      }
      download(`${p.name || 'vien'}-repacked.zip`, zip(out), 'application/zip');
      const ms = (performance.now() - t0).toFixed(0);
      logOut(`Repack ${out.length} file selesai (${ms}ms)` + (failVerify ? ` · ${failVerify} verify warning` : ' · Verified OK.'));
      await renderNav();
    })
  }, 'Repack (.zip)');

  const packTargetSel = h('select', { class: 'inp' },
    ...ARCHIVE_PACK_TARGETS.map(t => h('option', { value: t.id }, `Pack ke ${t.label}`))
  );

  const repackArcBtn = h('button', {
    class: 'btn',
    disabled: !files.length,
    onclick: () => withBusy(repackArcBtn, 'Packing...', async () => {
      await applyInlinePasteIfAny();
      const targetFiles = S.onlyTranslatedZip ? files.filter(f => f.stats && f.stats.done > 0) : files;
      if (!targetFiles.length) return toast('Belum ada file terjemahan');
      const pb = createProgressBox('Repack & Pack Archive');
      progHolder.replaceChildren(pb.box);
      const entries = [];
      for (let i = 0; i < targetFiles.length; i++) {
        const f = targetFiles[i];
        pb.update(i + 1, targetFiles.length, f.path || f.name);
        const r = await P.repackFile(ctx.store, f.id, repackOpts());
        entries.push({ path: f.path || f.name, bytes: r.bytes });
      }
      const res = await packByTargetId(packTargetSel.value, entries, { onProgress: pr => pb.update(pr.index, pr.total, pr.path) });
      download(res.defaultName, res.bytes);
      logOut(`Packed ${entries.length} file ke ${res.defaultName} (${(res.bytes.length / 1024).toFixed(1)} KB).`);
      await renderNav();
    })
  }, 'Repack & Pack Archive');

  v.append(
    h('div', { class: 'form-stack' },
      h('div', { class: 'field-group' },
        h('label', { class: 'field-label' }, 'Script Sumber'),
        h('div', { class: 'input-row' },
          srcPathInp,
          h('button', { class: 'btn', onclick: () => srcFileInp.click() }, 'File'),
          h('button', { class: 'btn', onclick: () => srcDirInp.click() }, 'Folder'),
          srcFileInp, srcDirInp
        )
      ),
      h('div', { class: 'field-group' },
        h('div', { style: 'display:flex;justify-content:space-between;align-items:center' },
          h('label', { class: 'field-label' }, 'Hasil Terjemahan AI / Batch', h('span', { class: 'opt' }, 'opsional')),
          h('button', { class: 'btn sm', onclick: () => txtLoadInp.click() }, 'Load .txt'),
          txtLoadInp
        ),
        pasteArea
      ),
      h('div', { class: 'check-row' },
        qmSel,
        h('label', { class: 'chk' }, 'Wrap Width:', wrapInp),
        wrapSepSel,
        h('label', { class: 'chk' }, onlyTransChk, 'Hanya file terjemahan')
      ),
      h('div', { class: 'btn-row' }, repackZipBtn, packTargetSel, repackArcBtn),
      progHolder
    )
  );

  if (files.length) {
    const tbody = h('tbody', {}, ...files.map(f => {
      const st = f.stats || { total: f.entryCount || 0, done: 0 };
      const dot = f.exportStatus === 'error' ? 'error' : f.exportStatus === 'warn' ? 'warn' : 'ok';
      return h('tr', {},
        h('td', { class: 'mono' }, h('span', { class: 'dot ' + dot }), f.path || f.name),
        h('td', {}, h('span', { class: 'badge' }, f.kind)),
        h('td', { class: 'mono' }, `${st.done}/${f.entryCount}`),
        h('td', { style: 'text-align:right;white-space:nowrap' },
          h('button', { class: 'btn sm', onclick: async () => openLogModal(await ctx.store.get('files', f.id) || f, true) }, 'Log'),
          ' ',
          h('button', { class: 'btn sm primary', onclick: async () => {
            try {
              await applyInlinePasteIfAny();
              const r = await P.repackFile(ctx.store, f.id, repackOpts());
              download(r.name, r.bytes);
              logOut(`Repacked ${r.name} (${r.translated} baris, verify=${r.verifyOk !== false ? 'OK' : 'WARN'}).`);
              await render();
            } catch (err) { toastError('Repack gagal', err); }
          } }, 'Repack')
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
