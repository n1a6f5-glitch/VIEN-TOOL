// core/project.js – project model on top of a store (core/db.js): import scripts, edit translations, batch export/apply, repack.
import { uid } from './db.js';
import { runImportScript as importScript, runExportScript as exportScript } from './engine-bridge.js';
import { LINE_RE, parseBatchUnified, formatBatchLine, formatFileHeader, padGlobalId, detectEntryKind, isNarrationSpeaker, isChoiceSpeaker } from './batch.js';
export { isNarrationSpeaker, isChoiceSpeaker };
import { sortGls, applyGls } from './util.js';
import { analyzeTagSafety, stripTagsForAi, fixTags, validate, glossaryRules, CRIT_TYPES } from './qc.js';
import { matchVndb, buildGls } from './vndb.js';
import { createLog, summarizeLog, formatLog } from './log.js';
import { matchEntries } from './match.js';
// A cycle (punctuation.js reads helpers from this module); both sides only use the other inside functions.
import { DEFAULT_PUNCT_RULES, punctInEntry } from './services/punctuation.js';

export const SCHEMA_VERSION = 2;
export const STATUS = ['todo', 'draft', 'done', 'flag'];
export const SCRIPT_EXTS = ['.ks', '.txt', '.ast', '.scn', '.json'];

export const DEFAULT_PROMPTS = {
  en: [
    'Translate the following Japanese Visual Novel script into natural, fluent English. Preserve the original meaning, character personalities, tone, and scene context.',
    'Formatting rules:',
    '- Preserve all --- FILE: ... --- headers and line IDs exactly.',
    '- Keep the original speaker prefix ([Name] or (Narasi)) unchanged.',
    '- Translate character dialogue naturally as spoken English, and narration as fluent narrative prose.',
    '- Maintain a strict 1:1 line correspondence. Never merge, split, reorder, or omit lines.',
    '- Preserve all control markers and formatting tags, including <BR>, <T1>, and similar markers, exactly as they appear.',
    '- Always preserve Japanese corner brackets 「」 and 『』 verbatim — never replace them with ASCII "..." quotes.',
    '- Output only the translated script. No explanations or additional commentary.',
    '- Wrap the entire translated output in a single Markdown code block. Do not use multiple code blocks.',
    'Interpret ambiguous expressions according to the surrounding context rather than translating them literally. Preserve subtext, implications, and character-specific speech patterns without adding meaning that isn\'t present in the original.'
  ].join('\n'),
  id: [
    'Terjemahkan naskah Visual Novel Jepang berikut ke dalam Bahasa Indonesia yang alami dan luwes. Pertahankan makna asli, kepribadian karakter, nada bicara, dan konteks adegan.',
    'Aturan format:',
    '- Pertahankan semua header --- FILE: ... --- dan nomor ID baris secara persis.',
    '- Jangan ubah prefix pembicara ([Nama] atau (Narasi)).',
    '- Terjemahkan dialog karakter secara alami layaknya percakapan lisan, dan narasi sebagai prosa naratif yang mengalir.',
    '- Pertahankan kesesuaian baris 1:1 secara ketat. Jangan menggabungkan, memecah, mengubah urutan, atau melewati baris mana pun.',
    '- Pertahankan semua penanda kontrol dan tag format, termasuk <BR>, <T1>, dan penanda serupa persis seperti aslinya.',
    '- Selalu pertahankan tanda kutip Jepang 「」 dan 『』 apa adanya — jangan pernah menggantinya dengan kutip biasa "...".',
    '- Keluarkan hanya naskah hasil terjemahan. Tanpa penjelasan atau komentar tambahan.',
    '- Bungkus seluruh hasil terjemahan dalam satu blok kode Markdown tunggal (single Markdown code block). Jangan gunakan banyak blok kode.',
    'Tafsirkan ungkapan yang ambigu sesuai konteks kalimat di sekitarnya, bukan diterjemahkan secara harfiah kata per kata. Pertahankan subteks, implikasi, dan ciri khas gaya bicara tiap karakter tanpa menambahkan makna yang tidak ada di teks asli.'
  ].join('\n')
};

export const DEFAULT_QC_PROMPTS = {
  en: [
    'Review, polish, and edit the following translated Visual Novel script lines using the original Japanese source (`# JP:`) and Glossary as reference.',
    'Polishing & formatting rules:',
    '- Refine stiff, awkward, or overly literal translations into natural, fluent English while remaining faithful to the original Japanese meaning, subtext, and character voice.',
    '- Translate character dialogue ([Name]) as natural spoken English and narration ((Narasi)) as smooth narrative prose.',
    '- Enforce strict consistency with the provided Glossary for character names and terms, and translate any remaining untranslated Japanese text.',
    '- Preserve all --- FILE: ... --- headers, line IDs, speaker prefixes ([Name] or (Narasi)), and formatting tags (<BR>, <T1>, etc.) with a strict 1:1 line correspondence.',
    '- Do not include the `# JP:` or `# [QC ...]` reference comment lines in your output.',
    '- Output only the polished script lines with no explanations, wrapped in a single Markdown code block.'
  ].join('\n'),
  id: [
    'Tinjau, poles, dan perbaiki kualitas terjemahan naskah Visual Novel berikut dengan mengacu pada teks Jepang asli (`# JP:`) dan Kamus (Glossary).',
    'Aturan pemolesan & format:',
    '- Perhalus kalimat yang kaku, janggal, atau terlalu harfiah menjadi Bahasa Indonesia yang alami dan luwes tanpa mengubah makna asli, subteks, maupun ciri khas bicara karakter.',
    '- Pastikan dialog karakter ([Nama]) terdengar seperti percakapan lisan yang hidup dan narasi ((Narasi)) mengalir sebagai prosa naratif.',
    '- Pastikan konsistensi penuh dengan Kamus (Glossary) untuk nama karakter dan istilah, serta terjemahkan huruf Jepang yang masih tersisa.',
    '- Pertahankan semua header --- FILE: ... ---, nomor ID baris, prefix pembicara ([Nama] atau (Narasi)), dan tag format (<BR>, <T1>, dll.) secara persis 1:1.',
    '- Jangan sertakan baris komentar referensi `# JP:` atau `# [QC ...]` di dalam hasil akhir.',
    '- Keluarkan hanya baris terjemahan yang sudah dipoles tanpa komentar tambahan, dibungkus dalam satu blok kode Markdown tunggal.'
  ].join('\n')
};

function formatGlossaryForPrompt(glossary, text, lang) {
  const all = Object.entries(glossary || {}).filter(([k, v]) => k && v && v.trim());
  if (!all.length) return '';
  const matched = all.filter(([k, v]) => text.includes(k) || text.includes(v.trim()));
  const chosen = matched.length ? matched : all.slice(0, 150);
  return '\n\n' + (lang === 'id' ? 'Glossary / Kamus:' : 'Glossary:') + '\n' + chosen.map(([k, v]) => `- ${k} = ${v.trim()}`).join('\n');
}

export function fixTagSpacing(text) {
  if (!text) return '';
  return String(text).replace(/([A-Za-z0-9])((?:<T\d+>)+)(?=[A-Za-z0-9])/g, '$1 $2');
}

export function buildBatchPrompt(lang, { glossary = {}, batchText = '', customPrompt = '', includeGlossary = false } = {}) {
  if (!lang || lang === 'none' || !batchText) return batchText;
  const base = lang === 'custom'
    ? (customPrompt && customPrompt.trim() ? customPrompt.trim() : DEFAULT_PROMPTS.en)
    : (DEFAULT_PROMPTS[lang] || DEFAULT_PROMPTS.en);
  const glsBlock = includeGlossary ? formatGlossaryForPrompt(glossary, batchText, lang) : '';
  return `=== PROMPT AI ===\n${base}${glsBlock}\n=== NASKAH / SCRIPT ===\n${batchText}`;
}

export function buildQcPrompt(lang, { glossary = {}, qcText = '', customPrompt = '', includeGlossary = false } = {}) {
  if (!lang || lang === 'none' || !qcText) return qcText;
  const base = lang === 'custom'
    ? (customPrompt && customPrompt.trim() ? customPrompt.trim() : DEFAULT_QC_PROMPTS.en)
    : (DEFAULT_QC_PROMPTS[lang] || DEFAULT_QC_PROMPTS.en);
  const glsBlock = includeGlossary ? formatGlossaryForPrompt(glossary, qcText, lang) : '';
  return `=== PROMPT QC AI ===\n${base}${glsBlock}\n=== DAFTAR BARIS QC ===\n${qcText}`;
}

export function stripPromptHeader(text) {
  if (!text) return '';
  return String(text)
    .replace(/^=== PROMPT (?:QC )?AI ===[\s\S]*?=== (?:NASKAH \/ SCRIPT|DAFTAR BARIS QC) ===\r?\n?/i, '')
    .split(/\r?\n/)
    .filter(line => !/^\s*```/.test(line) && !/^\s*#\s*(?:\[QC\b|JP:)/i.test(line))
    .join('\n');
}

export function stripAllTagsForAi(text) {
  if (!text) return '';
  return String(text).replace(/<T\d+>/g, '').replace(/\s{2,}/g, ' ').trim();
}

const tagsOf = s => (s.match(/<T\d+>/g) || []).sort().join('');
const emptyStats = () => ({ total: 0, todo: 0, draft: 0, done: 0, flag: 0 });
const PUT_CHUNK = 2000;

const collator = new globalThis.Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

// Per-store in-memory metadata cache for O(1) stats() and listFiles()
const _metaCache = new globalThis.WeakMap();
function getCache(store, pid) {
  let m = _metaCache.get(store);
  if (!m) { m = new Map(); _metaCache.set(store, m); }
  let c = m.get(pid);
  if (!c) { c = { proj: null, files: null }; m.set(pid, c); }
  return c;
}
function invalidateCache(store, pid) {
  const m = _metaCache.get(store);
  if (m) {
    if (pid) m.delete(pid);
    else m.clear();
  }
}

export function normPath(p) {
  return String(p || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+/g, '/').trim();
}

export function baseName(p) {
  const n = normPath(p);
  const idx = n.lastIndexOf('/');
  return idx >= 0 ? n.slice(idx + 1) : n;
}

export function dirName(p) {
  const n = normPath(p);
  const idx = n.lastIndexOf('/');
  return idx >= 0 ? n.slice(0, idx) : '';
}

// Natural path comparator keeping folder hierarchy grouped and sorting a2 before a10
export function naturalPathCompare(a, b) {
  const pa = normPath(a).split('/'), pb = normPath(b).split('/');
  const len = Math.min(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const isFileA = i === pa.length - 1, isFileB = i === pb.length - 1;
    if (isFileA !== isFileB) return isFileA ? 1 : -1;
    const c = collator.compare(pa[i], pb[i]);
    if (c !== 0) return c;
  }
  return pa.length - pb.length;
}

function applyStatDelta(statsObj, oldSt, newSt) {
  if (!statsObj || oldSt === newSt) return;
  if (oldSt && statsObj[oldSt] > 0) statsObj[oldSt]--;
  if (newSt && newSt in statsObj) statsObj[newSt]++;
}

// Per-project side tables (schema v3); they hold no data a project's files still need once it is cleared.
const PID_SIDE_TABLES = ['history', 'batches', 'orphans'];

async function putEntriesChunked(store, entries) {
  if (!entries.length) return;
  if (entries.length <= PUT_CHUNK) {
    await store.putMany('entries', entries);
    return;
  }
  for (let i = 0; i < entries.length; i += PUT_CHUNK) {
    await store.putMany('entries', entries.slice(i, i + PUT_CHUNK));
  }
}

export async function createProject(store, name, settings = {}) {
  const p = {
    id: uid(),
    name: name || 'New Project',
    schemaVersion: SCHEMA_VERSION,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    nextGid: 1,
    nextOrder: 1,
    stats: emptyStats(),
    glossary: {},
    settings: { fmt: 'v25b', batchSize: 100, wrapWidth: 0, wrapSep: 'auto', maxLen: 0, promptLang: 'en', qcPromptLang: 'en', ...settings }
  };
  await store.put('projects', p);
  const c = getCache(store, p.id);
  c.proj = p;
  c.files = [];
  return p;
}

export const listProjects = async store => (await store.all('projects')).sort((a, b) => b.updatedAt - a.updatedAt);

export async function deleteProject(store, pid, opts = {}) {
  invalidateCache(store, pid);
  const delOpts = opts && opts.onProgress ? { onProgress: opts.onProgress } : undefined;
  await store.deleteWhere('entries', 'pid', pid, delOpts);
  await store.deleteWhere('files', 'pid', pid);
  try { await store.deleteWhere('blobs', 'pid', pid); } catch (e) { /* ignore if old store */ }
  try { await store.delete('handles', pid); } catch (e) { /* ignore */ }
  for (const tb of PID_SIDE_TABLES) await store.deleteWhere(tb, 'pid', pid);
  await store.delete('projects', pid);
}

async function touch(store, p) {
  p.updatedAt = Date.now();
  await store.put('projects', p);
  getCache(store, p.id).proj = p;
}

// ensureMigrated hands out the cached project object itself; callers that change it before an atomic
// write work on this copy so a failed batch cannot leave the cache ahead of the database.
const draftProject = p => (p ? structuredClone(p) : p);

// Writes `ops` and the project record in one atomic batch; the cache adopts `p` only once it is durable.
async function commitWithProject(store, p, ops) {
  p.updatedAt = Date.now();
  await store.batch([...ops, { op: 'put', table: 'projects', rec: p }]);
  getCache(store, p.id).proj = p;
}

// ── Undo history (schema v3 `history` table) ─────────────
const HISTORY_MAX = 20;
const undoItem = e => ({ id: e.id, tgt: e.tgt, tgtName: e.tgtName, status: e.status, note: e.note });
const byNewest = (a, b) => b.ts - a.ts;

// Ops that push one history item and drop the oldest beyond HISTORY_MAX; callers put them in the same batch as the
// entry changes so an undo step can never exist without its change (or the other way round).
async function historyOps(store, pid, { kind, label, items, ...extra }) {
  const rows = (await store.where('history', 'pid', pid)).sort(byNewest);
  // Strictly increasing ts keeps the stack order exact even for operations within the same millisecond.
  const ts = Math.max(Date.now(), rows.length ? rows[0].ts + 1 : 0);
  const ops = [{ op: 'put', table: 'history', rec: { id: uid(), pid, ts, kind, label, items, ...extra } }];
  for (const old of rows.slice(HISTORY_MAX - 1)) ops.push({ op: 'delete', table: 'history', id: old.id });
  return ops;
}

async function newestHistory(store, pid) {
  const rows = (await store.where('history', 'pid', pid)).sort(byNewest);
  return rows[0] || null;
}

const clip = (s, n = 30) => { const t = String(s ?? ''); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

// Full recount & lazy v1->v2 migration: splits inline file.bytes/tagStore into `blobs` table and rebuilds cached counters.
export async function recount(store, pid) {
  invalidateCache(store, pid);
  const p = await store.get('projects', pid);
  if (!p) return emptyStats();
  const files = await store.where('files', 'pid', pid);
  const entries = await store.where('entries', 'pid', pid);
  const fStats = new Map();
  for (const f of files) fStats.set(f.id, emptyStats());
  const pStats = emptyStats();
  for (const e of entries) {
    const st = STATUS.includes(e.status) ? e.status : 'todo';
    pStats.total++;
    pStats[st]++;
    const fs = fStats.get(e.fid);
    if (fs) { fs.total++; fs[st]++; }
  }
  const updatedFiles = [], newBlobs = [];
  for (const f of files) {
    const fs = fStats.get(f.id) || emptyStats();
    let changed = false;
    if (f.bytes !== undefined || f.tagStore !== undefined) {
      newBlobs.push({ id: f.id, pid, bytes: f.bytes, tagStore: f.tagStore || {} });
      delete f.bytes;
      delete f.tagStore;
      changed = true;
    }
    const np = normPath(f.path || f.name);
    if (f.path !== np) { f.path = np; changed = true; }
    if (f.entryCount !== fs.total || JSON.stringify(f.stats) !== JSON.stringify(fs)) {
      f.entryCount = fs.total;
      f.stats = fs;
      changed = true;
    }
    if (!f.logStatus) {
      f.logStatus = f.importLog ? summarizeLog(f.importLog) : (f.kind === 'scn' && fs.total === 0 ? 'warn' : 'ok');
      changed = true;
    }
    if (changed) updatedFiles.push(f);
  }
  if (newBlobs.length) await store.putMany('blobs', newBlobs);
  if (updatedFiles.length) await store.putMany('files', updatedFiles);
  p.stats = pStats;
  p.schemaVersion = SCHEMA_VERSION;
  await store.put('projects', p);
  const c = getCache(store, pid);
  c.proj = p;
  c.files = files.sort((a, b) => a.order - b.order).map(({ bytes: _b, tagStore: _t, ...f }) => ({ ...f, path: normPath(f.path || f.name), stats: f.stats || emptyStats() }));
  return { ...pStats };
}

export async function ensureMigrated(store, pid) {
  const c = getCache(store, pid);
  if (c.proj && c.proj.schemaVersion === SCHEMA_VERSION && c.proj.stats && typeof c.proj.stats.total === 'number' && !c.proj.lastUndo) {
    return c.proj;
  }
  let p = await store.get('projects', pid);
  if (!p) return null;
  if (p.schemaVersion !== SCHEMA_VERSION || !p.stats || typeof p.stats.total !== 'number') {
    await recount(store, pid);
    p = getCache(store, pid).proj || await store.get('projects', pid);
  } else {
    c.proj = p;
  }
  if (p && p.lastUndo) await migrateLastUndo(store, p);
  return getCache(store, pid).proj || p;
}

// Pre-v3 projects kept a single undo step on the record; it becomes the only history item, in the same batch that
// drops the field, so the step is neither lost nor duplicated.
async function migrateLastUndo(store, pc) {
  const p = draftProject(pc);
  const { ts, items } = p.lastUndo;
  delete p.lastUndo;
  const ops = Array.isArray(items) && items.length
    ? [{ op: 'put', table: 'history', rec: { id: uid(), pid: p.id, ts: typeof ts === 'number' ? ts : Date.now(), kind: 'batch', label: 'Perubahan sebelumnya', items } }]
    : [];
  await store.batch([...ops, { op: 'put', table: 'projects', rec: p }]);
  getCache(store, p.id).proj = p;
}

export async function getFileBlob(store, f) {
  if (!f) return null;
  if (f.bytes !== undefined && f.tagStore !== undefined) return { id: f.id, pid: f.pid, bytes: f.bytes, tagStore: f.tagStore };
  const b = await store.get('blobs', f.id);
  if (b) return b;
  return { id: f.id, pid: f.pid, bytes: f.bytes || new Uint8Array(0), tagStore: f.tagStore || {} };
}

// Import one script: extract with the project glossary, store original bytes + tagStore in `blobs`, metadata in `files`, entries in `entries`.
export async function addFile(store, pid, name, bytes, opts = {}) {
  const p = draftProject(await ensureMigrated(store, pid)); if (!p) throw new Error('Proyek tidak ada');
  const sg = sortGls(p.glossary || {});
  const relPath = normPath(opts.path || name);
  const bName = baseName(relPath) || name;
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const log = opts.log || createLog({ cap: 500, meta: { name: bName, path: relPath, size: u8.length } });
  const ex = await importScript(bName, u8, { sg, ...opts, log });
  const fid = uid();
  const entries = [];
  const initTr = ex.initialTranslations || null;
  const fStats = { total: 0, todo: 0, draft: 0, done: 0, flag: 0 };
  for (const l of ex.lines) {
    const m = LINE_RE.exec(l); if (!m) continue;
    const idx = m[1], body = m[4] || '', nm = m[2];
    const init = initTr && initTr[idx];
    const hasInit = !!(init && init.tgt && init.tgt.trim());
    const st = hasInit ? 'done' : 'todo';
    entries.push({
      id: uid(), pid, fid, idx, gid: p.nextGid++,
      name: nm, src: body,
      tgt: hasInit ? init.tgt : '',
      tgtName: hasInit ? (init.tgtName || '') : '',
      status: st,
      kind: detectEntryKind(nm, body)
    });
    fStats.total++;
    fStats[st]++;
  }
  if (ex.kind === 'scn' && entries.length === 0 && summarizeLog(log) === 'ok') {
    log.warn('entries', 'Berkas .scn menghasilkan 0 entri teks');
  }
  const logJson = log.toJSON ? log.toJSON() : { entries: log.entries || [], status: summarizeLog(log) };
  const file = {
    id: fid, pid, name: bName, path: relPath, size: u8.length,
    kind: ex.kind, meta: ex.meta, order: p.nextOrder++,
    entryCount: entries.length, stats: fStats,
    logStatus: summarizeLog(logJson), importLog: logJson
  };
  p.stats.total += fStats.total;
  p.stats.todo += fStats.todo;
  p.stats.done += fStats.done;
  await commitWithProject(store, p, [
    { op: 'put', table: 'blobs', rec: { id: fid, pid, bytes: new Uint8Array(u8), tagStore: ex.tagStore } },
    { op: 'put', table: 'files', rec: file },
    { op: 'putMany', table: 'entries', recs: entries }
  ]);
  const c = getCache(store, pid);
  if (c.files) c.files.push({ ...file });
  return { file, count: entries.length, skipped: ex.skipped || [], log: logJson };
}

const NOTE_TAGS = 'tag <T#> tidak cocok';
const NOTE_SIMILAR = 'sumber berubah, periksa ulang';
const SAMPLE_CAP = 20;
const hasText = s => !!(s && s.trim());
const clip60 = s => [...String(s || '')].slice(0, 60).join('');

// Computes a full re-import of file `f` in memory and writes nothing. It advances `p.nextGid` and
// `p.stats`, so callers hand it a draft copy of the project (see draftProject).
async function planFileSource(store, f, p, bytes, opts) {
  const sg = sortGls(p.glossary || {});
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const log = opts.log || createLog({ cap: 500, meta: { name: f.name, path: f.path || f.name, size: u8.length } });
  const ex = await importScript(f.name, u8, { sg, ...opts, log });

  const oldEntries = await store.where('entries', 'fid', f.id);
  oldEntries.sort((a, b) => a.gid - b.gid);
  const lines = [];
  for (let i = 0; i < ex.lines.length; i++) {
    const m = LINE_RE.exec(ex.lines[i]); if (!m) continue;
    lines.push({ idx: m[1], name: m[2], src: m[4] || '', lineIndex: i });
  }
  const { pairs, unmatchedOld } = matchEntries(oldEntries, lines);
  const pairAt = new Array(lines.length).fill(null);
  for (const pr of pairs) pairAt[pr.newIndex] = pr;

  const astLangChanged = ex.kind === 'ast' && ((f.meta && f.meta.astLang) || 'ja') !== ((ex.meta && ex.meta.astLang) || 'ja');
  const initTr = ex.initialTranslations || null;
  const ts = Date.now();
  // kept/moved/normalized count pairs per tier and added counts lines without a pair; flagged counts lines this
  // re-import marked `flag` (every `similar` pair plus pairs whose tags no longer fit the new source).
  const report = {
    total: lines.length, kept: 0, moved: 0, normalized: 0, flagged: 0, orphaned: 0, added: 0, removed: unmatchedOld.length,
    samples: { kept: [], moved: [], normalized: [], flagged: [], orphaned: [], added: [] }
  };
  const sample = (cat, idx, src, tgt) => {
    const a = report.samples[cat];
    if (a.length < SAMPLE_CAP) a.push({ idx, src: clip60(src), tgt: clip60(tgt) });
  };
  const orphans = [];
  const orphan = (e, reason) => {
    orphans.push({ id: uid(), pid: f.pid, fid: f.id, ts, gid: e.gid, idx: e.idx, name: e.name, src: e.src, tgt: e.tgt, tgtName: e.tgtName || '', status: e.status, reason });
    sample('orphaned', e.idx, e.src, e.tgt);
  };

  const oldFs = f.stats || emptyStats();
  p.stats.total = Math.max(0, p.stats.total - oldFs.total);
  for (const k of STATUS) p.stats[k] = Math.max(0, p.stats[k] - (oldFs[k] || 0));

  const newEntries = [];
  const fStats = emptyStats();
  let kept = 0;
  for (let k = 0; k < lines.length; k++) {
    const { idx, name: nm, src: body, lineIndex: i } = lines[k];
    const pr = pairAt[k], match = pr ? pr.old : null;
    const gid = (i < oldEntries.length) ? oldEntries[i].gid : p.nextGid++;
    const init = initTr && initTr[idx];
    const hasInit = !!(init && hasText(init.tgt));
    const rec = { id: match ? match.id : uid(), pid: f.pid, fid: f.id, idx, gid, name: nm, src: body, tgt: '', tgtName: '', status: 'todo', kind: detectEntryKind(nm, body) };
    let flagged = false;
    if (astLangChanged) {
      // The file now speaks another language: its own translations win; a stored one with no replacement is kept aside.
      if (hasInit) { rec.tgt = init.tgt; rec.tgtName = init.tgtName || ''; rec.status = 'done'; kept++; }
      else if (match && hasText(match.tgt)) orphan(match, 'lang_changed');
    } else if (match && hasText(match.tgt)) {
      rec.tgt = match.tgt;
      rec.tgtName = match.tgtName || '';
      if (pr.tier === 'similar') {
        rec.status = 'flag';
        rec.note = NOTE_SIMILAR;
        rec.srcWas = match.src;
        flagged = true;
      } else {
        rec.status = STATUS.includes(match.status) ? match.status : 'draft';
        if (match.note !== undefined) rec.note = match.note;
        if (match.srcWas !== undefined) rec.srcWas = match.srcWas;
        if (!checkTags(body, rec.tgt)) { rec.status = 'flag'; rec.note = NOTE_TAGS; flagged = true; }
      }
      kept++;
    } else if (hasInit) {
      rec.tgt = init.tgt;
      rec.tgtName = init.tgtName || '';
      rec.status = 'done';
      kept++;
    }
    if (!pr) { report.added++; sample('added', idx, body, rec.tgt); }
    else if (pr.tier !== 'similar') {
      const cat = pr.tier === 'exact' ? 'kept' : pr.tier;
      report[cat]++;
      sample(cat, idx, body, rec.tgt);
    }
    if (flagged) { report.flagged++; sample('flagged', idx, body, rec.tgt); }
    newEntries.push(rec);
    fStats.total++;
    fStats[rec.status]++;
  }
  for (const e of unmatchedOld) if (hasText(e.tgt)) orphan(e, 'unmatched');
  report.orphaned = orphans.length;

  if (ex.kind === 'scn' && newEntries.length === 0 && summarizeLog(log) === 'ok') {
    log.warn('entries', 'Berkas .scn menghasilkan 0 entri teks');
  }
  const logJson = log.toJSON ? log.toJSON() : { entries: log.entries || [], status: summarizeLog(log) };
  const file = {
    ...f, size: u8.length, kind: ex.kind, meta: ex.meta,
    entryCount: newEntries.length, stats: fStats, logStatus: summarizeLog(logJson), importLog: logJson
  };
  p.stats.total += fStats.total;
  for (const k of STATUS) p.stats[k] += fStats[k];
  return { file, entries: newEntries, orphans, report, kept, u8, tagStore: ex.tagStore, skipped: ex.skipped || [], log: logJson };
}

// Re-import a file's source bytes. Translations follow their lines via tiered matching (core/match.js);
// stored translations that no longer fit any line go to `orphans`. Everything lands in one atomic batch.
export async function updateFileSource(store, fid, bytes, opts = {}) {
  const f = await store.get('files', fid); if (!f) throw new Error('File tidak ada');
  const pc = await ensureMigrated(store, f.pid); if (!pc) throw new Error('Proyek tidak ada');
  const p = draftProject(pc);
  const plan = await planFileSource(store, f, p, bytes, opts);
  const ops = [
    { op: 'deleteWhere', table: 'entries', field: 'fid', value: fid },
    { op: 'put', table: 'blobs', rec: { id: fid, pid: f.pid, bytes: new Uint8Array(plan.u8), tagStore: plan.tagStore } },
    { op: 'put', table: 'files', rec: plan.file },
    { op: 'putMany', table: 'entries', recs: plan.entries }
  ];
  if (plan.orphans.length) ops.push({ op: 'putMany', table: 'orphans', recs: plan.orphans });
  await commitWithProject(store, p, ops);
  getCache(store, f.pid).files = null;
  return { file: plan.file, count: plan.entries.length, kept: plan.kept, skipped: plan.skipped, log: plan.log, report: plan.report };
}

// Same report updateFileSource would give for these bytes, without writing anything.
export async function previewFileSource(store, fid, bytes, opts = {}) {
  const f = await store.get('files', fid); if (!f) throw new Error('File tidak ada');
  const pc = await ensureMigrated(store, f.pid); if (!pc) throw new Error('Proyek tidak ada');
  return (await planFileSource(store, f, draftProject(pc), bytes, opts)).report;
}

// ── Orphans: stored translations a re-import could not place on any line ───
export async function listOrphans(store, pid, { fid } = {}) {
  const rows = fid ? (await store.where('orphans', 'fid', fid)).filter(o => o.pid === pid) : await store.where('orphans', 'pid', pid);
  return rows.sort((a, b) => (a.ts - b.ts) || (a.gid - b.gid));
}

// Puts an orphan's translation on entry `entryId` as a draft and drops the orphan, with the counters, in one batch.
export async function reattachOrphan(store, orphanId, entryId) {
  const o = await store.get('orphans', orphanId); if (!o) throw new Error('Orphan tidak ada');
  const e = await store.get('entries', entryId); if (!e) throw new Error('Entry tidak ada');
  if (e.pid !== o.pid) throw new Error('Orphan dan entry beda proyek');
  const oldStatus = e.status;
  e.tgt = o.tgt;
  e.tgtName = o.tgtName || '';
  delete e.srcWas;
  if (checkTags(e.src, e.tgt)) { e.status = 'draft'; delete e.note; } else { e.status = 'flag'; e.note = 'tag <T#> tidak cocok'; }
  const [f, pc] = await Promise.all([store.get('files', e.fid), ensureMigrated(store, e.pid)]);
  const p = draftProject(pc);
  const ops = [{ op: 'put', table: 'entries', rec: e }, { op: 'delete', table: 'orphans', id: o.id }];
  const fileStats = f && f.stats ? f.stats : null;
  if (fileStats) { applyStatDelta(fileStats, oldStatus, e.status); ops.push({ op: 'put', table: 'files', rec: f }); }
  if (p && p.stats) {
    applyStatDelta(p.stats, oldStatus, e.status);
    await commitWithProject(store, p, ops);
  } else {
    await store.batch(ops);
  }
  if (fileStats) {
    const cf = getCache(store, e.pid).files;
    if (cf) { const item = cf.find(x => x.id === f.id); if (item) item.stats = { ...fileStats }; }
  }
  return e;
}

// Deletes orphans of a project, narrowed by file and/or ids (an empty `ids` list deletes nothing). Returns the count.
export async function discardOrphans(store, pid, { fid, ids } = {}) {
  let rows = await listOrphans(store, pid, { fid });
  if (ids) { const set = new Set(ids); rows = rows.filter(o => set.has(o.id)); }
  if (!rows.length) return 0;
  await store.batch(rows.map(o => ({ op: 'delete', table: 'orphans', id: o.id })));
  return rows.length;
}

const REIMPORT_KEYS = ['kept', 'moved', 'normalized', 'flagged', 'orphaned', 'added', 'removed'];
const emptyReimport = () => Object.fromEntries(REIMPORT_KEYS.map(k => [k, 0]));
const addReimport = (agg, report) => { if (report) for (const k of REIMPORT_KEYS) agg[k] += report[k] || 0; };

// One line for logs/toasts after a re-import, e.g. "12 baris dipertahankan, 3 dipindah, 1 perlu dicek, 2 yatim".
export function formatReimportSummary(agg) {
  const a = agg || emptyReimport();
  return `${(a.kept || 0) + (a.normalized || 0)} baris dipertahankan, ${a.moved || 0} dipindah, ${a.flagged || 0} perlu dicek, ${a.orphaned || 0} yatim`;
}

// Takes a safety snapshot before a destructive bulk operation when opts.snapshots (a manager from
// core/snapshot.js) is given. A skipped or failed snapshot only warns, unless opts.requireSnapshot is set:
// then nothing is written and the operation throws. Returns null when no manager was passed.
async function preSnapshot(store, pid, label, opts) {
  const mgr = opts && opts.snapshots;
  if (!mgr) return null;
  if (opts.onSnapshot) opts.onSnapshot({ phase: 'start' });
  let res;
  try {
    const r = await mgr.snapshotProject(store, pid, label);
    res = r && r.skipped ? { ok: false, skipped: true, reason: r.reason } : { ok: true, name: r && r.name };
  } catch (e) {
    res = { ok: false, error: String((e && e.message) || e) };
  } finally {
    if (opts.onSnapshot) opts.onSnapshot({ phase: 'end', ...res });
  }
  if (!res.ok && opts.requireSnapshot) {
    throw new Error(`Snapshot pengaman gagal (${res.reason || res.error}); operasi dibatalkan`);
  }
  return res;
}

export async function removeAllFiles(store, pid, opts = {}) {
  const snapshot = await preSnapshot(store, pid, 'hapus-semua', opts);
  const p = await ensureMigrated(store, pid);
  const delOpts = opts && opts.onProgress ? { onProgress: opts.onProgress } : undefined;
  await store.deleteWhere('entries', 'pid', pid, delOpts);
  try {
    await store.deleteWhere('blobs', 'pid', pid);
  } catch (e) {
    const files = await store.where('files', 'pid', pid);
    for (const f of files) {
      try { await store.delete('blobs', f.id); } catch (e2) { /* ignore */ }
    }
  }
  await store.deleteWhere('files', 'pid', pid);
  for (const tb of PID_SIDE_TABLES) await store.deleteWhere(tb, 'pid', pid);
  const c = getCache(store, pid);
  c.files = [];
  if (p) {
    p.stats = emptyStats();
    p.nextGid = 1;
    p.nextOrder = 1;
    await touch(store, p);
  }
  return { snapshot };
}

export async function removeFile(store, fid, opts = {}) {
  const f = await store.get('files', fid);
  if (!f) return;
  const p = await ensureMigrated(store, f.pid);
  const delOpts = opts && opts.onProgress ? { onProgress: opts.onProgress } : undefined;
  await store.deleteWhere('entries', 'fid', fid, delOpts);
  try { await store.delete('blobs', fid); } catch (e) { /* ignore */ }
  await store.delete('files', fid);
  await store.deleteWhere('orphans', 'fid', fid);
  const c = getCache(store, f.pid);
  if (c.files) c.files = c.files.filter(x => x.id !== fid);
  if (p) {
    if (f.stats) {
      p.stats.total = Math.max(0, p.stats.total - (f.stats.total || 0));
      for (const k of STATUS) p.stats[k] = Math.max(0, p.stats[k] - (f.stats[k] || 0));
      await touch(store, p);
    } else {
      await recount(store, f.pid);
    }
  }
}

export const listFiles = async (store, pid) => {
  await ensureMigrated(store, pid);
  const c = getCache(store, pid);
  if (c.files) return c.files;
  const list = (await store.where('files', 'pid', pid))
    .sort((a, b) => a.order - b.order)
    .map(({ bytes: _b, tagStore: _t, ...f }) => ({ ...f, path: normPath(f.path || f.name), stats: f.stats || { total: f.entryCount || 0, todo: f.entryCount || 0, draft: 0, done: 0, flag: 0 } }));
  c.files = list;
  return list;
};

export function resolveScopeFids(files, { fid, folder, fids } = {}) {
  if (fids && fids.length) return fids;
  if (fid) return [fid];
  if (folder) {
    const prefix = normPath(folder).replace(/\/+$/, '') + '/';
    return files.filter(f => normPath(f.path || f.name).startsWith(prefix)).map(f => f.id);
  }
  return null;
}

export async function listEntries(store, pid, { fid, folder, fids, status, q, onlyChoices = false } = {}) {
  let rfids = fids;
  if (!rfids && folder) {
    const files = await listFiles(store, pid);
    rfids = resolveScopeFids(files, { folder });
    if (rfids && !rfids.length) return [];
  }
  let es;
  if (fid) es = await store.where('entries', 'fid', fid);
  else if (rfids && rfids.length === 1) es = await store.where('entries', 'fid', rfids[0]);
  else {
    es = await store.where('entries', 'pid', pid);
    if (rfids && rfids.length) {
      const set = new Set(rfids);
      es = es.filter(e => set.has(e.fid));
    }
  }
  es.sort((a, b) => a.gid - b.gid);
  if (status) es = es.filter(e => e.status === status);
  if (onlyChoices) es = es.filter(e => e.kind === 'C' || (e.name || '').toLowerCase() === 'choice');
  if (q) {
    const n = q.trim().toLowerCase();
    if (n) {
      es = es.filter(e => {
        const isCh = e.kind === "C" || (e.name || "").toLowerCase() === "choice";
        const cleanSrc = (e.src || "").replace(/<T\d+>/g, "").replace(/<BR>/g, " ");
        const cleanTgt = (e.tgt || "").replace(/<T\d+>/g, "").replace(/<BR>/g, " ");
        const gidStr = e.gid ? `#${e.gid} #${String(e.gid).padStart(6, "0")}` : "";
        const hay = ((e.src || "") + " " + cleanSrc + " " + (e.tgt || "") + " " + cleanTgt + " " + (e.name || "") + " " + (e.tgtName || "") + " " + gidStr + (isCh ? " choice pilihan select" : "")).toLowerCase();
        return hay.includes(n);
      });
    }
  }
  return es;
}

export async function listEntriesPage(store, pid, { fid, folder, fids, status, q, onlyChoices = false, offset = 0, limit = 50, gidFrom = 0 } = {}) {
  const p = await ensureMigrated(store, pid);
  if (!p) return { items: [], total: 0 };
  let rfids = fids;
  let files = null;
  if (folder && !rfids) {
    files = await listFiles(store, pid);
    rfids = resolveScopeFids(files, { folder });
    if (rfids && !rfids.length) return { items: [], total: 0 };
  }
  const singleFid = fid || (rfids && rfids.length === 1 ? rfids[0] : undefined);
  const multiFids = !singleFid && rfids && rfids.length > 1 ? rfids : undefined;

  let knownTotal = null;
  if (!q && !gidFrom && !onlyChoices) {
    if (!singleFid && !multiFids) {
      knownTotal = status ? (p.stats[status] || 0) : (p.stats.total || 0);
    } else if (singleFid) {
      if (!files) files = getCache(store, pid).files;
      const f = files ? files.find(x => x.id === singleFid) : await store.get('files', singleFid);
      if (f && f.stats) knownTotal = status ? (f.stats[status] || 0) : (f.stats.total || 0);
    } else if (multiFids) {
      if (!files) files = await listFiles(store, pid);
      const set = new Set(multiFids);
      knownTotal = files.filter(f => set.has(f.id)).reduce((acc, f) => acc + (f.stats ? (status ? (f.stats[status] || 0) : (f.stats.total || 0)) : 0), 0);
    }
  }
  return store.queryEntries(pid, {
    fid: singleFid,
    fids: multiFids,
    status: status || undefined,
    q: q || undefined,
    onlyChoices: !!onlyChoices,
    gidFrom,
    offset,
    limit,
    knownTotal
  });
}

// Rows [start, start + count) plus `context` read-only neighbours on each side, as { rows: [{ index, entry, context }], total }.
// With `ids` (from searchEntryIds) neighbours come from that list, and entry is undefined for an id deleted since.
// Without `ids` the indexed cursor of listEntriesPage is used; it is only fast for the whole project, one status, or
// one file, so any other filter should go through searchEntryIds.
export async function getEntryWindow(store, pid, { ids, start = 0, count = 100, context = 2, fid, folder, fids, status } = {}) {
  const from = Math.max(0, start - context), to = start + count + context;
  let items, total;
  if (ids) {
    total = ids.length;
    items = await store.getMany('entries', ids.slice(from, to));
  } else {
    // listEntriesPage reads limit 0 as "everything".
    ({ items, total } = await listEntriesPage(store, pid, { fid, folder, fids, status, offset: from, limit: Math.max(1, to - from) }));
  }
  return { rows: items.slice(0, to - from).map((entry, i) => ({ index: from + i, entry, context: from + i < start || from + i >= start + count })), total };
}

export async function firstEntry(store, pid, { fid, folder, fids, status = 'todo', gidFrom = 0 } = {}) {
  const r = await listEntriesPage(store, pid, { fid, folder, fids, status, gidFrom, offset: 0, limit: 1 });
  return r.items[0] || null;
}

export async function stats(store, pid) {
  const p = await ensureMigrated(store, pid);
  return p && p.stats ? { ...p.stats } : emptyStats();
}

// Tag guard: translation must carry exactly the <T#> markers of the source, else it is flagged.
export function checkTags(src, tgt) { return !tgt || tagsOf(src) === tagsOf(tgt); }

// `reviewed`: the translation was checked against the changed source; drops srcWas whatever the status is.
export async function setTranslation(store, id, { tgt, tgtName, status, autoFix = false, reviewed = false } = {}) {
  const e = await store.get('entries', id); if (!e) throw new Error('Entry tidak ada');
  const oldStatus = e.status;
  if (tgt !== undefined) e.tgt = fixTagSpacing(tgt);
  if (tgtName !== undefined) e.tgtName = tgtName;
  if (autoFix && e.tgt && e.tgt.trim()) {
    e.tgt = fixTags(e.src, e.tgt);
  }
  if (status) e.status = status;
  else if (tgt !== undefined) e.status = e.tgt.trim() ? (e.status === 'done' ? 'done' : 'draft') : 'todo';
  if (e.tgt && !checkTags(e.src, e.tgt)) { e.status = 'flag'; e.note = 'tag <T#> tidak cocok'; } else if (e.status === 'flag' && checkTags(e.src, e.tgt)) { e.status = 'draft'; delete e.note; }
  // srcWas (and its re-import note) mark a translation carried over a changed source; marking it done means it was
  // reviewed. Only that exact note goes: anything else in `note` was written by a person.
  if (e.status === 'done' || reviewed) {
    delete e.srcWas;
    if (e.note === NOTE_SIMILAR) delete e.note;
  }
  if (e.status === oldStatus) {
    await store.put('entries', e);
    return e;
  }
  const [f, pc] = await Promise.all([store.get('files', e.fid), ensureMigrated(store, e.pid)]);
  const p = draftProject(pc);
  const ops = [{ op: 'put', table: 'entries', rec: e }];
  const fileStats = f && f.stats ? f.stats : null;
  if (fileStats) { applyStatDelta(fileStats, oldStatus, e.status); ops.push({ op: 'put', table: 'files', rec: f }); }
  if (p && p.stats) {
    applyStatDelta(p.stats, oldStatus, e.status);
    await commitWithProject(store, p, ops);
  } else {
    await store.batch(ops);
  }
  if (fileStats) {
    const cf = getCache(store, e.pid).files;
    if (cf) { const item = cf.find(x => x.id === f.id); if (item) item.stats = { ...fileStats }; }
  }
  return e;
}

// Batch for an AI: next `count` entries (by global id) matching `onlyStatus`, grouped by file with headers.
export async function exportBatch(store, pid, { fmt, from = 1, count = 100, onlyStatus = 'todo', fid, folder, fids, tagless = true, stripAllTags = false, promptLang = 'none', customPrompt = '' } = {}) {
  const p = await ensureMigrated(store, pid); fmt = fmt || p.settings.fmt;
  const allFiles = await listFiles(store, pid);
  const files = new Map(allFiles.map(f => [f.id, f.path || f.name]));
  const rfids = resolveScopeFids(allFiles, { fid, folder, fids });
  const page = await listEntriesPage(store, pid, {
    fid: rfids && rfids.length === 1 ? rfids[0] : undefined,
    fids: rfids && rfids.length > 1 ? rfids : undefined,
    status: onlyStatus || undefined,
    gidFrom: from,
    offset: 0,
    limit: count
  });
  const es = page.items;
  const out = []; let cur = null;
  for (const e of es) {
    if (e.fid !== cur) { out.push(formatFileHeader(files.get(e.fid), fmt)); cur = e.fid; }
    const srcText = stripAllTags
      ? stripAllTagsForAi(e.src)
      : (tagless ? stripTagsForAi(e.src, analyzeTagSafety(e.src)) : e.src);
    out.push(formatBatchLine(padGlobalId(e.gid), e.name, srcText, e.kind, fmt));
  }
  const rawText = out.join('\n') + (out.length ? '\n' : '');
  const fullText = (promptLang && promptLang !== 'none' && out.length)
    ? buildBatchPrompt(promptLang, { glossary: p.glossary, batchText: rawText, customPrompt: customPrompt || p.settings.customPrompt })
    : rawText;
  return { text: fullText, rawText, count: es.length, firstGid: es[0] && es[0].gid, lastGid: es.length ? es[es.length - 1].gid : null };
}

// Export translated lines (by range/status OR from QC items) paired with `# JP:` reference + Glossary + Polishing Prompt
export async function exportQcBatch(store, pid, { fid, folder, fids, from = 1, count = 100, targetMode = 'issues', issueFilter = '', promptLang = 'en', customPrompt = '', stripAllTags = true, qcItems = null } = {}) {
  const p = await ensureMigrated(store, pid);
  const fmt = p.settings.fmt || 'v25b';
  const allFiles = await listFiles(store, pid);
  const files = new Map(allFiles.map(f => [f.id, f.path || f.name]));
  const out = [];
  let curFid = null;
  let totalExported = 0;
  let firstGid = null, lastGid = null;

  if (targetMode === 'polish' || targetMode === 'draft' || targetMode === 'done') {
    const statusFilter = targetMode === 'draft' ? 'draft' : targetMode === 'done' ? 'done' : undefined;
    const allMatching = await listEntries(store, pid, { fid, folder, fids, status: statusFilter });
    const slice = allMatching.filter(e => e.gid >= from && e.tgt && e.tgt.trim()).slice(0, count);
    for (const e of slice) {
      if (e.fid !== curFid) {
        out.push(formatFileHeader(files.get(e.fid), fmt));
        curFid = e.fid;
      }
      const cleanSrc = stripAllTags ? stripAllTagsForAi(e.src) : e.src;
      const cleanTgt = stripAllTags ? stripAllTagsForAi(e.tgt) : e.tgt;
      out.push(`# JP: ${cleanSrc}`);
      out.push(formatBatchLine(padGlobalId(e.gid), e.tgtName || e.name, cleanTgt, e.kind, fmt));
      if (firstGid === null) firstGid = e.gid;
      lastGid = e.gid;
      totalExported++;
    }
  } else {
    const rawList = qcItems || await qcRun(store, pid, { fid, folder, fids });
    const filtered = rawList.filter(r => {
      if (!issueFilter || issueFilter === 'all') return true;
      if (issueFilter === 'crit') return r.critical;
      if (issueFilter === 'tag') return r.issues.some(i => i.type === 'tag' || i.type === 'tag_malformed' || i.type === 'br');
      return r.issues.some(i => i.type === issueFilter);
    });
    for (const r of filtered) {
      const e = r.entry;
      if (e.fid !== curFid) {
        out.push(formatFileHeader(files.get(e.fid), fmt));
        curFid = e.fid;
      }
      const probDesc = r.issues.map(i => i.desc).join(' | ');
      const cleanSrc = stripAllTags ? stripAllTagsForAi(e.src) : e.src;
      const cleanTgt = stripAllTags ? stripAllTagsForAi(e.tgt) : e.tgt;
      out.push(`# [QC #${padGlobalId(e.gid)} | ${probDesc} | JP: ${cleanSrc}]`);
      out.push(formatBatchLine(padGlobalId(e.gid), e.tgtName || e.name, cleanTgt, e.kind, fmt));
      if (firstGid === null) firstGid = e.gid;
      lastGid = e.gid;
      totalExported++;
    }
  }
  const rawText = out.join('\n') + (out.length ? '\n' : '');
  const fullText = (promptLang && promptLang !== 'none' && totalExported)
    ? buildQcPrompt(promptLang, { glossary: p.glossary, qcText: rawText, customPrompt: customPrompt || p.settings.customQcPrompt })
    : rawText;
  return { text: fullText, rawText, count: totalExported, firstGid, lastGid };
}

// Apply a translated batch (any supported format). Matches by global id. Returns counts + problem lists.
export async function applyBatch(store, pid, text, { autofix = true } = {}) {
  const pc = await ensureMigrated(store, pid), p = draftProject(pc);
  const pr = parseBatchUnified(stripPromptHeader(text), true);
  const all = new Map((await store.where('entries', 'pid', pid)).map(e => [e.gid, e]));
  const res = { applied: 0, flagged: 0, fixed: 0, unknown: [], unreadable: pr.unreadable || [] }, upd = [], snap = new Map();
  const fDeltas = new Map();
  for (const x of pr.ents) {
    const e = all.get(parseInt(x.idx, 10));
    if (!e) { res.unknown.push(x.idx); continue; }
    const prevSt = e.status;
    if (!snap.has(e.id)) snap.set(e.id, undoItem(e));
    e.tgt = fixTagSpacing(x.text || '');
    if (autofix && e.tgt.trim()) { const f = fixTags(e.src, e.tgt); if (f !== e.tgt.trim()) res.fixed++; e.tgt = f; }
    e.tgtName = isNarrationSpeaker(x.name) || isChoiceSpeaker(x.name) || x.name === 'Dialog' || x.name === e.name ? '' : x.name;
    if (!e.tgt.trim()) { e.status = 'todo'; }
    else if (!checkTags(e.src, e.tgt)) { e.status = 'flag'; e.note = 'tag <T#> tidak cocok'; res.flagged++; }
    else { e.status = e.status === 'done' ? 'done' : 'draft'; delete e.note; }
    if (prevSt !== e.status) {
      if (p && p.stats) applyStatDelta(p.stats, prevSt, e.status);
      if (!fDeltas.has(e.fid)) fDeltas.set(e.fid, []);
      fDeltas.get(e.fid).push([prevSt, e.status]);
    }
    res.applied++; upd.push(e);
  }
  if (!upd.length) {
    if (pc) await touch(store, pc);
    res.canUndo = false;
    return res;
  }
  // A line repeated in the batch is one entry; write it once (its last state) and keep its first snapshot.
  const uniq = [...new Map(upd.map(e => [e.id, e])).values()];
  const items = [...snap.values()];
  const ops = [{ op: 'putMany', table: 'entries', recs: uniq }, ...await fileStatOps(store, fDeltas)];
  ops.push(...await historyOps(store, pid, { kind: 'batch', label: `Apply batch (${items.length} baris)`, items }));
  await commitEntryOps(store, p, pid, ops);
  res.canUndo = true;
  return res;
}

// Applies per-file status changes ([old, new] pairs) to fresh file records and returns the put op, if any.
async function fileStatOps(store, fDeltas) {
  const fUpd = [];
  for (const [fid, changes] of fDeltas) {
    const f = await store.get('files', fid);
    if (f && f.stats) {
      for (const [o, n] of changes) applyStatDelta(f.stats, o, n);
      fUpd.push(f);
    }
  }
  return fUpd.length ? [{ op: 'putMany', table: 'files', recs: fUpd }] : [];
}

// Commits entry/file/history ops with the project record (if any) in one batch, then drops the stale files cache.
async function commitEntryOps(store, p, pid, ops) {
  if (p) await commitWithProject(store, p, ops);
  else await store.batch(ops);
  if (ops.some(o => o.table === 'files')) getCache(store, pid).files = null;
}

// Output-time quote conversion:
// - mode === 'keep': keep 「 」 / 『 』 and restore them when AI replaced outer JP brackets with "..." / “...” or dropped them while srcText had them.
// - mode === 'ascii' / 'curly': 「 」 → " " / “ ”, 『 』 → ' ' / ‘ ’. Stored translations are never modified.
export function convertJpQuotes(text, mode, srcText) {
  if (!text) return text;
  if (!mode || mode === 'keep') {
    if (!srcText) return text;
    const cleanSrc = String(srcText).replace(/(?:<T\d+>|<BR>)/g, '').trim();
    let openJp = '', closeJp = '';
    if (cleanSrc.startsWith('「') && cleanSrc.endsWith('」')) { openJp = '「'; closeJp = '」'; }
    else if (cleanSrc.startsWith('『') && cleanSrc.endsWith('』')) { openJp = '『'; closeJp = '』'; }
    if (!openJp) return text;

    const leadM = text.match(/^(\s*(?:<T\d+>\s*)*)/);
    const trailM = text.match(/((?:\s*<T\d+>)*\s*)$/);
    const lead = leadM ? leadM[1] : '';
    const trail = trailM ? trailM[1] : '';
    const core = text.slice(lead.length, text.length - trail.length);
    if (!core) return text;

    if (/[「」『』]/.test(core)) {
      return text;
    }
    if (
      (core.startsWith('"') && core.endsWith('"') && core.length >= 2) ||
      (core.startsWith('“') && core.endsWith('”') && core.length >= 2) ||
      (core.startsWith("'") && core.endsWith("'") && core.length >= 2) ||
      (core.startsWith('‘') && core.endsWith('’') && core.length >= 2)
    ) {
      return lead + openJp + core.slice(1, -1) + closeJp + trail;
    }
    return lead + openJp + core + closeJp + trail;
  }
  const m = mode === 'curly' ? { '「': '“', '」': '”', '『': '‘', '』': '’' } : { '「': '"', '」': '"', '『': "'", '』': "'" };
  return text.replace(/[「」『』]/g, c => m[c]);
}

// Rebuild one script with the project's translations (only entries that have a target text).
// Always ensures <T#> control tags match `e.src` via `fixTags` so repacked game scripts never break even if tags were hidden/removed in UI.
export async function repackFile(store, fid, opts = {}) {
  const f = await store.get('files', fid); if (!f) throw new Error('File tidak ada');
  const blob = await getFileBlob(store, f);
  const es = await store.where('entries', 'fid', fid), trans = {};
  const p = await store.get('projects', f.pid), qm = p.settings.quoteMode || 'keep';
  const sg = sortGls((p && p.glossary) || {});
  // ks / Artemis .txt keep attribute values (sel01 text="...") safe: only lines whose SOURCE used 「 」 『 』 are converted there.
  const guarded = f.kind === 'ks' || f.kind === 'artemis-txt';
  for (const e of es) {
    if (e.tgt && e.tgt.trim()) {
      const spacedTgt = fixTagSpacing(e.tgt);
      const safeTgt = checkTags(e.src, spacedTgt) ? spacedTgt : fixTags(e.src, spacedTgt);
      const rawSpk = (e.tgtName && e.tgtName.trim())
        ? e.tgtName.trim()
        : ((e.name && !isNarrationSpeaker(e.name) && !isChoiceSpeaker(e.name) && e.name !== 'Dialog') ? e.name.trim() : '');
      const spkOut = rawSpk ? (sg.length ? applyGls(rawSpk, sg) : rawSpk) : 'Narasi';
      trans[e.idx] = [spkOut, (!guarded || /[「」『』]/.test(e.src)) ? convertJpQuotes(safeTgt, qm, e.src) : safeTgt];
    }
  }
  const log = opts.log || (f.kind === 'scn' ? createLog({ cap: 500, meta: { name: f.name, path: f.path || f.name, size: blob.bytes ? blob.bytes.length : 0, kind: f.kind } }) : null);
  let repackMeta = null;
  const bytes = await exportScript(
    { ...f, bytes: blob.bytes, tagStore: blob.tagStore },
    trans,
    {
      wrapWidth: p.settings.wrapWidth || 0,
      wrapSep: p.settings.wrapSep || 'auto',
      wrapSepCustom: p.settings.wrapSepCustom || '',
      rt2AsSpace: p.settings.wrapSep === 'rt2' || !!p.settings.rt2AsSpace,
      ...opts,
      log,
      verify: f.kind === 'scn',
      onRepackMeta: m => { repackMeta = m; }
    }
  );
  let exportLog = null;
  if (log) {
    exportLog = log.toJSON ? log.toJSON() : { entries: log.entries || [], status: summarizeLog(log) };
    if (!opts.skipSaveLog) {
      f.lastExportLog = exportLog;
      f.exportStatus = summarizeLog(exportLog);
      await store.put('files', f);
      getCache(store, f.pid).files = null;
    }
  }
  return {
    name: f.name,
    path: normPath(f.path || f.name),
    bytes,
    translated: Object.keys(trans).length,
    total: es.length,
    log: exportLog,
    verifyOk: repackMeta ? repackMeta.verifyOk !== false : true,
    verifyErrors: (repackMeta && repackMeta.verifyErrors) || [],
    warnings: (repackMeta && repackMeta.warnings) || []
  };
}

// ── Folder Batch Import & Dry-Run ("Uji folder") ─────────
export function filterAndSortFolderInputs(rawItems) {
  const supported = [], skippedNonScript = [], skippedByExt = {};
  for (const item of rawItems) {
    const relPath = normPath(item.path || item.webkitRelativePath || item.name || '');
    const bName = baseName(relPath);
    if (!bName || bName.startsWith('.')) continue;
    const dot = bName.lastIndexOf('.');
    const ext = dot >= 0 ? bName.slice(dot).toLowerCase() : '(tanpa ekstensi)';
    if (SCRIPT_EXTS.includes(ext)) {
      supported.push({ ...item, name: bName, path: relPath, ext });
    } else {
      skippedNonScript.push({ path: relPath, ext });
      skippedByExt[ext] = (skippedByExt[ext] || 0) + 1;
    }
  }
  supported.sort((a, b) => naturalPathCompare(a.path, b.path));
  return { supported, skippedNonScript, skippedByExt };
}

export async function importFolderBatch(store, pid, rawItems, opts = {}) {
  const {
    txtHint = 'auto',
    vntpFilter = false,
    scnLang = 0,
    astLang = 'ja',
    onDuplicate = 'update',
    dryRun = false,
    onProgress,
    signal
  } = opts;
  const p = dryRun ? (await store.get('projects', pid)) : (await ensureMigrated(store, pid));
  if (!p && !dryRun) throw new Error('Proyek tidak ada');
  const sg = sortGls((p && p.glossary) || {});
  const { supported, skippedNonScript, skippedByExt } = filterAndSortFolderInputs(rawItems);
  const existingFiles = (!dryRun && p) ? await listFiles(store, pid) : [];
  const existingByPath = new Map(existingFiles.map(f => [normPath(f.path || f.name), f]));

  const summary = {
    dryRun,
    totalCandidates: rawItems.length,
    totalSupported: supported.length,
    importedFiles: 0,
    updatedFiles: 0,
    skippedNonScript: skippedNonScript.length,
    skippedByExt,
    skippedNonVntpJson: [],
    skippedDuplicate: [],
    zeroEntryFiles: [],
    okCount: 0,
    warnCount: 0,
    errorCount: 0,
    totalEntries: 0,
    aborted: false,
    reimport: emptyReimport(),
    results: []
  };

  for (let i = 0; i < supported.length; i++) {
    if (signal && signal.aborted) {
      summary.aborted = true;
      break;
    }
    const item = supported[i];
    if (onProgress) onProgress({ index: i + 1, total: supported.length, path: item.path, name: item.name });
    await new Promise(r => setTimeout(r, 16));
    if (signal && signal.aborted) {
      summary.aborted = true;
      break;
    }

    const existing = existingByPath.get(item.path);
    if (!dryRun && existing && onDuplicate === 'skip') {
      summary.skippedDuplicate.push(item.path);
      summary.results.push({ path: item.path, name: item.name, status: 'skipped', reason: 'duplikat (dilewati)', entryCount: existing.entryCount });
      continue;
    }

    let bytes;
    try {
      if (item.bytes) bytes = item.bytes instanceof Uint8Array ? item.bytes : new Uint8Array(item.bytes);
      else if (typeof item.getBytes === 'function') bytes = new Uint8Array(await item.getBytes());
      else if (item.file && typeof item.file.arrayBuffer === 'function') bytes = new Uint8Array(await item.file.arrayBuffer());
      else if (typeof item.arrayBuffer === 'function') bytes = new Uint8Array(await item.arrayBuffer());
      else throw new Error('Tidak dapat membaca isi berkas');
    } catch (readErr) {
      summary.errorCount++;
      const log = createLog({ cap: 50, meta: { name: item.name, path: item.path } });
      log.error('file', 'Gagal membaca berkas: ' + readErr.message);
      summary.results.push({ path: item.path, name: item.name, status: 'error', error: readErr.message, entryCount: 0, log: log.toJSON() });
      continue;
    }

    const log = createLog({ cap: 500, meta: { name: item.name, path: item.path, size: bytes.length } });
    try {
      if (dryRun) {
        const ex = await importScript(item.name, bytes, { sg, txtHint, vntpFilter, scnLang, astLang, log });
        if (ex.kind === 'scn' && ex.entryCount === 0 && summarizeLog(log) === 'ok') {
          log.warn('entries', 'Berkas .scn menghasilkan 0 entri teks');
        }
        const logJson = log.toJSON();
        const st = summarizeLog(logJson);
        if (ex.entryCount === 0) summary.zeroEntryFiles.push(item.path);
        if (st === 'error') summary.errorCount++;
        else if (st === 'warn' || ex.entryCount === 0) summary.warnCount++;
        else summary.okCount++;
        summary.importedFiles++;
        summary.totalEntries += ex.entryCount;
        summary.results.push({ path: item.path, name: item.name, kind: ex.kind, status: st === 'ok' && ex.entryCount === 0 ? 'warn' : st, entryCount: ex.entryCount, log: logJson });
      } else if (existing && onDuplicate === 'update') {
        const r = await updateFileSource(store, existing.id, bytes, { txtHint, vntpFilter, scnLang, astLang, log });
        const st = r.file.logStatus || summarizeLog(r.log);
        if (r.count === 0) summary.zeroEntryFiles.push(item.path);
        if (st === 'error') summary.errorCount++;
        else if (st === 'warn' || r.count === 0) summary.warnCount++;
        else summary.okCount++;
        summary.updatedFiles++;
        summary.totalEntries += r.count;
        addReimport(summary.reimport, r.report);
        summary.results.push({ id: r.file.id, path: item.path, name: item.name, kind: r.file.kind, status: st === 'ok' && r.count === 0 ? 'warn' : st, entryCount: r.count, kept: r.kept, report: r.report, log: r.log });
      } else {
        const r = await addFile(store, pid, item.name, bytes, { path: item.path, txtHint, vntpFilter, scnLang, astLang, log });
        existingByPath.set(item.path, r.file);
        const st = r.file.logStatus || summarizeLog(r.log);
        if (r.count === 0) summary.zeroEntryFiles.push(item.path);
        if (st === 'error') summary.errorCount++;
        else if (st === 'warn' || r.count === 0) summary.warnCount++;
        else summary.okCount++;
        summary.importedFiles++;
        summary.totalEntries += r.count;
        summary.results.push({ id: r.file.id, path: item.path, name: item.name, kind: r.file.kind, status: st === 'ok' && r.count === 0 ? 'warn' : st, entryCount: r.count, log: r.log });
      }
    } catch (err) {
      if (err && err.notVntp) {
        summary.skippedNonVntpJson.push({ path: item.path, reason: err.message });
        summary.results.push({ path: item.path, name: item.name, status: 'skipped', reason: err.message, entryCount: 0 });
      } else {
        log.error('import', 'Gagal mengimpor berkas: ' + err.message, { error: err.message });
        const logJson = log.toJSON();
        summary.errorCount++;
        summary.results.push({ path: item.path, name: item.name, status: 'error', error: err.message, entryCount: 0, log: logJson });
      }
    }
  }
  return summary;
}

export function formatFolderSummary(summary, projName = 'VIEN TOOL') {
  const lines = [
    `=== VIEN TOOL v2.0.0 — Folder ${summary.dryRun ? 'Dry-Run' : 'Import'} Summary ===`,
    `Project              : ${projName}`,
    `Timestamp            : ${new Date().toISOString()}`,
    `Supported files      : ${summary.totalSupported} (of ${summary.totalCandidates} files in folder)`,
    `Processed            : ${summary.importedFiles} new, ${summary.updatedFiles} updated (${summary.totalEntries} total lines)`,
    `Status               : ${summary.okCount} OK · ${summary.warnCount} Warnings · ${summary.errorCount} Errors · ${summary.zeroEntryFiles.length} 0-line files`,
    `Skipped non-script   : ${summary.skippedNonScript} files (${Object.entries(summary.skippedByExt || {}).map(([k, v]) => `${k}:${v}`).join(', ') || '-'})`,
    `Skipped non-VN JSON  : ${(summary.skippedNonVntpJson || []).length} files`,
    `Skipped duplicates   : ${(summary.skippedDuplicate || []).length} files`,
    '----------------------------------------------------------------------',
    'Files:'
  ];
  for (const r of summary.results || []) {
    const tag = (r.status || 'ok').toUpperCase().padEnd(7, ' ');
    const extra = r.error ? ` — ERROR: ${r.error}` : r.reason ? ` — ${r.reason}` : r.kept != null ? ` (${r.kept} TL kept)` : '';
    lines.push(`  [${tag}] ${r.path} (${r.entryCount || 0} lines)${extra}`);
  }
  const prob = (summary.results || []).filter(r => r.log && (r.status === 'error' || r.status === 'warn' || r.entryCount === 0));
  if (prob.length) {
    lines.push('\n======================================================================');
    lines.push(`Detailed Log for Flagged / Warning Files (${prob.length} files):`);
    lines.push('======================================================================\n');
    for (const r of prob) {
      lines.push(formatLog(r.log, { path: r.path, name: r.name, kind: r.kind, entryCount: r.entryCount }));
      lines.push('');
    }
  }
  return lines.join('\n') + '\n';
}

// ── QC (Paged / Chunked Cancelable, Overflow & Odd Quotes Disabled) ───
export async function qcRun(store, pid, { fid, folder, fids, maxLen = 0, onProgress, signal, chunkSize = 500 } = {}) {
  const p = await ensureMigrated(store, pid), rules = glossaryRules(p.glossary), ml = maxLen || 0;
  const out = [];
  let offset = 0;
  let total = (p && p.stats && p.stats.total) || 0;
  while (true) {
    if (signal && signal.aborted) return out;
    const pg = await listEntriesPage(store, pid, { fid, folder, fids, offset, limit: chunkSize });
    total = pg.total;
    if (!pg.items.length) break;
    for (let i = 0; i < pg.items.length; i++) {
      const e = pg.items[i];
      if (!e.tgt || !e.tgt.trim()) continue;
      const issues = validate({ text: e.src, name: e.name }, { text: e.tgt, name: e.tgtName || e.name }, { maxLen: ml, rules })
        .filter(x => x.type !== 'overflow' && x.type !== 'quote');
      if (issues.length) out.push({ entry: e, issues, critical: issues.some(x => CRIT_TYPES.includes(x.type)) });
    }
    offset += pg.items.length;
    if (onProgress) onProgress({ done: offset, total, issues: out.length });
    if (offset >= total || pg.items.length < chunkSize) break;
    await new Promise(r => setTimeout(r, 0));
    if (signal && signal.aborted) return out;
  }
  if (onProgress) onProgress({ done: total, total, issues: out.length });
  return out;
}

// Auto-repair tags/<BR> for the given entry ids (or every translated entry with a tag/br issue).
export async function qcFixTags(store, pid, ids) {
  const p = draftProject(await ensureMigrated(store, pid));
  const idSet = ids ? new Set(ids) : null;
  const es = (await listEntries(store, pid)).filter(e => e.tgt && e.tgt.trim() && (!idSet || idSet.has(e.id))), upd = [], items = [];
  const fDeltas = new Map();
  for (const e of es) {
    const f = fixTags(e.src, e.tgt);
    if (f !== e.tgt) {
      const prevSt = e.status;
      items.push(undoItem(e));
      e.tgt = f;
      if (e.status === 'flag' && checkTags(e.src, e.tgt)) { e.status = 'draft'; delete e.note; }
      if (prevSt !== e.status) {
        if (p && p.stats) applyStatDelta(p.stats, prevSt, e.status);
        if (!fDeltas.has(e.fid)) fDeltas.set(e.fid, []);
        fDeltas.get(e.fid).push([prevSt, e.status]);
      }
      upd.push(e);
    }
  }
  if (!upd.length) return 0;
  const ops = [{ op: 'putMany', table: 'entries', recs: upd }, ...await fileStatOps(store, fDeltas)];
  ops.push(...await historyOps(store, pid, { kind: 'fixtags', label: `Fix tags (${upd.length} baris)`, items }));
  await commitEntryOps(store, p, pid, ops);
  return upd.length;
}

// Scoped wrapper over qcFixTags for the "Fix All Tags" button; empty scope means the whole project.
export async function fixAllTags(store, pid, { fid, fids, folder } = {}) {
  // listEntries treats fids=[] as "no filter", so an empty folder scope must not fall through to every entry.
  if (Array.isArray(fids) && !fids.length) return 0;
  if (!fid && !fids && !folder) return qcFixTags(store, pid, null);
  const ids = (await listEntries(store, pid, { fid, fids, folder })).map(e => e.id);
  if (!ids.length) return 0;
  return qcFixTags(store, pid, ids);
}

// ── Glossary / VNDB ─────────────────────────────────────
export async function scanSpeakerNames(store, pid) {
  const freq = {};
  for (const e of await listEntries(store, pid)) { const n = (e.name || '').trim(); if (n && !isNarrationSpeaker(n) && !isChoiceSpeaker(n) && n !== 'Dialog') freq[n] = (freq[n] || 0) + 1; }
  return Object.keys(freq).sort((a, b) => freq[b] - freq[a]);
}

// chars = VNDB character list (from fetchVndb). Returns a glossary DRAFT merged over the project's glossary (existing keys win).
export async function vndbGlossaryDraft(store, pid, chars) {
  const p = await ensureMigrated(store, pid), names = await scanSpeakerNames(store, pid);
  const matches = matchVndb(names, chars), draft = buildGls(names, matches, p.glossary || {});
  return { draft, matched: Object.keys(matches).filter(n => matches[n] && !matches[n].skip).length, total: names.length, ambiguous: Object.keys(matches).filter(n => matches[n] && matches[n].skip) };
}

export async function setGlossary(store, pid, glossary) { const p = await ensureMigrated(store, pid); p.glossary = glossary; await touch(store, p); }

// Extraction options that repeat a file's import.
function importOptsOf(f) {
  const m = f.meta || {};
  const txtHint = f.kind === 'artemis-txt' ? 'artemis' : f.kind === 'txt' ? 'kirikiri' : 'auto';
  return { txtHint, vntpFilter: !!m.vntpFilter, scnLang: m.scnLang || 0, astLang: m.astLang || 'ja' };
}

// Re-extract every file with the current glossary and refresh SRC/name of entries that have NO translation yet
// (translated entries are never touched). Returns the number of refreshed entries.
export async function reapplyGlossary(store, pid) {
  const p = await ensureMigrated(store, pid), sg = sortGls(p.glossary || {}); let changed = 0;
  for (const f of await store.where('files', 'pid', pid)) {
    const blob = await getFileBlob(store, f);
    const ex = await importScript(f.name, blob.bytes, { sg, ...importOptsOf(f) });
    const es = new Map((await store.where('entries', 'fid', f.id)).map(e => [e.idx, e])), upd = [], spkUpd = [];
    let blobDirty = false;
    for (const l of ex.lines) {
      const m = LINE_RE.exec(l); if (!m) continue;
      const e = es.get(m[1]); if (!e) continue;
      if (ex.tagStore[m[1]] && blob.tagStore && blob.tagStore[m[1]] && blob.tagStore[m[1]].nameIdx == null && ex.tagStore[m[1]].nameIdx != null) {
        blob.tagStore[m[1]].nameIdx = ex.tagStore[m[1]].nameIdx;
        blob.tagStore[m[1]].nameIdxOffset = ex.tagStore[m[1]].nameIdxOffset;
        blob.tagStore[m[1]].nameIdxWidth = ex.tagStore[m[1]].nameIdxWidth;
        blobDirty = true;
      }
      if ((e.tgt && e.tgt.trim()) || e.status !== 'todo') {
        if (!(e.tgtName && e.tgtName.trim()) && e.name !== m[2]) {
          e.name = m[2];
          spkUpd.push(e);
        }
        continue;
      }
      const body = m[4] || '';
      if (e.src !== body || e.name !== m[2]) { e.src = body; e.name = m[2]; upd.push(e); if (ex.tagStore[m[1]]) { blob.tagStore[m[1]] = ex.tagStore[m[1]]; blobDirty = true; } }
    }
    if (upd.length || spkUpd.length) {
      await putEntriesChunked(store, [...upd, ...spkUpd]);
      changed += upd.length;
    }
    if (upd.length || blobDirty) {
      await store.put('blobs', blob);
    }
  }
  return changed;
}

// ── Undo / export ───────────────────────────────────────
// Newest first, without the per-entry `items` (they can be large); `count` is how many lines the step touched.
export async function listHistory(store, pid) {
  await ensureMigrated(store, pid);
  return (await store.where('history', 'pid', pid)).sort(byNewest).map(({ items, ...h }) => ({ ...h, count: (items || []).length }));
}

export async function canUndo(store, pid) {
  await ensureMigrated(store, pid);
  const h = await newestHistory(store, pid);
  return h ? { id: h.id, label: h.label, count: (h.items || []).length } : null;
}

// Undoes the newest history item only (a stack). Entries removed since are skipped. Returns the restored line count.
export async function undoApply(store, pid) {
  const p = draftProject(await ensureMigrated(store, pid)); if (!p) return 0;
  const h = await newestHistory(store, pid); if (!h) return 0;
  const cur = new Map((await store.where('entries', 'pid', pid)).map(e => [e.id, e])), upd = [];
  const fDeltas = new Map();
  for (const o of h.items || []) {
    const e = cur.get(o.id); if (!e) continue;
    const prevSt = e.status;
    e.tgt = o.tgt; e.tgtName = o.tgtName; e.status = o.status;
    if (o.note) e.note = o.note; else delete e.note;
    if (prevSt !== e.status) {
      if (p.stats) applyStatDelta(p.stats, prevSt, e.status);
      if (!fDeltas.has(e.fid)) fDeltas.set(e.fid, []);
      fDeltas.get(e.fid).push([prevSt, e.status]);
    }
    upd.push(e);
  }
  // Steps recorded by older versions have no glossary part. A term edited since the rename keeps the newer value.
  const g = h.kind === 'speaker' && h.glossary;
  const undoTerm = !!g && ((p.glossary || {})[g.key] || '') === g.now;
  if (undoTerm) setTerm(p, g.key, g.was);
  const ops = [...(upd.length ? [{ op: 'putMany', table: 'entries', recs: upd }] : []), ...await fileStatOps(store, fDeltas)];
  ops.push({ op: 'delete', table: 'history', id: h.id });
  await commitEntryOps(store, p, pid, ops);
  if (undoTerm) await reapplyGlossary(store, pid);
  return upd.length;
}

// Full translation export in batch format with the translated text (handy for sharing / re-importing via Batch → Terapkan).
export async function exportTranslations(store, pid, { fmt } = {}) {
  const p = await ensureMigrated(store, pid); fmt = fmt || p.settings.fmt;
  const files = new Map((await listFiles(store, pid)).map(f => [f.id, f.path || f.name])), out = []; let cur = null;
  for (const e of await listEntries(store, pid)) {
    if (!e.tgt || !e.tgt.trim()) continue;
    if (e.fid !== cur) { out.push(formatFileHeader(files.get(e.fid), fmt)); cur = e.fid; }
    out.push(formatBatchLine(padGlobalId(e.gid), e.tgtName || e.name, e.tgt, e.kind, fmt));
  }
  return out.join('\n') + (out.length ? '\n' : '');
}

export function buildFindRegex(findText, { regex = false, matchCase = false, exactMatch = false } = {}) {
  if (!findText) return null;
  let pat = regex ? String(findText) : String(findText).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (exactMatch) {
    pat = `(?<![A-Za-z0-9_])(?:${pat})(?![A-Za-z0-9_])`;
  }
  try {
    return new RegExp(pat, matchCase ? "g" : "gi");
  } catch (e) {
    return null;
  }
}

export function applyCasePreserving(match, replaceText) {
  if (!replaceText) return "";
  const hasCase = match.toUpperCase() !== match.toLowerCase();
  if (!hasCase) return replaceText;
  if (match.length > 1 && match === match.toUpperCase()) return replaceText.toUpperCase();
  const f0 = match.charAt(0);
  if (f0 === f0.toUpperCase() && f0 !== f0.toLowerCase()) {
    return replaceText.charAt(0).toUpperCase() + replaceText.slice(1);
  }
  if (f0 === f0.toLowerCase() && f0 !== f0.toUpperCase()) {
    return replaceText.charAt(0).toLowerCase() + replaceText.slice(1);
  }
  return replaceText;
}

// Text and tags in turn: even indexes hold the text between tags (possibly empty), odd ones the tags. Bulk edits never
// search or change a tag, so they all split the text this one way.
export function splitSafeSegments(rawText) {
  return String(rawText).split(/(<T\d+>|<BR>)/g);
}

export function replaceSafeSegments(rawText, re, replaceText = "", { preserveCase = false } = {}) {
  if (!rawText || !re) return { out: rawText || "", count: 0 };
  const parts = splitSafeSegments(rawText);
  let count = 0;
  for (let i = 0; i < parts.length; i += 2) {
    if (!parts[i]) continue;
    re.lastIndex = 0;
    parts[i] = parts[i].replace(re, m => {
      if (!m) return m;
      count++;
      return preserveCase ? applyCasePreserving(m, replaceText) : replaceText;
    });
  }
  return { out: fixTagSpacing(parts.join("")), count };
}

export function countSafeMatches(rawText, re) {
  if (!rawText || !re) return 0;
  const parts = splitSafeSegments(rawText);
  let count = 0;
  for (let i = 0; i < parts.length; i += 2) {
    if (!parts[i]) continue;
    re.lastIndex = 0;
    const m = parts[i].match(re);
    if (m) count += m.length;
  }
  return count;
}

// What replaceInTranslations does to one entry: { field, before, after, count }, or null when the entry stays as it is.
export function replaceInEntry(e, re, replaceText = "", { targetField = "tgt", preserveCase = false, translatedOnly = false } = {}) {
  const translated = !!(e.tgt && e.tgt.trim());
  const speaker = targetField === "speaker";
  if (!translated && (translatedOnly || !speaker)) return null;
  const before = speaker ? e.tgtName || e.name || "" : e.tgt;
  const { out, count } = replaceSafeSegments(before, re, replaceText, { preserveCase });
  return count && out !== before ? { field: speaker ? "tgtName" : "tgt", before, after: out, count } : null;
}

// Mass Find & Replace across entries (supports Regex, Case Sensitive, Preserve Case, Exact Match, Translated Only, Target Field, Excluded IDs, and Undo)
export async function replaceInTranslations(store, pid, {
  findText,
  replaceText = "",
  fid,
  folder,
  fids,
  targetField = "tgt",
  regex = false,
  matchCase = false,
  preserveCase = false,
  exactMatch = false,
  translatedOnly = false,
  excludeIds = null
} = {}) {
  const re = buildFindRegex(findText, { regex, matchCase, exactMatch });
  if (!re) return { replacedEntries: 0, occurrences: 0, canUndo: false };
  // listEntries reads fids: [] as "no filter"; an empty scope must not rewrite the whole project.
  if (Array.isArray(fids) && fids.length === 0) return { replacedEntries: 0, occurrences: 0, canUndo: false };
  const p = draftProject(await ensureMigrated(store, pid));
  const es = await listEntries(store, pid, { fid, folder, fids });
  const exSet = excludeIds ? new Set(excludeIds) : null;
  const upd = [], snap = [];
  let occurrences = 0;

  for (const e of es) {
    if (exSet && exSet.has(e.id)) continue;
    const r = replaceInEntry(e, re, replaceText, { targetField, preserveCase, translatedOnly });
    if (!r) continue;
    snap.push(undoItem(e));
    occurrences += r.count;
    e[r.field] = r.after;
    upd.push(e);
  }
  if (upd.length) {
    const label = `Ganti '${clip(findText)}' → '${clip(replaceText)}' (${upd.length} baris)`;
    const ops = [{ op: 'putMany', table: 'entries', recs: upd }, ...await historyOps(store, pid, { kind: 'replace', label, items: snap })];
    await commitEntryOps(store, p, pid, ops);
  }
  return { replacedEntries: upd.length, occurrences, canUndo: upd.length > 0 };
}

// Japanese punctuation in the translations of a scope cleaned up as one undo step (see core/services/punctuation.js).
// rules: the rule ids to apply; excludeIds: entries to leave as they are.
export async function normalizePunctuationInTranslations(store, pid, { rules = DEFAULT_PUNCT_RULES, fid, folder, fids, excludeIds = null } = {}) {
  if (!rules.length) return { replacedEntries: 0, occurrences: 0, canUndo: false };
  // listEntries reads fids: [] as "no filter"; an empty scope must not rewrite the whole project.
  if (Array.isArray(fids) && fids.length === 0) return { replacedEntries: 0, occurrences: 0, canUndo: false };
  const p = draftProject(await ensureMigrated(store, pid));
  const es = await listEntries(store, pid, { fid, folder, fids });
  const exSet = excludeIds ? new Set(excludeIds) : null;
  const upd = [], snap = [];
  let occurrences = 0;
  for (const e of es) {
    if (exSet && exSet.has(e.id)) continue;
    const r = punctInEntry(e, rules);
    if (!r || !r.changed) continue;
    snap.push(undoItem(e));
    occurrences += r.count;
    e.tgt = r.after;
    upd.push(e);
  }
  if (upd.length) {
    const label = `Rapikan tanda baca (${upd.length} baris)`;
    const ops = [{ op: 'putMany', table: 'entries', recs: upd }, ...await historyOps(store, pid, { kind: 'punct', label, items: snap })];
    await commitEntryOps(store, p, pid, ops);
  }
  return { replacedEntries: upd.length, occurrences, canUndo: upd.length > 0 };
}

function setTerm(p, key, value) {
  p.glossary = p.glossary || {};
  if (value) p.glossary[key] = value; else delete p.glossary[key];
}

// Speaker of each given entry as written in its script file: Map(entry id -> name). An entry's own `name` may already be
// the translated one, which several speakers can share.
export async function rawSpeakers(store, entries) {
  const out = new Map(), byFile = new Map();
  for (const e of entries) {
    if (!byFile.has(e.fid)) byFile.set(e.fid, []);
    byFile.get(e.fid).push(e);
  }
  for (const [fid, es] of byFile) {
    const f = await store.get('files', fid);
    if (!f) continue;
    const ex = await importScript(f.name, (await getFileBlob(store, f)).bytes, { sg: [], ...importOptsOf(f) });
    const raw = new Map(ex.lines.map(l => LINE_RE.exec(l)).filter(Boolean).map(m => [m[1], m[2]]));
    for (const e of es) if (raw.has(e.idx)) out.set(e.id, raw.get(e.idx));
  }
  return out;
}

// Globally set speaker translation across project glossary and all matching entries
export async function renameSpeakerGlobally(store, pid, rawName, translatedName) {
  if (!rawName) return 0;
  const p = draftProject(await ensureMigrated(store, pid));
  const cleanTgt = (translatedName || "").trim();
  const was = (p.glossary || {})[rawName] || '';
  setTerm(p, rawName, cleanTgt);
  const all = await store.where("entries", "pid", pid);
  const shown = [was, cleanTgt].filter(n => n && n !== rawName);
  const raw = await rawSpeakers(store, all.filter(e => e.name !== rawName && shown.includes(e.name)));
  const upd = [], items = [];
  for (const e of all) {
    if (e.name === rawName || raw.get(e.id) === rawName) {
      if (e.tgtName !== cleanTgt) {
        items.push(undoItem(e));
        e.tgtName = cleanTgt;
        upd.push(e);
      }
    }
  }
  // Glossary and speaker names land together; reapplyGlossary then reads the committed glossary.
  const ops = [];
  if (upd.length) {
    const label = `Nama pembicara '${clip(rawName)}' → '${clip(cleanTgt)}' (${upd.length} baris)`;
    const glossary = { key: rawName, was, now: cleanTgt };
    ops.push({ op: 'putMany', table: 'entries', recs: upd }, ...await historyOps(store, pid, { kind: 'speaker', label, items, glossary }));
  }
  await commitWithProject(store, p, ops);
  await reapplyGlossary(store, pid);
  return upd.length;
}

// Re-parse all stored files in IndexedDB using the updated parser while keeping all existing translations
// opts.snapshots / requireSnapshot / onSnapshot: see preSnapshot; the snapshot is taken before any read-modify-write.
export async function reparseStoredFiles(store, pid, opts = {}) {
  const { onProgress, scnLang, astLang } = opts;
  const snapshot = await preSnapshot(store, pid, 'reparse', opts);
  const files = await listFiles(store, pid);
  let updatedFiles = 0, addedLines = 0, keptLines = 0;
  const reimport = emptyReimport();
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    if (onProgress) onProgress({ index: i + 1, total: files.length, name: f.path || f.name });
    await new Promise(r => setTimeout(r, 0));
    const blob = await getFileBlob(store, f);
    if (!blob || !blob.bytes || !blob.bytes.length) continue;
    const oldCount = f.entryCount || 0;
    const hint = f.kind === "artemis-txt" ? "artemis" : f.kind === "txt" ? "kirikiri" : "auto";
    const effScnLang = (typeof scnLang === 'number') ? scnLang : ((f.meta && typeof f.meta.scnLang === 'number') ? f.meta.scnLang : 0);
    const effAstLang = (astLang === 'en' || astLang === 'id' || astLang === 'ja') ? astLang : ((f.meta && f.meta.astLang) || 'ja');
    const r = await updateFileSource(store, f.id, blob.bytes, { txtHint: hint, vntpFilter: !!(f.meta && f.meta.vntpFilter), scnLang: effScnLang, astLang: effAstLang });
    updatedFiles++;
    addedLines += Math.max(0, r.count - oldCount);
    keptLines += r.kept || 0;
    addReimport(reimport, r.report);
  }
  await recount(store, pid);
  return { updatedFiles, addedLines, keptLines, reimport, snapshot };
}
