// ui/editor/EntryRow.js — one editor line: source (JP) and translation (TL), saved by ui/editor/autosave.js.
// Props:
//   entry       the entry as loaded by the list
//   context     { before, after } neighbouring script lines, shown read-only around the active row; or null
//   wantFocus   true → the textarea takes focus once; onFocused() is called afterwards
//   onActivate  (entry) => void — the user started editing this row
// A save re-renders this row only; the list does not take part in it.
import { html, useEffect, useLayoutEffect, useReducer, useRef, useState } from '../components/preact.js';
import { Button, Icon, StatusBadge, STATUSES, TagChip } from '../components/index.js';
import * as P from '../../core/project.js';
import { current, draftOf, edit, isSaved, save, subscribe } from './autosave.js';
import { t } from '../strings.js';

const AUTO_GROW = typeof CSS !== 'undefined' && CSS.supports('field-sizing', 'content');

function Source({ text }) {
  return (text || '').split(/(<T\d+>|<BR>)/).map((s, i) => (i % 2 ? html`<${TagChip} tag=${s.slice(1, -1)} />` : s));
}

function ContextLine({ entry }) {
  const e = current(entry);
  return html`<div class="v-entry-ctx" data-testid="editor-context" data-gid=${e.gid}>
    <span lang="ja"><${Source} text=${e.src} /></span>
    <span><${Source} text=${e.tgt} /></span>
  </div>`;
}

function SaveState({ id, draft }) {
  const failed = draft && draft.state === 'failed';
  const text = failed ? t('editor.saveFailed') : draft ? t('editor.typing') : isSaved(id) ? t('editor.saved') : '';
  return html`<span class="v-entry-save">
    <span role="status" class=${failed ? 'v-entry-failed' : 'v-muted'} data-testid="editor-save-indicator">${text}</span>
    ${failed ? html`<${Button} variant="ghost" data-testid="editor-retry" onClick=${() => save(id)}>${t('editor.retry')}</${Button}>` : null}
  </span>`;
}

export function EntryRow({ entry: loaded, context, wantFocus, onFocused, onActivate }) {
  const [, bump] = useReducer(x => x + 1, 0);
  const id = loaded.id;
  useEffect(() => subscribe(id, bump), [id]);
  const entry = current(loaded);
  const draft = draftOf(id);
  const patch = (draft && draft.patch) || {};

  // Saving normalizes tag spacing. While the field has focus keep the text as typed, or the caret would jump.
  const [typed, setTyped] = useState(null);
  const stored = patch.tgt ?? entry.tgt ?? '';
  const tgt = typed !== null && P.fixTagSpacing(typed) === P.fixTagSpacing(stored) ? typed : stored;
  const status = patch.status || entry.status;

  const ta = useRef(null);
  useLayoutEffect(() => {
    if (AUTO_GROW || !ta.current) return;
    ta.current.style.height = 'auto';
    ta.current.style.height = ta.current.scrollHeight + 2 + 'px';
  }, [tgt]);
  useEffect(() => {
    if (!wantFocus || !ta.current) return;
    ta.current.focus({ preventScroll: true });
    // A tall row above can leave the field below the visible part of the list.
    ta.current.scrollIntoView({ block: 'nearest' });
    onFocused();
  }, [wantFocus]);

  // Context lines appear above the text being edited; scroll by the same amount so it stays in place.
  const main = useRef(null);
  const top = useRef(null);
  useLayoutEffect(() => {
    const el = main.current, next = el.offsetTop;
    const moved = top.current === null ? 0 : next - top.current;
    top.current = next;
    const list = moved && el.contains(document.activeElement) && el.closest('.v-vlist');
    if (list) list.scrollTop += moved;
  }, [context]);

  const gid = '#' + entry.gid;
  const flush = () => { setTyped(null); if (draftOf(id) && draftOf(id).state === 'typing') save(id); };
  const activate = () => onActivate(entry);

  return html`<div class=${`v-entry v-entry-${status}`} data-testid="editor-row" data-gid=${entry.gid}>
    ${context ? context.before.map(e => html`<${ContextLine} key=${e.id} entry=${e} />`) : null}
    <div class="v-entry-main" ref=${main}>
      <div class="v-entry-col">
        <div class="v-entry-meta">
          <span class="v-muted v-entry-gid">${gid}</span>
          <span lang="ja" class="v-entry-name">${entry.name}</span>
        </div>
        <div lang="ja" class="v-entry-src" data-testid="editor-src"><${Source} text=${entry.src} /></div>
      </div>
      <div class="v-entry-col">
        <textarea ref=${ta} rows="2" class="v-input v-textarea v-script v-entry-tl" data-testid="editor-tl" value=${tgt}
          aria-label=${t('editor.tl', { gid })} placeholder=${t('editor.tlPlaceholder')} onFocus=${activate} onBlur=${flush}
          onInput=${e => { setTyped(e.target.value); edit(entry, { tgt: e.target.value }); }}></textarea>
        <div class="v-entry-meta">
          ${P.isNarrationSpeaker(entry.name) ? null : html`<input class="v-input v-entry-speaker" data-testid="editor-speaker"
            value=${patch.tgtName ?? entry.tgtName ?? ''} aria-label=${t('editor.speaker', { gid })} placeholder=${entry.name}
            onFocus=${activate} onBlur=${flush} onInput=${e => edit(entry, { tgtName: e.target.value })} />`}
          <span class="v-entry-status">
            <${StatusBadge} status=${status} /><${Icon} name="chevron" size="sm" />
            <select data-testid="editor-status" aria-label=${t('editor.status', { gid })} value=${status}
              onChange=${e => edit(entry, { status: e.target.value }, { now: true })}>
              ${STATUSES.map(s => html`<option value=${s} disabled=${s === 'flag'}>${s === 'flag' ? t('editor.flagAuto') : t('status.' + s)}</option>`)}
            </select>
          </span>
          <${SaveState} id=${id} draft=${draft} />
          <${Button} data-testid="editor-done" onClick=${() => edit(entry, { status: status === 'done' ? 'draft' : 'done' }, { now: true })}>
            ${status === 'done' ? t('editor.reopen') : t('editor.done')}</${Button}>
        </div>
      </div>
    </div>
    ${context ? context.after.map(e => html`<${ContextLine} key=${e.id} entry=${e} />`) : null}
  </div>`;
}
