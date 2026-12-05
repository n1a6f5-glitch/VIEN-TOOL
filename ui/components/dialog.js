// Dialog / Sheet — modal surfaces on the native <dialog> element (focus trap, Esc, top layer for free).
// Dialog props:
//   open      boolean; the parent owns the state
//   onClose   () => void — called on Esc, the close button, or a click on the backdrop
//   title     heading text (also the accessible name)
//   actions   optional footer content (e.g. Buttons)
//   scrollable  true when the body is text only and may be taller than the screen: the body then takes the
//             focus, so the keyboard can scroll it (there is nothing else in it to tab to)
//   children  body; extra attributes (data-testid…) go on <dialog>
// Sheet props: same as Dialog, plus side 'right' (default, side panel) | 'bottom' (mobile sheet).
// Focus returns to the element that was focused before opening.
import { html, useLayoutEffect, useRef } from './preact.js';
import { IconButton } from './button.js';
import { t } from '../strings.js';

let seq = 0;

function useModal(open, onClose) {
  const ref = useRef(null);
  const back = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    if (open && !el.open) {
      back.current = document.activeElement;
      el.showModal();
    } else if (!open && el.open) {
      el.close();
      if (back.current && back.current.focus) back.current.focus();
    }
    return undefined;
  }, [open]);
  useLayoutEffect(() => () => { if (ref.current && ref.current.open) ref.current.close(); }, []);
  const onCancel = e => { e.preventDefault(); onClose && onClose(); };
  // A click whose target is the <dialog> itself landed on the backdrop area outside the panel.
  const onClick = e => { if (e.target === ref.current) onClose && onClose(); };
  return { ref, onCancel, onClick };
}

function Surface({ kind, open, onClose, title, actions, scrollable = false, children, ...rest }) {
  const { ref, onCancel, onClick } = useModal(open, onClose);
  const idRef = useRef(null);
  if (!idRef.current) idRef.current = `v-dlg-${++seq}`;
  const hid = idRef.current;
  return html`<dialog ref=${ref} class=${`v-modal ${kind}`} aria-labelledby=${hid} onCancel=${onCancel} onClick=${onClick} ...${rest}>
    <div class="v-modal-panel">
      <header class="v-modal-head">
        <h2 id=${hid} class="v-modal-title">${title}</h2>
        <${IconButton} icon="close" label=${t('common.close')} variant="ghost" onClick=${() => onClose && onClose()} />
      </header>
      <div class="v-modal-body" tabindex=${scrollable ? '0' : undefined} role=${scrollable ? 'region' : undefined}
        aria-labelledby=${scrollable ? hid : undefined}>${open ? children : null}</div>
      ${actions ? html`<footer class="v-modal-foot">${actions}</footer>` : null}
    </div>
  </dialog>`;
}

export function Dialog(props) {
  return html`<${Surface} kind="v-dialog" ...${props} />`;
}

export function Sheet({ side = 'right', ...props }) {
  return html`<${Surface} kind=${`v-sheet v-sheet-${side}`} ...${props} />`;
}
