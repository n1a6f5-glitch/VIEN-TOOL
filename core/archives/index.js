// core/archives/index.js – Unified plugin registry for Visual Novel game archives (.pfs, .xp3, extensible to .arc etc.).
import { createArchiveSource } from '../io/source.js';
import { pfsHandler } from './pfs.js';
import { xp3Handler } from './xp3.js';

export const ARCHIVE_HANDLERS = [pfsHandler, xp3Handler];

export const ARCHIVE_BY_KIND = Object.fromEntries(ARCHIVE_HANDLERS.map(h => [h.kind, h]));

export const ARCHIVE_LABEL = Object.fromEntries(ARCHIVE_HANDLERS.map(h => [h.kind, h.label]));

export const ARCHIVE_PACK_TARGETS = ARCHIVE_HANDLERS.flatMap(h => h.packTargets || []);

export const ARCHIVE_PACK_BY_ID = Object.fromEntries(ARCHIVE_PACK_TARGETS.map(t => [t.id, t]));

export function getArchiveAcceptExts() {
  const set = new Set();
  for (const h of ARCHIVE_HANDLERS) {
    for (const ext of h.exts || []) set.add(ext);
  }
  return [...set];
}

export async function detectArchive(rawSource, name) {
  const source = createArchiveSource(rawSource, name);
  for (let i = 0; i < ARCHIVE_HANDLERS.length; i++) {
    const h = ARCHIVE_HANDLERS[i];
    if (await h.detect(source)) return h;
  }
  return null;
}

export async function inspectArchive(rawSource, name) {
  const source = createArchiveSource(rawSource, name);
  const handler = await detectArchive(source);
  if (!handler) {
    throw new Error(`Unsupported or unrecognized game archive format: ${source.name}`);
  }
  return handler.inspect(source, source.name);
}

export async function extractArchiveEntry(rawSource, archiveInfo, entry) {
  const source = createArchiveSource(rawSource, archiveInfo && archiveInfo.name);
  const handler = archiveInfo && ARCHIVE_BY_KIND[archiveInfo.kind];
  if (!handler) throw new Error(`Unknown archive kind: ${archiveInfo && archiveInfo.kind}`);
  return handler.extract(source, archiveInfo, entry);
}

export async function packArchive(kind, entries, opts = {}) {
  const handler = ARCHIVE_BY_KIND[kind];
  if (!handler) throw new Error(`Unsupported archive pack kind: ${kind}`);
  return handler.pack(entries, opts);
}

export async function packByTargetId(targetId, entries, extraOpts = {}) {
  const target = ARCHIVE_PACK_BY_ID[targetId];
  if (!target) throw new Error(`Unsupported archive target: ${targetId}`);
  const bytes = await packArchive(target.kind, entries, { ...(target.opts || {}), ...extraOpts });
  return { target, bytes, defaultName: target.defaultName };
}

export { createArchiveSource, createBufferSource, createBlobSource } from '../io/source.js';
