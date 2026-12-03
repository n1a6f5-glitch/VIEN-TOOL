// ui/workspace-actions.js — workspace operations shared by the Workspace modal (ui/modal.js) and
// Pengaturan > Proyek, so both behave the same.
//   createWorkspace(name)          new project with the UI defaults; becomes the active one
//   renameWorkspace(name)          renames the active project (blank names are ignored)
//   backupWorkspace(pid)           downloads a backup of that project
//   restoreWorkspace(file, done)   restores a backup as a new project and opens it
//   deleteWorkspace(pid, done)     deletes a project and its safety snapshots
// `done` runs after the core work and before the redraw (the modal closes itself there).
import * as P from '../core/project.js';
import * as W from '../core/services/workspace.js';
import { toast, download, withBusy, logOut, lsSet } from './dom.js';
import { ctx, render, refreshStats, markDataChanged, markQcDirty, defaultProjectSettings } from './state.js';

export async function createWorkspace(name) {
  const p = await P.createProject(ctx.store, String(name || '').trim() || 'Proyek', defaultProjectSettings());
  ctx.proj = p;
  lsSet('vien.pid', p.id);
  markQcDirty();
  return p;
}

export async function renameWorkspace(name) {
  const v = String(name || '').trim();
  if (!ctx.proj || !v) return null;
  ctx.proj = await P.ensureMigrated(ctx.store, ctx.proj.id);
  ctx.proj.name = v;
  await ctx.store.put('projects', ctx.proj);
  await refreshStats();
  return ctx.proj;
}

export function backupWorkspace(pid) {
  return withBusy('Membuat backup…', async progress => {
    const bk = await W.backupProject(ctx.store, pid, { onProgress: progress });
    download(bk.filename, bk.blob, bk.mime);
    toast(`Backup tersimpan: ${bk.filename}`);
  });
}

export function restoreWorkspace(file, done) {
  return withBusy('Memulihkan backup…', async progress => {
    const res = await W.restoreProject(ctx.store, file, { onProgress: progress });
    ctx.proj = await P.ensureMigrated(ctx.store, res.project.id);
    markDataChanged();
    toast(`Dipulihkan "${res.project.name}" (${res.entries} baris)`);
    if (done) done();
    await render();
  });
}

export function deleteWorkspace(pid, done) {
  return withBusy('Menghapus proyek…', async () => {
    await P.deleteProject(ctx.store, pid);
    if (ctx.snapshots) {
      try { await ctx.snapshots.deleteProjectSnapshots(pid); } catch (e) { logOut(`Snapshot proyek tidak terhapus: ${e.message || e}`); }
    }
    if (ctx.proj && ctx.proj.id === pid) ctx.proj = null;
    if (done) done();
    await render();
  });
}
