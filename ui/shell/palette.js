// ui/shell/palette.js — Palette: the command palette (Ctrl+K / Cmd+K, or the header button).
// Props: open, onClose, commands [{ id, label, keywords?, run }] (see commands.js).
// The input is a combobox driving a listbox: type to filter, ↑/↓ (wrapping), Home/End with Ctrl, Enter
// runs the active command, Esc closes. The palette closes before the command runs, so a command that
// opens another modal surface is not trapped behind it.
import { html, useEffect, useRef, useState } from '../components/preact.js';
import { Dialog } from '../components/index.js';
import { filterCommands } from './commands.js';
import { logOut } from '../dom.js';
import { t } from '../strings.js';

function PaletteBody({ commands, onRun }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const input = useRef(null);
  const list = useRef(null);
  const shown = filterCommands(commands, query);
  const cur = Math.min(active, Math.max(0, shown.length - 1));

  // The body is in the DOM before the Dialog's layout effect calls showModal(), which focuses the
  // [autofocus] input at once, so the first keystrokes are never lost. The effect is a fallback.
  useEffect(() => { if (input.current && document.activeElement !== input.current) input.current.focus(); }, []);
  useEffect(() => {
    const el = list.current && list.current.querySelector(`[data-index="${cur}"]`);
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
  }, [cur, shown.length]);

  const onKey = e => {
    const n = shown.length;
    if (e.key === 'ArrowDown') { e.preventDefault(); if (n) setActive((cur + 1) % n); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (n) setActive((cur - 1 + n) % n); }
    else if (e.key === 'Home' && e.ctrlKey) { e.preventDefault(); setActive(0); }
    else if (e.key === 'End' && e.ctrlKey) { e.preventDefault(); setActive(Math.max(0, n - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (shown[cur]) onRun(shown[cur]); }
  };

  const optId = i => `v-palette-opt-${i}`;
  return html`<div class="v-stack v-palette">
    <input ref=${input} autofocus class="v-input" type="text" role="combobox" aria-expanded="true" aria-autocomplete="list"
      aria-controls="v-palette-list" aria-activedescendant=${shown.length ? optId(cur) : undefined}
      aria-label=${t('palette.search')} placeholder=${t('palette.placeholder')} value=${query}
      onInput=${e => { setQuery(e.currentTarget.value); setActive(0); }} onKeyDown=${onKey}
      autocomplete="off" spellcheck="false" data-testid="palette-input" />
    <ul ref=${list} id="v-palette-list" role="listbox" class="v-palette-list" aria-label=${t('palette.title')}>
      ${shown.map((c, i) => html`<li key=${c.id} id=${optId(i)} role="option" data-index=${i} data-command=${c.id}
        aria-selected=${i === cur ? 'true' : 'false'} class="v-palette-item" data-testid="palette-item"
        onMouseMove=${() => i !== cur && setActive(i)} onClick=${() => onRun(c)}>${c.label}</li>`)}
    </ul>
    ${shown.length ? null : html`<p class="v-muted" role="status">${t('palette.empty')}</p>`}
  </div>`;
}

export function Palette({ open, onClose, commands }) {
  const run = cmd => {
    onClose();
    // Let the dialog leave the top layer first (Preact closes it on its next render).
    setTimeout(() => { Promise.resolve().then(cmd.run).catch(err => logOut(`[ERR] ${cmd.label}: ${err && err.message ? err.message : String(err)}`)); }, 0);
  };
  return html`<${Dialog} open=${open} onClose=${onClose} title=${t('palette.title')} data-testid="palette">
    <${PaletteBody} commands=${commands} onRun=${run} />
  </${Dialog}>`;
}
