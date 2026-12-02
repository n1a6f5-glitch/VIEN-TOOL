// Toast / ToastHost — transient notifications.
// showToast(message, { tone = 'info'|'ok'|'warn'|'error', timeout = 2600 }) → id; dismissToast(id).
//   Errors stay until dismissed unless a timeout is given explicitly.
// subscribeToasts(fn) → unsubscribe; fn receives the current list. Used by ToastHost; F2-C moves the
//   list into the app store.
// Toast props: tone, message, onDismiss. Errors use role="alert", the rest role="status".
// ToastHost props: none; renders the live region with all current toasts (data-testid="toast-host").
import { html, useEffect, useState } from './preact.js';
import { IconButton } from './button.js';
import { Icon } from './icon.js';
import { t } from '../strings.js';

let items = [];
let nextId = 1;
const subs = new Set();
const emit = () => subs.forEach(fn => fn(items));

export function subscribeToasts(fn) {
  subs.add(fn);
  fn(items);
  return () => subs.delete(fn);
}

export function dismissToast(id) {
  items = items.filter(x => x.id !== id);
  emit();
}

export function showToast(message, { tone = 'info', timeout } = {}) {
  const id = nextId++;
  items = [...items, { id, message, tone }].slice(-4);
  emit();
  const ms = timeout === undefined ? (tone === 'error' ? 0 : 2600) : timeout;
  if (ms > 0) setTimeout(() => dismissToast(id), ms);
  return id;
}

const ICON = { info: 'info', ok: 'done', warn: 'warn', error: 'warn' };

export function Toast({ tone = 'info', message, onDismiss }) {
  return html`<div class=${`v-toast v-toast-${tone}`} role=${tone === 'error' ? 'alert' : 'status'}>
    <${Icon} name=${ICON[tone] || 'info'} size="sm" class=${`v-toast-icon`} />
    <span class="v-toast-msg">${message}</span>
    ${onDismiss ? html`<${IconButton} icon="close" label=${t('toast.dismiss')} variant="ghost" onClick=${onDismiss} />` : null}
  </div>`;
}

export function ToastHost() {
  const [list, setList] = useState(items);
  useEffect(() => subscribeToasts(setList), []);
  return html`<section class="v-toast-host" aria-label=${t('toast.region')} data-testid="toast-host">
    ${list.map(x => html`<${Toast} key=${x.id} tone=${x.tone} message=${x.message} onDismiss=${() => dismissToast(x.id)} />`)}
  </section>`;
}
