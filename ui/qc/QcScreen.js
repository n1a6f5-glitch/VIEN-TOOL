// ui/qc/QcScreen.js — the check screen: QC issues by type, with repairs that can be undone; translations whose source
// changed; and translations without a line (ui/qc/orphans.js).
// No props. The scope is S.fid / S.folder, shared with the editor. It scans when there is no current result
// (ui/qc/qc-cache.js). From 1200px a chosen row opens in a panel next to the list, below that in the editor.
import { html, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from '../components/preact.js';
import { Button, EmptyState, Progress, Sheet, VirtualList } from '../components/index.js';
import * as P from '../../core/project.js';
import { CRIT_TYPES, ISSUE_LABEL } from '../../core/qc.js';
import { logOut, toast, toastError, withBusy } from '../dom.js';
import { edit, flushDrafts, forgetSaved } from '../editor/autosave.js';
import { Changed, EntryRow } from '../editor/EntryRow.js';
import { FilesPanel, scopeLabel, useFiles } from '../editor/FilesPanel.js';
import { useMedia } from '../media.js';
import { navigate } from '../router.js';
import { ctx, markDataChanged, refreshStats, resolveScopeFids, S } from '../state.js';
import { useStore } from '../store.js';
import { t } from '../strings.js';
import { BatchSheet } from './BatchSheet.js';
import { OrphanList } from './orphans.js';
import { currentQc, dropQc, qcSaved, scanQc } from './qc-cache.js';

const PANEL = '(min-width: 1200px)';
const FIXABLE = ['tag', 'tag_malformed', 'br'];
const TYPES = [...CRIT_TYPES, 'gls'];
// Where the user was, for coming back from the editor.
const view = { pid: '', group: '', id: '' };

function toEditor(gid) {
  Object.assign(S, { status: '', q: '', onlyChoices: false });
  navigate('editor-baru', { query: 'gid=' + gid });
}

// The chosen row as it is in the database; read again after bulk actions.
function useEntry(pid, id, dataRev) {
  const [entry, setEntry] = useState(null);
  useEffect(() => {
    let live = true;
    (async () => {
      await flushDrafts();
      const forget = forgetSaved();
      const { rows } = id ? await P.getEntryWindow(ctx.store, pid, { ids: [id], count: 1, context: 0 }) : { rows: [] };
      if (!live) return;
      forget();
      setEntry((rows[0] && rows[0].entry) || null);
    })().catch(err => toastError(t('qc.title'), err));
    return () => { live = false; };
  }, [pid, id, dataRev]);
  return entry && entry.id === id ? entry : null;
}

function Row({ row, type, selected, onOpen }) {
  const save = patch => edit(row.entry, { status: 'draft', ...patch }, { now: true });
  const { entry } = row;
  return html`<div class=${'v-qc-row' + (selected ? ' v-qc-selected' : '')}>
    <button type="button" class="v-qc-open" data-testid="qc-issue" data-gid=${entry.gid} aria-current=${selected ? 'true' : undefined} onClick=${onOpen}>
      <span class="v-muted v-entry-gid">#${entry.gid}</span>
      <span lang="ja">${entry.src}</span>
      <span>${entry.tgt}</span>
      <span class="v-qc-desc">${row.issues.filter(i => i.type === type).map(i => i.desc).join(' ')}</span>
    </button>
    ${type === 'changed' ? html`<div class="v-qc-changed"><${Changed} entry=${entry} onOk=${() => save({ reviewed: true })} onRevise=${() => { save(); onOpen(); }} /></div>` : null}
  </div>`;
}

function Screen({ pid }) {
  const dataRev = useStore(s => s.dataRev);
  useStore(s => s.qcStamp);
  const files = useFiles(pid);
  const panel = useMedia(PANEL);
  const [run, rerun] = useReducer(x => x + 1, 0);
  const [progress, setProgress] = useState(null);
  const [group, setGroup] = useState(view.pid === pid ? view.group : '');
  const [sel, setSel] = useState(view.pid === pid ? view.id : '');
  const [wantFocus, setWantFocus] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);
  const [undo, setUndo] = useState(null);
  const [orphans, setOrphans] = useState([]);
  const [discarded, onDiscarded] = useReducer(x => x + 1, 0);
  const scan = useRef(null);
  const api = useRef(null);

  useEffect(() => {
    if (currentQc(pid)) return undefined;
    const ac = scan.current = new AbortController();
    const { signal } = ac;
    setProgress({ done: 0, total: 0 });
    (async () => {
      await flushDrafts();
      signal.throwIfAborted();
      await scanQc(pid, { signal, onProgress: setProgress });
    })().catch(err => { if (!signal.aborted) toastError(t('qc.title'), err); })
      .finally(() => { if (scan.current === ac) { scan.current = null; setProgress(null); } });
    return () => ac.abort();
  }, [pid, dataRev, run]);

  useEffect(() => {
    let live = true;
    P.canUndo(ctx.store, pid).then(u => { if (live) setUndo(u); }, () => {});
    return () => { live = false; };
  }, [pid, dataRev]);

  useEffect(() => {
    let live = true;
    P.listOrphans(ctx.store, pid).then(list => {
      const fids = resolveScopeFids(files);
      if (live) setOrphans(fids ? list.filter(o => fids.includes(o.fid)) : list);
    }, err => toastError(t('qc.group.orphan'), err));
    return () => { live = false; };
  }, [pid, dataRev, files, run, discarded]);

  useEffect(() => () => { flushDrafts(); }, []);

  const qc = currentQc(pid);
  const byType = useMemo(() => {
    const out = Object.fromEntries(TYPES.map(k => [k, []]));
    if (qc) for (const r of qc.issues) for (const k of new Set(r.issues.map(i => i.type))) if (out[k]) out[k].push(r);
    out.changed = qc ? qc.changed : [];
    return out;
  }, [qc && qc.issues, qc && qc.changed]);
  const groups = [...TYPES, 'changed'].map(id => ({ id, label: ISSUE_LABEL[id] || t('qc.group.' + id), count: qc ? byType[id].length : null }));
  groups.push({ id: 'orphan', label: t('qc.group.orphan'), count: orphans.length });
  const type = group || ((qc && groups.find(g => g.count)) || groups[0]).id;
  const rows = byType[type] || [];
  const entry = useEntry(pid, panel ? sel : '', dataRev);

  // Back from the editor: show the row that was opened.
  useLayoutEffect(() => {
    const i = rows.findIndex(r => r.entry.id === sel);
    if (i > 0 && api.current) api.current.scrollToIndex(i - 1);
  }, []);

  const pick = id => { Object.assign(view, { pid, group: id }); setGroup(id); };
  const open = e => {
    Object.assign(view, { pid, group: type, id: e.id });
    if (!panel) { toEditor(e.gid); return; }
    setGroup(type);
    setSel(e.id);
    setWantFocus(true);
  };
  const again = () => { dropQc(); rerun(); };
  const fix = ids => {
    pick(type);
    return withBusy(t('qc.fixing'), async () => {
      const n = await P.qcFixTags(ctx.store, pid, ids);
      const fixed = await P.getEntryWindow(ctx.store, pid, { ids, count: ids.length, context: 0 });
      markDataChanged();
      qcSaved(fixed.rows.map(r => r.entry).filter(Boolean));
      await refreshStats();
      logOut(t('qc.fixed', { n }));
      toast(t('qc.fixed', { n }));
    });
  };
  const undoLast = () => withBusy(t('qc.undoing'), async () => {
    const n = await P.undoApply(ctx.store, pid);
    markDataChanged();
    await refreshStats();
    toast(t('qc.undone', { n }));
  });
  const onScope = patch => { Object.assign(S, patch); setFilesOpen(false); rerun(); };

  let body;
  if (type === 'orphan') {
    body = orphans.length ? html`<${OrphanList} pid=${pid} orphans=${orphans} files=${files} onDiscarded=${onDiscarded} />` : html`<${EmptyState} icon="done" title=${t('qc.clean')} />`;
  } else if (progress) {
    body = html`<div class="v-card v-stack" data-testid="qc-progress">
      <${Progress} value=${progress.done} max=${progress.total || 1} showLabel label=${t('qc.scanning', progress)} />
      <div><${Button} onClick=${() => scan.current && scan.current.abort()} data-testid="qc-cancel">${t('qc.cancel')}</${Button}></div>
    </div>`;
  } else if (!qc) {
    body = html`<${EmptyState} icon="check" title=${t('qc.stopped')}
      action=${html`<${Button} variant="primary" onClick=${again} data-testid="qc-start">${t('qc.run')}</${Button}>`} />`;
  } else {
    body = html`
      ${FIXABLE.includes(type) && rows.length ? html`<div><${Button} variant="primary" onClick=${() => fix(rows.map(r => r.entry.id))} data-testid="qc-fix-all">${t('qc.fixAll', { n: rows.length })}</${Button}></div>` : null}
      ${rows.length ? html`<${VirtualList} key=${type} items=${rows} itemKey=${r => r.entry.id} estimate=${110} height="100%" label=${t('qc.list')} apiRef=${api} data-testid="qc-list"
        renderItem=${r => html`<${Row} row=${r} type=${type} selected=${panel && r.entry.id === sel} onOpen=${() => open(r.entry)} />`} />`
        : html`<${EmptyState} icon="done" title=${t('qc.clean')} />`}`;
  }

  const mine = entry && qc && qc.issues.find(r => r.entry.id === entry.id);
  return html`<div class="v-qc" data-testid="qc">
    <div class="v-row">
      <h1 class="v-grow">${t('qc.title')}</h1>
      <${Button} icon="folder" aria-haspopup="dialog" onClick=${() => setFilesOpen(true)} data-testid="qc-files-open">${scopeLabel(files)}</${Button}>
      <${Button} icon="refresh" disabled=${!!progress} onClick=${again} data-testid="qc-run">${t('qc.again')}</${Button}>
      <${Button} icon="batch" aria-haspopup="dialog" onClick=${() => setBatchOpen(true)} data-testid="qc-batch-open">${t('qc.batch')}</${Button}>
      <${Button} disabled=${!undo} onClick=${undoLast} data-testid="qc-undo">${undo ? t('qc.undo', undo) : t('qc.undoNone')}</${Button}>
    </div>
    <div class="v-qc-cols">
      <div class="v-qc-groups" role="group" aria-label=${t('qc.groups')}>
        ${groups.map(g => html`<button type="button" key=${g.id} class="v-qc-group" data-testid=${'qc-group-' + g.id} aria-pressed=${g.id === type ? 'true' : 'false'} onClick=${() => pick(g.id)}>
          <span>${g.label}</span><span class="v-chip-count" data-testid="qc-count">${g.count === null ? '–' : g.count}</span>
          <small class="v-muted">${t('qc.desc.' + g.id)}</small>
        </button>`)}
      </div>
      <div class="v-qc-main">${body}</div>
      ${panel ? html`<aside class="v-qc-panel" aria-label=${t('qc.panel')} data-testid="qc-panel">
        ${entry ? html`
          <div class="v-row">
            ${mine && mine.issues.some(i => FIXABLE.includes(i.type)) ? html`<${Button} variant="primary" onClick=${() => fix([entry.id])} data-testid="qc-fix-row">${t('qc.fixRow')}</${Button}>` : null}
            <${Button} icon="editor" onClick=${() => toEditor(entry.gid)} data-testid="qc-open-editor">${t('qc.openEditor')}</${Button}>
          </div>
          ${qc ? html`<ul class="v-plain-list v-qc-desc" data-testid="qc-panel-issues">${mine ? mine.issues.map(i => html`<li>${i.desc}</li>`) : html`<li>${t('qc.rowClean')}</li>`}</ul>` : null}
          <${EntryRow} key=${entry.id} entry=${entry} context=${null} wantFocus=${wantFocus} onFocused=${() => setWantFocus(false)} onActivate=${() => {}} />`
        : html`<p class="v-muted">${t('qc.pick')}</p>`}
      </aside>` : null}
    </div>
    <${Sheet} open=${filesOpen} onClose=${() => setFilesOpen(false)} title=${t('files.title')} data-testid="qc-files-sheet">
      <${FilesPanel} pid=${pid} onPick=${onScope} />
    </${Sheet}>
    <${BatchSheet} open=${batchOpen} onClose=${() => setBatchOpen(false)} pid=${pid} issues=${qc && qc.issues} />
  </div>`;
}

export function QcScreen() {
  const project = useStore(s => s.project);
  const pid = project ? project.id : ctx.proj && ctx.proj.id;
  return pid ? html`<${Screen} key=${pid} pid=${pid} />` : null;
}
