// ui/batch.js – AI Batch (with Edit Prompt).
import * as P from '../core/project.js';
import { h, toast, toastError, copyText, withBusy, logOut, lsSet } from './dom.js';
import { ctx, S, buildScopeSelect, resolveScopeFids, markDataChanged, render, refreshStats } from './state.js';
import { openPromptModal } from './modal.js';

export async function renderTranslate(v) {
  const files = await P.listFiles(ctx.store, ctx.proj.id);
  const p = ctx.proj;

  let curBatch = null;
  let undoInfo = await P.canUndo(ctx.store, p.id);
  const scopeSel = buildScopeSelect(files, () => { S.batchFrom = null; render(); });
  const fids = resolveScopeFids(files);
  const firstEntry = files.length ? await P.firstEntry(ctx.store, p.id, { fids, status: S.batchStatus || undefined }) : null;
  if (S.batchFrom == null) S.batchFrom = firstEntry ? firstEntry.gid : 1;

  const statusSel = h('select', {
    class: 'inp',
    onchange: async () => {
      S.batchStatus = statusSel.value;
      const fe = files.length ? await P.firstEntry(ctx.store, p.id, { fids, status: S.batchStatus || undefined }) : null;
      S.batchFrom = fe ? fe.gid : 1;
      fromInp.value = S.batchFrom;
    }
  },
    h('option', { value: 'todo', selected: S.batchStatus === 'todo' }, 'Belum diterjemahkan'),
    h('option', { value: '', selected: S.batchStatus === '' }, 'Semua baris')
  );

  const fromInp = h('input', { type: 'number', class: 'inp', style: 'width:86px', min: 1, value: S.batchFrom });
  const sizeInp = h('input', {
    type: 'number', class: 'inp', style: 'width:80px', min: 10, max: 2000,
    value: p.settings.batchSize || 300,
    onchange: async () => { p.settings.batchSize = Math.max(10, parseInt(sizeInp.value, 10) || 300); await ctx.store.put('projects', p); }
  });

  const taglessChk = h('input', {
    type: 'checkbox', checked: S.tagless,
    onchange: () => { S.tagless = taglessChk.checked; lsSet('vien.tagless', S.tagless ? '1' : '0'); }
  });

  const outBox = h('textarea', { class: 'inp', rows: 10, readOnly: true, placeholder: 'Klik Buat & salin untuk membuat batch siap-AI…' });
  const inBox = h('textarea', { class: 'inp', rows: 10, placeholder: 'Tempel hasil terjemahan AI di sini (000001. ...)...' });

  async function buildAndCopy(fromGid) {
    const useCustom = !!(p.settings && p.settings.useCustomPrompt && p.settings.customPrompt && p.settings.customPrompt.trim());
    const b = await P.exportBatch(ctx.store, p.id, {
      fids, onlyStatus: S.batchStatus || '', from: fromGid,
      count: parseInt(sizeInp.value, 10) || 300, tagless: S.tagless,
      promptLang: useCustom ? 'custom' : S.lang,
      customPrompt: useCustom ? p.settings.customPrompt : ''
    });
    curBatch = b;
    if (!b.count) { outBox.value = ''; return toast('Tidak ada baris di rentang ini'); }
    outBox.value = b.text;
    await copyText(b.text, `${b.count} baris disalin (#${b.firstGid}–#${b.lastGid})`);
    logOut(`Batch disalin: ${b.count} baris (#${b.firstGid}–#${b.lastGid}).`);
  }

  const genBtn = h('button', { class: 'btn primary', disabled: !files.length, onclick: () => buildAndCopy(parseInt(fromInp.value, 10) || 1) }, 'Buat & salin');
  const nextBtn = h('button', {
    class: 'btn', disabled: !files.length,
    onclick: async () => {
      const nextFrom = (curBatch && curBatch.lastGid) ? (curBatch.lastGid + 1) : ((parseInt(fromInp.value, 10) || 1) + (parseInt(sizeInp.value, 10) || 300));
      fromInp.value = nextFrom;
      S.batchFrom = nextFrom;
      await buildAndCopy(nextFrom);
    }
  }, 'Berikutnya >>');

  const editPromptBtn = h('button', {
    class: 'btn sm',
    onclick: () => openPromptModal(p, S.lang, () => render())
  }, (p.settings && p.settings.useCustomPrompt) ? 'Ubah prompt (kustom)' : 'Ubah prompt');

  const undoLabel = () => (undoInfo ? `Urungkan: ${undoInfo.label}` : 'Urungkan');
  const undoBtn = h('button', {
    class: 'btn sm', disabled: !undoInfo,
    onclick: async () => {
      await withBusy(undoBtn, 'Mengurungkan…', async () => {
        const n = await P.undoApply(ctx.store, p.id);
        markDataChanged();
        ctx.proj = await P.ensureMigrated(ctx.store, p.id);
        logOut(`Urungkan: ${n} baris dikembalikan.`);
        toast(`${n} baris dikembalikan`);
        await refreshStats();
      });
      // After withBusy: it restores the text and enabled state it saw when it started.
      await refreshUndo();
    }
  }, undoLabel());
  async function refreshUndo() {
    undoInfo = await P.canUndo(ctx.store, p.id);
    undoBtn.textContent = undoLabel();
    undoBtn.disabled = !undoInfo;
  }

  async function runApply(txt, btn) {
    const trimmed = String(txt || '').trim();
    if (!trimmed) return toast('Tempel hasil terjemahan dulu');
    await withBusy(btn, 'Menerapkan…', async () => {
      const r = await P.applyBatch(ctx.store, p.id, trimmed);
      markDataChanged();
      ctx.proj = await P.ensureMigrated(ctx.store, p.id);
      await refreshUndo();
      if (r.applied) inBox.value = '';
      const msg = `${r.applied} baris diterapkan` + (r.fixed ? `, ${r.fixed} diperbaiki otomatis` : '') + (r.flagged ? `, ${r.flagged} ditandai flag` : '') + (r.unreadable.length ? `, ${r.unreadable.length} tidak terbaca` : '');
      logOut(msg + '.');
      toast(msg);
      await refreshStats();
    });
  }

  const pasteApplyBtn = h('button', {
    class: 'btn primary', disabled: !files.length,
    onclick: async () => {
      try {
        if (!navigator.clipboard || !navigator.clipboard.readText) {
          return toast('Browser tidak mendukung baca clipboard otomatis, tempel manual ke kotak');
        }
        const clip = await navigator.clipboard.readText();
        if (!clip || !clip.trim()) return toast('Clipboard kosong');
        inBox.value = clip;
        await runApply(clip, pasteApplyBtn);
      } catch (err) {
        toastError('Gagal baca clipboard (izinkan akses clipboard)', err);
      }
    }
  }, 'Tempel & terapkan');

  const applyBtn = h('button', {
    class: 'btn', disabled: !files.length,
    onclick: () => runApply(inBox.value, applyBtn)
  }, 'Terapkan');

  v.append(
    h('div', { class: 'grid-2' },
      h('div', { class: 'panel' },
        h('div', { class: 'panel-head' }, h('span', {}, 'Ekspor batch'), editPromptBtn),
        h('div', { class: 'panel-body' },
          h('div', { class: 'check-row' }, scopeSel, statusSel, h('label', { class: 'chk' }, 'Dari:', fromInp), h('label', { class: 'chk' }, 'Jumlah:', sizeInp)),
          h('label', { class: 'chk' }, taglessChk, 'Buang tag <T#> di tepi'),
          h('div', { class: 'btn-row' }, genBtn, nextBtn),
          outBox
        )
      ),
      h('div', { class: 'panel' },
        h('div', { class: 'panel-head' }, h('span', {}, 'Terapkan hasil'), undoBtn),
        h('div', { class: 'panel-body' },
          inBox,
          h('div', { class: 'btn-row' }, pasteApplyBtn, applyBtn)
        )
      )
    )
  );
}
