// ui/shell/home.js — Home (#/beranda): project summary, progress per folder and file, the
// "Lanjutkan menerjemah" shortcut, and the last QC result when one is cached (QC never runs here).
// No props. Reloads when the active project or its stats change in appStore.
import { html, useEffect, useState } from '../components/preact.js';
import { Button, EmptyState, Icon, Progress } from '../components/index.js';
import * as P from '../../core/project.js';
import { useStore } from '../store.js';
import { ctx, S } from '../state.js';
import { navigate } from '../router.js';
import { t } from '../strings.js';
import { groupByFolder, firstUnfinished } from './home-data.js';

const pctOf = (n, total) => (total ? Math.round((n / total) * 100) : 0);

function segments(st) {
  return [
    { value: st.done || 0, tone: 'done' },
    { value: st.draft || 0, tone: 'draft' },
    { value: st.flag || 0, tone: 'flag' }
  ];
}

function LogBadge({ status }) {
  if (status !== 'warn' && status !== 'error') return null;
  const err = status === 'error';
  return html`<span class=${`v-badge ${err ? 'v-st-flag' : 'v-st-draft'}`} data-testid="home-log-badge">
    <${Icon} name=${err ? 'flag' : 'warn'} size="sm" />${t(err ? 'home.logError' : 'home.logWarn')}
  </span>`;
}

function Stat({ id, label, value }) {
  return html`<div class="v-card v-stat">
    <div class="v-stat-label">${label}</div>
    <div class="v-stat-value" data-testid=${'home-stat-' + id}>${value}</div>
  </div>`;
}

function FileRow({ f }) {
  const st = f.stats || {};
  return html`<li class="v-home-file">
    <div class="v-row">
      <${Icon} name="file" size="sm" />
      <span class="v-grow v-ellipsis">${P.baseName(f.path || f.name)}</span>
      <${LogBadge} status=${f.logStatus} />
      <span class="v-muted">${t('home.fileCount', { done: st.done || 0, total: st.total || 0 })}</span>
    </div>
    <${Progress} thin max=${st.total || 1} segments=${segments(st)} label=${t('home.fileProgress', { name: f.path || f.name, pct: pctOf(st.done || 0, st.total) })} />
  </li>`;
}

function FolderGroup({ group, open, onToggle }) {
  const st = group.stats;
  const name = group.dir || t('home.root');
  const listId = 'home-folder-' + (group.dir || 'root').replace(/[^\w-]/g, '_');
  return html`<li class="v-home-folder" data-testid="home-folder">
    <button type="button" class="v-home-folder-head" aria-expanded=${open ? 'true' : 'false'} aria-controls=${listId}
      onClick=${onToggle}>
      <span class=${'v-home-twisty' + (open ? ' v-open' : '')}><${Icon} name="chevron" size="sm" /></span>
      <${Icon} name="folder" size="sm" />
      <span class="v-grow v-ellipsis">${name}</span>
      <span class="v-muted">${t('home.folderCount', { files: group.files.length, pct: pctOf(st.done, st.total) })}</span>
    </button>
    <${Progress} thin max=${st.total || 1} segments=${segments(st)} label=${t('home.fileProgress', { name, pct: pctOf(st.done, st.total) })} />
    ${open ? html`<ul class="v-home-files" id=${listId}>${group.files.map(f => html`<${FileRow} key=${f.id} f=${f} />`)}</ul>` : null}
  </li>`;
}

function QcSummary() {
  const qc = ctx.qcCache && ctx.qcCache.rev === ctx.qcRev ? ctx.qcCache : null;
  if (!qc) return null;
  const byType = {};
  for (const r of qc.issues) for (const k of new Set(r.issues.map(i => i.type))) byType[k] = (byType[k] || 0) + 1;
  const types = Object.entries(byType).sort((a, b) => b[1] - a[1]);
  return html`<section class="v-card v-stack" data-testid="home-qc">
    <div class="v-row">
      <h2 class="v-grow">${t('home.qcTitle')}</h2>
      <${Button} variant="ghost" icon="check" onClick=${() => navigate('cek')}>${t('home.qcOpen')}</${Button}>
    </div>
    ${qc.issues.length
      ? html`<ul class="v-row v-plain-list">${types.map(([k, n]) => html`<li key=${k} class="v-badge v-st-flag">${k}: ${n}</li>`)}</ul>`
      : html`<p class="v-muted">${t('home.qcClean')}</p>`}
  </section>`;
}

export function Home() {
  const project = useStore(s => s.project);
  const stamp = useStore(s => s.stats);
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(() => new Set());

  useEffect(() => {
    let live = true;
    (async () => {
      if (!ctx.store || !ctx.proj) return;
      // The project cache may have swapped the record since ctx.proj was taken; re-read so the
      // numbers here are the ones core keeps.
      ctx.proj = await P.ensureMigrated(ctx.store, ctx.proj.id);
      const files = await P.listFiles(ctx.store, ctx.proj.id);
      if (live) setData({ files, stats: { ...(ctx.proj.stats || {}) } });
    })();
    return () => { live = false; };
  }, [project && project.id, stamp]);

  if (!data) return html`<div class="v-page" aria-busy="true"></div>`;

  if (!data.files.length) {
    return html`<div class="v-page">
      <${EmptyState} icon="import" title=${t('home.emptyTitle')} body=${t('home.emptyBody')}
        action=${html`<${Button} variant="primary" icon="import" onClick=${() => navigate('impor')} data-testid="home-import">${t('home.import')}</${Button}>`} />
    </div>`;
  }

  const st = data.stats;
  const groups = groupByFolder(data.files);
  const next = firstUnfinished(data.files);
  const toggle = dir => setOpen(prev => {
    const s = new Set(prev);
    if (s.has(dir)) s.delete(dir); else s.add(dir);
    return s;
  });
  const resume = () => {
    S.fid = next ? next.id : '';
    S.folder = '';
    S.status = 'todo';
    S.q = '';
    S.onlyChoices = false;
    S.page = 1;
    navigate('editor');
  };

  return html`<div class="v-page v-stack">
    <div class="v-row">
      <h1 class="v-grow">${t('home.title')}</h1>
      <${Button} icon="import" onClick=${() => navigate('impor')} data-testid="home-import">${t('home.import')}</${Button}>
      <${Button} icon="build" onClick=${() => navigate('build')} data-testid="home-build">${t('home.build')}</${Button}>
    </div>
    <div class="v-stats">
      <${Stat} id="total" label=${t('home.total')} value=${st.total || 0} />
      <${Stat} id="pct" label=${t('home.donePct')} value=${pctOf(st.done || 0, st.total) + '%'} />
      <${Stat} id="draft" label=${t('status.draft')} value=${st.draft || 0} />
      <${Stat} id="flag" label=${t('status.flag')} value=${st.flag || 0} />
      <${Stat} id="todo" label=${t('status.todo')} value=${st.todo || 0} />
    </div>
    <div class="v-card v-stack">
      <${Progress} max=${st.total || 1} segments=${segments(st)} showLabel
        label=${t('home.overall', { done: st.done || 0, total: st.total || 0 })} />
      <div class="v-row">
        <${Button} variant="primary" icon="editor" onClick=${resume} disabled=${!next} data-testid="home-continue">${t('home.continue')}</${Button}>
        <span class="v-muted v-home-hint">${next ? t('home.continueHint', { name: next.path || next.name }) : t('home.allDone')}</span>
      </div>
    </div>
    <${QcSummary} />
    <section class="v-card v-stack">
      <h2>${t('home.byFolder')}</h2>
      <ul class="v-home-folders v-plain-list">
        ${groups.map(g => html`<${FolderGroup} key=${g.dir} group=${g} open=${open.has(g.dir)} onToggle=${() => toggle(g.dir)} />`)}
      </ul>
    </section>
  </div>`;
}
