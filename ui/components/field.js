// Field / Input / Textarea / Select — labelled form controls (44px min height).
// Field props: label, hint, error, id (of the control inside), children (the control). Wires
//   hint/error text via ids `${id}-hint` / `${id}-err`; error text also gets role="alert".
// Input props: label, hint, error, id (auto when omitted), plus any <input> attribute
//   (value, onInput, type, placeholder, data-testid…). aria-invalid is set when error is present.
// Textarea props: same as Input, plus rows (default 3); script=true uses the script font.
// Select props: label, hint, error, id, options [{ value, label }], value, onChange, extra attributes.
import { html } from './preact.js';

let seq = 0;
const autoId = p => `v-${p}-${++seq}`;
const describedBy = (id, hint, error) => [hint ? `${id}-hint` : '', error ? `${id}-err` : ''].filter(Boolean).join(' ') || undefined;

export function Field({ label, hint, error, id, children }) {
  return html`<div class=${`v-field${error ? ' v-field-invalid' : ''}`}>
    ${label ? html`<label class="v-field-label" for=${id}>${label}</label>` : null}
    ${children}
    ${hint ? html`<div class="v-field-hint" id=${`${id}-hint`}>${hint}</div>` : null}
    ${error ? html`<div class="v-field-error" id=${`${id}-err`} role="alert">${error}</div>` : null}
  </div>`;
}

export function Input({ label, hint, error, id, class: extra, ...rest }) {
  const cid = id || autoId('in');
  return html`<${Field} label=${label} hint=${hint} error=${error} id=${cid}>
    <input id=${cid} class=${`v-input${extra ? ' ' + extra : ''}`} aria-invalid=${error ? 'true' : undefined}
      aria-describedby=${describedBy(cid, hint, error)} ...${rest} />
  </${Field}>`;
}

export function Textarea({ label, hint, error, id, rows = 3, script = false, class: extra, ...rest }) {
  const cid = id || autoId('ta');
  return html`<${Field} label=${label} hint=${hint} error=${error} id=${cid}>
    <textarea id=${cid} rows=${rows} class=${`v-input v-textarea${script ? ' v-script' : ''}${extra ? ' ' + extra : ''}`}
      aria-invalid=${error ? 'true' : undefined} aria-describedby=${describedBy(cid, hint, error)} ...${rest}></textarea>
  </${Field}>`;
}

export function Select({ label, hint, error, id, options = [], value, class: extra, ...rest }) {
  const cid = id || autoId('sel');
  return html`<${Field} label=${label} hint=${hint} error=${error} id=${cid}>
    <select id=${cid} class=${`v-input v-select${extra ? ' ' + extra : ''}`} value=${value}
      aria-invalid=${error ? 'true' : undefined} aria-describedby=${describedBy(cid, hint, error)} ...${rest}>
      ${options.map(o => html`<option value=${o.value} selected=${o.value === value}>${o.label}</option>`)}
    </select>
  </${Field}>`;
}
