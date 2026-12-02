// ui/shell/home-data.js — pure helpers for Home (no DOM, no Preact), so Node tests can import them.
import { dirName } from '../../core/project.js';

// Files grouped by folder in listFiles order; '' holds the files at the project root.
export function groupByFolder(files) {
  const groups = new Map();
  for (const f of files) {
    const dir = dirName(f.path || f.name) || '';
    if (!groups.has(dir)) groups.set(dir, []);
    groups.get(dir).push(f);
  }
  return [...groups].map(([dir, list]) => {
    const st = { total: 0, todo: 0, draft: 0, done: 0, flag: 0 };
    for (const f of list) for (const k of Object.keys(st)) st[k] += (f.stats && f.stats[k]) || 0;
    return { dir, files: list, stats: st };
  });
}

// The file "Lanjutkan menerjemah" opens: the first one, in project order, that still has todo lines.
export const firstUnfinished = files => files.find(f => f.stats && f.stats.todo > 0) || null;
