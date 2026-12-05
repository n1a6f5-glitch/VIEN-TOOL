// ui/ganti/ReplaceSheet.js — Find & Replace, and the Japanese punctuation cleanup, with a preview of every change.
// Props: open, mode ('replace' | 'punct'), onMode(mode), onClose. Both modes share the preview list, the row checkboxes,
// the scope, the scan progress and the undo button.
// The scope starts as the file or folder chosen in the editor's tree; changing it here leaves the editor alone.
// Applying needs a finished preview of the current input and the current data (see `key`).
import { html, useEffect, useRef, useState } from '../components/preact.js';
import { Button, Chip, Input, Progress, Select, Sheet } from '../components/index.js';
import * as P from '../../core/project.js';
import { DEFAULT_PUNCT_RULES, PUNCT_RULES, previewPunctuation } from '../../core/services/punctuation.js';
import { checkReplace, previewReplace } from '../../core/services/replace.js';
import { logOut, toastError, withBusy } from '../dom.js';
import { flushDrafts } from '../editor/autosave.js';
import { FilesPanel, scopeLabel, scopeStats, useFiles } from '../editor/FilesPanel.js';
import { ctx, markDataChanged, refreshStats, S, sanitizeScope } from '../state.js';
import { appStore, useStore } from '../store.js';
import { t } from '../strings.js';
import { UndoButton } from '../undo-button.js';

const DELAY = 500;
const OPTIONS = ['regex', 'matchCase', 'exactMatch', 'preserveCase', 'translatedOnly'];
const MODES = ['replace', 'punct'];
// Text keys that differ between the modes; the rest of the sheet reads fr.*.
const KEYS = {
  replace: { found: 'fr.found', more: 'fr.more', apply: 'fr.apply', busy: 'fr.busy', done: 'fr.done', list: 'fr.list', start: 'fr.start' },
  punct: { found: 'punct.found', more: 'punct.more', apply: 'punct.apply', busy: 'punct.busy', done: 'punct.done', list: 'punct.list', start: 'punct.start' }
};

function Row({ row, checked, disabled, onToggle }) {
  return html`<li class="v-fr-row" data-testid="fr-preview-row" data-gid=${row.gid}>
    <label class="v-check"><input type="checkbox" checked=${checked} disabled=${disabled} onChange=${onToggle} /><span class="v-muted">#${row.gid}</span></label>
    <div class="v-fr-text"><del data-testid="fr-before">${row.before}</del><ins data-testid="fr-after">${row.after}</ins></div>
  </li>`;
}

function Body({ pid, mode, onMode }) {
  const dataRev = useStore(s => s.dataRev);
  // The overlay of withBusy lies under this sheet, so the sheet shows the wait itself.
  const busy = useStore(s => (s.status.mode === 'busy' ? s.status.text : ''));
  const files = useFiles(pid);
  const [opts, setOpts] = useState({ findText: '', replaceText: '', targetField: 'tgt', fid: S.fid, folder: S.folder });
  const [rules, setRules] = useState(() => [...DEFAULT_PUNCT_RULES]);
  const [excluded, setExcluded] = useState(() => new Set());
  const [preview, setPreview] = useState(null);
  const [scan, setScan] = useState(null);
  const [stopped, setStopped] = useState('');
  const [run, setRun] = useState(0);
  const [result, setResult] = useState({ text: '', rev: -1 });
  const [scopeOpen, setScopeOpen] = useState(false);
  const abort = useRef(null);
  const last = useRef(Promise.resolve());

  const punct = mode === 'punct';
  const k = KEYS[mode];
  const { error, tagInFind } = punct ? { error: rules.length ? '' : 'none', tagInFind: false } : checkReplace(opts);
  // What the scan reads: the punctuation cleanup only looks at the rules and the scope.
  const input = punct ? { rules, fid: opts.fid, folder: opts.folder } : opts;
  const key = JSON.stringify([mode, input, dataRev, run]);
  const fresh = !error && preview && preview.key === key ? preview : null;

  const clear = () => { setResult({ text: '', rev: -1 }); setExcluded(new Set()); };
  const change = patch => {
    setOpts(o => ({ ...o, ...patch }));
    setResult({ text: '', rev: -1 });
    if (!('replaceText' in patch)) setExcluded(new Set());
  };
  const toggleRule = (id, on) => {
    setRules(cur => PUNCT_RULES.map(r => r.id).filter(x => (x === id ? on : cur.includes(x))));
    clear();
  };
  const pickMode = m => { if (m !== mode) { clear(); onMode(m); } };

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
      const onProgress = p => { if (!signal.aborted) setScan({ ...p, key }); };
      const found = punct ? await previewPunctuation(ctx.store, pid, input, { signal, onProgress }) : await previewReplace(ctx.store, pid, input, { signal, onProgress });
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
  const apply = () => withBusy(t(k.busy), async () => {
    const excludeIds = [...excluded];
    const r = punct ? await P.normalizePunctuationInTranslations(ctx.store, pid, { ...input, excludeIds })
      : await P.replaceInTranslations(ctx.store, pid, { ...opts, excludeIds });
    markDataChanged();
    await refreshStats();
    const text = t(k.done, { hits: r.occurrences, n: r.replacedEntries });
    setResult({ text, rev: appStore.get().dataRev });
    logOut(text);
  });
  const toggle = id => setExcluded(cur => { const next = new Set(cur); if (!next.delete(id)) next.add(id); return next; });

  const n = fresh ? fresh.lines - excluded.size : 0;
  const rest = fresh ? fresh.lines - fresh.rows.length : 0;
  const { total } = scopeStats(files, opts);
  const now = scan && scan.key === key ? scan : null;
  let state;
  if (error) state = error === 'none' ? html`<p class="v-muted">${t(k.start)}</p>` : null;
  else if (fresh) {
    state = html`<p role="status" data-testid="fr-info">${t(k.found, { hits: fresh.occurrences, n: fresh.lines })}</p>
      ${punct && fresh.singleLines ? html`<p class="v-muted" data-testid="punct-single">${t('punct.single', { n: fresh.singleLines })}</p>` : null}
      ${rest ? html`<p class="v-muted" data-testid="fr-more">${t(k.more, { n: fresh.rows.length, rest })}</p>` : null}`;
  } else if (stopped === key) {
    state = html`<div class="v-row" data-testid="fr-stopped"><span class="v-grow" role="status">${t('fr.stopped')}</span>
      <${Button} onClick=${() => setRun(x => x + 1)} data-testid="fr-again">${t('fr.again')}</${Button}></div>`;
  } else {
    state = html`<div class="v-stack" data-testid="fr-progress">
      <${Progress} value=${now ? now.scanned : 0} max=${total || 1} showLabel label=${now ? t('fr.scanning', { scanned: now.scanned, n: now.lines, total }) : t('fr.waiting')} />
      <div><${Button} onClick=${cancel} data-testid="fr-cancel">${t('fr.cancel')}</${Button}></div>
    </div>`;
  }

  const replaceInputs = () => html`
    <${Input} id="fr-find" label=${t('fr.find')} value=${opts.findText} disabled=${!!busy} autofocus autocomplete="off" spellcheck="false" data-testid="fr-find"
      onInput=${e => change({ findText: e.target.value })} hint=${tagInFind ? t('fr.tagHint') : ''} error=${['regex', 'blank'].includes(error) ? t('fr.error.' + error) : ''} />
    <${Input} id="fr-replace" label=${t('fr.replace')} value=${opts.replaceText} disabled=${!!busy} autocomplete="off" spellcheck="false" data-testid="fr-replace"
      onInput=${e => change({ replaceText: e.target.value })} error=${error === 'tag' ? t('fr.error.tag') : ''} />
    <fieldset class="v-fr-options" disabled=${!!busy}>
      <legend class="v-sr-only">${t('fr.options')}</legend>
      ${OPTIONS.map(o => html`<label key=${o} class="v-check"><input type="checkbox" checked=${!!opts[o]} onChange=${e => change({ [o]: e.target.checked })} data-testid=${'fr-' + o} />
        <span>${t('fr.' + o)}</span></label>`)}
    </fieldset>
    <${Select} id="fr-target" label=${t('fr.target')} value=${opts.targetField} disabled=${!!busy} onChange=${e => change({ targetField: e.target.value })} data-testid="fr-target"
      options=${['tgt', 'speaker'].map(v => ({ value: v, label: t('fr.target.' + v) }))} />`;
  const punctInputs = () => html`
    <fieldset class="v-fr-rules" disabled=${!!busy}>
      <legend>${t('punct.rules')}</legend>
      ${PUNCT_RULES.map(r => html`<label key=${r.id} class="v-check"><input type="checkbox" checked=${rules.includes(r.id)} onChange=${e => toggleRule(r.id, e.target.checked)} data-testid=${'punct-rule-' + r.id} />
        <span>${t('punct.rule.' + r.id)}</span>
        ${fresh && r.id in fresh.byRule ? html`<span class="v-chip-count" data-testid="punct-count">${fresh.byRule[r.id]}</span>` : null}</label>`)}
    </fieldset>`;

  return html`<div class="v-stack">
    <div class="v-row v-fr-modes" role="group" aria-label=${t('fr.mode')}>
      ${MODES.map(m => html`<${Chip} key=${m} pressed=${m === mode} disabled=${!!busy} onClick=${() => pickMode(m)} data-testid=${'fr-mode-' + m}>${t('fr.mode.' + m)}</${Chip}>`)}
    </div>
    ${punct ? punctInputs() : replaceInputs()}
    <div><${Button} icon="folder" disabled=${!!busy} aria-haspopup="dialog" onClick=${() => setScopeOpen(true)} data-testid="fr-scope">${t('fr.scope', { name: scopeLabel(files, opts) })}</${Button}></div>
    <div class="v-row">
      <${Button} variant="primary" disabled=${!!busy || n < 1} onClick=${apply} data-testid="fr-apply">${t(k.apply, { n })}</${Button}>
      <${UndoButton} pid=${pid} data-testid="fr-undo" ...${busy ? { disabled: true } : {}} />
    </div>
    <p role="status" data-testid="fr-result">${busy || (result.rev === dataRev ? result.text : '')}</p>
    ${state}
    ${fresh && fresh.rows.length ? html`<ul class="v-plain-list" aria-label=${t(k.list)}>
      ${fresh.rows.map(r => html`<${Row} key=${r.id} row=${r} checked=${!excluded.has(r.id)} disabled=${!!busy} onToggle=${() => toggle(r.id)} />`)}
    </ul>` : null}
    <${Sheet} open=${scopeOpen} onClose=${() => setScopeOpen(false)} title=${t('files.title')} data-testid="fr-scope-sheet">
      <${FilesPanel} pid=${pid} scope=${opts} onPick=${scope => { setScopeOpen(false); change(scope); }} />
    </${Sheet}>
  </div>`;
}

export function ReplaceSheet({ open, mode = 'replace', onMode, onClose }) {
  const project = useStore(s => s.project);
  const pid = project ? project.id : ctx.proj && ctx.proj.id;
  const m = MODES.includes(mode) ? mode : 'replace';
  return html`<${Sheet} open=${open && !!pid} onClose=${onClose} title=${t(m === 'punct' ? 'punct.title' : 'fr.title')} data-replace-sheet="" data-testid="replace-sheet">
    <${Body} key=${pid} pid=${pid} mode=${m} onMode=${onMode || (() => {})} />
  </${Sheet}>`;
}
