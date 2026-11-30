// ui/state.js – Shared workspace state, tool routing, and persistent default workspace bootstrap.
import * as P from '../core/project.js';
import { $, h, lsGet, lsSet, logOut } from './dom.js';

export const ctx = {
  store: null,
  proj: null,
  swReg: null,
  installEvt: null,
  lastSummary: null,
  activeArchive: null, // { name, handler, entries, source, bytes }
  qcCache: null,
  qcRev: 1
};

export const S = {
  tool: lsGet('vien.tool') || 'extract',
  engine: lsGet('vien.engine') || 'auto',
  lang: lsGet('vien.lang') || 'id',
  astLang: lsGet('vien.astLang') || 'ja',
  scnLang: parseInt(lsGet('vien.scnLang') || '0', 10) || 0,
  tagless: lsGet('vien.tagless') === '1',
  onlyTranslatedZip: false,
  // Editor & Batch state
  fid: '',
  folder: '',
  status: '',
  q: '',
  onlyChoices: false,
  page: 1,
  showVnPreview: lsGet('vien.preview') === '1',
  batchFrom: null,
  batchStatus: 'todo',
  qcFilter: 'all',
  qcPage: 1
};

export const TOOLS = [
  { id: 'extract', label: 'Extract Script', sub: 'Extract scripts or .pfs/.xp3 archives into clean AI-ready lines' },
  { id: 'repack', label: 'Insert / Repack', sub: 'Apply translations, restore quotes/wrap, verify & export scripts' },
  { id: 'archive', label: 'Archive', sub: 'Inspect, extract, and pack .pfs / .xp3 game archives' },
  { id: 'batch', label: 'Batch & Glossary', sub: 'Split AI prompt batches, apply 1:1 lines, and manage JP=TL glossary' },
  { id: 'editor', label: 'Editor & QC', sub: 'Inspect lines, edit choices, find/replace, and scan tag/JP errors' }
];

let routes = {};
export function registerRoutes(map) { routes = map; }

export function markQcDirty() { ctx.qcRev++; ctx.qcCache = null; }

export function getEnginePrefs() {
  if (S.engine === 'kirikiri') return { txtHint: 'kirikiri' };
  if (S.engine === 'artemis') return { txtHint: 'artemis' };
  return { txtHint: 'auto' };
}

export async function ensureWorkspace(preferredId = null) {
  const list = await P.listProjects(ctx.store);
  const pid = preferredId || lsGet('vien.pid');
  let p = pid ? list.find(x => x.id === pid) : null;
  if (!p) p = list[0] || null;
  if (!p) {
    p = await P.createProject(ctx.store, 'Default Workspace', {
      quoteMode: 'keep',
      wrapWidth: 0,
      wrapSep: 'auto',
      promptLang: S.lang === 'en' ? 'en' : 'id',
      qcPromptLang: S.lang === 'en' ? 'en' : 'id',
      batchSize: 300
    });
    logOut(`Initialized workspace "${p.name}".`);
  }
  ctx.proj = await P.ensureMigrated(ctx.store, p.id);
  lsSet('vien.pid', ctx.proj.id);
  return ctx.proj;
}

export async function switchProject(id) {
  ctx.proj = await P.ensureMigrated(ctx.store, id);
  if (ctx.proj) lsSet('vien.pid', ctx.proj.id);
  S.fid = '';
  S.folder = '';
  S.page = 1;
  ctx.lastSummary = null;
  markQcDirty();
  await render();
}

export async function refreshSidebarStats() {
  if (!ctx.store || !ctx.proj) return;
  const files = await P.listFiles(ctx.store, ctx.proj.id);
  const s = ctx.proj.stats || { total: 0, done: 0 };
  const pct = s.total ? Math.round((s.done / s.total) * 100) : 0;
  const meta = $('#status-meta');
  if (meta) meta.textContent = `${files.length} files · ${s.done}/${s.total} (${pct}%)`;
  const pctFill = $('#bar-fill');
  if (pctFill) pctFill.style.width = `${pct}%`;
  return { files, stats: s };
}

export async function renderNav() {
  const nav = $('#nav');
  if (!nav) return;
  const info = await refreshSidebarStats();
  const fileCount = info ? info.files.length : 0;
  const todoCount = info ? (info.stats.todo || 0) : 0;

  nav.replaceChildren(...TOOLS.map(t => {
    let badge = '';
    if (t.id === 'extract' && fileCount) badge = String(fileCount);
    else if (t.id === 'batch' && todoCount) badge = String(todoCount);
    else if (t.id === 'archive' && ctx.activeArchive) badge = String(ctx.activeArchive.entries.length);

    return h('button', {
      class: 'nav-item' + (S.tool === t.id ? ' on' : ''),
      onclick: () => {
        S.tool = t.id;
        lsSet('vien.tool', t.id);
        render();
      }
    }, h('span', {}, t.label), badge ? h('span', { class: 'nav-badge' }, badge) : null);
  }));
}

export function sanitizeScope(files) {
  if (S.fid && !files.some(f => f.id === S.fid)) S.fid = '';
  if (S.folder) {
    const prefix = S.folder + '/';
    if (!files.some(f => (f.path || f.name).startsWith(prefix))) S.folder = '';
  }
}

export function resolveScopeFids(files) {
  return P.resolveScopeFids(files, { fid: S.fid, folder: S.folder });
}

export function buildScopeSelect(files, onChange) {
  sanitizeScope(files);
  const dirs = new Set();
  for (const f of files) {
    const p = f.path || f.name;
    const idx = p.lastIndexOf('/');
    if (idx > 0) dirs.add(p.slice(0, idx));
  }
  const sel = h('select', {
    class: 'inp',
    onchange: () => {
      const v = sel.value;
      if (!v) { S.fid = ''; S.folder = ''; }
      else if (v.startsWith('d:')) { S.fid = ''; S.folder = v.slice(2); }
      else if (v.startsWith('f:')) { S.fid = v.slice(2); S.folder = ''; }
      if (onChange) onChange();
    }
  },
    h('option', { value: '', selected: !S.fid && !S.folder }, `All Files (${files.length})`),
    ...[...dirs].sort().map(d => h('option', { value: 'd:' + d, selected: S.folder === d }, `Folder: ${d}/`)),
    ...files.map(f => h('option', { value: 'f:' + f.id, selected: S.fid === f.id }, f.path || f.name))
  );
  return sel;
}

export async function render() {
  const view = $('#view');
  if (!view || !ctx.store) return;
  if (!ctx.proj) await ensureWorkspace();
  const meta = TOOLS.find(t => t.id === S.tool) || TOOLS[0];
  $('#tool-title').textContent = meta.label;
  $('#tool-sub').textContent = meta.sub;
  await renderNav();
  view.replaceChildren();
  const fn = routes[S.tool] || routes.extract;
  try {
    if (fn) await fn(view);
  } catch (err) {
    logOut(`[ERR] ${S.tool}: ${err && err.message ? err.message : String(err)}`);
  }
}
