// ui/editor/EditorList.js — the editor screen: virtual list of entries with jump-to-row controls.
// No props. The scope comes from S (fid, folder, status, q, onlyChoices), read when the list opens.
// It reloads after bulk actions (appStore.dataRev), never after a single row is saved.
import { html, useCallback, useEffect, useRef, useState } from '../components/preact.js';
import { Button, VirtualList } from '../components/index.js';
import * as P from '../../core/project.js';
import { toast, toastError } from '../dom.js';
import { useStore } from '../store.js';
import { ctx, S, refreshStats, sanitizeScope } from '../state.js';
import { t } from '../strings.js';
import { flushDrafts, forgetSaved } from './autosave.js';
import { openSource, scriptContext } from './entry-source.js';
import { EntryRow } from './EntryRow.js';

// Longer than a mouse click: context lines must not move a button between press and release.
const CONTEXT_DELAY = 150;

function List({ pid }) {
  const dataRev = useStore(s => s.dataRev);
  const [src, setSrc] = useState(null);
  const [, redraw] = useState(0);
  const [active, setActive] = useState(null);
  const [context, setContext] = useState(null);
  const [focusAt, setFocusAt] = useState(-1);
  const range = useRef([0, 20]);
  const activeIndex = useRef(-1);
  const api = useRef(null);
  const gidInput = useRef(null);

  useEffect(() => {
    const ac = new AbortController();
    (async () => {
      await flushDrafts();
      sanitizeScope(await P.listFiles(ctx.store, pid));
      const { fid, folder, status, q, onlyChoices } = S;
      const next = await openSource(ctx.store, pid, { fid, folder, status, q, onlyChoices }, { signal: ac.signal });
      forgetSaved();
      await next.load(...range.current);
      if (!ac.signal.aborted) setSrc(next);
    })().catch(err => { if (!ac.signal.aborted) toastError(t('editor.list'), err); });
    return () => ac.abort();
  }, [pid, dataRev]);

  useEffect(() => {
    refreshStats();
    return () => { flushDrafts(); };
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

  const onRange = useCallback((first, last) => {
    range.current = [first, last];
    if (src) src.load(first, last).then(changed => { if (changed) redraw(x => x + 1); }, err => toastError(t('editor.list'), err));
  }, [src]);
  const onFocused = useCallback(() => setFocusAt(-1), []);

  if (!src) return html`<div class="v-editor" aria-busy="true"><p class="v-muted">${t('editor.loading')}</p></div>`;

  const goTo = (index, missing) => {
    if (index < 0) { toast(missing); return; }
    // One row of room above, so the context lines before the target are visible.
    api.current.scrollToIndex(index - 1);
    setFocusAt(index);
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
    return html`<${EntryRow} key=${entry.id} entry=${entry} context=${context && active.id === entry.id && context.id === entry.id ? context : null}
      wantFocus=${focusAt === i} onFocused=${onFocused} onActivate=${e => { activeIndex.current = i; setActive(e); }} />`;
  };

  return html`<div class="v-editor" data-testid="editor">
    <div class="v-editor-bar">
      <span class="v-muted v-grow" data-testid="editor-count">${t('editor.count', { n: src.items.length })}</span>
      <form onSubmit=${goGid}>
        <input ref=${gidInput} class="v-input v-editor-gid" data-testid="editor-gid" inputmode="numeric" aria-label=${t('editor.gid')} placeholder="#gid" />
        <${Button} type="submit" data-testid="editor-go-gid">${t('editor.goGid')}</${Button}>
      </form>
      <${Button} onClick=${goTodo} data-testid="editor-go-todo">${t('editor.goTodo')}</${Button}>
    </div>
    <${VirtualList} items=${src.items} itemKey=${it => it} estimate=${150} overscan=${3} height="100%" label=${t('editor.list')}
      apiRef=${api} onRange=${onRange} renderItem=${renderItem} data-testid="editor-list" />
  </div>`;
}

export function EditorList() {
  const project = useStore(s => s.project);
  const pid = project ? project.id : ctx.proj && ctx.proj.id;
  return pid ? html`<${List} key=${pid} pid=${pid} />` : null;
}
