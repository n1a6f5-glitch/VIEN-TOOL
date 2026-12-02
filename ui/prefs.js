// ui/prefs.js — per-project preferences that used to be global header selectors (pure; no DOM, so Node
// tests import it). ls: { get(key), set(key, value) } over localStorage.
//   txtHintOf(settings)  'auto' | 'kirikiri' | 'artemis' — the .txt format hint used on import and repack
//   langOf(settings)     'id' | 'en' — AI prompt target language of a project
//   newProjectSettings(ls)       defaults for a project created from the UI; vien.lang seeds the language
//   migrateLegacyPrefs(settings, ls)  the one-time move of the old global choices into projects; returns
//     { active: patch for the active project (vien.engine → txtHint), every: patch for all projects
//     (vien.lang → promptLang/qcPromptLang) }, or null when already migrated. Writes nothing.
//   runPrefsMigration(settings, ls, { writeOthers(every), writeActive(patch) })  applies that patch and
//     marks the migration done only after both writes resolve; a failed write rejects and leaves the
//     mark unset, so the next load retries. Returns the patch, or null when already migrated.
//     The old keys are kept either way.

export const TXT_HINTS = ['auto', 'kirikiri', 'artemis'];
export const MIGRATED_KEY = 'vien.prefsMigrated';

export const txtHintOf = settings => (settings && TXT_HINTS.includes(settings.txtHint) ? settings.txtHint : 'auto');
export const langOf = settings => (settings && settings.promptLang === 'en' ? 'en' : 'id');
const lsLang = ls => (ls.get('vien.lang') === 'en' ? 'en' : 'id');

export function newProjectSettings(ls) {
  const lang = lsLang(ls);
  return { quoteMode: 'keep', wrapWidth: 0, wrapSep: 'auto', promptLang: lang, qcPromptLang: lang, batchSize: 300, txtHint: 'auto' };
}

export function migrateLegacyPrefs(settings, ls) {
  if (ls.get(MIGRATED_KEY) === '1') return null;
  const active = {};
  const engine = ls.get('vien.engine');
  // The old selector also offered values that meant "auto" for .txt (e.g. vntp); only these two were hints.
  if (engine === 'kirikiri' || engine === 'artemis') active.txtHint = engine;
  else if (!settings || !TXT_HINTS.includes(settings.txtHint)) active.txtHint = 'auto';
  // The header language (default id) used to drive every project, whatever its stored promptLang said;
  // writing it into each project keeps the prompts each one actually got.
  const lang = lsLang(ls);
  return { active, every: { promptLang: lang, qcPromptLang: lang } };
}

// The patches are idempotent (they come from the kept old keys), so a retry after a partial failure
// writes the same values again; marking first would strand projects that never got them.
export async function runPrefsMigration(settings, ls, { writeOthers, writeActive }) {
  const mig = migrateLegacyPrefs(settings, ls);
  if (!mig) return null;
  await writeOthers(mig.every);
  await writeActive({ ...mig.every, ...mig.active });
  ls.set(MIGRATED_KEY, '1');
  return mig;
}
