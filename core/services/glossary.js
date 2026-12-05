// core/services/glossary.js — the glossary as text (one JP=TL per line) and the speakers of a project.
import { isChoiceSpeaker, isNarrationSpeaker } from '../batch.js';
import { ensureMigrated, rawSpeakers } from '../project.js';

export function parseGlossaryText(txt) {
  const obj = {};
  for (const rawLine of String(txt || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    let sep = line.indexOf('=');
    if (sep < 0) sep = line.indexOf('\t');
    if (sep <= 0) continue;
    const k = line.slice(0, sep).trim();
    const v = line.slice(sep + 1).trim();
    if (k) obj[k] = v;
  }
  return obj;
}

// False for a term that parseGlossaryText would not read back as it is.
export const fitsText = jp => !/^#|[=\t]/.test(jp);

// Terms without a translation have no effect, and terms that do not fit the format are counted in `skipped`.
export function formatGlossaryText(glossary) {
  const terms = Object.entries(glossary || {}).filter(([, tl]) => tl && tl.trim());
  const fit = terms.filter(([jp]) => fitsText(jp));
  return { text: fit.map(([jp, tl]) => `${jp}=${tl}`).join('\n'), skipped: terms.length - fit.length };
}

// [{ name, count, tl, settled }], most lines first. tl: the glossary's name, else the one most lines use.
// settled: the glossary and every line already use tl.
export async function listSpeakers(store, pid) {
  const glossary = (await ensureMigrated(store, pid)).glossary || {};
  const keysOf = new Map();
  for (const [jp, tl] of Object.entries(glossary)) if (tl) keysOf.set(tl, [...(keysOf.get(tl) || []), jp]);
  const found = new Map(), shared = [];
  const add = (name, tgtName) => {
    if (!found.has(name)) found.set(name, { count: 0, used: new Map() });
    const s = found.get(name);
    s.count++;
    s.used.set(tgtName, (s.used.get(tgtName) || 0) + 1);
  };
  await store.scanEntries(pid, {}, chunk => {
    for (const e of chunk) {
      const name = (e.name || '').trim();
      if (!name || isNarrationSpeaker(name) || isChoiceSpeaker(name) || name === 'Dialog') continue;
      // Untranslated lines carry the glossary's translation of the name.
      const keys = Object.hasOwn(glossary, name) ? [name] : keysOf.get(name) || [name];
      if (keys.length === 1) add(keys[0], e.tgtName || '');
      else shared.push({ id: e.id, fid: e.fid, idx: e.idx, name, tgtName: e.tgtName || '' });
    }
  });
  const raw = await rawSpeakers(store, shared);
  for (const e of shared) add(raw.get(e.id) || e.name, e.tgtName);
  return [...found].map(([name, { count, used }]) => {
    const common = [...used].filter(([n]) => n).sort((a, b) => b[1] - a[1])[0];
    const term = glossary[name] || '', tl = term || (common ? common[0] : '');
    return { name, count, tl, settled: term === tl && used.size === 1 && used.has(tl) };
  }).sort((a, b) => b.count - a.count);
}
