// ui/modal.js – In-app modals: Confirm, Formats registry, Log inspector, Workspaces, AI prompt.
// Display text is Indonesian; strings kept in English are listed in docs/design/strings-kept-en.md.
import * as P from '../core/project.js';
import { ARCHIVE_HANDLERS } from '../core/archives/index.js';
import { formatLog } from '../core/log.js';
import { formatSnapshotTime } from '../core/snapshot.js';
import { h, toast, copyText, withBusy, logOut } from './dom.js';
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
