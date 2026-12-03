// ui/editor/EntryRow.js — one editor line: source (JP) and translation (TL), saved by ui/editor/autosave.js.
// Props:
//   entry       the entry as loaded by the list
//   context     { before, after } neighbouring script lines, shown read-only around the active row; or null
//   wantFocus   true → the textarea takes focus once; onFocused() is called afterwards
//   onActivate  (entry) => void — the user started editing this row
//   onOpen      optional; a tap opens the row elsewhere (phones), so its text field does not bring up the keyboard
// A save re-renders this row only; the list does not take part in it.
import { html, useEffect, useLayoutEffect, useReducer, useRef, useState } from '../components/preact.js';
import { Button, Icon, StatusBadge, STATUSES, TagChip } from '../components/index.js';
import * as P from '../../core/project.js';
import { maxVisibleSegmentLen } from '../../core/qc.js';
import { ctx } from '../state.js';
import { current, draftOf, edit, isSaved, markDone, needsText, save, subscribe } from './autosave.js';
import { t } from '../strings.js';
import { shortcutOf } from './shortcuts.js';
import { diffText, splitTags, tagUse, wrapPreview } from './text-tools.js';

const AUTO_GROW = typeof CSS !== 'undefined' && CSS.supports('field-sizing', 'content');

// chip(i): extra TagChip props for the i-th tag of the text.
function Source({ text, chip = () => null }) {
  return splitTags(text).map((s, i) => (i % 2 ? html`<${TagChip} tag=${s.slice(1, -1)} ...${chip(i >> 1)} />` : s));
}

// Length of the longest line against the project's wrap width, and how a build would break the text.
function Meter({ entry, text }) {
  const [kind, setKind] = useState(null);
  const max = (ctx.proj.settings && ctx.proj.settings.wrapWidth) || 0;
  const n = maxVisibleSegmentLen(text);
  if (!max || !n) return null;
  if (n <= max) return html`<span class="v-muted v-entry-length" data-testid="editor-meter" title=${t('editor.length', { n, max })}>${n}/${max}</span>`;
  const toggle = async () => {
    if (kind !== null) { setKind(null); return; }
    const f = (await P.listFiles(ctx.store, entry.pid)).find(x => x.id === entry.fid);
    setKind((f && f.kind) || '');
  };
  return html`<div class="v-entry-note" data-testid="editor-meter">
    <${Icon} name="warn" size="sm" /><span>${t('editor.tooLong', { n, max })}</span>
    <${Button} variant="ghost" data-testid="editor-wrap" title=${t('editor.wrapHint')} aria-expanded=${kind !== null ? 'true' : 'false'} onClick=${toggle}>${t('editor.wrap')}</${Button}>
    ${kind === null ? null : html`<div class="v-entry-wrap"><span class="v-muted">${t('editor.wrapTitle')}</span>
      <pre class="v-script" data-testid="editor-wrap-preview">${wrapPreview(kind, text, max)}</pre></div>`}
  </div>`;
}

// How the source changed since it was translated, with the two answers.
export function Changed({ entry, onOk, onRevise }) {
  const d = diffText(entry.srcWas, entry.src);
  return html`<div class="v-entry-note" data-testid="editor-srcwas">
    <${Icon} name="warn" size="sm" /><span>${t('editor.srcWas')}</span>
    <div class="v-entry-diff" lang="ja">
      <div><span lang="id">${t('editor.srcOld')}</span> ${d.start}<del>${d.a}</del>${d.end}</div>
      <div><span lang="id">${t('editor.srcNew')}</span> ${d.start}<ins>${d.b}</ins>${d.end}</div>
    </div>
    <${Button} data-testid="editor-src-ok" onClick=${onOk}>${t('editor.srcOk')}</${Button}>
    <${Button} variant="ghost" data-testid="editor-src-revise" onClick=${onRevise}>${t('editor.srcRevise')}</${Button}>
  </div>`;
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
  const text = failed ? t('editor.saveFailed') : needsText(id) ? t('editor.needText') : draft ? t('editor.typing') : isSaved(id) ? t('editor.saved') : '';
  return html`<span class="v-entry-save">
    <span role="status" class=${failed ? 'v-entry-failed' : 'v-muted'} data-testid="editor-save-indicator">${text}</span>
    ${failed ? html`<${Button} variant="ghost" data-testid="editor-retry" onClick=${() => save(id)}>${t('editor.retry')}</${Button}>` : null}
  </span>`;
}

export function EntryRow({ entry: loaded, context, wantFocus, onFocused, onActivate, onOpen }) {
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
  const activate = onOpen ? undefined : () => onActivate(entry);
  const open = onOpen && (e => { if (!e.target.closest('button, select, input')) onOpen(); });

  const tags = tagUse(entry.src, tgt);
  // insertText goes through the browser's own editing, so it can be undone with Ctrl+Z and fires `input`.
  const insert = tag => {
    const el = ta.current, text = `<${tag}>`;
    el.focus({ preventScroll: true });
    if (document.execCommand('insertText', false, text)) return;
    el.setRangeText(text, el.selectionStart, el.selectionEnd, 'end');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const chip = i => ({ onInsert: insert, state: tags.used[i] ? 'used' : tgt.trim() ? 'missing' : undefined });
  const onKey = e => {
    const key = shortcutOf(e);
    if (key !== 'tag' && key !== 'leave') return;
    e.preventDefault();
    if (key === 'tag') { if (tags.missing) insert(tags.missing); return; }
    // The list itself takes the focus, so the keyboard can go on from here.
    const list = e.target.closest('.v-vlist');
    if (list) list.focus({ preventScroll: true }); else e.target.blur();
  };
  const revise = () => {
    edit(entry, { status: 'draft' }, { now: true });
    ta.current.focus({ preventScroll: true });
  };

  return html`<div class=${`v-entry v-entry-${status}`} data-testid="editor-row" data-gid=${entry.gid}>
    ${context ? context.before.map(e => html`<${ContextLine} key=${e.id} entry=${e} />`) : null}
    <div class="v-entry-main" ref=${main} onClick=${open}>
      <div class="v-entry-col">
        <div class="v-entry-meta">
          <span class="v-muted v-entry-gid">${gid}</span>
          <span lang="ja" class="v-entry-name">${entry.name}</span>
        </div>
        <div lang="ja" class="v-entry-src" data-testid="editor-src"><${Source} text=${entry.src} chip=${chip} /></div>
        ${entry.srcWas === undefined ? entry.note ? html`<div class="v-entry-note" data-testid="editor-note"><${Icon} name="flag" size="sm" /><span>${entry.note}</span></div>` : null
          : html`<${Changed} entry=${entry} onOk=${() => edit(entry, { status: 'draft', reviewed: true }, { now: true })} onRevise=${revise} />`}
      </div>
      <div class="v-entry-col">
        <textarea ref=${ta} rows="2" class="v-input v-textarea v-script v-entry-tl" data-testid="editor-tl" value=${tgt}
          aria-label=${t('editor.tl', { gid })} placeholder=${t('editor.tlPlaceholder')} readOnly=${!!onOpen} onFocus=${activate} onBlur=${flush} onKeyDown=${onKey}
          onInput=${e => { setTyped(e.target.value); edit(entry, { tgt: e.target.value }); }}></textarea>
        ${tags.extra.length ? html`<div class="v-entry-note" data-testid="editor-extra-tags"><${Icon} name="warn" size="sm" />
          <span>${t('editor.extraTags', { tags: tags.extra.map(x => `<${x}>`).join(' ') })}</span></div>` : null}
        <${Meter} entry=${entry} text=${tgt} />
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
          <${Button} data-testid="editor-done" onClick=${() => (status === 'done' ? edit(entry, { status: 'draft' }, { now: true }) : markDone(entry))}>
            ${status === 'done' ? t('editor.reopen') : t('editor.done')}</${Button}>
        </div>
      </div>
    </div>
    ${context ? context.after.map(e => html`<${ContextLine} key=${e.id} entry=${e} />`) : null}
  </div>`;
}
