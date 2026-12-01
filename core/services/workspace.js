// core/services/workspace.js – UI-facing adapters for workspace backup/restore.
// Lives outside project.js because backup.js imports from project.js (re-exporting would create an import cycle).
import { exportProject, importProject } from '../backup.js';

const pad = n => String(n).padStart(2, '0');

function slugify(name) {
  const s = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s || 'workspace';
}

function stamp(d = new Date()) {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

// opts.onProgress({ done, total, label }) is forwarded to exportProject / importProject.
export async function backupProject(store, pid, { onProgress } = {}) {
  const project = await store.get('projects', pid);
  const blob = await exportProject(store, pid, { onProgress });
  return {
    filename: `vien-${slugify(project && project.name)}-${stamp()}.vien.zip`,
    blob,
    mime: 'application/zip'
  };
}

// input: File/Blob (preferred, read lazily) or Uint8Array.
export async function restoreProject(store, input, { onProgress } = {}) {
  const pid = await importProject(store, input, { onProgress });
  const project = await store.get('projects', pid);
  const entries = project && project.stats && typeof project.stats.total === 'number'
    ? project.stats.total
    : (await store.where('entries', 'pid', pid)).length;
  return { project, entries };
}
