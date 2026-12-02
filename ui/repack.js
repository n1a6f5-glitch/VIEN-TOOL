// ui/repack.js – Clean Repack view: build final scripts (.zip) or pack archive with universal wrap/quote options.
import * as P from '../core/project.js';
import { zip } from '../core/zip.js';
import { ARCHIVE_PACK_TARGETS, packByTargetId } from '../core/archives/index.js';
import { h, toast, toastError, download, withBusy, createProgressBox, logOut } from './dom.js';
import { ctx, S, getEnginePrefs, markQcDirty, render, refreshStats } from './state.js';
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
    class: 'inp grow', readOnly: true,
    placeholder: 'Pilih atau drag folder / file script sumber...',
    value: files.length ? `${files.length} file siap di proyek` : ''
  });

  async function loadSourceFiles(items) {
    if (!items.length) return;
    const { txtHint } = getEnginePrefs();
    const pb = createProgressBox('Memuat script');
    progHolder.replaceChildren(pb.box);
    const sum = await P.importFolderBatch(ctx.store, p.id, items, {
      txtHint, scnLang: S.scnLang, astLang: S.astLang, onDuplicate: 'update',
      onProgress: pr => pb.update(pr.index, pr.total, pr.path)
    });
    markQcDirty();
    ctx.proj = await P.ensureMigrated(ctx.store, p.id);
    logOut(`Memuat ${sum.totalEntries} baris dari ${items.length} file.`);
    if (sum.updatedFiles) {
      const line = P.formatReimportSummary(sum.reimport);
      logOut(`Impor ulang: ${line}.`);
      toast(line);
    }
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

  const qmSel = h('select', {
    class: 'inp',
    onchange: async () => { p.settings.quoteMode = qmSel.value; await ctx.store.put('projects', p); }
  },
    h('option', { value: 'keep', selected: (s.quoteMode || 'keep') === 'keep' }, 'Kutip: pertahankan 「」/『』'),
    h('option', { value: 'ascii', selected: s.quoteMode === 'ascii' }, 'Kutip: ASCII "..."'),
    h('option', { value: 'curly', selected: s.quoteMode === 'curly' }, 'Kutip: lengkung “...”')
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
    h('option', { value: 'auto', selected: (s.wrapSep || 'auto') === 'auto' }, 'Pemisah wrap: otomatis'),
    h('option', { value: 'rt2', selected: s.wrapSep === 'rt2' }, 'Pemisah wrap: {"rt2"}'),
    h('option', { value: '[r]', selected: s.wrapSep === '[r]' }, 'Pemisah wrap: [r]'),
    h('option', { value: 'lit-n', selected: s.wrapSep === 'lit-n' }, 'Pemisah wrap: \\n'),
    h('option', { value: 'crlf', selected: s.wrapSep === 'crlf' }, 'Pemisah wrap: CRLF')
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

  const repackZipBtn = h('button', {
    'data-testid': 'repack-zip',
    class: 'btn primary', disabled: !files.length,
    onclick: () => withBusy('Membuat ZIP repack…', async progress => {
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
        progress({ done: i + 1, total: targetFiles.length, label: 'file' });
        const r = await P.repackFile(ctx.store, f.id, repackOpts());
        if (r.verifyOk === false) failVerify++;
        out.push({ name: f.path || f.name, data: r.bytes });
      }
      download(`${p.name || 'vien'}-repacked.zip`, zip(out), 'application/zip');
      const ms = (performance.now() - t0).toFixed(0);
      logOut(`Repack ${out.length} file selesai (${ms}ms)` + (failVerify ? ` · ${failVerify} peringatan` : ' · Verifikasi OK.'));
      await refreshStats();
    })
  }, 'Repack (.zip)');

  const packTargetSel = h('select', { class: 'inp' },
    ...ARCHIVE_PACK_TARGETS.map(t => h('option', { value: t.id }, `Pack ke ${t.label}`))
  );

  const repackArcBtn = h('button', {
    class: 'btn', disabled: !files.length,
    onclick: () => withBusy('Repack dan pack arsip…', async progress => {
      const targetFiles = S.onlyTranslatedZip ? files.filter(f => f.stats && f.stats.done > 0) : files;
      if (!targetFiles.length) return toast('Belum ada file terjemahan');
      const pb = createProgressBox('Repack & Pack');
      progHolder.replaceChildren(pb.box);
      const entries = [];
      for (let i = 0; i < targetFiles.length; i++) {
        const f = targetFiles[i];
        pb.update(i + 1, targetFiles.length, f.path || f.name);
        progress({ done: i + 1, total: targetFiles.length, label: 'file' });
        const r = await P.repackFile(ctx.store, f.id, repackOpts());
        entries.push({ path: f.path || f.name, bytes: r.bytes });
      }
      const res = await packByTargetId(packTargetSel.value, entries, {
        onProgress: pr => {
          pb.update(pr.index, pr.total, pr.path);
          progress({ done: pr.index, total: pr.total, label: 'entri' });
        }
      });
      download(res.defaultName, res.bytes);
      logOut(`${entries.length} file di-pack ke ${res.defaultName} (${(res.bytes.length / 1024).toFixed(1)} KB).`);
      await refreshStats();
    })
  }, 'Repack & Pack');

  v.append(
    h('div', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('span', {}, 'Keluaran repack'), files.length ? h('span', { class: 'badge ok' }, `${files.length} file`) : null),
      h('div', { class: 'panel-body' },
        h('div', { class: 'input-row' },
          srcPathInp,
          h('button', { class: 'btn', onclick: () => srcFileInp.click() }, 'File'),
          h('button', { class: 'btn', onclick: () => srcDirInp.click() }, 'Folder'),
          srcFileInp, srcDirInp
        ),
        h('div', { class: 'check-row' },
          qmSel,
          h('label', { class: 'chk' }, 'Lebar wrap:', wrapInp),
          wrapSepSel,
          h('label', { class: 'chk' }, onlyTransChk, 'Hanya file terjemahan')
        ),
        h('div', { class: 'btn-row' }, repackZipBtn, packTargetSel, repackArcBtn),
        progHolder
      )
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
          h('button', { class: 'btn sm primary', 'data-testid': 'repack-file', onclick: async () => {
            try {
              const r = await P.repackFile(ctx.store, f.id, repackOpts());
              download(r.name, r.bytes);
              logOut(`Repack ${r.name} selesai (${r.translated} baris).`);
              await render();
            } catch (err) { toastError('Repack gagal', err); }
          } }, 'Repack')
        )
      );
    }));
    v.append(
      h('div', { class: 'tbl-wrap' },
        h('table', {},
          h('thead', {}, h('tr', {}, h('th', {}, 'File'), h('th', {}, 'Format'), h('th', {}, 'Diterjemahkan'), h('th', { style: 'text-align:right' }, 'Aksi'))),
          tbody
        )
      )
    );
  }
}
