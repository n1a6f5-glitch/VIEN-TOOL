// ui/editor/FilesPanel.js — file and folder tree that sets the editor's scope (S.fid / S.folder).
//   FilesPanel props: pid, onPick({ fid, folder }) after a choice. It updates itself when counters change.
//   useFiles(pid)           files with their counters, kept up to date
//   scopeStats(files)       summed { total, todo, draft, done, flag } of the files in the current scope
//   scopeLabel(files)       short name of the current scope
import { html, useEffect, useMemo, useState } from '../components/preact.js';
import { Tree } from '../components/index.js';
import * as P from '../../core/project.js';
import { useStore } from '../store.js';
import { ctx, resolveScopeFids, S } from '../state.js';
import { t } from '../strings.js';

const KEYS = ['total', ...P.STATUS];
const pathOf = f => f.path || f.name;
const sum = files => Object.fromEntries(KEYS.map(k => [k, files.reduce((n, f) => n + ((f.stats && f.stats[k]) || 0), 0)]));

export function useFiles(pid) {
  const stats = useStore(s => s.stats);
  const dataRev = useStore(s => s.dataRev);
  const [files, setFiles] = useState([]);
  useEffect(() => {
    let live = true;
    // A copy: core keeps one array and updates the counters inside it.
    P.listFiles(ctx.store, pid).then(list => { if (live) setFiles([...list]); }, () => {});
    return () => { live = false; };
  }, [pid, stats, dataRev]);
  return files;
}

export function scopeStats(files) {
  const fids = resolveScopeFids(files);
  return sum(fids ? files.filter(f => fids.includes(f.id)) : files);
}

export function scopeLabel(files) {
  const f = S.fid && files.find(x => x.id === S.fid);
  return f ? P.baseName(pathOf(f)) : S.folder ? P.baseName(S.folder) + '/' : t('files.all');
}

function Bar({ stats }) {
  const text = t('files.stats', stats);
  return html`<span class="v-filebar" role="img" aria-label=${text} title=${text}>
    ${['done', 'draft', 'flag'].map(k => html`<i class=${'v-filebar-' + k} style=${`width:${stats.total ? stats[k] / stats.total * 100 : 0}%`}></i>`)}
  </span>`;
}

function node(id, label, stats, extra) {
  return { id, label, meta: `${stats.done}/${stats.total}`, badge: html`<${Bar} stats=${stats} />`, ...extra };
}

function buildNodes(files) {
  const root = { dirs: new Map(), files: [], all: [] };
  for (const f of files) {
    let at = root, path = '';
    for (const part of pathOf(f).split('/').slice(0, -1)) {
      path = path ? path + '/' + part : part;
      if (!at.dirs.has(part)) at.dirs.set(part, { path, dirs: new Map(), files: [], all: [] });
      at = at.dirs.get(part);
      at.all.push(f);
    }
    at.files.push(f);
  }
  const render = dir => [
    ...[...dir.dirs].map(([name, d]) => node('d:' + d.path, name, sum(d.all), { children: render(d) })),
    ...dir.files.map(f => node('f:' + f.id, P.baseName(pathOf(f)), sum([f])))
  ];
  return [node('all', t('files.all'), sum(files), { icon: 'folder' }), ...render(root)];
}

export function FilesPanel({ pid, onPick }) {
  const files = useFiles(pid);
  const nodes = useMemo(() => buildNodes(files), [files]);
  const [open, setOpen] = useState(() => {
    const ids = new Set(), parts = S.folder.split('/');
    for (let i = 1; i < parts.length; i++) ids.add('d:' + parts.slice(0, i).join('/'));
    return ids;
  });
  const toggle = (id, on) => setOpen(cur => { const next = new Set(cur); if (on) next.add(id); else next.delete(id); return next; });
  const pick = id => onPick({ fid: id.startsWith('f:') ? id.slice(2) : '', folder: id.startsWith('d:') ? id.slice(2) : '' });
  return html`<div class="v-files" data-testid="editor-files">
    <${Tree} nodes=${nodes} expanded=${open} onToggle=${toggle} onSelect=${pick} label=${t('files.title')}
      selected=${S.fid ? 'f:' + S.fid : S.folder ? 'd:' + S.folder : 'all'} />
  </div>`;
}
