// ui/kamus/Terms.js — the glossary as an editable table. Props: pid.
// A row is stored when one of its fields loses focus; text import merges into the glossary.
import { html, useEffect, useMemo, useRef, useState } from '../components/preact.js';
import { Button, Dialog, EmptyState, IconButton, Sheet, Textarea } from '../components/index.js';
import * as P from '../../core/project.js';
import { fitsText, formatGlossaryText, parseGlossaryText } from '../../core/services/glossary.js';
import { copyText, logOut, toast, toastError, withBusy } from '../dom.js';
import { ctx, markDataChanged, refreshStats } from '../state.js';
import { useStore } from '../store.js';
import { t } from '../strings.js';
import { changeGlossary, readGlossary } from './glossary-data.js';

let seq = 0;
const makeRow = (jp, tl) => ({ id: ++seq, jp, tl });

// Why a row cannot be stored, or ''. taken(jp): another row has that term.
function problem(jp, tl, old, taken) {
  if (!jp || !tl) return t('terms.needBoth');
  if (jp !== old && !fitsText(jp)) return t('terms.badJp');
  return jp !== old && taken(jp) ? t('terms.taken') : '';
}

function TermRow({ row, taken, onSave, onDelete }) {
  const [val, setVal] = useState({ jp: row.jp, tl: row.tl });
  const [error, setError] = useState('');
  const latest = useRef(null);
  const saveNow = useRef(null);
  latest.current = val;
  const save = () => {
    const jp = latest.current.jp.trim(), tl = latest.current.tl.trim();
    if (row.deleted) return;
    if (jp === row.jp && tl === row.tl) { setError(''); return; }
    const why = problem(jp, tl, row.jp, taken);
    setError(why);
    if (!why) onSave(row, jp, tl);
  };
  // Leaving the screen with the browser's back button does not blur the field.
  saveNow.current = save;
  useEffect(() => () => saveNow.current(), []);
  const field = (key, label, extra) => html`<input class="v-input" value=${val[key]} aria-label=${t(label, { jp: row.jp })} aria-invalid=${error ? 'true' : undefined}
    aria-describedby=${error ? 'term-err-' + row.id : undefined} data-testid=${'glossary-' + key}
    onInput=${e => { latest.current = { ...latest.current, [key]: e.target.value }; setVal(latest.current); }} onBlur=${save}
    onKeyDown=${e => { if (e.key === 'Enter' && !e.isComposing) save(); }} ...${extra} />`;
  return html`<li class="v-term" data-testid="glossary-row" data-jp=${row.jp}>
    ${field('jp', 'terms.jpOf', { lang: 'ja' })}
    ${field('tl', 'terms.tlOf')}
    <${IconButton} icon="close" variant="ghost" label=${t('terms.delete', { jp: row.jp })} onClick=${() => onDelete(row)} data-testid="glossary-delete" />
    ${error ? html`<div class="v-field-error" role="alert" id=${'term-err-' + row.id}>${error}</div>` : null}
  </li>`;
}

function AddTerm({ taken, onAdd }) {
  const [jp, setJp] = useState('');
  const [tl, setTl] = useState('');
  const [error, setError] = useState('');
  const first = useRef(null);
  const submit = e => {
    e.preventDefault();
    const why = problem(jp.trim(), tl.trim(), null, taken);
    setError(why);
    if (why) return;
    onAdd(jp.trim(), tl.trim());
    setJp('');
    setTl('');
    first.current.focus();
  };
  return html`<form class="v-term" onSubmit=${submit}>
    <input class="v-input" ref=${first} lang="ja" value=${jp} placeholder=${t('terms.jp')} aria-label=${t('terms.newJp')} onInput=${e => setJp(e.target.value)} data-testid="glossary-new-jp" />
    <input class="v-input" value=${tl} placeholder=${t('terms.tl')} aria-label=${t('terms.newTl')} onInput=${e => setTl(e.target.value)} data-testid="glossary-new-tl" />
    <${Button} type="submit" icon="plus" data-testid="glossary-add">${t('terms.add')}</${Button}>
    ${error ? html`<div class="v-field-error" role="alert" data-testid="glossary-add-error">${error}</div>` : null}
  </form>`;
}

function TextSheet({ open, onClose, pid, onImported }) {
  const [out, setOut] = useState({ text: '', skipped: 0 });
  const [text, setText] = useState('');
  useEffect(() => {
    if (open) readGlossary(pid).then(g => setOut(formatGlossaryText(g)), err => toastError(t('terms.text'), err));
  }, [open]);
  const run = () => withBusy(t('terms.importing'), async () => {
    const terms = Object.entries(parseGlossaryText(text)).filter(([, tl]) => tl);
    if (!terms.length) { toast(t('terms.importNone')); return; }
    let added = 0, changed = 0;
    await changeGlossary(pid, g => {
      for (const [jp, tl] of terms) {
        if (!g[jp]) added++; else if (g[jp] !== tl) changed++;
        g[jp] = tl;
      }
    });
    setText('');
    onImported();
    toast(t('terms.imported', { added, changed }));
  });
  return html`<${Sheet} open=${open} onClose=${onClose} title=${t('terms.text')} data-testid="glossary-text">
    <div class="v-stack">
      <${Textarea} id="glossary-export" label=${t('terms.export')} rows="8" script readOnly value=${out.text} data-testid="glossary-export"
        hint=${out.skipped ? t('terms.skipped', { n: out.skipped }) : undefined} />
      <${Button} disabled=${!out.text} onClick=${() => copyText(out.text)} data-testid="glossary-copy">${t('terms.copy')}</${Button}>
      <${Textarea} id="glossary-import" label=${t('terms.import')} rows="8" script value=${text} onInput=${e => setText(e.target.value)} data-testid="glossary-import"
        placeholder=${t('terms.importPlaceholder')} hint=${t('terms.importHint')} />
      <${Button} variant="primary" disabled=${!text.trim()} onClick=${run} data-testid="glossary-import-run">${t('terms.importRun')}</${Button}>
    </div>
  </${Sheet}>`;
}

export function Terms({ pid }) {
  const dataRev = useStore(s => s.dataRev);
  const todo = useStore(s => s.stats.todo);
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState('');
  const [textOpen, setTextOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  // The row waiting for a delete confirmation; a deleted term cannot be got back otherwise.
  const [deleting, setDeleting] = useState(null);

  const load = () => readGlossary(pid).then(g => setRows(Object.entries(g).map(([jp, tl]) => makeRow(jp, tl))));
  useEffect(() => { load().catch(err => toastError(t('kamus.tab.terms'), err)); }, [pid, dataRev]);

  // Rows are edited in place, so a row stays listed while its new text no longer matches the search.
  const shown = useMemo(() => {
    const k = q.trim().toLowerCase();
    return (rows || []).filter(r => !k || r.jp.toLowerCase().includes(k) || r.tl.toLowerCase().includes(k));
  }, [rows, q]);
  const taken = jp => rows.some(r => r.jp === jp);
  const change = fn => changeGlossary(pid, fn).catch(err => {
    toastError(t('terms.saveFailed'), err);
    return load();
  });
  const save = (row, jp, tl) => {
    const old = row.jp;
    Object.assign(row, { jp, tl });
    change(g => {
      if (old !== jp) delete g[old];
      g[jp] = tl;
    });
  };
  const add = (jp, tl) => {
    setRows([makeRow(jp, tl), ...rows]);
    change(g => { g[jp] = tl; });
  };
  const remove = () => {
    const row = deleting;
    setDeleting(null);
    if (!row) return;
    row.deleted = true;
    setRows(rows.filter(r => r !== row));
    change(g => { delete g[row.jp]; });
  };
  const apply = () => {
    setAsking(false);
    return withBusy(t('terms.applying'), async () => {
      const n = await P.reapplyGlossary(ctx.store, pid);
      markDataChanged();
      await refreshStats();
      logOut(t('terms.applied', { n }));
      toast(t('terms.applied', { n }));
    });
  };

  if (!rows) return html`<div aria-busy="true"></div>`;
  return html`<div class="v-stack">
    <div class="v-row">
      <input class="v-input v-grow" type="search" value=${q} placeholder=${t('terms.search')} aria-label=${t('terms.search')} onInput=${e => setQ(e.target.value)} data-testid="glossary-search" />
      <${Button} icon="export" aria-haspopup="dialog" onClick=${() => setTextOpen(true)} data-testid="glossary-text-open">${t('terms.text')}</${Button}>
      <${Button} variant="primary" aria-haspopup="dialog" disabled=${!todo} onClick=${() => setAsking(true)} data-testid="glossary-apply">${t('terms.apply')}</${Button}>
    </div>
    <${AddTerm} taken=${taken} onAdd=${add} />
    <p class="v-muted" data-testid="glossary-count">${t('terms.count', { n: rows.length })}</p>
    ${shown.length ? html`<ul class="v-plain-list v-terms">
      ${shown.map(r => html`<${TermRow} key=${r.id} row=${r} taken=${taken} onSave=${save} onDelete=${setDeleting} />`)}
    </ul>` : html`<${EmptyState} icon="book" title=${t(rows.length ? 'terms.noMatch' : 'terms.empty')} />`}
    <${TextSheet} open=${textOpen} onClose=${() => setTextOpen(false)} pid=${pid} onImported=${() => { setTextOpen(false); load(); }} />
    <${Dialog} open=${asking} onClose=${() => setAsking(false)} title=${t('terms.applyTitle')} data-testid="glossary-confirm"
      actions=${html`<${Button} onClick=${() => setAsking(false)}>${t('common.cancel')}</${Button}>
        <${Button} variant="primary" onClick=${apply} data-testid="glossary-apply-ok">${t('terms.applyOk')}</${Button}>`}>
      <p>${t('terms.applyBody', { n: todo })}</p>
    </${Dialog}>
    <${Dialog} open=${!!deleting} onClose=${() => setDeleting(null)} title=${t('terms.deleteTitle')} data-testid="glossary-delete-confirm"
      actions=${html`<${Button} onClick=${() => setDeleting(null)} data-testid="glossary-delete-no">${t('common.cancel')}</${Button}>
        <${Button} variant="danger" onClick=${remove} data-testid="glossary-delete-ok">${t('terms.deleteOk')}</${Button}>`}>
      <p>${deleting ? t('terms.deleteBody', { jp: deleting.jp, tl: deleting.tl }) : ''}</p>
    </${Dialog}>
  </div>`;
}
