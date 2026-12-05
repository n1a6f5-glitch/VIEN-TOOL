// VirtualList — renders only the rows in (and just around) the viewport; rows may differ in height.
// Heights start at `estimate` and are replaced by measured sizes (ResizeObserver), keyed by itemKey so
// they survive reordering. Basis for the F3 editor.
// Props:
//   items        array of anything
//   renderItem   (item, index) => node (the row content; the wrapper is positioned by the list)
//   itemKey      (item, index) => stable key (default: index)
//   estimate     px guess for unmeasured rows (default 48)
//   overscan     extra rows rendered above and below the viewport (default 4)
//   height       CSS height of the scroll area (default '60vh')
//   label        accessible name of the list
//   apiRef       optional ref; receives { scrollToIndex(i), indexAt(px) }
//   onRange      optional (first, last) => void, after the rendered index range changed
// When rows above change height, the scroll position follows so the focused (else the first visible) row stays put.
//   extra attributes (data-testid…) go on the scroll container.
import { html, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from './preact.js';
import { t } from '../strings.js';

// Largest i with offsets[i] <= y.
function search(offsets, n, y) {
  let lo = 0, hi = n;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offsets[mid] <= y) lo = mid; else hi = mid - 1;
  }
  return Math.min(lo, Math.max(0, n - 1));
}

export function VirtualList({ items = [], renderItem, itemKey = (it, i) => i, estimate = 48, overscan = 4, height = '60vh', label, apiRef, onRange, class: extra, ...rest }) {
  const scroller = useRef(null);
  const sizes = useRef(new Map());
  const observed = useRef(new Set());
  const [ver, bump] = useReducer(x => x + 1, 0);
  const [view, setView] = useState({ top: 0, h: 0 });
  const frame = useRef(0);
  const n = items.length;

  const offsets = useMemo(() => {
    const o = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) {
      const s = sizes.current.get(String(itemKey(items[i], i)));
      o[i + 1] = o[i] + (s === undefined ? estimate : s);
    }
    return o;
  }, [items, ver, estimate]);

  const ro = useRef(null);
  if (!ro.current && typeof ResizeObserver !== 'undefined') {
    ro.current = new ResizeObserver(entries => {
      let dirty = false;
      for (const en of entries) {
        const el = en.target;
        if (el === scroller.current) { setView(v => ({ top: v.top, h: el.clientHeight })); continue; }
        // Detached rows report 0; ignore them so a recycled key keeps its real height.
        if (!el.isConnected) continue;
        const hgt = en.borderBoxSize && en.borderBoxSize[0] ? en.borderBoxSize[0].blockSize : el.offsetHeight;
        if (!hgt) continue;
        const key = el.dataset.key;
        if (sizes.current.get(key) !== hgt) { sizes.current.set(key, hgt); dirty = true; }
      }
      if (dirty) bump();
    });
  }

  const measure = useCallback(el => {
    if (el && ro.current && !observed.current.has(el)) { observed.current.add(el); ro.current.observe(el); }
  }, []);

  useLayoutEffect(() => {
    for (const el of observed.current) if (!el.isConnected) { ro.current.unobserve(el); observed.current.delete(el); }
  });

  useLayoutEffect(() => {
    const el = scroller.current;
    setView({ top: el.scrollTop, h: el.clientHeight });
    if (ro.current) ro.current.observe(el);
    return () => { if (ro.current) ro.current.disconnect(); cancelAnimationFrame(frame.current); };
  }, []);

  if (apiRef) {
    apiRef.current = {
      scrollToIndex: i => { if (scroller.current && n) scroller.current.scrollTop = offsets[Math.max(0, Math.min(n - 1, i))]; },
      indexAt: y => search(offsets, n, y)
    };
  }

  const onScroll = () => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const el = scroller.current;
      if (el) setView({ top: el.scrollTop, h: el.clientHeight });
    });
  };

  const anchor = useRef(null);
  useLayoutEffect(() => {
    const el = scroller.current, a = anchor.current;
    if (a && a.items === items && a.offsets !== offsets && a.i < n) {
      const moved = offsets[a.i] - a.offsets[a.i];
      if (moved) el.scrollTop += moved;
    }
    const top = el.scrollTop;
    const focused = el.contains(document.activeElement) && document.activeElement.closest('.v-vlist-row');
    const fi = focused ? +focused.dataset.index : -1;
    // The row may have grown since it was measured, so its real height decides whether it is still in view.
    const visible = fi >= 0 && fi < n && offsets[fi] + focused.offsetHeight > top && offsets[fi] < top + el.clientHeight;
    anchor.current = { items, offsets, i: visible ? fi : search(offsets, n, top) };
  });

  // Keys are strings in dataset, so normalize them for the size map as well.
  const keyOf = (it, i) => String(itemKey(it, i));
  const first = n ? Math.max(0, search(offsets, n, view.top) - overscan) : 0;
  const last = n ? Math.min(n - 1, search(offsets, n, view.top + (view.h || 600)) + overscan) : -1;
  useEffect(() => { if (onRange && last >= 0) onRange(first, last); }, [first, last, onRange]);
  const rows = [];
  for (let i = first; i <= last; i++) {
    const it = items[i];
    rows.push(html`<div class="v-vlist-row" role="listitem" key=${keyOf(it, i)} data-key=${keyOf(it, i)} data-index=${i}
      aria-setsize=${n} aria-posinset=${i + 1} ref=${measure} style=${`transform:translateY(${offsets[i]}px)`}>${renderItem(it, i)}</div>`);
  }

  return html`<div class=${`v-vlist${extra ? ' ' + extra : ''}`} ref=${scroller} onScroll=${onScroll} tabindex="0"
    style=${`height:${height}`} aria-label=${label} ...${rest}>
    ${n === 0 ? html`<div class="v-vlist-empty">${t('list.empty')}</div>` : html`<div class="v-vlist-inner" role="list" style=${`height:${offsets[n]}px`}>${rows}</div>`}
  </div>`;
}
