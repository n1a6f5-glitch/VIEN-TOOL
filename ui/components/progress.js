// Spinner / Progress / Busy.
// Spinner props: size 'sm' (14px) | 'md' (20px, default). Decorative.
// Progress props:
//   value, max   numbers; omit value for an indeterminate bar
//   label        accessible name (default t('progress.label')); showLabel true prints it above the bar
//   segments     optional [{ value, tone: 'done'|'draft'|'flag' }] for a stacked status bar (overrides value)
//   thin         true → 6px bar
// Busy props (the look of withBusy() overlays in ui/dom.js):
//   label        text shown next to the spinner; keeps data-testid="busy" / "busy-label" for tests
//   inline       true → render only the card (for galleries), not the full-screen overlay
import { html } from './preact.js';
import { t } from '../strings.js';

export function Spinner({ size = 'md' }) {
  return html`<span class=${`v-spinner v-spinner-${size}`} aria-hidden="true"></span>`;
}

export function Progress({ value, max = 100, label = t('progress.label'), showLabel = false, segments, thin = false }) {
  const indeterminate = value === undefined || value === null;
  const pct = indeterminate ? 0 : Math.max(0, Math.min(100, (value / (max || 1)) * 100));
  const bar = segments
    ? segments.map(s => html`<i class=${`v-progress-fill v-tone-${s.tone}`} style=${`width:${(s.value / (max || 1)) * 100}%`}></i>`)
    : html`<i class=${`v-progress-fill${indeterminate ? ' v-progress-indet' : ''}`} style=${indeterminate ? '' : `width:${pct}%`}></i>`;
  return html`<div class="v-progress-wrap">
    ${showLabel ? html`<div class="v-progress-label">${label}</div>` : null}
    <div class=${`v-progress${thin ? ' v-progress-thin' : ''}`} role="progressbar" aria-label=${label}
      aria-valuemin="0" aria-valuemax=${indeterminate ? undefined : max} aria-valuenow=${indeterminate || segments ? undefined : value}>${bar}</div>
  </div>`;
}

export function Busy({ label = t('busy.default'), inline = false }) {
  const card = html`<div class="v-busy-card"><${Spinner} /><span data-testid="busy-label">${label}</span></div>`;
  if (inline) return card;
  return html`<div class="v-busy" data-testid="busy" role="status" aria-live="polite">${card}</div>`;
}
