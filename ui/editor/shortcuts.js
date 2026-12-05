// ui/editor/shortcuts.js — keyboard shortcuts of the editor and their help sheet.
//   shortcutOf(e)   'done' | 'doneTodo' | 'prev' | 'next' | 'tag' | 'leave' | 'search' | '' for a keydown event
//   ShortcutHelp    props: open, onClose
import { html } from '../components/preact.js';
import { Sheet } from '../components/index.js';
import { t } from '../strings.js';

export function shortcutOf(e) {
  // Keys pressed while an IME composes text belong to the IME.
  if (e.isComposing) return '';
  const ctrl = (e.ctrlKey || e.metaKey) && !e.altKey, alt = e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
  if (ctrl && e.key === 'Enter') return e.shiftKey ? 'doneTodo' : 'done';
  if (alt && e.key === 'ArrowUp') return 'prev';
  if (alt && e.key === 'ArrowDown') return 'next';
  // Browsers keep Ctrl+Shift+T for themselves in a normal tab; it arrives only in the installed app.
  if (e.code === 'KeyT' && (alt || (ctrl && e.shiftKey))) return 'tag';
  if (ctrl && !e.shiftKey && (e.key === 'f' || e.key === 'F')) return 'search';
  if (e.key === 'Escape') return 'leave';
  return '';
}

// Two groups: the editor's own keys, then the keys that move through every screen (Cek, Kamus, Build too).
// Each shortcut lists its alternatives, each alternative its keys pressed together.
const HELP = [
  ['editor', [
    [[['Ctrl', 'Enter']], 'done'], [[['Ctrl', 'Shift', 'Enter']], 'doneTodo'], [[['Alt', '↑'], ['Alt', '↓']], 'move'],
    [[['Alt', 'T']], 'tag'], [[['Ctrl', 'F']], 'search'], [[['Esc']], 'leave']
  ]],
  ['general', [
    [[['Tab'], ['Shift', 'Tab']], 'focus'], [[['Enter'], [t('keys.space')]], 'press'], [[['Esc']], 'close'],
    [[['Ctrl', 'K']], 'palette'], [[['Ctrl', 'H']], 'replace'],
    [[['↑'], ['↓'], ['←'], ['→'], ['Home'], ['End'], ['Enter']], 'tree'], [[['←'], ['→'], ['Home'], ['End']], 'tabs'], [[['↑'], ['↓'], ['Enter']], 'list']
  ]]
];

const keysOf = alts => alts.map((keys, j) => html`${j ? ' / ' : ''}${keys.map((k, i) => html`${i ? ' + ' : ''}<kbd>${k}</kbd>`)}`);

export function ShortcutHelp({ open, onClose }) {
  return html`<${Sheet} open=${open} onClose=${onClose} title=${t('keys.title')} scrollable data-testid="editor-help-sheet">
    ${HELP.map(([group, list]) => html`<section key=${group} class="v-stack" data-testid=${'keys-' + group}>
      <h3>${t('keys.group.' + group)}</h3>
      <dl class="v-keys">${list.map(([keys, id]) => html`<div key=${id}><dt>${keysOf(keys)}</dt><dd>${t('keys.' + id)}</dd></div>`)}</dl>
    </section>`)}
  </${Sheet}>`;
}
