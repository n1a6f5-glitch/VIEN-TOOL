// ui/shell/sw-update.js — service worker registration and the "update available" flag, moved as-is from
// app.js. The header shows its Update button while appStore.sw.update is true.
import { appStore } from '../store.js';

let pendingSw = null;

function showUpdate(sw) {
  pendingSw = sw || pendingSw;
  appStore.set({ sw: { update: true } });
}

export function applyUpdate() {
  if (pendingSw && pendingSw.state === 'installed') {
    pendingSw.postMessage({ type: 'SKIP_WAITING' });
  }
  location.reload();
}

export function initSwUpdates() {
  if (!('serviceWorker' in navigator)) return;
  const hadCtrl = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadCtrl) showUpdate(null);
  });
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
    .then(reg => {
      if (reg.waiting && hadCtrl) showUpdate(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) showUpdate(nw);
        });
      });
      reg.update().catch(() => {});
    })
    .catch(() => {});
}
