// Chip / TagChip / StatusBadge / EmptyState — small display pieces.
// Chip props: pressed (boolean → toggle button with aria-pressed; omit for a plain button),
//   icon, count, onClick, children, extra attributes.
// TagChip props: tag ('T1', 'BR', …; shown as <T1>), onInsert (optional → focusable 44px button
//   labelled t('tag.insert')); without onInsert it is a non-interactive pill.
//   state 'used' (dimmed) | 'missing' (warning icon), only with onInsert. Pressing the button keeps the focus, and so
//   the caret, where it is.
// StatusBadge props: status 'todo' | 'draft' | 'done' | 'flag'. Icon + label, never color alone.
// EmptyState props: icon, title, body, action (any node, e.g. a primary Button).
import { html } from './preact.js';
import { Icon } from './icon.js';
import { t } from '../strings.js';

export function Chip({ pressed, icon, count, children, class: extra, ...rest }) {
  return html`<button type="button" class=${`v-chip${extra ? ' ' + extra : ''}`} aria-pressed=${pressed === undefined ? undefined : pressed ? 'true' : 'false'} ...${rest}>
    ${icon ? html`<${Icon} name=${icon} size="sm" />` : null}${children}
    ${count !== undefined ? html`<span class="v-chip-count">${count}</span>` : null}
  </button>`;
}

export function TagChip({ tag, onInsert, state }) {
  const text = `<${tag}>`;
  if (!onInsert) return html`<span class="v-tag">${text}</span>`;
  const label = t(state ? 'tag.' + state : 'tag.insert', { tag: text });
  return html`<button type="button" class=${`v-tag v-tag-btn${state ? ' v-tag-' + state : ''}`} aria-label=${label} title=${label}
    onMouseDown=${e => e.preventDefault()} onClick=${() => onInsert(tag)}>
    ${state === 'missing' ? html`<${Icon} name="warn" size="sm" />` : null}${text}</button>`;
}

export const STATUSES = ['todo', 'draft', 'done', 'flag'];

export function StatusBadge({ status }) {
  const s = STATUSES.includes(status) ? status : 'todo';
  return html`<span class=${`v-badge v-st-${s}`}><${Icon} name=${s} size="sm" />${t('status.' + s)}</span>`;
}

export function EmptyState({ icon = 'folder', title, body, action }) {
  return html`<div class="v-empty">
    <span class="v-empty-icon"><${Icon} name=${icon} /></span>
    <h3 class="v-empty-title">${title}</h3>
    ${body ? html`<p class="v-empty-body">${body}</p>` : null}
    ${action ? html`<div class="v-empty-action">${action}</div>` : null}
  </div>`;
}
