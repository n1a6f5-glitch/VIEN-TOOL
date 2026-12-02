// ui/dom.js – DOM helpers, clipboard/download, busy guards, and collapsible logbar logger.
import { html, render } from './components/preact.js';
import { Busy, Spinner } from './components/progress.js';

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

let toastTimer = null;
export function toast(msg) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), 2600);
}

export function toastError(prefix, err) {
  const msg = err && err.message ? err.message : String(err || 'Unknown error');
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

export async function copyText(txt, okMsg = 'Copied') {
  try {
    await navigator.clipboard.writeText(txt);
    toast(okMsg);
    return true;
  } catch (e) {
    toast('Clipboard blocked — copy manually');
    return false;
  }
}

export function logOut(line) {
  const body = $('#console-body');
  const last = $('#log-last');
  const now = new Date();
  const ts = [now.getHours(), now.getMinutes(), now.getSeconds()].map(n => String(n).padStart(2, '0')).join(':');
  const text = `[${ts}] ${line}`;
  if (last) last.textContent = text;
  if (!body) return;
  body.textContent += text + '\n';
  if (body.textContent.length > 48000) body.textContent = body.textContent.slice(-40000);
  body.scrollTop = body.scrollHeight;
}

export function clearConsole() {
  const body = $('#console-body');
  const last = $('#log-last');
  if (body) body.textContent = '';
  if (last) last.textContent = '';
}

export function setStatus(text, mode = 'ready') {
  const dot = $('#status-dot');
  const lbl = $('#status-text');
  if (dot) dot.className = 'status-dot' + (mode === 'busy' ? ' busy' : mode === 'err' ? ' err' : '');
  if (lbl) lbl.textContent = text;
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
  setStatus(busyLabel || 'Working...', 'busy');
  try {
    return await fn();
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
      btn.textContent = prevText;
    }
    setStatus('Ready', 'ready');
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
    return await fn(progress);
  } catch (err) {
    toastError(label.replace(/[….]+$/, ''), err);
    return undefined;
  } finally {
    render(null, host);
    host.remove();
    busyActive = false;
    setStatus('Ready', 'ready');
  }
}

export function createProgressBox(labelText = 'Processing...') {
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
