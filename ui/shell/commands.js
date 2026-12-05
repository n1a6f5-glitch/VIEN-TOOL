// ui/shell/commands.js — command list matching for the command palette (pure; Node tests import it).
// A command is { id, label, keywords?, run }. filterCommands(list, query) keeps the commands whose label
// plus keywords contain every word of the query, ignoring case and accents, in list order.

const fold = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function filterCommands(list, query) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return list.slice();
  return list.filter(c => {
    const hay = fold(c.label + ' ' + (c.keywords || ''));
    return words.every(w => hay.includes(w));
  });
}

// Ctrl+K on Windows/Linux, Cmd+K on macOS; never with Shift/Alt so other shortcuts stay free.
export const isPaletteKey = e => (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === 'k' || e.key === 'K');

// Ctrl+H only: Cmd+H hides the app on macOS.
export const isReplaceKey = e => e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey && (e.key === 'h' || e.key === 'H');
