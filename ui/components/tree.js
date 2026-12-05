// Tree — simple folder/file tree (flat ARIA tree with aria-level; roving tabindex).
// Props:
//   nodes      [{ id, label, icon?, meta?, badge? (node), children?: [...] }]
//   expanded   Set of expanded node ids (parent-owned)
//   onToggle   (id, open) => void
//   selected   id of the selected node
//   onSelect   (id, node) => void
//   label      accessible name of the tree
// Keys: ↑/↓ move, → expand / first child, ← collapse / parent, Home/End, Enter/Space select.
import { html, useRef, useState } from './preact.js';
import { Icon } from './icon.js';

function flatten(nodes, expanded, level = 1, parent = null, out = []) {
  nodes.forEach((n, i) => {
    const kids = n.children && n.children.length ? n.children : null;
    out.push({ node: n, level, parent, kids, pos: i + 1, size: nodes.length });
    if (kids && expanded.has(n.id)) flatten(kids, expanded, level + 1, n.id, out);
  });
  return out;
}

export function Tree({ nodes = [], expanded = new Set(), onToggle, selected, onSelect, label }) {
  const rows = flatten(nodes, expanded);
  const [focusId, setFocusId] = useState(null);
  const ref = useRef(null);
  const active = rows.some(r => r.node.id === focusId) ? focusId : (rows.some(r => r.node.id === selected) ? selected : rows[0] && rows[0].node.id);
  const focusRow = id => {
    setFocusId(id);
    const el = ref.current && ref.current.querySelector(`[data-node-id="${CSS.escape(String(id))}"]`);
    if (el) el.focus();
  };
  const onKey = (e, i) => {
    const r = rows[i];
    const open = r.kids && expanded.has(r.node.id);
    let handled = true;
    if (e.key === 'ArrowDown') { if (rows[i + 1]) focusRow(rows[i + 1].node.id); }
    else if (e.key === 'ArrowUp') { if (rows[i - 1]) focusRow(rows[i - 1].node.id); }
    else if (e.key === 'Home') focusRow(rows[0].node.id);
    else if (e.key === 'End') focusRow(rows[rows.length - 1].node.id);
    else if (e.key === 'ArrowRight') {
      if (r.kids && !open) onToggle && onToggle(r.node.id, true);
      else if (open && rows[i + 1]) focusRow(rows[i + 1].node.id);
    } else if (e.key === 'ArrowLeft') {
      if (open) onToggle && onToggle(r.node.id, false);
      else if (r.parent !== null) focusRow(r.parent);
    } else if (e.key === 'Enter' || e.key === ' ') {
      if (r.kids) onToggle && onToggle(r.node.id, !open);
      onSelect && onSelect(r.node.id, r.node);
    } else handled = false;
    if (handled) e.preventDefault();
  };
  return html`<div class="v-tree" role="tree" aria-label=${label} ref=${ref}>
    ${rows.map((r, i) => {
      const open = r.kids && expanded.has(r.node.id);
      return html`<div role="treeitem" class=${`v-tree-item${r.node.id === selected ? ' v-tree-selected' : ''}`} key=${r.node.id}
        data-node-id=${r.node.id} aria-level=${r.level} aria-setsize=${r.size} aria-posinset=${r.pos}
        aria-expanded=${r.kids ? (open ? 'true' : 'false') : undefined} aria-selected=${r.node.id === selected ? 'true' : 'false'}
        tabindex=${r.node.id === active ? 0 : -1} style=${`--v-level:${r.level - 1}`}
        onKeyDown=${e => onKey(e, i)} onFocus=${() => setFocusId(r.node.id)}
        onClick=${() => { if (r.kids) onToggle && onToggle(r.node.id, !open); onSelect && onSelect(r.node.id, r.node); }}>
        <span class="v-tree-twisty">${r.kids ? html`<${Icon} name=${open ? 'chevron' : 'chevronRight'} size="sm" />` : null}</span>
        <${Icon} name=${r.node.icon || (r.kids ? 'folder' : 'file')} size="sm" />
        <span class="v-tree-label" title=${r.node.label}>${r.node.label}</span>
        ${r.node.meta ? html`<span class="v-tree-meta">${r.node.meta}</span>` : null}
        ${r.node.badge || null}
      </div>`;
    })}
  </div>`;
}
