// Icon — inline stroke icon (24x24 grid, currentColor).
// Props: name (key of ICONS), size ('sm' 16px | 'md' 20px, default 'md'), class (extra class).
// Always decorative (aria-hidden); the surrounding control carries the accessible name.
import { html } from './preact.js';

export const ICONS = {
  home: 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z',
  import: 'M12 3v12M7 10l5 5 5-5M4 17v3h16v-3',
  editor: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4',
  batch: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5',
  check: 'M9 12l2 2 4-4M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  book: 'M5 4h11a2 2 0 0 1 2 2v14H7a2 2 0 0 1-2-2zM5 18a2 2 0 0 1 2-2h11',
  build: 'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10',
  archive: 'M3 4h18v4H3zM5 8v12h14V8M10 12h4',
  settings: 'M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1M15 4v4M9 10v4M17 16v4',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  log: 'M4 5h16v14H4zM8 10l2 2-2 2M12 14h4',
  search: 'M11 5a6 6 0 1 0 0 12a6 6 0 1 0 0-12zM20 20l-4.5-4.5',
  folder: 'M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z',
  file: 'M6 3h8l4 4v14H6zM14 3v4h4',
  chevron: 'M6 9l6 6 6-6',
  chevronRight: 'M9 6l6 6-6 6',
  close: 'M6 6l12 12M18 6L6 18',
  todo: 'M12 5a7 7 0 1 0 0 14a7 7 0 1 0 0-14z',
  draft: 'M5 19h3L18 9l-3-3L5 16zM13 8l3 3',
  done: 'M5 12l5 5 9-10',
  flag: 'M6 21V4h11l-2 4 2 4H6',
  warn: 'M12 4l9 16H3zM12 10v4M12 17h.01',
  info: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM12 11v5M12 8h.01',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6',
  export: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  play: 'M7 4l13 8-13 8z',
  tag: 'M3 12l9-9h9v9l-9 9zM16 8h.01',
  plus: 'M12 5v14M5 12h14'
};

export function Icon({ name, size = 'md', class: cls = '' }) {
  return html`<svg class=${`v-icon v-icon-${size}${cls ? ' ' + cls : ''}`} viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d=${ICONS[name] || ''} /></svg>`;
}
