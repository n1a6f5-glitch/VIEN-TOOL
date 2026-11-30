// ui/archive.js – Archive tool: inspect .pfs / .xp3, extract to ZIP or send scripts to Extract, and pack folders/workspace.
import * as P from '../core/project.js';
import { ARCHIVE_HANDLERS, ARCHIVE_PACK_TARGETS, detectArchive, packByTargetId, getArchiveAcceptExts } from '../core/archives/index.js';
import { BlobSource, memorySource } from '../core/io/source.js';
import { zip } from '../core/zip.js';
import { h, toast, toastError, download, withBusy, createProgressBox, collectDroppedItems, logOut } from './dom.js';
import { ctx, S, getEnginePrefs, markQcDirty, render, renderNav } from './state.js';

const SCRIPT_RE = /\.(ks|txt|ast|scn|json)$/i;

function fmtSize(n) {
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1048576).toFixed(2) + ' MB';
}

function stripTop(p) {
  const s = String(p || '').replace(/\\/g, '/');
  const i = s.indexOf('/');
  return i >= 0 ? s.slice(i + 1) : s;
}

export async function renderArchive(v) {
  let filterText = '';
  const progHolder = h('div');

  async function loadArchiveFile(file) {
    const src = file instanceof File ? BlobSource(file) : memorySource(new Uint8Array(await file.arrayBuffer()), file.name);
    const handler = await detectArchive(src);
    if (!handler) {
      toast('Unsupported archive format');
      logOut(`[ERR] Unsupported archive: ${file.name}`);
      return;
    }
    const info = await handler.inspect(src);
    ctx.activeArchive = { name: file.name, handler, entries: info.entries, source: src, meta: info.meta };
    logOut(`Opened ${file.name} (${handler.label}): ${info.entries.length} entries.`);
    await render();
  }

  const arcInp = h('input', {
    type: 'file',
    accept: getArchiveAcceptExts(),
    hidden: true,
    onchange: () => {
      const f = arcInp.files[0];
      arcInp.value = '';
      if (f) loadArchiveFile(f).catch(e => toastError('Open archive failed', e));
    }
  });

  const folderPackInp = h('input', {
    type: 'file',
    webkitdirectory: true,
    multiple: true,
    hidden: true,
    onchange: async () => {
      const list = [...folderPackInp.files];
      folderPackInp.value = '';
      if (!list.length) return;
      const pb = createProgressBox('Packing folder');
      progHolder.replaceChildren(pb.box);
      try {
        const entries = [];
        for (let i = 0; i < list.length; i++) {
          const f = list[i];
          pb.update(i + 1, list.length, f.name);
          entries.push({ path: f.webkitRelativePath ? stripTop(f.webkitRelativePath) : f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
        }
        const res = await packByTargetId(packSel.value, entries, { onProgress: p => pb.update(p.index, p.total, p.path) });
        download(res.defaultName, res.bytes);
        logOut(`Packed ${entries.length} files from folder into ${res.defaultName} (${fmtSize(res.bytes.length)}).`);
      } catch (err) { toastError('Pack failed', err); }
    }
  });

  const pathInp = h('input', {
    class: 'inp grow',
    readOnly: true,
    placeholder: 'Select or drop an archive (' + ARCHIVE_HANDLERS.map(a => a.exts.join(', ')).join(', ') + ')...',
    value: ctx.activeArchive ? `${ctx.activeArchive.name} (${ctx.activeArchive.handler.label}, ${ctx.activeArchive.entries.length} files)` : ''
  });

  const drop = h('div', {
    class: 'drop-box',
    onclick: () => arcInp.click(),
    ondragover: e => { e.preventDefault(); drop.classList.add('over'); },
    ondragleave: () => drop.classList.remove('over'),
    ondrop: async e => {
      e.preventDefault();
      drop.classList.remove('over');
      const { items } = await collectDroppedItems(e.dataTransfer);
      if (items.length && items[0].file) await loadArchiveFile(items[0].file).catch(err => toastError('Open failed', err));
    }
  },
    h('div', {},
      h('div', { style: 'font-weight:600' }, 'Drop .pfs or .xp3 archive here'),
      h('div', { class: 'dim' }, 'Supported: ' + ARCHIVE_HANDLERS.map(a => `${a.label} (${a.exts.join(' ')})`).join(' · '))
    ),
    h('span', { class: 'badge' }, ctx.activeArchive ? `${ctx.activeArchive.entries.length} files` : 'No archive')
  );

  const packSel = h('select', { class: 'inp' },
    ...ARCHIVE_PACK_TARGETS.map(t => h('option', { value: t.id }, `Target: ${t.label}`))
  );

  const packFolderBtn = h('button', { class: 'btn', onclick: () => folderPackInp.click() }, 'Pack Folder...');

  const stack = h('div', { class: 'form-stack' },
    h('div', { class: 'field-group' },
      h('label', { class: 'field-label' }, 'Archive File (.pfs / .xp3)'),
      h('div', { class: 'input-row' },
        pathInp,
        h('button', { class: 'btn primary', onclick: () => arcInp.click() }, 'Open Archive'),
        arcInp
      )
    ),
    drop,
    h('div', { class: 'btn-row' }, packSel, packFolderBtn, folderPackInp),
    progHolder
  );
  v.append(stack);

  const arc = ctx.activeArchive;
  if (!arc) return;

  const filterInp = h('input', {
    class: 'inp grow',
    placeholder: 'Filter archive paths (e.g. .ast, scenario/)...',
    oninput: () => { filterText = filterInp.value.trim().toLowerCase(); paintTable(); }
  });

  const extractAllBtn = h('button', {
    class: 'btn primary',
    onclick: () => withBusy(extractAllBtn, 'Extracting...', async () => {
      const list = filterText ? arc.entries.filter(e => e.path.toLowerCase().includes(filterText)) : arc.entries;
      const pb = createProgressBox('Extracting archive to ZIP');
      progHolder.replaceChildren(pb.box);
      const out = [];
      for (let i = 0; i < list.length; i++) {
        pb.update(i + 1, list.length, list[i].path);
        const bytes = await arc.handler.extract(arc.source, list[i]);
        out.push({ name: list[i].path, data: bytes });
      }
      download(`${arc.name}-extracted.zip`, zip(out), 'application/zip');
      logOut(`Extracted ${out.length} files from ${arc.name} to ZIP.`);
    })
  }, 'Extract Filtered (.zip)');

  const sendScriptsBtn = h('button', {
    class: 'btn',
    onclick: () => withBusy(sendScriptsBtn, 'Loading...', async () => {
      const scripts = arc.entries.filter(e => SCRIPT_RE.test(e.path));
      if (!scripts.length) return toast('No scripts found in archive');
      const pb = createProgressBox('Sending scripts to Extract');
      progHolder.replaceChildren(pb.box);
      const items = [];
      for (let i = 0; i < scripts.length; i++) {
        pb.update(i + 1, scripts.length, scripts[i].path);
        items.push({ name: scripts[i].path.split('/').pop(), path: scripts[i].path, bytes: await arc.handler.extract(arc.source, scripts[i]) });
      }
      const { txtHint } = getEnginePrefs();
      const sum = await P.importFolderBatch(ctx.store, ctx.proj.id, items, {
        txtHint,
        scnLang: S.scnLang,
        astLang: S.astLang,
        onDuplicate: 'update',
        onProgress: p => pb.update(p.index, p.total, p.path)
      });
      markQcDirty();
      ctx.proj = await P.ensureMigrated(ctx.store, ctx.proj.id);
      logOut(`Sent ${scripts.length} scripts from ${arc.name} to workspace (${sum.totalEntries} lines).`);
      S.tool = 'extract';
      await render();
    })
  }, 'Send Scripts to Extract');

  const tbody = h('tbody');
  function paintTable() {
    const list = filterText ? arc.entries.filter(e => e.path.toLowerCase().includes(filterText)) : arc.entries;
    const shown = list.slice(0, 300);
    tbody.replaceChildren(...shown.map(e => h('tr', {},
      h('td', { class: 'mono' }, e.path),
      h('td', {}, e.encrypted ? h('span', { class: 'badge err' }, 'Encrypted') : (SCRIPT_RE.test(e.path) ? h('span', { class: 'badge ok' }, 'Script') : h('span', { class: 'badge' }, 'Asset'))),
      h('td', { class: 'mono' }, fmtSize(e.size || 0)),
      h('td', { style: 'text-align:right' },
        h('button', {
          class: 'btn sm',
          disabled: !!e.encrypted,
          onclick: async () => {
            try {
              const bytes = await arc.handler.extract(arc.source, e);
              download(e.path.split('/').pop(), bytes);
            } catch (err) { toastError('Extract failed', err); }
          }
        }, 'Extract')
      )
    )));
  }
  paintTable();

  v.append(
    h('div', { class: 'input-row', style: 'margin-top:16px;max-width:980px' }, filterInp, extractAllBtn, sendScriptsBtn),
    h('div', { class: 'tbl-wrap', style: 'margin-top:10px;max-width:980px' },
      h('table', {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Path'), h('th', {}, 'Type'), h('th', {}, 'Size'), h('th', { style: 'text-align:right' }, 'Action'))),
        tbody
      )
    )
  );
  await renderNav();
}
