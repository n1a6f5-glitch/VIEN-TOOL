// Button / IconButton — 44px touch target, visible focus ring.
// Button props:
//   variant   'default' | 'primary' | 'ghost' | 'danger' (default 'default')
//   icon      Icon name shown before the label (optional)
//   busy      true → disabled, spinner instead of the icon, aria-busy
//   type      button type (default 'button'), disabled, onClick, children, plus any extra attribute
//             (e.g. data-testid) passed through to <button>.
// IconButton props:
//   label     required accessible name (aria-label and tooltip)
//   icon      Icon name; variant, busy, disabled, onClick, and extra attributes as for Button.
import { html } from './preact.js';
import { Icon } from './icon.js';
import { Spinner } from './progress.js';

const cls = (variant, extra) => `v-btn v-btn-${variant}${extra ? ' ' + extra : ''}`;

export function Button({ variant = 'default', icon, busy = false, type = 'button', disabled, class: extra, children, ...rest }) {
  return html`<button type=${type} class=${cls(variant, extra)} disabled=${disabled || busy} aria-busy=${busy ? 'true' : undefined} ...${rest}>
    ${busy ? html`<${Spinner} size="sm" />` : icon ? html`<${Icon} name=${icon} size="sm" />` : null}
    ${children}
  </button>`;
}

export function IconButton({ label, icon, variant = 'default', busy = false, disabled, class: extra, ...rest }) {
  return html`<button type="button" class=${cls(variant, 'v-btn-icon' + (extra ? ' ' + extra : ''))} aria-label=${label} title=${label}
    disabled=${disabled || busy} aria-busy=${busy ? 'true' : undefined} ...${rest}>
    ${busy ? html`<${Spinner} size="sm" />` : html`<${Icon} name=${icon} />`}
  </button>`;
}
