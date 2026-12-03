// ui/modal.js – In-app modals: Confirm, Formats registry, Log inspector, Workspaces, Find & Replace.
// Display text is Indonesian; strings kept in English are listed in docs/design/strings-kept-en.md.
import * as P from '../core/project.js';
import { ARCHIVE_HANDLERS } from '../core/archives/index.js';
import { formatLog } from '../core/log.js';
import { formatSnapshotTime } from '../core/snapshot.js';
import { h, toast, toastError, copyText, withBusy, logOut } from './dom.js';
import { ctx, render, markDataChanged, markQcDirty } from './state.js';
import { createWorkspace, backupWorkspace, restoreWorkspace, deleteWorkspace } from './workspace-actions.js';

export function confirmModal({ title = 'Konfirmasi', message = '', confirmLabel = 'Lanjutkan', danger = false } = {}) {
  return new Promise(resolve => {
    const prevFocus = document.activeElement;
    let settled = false;
    const close = val => {
      if (settled) return;
      settled = true;
      document.removeEventListener('keydown', onKey);
      bg.remove();
      if (prevFocus && typeof prevFocus.focus === 'function') prevFocus.focus();
      resolve(val);
    };
    const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); close(false); } };
    const okBtn = h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), onclick: () => close(true) }, confirmLabel);
    const bg = h('div', {
      class: 'modal-bg', role: 'dialog', 'aria-modal': 'true',
      onclick: e => { if (e.target === bg) close(false); }
    },
      h('div', { class: 'modal-card' },
        h('div', { class: 'modal-head' }, h('h3', {}, title), h('button', { class: 'btn sm', 'aria-label': 'Tutup', onclick: () => close(false) }, '×')),
        h('p', { style: 'margin:0 0 16px;white-space:pre-wrap;color:var(--text-muted)' }, message),
        h('div', { class: 'btn-row', style: 'justify-content:flex-end' }, h('button', { class: 'btn', onclick: () => close(false) }, 'Batal'), okBtn)
      )
    );
    document.addEventListener('keydown', onKey);
    document.body.append(bg);
    okBtn.focus();
  });
}

export function openFormatsModal() {
  const onKey = e => { if (e.key === 'Escape') close(); };
  const close = () => { document.removeEventListener('keydown', onKey); bg.remove(); };
  const scriptRows = [
    ['Kirikiri / KAG', '.ks, .txt, .scn (PSB / MDF / XOR)', 'Dialog, pilihan (selects/selectInfo), slot multi-bahasa 0..3'],
    ['Artemis Engine', '.ast, .txt', 'Dialog, pilihan (select.ja), stiker phonechat, multi-bahasa ja/en/id'],
    ['VNTextPatch', '.json', 'Larik pesan & speaker (filter bookmark opsional)']
  ];
  const bg = h('div', {
    class: 'modal-bg', role: 'dialog', 'aria-modal': 'true',
    onclick: e => { if (e.target === bg) close(); }
  },
    h('div', { class: 'modal-card', style: 'max-width:660px' },
      h('div', { class: 'modal-head' }, h('h3', {}, 'Format yang didukung'), h('button', { class: 'btn sm', onclick: close }, 'Tutup')),
      h('div', { class: 'field-group', style: 'margin-bottom:14px' },
        h('div', { class: 'field-label' }, 'Engine skrip'),
        h('div', { class: 'tbl-wrap' },
          h('table', {},
            h('thead', {}, h('tr', {}, h('th', {}, 'Engine'), h('th', {}, 'Ekstensi'), h('th', {}, 'Dukungan'))),
            h('tbody', {}, ...scriptRows.map(([eng, ext, desc]) =>
              h('tr', {}, h('td', { style: 'font-weight:600' }, eng), h('td', { class: 'mono' }, ext), h('td', { class: 'dim' }, desc))
            ))
          )
        )
      ),
      h('div', { class: 'field-group' },
        h('div', { class: 'field-label' }, 'Penangan arsip (registri dinamis)'),
        h('div', { class: 'tbl-wrap' },
          h('table', {},
            h('thead', {}, h('tr', {}, h('th', {}, 'Arsip'), h('th', {}, 'Ekstensi'), h('th', {}, 'Target pack'))),
            h('tbody', {}, ...ARCHIVE_HANDLERS.map(a =>
              h('tr', {},
                h('td', { style: 'font-weight:600' }, a.label),
                h('td', { class: 'mono' }, a.exts.join(', ')),
                h('td', { class: 'mono dim' }, (a.packTargets || []).map(t => t.label).join(' · ') || 'Hanya baca')
              )
            ))
          )
        )
      )
    )
  );
  document.addEventListener('keydown', onKey);
  document.body.append(bg);
}

export function openLogModal(fileRec, isExport = false) {
  const logData = isExport ? fileRec.exportLog : fileRec.importLog;
  const entries = (logData && logData.entries) || [];
  const text = entries.length ? formatLog(logData) : 'Belum ada catatan log.';
  const onKey = e => { if (e.key === 'Escape') close(); };
  const close = () => { document.removeEventListener('keydown', onKey); bg.remove(); };
  const bg = h('div', {
    id: 'log-modal', class: 'modal-bg', role: 'dialog', 'aria-modal': 'true',
    onclick: e => { if (e.target === bg) close(); }
  },
    h('div', { class: 'modal-card', style: 'max-width:740px' },
      h('div', { class: 'modal-head' },
        h('h3', {}, `Log ${isExport ? 'repack' : 'ekstrak'} · ${fileRec.path || fileRec.name}`),
        h('button', { class: 'btn sm', onclick: close }, 'Tutup')
      ),
      h('pre', { class: 'console-body', style: 'display:block;max-height:55vh' }, text),
      h('div', { class: 'btn-row', style: 'margin-top:12px;justify-content:flex-end' },
        h('button', { class: 'btn sm', onclick: () => copyText(text, 'Log disalin') }, 'Salin log')
      )
    )
  );
  document.addEventListener('keydown', onKey);
  document.body.append(bg);
}

const fmtMB = n => (n / (1024 * 1024)).toFixed(1);

// "Penyimpanan: X MB dari Y MB (persist: ya/tidak)" plus a persist request button; hidden without the API.
function storageRow() {
  const st = globalThis.navigator && navigator.storage;
  if (!st || typeof st.estimate !== 'function') return null;
  const text = h('span', { class: 'dim' }, 'Penyimpanan: …');
  const btn = h('button', { class: 'btn sm', 'data-testid': 'ws-persist', onclick: async () => {
    let ok = false;
    try { ok = typeof st.persist === 'function' && await st.persist(); } catch { /* treated as refused */ }
    toast(ok ? 'Penyimpanan persisten aktif' : 'Browser menolak permintaan persist');
    await refresh();
  } }, 'Minta persist');
  async function refresh() {
    try {
      const est = await st.estimate();
      const persisted = typeof st.persisted === 'function' ? await st.persisted() : false;
      text.textContent = `Penyimpanan: ${fmtMB(est.usage || 0)} MB dari ${fmtMB(est.quota || 0)} MB (persist: ${persisted ? 'ya' : 'tidak'})`;
      btn.hidden = persisted;
    } catch {
      text.textContent = 'Penyimpanan: tidak diketahui';
    }
  }
  refresh();
  return h('div', { 'data-testid': 'ws-storage', style: 'display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:12px' }, text, btn);
}

// Safety snapshots of the active workspace (newest first, at most 3); filled asynchronously.
function snapshotList(close) {
  const mgr = ctx.snapshots, proj = ctx.proj;
  if (!mgr || !proj) return null;
  const box = h('div', { style: 'display:flex;flex-direction:column;gap:8px;margin-top:12px' });
  mgr.listSnapshots(proj.id).then(list => {
    if (!list.length) return;
    box.append(h('div', { class: 'field-label' }, 'Snapshot pengaman'), ...list.slice(0, 3).map(s =>
      h('div', { 'data-testid': 'ws-snapshot-row',
        style: 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border:1px solid var(--border);border-radius:6px;background:var(--bg)'
      },
        h('div', {},
          h('div', { style: 'font-weight:600' }, formatSnapshotTime(s.ts)),
          h('div', { class: 'dim' }, `${s.label} · ${fmtMB(s.size)} MB`)
        ),
        h('button', { class: 'btn sm', 'data-testid': 'ws-snapshot-restore', onclick: () => withBusy('Memulihkan snapshot…', async () => {
          const pid = await mgr.restoreSnapshot(ctx.store, proj.id, s.name);
          ctx.proj = await P.ensureMigrated(ctx.store, pid);
          localStorage.setItem('vien.pid', pid);
          markDataChanged();
          toast(`Dipulihkan sebagai "${ctx.proj.name}"`);
          close();
          await render();
        }) }, 'Pulihkan')
      )
    ));
  }).catch(e => logOut(`Daftar snapshot tidak bisa dibaca: ${e.message || e}`));
  return box;
}

export async function openWorkspaceModal() {
  const list = await P.listProjects(ctx.store);
  const onKey = e => { if (e.key === 'Escape') close(); };
  const close = () => { document.removeEventListener('keydown', onKey); bg.remove(); };

  const newInp = h('input', { class: 'inp grow', placeholder: 'Nama proyek baru…', 'data-testid': 'ws-new-name' });
  const restoreInp = h('input', {
    type: 'file', accept: '.zip,.vien,.json,.gz,.kopipe', hidden: true, 'data-testid': 'ws-restore-input',
    onchange: async () => {
      const f = restoreInp.files[0]; restoreInp.value = '';
      if (!f) return;
      await restoreWorkspace(f, close);
    }
  });

  const rows = list.map(p => {
    const active = ctx.proj && ctx.proj.id === p.id;
    const s = p.stats || { total: 0, done: 0 };
    return h('div', { 'data-testid': 'ws-row', 'data-ws-name': p.name,
      style: 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border:1px solid var(--border);border-radius:6px;background:' + (active ? 'var(--surface-3)' : 'var(--bg)')
    },
      h('div', {},
        h('div', { style: 'font-weight:600' }, p.name, active ? [' ', h('span', { class: 'badge ok', style: 'margin-left:6px' }, 'Aktif')] : null),
        h('div', { class: 'dim' }, `${s.done}/${s.total} baris`)
      ),
      h('div', { class: 'btn-row' },
        !active ? h('button', { class: 'btn sm', onclick: async () => {
          ctx.proj = await P.ensureMigrated(ctx.store, p.id);
          localStorage.setItem('vien.pid', ctx.proj.id);
          markQcDirty(); close(); await render();
        } }, 'Buka') : null,
        h('button', { class: 'btn sm', onclick: () => backupWorkspace(p.id), 'data-testid': 'ws-backup' }, 'Backup'),
        list.length > 1 ? h('button', { class: 'btn sm danger', onclick: async () => {
          const ok = await confirmModal({ title: 'Hapus proyek', message: `Hapus "${p.name}" beserta semua file-nya?`, confirmLabel: 'Hapus', danger: true });
          if (!ok) return;
          await deleteWorkspace(p.id, close);
        } }, 'Hapus') : null
      )
    );
  });

  const bg = h('div', {
    class: 'modal-bg', role: 'dialog', 'aria-modal': 'true',
    onclick: e => { if (e.target === bg) close(); }
  },
    h('div', { class: 'modal-card', style: 'max-width:600px', 'data-testid': 'modal-workspace' },
      h('div', { class: 'modal-head' }, h('h3', {}, 'Proyek & Backup'), h('button', { class: 'btn sm', onclick: close }, 'Tutup')),
      h('div', { class: 'input-row', style: 'margin-bottom:12px' },
        newInp,
        h('button', { class: 'btn primary sm', onclick: async () => {
          await createWorkspace(newInp.value);
          close(); await render();
        }, 'data-testid': 'ws-new' }, 'Proyek baru'),
        h('button', { class: 'btn sm', onclick: () => restoreInp.click(), 'data-testid': 'ws-restore' }, 'Pulihkan backup'),
        restoreInp
      ),
      storageRow(),
      h('div', { style: 'display:flex;flex-direction:column;gap:8px' }, ...rows),
      snapshotList(close)
    )
  );
  document.addEventListener('keydown', onKey);
  document.body.append(bg);
}

export function openFindReplaceModal(files) {
  let changed = false, closed = false, busy = false, seq = 0, timer = null;
  const onKey = e => { if (e.key === 'Escape') close(); };
  const close = () => {
    if (closed) return;
    closed = true; clearTimeout(timer);
    document.removeEventListener('keydown', onKey); bg.remove();
    if (changed) render();
  };

  const findInp = h('input', { class: 'inp grow', placeholder: 'Cari…', 'data-testid': 'fr-find' });
  const repInp = h('input', { class: 'inp grow', placeholder: 'Ganti dengan…', 'data-testid': 'fr-replace' });
  const regexChk = h('input', { type: 'checkbox' });
  const caseChk = h('input', { type: 'checkbox' });
  const wordChk = h('input', { type: 'checkbox' });
  const keepCaseChk = h('input', { type: 'checkbox' });
  const tlOnlyChk = h('input', { type: 'checkbox' });
  const targetSel = h('select', { class: 'inp' },
    h('option', { value: 'tgt' }, 'Terjemahan'),
    h('option', { value: 'speaker' }, 'Nama speaker')
  );
  const scopeSel = h('select', { class: 'inp' },
    h('option', { value: '' }, 'Seluruh proyek'),
    ...files.map(f => h('option', { value: f.id }, f.path || f.name))
  );
  const info = h('div', { class: 'dim', 'data-testid': 'fr-info' }, 'Ketik kata kunci untuk melihat pratinjau.');
  const result = h('div', { class: 'dim', 'data-testid': 'fr-result' });

  // Returns null when a single-file scope is selected but cannot be resolved, so a stale or
  // empty selection never silently widens to the whole project.
  const buildOpts = () => {
    const opts = {
      findText: findInp.value,
      replaceText: repInp.value,
      targetField: targetSel.value === 'speaker' ? 'speaker' : 'tgt',
      regex: regexChk.checked,
      matchCase: caseChk.checked,
      exactMatch: wordChk.checked,
      preserveCase: keepCaseChk.checked,
      translatedOnly: tlOnlyChk.checked
    };
    if (scopeSel.value) {
      if (!files.some(f => f.id === scopeSel.value)) return null;
      opts.fid = scopeSel.value;
    }
    return opts;
  };

  const preview = async () => {
    const my = ++seq;
    const opts = buildOpts();
    if (!opts) { info.textContent = 'File yang dipilih sudah tidak ada.'; return; }
    if (!opts.findText) { info.textContent = 'Ketik kata kunci untuk melihat pratinjau.'; return; }
    const re = P.buildFindRegex(opts.findText, opts);
    if (!re) { info.textContent = 'Pola tidak valid.'; return; }
    const es = await P.listEntries(ctx.store, ctx.proj.id, { fid: opts.fid });
    if (my !== seq || closed) return;
    // Mirror the filters of replaceInTranslations so the preview matches what Replace will do.
    let occ = 0, lines = 0;
    for (const e of es) {
      if (opts.translatedOnly && (!e.tgt || !e.tgt.trim())) continue;
      const text = opts.targetField === 'speaker' ? (e.tgtName || e.name || '') : (e.tgt && e.tgt.trim() ? e.tgt : '');
      const n = P.countSafeMatches(text, re);
      if (n) { occ += n; lines++; }
    }
    info.textContent = `${occ} kemunculan di ${lines} baris`;
  };
  const schedule = () => { clearTimeout(timer); timer = setTimeout(preview, 250); };
  for (const el of [findInp, repInp]) el.addEventListener('input', schedule);
  for (const el of [regexChk, caseChk, wordChk, keepCaseChk, tlOnlyChk, targetSel, scopeSel]) el.addEventListener('change', schedule);

  const undoBtn = h('button', { class: 'btn', disabled: true, 'data-testid': 'fr-undo', onclick: async () => {
    if (busy) return;
    busy = true; undoBtn.disabled = true;
    try {
      await withBusy(undoBtn, 'Mengurungkan…', async () => {
        const n = await P.undoApply(ctx.store, ctx.proj.id);
        if (n) { changed = true; markDataChanged(); }
        ctx.proj = await P.ensureMigrated(ctx.store, ctx.proj.id);
        result.textContent = `Dikembalikan ${n} baris.`;
      });
      await preview();
    } catch (err) { toastError('Urungkan gagal', err); } finally { busy = false; await refreshUndo(); }
  } }, 'Urungkan');
  // The stack is shared with Apply batch / Fix tags / speaker rename, so the label says what will be undone.
  const refreshUndo = async () => {
    const info = await P.canUndo(ctx.store, ctx.proj.id).catch(() => null);
    if (closed) return;
    undoBtn.textContent = info ? `Urungkan: ${info.label}` : 'Urungkan';
    undoBtn.disabled = !info;
  };
  refreshUndo();

  const replaceBtn = h('button', { class: 'btn primary', 'data-testid': 'fr-apply', onclick: async () => {
    if (busy) return;
    const opts = buildOpts();
    if (!opts) return toast('File yang dipilih sudah tidak ada');
    if (!opts.findText) return toast('Ketik kata kunci dulu');
    if (!P.buildFindRegex(opts.findText, opts)) return toast('Pola tidak valid');
    busy = true; replaceBtn.disabled = true;
    try {
      await withBusy(replaceBtn, 'Mengganti…', async () => {
        const r = await P.replaceInTranslations(ctx.store, ctx.proj.id, opts);
        if (r.replacedEntries) { changed = true; markDataChanged(); }
        ctx.proj = await P.ensureMigrated(ctx.store, ctx.proj.id);
        result.textContent = `Diganti ${r.occurrences} kemunculan di ${r.replacedEntries} baris.`;
      });
      await preview();
    } catch (err) { toastError('Ganti gagal', err); } finally { busy = false; replaceBtn.disabled = false; await refreshUndo(); }
  } }, 'Ganti semua');

  const bg = h('div', {
    class: 'modal-bg', role: 'dialog', 'aria-modal': 'true',
    onclick: e => { if (e.target === bg) close(); }
  },
    h('div', { class: 'modal-card', 'data-testid': 'modal-find-replace' },
      h('div', { class: 'modal-head' }, h('h3', {}, 'Find & Replace'), h('button', { class: 'btn sm', onclick: close }, 'Tutup')),
      h('div', { class: 'container', style: 'gap:10px' },
        h('div', { class: 'field-group' }, h('label', { class: 'field-label' }, 'Cari'), findInp),
        h('div', { class: 'field-group' }, h('label', { class: 'field-label' }, 'Ganti dengan'), repInp),
        h('div', { class: 'btn-row', style: 'flex-wrap:wrap' },
          h('label', { class: 'chk' }, regexChk, 'Regex'),
          h('label', { class: 'chk' }, caseChk, 'Cocokkan huruf besar/kecil'),
          h('label', { class: 'chk' }, wordChk, 'Kata utuh'),
          h('label', { class: 'chk' }, keepCaseChk, 'Pertahankan huruf besar/kecil'),
          h('label', { class: 'chk' }, tlOnlyChk, 'Hanya yang sudah diterjemahkan')
        ),
        h('div', { class: 'input-row' },
          h('div', { class: 'field-group grow' }, h('label', { class: 'field-label' }, 'Sasaran'), targetSel),
          h('div', { class: 'field-group grow' }, h('label', { class: 'field-label' }, 'Cakupan'), scopeSel)
        ),
        info,
        result,
        h('div', { class: 'btn-row', style: 'justify-content:flex-end' },
          h('button', { class: 'btn', onclick: close, 'data-testid': 'fr-close' }, 'Tutup'),
          undoBtn,
          replaceBtn
        )
      )
    )
  );
  document.addEventListener('keydown', onKey);
  document.body.append(bg);
  findInp.focus();
}

export function openPromptModal(proj, lang, onSaved) {
  const onKey = e => { if (e.key === 'Escape') close(); };
  const close = () => { document.removeEventListener('keydown', onKey); bg.remove(); };
  const def = P.DEFAULT_PROMPTS[lang === 'en' ? 'en' : 'id'] || P.DEFAULT_PROMPTS.en;
  const ta = h('textarea', {
    class: 'inp', rows: 12,
    value: (proj.settings && proj.settings.customPrompt && proj.settings.customPrompt.trim()) ? proj.settings.customPrompt : def
  });
  const useCustomChk = h('input', {
    type: 'checkbox',
    checked: !!(proj.settings && proj.settings.useCustomPrompt)
  });

  const bg = h('div', {
    class: 'modal-bg', role: 'dialog', 'aria-modal': 'true',
    onclick: e => { if (e.target === bg) close(); }
  },
    h('div', { class: 'modal-card', style: 'max-width:680px' },
      h('div', { class: 'modal-head' }, h('h3', {}, `Prompt AI (${lang.toUpperCase()})`), h('button', { class: 'btn sm', onclick: close }, 'Tutup')),
      h('div', { class: 'container', style: 'gap:10px' },
        h('label', { class: 'chk' }, useCustomChk, 'Gunakan prompt kustom ini saat membuat batch'),
        ta,
        h('div', { class: 'btn-row', style: 'justify-content:space-between' },
          h('button', { class: 'btn sm', onclick: () => { ta.value = def; useCustomChk.checked = false; toast('Dikembalikan ke bawaan'); } }, 'Kembalikan bawaan'),
          h('div', { class: 'btn-row' },
            h('button', { class: 'btn', onclick: close }, 'Batal'),
            h('button', { class: 'btn primary', onclick: async () => {
              proj.settings.customPrompt = ta.value;
              proj.settings.useCustomPrompt = useCustomChk.checked;
              await ctx.store.put('projects', proj);
              if (onSaved) onSaved();
              toast('Prompt disimpan');
              close();
            } }, 'Simpan prompt')
          )
        )
      )
    )
  );
  document.addEventListener('keydown', onKey);
  document.body.append(bg);
}
