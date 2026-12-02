// Tabs — WAI-ARIA tablist with roving tabindex (←/→, Home/End move focus and select).
// Props:
//   tabs      [{ id, label, icon?, count? }]
//   value     id of the selected tab
//   onChange  (id) => void
//   label     accessible name of the tablist
//   idPrefix  prefix for tab/panel ids (default 'v-tab'); panels use `${idPrefix}-panel-${id}`
// The caller renders the panel; give it id=`${idPrefix}-panel-${value}`, role="tabpanel",
// aria-labelledby=`${idPrefix}-${value}` (TabPanel below does that).
import { html, useRef } from './preact.js';
import { Icon } from './icon.js';

export function Tabs({ tabs = [], value, onChange, label, idPrefix = 'v-tab' }) {
  const ref = useRef(null);
  const move = (e, i) => {
    let j = null;
    if (e.key === 'ArrowRight') j = (i + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') j = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = tabs.length - 1;
    if (j === null) return;
    e.preventDefault();
    onChange && onChange(tabs[j].id);
    const btn = ref.current && ref.current.querySelectorAll('[role="tab"]')[j];
    if (btn) btn.focus();
  };
  return html`<div class="v-tabs" role="tablist" aria-label=${label} ref=${ref}>
    ${tabs.map((tb, i) => {
      const sel = tb.id === value;
      return html`<button type="button" role="tab" class="v-tab" id=${`${idPrefix}-${tb.id}`} aria-selected=${sel ? 'true' : 'false'}
        aria-controls=${`${idPrefix}-panel-${tb.id}`} tabindex=${sel ? 0 : -1}
        onClick=${() => onChange && onChange(tb.id)} onKeyDown=${e => move(e, i)}>
        ${tb.icon ? html`<${Icon} name=${tb.icon} size="sm" />` : null}${tb.label}
        ${tb.count !== undefined ? html`<span class="v-tab-count">${tb.count}</span>` : null}
      </button>`;
    })}
  </div>`;
}

export function TabPanel({ value, idPrefix = 'v-tab', children }) {
  return html`<div role="tabpanel" id=${`${idPrefix}-panel-${value}`} aria-labelledby=${`${idPrefix}-${value}`} tabindex="0" class="v-tabpanel">${children}</div>`;
}
