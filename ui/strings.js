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
  'tree.collapse': 'Tutup {label}',

  'app.name': 'VIEN',
  'nav.main': 'Navigasi utama',
  'nav.beranda': 'Beranda',
  'nav.impor': 'Impor',
  'nav.editor': 'Editor',
  'nav.batch': 'Batch',
  'nav.cek': 'Cek',
  'nav.kamus': 'Kamus',
  'nav.build': 'Build',
  'nav.arsip': 'Arsip',
  'nav.pengaturan': 'Pengaturan',
  'nav.more': 'Lainnya',
  'nav.moreTitle': 'Menu lainnya',

  'header.pickProject': 'Ganti proyek (aktif: {name})',
  'header.noProject': 'Tanpa proyek',
  'header.progress': '{done}/{total} baris · {pct}%',
  'header.progressLabel': 'Progres proyek: {done} dari {total} baris selesai ({pct}%), {files} file',
  'header.log': 'Log',
  'header.logAttention': 'Log (ada pesan galat atau proses berjalan)',
  'header.update': 'Perbarui',
  'header.updateHint': 'Versi baru tersedia, muat ulang untuk memakai',
  'header.palette': 'Palet perintah (segera hadir)',

  'projects.title': 'Proyek',
  'projects.active': 'Aktif',
  'projects.lines': '{done}/{total} baris',
  'projects.open': 'Buka proyek {name}',
  'projects.manage': 'Kelola workspace…',

  'log.title': 'Log',
  'log.copy': 'Salin log',
  'log.copied': 'Log disalin',
  'log.clear': 'Bersihkan',
  'log.empty': 'Log masih kosong.',

  'home.title': 'Beranda',
  'home.body': 'Ringkasan proyek hadir di pembaruan berikutnya. Mulai dari Impor atau lanjutkan di Editor.',
  'home.import': 'Buka Impor',
  'home.editor': 'Buka Editor',

  'settings.title': 'Pengaturan',
  'settings.body': 'Pengaturan lengkap menyusul. Untuk sementara tersedia:',
  'settings.txtHint': 'Format berkas .txt',
  'settings.txtHint.auto': 'Otomatis',
  'settings.lang': 'Bahasa target',
  'settings.lang.id': 'Indonesia',
  'settings.lang.en': 'Inggris',
  'settings.formats': 'Format yang didukung',
  'settings.workspace': 'Kelola workspace…'
};

export function t(key, vars) {
  const s = Object.prototype.hasOwnProperty.call(STRINGS, key) ? STRINGS[key] : key;
  if (!vars) return s;
  return s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined || vars[k] === null ? '' : String(vars[k])));
}
