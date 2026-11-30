// ui/batch.js – Translate hub: AI Batch (with Edit Prompt), Glossary (Scan Speakers + VNDB), and Editor & QC.
import * as P from '../core/project.js';
import { loadGls, sortGls } from '../core/util.js';
import { fetchVndb, fetchVndbByUrl, matchVndb, buildGls } from '../core/vndb.js';
import { isNarrationSpeaker, isChoiceSpeaker } from '../core/batch.js';
import { h, toast, toastError, copyText, withBusy, logOut, lsSet } from './dom.js';
import { ctx, S, buildScopeSelect, resolveScopeFids, markQcDirty, render, renderNav } from './state.js';
import { renderEditor } from './editor.js';
import { openPromptModal } from './modal.js';

export async function renderTranslate(v) {
  const files = await P.listFiles(ctx.store, ctx.proj.id);
  const p = ctx.proj;

  const subbar = h('div', { class: 'subtabs' },
    ...[
      ['batch', 'AI Batch'],
      ['glossary', 'Glossary'],
      ['editor', 'Editor & QC']
    ].map(([id, lbl]) => h('button', {
      class: 'subtab' + (S.subtab === id ? ' on' : ''),
      onclick: () => { S.subtab = id; lsSet('vien.subtab', id); render(); }
    }, lbl))
  );
  v.append(subbar);

  if (S.subtab === 'editor') {
    await renderEditor(v);
    return;
  }

  if (S.subtab === 'glossary') {
    const glsEntries = Object.entries(p.glossary || {});
    const glsBox = h('textarea', {
      class: 'inp', rows: 12,
      placeholder: 'JP=TL (satu per baris), contoh:\n宗冬=Munefuyu\n美玖=Miku',
      value: glsEntries.map(([k, val]) => `${k}=${val}`).join('\n')
    });

    async function collectSpeakers() {
      const all = files.length ? await P.listEntries(ctx.store, p.id, {}) : [];
      const counts = new Map();
      for (const e of all) {
        const nm = (e.name || '').trim();
        if (!nm || isNarrationSpeaker(nm) || isChoiceSpeaker(nm) || nm === 'Dialog') continue;
        counts.set(nm, (counts.get(nm) || 0) + 1);
      }
      return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([nm]) => nm);
    }

    const scanBtn = h('button', {
      class: 'btn sm',
      disabled: !files.length,
      onclick: () => withBusy(scanBtn, 'Scanning...', async () => {
        const speakers = await collectSpeakers();
        const cur = loadGls(glsBox.value);
        const existingKeys = new Set(cur.map(([k]) => k));
        const added = [];
        for (const spk of speakers) {
          if (!existingKeys.has(spk)) {
            added.push(`${spk}=`);
            existingKeys.add(spk);
          }
        }
        if (!added.length) return toast(`Semua ${speakers.length} nama karakter sudah ada di glossary`);
        glsBox.value = (glsBox.value.trim() ? glsBox.value.trim() + '\n' : '') + added.join('\n');
        logOut(`Ditemukan ${added.length} nama karakter baru dari script.`);
        toast(`+${added.length} nama karakter ditambahkan`);
      })
    }, 'Ambil Nama Karakter');

    const vndbInp = h('input', { class: 'inp', style: 'width:160px', placeholder: 'VNDB ID / URL (v17)' });
    const vndbBtn = h('button', {
      class: 'btn sm',
      onclick: () => withBusy(vndbBtn, 'Fetching...', async () => {
        try {
          const val = vndbInp.value.trim();
          const chars = /vndb\.org/i.test(val) ? await fetchVndbByUrl(val) : await fetchVndb(val);
          const speakers = await collectSpeakers();
          const curObj = Object.fromEntries(loadGls(glsBox.value));
          let merged = curObj;
          if (speakers.length) {
            const matched = matchVndb(speakers, chars);
            merged = buildGls(speakers, matched, curObj);
          } else {
            for (const c of chars) {
              if (c.original && c.name && !merged[c.original]) merged[c.original] = c.name;
            }
          }
          glsBox.value = Object.entries(merged).map(([k, v2]) => `${k}=${v2}`).join('\n');
          logOut(`VNDB: ${chars.length} karakter diambil & dicocokkan.`);
          toast(`VNDB: ${chars.length} karakter dimuat`);
        } catch (err) { toastError('VNDB gagal', err); }
      })
    }, 'Fetch VNDB');

    const saveGlsBtn = h('button', {
      class: 'btn sm primary',
      onclick: () => withBusy(saveGlsBtn, 'Saving...', async () => {
        const parsed = loadGls(glsBox.value);
        p.glossary = Object.fromEntries(sortGls(parsed));
        await ctx.store.put('projects', p);
        const count = files.length ? await P.reapplyGlossary(ctx.store, p.id) : 0;
        markQcDirty();
        logOut(`Glossary disimpan (${Object.keys(p.glossary).length} entri, diterapkan ke ${count} baris kosong).`);
        toast(`${Object.keys(p.glossary).length} entri disimpan`);
        await renderNav();
      })
    }, 'Save & Apply');

    v.append(
      h('div', { class: 'panel' },
        h('div', { class: 'panel-head' },
          h('span', {}, `Glossary (${glsEntries.length})`),
          h('div', { class: 'btn-row' }, scanBtn, vndbInp, vndbBtn, saveGlsBtn)
        ),
        h('div', { class: 'panel-body' }, glsBox)
      )
    );
    return;
  }

  // Subtab: AI Batch
  let curBatch = null;
  let undoAvail = !!(ctx.proj && ctx.proj.lastUndo && ctx.proj.lastUndo.items && ctx.proj.lastUndo.items.length);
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
    h('option', { value: 'todo', selected: S.batchStatus === 'todo' }, 'Untranslated'),
    h('option', { value: '', selected: S.batchStatus === '' }, 'All lines')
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

  const outBox = h('textarea', { class: 'inp', rows: 10, readOnly: true, placeholder: 'Klik Generate & Copy untuk membuat batch siap-AI...' });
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
    await copyText(b.text, `Copied ${b.count} lines (#${b.firstGid}–#${b.lastGid})`);
    logOut(`Batch disalin: ${b.count} baris (#${b.firstGid}–#${b.lastGid}).`);
  }

  const genBtn = h('button', { class: 'btn primary', disabled: !files.length, onclick: () => buildAndCopy(parseInt(fromInp.value, 10) || 1) }, 'Generate & Copy');
  const nextBtn = h('button', {
    class: 'btn', disabled: !files.length,
    onclick: async () => {
      const nextFrom = (curBatch && curBatch.lastGid) ? (curBatch.lastGid + 1) : ((parseInt(fromInp.value, 10) || 1) + (parseInt(sizeInp.value, 10) || 300));
      fromInp.value = nextFrom;
      S.batchFrom = nextFrom;
      await buildAndCopy(nextFrom);
    }
  }, 'Next >>');

  const editPromptBtn = h('button', {
    class: 'btn sm',
    onclick: () => openPromptModal(p, S.lang, () => render())
  }, (p.settings && p.settings.useCustomPrompt) ? 'Edit Prompt (Custom)' : 'Edit Prompt');

  const undoBtn = h('button', {
    class: 'btn sm', disabled: !undoAvail,
    onclick: () => withBusy(undoBtn, 'Undoing...', async () => {
      const n = await P.undoApply(ctx.store, p.id);
      markQcDirty();
      ctx.proj = await P.ensureMigrated(ctx.store, p.id);
      undoAvail = !!(ctx.proj && ctx.proj.lastUndo && ctx.proj.lastUndo.items && ctx.proj.lastUndo.items.length);
      undoBtn.disabled = !undoAvail;
      logOut(`Undo: ${n} baris dikembalikan.`);
      toast(`${n} baris dikembalikan`);
      await renderNav();
    })
  }, 'Undo');

  const applyBtn = h('button', {
    class: 'btn primary', disabled: !files.length,
    onclick: () => withBusy(applyBtn, 'Applying...', async () => {
      const txt = inBox.value.trim();
      if (!txt) return toast('Tempel hasil terjemahan dulu');
      const r = await P.applyBatch(ctx.store, p.id, txt);
      markQcDirty();
      ctx.proj = await P.ensureMigrated(ctx.store, p.id);
      undoAvail = !!(ctx.proj && ctx.proj.lastUndo && ctx.proj.lastUndo.items && ctx.proj.lastUndo.items.length);
      undoBtn.disabled = !undoAvail;
      if (r.applied) inBox.value = '';
      const msg = `Applied ${r.applied}` + (r.missing.length ? `, ${r.missing.length} missing` : '') + (r.tagMismatch.length ? `, ${r.tagMismatch.length} tag warn` : '');
      logOut(msg + '.');
      toast(msg);
      await renderNav();
    })
  }, 'Apply');

  v.append(
    h('div', { class: 'grid-2' },
      h('div', { class: 'panel' },
        h('div', { class: 'panel-head' }, h('span', {}, 'Export Batch'), editPromptBtn),
        h('div', { class: 'panel-body' },
          h('div', { class: 'check-row' }, scopeSel, statusSel, h('label', { class: 'chk' }, 'From:', fromInp), h('label', { class: 'chk' }, 'Size:', sizeInp)),
          h('label', { class: 'chk' }, taglessChk, 'Strip edge <T#> tags'),
          h('div', { class: 'btn-row' }, genBtn, nextBtn),
          outBox
        )
      ),
      h('div', { class: 'panel' },
        h('div', { class: 'panel-head' }, h('span', {}, 'Apply Output'), undoBtn),
        h('div', { class: 'panel-body' },
          inBox,
          h('div', { class: 'btn-row' }, applyBtn)
        )
      )
    )
  );
}
