// ui/ganti/ReplaceSheet.js — Find & Replace with a preview of every change. Props: open, onClose.
// The scope starts as the file or folder chosen in the editor's tree; changing it here leaves the editor alone.
// Replacing needs a finished preview of the current input and the current data (see `key`).
import { html, useEffect, useRef, useState } from '../components/preact.js';
import { Button, Input, Progress, Select, Sheet } from '../components/index.js';
import * as P from '../../core/project.js';
import { checkReplace, previewReplace } from '../../core/services/replace.js';
import { logOut, toastError, withBusy } from '../dom.js';
import { flushDrafts } from '../editor/autosave.js';
import { FilesPanel, scopeLabel, useFiles } from '../editor/FilesPanel.js';
import { ctx, markDataChanged, refreshStats, S, sanitizeScope } from '../state.js';
import { appStore, useStore } from '../store.js';
import { t } from '../strings.js';
import { UndoButton } from '../undo-button.js';

const DELAY = 500;
const OPTIONS = ['regex', 'matchCase', 'exactMatch', 'preserveCase', 'translatedOnly'];

function Row({ row, checked, disabled, onToggle }) {
  return html`<li class="v-fr-row" data-testid="fr-preview-row" data-gid=${row.gid}>
    <label class="v-check"><input type="checkbox" checked=${checked} disabled=${disabled} onChange=${onToggle} /><span class="v-muted">#${row.gid}</span></label>
    <div class="v-fr-text"><del data-testid="fr-before">${row.before}</del><ins data-testid="fr-after">${row.after}</ins></div>
  </li>`;
}

function Body({ pid }) {
  const dataRev = useStore(s => s.dataRev);
  const total = useStore(s => s.stats.total);
  // The overlay of withBusy lies under this sheet, so the sheet shows the wait itself.
  const busy = useStore(s => (s.status.mode === 'busy' ? s.status.text : ''));
  const files = useFiles(pid);
  const [opts, setOpts] = useState({ findText: '', replaceText: '', targetField: 'tgt', fid: S.fid, folder: S.folder });
  const [excluded, setExcluded] = useState(() => new Set());
  const [preview, setPreview] = useState(null);
  const [scan, setScan] = useState(null);
  const [stopped, setStopped] = useState('');
  const [run, setRun] = useState(0);
  const [result, setResult] = useState({ text: '', rev: -1 });
  const [scopeOpen, setScopeOpen] = useState(false);
  const abort = useRef(null);
  const last = useRef(Promise.resolve());

  const { error, tagInFind } = checkReplace(opts);
  const key = JSON.stringify([opts, dataRev, run]);
  const fresh = !error && preview && preview.key === key ? preview : null;

  const change = patch => {
    setOpts(o => ({ ...o, ...patch }));
    setResult({ text: '', rev: -1 });
    if (!('replaceText' in patch)) setExcluded(new Set());
  };

  // The tree's scope can name a file that is gone or belongs to another project.
  useEffect(() => {
    P.listFiles(ctx.store, pid).then(list => {
      sanitizeScope(list);
      setOpts(o => ({ ...o, fid: S.fid, folder: S.folder }));
    }).catch(err => toastError(t('fr.title'), err));
  }, []);

  useEffect(() => {
    if (error) return undefined;
    setStopped('');
    const ac = abort.current = new AbortController();
    const { signal } = ac;
    const read = async () => {
      await flushDrafts();
      signal.throwIfAborted();
      const found = await previewReplace(ctx.store, pid, opts, { signal, onProgress: p => { if (!signal.aborted) setScan({ ...p, key }); } });
      // Only rows on screen can be left out.
      const ids = new Set(found.rows.map(r => r.id));
      setExcluded(cur => new Set([...cur].filter(id => ids.has(id))));
      setPreview({ ...found, key });
    };
    const timer = setTimeout(() => {
      // An aborted scan ends at its next chunk; the new one starts after that.
      last.current = last.current.then(() => (signal.aborted ? undefined : read()))
        .catch(err => { if (!signal.aborted) { setStopped(key); toastError(t('fr.title'), err); } });
    }, DELAY);
    return () => { clearTimeout(timer); ac.abort(); };
  }, [key, error]);

  const cancel = () => { abort.current.abort(); setStopped(key); };
  // withBusy ignores a second click while the first one runs.
  const apply = () => withBusy(t('fr.busy'), async () => {
    const r = await P.replaceInTranslations(ctx.store, pid, { ...opts, excludeIds: [...excluded] });
    markDataChanged();
    await refreshStats();
    const text = t('fr.done', { hits: r.occurrences, n: r.replacedEntries });
    setResult({ text, rev: appStore.get().dataRev });
    logOut(text);
  });
  const toggle = id => setExcluded(cur => { const next = new Set(cur); if (!next.delete(id)) next.add(id); return next; });

  const n = fresh ? fresh.lines - excluded.size : 0;
  const rest = fresh ? fresh.lines - fresh.rows.length : 0;
  const file = opts.fid && files.find(f => f.id === opts.fid);
  const toScan = file ? file.stats.total : total;
  const now = scan && scan.key === key ? scan : null;
  let state;
  if (error) state = error === 'none' ? html`<p class="v-muted">${t('fr.start')}</p>` : null;
  else if (fresh) {
    state = html`<p role="status" data-testid="fr-info">${t('fr.found', { hits: fresh.occurrences, n: fresh.lines })}</p>
      ${rest ? html`<p class="v-muted" data-testid="fr-more">${t('fr.more', { n: fresh.rows.length, rest })}</p>` : null}`;
  } else if (stopped === key) {
    state = html`<div class="v-row" data-testid="fr-stopped"><span class="v-grow" role="status">${t('fr.stopped')}</span>
      <${Button} onClick=${() => setRun(x => x + 1)} data-testid="fr-again">${t('fr.again')}</${Button}></div>`;
  } else {
    state = html`<div class="v-stack" data-testid="fr-progress">
      <${Progress} value=${now ? now.scanned : 0} max=${toScan || 1} showLabel label=${now ? t('fr.scanning', { scanned: now.scanned, n: now.lines, total: toScan }) : t('fr.waiting')} />
      <div><${Button} onClick=${cancel} data-testid="fr-cancel">${t('fr.cancel')}</${Button}></div>
    </div>`;
  }

  return html`<div class="v-stack">
    <${Input} id="fr-find" label=${t('fr.find')} value=${opts.findText} disabled=${!!busy} autofocus autocomplete="off" spellcheck="false" data-testid="fr-find"
      onInput=${e => change({ findText: e.target.value })} hint=${tagInFind ? t('fr.tagHint') : ''} error=${['regex', 'blank'].includes(error) ? t('fr.error.' + error) : ''} />
    <${Input} id="fr-replace" label=${t('fr.replace')} value=${opts.replaceText} disabled=${!!busy} autocomplete="off" spellcheck="false" data-testid="fr-replace"
      onInput=${e => change({ replaceText: e.target.value })} error=${error === 'tag' ? t('fr.error.tag') : ''} />
    <fieldset class="v-fr-options" disabled=${!!busy}>
      <legend class="v-sr-only">${t('fr.options')}</legend>
      ${OPTIONS.map(k => html`<label key=${k} class="v-check"><input type="checkbox" checked=${!!opts[k]} onChange=${e => change({ [k]: e.target.checked })} data-testid=${'fr-' + k} />
        <span>${t('fr.' + k)}</span></label>`)}
    </fieldset>
    <${Select} id="fr-target" label=${t('fr.target')} value=${opts.targetField} disabled=${!!busy} onChange=${e => change({ targetField: e.target.value })} data-testid="fr-target"
      options=${['tgt', 'speaker'].map(v => ({ value: v, label: t('fr.target.' + v) }))} />
    <div><${Button} icon="folder" disabled=${!!busy} aria-haspopup="dialog" onClick=${() => setScopeOpen(true)} data-testid="fr-scope">${t('fr.scope', { name: scopeLabel(files, opts) })}</${Button}></div>
    <div class="v-row">
      <${Button} variant="primary" disabled=${!!busy || n < 1} onClick=${apply} data-testid="fr-apply">${t('fr.apply', { n })}</${Button}>
      <${UndoButton} pid=${pid} data-testid="fr-undo" ...${busy ? { disabled: true } : {}} />
    </div>
    <p role="status" data-testid="fr-result">${busy || (result.rev === dataRev ? result.text : '')}</p>
    ${state}
    ${fresh && fresh.rows.length ? html`<ul class="v-plain-list" aria-label=${t('fr.list')}>
      ${fresh.rows.map(r => html`<${Row} key=${r.id} row=${r} checked=${!excluded.has(r.id)} disabled=${!!busy} onToggle=${() => toggle(r.id)} />`)}
    </ul>` : null}
    <${Sheet} open=${scopeOpen} onClose=${() => setScopeOpen(false)} title=${t('files.title')} data-testid="fr-scope-sheet">
      <${FilesPanel} pid=${pid} scope=${opts} onPick=${scope => { setScopeOpen(false); change(scope); }} />
    </${Sheet}>
  </div>`;
}

export function ReplaceSheet({ open, onClose }) {
  const project = useStore(s => s.project);
  const pid = project ? project.id : ctx.proj && ctx.proj.id;
  return html`<${Sheet} open=${open && !!pid} onClose=${onClose} title=${t('fr.title')} data-replace-sheet="" data-testid="replace-sheet">
    <${Body} key=${pid} pid=${pid} />
  </${Sheet}>`;
}
