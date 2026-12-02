// ui/strings.js — display strings for new UI (Indonesian). Flat keys; t('key', { name }) fills {name}.
// Technical terms (tag, batch, QC, build, patch) stay untranslated on purpose.
export const STRINGS = {
  'common.close': 'Tutup',
  'common.cancel': 'Batal',
  'common.ok': 'OK',
  'busy.default': 'Memproses…',
  'busy.progress': '{label} — {unit}{done}/{total}',
  'progress.label': 'Progres',
  'status.todo': 'Todo',
  'status.draft': 'Draft',
  'status.done': 'Selesai',
  'status.flag': 'Flag',
  'toast.dismiss': 'Tutup notifikasi',
  'toast.region': 'Notifikasi',
  'tag.insert': 'Sisipkan tag {tag}',
  'list.empty': 'Tidak ada item.',
  'tree.expand': 'Buka {label}',
  'tree.collapse': 'Tutup {label}'
};

export function t(key, vars) {
  const s = Object.prototype.hasOwnProperty.call(STRINGS, key) ? STRINGS[key] : key;
  if (!vars) return s;
  return s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined || vars[k] === null ? '' : String(vars[k])));
}
