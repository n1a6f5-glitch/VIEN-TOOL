// ui/shell/header.js — Header and ProjectSheet.
// Header props: onOpenLog, onOpenProjects, onOpenPalette. Reads project, stats, sw and log attention from appStore.
//   Shows the project picker, the progress pill (+ the thin progress strip under it), the SW Update
//   button while an update waits, the command palette button and the Log button,
//   which carries a dot while work runs or an [ERR] line has not been seen yet.
// ProjectSheet props: open, onClose. Lists workspaces to switch to; "Kelola workspace…" (ws-open)
//   opens the existing Workspace modal (new, backup, restore, delete).
import { html, useEffect, useState } from '../components/preact.js';
import { Button, Icon, IconButton, Sheet } from '../components/index.js';
import * as P from '../../core/project.js';
import { useStore } from '../store.js';
import { ctx, switchProject } from '../state.js';
import { openWorkspaceModal } from '../modal.js';
import { applyUpdate } from './sw-update.js';
import { t } from '../strings.js';

export function Header({ onOpenLog, onOpenProjects, onOpenPalette }) {
  const project = useStore(s => s.project);
  const stats = useStore(s => s.stats);
  const swUpdate = useStore(s => s.sw.update);
  const attention = useStore(s => s.logErr || s.status.mode === 'busy' || s.status.mode === 'err');
  const name = project ? project.name : t('header.noProject');
  const short = t('header.progress', stats);

  return html`<header class="v-header">
    <span class="v-brand" aria-hidden="true">${t('app.name')}</span>
    <button type="button" class="v-header-project" data-testid="project-picker"
      aria-haspopup="dialog" onClick=${onOpenProjects}>
      <span class="v-ellipsis">${name}</span><span class="v-sr-only">${t('header.pickProject')}</span>
      <${Icon} name="chevron" size="sm" />
    </button>
    <span class="v-spacer"></span>
    <span class="v-pill" data-testid="progress-pill" title=${t('header.progressLabel', stats)}>
      <span class="v-sr-only">${t('header.progressLabel', stats)}</span>
      <span class="v-pill-long" aria-hidden="true">${short}</span>
      <span class="v-pill-short" aria-hidden="true"><${Icon} name="done" size="sm" />${t('header.progressShort', stats)}</span>
    </span>
    ${swUpdate ? html`<${Button} variant="primary" icon="refresh" onClick=${applyUpdate} title=${t('header.updateHint')}
      data-testid="sw-update">${t('header.update')}</${Button}>` : null}
    <${IconButton} icon="search" label=${t('header.palette')} variant="ghost" aria-haspopup="dialog"
      aria-keyshortcuts="Control+K Meta+K" onClick=${onOpenPalette} data-testid="palette-open" />
    <span class="v-log-btn">
      <${IconButton} icon="log" label=${attention ? t('header.logAttention') : t('header.log')} variant="ghost"
        onClick=${onOpenLog} data-testid="log-open" />
      ${attention ? html`<span class="v-log-dot" aria-hidden="true"></span>` : null}
    </span>
  </header>
  <div class="v-prog-strip" aria-hidden="true"><i style=${`width:${stats.pct}%`}></i></div>`;
}

function ProjectList({ onPicked }) {
  const active = useStore(s => s.project && s.project.id);
  const [list, setList] = useState(null);
  useEffect(() => {
    let live = true;
    P.listProjects(ctx.store).then(l => { if (live) setList(l); });
    return () => { live = false; };
  }, [active]);
  if (!list) return null;
  return html`<ul class="v-project-list" data-testid="project-list">
    ${list.map(p => {
      const s = p.stats || { total: 0, done: 0 };
      const on = p.id === active;
      return html`<li key=${p.id}>
        <button type="button" class="v-project-item" aria-current=${on ? 'true' : undefined} data-testid="project-item"
          aria-label=${t('projects.open', { name: p.name })} onClick=${() => onPicked(p.id)}>
          <span class="v-grow">
            <span class="v-project-name">${p.name}</span>
            <span class="v-muted">${t('projects.lines', { done: s.done || 0, total: s.total || 0 })}</span>
          </span>
          ${on ? html`<span class="v-badge v-st-done"><${Icon} name="done" size="sm" />${t('projects.active')}</span>` : null}
        </button>
      </li>`;
    })}
  </ul>`;
}

export function ProjectSheet({ open, onClose }) {
  const pick = async id => {
    onClose();
    if (!ctx.proj || ctx.proj.id !== id) await switchProject(id);
  };
  const manage = () => {
    onClose();
    // The sheet's <dialog> closes in Preact's next (microtask) render, before the modal is appended.
    openWorkspaceModal();
  };
  return html`<${Sheet} open=${open} onClose=${onClose} title=${t('projects.title')} data-testid="project-sheet"
    actions=${html`<${Button} icon="folder" onClick=${manage} data-testid="ws-open">${t('projects.manage')}</${Button}>`}>
    <${ProjectList} onPicked=${pick} />
  </${Sheet}>`;
}
