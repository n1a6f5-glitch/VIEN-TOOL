// ui/state.js – Shared workspace state, the legacy-screen host bridge, and the persistent default workspace.
// The shell (ui/shell/) owns navigation; render() redraws only the active old screen's container.
import * as P from '../core/project.js';
import { h, lsGet, lsSet, logOut } from './dom.js';
import { appStore } from './store.js';
import { langOf, txtHintOf, newProjectSettings, runPrefsMigration } from './prefs.js';

export const ctx = {
  store: null,
  proj: null,
  snapshots: null,
  swReg: null,
  lastSummary: null,
  activeArchive: null,
  qcCache: null,
  qcRev: 1
};

const ls = { get: lsGet, set: lsSet };
const savedTool = lsGet('vien.tool');
export const S = {
  tool: ['extract', 'translate', 'repack', 'archive'].includes(savedTool) ? savedTool : 'extract',
  subtab: lsGet('vien.subtab') || 'batch',
  // Mirror of the active project's promptLang (see syncProjectPrefs); the old screens read it from here.
  lang: lsGet('vien.lang') === 'en' ? 'en' : 'id',
  astLang: lsGet('vien.astLang') || 'ja',
  scnLang: parseInt(lsGet('vien.scnLang') || '0', 10) || 0,
  tagless: lsGet('vien.tagless') === '1',
  onlyTranslatedZip: false,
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
  { id: 'extract', label: 'Extract' },
  { id: 'translate', label: 'Translate' },
  { id: 'repack', label: 'Repack' },
  { id: 'archive', label: 'Archives' }
];

let routes = {};
export function registerRoutes(map) { routes = map; }
export function markQcDirty() { ctx.qcRev++; ctx.qcCache = null; }

export function getEnginePrefs() {
  return { txtHint: txtHintOf(ctx.proj && ctx.proj.settings) };
}

export const defaultProjectSettings = () => newProjectSettings(ls);

// The project record may have been swapped by core's cache; S.lang follows the active project.
function syncProjectPrefs() {
  if (ctx.proj) S.lang = langOf(ctx.proj.settings);
}

// Writes a settings patch to the active project (used by Pengaturan); returns the saved project.
export async function saveProjectSettings(patch) {
  if (!ctx.proj) return null;
  ctx.proj = await P.ensureMigrated(ctx.store, ctx.proj.id);
  ctx.proj.settings = { ...(ctx.proj.settings || {}), ...patch };
  await ctx.store.put('projects', ctx.proj);
  syncProjectPrefs();
  return ctx.proj;
}

export async function ensureWorkspace(preferredId = null) {
  const list = await P.listProjects(ctx.store);
  const pid = preferredId || lsGet('vien.pid');
  let p = pid ? list.find(x => x.id === pid) : null;
  if (!p) p = list[0] || null;
  if (!p) {
    p = await P.createProject(ctx.store, 'Default Workspace', defaultProjectSettings());
    logOut(`Workspace "${p.name}" ready.`);
  }
  ctx.proj = await P.ensureMigrated(ctx.store, p.id);
  lsSet('vien.pid', ctx.proj.id);
  const activeId = ctx.proj.id;
  try {
    await runPrefsMigration(ctx.proj.settings, ls, {
      writeOthers: async every => {
        for (const other of list) {
          if (other.id === activeId) continue;
          const rec = await P.ensureMigrated(ctx.store, other.id);
          rec.settings = { ...(rec.settings || {}), ...every };
          await ctx.store.put('projects', rec);
        }
      },
      writeActive: saveProjectSettings
    });
  } catch (err) {
    // The workspace still opens; the migration is not marked done, so the next load retries it.
    logOut(`[ERR] Migrasi pengaturan lama gagal: ${err && err.message ? err.message : String(err)}`);
  }
  syncProjectPrefs();
  return ctx.proj;
}

export async function refreshStats() {
  if (!ctx.store || !ctx.proj) return;
  // Core's project cache can hold a newer record than ctx.proj (e.g. after an import); the counters
  // shown in the header must be the ones core keeps.
  ctx.proj = (await P.ensureMigrated(ctx.store, ctx.proj.id)) || ctx.proj;
  const files = await P.listFiles(ctx.store, ctx.proj.id);
  const s = ctx.proj.stats || { total: 0, done: 0 };
  const pct = s.total ? Math.round((s.done / s.total) * 100) : 0;
  setIfChanged('project', { id: ctx.proj.id, name: ctx.proj.name });
  setIfChanged('stats', { files: files.length, total: s.total || 0, done: s.done || 0, todo: s.todo || 0, draft: s.draft || 0, flag: s.flag || 0, pct });
  return { files, stats: s };
}

// Shallow equality so the store only changes (and the header only re-renders) on a real difference.
function setIfChanged(key, value) {
  const cur = appStore.get()[key];
  const same = cur && Object.keys(cur).length === Object.keys(value).length && Object.keys(value).every(k => Object.is(cur[k], value[k]));
  if (!same) appStore.set({ [key]: value });
}

// Kept for the old screens, which call it after saving a line: it now only refreshes the store
// (progress pill and nav badges) instead of rebuilding a nav bar.
export async function renderNav() {
  const info = await refreshStats();
  if (!info) return;
  const badges = {};
  if (info.files.length) badges.impor = info.files.length;
  if (info.stats.todo) badges.editor = info.stats.todo;
  if (ctx.activeArchive) badges.arsip = ctx.activeArchive.entries.length;
  setIfChanged('badges', badges);
}

// Opens another workspace the same way the Workspace modal's "Open" button does.
export async function switchProject(id) {
  ctx.proj = await P.ensureMigrated(ctx.store, id);
  lsSet('vien.pid', ctx.proj.id);
  markQcDirty();
  await render();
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

// Legacy host bridge. LegacyHost (ui/shell/legacy-host.js) hands its element over while an old screen's
// route is active; render() then draws only into that element.
let legacyEl = null;
let drawGen = 0;
let applied = { tool: S.tool, subtab: S.subtab };
let legacyNavigator = null;

// fn(tool, subtab) → true when it navigated to the route showing that screen (the new route draws itself).
export function setLegacyNavigator(fn) { legacyNavigator = fn; }

export function mountLegacyHost(el, legacy) {
  legacyEl = el;
  S.tool = legacy.tool;
  if (legacy.subtab) S.subtab = legacy.subtab;
  lsSet('vien.tool', S.tool);
  lsSet('vien.subtab', S.subtab);
  applied = { tool: S.tool, subtab: S.subtab };
  return render();
}

export function unmountLegacyHost(el) {
  if (legacyEl !== el) return;
  legacyEl = null;
  drawGen++;
}

export async function render() {
  if (!ctx.store) return;
  if (!ctx.proj) await ensureWorkspace();
  syncProjectPrefs();
  await renderNav();
  // Old screens switch screens by changing S.tool / S.subtab and calling render(); that is a navigation now.
  const asked = S.tool !== applied.tool || (S.tool === 'translate' && S.subtab !== applied.subtab);
  if (asked && legacyNavigator && legacyNavigator(S.tool, S.subtab)) return;
  if (!legacyEl) return;
  // Each draw gets a fresh container, like the old full render. The generation number marks older draws
  // still awaiting data as stale: their container is already detached, so they can never double the screen.
  const gen = ++drawGen;
  const container = h('div', { class: 'container' });
  legacyEl.replaceChildren(container);
  applied = { tool: S.tool, subtab: S.subtab };
  const fn = routes[S.tool] || routes.extract;
  try {
    if (fn) await fn(container);
  } catch (err) {
    if (gen === drawGen) logOut(`[ERR] ${S.tool}: ${err && err.message ? err.message : String(err)}`);
  }
}
