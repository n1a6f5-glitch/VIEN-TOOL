// ui/batch.js – Translate hub: AI Batch (with Edit Prompt), Glossary (Scan Speakers + VNDB), and Editor & QC.
import * as P from '../core/project.js';
import { sortGls } from '../core/util.js';

function parseGlossaryText(txt) {
  const obj = {};
  for (const rawLine of String(txt || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    let sep = line.indexOf('=');
    if (sep < 0) sep = line.indexOf('\t');
    if (sep <= 0) continue;
    const k = line.slice(0, sep).trim();
    const v = line.slice(sep + 1).trim();
    if (k) obj[k] = v;
  }
  return obj;
}
import { fetchVndb, fetchVndbByUrl } from '../core/vndb.js';
import { h, toast, toastError, copyText, withBusy, logOut, lsSet } from './dom.js';
import { ctx, S, buildScopeSelect, resolveScopeFids, markDataChanged, render, refreshStats } from './state.js';
import { renderEditor } from './editor.js';
import { openPromptModal } from './modal.js';

export async function renderTranslate(v) {
  const files = await P.listFiles(ctx.store, ctx.proj.id);
  const p = ctx.proj;

  const subbar = h('div', { class: 'subtabs' },
    ...[
      ['batch', 'Batch AI'],
      ['glossary', 'Glosarium'],
      ['editor', 'Editor & QC']
    ].map(([id, lbl]) => h('button', {
      class: 'subtab' + (S.subtab === id ? ' on' : ''),
      'data-testid': 'subtab-' + id,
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
      return files.length ? await P.scanSpeakerNames(ctx.store, p.id) : [];
    }

    const scanBtn = h('button', {
      class: 'btn sm',
      disabled: !files.length,
      onclick: () => withBusy(scanBtn, 'Memindai…', async () => {
        const speakers = await collectSpeakers();
        const curObj = parseGlossaryText(glsBox.value);
        const added = [];
        for (const spk of speakers) {
          if (!(spk in curObj)) {
            added.push(`${spk}=`);
            curObj[spk] = '';
          }
        }
        if (!added.length) return toast(`Semua ${speakers.length} nama karakter sudah ada di glosarium`);
        glsBox.value = (glsBox.value.trim() ? glsBox.value.trim() + '\n' : '') + added.join('\n');
        logOut(`Ditemukan ${added.length} nama karakter baru dari script.`);
        toast(`+${added.length} nama karakter ditambahkan`);
      })
    }, 'Ambil Nama Karakter');

    const vndbInp = h('input', { class: 'inp', style: 'width:160px', placeholder: 'VNDB ID / URL (v17)' });
    const vndbBtn = h('button', {
      class: 'btn sm',
      onclick: () => withBusy(vndbBtn, 'Mengambil…', async () => {
        try {
          const val = vndbInp.value.trim();
          if (!val) return toast('Isi VNDB ID atau URL dulu (mis. v17)');
          const chars = /vndb\.org/i.test(val) ? await fetchVndbByUrl(val) : await fetchVndb(val);
          const curObj = parseGlossaryText(glsBox.value);
          await P.setGlossary(ctx.store, p.id, curObj);
          const res = await P.vndbGlossaryDraft(ctx.store, p.id, chars);
          const merged = { ...res.draft };
          if (!res.total) {
            for (const c of chars) {
              if (c.original && c.name && !merged[c.original]) merged[c.original] = c.name;
            }
          }
          glsBox.value = Object.entries(merged).map(([k, v2]) => `${k}=${v2}`).join('\n');
          logOut(`VNDB: ${chars.length} karakter, ${res.matched}/${res.total} speaker cocok.`);
          toast(`VNDB: ${res.matched}/${res.total} karakter cocok`);
        } catch (err) { toastError('VNDB gagal', err); }
      })
    }, 'Ambil dari VNDB');

    const saveGlsBtn = h('button', {
      class: 'btn sm primary',
      onclick: () => withBusy(saveGlsBtn, 'Menyimpan…', async () => {
        const parsed = parseGlossaryText(glsBox.value);
        const sorted = Object.fromEntries(sortGls(parsed));
        await P.setGlossary(ctx.store, p.id, sorted);
        ctx.proj.glossary = sorted;
        const count = files.length ? await P.reapplyGlossary(ctx.store, p.id) : 0;
        markDataChanged();
        logOut(`Glosarium disimpan (${Object.keys(sorted).length} entri, diterapkan ke ${count} baris kosong).`);
        toast(`${Object.keys(sorted).length} entri disimpan`);
        await render();
      })
    }, 'Simpan & terapkan');

    v.append(
      h('div', { class: 'panel' },
        h('div', { class: 'panel-head' },
          h('span', {}, `Glosarium (${glsEntries.length})`),
          h('div', { class: 'btn-row' }, scanBtn, vndbInp, vndbBtn, saveGlsBtn)
        ),
        h('div', { class: 'panel-body' }, glsBox)
      )
    );
    return;
  }

  // Subtab: AI Batch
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
