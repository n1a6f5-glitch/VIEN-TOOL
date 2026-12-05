// ui/editor/FocusSheet.js — full-screen editing of one row on a phone, with larger text and its script context.
// Props: open, gid, onClose, onPrev, onNext, onDone (save, mark done, next row), children (the row).
// The sheet is as tall as the part of the screen the on-screen keyboard leaves free (visualViewport).
import { html, useEffect } from '../components/preact.js';
import { Button, Sheet } from '../components/index.js';
import { t } from '../strings.js';

function useVisibleHeight(open) {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!open || !vv) return undefined;
    const root = document.documentElement.style;
    const fit = () => {
      root.setProperty('--v-vv-height', vv.height + 'px');
      root.setProperty('--v-vv-top', vv.offsetTop + 'px');
      const el = document.activeElement;
      if (el && el.closest('[data-focus-sheet]')) el.scrollIntoView({ block: 'nearest' });
    };
    fit();
    vv.addEventListener('resize', fit);
    vv.addEventListener('scroll', fit);
    return () => {
      vv.removeEventListener('resize', fit);
      vv.removeEventListener('scroll', fit);
    };
  }, [open]);
}

export function FocusSheet({ open, gid, onClose, onPrev, onNext, onDone, children }) {
  useVisibleHeight(open);
  // Pressing a button must not take the focus from the text field, or the keyboard would close between rows.
  const keep = { onMouseDown: e => e.preventDefault() };
  return html`<${Sheet} side="bottom" open=${open} onClose=${onClose} title=${t('focus.title', { gid })} data-focus-sheet="" data-testid="editor-focus"
    actions=${html`
      <${Button} ...${keep} onClick=${onPrev} data-testid="editor-focus-prev">${t('focus.prev')}</${Button}>
      <${Button} ...${keep} onClick=${onNext} data-testid="editor-focus-next">${t('focus.next')}</${Button}>
      <${Button} ...${keep} variant="primary" onClick=${onDone} data-testid="editor-focus-done">${t('focus.done')}</${Button}>`}>
    ${children}
  </${Sheet}>`;
}
