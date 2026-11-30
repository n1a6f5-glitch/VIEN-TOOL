// ui/repack.js – Insert / Repack tool: apply AI output, restore quotes/wrap, verify & export scripts or pack archive.
import * as P from '../core/project.js';
import { zip } from '../core/zip.js';
import { ARCHIVE_PACK_TARGETS, packByTargetId } from '../core/archives/index.js';
import { h, toast, toastError, download, withBusy, createProgressBox, logOut } from './dom.js';
import { ctx, S, markQcDirty, render, renderNav } from './state.js';
import { openLogModal } from './modal.js';

export async function renderRepack(v) {
  const files = await P.listFiles(ctx.store, ctx.proj.id);
  const p = ctx.proj;
  const s = p.settings || {};

  if (!files.length) {
    v.append(
      h('p', { class: 'section-desc' }, 'No scripts loaded in workspace yet. Open Extract Script first to load your source .ast, .scn, .ks, .txt, or .json files.'),
      h('button', { class: 'btn primary', onclick: () => { S.tool = 'extract'; render(); } }, 'Go to Extract Script')
    );
    return;
  }

  const pasteArea = h('textarea', {
    class: 'inp',
    rows: 4,
    placeholder: 'Optional: paste translated AI batch here (000001. ...) to apply right before repacking...'
  });

  const qmSel = h('select', {
    class: 'inp',
    onchange: async () => { p.settings.quoteMode = qmSel.value; await ctx.store.put('projects', p); }
  },
    h('option', { value: 'keep', selected: (s.quoteMode || 'keep') === 'keep' }, 'Quotes: Keep 「」/『』 (auto-restore)'),
    h('option', { value: 'ascii', selected: s.quoteMode === 'ascii' }, 'Quotes: ASCII "..." / \'...\''),
    h('option', { value: 'curly', selected: s.quoteMode === 'curly' }, 'Quotes: Curly “...” / ‘...’')
  );

  const wrapInp = h('input', {
    type: 'number',
    class: 'inp',
    style: 'width:92px',
    min: 0,
    max: 200,
    value: s.wrapWidth || 0,
    title: 'Max characters per line before wrapping (0 = off)',
    onchange: async () => { p.settings.wrapWidth = Math.max(0, parseInt(wrapInp.value, 10) || 0); await ctx.store.put('projects', p); }
  });

  const wrapSepSel = h('select', {
    class: 'inp',
    onchange: async () => { p.settings.wrapSep = wrapSepSel.value; await ctx.store.put('projects', p); }
  },
    h('option', { value: 'auto', selected: (s.wrapSep || 'auto') === 'auto' }, 'Wrap Sep: Auto'),
    h('option', { value: 'rt2', selected: s.wrapSep === 'rt2' }, 'Wrap Sep: {"rt2"} (.ast)'),
    h('option', { value: '[r]', selected: s.wrapSep === '[r]' }, 'Wrap Sep: [r] (.ks)'),
    h('option', { value: 'lit-n', selected: s.wrapSep === 'lit-n' }, 'Wrap Sep: \\n (.scn)'),
    h('option', { value: 'crlf', selected: s.wrapSep === 'crlf' }, 'Wrap Sep: CRLF')
  );

  const onlyTransChk = h('input', {
    type: 'checkbox',
    checked: S.onlyTranslatedZip,
    onchange: () => { S.onlyTranslatedZip = onlyTransChk.checked; }
  });

  const progHolder = h('div');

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
    logOut(`Applied inline batch: ${res.applied} lines updated (${res.unreadable.length} unreadable).`);
  }

  const repackZipBtn = h('button', {
    class: 'btn primary',
    onclick: () => withBusy(repackZipBtn, 'Repacking...', async () => {
      await applyInlinePasteIfAny();
      const targetFiles = S.onlyTranslatedZip ? files.filter(f => f.stats && f.stats.done > 0) : files;
      if (!targetFiles.length) return toast('No translated files to repack');
      const pb = createProgressBox('Repacking scripts');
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
      const z = zip(out);
      download(`${p.name || 'vien'}-repacked.zip`, z, 'application/zip');
      const ms = (performance.now() - t0).toFixed(0);
      logOut(`Repacked ${out.length} files to ZIP in ${ms}ms` + (failVerify ? ` (${failVerify} verify warnings — check file logs!)` : ' (all verified OK).'));
      await renderNav();
    })
  }, 'Repack All (.zip)');

  const packTargetSel = h('select', { class: 'inp' },
    ...ARCHIVE_PACK_TARGETS.map(t => h('option', { value: t.id }, `Pack to ${t.label}`))
  );

  const repackArcBtn = h('button', {
    class: 'btn',
    onclick: () => withBusy(repackArcBtn, 'Packing...', async () => {
      await applyInlinePasteIfAny();
      const targetFiles = S.onlyTranslatedZip ? files.filter(f => f.stats && f.stats.done > 0) : files;
      if (!targetFiles.length) return toast('No translated files to pack');
      const pb = createProgressBox('Repacking & packing archive');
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
      logOut(`Packed ${entries.length} repacked scripts into ${res.defaultName} (${(res.bytes.length / 1024).toFixed(1)} KB).`);
      await renderNav();
    })
  }, 'Repack & Pack Archive');

  const stack = h('div', { class: 'form-stack' },
    h('div', { class: 'field-group' },
      h('label', { class: 'field-label' }, 'Quick Apply AI Batch', h('span', { class: 'opt' }, 'optional')),
      pasteArea
    ),
    h('div', { class: 'check-row' },
      qmSel,
      h('label', { class: 'chk' }, 'Wrap Width:', wrapInp),
      wrapSepSel,
      h('label', { class: 'chk' }, onlyTransChk, 'Translated files only')
    ),
    h('div', { class: 'btn-row' },
      repackZipBtn,
      packTargetSel,
      repackArcBtn
    ),
    progHolder
  );
  v.append(stack);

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
            const r = await P.repackFile(ctx.store, f.id, repackOpts());
            download(r.name, r.bytes);
            logOut(`Repacked ${r.name} (${r.translated} lines, verify=${r.verifyOk !== false ? 'OK' : 'WARN'}).`);
            await render();
          } catch (err) { toastError('Repack failed', err); }
        } }, 'Repack')
      )
    );
  }));

  v.append(
    h('div', { class: 'tbl-wrap', style: 'margin-top:16px;max-width:980px' },
      h('table', {},
        h('thead', {}, h('tr', {}, h('th', {}, 'File'), h('th', {}, 'Format'), h('th', {}, 'Translated'), h('th', { style: 'text-align:right' }, 'Actions'))),
        tbody
      )
    )
  );
}
