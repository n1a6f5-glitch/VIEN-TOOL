// ui/home.js – Project Select (VN Save / Load Data Slots).
import * as P from '../core/project.js';
import { importProject } from '../core/backup.js';
import { h, toast, toastError, withBusy, createProgressBox } from './dom.js';
import { ctx, S, openProject, render } from './state.js';
import { confirmModal } from './modal.js';

export async function renderHome(v) {
  const name = h('input', { placeholder: 'New project title (e.g. Senren Banka)', class: 'grow' });
  const progHolder = h('div');
  const createBtn = h('button', { class: 'pri' }, 'New Project');
  const create = () => withBusy(createBtn, 'Creating...', async () => {
    try {
      const p = await P.createProject(ctx.store, name.value.trim() || 'New Project');
      await openProject(p.id);
    } catch (err) {
      toastError('Create project failed: ' + err.message);
      console.error(err);
    }
  });
  createBtn.onclick = create;
  name.addEventListener('keydown', e => { if (e.key === 'Enter') create(); });

  const rin = h('input', {
    type: 'file',
    accept: '.gz,.json,.vien,.kopipe',
    hidden: true,
    onchange: async () => {
      const f = rin.files[0]; rin.value = ''; if (!f) return;
      const pb = createProgressBox(progHolder, `Restoring backup "${f.name}"...`);
      try {
        const id = await importProject(ctx.store, new Uint8Array(await f.arrayBuffer()));
        pb.clear();
        toast('Project restored');
        await openProject(id);
      } catch (e) {
        pb.clear();
        toastError('Restore failed: ' + e.message);
        console.error(e);
      }
    }
  });

  v.append(
    h('div', { class: 'panel-card' },
      h('div', { class: 'panel-head' }, h('b', {}, 'Projects')),
      h('div', { class: 'row', style: 'margin-bottom:8px' }, name, createBtn),
      h('div', { class: 'row', style: 'margin-bottom:0' },
        h('button', { class: 'sm', onclick: () => { S.tab = 'extract'; render(); } }, 'Open Archive...'),
        h('label', { class: 'dim', style: 'cursor:pointer;text-decoration:underline' }, rin, 'Import Backup (.vien.gz / .kopipe.gz / .json)...'),
        ctx.installEvt ? h('button', { class: 'sm', onclick: async () => { ctx.installEvt.prompt(); ctx.installEvt = null; render(); } }, 'Install App') : null
      )
    ),
    progHolder
  );

  const ps = await P.listProjects(ctx.store);
  if (!ps.length) {
    v.append(h('p', { class: 'dim' }, 'No projects yet. Create a project or open an archive above.'));
  }

  for (let i = 0; i < ps.length; i++) {
    const p = ps[i];
    const s = await P.stats(ctx.store, p.id);
    const pct = s.total ? (s.done / s.total) * 100 : 0;
    const loadBtn = h('button', { class: 'sm pri', onclick: e => { e.stopPropagation(); openProject(p.id); } }, 'Open');
    const delBtn = h('button', {
      class: 'sm danger',
      title: `Delete project ${p.name}`,
      onclick: async e => {
        e.stopPropagation();
        const ok = await confirmModal({
          title: 'Delete Project',
          message: `Delete project "${p.name}" (${s.total} lines) and all its files and translations?\n\nThis action cannot be undone.`,
          confirmLabel: 'Delete Project',
          danger: true
        });
        if (!ok) return;
        await withBusy(delBtn, 'Deleting...', async () => {
          const pb = createProgressBox(progHolder, `Deleting "${p.name}"...`);
          try {
            await P.deleteProject(ctx.store, p.id, {
              onProgress: ({ deleted, total }) => {
                if (total > 0) pb.update((deleted / total) * 100, `Deleting "${p.name}" (${deleted}/${total} lines)...`);
              }
            });
            pb.clear();
            toast(`Deleted "${p.name}"`);
            await render();
          } catch (err) {
            pb.clear();
            toastError('Delete project failed: ' + err.message);
            console.error(err);
          }
        }, { disableAll: [loadBtn] });
      }
    }, 'Delete');

    v.append(h('div', { class: 'proj', onclick: () => openProject(p.id) },
      h('div', { style: 'flex:1;min-width:0' },
        h('div', { class: 'row', style: 'margin:0 0 3px;gap:8px' },
          h('b', { style: 'font-size:14.5px;word-break:break-word' }, p.name),
          h('span', { class: 'dim', style: 'font-family:var(--mono);font-size:11px' }, new Date(p.updatedAt || p.createdAt || Date.now()).toLocaleDateString())
        ),
        h('div', { class: 'dim', style: 'font-family:var(--mono);font-size:11.5px' }, `${s.total} lines · ${s.done} done · ${s.draft} draft · ${s.todo} todo` + (s.flag ? ` · ${s.flag} flagged` : ''))
      ),
      h('div', { class: 'row proj-act', style: 'margin:0;flex-wrap:nowrap' },
        h('div', { class: 'meter' }, h('i', { style: `width:${pct}%` })),
        loadBtn,
        delBtn
      )
    ));
  }
}
