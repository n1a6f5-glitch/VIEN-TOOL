// ui/dom.js – DOM helpers, clipboard/download, busy guards, and the log/status feed shown by the shell.
import { html, render } from './components/preact.js';
import { Busy, Spinner } from './components/progress.js';
import { showToast } from './components/toast.js';
import { appStore } from './store.js';

export const $ = (sel, root = document) => root.querySelector(sel);

export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'hidden') el.hidden = !!v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'readOnly') el[k] = !!v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

export const lsGet = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
export const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } };

// One toast mechanism: the old toast() feeds the component queue, which the shell shows in #toast.
// The fixed 2600 ms timeout keeps the old behaviour for every message.
export function toast(msg) {
  showToast(String(msg), { timeout: 2600 });
}

export function toastError(prefix, err) {
  const msg = err && err.message ? err.message : String(err || 'Galat tidak diketahui');
  toast(`${prefix}: ${msg}`);
  logOut(`[ERR] ${prefix}: ${msg}`);
}

export function download(name, data, mime = 'application/octet-stream') {
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 600);
}

export async function copyText(txt, okMsg = 'Disalin') {
  try {
    await navigator.clipboard.writeText(txt);
    toast(okMsg);
    return true;
  } catch (e) {
    toast('Clipboard diblokir — salin manual');
    return false;
  }
}

// The log lives in a module buffer (same 48k cap as before) and reaches the store at most once per
// frame, so a burst of lines during an import re-renders the Log sheet once.
let logBuf = '';
let logErr = false;
let flushQueued = false;
const nextFrame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : fn => setTimeout(fn, 16);

function flushLog() {
  flushQueued = false;
  appStore.set(logErr ? { log: logBuf, logErr: true } : { log: logBuf });
  logErr = false;
}

export function logOut(line) {
  const now = new Date();
  const ts = [now.getHours(), now.getMinutes(), now.getSeconds()].map(n => String(n).padStart(2, '0')).join(':');
  logBuf += `[${ts}] ${line}\n`;
  if (logBuf.length > 48000) logBuf = logBuf.slice(-40000);
  if (String(line).startsWith('[ERR]')) logErr = true;
  if (!flushQueued) { flushQueued = true; nextFrame(flushLog); }
}

export function clearConsole() {
  logBuf = '';
  appStore.set({ log: '', logErr: false });
}

export function setStatus(text, mode = 'ready') {
  appStore.set({ status: { text, mode } });
}

// Two call shapes, both drawn by the design-system Busy/Spinner components (ui/components/progress.js):
//   withBusy(label, fn, { onProgress })  — overlay mode. Stable API with data-testid="busy" / "busy-label".
//     fn receives progress({ done, total, label }) which updates the overlay text (and forwards to
//     onProgress); progress({ text }) shows `text` as-is, e.g. a temporary phase such as a safety snapshot,
//     until the next call. Errors are shown via toastError and swallowed (returns undefined) so onclick
//     handlers never leak unhandled rejections. While one overlay operation runs, further overlay calls are
//     ignored to block double clicks.
//   withBusy(btn, busyLabel, fn)  — button mode: disables the button and shows a spinner + busyLabel inside it.
//     Unlike overlay mode, errors propagate to the caller; existing callers rely on that.
let busyActive = false;
// fn() → promise or null. Runs before the action of every withBusy call, so unsaved editor text is stored
// first and cannot overwrite the action's result afterwards. Null keeps the action in the same tick.
let beforeBusy = null;
export function setBeforeBusy(fn) { beforeBusy = fn; }

export async function withBusy(btn, busyLabel, fn) {
  if (typeof btn === 'string') return withBusyOverlay(btn, busyLabel, fn || {});
  const prevText = btn ? btn.textContent : '';
  if (btn) {
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    btn.textContent = busyLabel || prevText;
    const spin = document.createElement('span');
    spin.className = 'v-btn-busy-spin';
    render(html`<${Spinner} size="sm" />`, spin);
    btn.prepend(spin);
  }
  setStatus(busyLabel || 'Memproses…', 'busy');
  try {
    const pending = beforeBusy && beforeBusy();
    if (pending) await pending;
    return await fn();
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
      btn.textContent = prevText;
    }
    setStatus('Siap', 'ready');
  }
}

async function withBusyOverlay(label, fn, { onProgress } = {}) {
  if (busyActive) return undefined;
  busyActive = true;
  const host = document.createElement('div');
  document.body.append(host);
  // Preact renders synchronously here, so the label is in the DOM as soon as paint() returns.
  const paint = text => render(html`<${Busy} label=${text} />`, host);
  paint(label);
  setStatus(label, 'busy');
  const progress = p => {
    if (p && typeof p.text === 'string') { paint(p.text); return; }
    const { done, total, label: unit } = p || {};
    paint(total > 0 ? `${label} — ${unit ? unit + ' ' : ''}${done}/${total}` : label);
    if (onProgress) onProgress(p);
  };
  try {
    const pending = beforeBusy && beforeBusy();
    if (pending) await pending;
    return await fn(progress);
  } catch (err) {
    toastError(label.replace(/[….]+$/, ''), err);
    return undefined;
  } finally {
    render(null, host);
    host.remove();
    busyActive = false;
    setStatus('Siap', 'ready');
  }
}

export function createProgressBox(labelText = 'Memproses…') {
  const lbl = h('div', { class: 'dim' }, labelText);
  const fill = h('div', { class: 'prog-fill' });
  const box = h('div', { class: 'prog-box' }, lbl, h('div', { class: 'prog-bar' }, fill));
  return {
    box,
    update(idx, total, detail = '') {
      const pct = total > 0 ? Math.round((idx / total) * 100) : 0;
      lbl.textContent = `${labelText} (${idx}/${total})${detail ? ' · ' + detail : ''}`;
      fill.style.width = `${pct}%`;
    },
    done(msg) {
      lbl.textContent = msg;
      fill.style.width = '100%';
    }
  };
}

export async function collectDroppedItems(dt) {
  const items = [];
  let isFolder = false;
  async function walk(entry, prefix = '') {
    if (entry.isFile) {
      await new Promise(res => entry.file(f => {
        items.push({ name: f.name, path: prefix ? `${prefix}/${f.name}` : f.name, file: f });
        res();
      }, () => res()));
    } else if (entry.isDirectory) {
      isFolder = true;
      const reader = entry.createReader();
      while (true) {
        const batch = await new Promise(res => reader.readEntries(res, () => res([])));
        if (!batch.length) break;
        for (const child of batch) await walk(child, prefix ? `${prefix}/${entry.name}` : entry.name);
      }
    }
  }
  if (dt && dt.items && dt.items.length && typeof dt.items[0].webkitGetAsEntry === 'function') {
    for (const item of [...dt.items]) {
      const entry = item.webkitGetAsEntry();
      if (entry) await walk(entry, '');
    }
  } else if (dt && dt.files) {
    for (const f of [...dt.files]) items.push({ name: f.name, path: f.name, file: f });
  }
  return { items, isFolder };
}
