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

export async function backupProject(store, pid) {
  const project = await store.get('projects', pid);
  const bytes = await exportProject(store, pid);
  // exportProject only gzips when CompressionStream exists, so detect from the magic bytes instead of assuming.
  const gz = bytes[0] === 0x1F && bytes[1] === 0x8B;
  return {
    filename: `vien-${slugify(project && project.name)}-${stamp()}.json${gz ? '.gz' : ''}`,
    bytes,
    mime: gz ? 'application/gzip' : 'application/json'
  };
}

export async function restoreProject(store, bytes) {
  const pid = await importProject(store, bytes);
  const project = await store.get('projects', pid);
  const entries = project && project.stats && typeof project.stats.total === 'number'
    ? project.stats.total
    : (await store.where('entries', 'pid', pid)).length;
  return { project, entries };
}
