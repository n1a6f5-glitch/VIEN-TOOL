// ui/editor/EditorList.js — the editor screen: virtual list of entries with jump-to-row controls.
// No props. The scope and filters live in S (fid, folder, status, q, onlyChoices), shared with Cek and the old Batch screen.
// It reloads after a filter change and after bulk actions (appStore.dataRev), never after a single row is saved.
import { html, useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from '../components/preact.js';
import { Button, Sheet, VirtualList } from '../components/index.js';
import * as P from '../../core/project.js';
import { toast, toastError } from '../dom.js';
import { useMedia } from '../media.js';
import { hashParam } from '../router.js';
import { useStore } from '../store.js';
import { ctx, S, refreshStats, resolveScopeFids, sanitizeScope } from '../state.js';
import { t } from '../strings.js';
import { flushDrafts, forgetSaved, markDone } from './autosave.js';
import { isFiltered, openSource, scriptContext } from './entry-source.js';
import { EntryRow } from './EntryRow.js';
import { FilesPanel, scopeLabel, useFiles } from './FilesPanel.js';
import { FilterBar } from './FilterBar.js';
import { FocusSheet } from './FocusSheet.js';
import { closeIndex, openIndex } from './search-cache.js';
import { shortcutOf, ShortcutHelp } from './shortcuts.js';

// Longer than a mouse click: context lines must not move a button between press and release.
const CONTEXT_DELAY = 150;
// Results of a running search are added to the list at most this often.
const PARTIAL_DELAY = 100;
const PANEL = '(min-width: 1200px)';
const PHONE = '(max-width: 899.98px) and (pointer: coarse)';

const sameFilter = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Rows the running search has to read, for its progress text (see searchEntryIds).
function rowsToScan(files, { status }) {
  const fids = resolveScopeFids(files);
  if (fids && fids.length === 1) return files.find(f => f.id === fids[0]).stats.total;
  const { stats } = ctx.proj;
  return status ? stats[status] : stats.total;
}

function FilesButton({ pid, onOpen }) {
  const files = useFiles(pid);
  return html`<${Button} icon="folder" aria-haspopup="dialog" data-testid="editor-files-open" onClick=${onOpen}>${scopeLabel(files)}</${Button}>`;
}

function List({ pid }) {
  const dataRev = useStore(s => s.dataRev);
  const [src, setSrc] = useState(null);
  const [, redraw] = useReducer(x => x + 1, 0);
  const [run, reload] = useReducer(x => x + 1, 0);
  const [searching, setSearching] = useState(null);
  const [filesOpen, setFilesOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const panel = useMedia(PANEL);
  const phone = useMedia(PHONE);
  const [sheetAt, setSheetAt] = useState(-1);
  const [active, setActive] = useState(null);
  const [context, setContext] = useState(null);
  const [focusAt, setFocusAt] = useState(-1);
  const range = useRef([0, 20]);
  const activeIndex = useRef(-1);
  const api = useRef(null);
  const gidInput = useRef(null);
  const loading = useRef(null);
  const shown = useRef(null);
  const jump = useRef(-1);
  const activeRef = useRef(null);
  // The row asked for in the address (#/editor?gid=12), opened once.
  const wanted = useRef(parseInt(hashParam('gid'), 10) || 0);
  const goToRef = useRef(null);
  activeRef.current = active;

  useEffect(() => {
    const ac = loading.current = new AbortController();
    const { signal } = ac;
    // Shows `next`, which may still be growing. A list with another filter starts at the top, or at the row being
    // edited (`at`) when there is one.
    const show = async (next, forget, at = -1) => {
      const replaces = !shown.current || !sameFilter(shown.current.filter, next.filter);
      await next.load(...(replaces ? [Math.max(0, at), Math.max(0, at) + 20] : range.current));
      if (signal.aborted) return;
      if (replaces) jump.current = at;
      shown.current = next;
      forget();
      setSrc(next);
      redraw();
    };
    (async () => {
      await flushDrafts();
      const files = await P.listFiles(ctx.store, pid);
      sanitizeScope(files);
      const { fid, folder, status, q, onlyChoices } = S;
      const filter = { fid, folder, status, q, onlyChoices };
      const total = rowsToScan(files, filter);
      const forget = forgetSaved();
      let last = 0, partial = false;
      const next = await openSource(ctx.store, pid, filter, {
        signal,
        onProgress: (part, p) => {
          setSearching({ ...p, total });
          if (!part.items.length || performance.now() - last < PARTIAL_DELAY) return;
          last = performance.now();
          partial = true;
          show(part, forget).catch(err => { if (!signal.aborted) toastError(t('editor.list'), err); });
        }
      });
      const at = activeRef.current ? await next.indexOf(activeRef.current) : -1;
      await show(next, forget, partial || q.trim() ? -1 : at);
      if (signal.aborted) return;
      activeIndex.current = at;
      setSearching(null);
      openIndex(pid);
    })().catch(err => {
      if (signal.aborted) return;
      setSearching(null);
      toastError(t('editor.list'), err);
    });
    return () => ac.abort();
  }, [pid, dataRev, run]);

  useLayoutEffect(() => {
    if (jump.current > 0) api.current.scrollToIndex(jump.current - 1);
    jump.current = -1;
  }, [src]);

  useEffect(() => {
    const gid = wanted.current;
    // A running search may still add the row.
    if (!src || !gid || searching) return;
    wanted.current = 0;
    src.indexOfGid(gid).then(i => goToRef.current(i, t('editor.noGid', { gid }))).catch(err => toastError(t('editor.list'), err));
  }, [src, searching]);

  useEffect(() => {
    refreshStats();
    return () => { flushDrafts(); closeIndex(); };
  }, []);

  useEffect(() => {
    if (!active) return undefined;
    let live = true;
    const timer = setTimeout(async () => {
      try {
        await flushDrafts();
        const c = await scriptContext(ctx.store, active);
        if (live) setContext({ ...c, id: active.id });
      } catch (err) { if (live) toastError(t('editor.list'), err); }
    }, CONTEXT_DELAY);
    return () => { live = false; clearTimeout(timer); };
  }, [active && active.id, dataRev]);

  useEffect(() => {
    const onKey = e => {
      if (shortcutOf(e) !== 'search' || document.querySelector('dialog[open]')) return;
      const box = document.querySelector('.v-editor-search');
      if (!box) return;
      e.preventDefault();
      box.focus();
      box.select();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const onRange = useCallback((first, last) => {
    range.current = [first, last];
    if (src) src.load(first, last).then(changed => { if (changed) redraw(); }, err => toastError(t('editor.list'), err));
  }, [src]);
  const onFocused = useCallback(() => setFocusAt(-1), []);

  if (!src) return html`<div class="v-editor" aria-busy="true"><p class="v-muted">${t('editor.loading')}</p></div>`;

  const onFilter = patch => { Object.assign(S, patch); reload(); };
  const onPick = patch => { setFilesOpen(false); onFilter(patch); };
  const goTo = (index, missing) => {
    if (index < 0) { toast(missing); return; }
    if (phone) { sheetMove(index); return; }
    // One row of room above, so the context lines before the target are visible.
    api.current.scrollToIndex(index - 1);
    setFocusAt(index);
  };
  goToRef.current = goTo;
  // A neighbouring row is usually on screen already; the row scrolls itself into view when it takes the focus.
  const moveTo = index => {
    if (index < 0 || index >= src.items.length) { toast(t('editor.lastRow')); return; }
    if (src.at(index) && document.querySelector(`.v-editor .v-vlist-row[data-index="${index}"]`)) setFocusAt(index);
    else goTo(index);
  };
  const finish = async (index, skip) => {
    if (!markDone(src.at(index))) return;
    if (!skip) { moveTo(index + 1); return; }
    await flushDrafts();
    const next = await src.nextTodo(index, ['todo', 'draft']);
    if (next < 0) toast(t('editor.noPending')); else moveTo(next);
  };
  const openSheet = async index => {
    if (index < 0 || index >= src.items.length) { toast(t('editor.lastRow')); return; }
    const entry = await src.get(index);
    if (!entry) return;
    activeIndex.current = index;
    setActive(entry);
    setSheetAt(index);
    setFocusAt(index);
  };
  const sheetMove = index => openSheet(index).catch(err => toastError(t('editor.list'), err));
  const closeSheet = () => {
    api.current.scrollToIndex(sheetAt);
    setSheetAt(-1);
    setFocusAt(-1);
    flushDrafts();
  };
  const onKey = e => {
    const key = shortcutOf(e);
    const at = e.target.closest('.v-vlist-row');
    if (!at || !['done', 'doneTodo', 'prev', 'next'].includes(key)) return;
    e.preventDefault();
    const index = +at.dataset.index;
    if (key === 'prev' || key === 'next') moveTo(index + (key === 'next' ? 1 : -1));
    else finish(index, key === 'doneTodo').catch(err => toastError(t('editor.list'), err));
  };
  const goGid = async e => {
    e.preventDefault();
    const gid = parseInt(gidInput.current.value.replace('#', ''), 10);
    if (gid > 0) goTo(await src.indexOfGid(gid), t('editor.noGid', { gid }));
  };
  const goTodo = async () => {
    await flushDrafts();
    goTo(await src.nextTodo(activeIndex.current), t('editor.noTodo'));
  };

  const renderItem = (_, i) => {
    const entry = src.at(i);
    if (!entry) return html`<div class="v-entry" aria-busy="true"></div>`;
    if (phone) return html`<${EntryRow} key=${entry.id} entry=${entry} context=${null} onOpen=${() => sheetMove(i)} />`;
    return row(entry, i);
  };
  const row = (entry, i) => html`<${EntryRow} key=${entry.id} entry=${entry} context=${context && active.id === entry.id && context.id === entry.id ? context : null}
    wantFocus=${focusAt === i} onFocused=${onFocused} onActivate=${e => { activeIndex.current = i; setActive(e); }} />`;
  const inSheet = phone && sheetAt >= 0 ? active : null;

  const n = src.items.length;
  const count = searching ? t('editor.searching', searching) : t(isFiltered(src.filter) ? 'editor.results' : 'editor.count', { n });
  return html`<div class="v-editor-cols">
  ${panel ? html`<${FilesPanel} pid=${pid} onPick=${onPick} />`
    : html`<${Sheet} open=${filesOpen} onClose=${() => setFilesOpen(false)} title=${t('files.title')} data-testid="editor-files-sheet">
      <${FilesPanel} pid=${pid} onPick=${onPick} />
    </${Sheet}>`}
  <div class="v-editor" data-testid="editor" onKeyDown=${onKey}>
    <${FocusSheet} open=${!!inSheet} gid=${inSheet ? inSheet.gid : ''} onClose=${closeSheet} onPrev=${() => sheetMove(sheetAt - 1)} onNext=${() => sheetMove(sheetAt + 1)}
      onDone=${() => { if (markDone(inSheet)) sheetMove(sheetAt + 1); }}>
      ${inSheet ? row(inSheet, sheetAt) : null}
    </${FocusSheet}>
    <${ShortcutHelp} open=${helpOpen} onClose=${() => setHelpOpen(false)} />
    <${FilterBar} pid=${pid} onFilter=${onFilter} onTyping=${() => loading.current.abort()} />
    <div class="v-editor-bar">
      ${panel ? null : html`<${FilesButton} pid=${pid} onOpen=${() => setFilesOpen(true)} />`}
      <span class="v-muted v-grow" role="status" data-testid="editor-count">${count}</span>
      <form onSubmit=${goGid}>
        <input ref=${gidInput} class="v-input v-editor-gid" data-testid="editor-gid" inputmode="numeric" aria-label=${t('editor.gid')} placeholder="#gid" />
        <${Button} type="submit" data-testid="editor-go-gid">${t('editor.goGid')}</${Button}>
      </form>
      <${Button} onClick=${goTodo} title=${t('editor.goTodoHint')} data-testid="editor-go-todo">${t('editor.goTodo')}</${Button}>
      <${Button} title=${t('editor.help')} aria-label=${t('editor.help')} data-testid="editor-help" onClick=${() => setHelpOpen(true)}>?</${Button}>
    </div>
    <${VirtualList} key=${JSON.stringify(src.filter)} items=${src.items} itemKey=${it => it} estimate=${150} overscan=${3} height="100%" label=${t('editor.list')}
      apiRef=${api} onRange=${onRange} renderItem=${renderItem} data-testid="editor-list" />
  </div></div>`;
}

export function EditorList() {
  const project = useStore(s => s.project);
  const pid = project ? project.id : ctx.proj && ctx.proj.id;
  return pid ? html`<${List} key=${pid} pid=${pid} />` : null;
}
