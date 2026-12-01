// ui/modal.js – In-app modals: Confirm, Formats registry, Log inspector, Workspaces, Find & Replace.
import * as P from '../core/project.js';
import * as W from '../core/services/workspace.js';
import { ARCHIVE_HANDLERS } from '../core/archives/index.js';
import { formatLog } from '../core/log.js';
import { h, toast, toastError, copyText, download } from './dom.js';
import { ctx, render, markQcDirty } from './state.js';

export function confirmModal({ title = 'Confirm', message = '', confirmLabel = 'Confirm', danger = false } = {}) {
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
        h('div', { class: 'modal-head' }, h('h3', {}, title), h('button', { class: 'btn sm', onclick: () => close(false) }, '×')),
        h('p', { style: 'margin:0 0 16px;white-space:pre-wrap;color:var(--text-muted)' }, message),
        h('div', { class: 'btn-row', style: 'justify-content:flex-end' }, h('button', { class: 'btn', onclick: () => close(false) }, 'Cancel'), okBtn)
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
    ['Kirikiri / KAG', '.ks, .txt, .scn (PSB / MDF / XOR)', 'Dialogue, choices (selects/selectInfo), multi-lang slots 0..3'],
    ['Artemis Engine', '.ast, .txt', 'Dialogue, choices (select.ja), phonechat stickers, Multi-Lang ja/en/id'],
    ['VNTextPatch', '.json', 'Message & speaker array (optional bookmark filter)']
  ];
  const bg = h('div', {
    class: 'modal-bg', role: 'dialog', 'aria-modal': 'true',
    onclick: e => { if (e.target === bg) close(); }
  },
    h('div', { class: 'modal-card', style: 'max-width:660px' },
      h('div', { class: 'modal-head' }, h('h3', {}, 'Supported Formats'), h('button', { class: 'btn sm', onclick: close }, 'Close')),
      h('div', { class: 'field-group', style: 'margin-bottom:14px' },
        h('div', { class: 'field-label' }, 'Script Engines'),
        h('div', { class: 'tbl-wrap' },
          h('table', {},
            h('thead', {}, h('tr', {}, h('th', {}, 'Engine'), h('th', {}, 'Extensions'), h('th', {}, 'Support'))),
            h('tbody', {}, ...scriptRows.map(([eng, ext, desc]) =>
              h('tr', {}, h('td', { style: 'font-weight:600' }, eng), h('td', { class: 'mono' }, ext), h('td', { class: 'dim' }, desc))
            ))
          )
        )
      ),
      h('div', { class: 'field-group' },
        h('div', { class: 'field-label' }, 'Archive Handlers (Dynamic Registry)'),
        h('div', { class: 'tbl-wrap' },
          h('table', {},
            h('thead', {}, h('tr', {}, h('th', {}, 'Archive'), h('th', {}, 'Extensions'), h('th', {}, 'Pack Targets'))),
            h('tbody', {}, ...ARCHIVE_HANDLERS.map(a =>
              h('tr', {},
                h('td', { style: 'font-weight:600' }, a.label),
                h('td', { class: 'mono' }, a.exts.join(', ')),
                h('td', { class: 'mono dim' }, (a.packTargets || []).map(t => t.label).join(' · ') || 'Read-only')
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
  const text = entries.length ? formatLog(logData) : 'No log entries recorded.';
  const onKey = e => { if (e.key === 'Escape') close(); };
  const close = () => { document.removeEventListener('keydown', onKey); bg.remove(); };
  const bg = h('div', {
    id: 'log-modal', class: 'modal-bg', role: 'dialog', 'aria-modal': 'true',
    onclick: e => { if (e.target === bg) close(); }
  },
    h('div', { class: 'modal-card', style: 'max-width:740px' },
      h('div', { class: 'modal-head' },
        h('h3', {}, `${isExport ? 'Repack' : 'Extract'} Log · ${fileRec.path || fileRec.name}`),
        h('button', { class: 'btn sm', onclick: close }, 'Close')
      ),
      h('pre', { class: 'console-body', style: 'display:block;max-height:55vh' }, text),
      h('div', { class: 'btn-row', style: 'margin-top:12px;justify-content:flex-end' },
        h('button', { class: 'btn sm', onclick: () => copyText(text, 'Log copied') }, 'Copy Log')
      )
    )
  );
  document.addEventListener('keydown', onKey);
  document.body.append(bg);
}

export async function openWorkspaceModal() {
  const list = await P.listProjects(ctx.store);
  const onKey = e => { if (e.key === 'Escape') close(); };
  const close = () => { document.removeEventListener('keydown', onKey); bg.remove(); };

  const newInp = h('input', { class: 'inp grow', placeholder: 'New workspace name...' });
  const restoreInp = h('input', {
    type: 'file', accept: '.json,.gz,.kopipe,.vien', hidden: true,
    onchange: async () => {
      const f = restoreInp.files[0]; restoreInp.value = '';
      if (!f) return;
      try {
        const res = await W.restoreProject(ctx.store, new Uint8Array(await f.arrayBuffer()));
        ctx.proj = await P.ensureMigrated(ctx.store, res.project.id);
        toast(`Restored "${res.project.name}" (${res.entries} lines)`);
        close();
        await render();
      } catch (err) { toastError('Restore failed', err); }
    }
  });

  const rows = list.map(p => {
    const active = ctx.proj && ctx.proj.id === p.id;
    const s = p.stats || { total: 0, done: 0 };
    return h('div', {
      style: 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border:1px solid var(--border);border-radius:6px;background:' + (active ? 'var(--surface-3)' : 'var(--bg)')
    },
      h('div', {},
        h('div', { style: 'font-weight:600' }, p.name, active ? [' ', h('span', { class: 'badge ok', style: 'margin-left:6px' }, 'Active')] : null),
        h('div', { class: 'dim' }, `${s.done}/${s.total} lines`)
      ),
      h('div', { class: 'btn-row' },
        !active ? h('button', { class: 'btn sm', onclick: async () => {
          ctx.proj = await P.ensureMigrated(ctx.store, p.id);
          localStorage.setItem('vien.pid', ctx.proj.id);
          markQcDirty(); close(); await render();
        } }, 'Open') : null,
        h('button', { class: 'btn sm', onclick: async () => {
          const bk = await W.backupProject(ctx.store, p.id);
          download(bk.filename, bk.bytes, bk.mime);
          toast(`Backed up ${bk.filename}`);
        } }, 'Backup'),
        list.length > 1 ? h('button', { class: 'btn sm danger', onclick: async () => {
          const ok = await confirmModal({ title: 'Delete Workspace', message: `Delete "${p.name}" and all its files?`, confirmLabel: 'Delete', danger: true });
          if (!ok) return;
          await P.deleteProject(ctx.store, p.id);
          if (ctx.proj && ctx.proj.id === p.id) ctx.proj = null;
          close(); await render();
        } }, 'Delete') : null
      )
    );
  });

  const bg = h('div', {
    class: 'modal-bg', role: 'dialog', 'aria-modal': 'true',
    onclick: e => { if (e.target === bg) close(); }
  },
    h('div', { class: 'modal-card', style: 'max-width:600px' },
      h('div', { class: 'modal-head' }, h('h3', {}, 'Workspaces & Backup'), h('button', { class: 'btn sm', onclick: close }, 'Close')),
      h('div', { class: 'input-row', style: 'margin-bottom:12px' },
        newInp,
        h('button', { class: 'btn primary sm', onclick: async () => {
          const p = await P.createProject(ctx.store, newInp.value.trim() || 'Workspace', { quoteMode: 'keep', batchSize: 300 });
          ctx.proj = p;
          localStorage.setItem('vien.pid', p.id);
          markQcDirty(); close(); await render();
        } }, 'New Workspace'),
        h('button', { class: 'btn sm', onclick: () => restoreInp.click() }, 'Restore Backup'),
        restoreInp
      ),
      h('div', { style: 'display:flex;flex-direction:column;gap:8px' }, ...rows)
    )
  );
  document.addEventListener('keydown', onKey);
  document.body.append(bg);
}

export function openFindReplaceModal(files) {
  const onKey = e => { if (e.key === 'Escape') close(); };
  const close = () => { document.removeEventListener('keydown', onKey); bg.remove(); };
  const findInp = h('input', { class: 'inp grow', placeholder: 'Find in translations...' });
  const repInp = h('input', { class: 'inp grow', placeholder: 'Replace with...' });
  const caseChk = h('input', { type: 'checkbox' });
  const info = h('div', { class: 'dim' }, 'Type a query to scan.');

  const scan = async () => {
    const q = findInp.value;
    if (!q) { info.textContent = 'Type a query to scan.'; return []; }
    const all = await P.listEntries(ctx.store, ctx.proj.id, {});
    const needle = caseChk.checked ? q : q.toLowerCase();
    const hits = all.filter(e => {
      const t = e.tgt || '';
      return caseChk.checked ? t.includes(needle) : t.toLowerCase().includes(needle);
    });
    info.textContent = `${hits.length} matching lines found across ${files.length} files.`;
    return hits;
  };
  findInp.oninput = scan;
  caseChk.onchange = scan;

  const bg = h('div', {
    class: 'modal-bg', role: 'dialog', 'aria-modal': 'true',
    onclick: e => { if (e.target === bg) close(); }
  },
    h('div', { class: 'modal-card' },
      h('div', { class: 'modal-head' }, h('h3', {}, 'Find & Replace'), h('button', { class: 'btn sm', onclick: close }, 'Close')),
      h('div', { class: 'container', style: 'gap:10px' },
        h('div', { class: 'field-group' }, h('label', { class: 'field-label' }, 'Find'), findInp),
        h('div', { class: 'field-group' }, h('label', { class: 'field-label' }, 'Replace'), repInp),
        h('label', { class: 'chk' }, caseChk, 'Case sensitive'),
        info,
        h('div', { class: 'btn-row', style: 'justify-content:flex-end' },
          h('button', { class: 'btn', onclick: close }, 'Cancel'),
          h('button', { class: 'btn primary', onclick: async () => {
            const hits = await scan();
            if (!hits.length) return toast('No matches');
            const q = findInp.value;
            const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), caseChk.checked ? 'g' : 'gi');
            for (const e of hits) {
              await P.setTranslation(ctx.store, e.id, { tgt: (e.tgt || '').replace(re, repInp.value) });
            }
            markQcDirty();
            toast(`Replaced in ${hits.length} lines`);
            close(); await render();
          } }, 'Replace All')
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
      h('div', { class: 'modal-head' }, h('h3', {}, `AI Prompt (${lang.toUpperCase()})`), h('button', { class: 'btn sm', onclick: close }, 'Close')),
      h('div', { class: 'container', style: 'gap:10px' },
        h('label', { class: 'chk' }, useCustomChk, 'Gunakan custom prompt ini saat Generate Batch'),
        ta,
        h('div', { class: 'btn-row', style: 'justify-content:space-between' },
          h('button', { class: 'btn sm', onclick: () => { ta.value = def; useCustomChk.checked = false; toast('Reset ke default'); } }, 'Reset Default'),
          h('div', { class: 'btn-row' },
            h('button', { class: 'btn', onclick: close }, 'Cancel'),
            h('button', { class: 'btn primary', onclick: async () => {
              proj.settings.customPrompt = ta.value;
              proj.settings.useCustomPrompt = useCustomChk.checked;
              await ctx.store.put('projects', proj);
              if (onSaved) onSaved();
              toast('Prompt disimpan');
              close();
            } }, 'Save Prompt')
          )
        )
      )
    )
  );
  document.addEventListener('keydown', onKey);
  document.body.append(bg);
}
