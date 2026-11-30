# VIEN v3.2.7 — Analisis & Implementation Plan

> Versi ringkas dari dokumen analisis lengkap, untuk dibaca eksekutor (Claude Code) di dalam repo.
> Tanggal analisis: 1 Des 2026. Basis kode: VIEN v3.2.7 (zip dari pemilik proyek).
> Prompt per fase ada di `docs/prompts/`. Konteks tetap ada di `CLAUDE.md`.

## 1. Ringkasan

Inti VIEN (parser SCN/KS/Artemis, verifikasi repack, perbaikan tag) sehat: lima suite tes (`golden`, `ks-ref`, `artemis-ref`, `project`, `archive`) lulus 74 tes, ditambah `zip`. `psb-ref` tidak dijalankan saat analisis karena menjalankan binary ELF `tests/ref/dump` yang belum diverifikasi. Yang retak adalah lapisan UI dan penyimpanan:

- **Tiga tombol mati.** Backup, Restore, dan Fix All Tags memanggil fungsi yang tidak ada di `core/project.js` (`backupProject`, `restoreProject`, `fixAllTags`). Lint hanya memeriksa `core/`, jadi tidak ada yang menangkapnya.
- **Terjemahan bisa hilang.** `updateFileSource` menghapus entri lalu menulis ulang dalam transaksi terpisah. Kalau tab tertutup di tengah, terjemahan file itu hilang. `reparseStoredFiles` melakukan ini untuk semua file sekaligus.
- **Core lebih pintar dari UI.** Find & Replace aman-tag, ekspor batch QC, rename speaker global, dan ekspor terjemahan sudah ada di core tetapi tidak terhubung. Find & Replace di UI memakai versi sendiri yang bisa merusak `<T1>` / `<BR>`.

Urutan kerja yang disarankan: Fase 0 (hotfix + jaring pengaman), Fase 1 (integritas data), desain ulang UI (Fase 2–3) paralel dengan upgrade parser/repack (Fase 4), lalu Batch AI + Build (Fase 5). Fase 6 hanya jalan bila ada sampel file.

## 2. Peta kode dan logika yang wajib dipertahankan

Proyek ini PWA ES-module tanpa bundler (±60 file). Data di IndexedDB, parsing berat di Web Worker, deploy lewat GitHub Pages.

| Modul | Peran | Keputusan |
|---|---|---|
| `core/engines/scn.js` (±1.984 baris) | PSB `.scn`: XOR dua kunci, MDF zlib, slot bahasa 0–3, 4 strategi ekstraksi, tulis ulang tabel string, verifikasi mandiri | Pertahankan; bungkus, jangan tulis ulang |
| `core/engines/artemis.js` (±911) | `.txt` / `.ast` Artemis (pohon Lua; ja/en/id; rt2) | Pertahankan |
| `core/engines/kirikiri.js`, `txt.js`, `vntp.js` | `.ks`/`.txt` Kirikiri, JSON VNTextPatch | Pertahankan |
| `core/engines/index.js` | Dispatcher `importScript` / `exportScript` berupa rantai if | Jadikan registry (Fase 4); keluaran identik |
| `core/project.js` (±1.353) | Model proyek: file, entri, status, statistik cache, batch AI, QC, glosarium, undo, repack | Pecah per domain; logika dipertahankan |
| `core/db.js` | Adapter IndexedDB + memori; tanpa transaksi lintas tabel | Tambah operasi atomik, skema v3 |
| `core/qc.js`, `core/batch.js` | Mask tag, validasi, perbaikan tag, format baris, parser balasan AI yang longgar | Pertahankan |
| `core/archives/*`, `core/io/source.js` | Unpack/pack XP3 (tanpa enkripsi), PFS pf6/pf8 | Pertahankan; tambah streaming |
| `core/engine-bridge.js`, `engine-worker.js` | Worker dengan fallback main-thread | Pertahankan; jadikan pool (maks 3) |
| `core/backup.js`, `zip.js`, `vndb.js`, `log.js` | Backup JSON, ZIP (STORE saja, tanpa pembaca), VNDB, log | Backup ditulis ulang; ZIP perlu pembaca |
| `ui/*.js`, `ui/styles.css` | UI vanilla `h()`, render ulang total | Dibangun ulang (Fase 2–3) |

Logika yang tidak boleh berubah perilakunya:

- Format baris `[idx|Nama] teks`; tag di-mask `<T#>` dan `<BR>`; parser balasan AI yang longgar (`parseBatchUnified`).
- Verifikasi mandiri repack SCN dan strategi widen lewat tree rewrite.
- Gid global per entri; status `todo / draft / done / flag`; statistik cache (`applyStatDelta`).
- Mode kutip `keep / ascii / curly`; fallback main-thread di `engine-bridge` (tes Node bergantung padanya).
- Semua tes golden dan fixture referensi: gerbang regresi di setiap fase.

## 3. Temuan teknis

| ID | Tingkat | Temuan | Bukti | Perbaikan |
|---|---|---|---|---|
| B1 | Kritis | Backup dan Restore workspace mati | `ui/modal.js` baris 121 dan 147 memanggil `P.restoreProject` / `P.backupProject`; `core/backup.js` hanya mengekspor `exportProject` / `importProject` | Sambungkan lewat layanan; tes kontrak UI→core |
| B2 | Tinggi | Tombol Fix All Tags mati | `ui/editor.js` baris 68 memanggil `P.fixAllTags`; core hanya punya `qcFixTags(store, pid, ids)` | Tambah `fixAllTags` di atas `qcFixTags` dengan cakupan scope |
| B3 | Tinggi | Find & Replace di UI melewati logika aman core | `ui/modal.js` baris 186–231 memuat semua entri, mengganti string polos, tanpa scope dan tanpa undo; `replaceInTranslations` (regex, jaga huruf besar, segmen aman, undo) tidak dipakai | Pakai `replaceInTranslations` + `countSafeMatches` + `undoApply` |
| D1 | Tinggi | Re-import file tidak atomik | `updateFileSource` menjalankan `deleteWhere('entries')`, `put('blobs')`, `put('files')`, `putEntriesChunked` dalam transaksi terpisah | Satu transaksi lintas tabel atau staging lalu swap; snapshot sebelum re-parse |
| D2 | Sedang | Terjemahan menempel diam-diam ke baris yang sumbernya berubah | Bila idx cocok, sumber beda, dan tidak ada kecocokan teks, `match` lama tetap dipakai; status `flag` juga diturunkan jadi `draft` | Pencocokan bertingkat, baris yatim ditandai `flag`, laporan diff |
| D3 | Sedang | Backup satu JSON base64 di memori | `exportProject` meng-encode semua blob lalu `JSON.stringify` sekaligus; `lastUndo` hanya satu level dan disimpan di record proyek | Backup ZIP streaming (ndjson + blob); riwayat undo di tabel sendiri |
| D4 | Sedang | Build memperbaiki tag diam-diam | `repackFile` memanggil `fixTags` otomatis tanpa laporan; verifikasi round-trip hanya untuk `.scn` | Laporan per file; verifikasi re-extract untuk semua engine |
| D5 | Sedang | Sumber Shift-JIS keluar sebagai UTF-8 tanpa BOM | `encodeKs` (`core/engines/kirikiri.js`) hanya menangani utf-16le/be; untuk `shift-jis` dan `utf-8` memakai `TextEncoder` (UTF-8). BOM hanya ditambahkan bila sumber punya BOM. Opsi `textOut: 'utf16le'` ada di `encodeText` tetapi tidak terjangkau dari UI | Opsi keluaran `auto / utf8 / utf8bom / utf16le`, peringatan saat sumber Shift-JIS, tes byte (F4-E, F4-H); `auto` tetap byte-identik |
| Q1 | Sedang | Jaring pengaman bocor | `npm run lint` = `eslint core`; tes browser (`smoke`, `deploy`, `perf`) tidak masuk `npm test` dan basi (`smoke.mjs` memakai selektor lama); versi tidak sinkron (package 3.2.5, sw/app 3.2.7, `APP_VERSION` 2.0.0); `tests/ref/dump` adalah binary ELF (41.832 byte) yang dijalankan `psb-ref` tanpa verifikasi bila ada (di-gitignore, jadi tidak ada di CI dan tes silang C++ tidak pernah jalan di sana); tes tidak lintas-platform (`/tmp`, CLI `unzip`) | Lint seluruh repo, tes kontrak, satu sumber versi, smoke Playwright di CI, gerbang SHA-256 untuk `dump`, jalur sementara lintas-platform |
| P1 | Rendah | Impor folder menunggu per file | `importFolderBatch` memanggil `setTimeout(16)` per file: 3.000 file ≈ 48 detik menganggur | Pool worker + yield terjadwal |
| P2 | Sedang | Filter dan render boros | Filter/cari editor = `getAll` lalu saring di JS; tiap klik chip memanggil `render()` total; tombol Done memuat ulang 40 kartu | Daftar virtual, indeks pencarian, render per komponen |
| P3 | Sedang | Build menampung semua byte di memori | `zip(out)` dan `packByTargetId` memegang semua byte sebelum diunduh | Build streaming per file |
| S1 | Rendah | Daftar SHELL service worker manual | File baru yang lupa didaftarkan rusak offline; ikon PNG manifest tidak ada di SHELL; `theme_color` manifest (#09090b) beda dengan `<meta name="theme-color">` di `index.html` (#0b0d10) | Buat daftar otomatis + tes cakupan |

Fitur yang sudah ada di core tapi tidak punya UI: `exportQcBatch`, `exportTranslations`, `qcFixTags`, `renameSpeakerGlobally`, `replaceInTranslations`. Opsi engine tanpa kontrol: pemisah baris `custom`, `[n]`, `<br>`, `lf`, serta keluaran teks UTF-16LE.

## 4. Temuan UX

| ID | Masalah | Arah perbaikan |
|---|---|---|
| U1 | Alur tidak linear: empat tab setara dan tiga subtab; `ui/repack.js` punya panel impor sendiri seperti Extract | Satu alur proyek: Impor → Terjemah → Cek → Build |
| U2 | Editor lambat dipakai: 40 kartu per halaman, satu textarea per kartu; tanpa pintasan keyboard, tanpa baris konteks, tanpa indikator panjang/wrap, simpan saat `change` tanpa tanda tersimpan, tombol Done memuat ulang halaman | Editor dua kolom JP/TL, daftar virtual, pintasan, konteks ±2 baris, indikator wrap, tanda tersimpan |
| U3 | Batch AI manual dan buta: ekspor dan Apply di dua panel, tidak ada catatan batch yang sudah diterapkan, hasil langsung ditulis tanpa pratinjau, undo satu level | Pelacak batch, pratinjau diff sebelum Apply, riwayat undo bertingkat |
| U4 | Header padat dan menyesatkan: pilihan "Engine" global hanya mengubah `txtHint` (`getEnginePrefs`); TL ID/EN, Formats, Workspace berjejal di satu bar; label campur Indonesia dan Inggris | Pengaturan per proyek, engine terdeteksi otomatis, satu bahasa UI |
| U5 | Tidak nyaman di layar kecil: satu breakpoint (780px), tabel file lebar, tombol `sm`, font 13,5px | Rail di desktop, bottom nav di layar kecil, target sentuh ≥ 44px, editor layar penuh |
| U6 | Status tersembunyi: log di footer tertutup, kesehatan file hanya titik warna kecil, tidak ada ringkasan progres per folder | Dasbor proyek, lencana per file, log sebagai panel yang bisa dibuka |

## 5. Arsitektur target

Empat lapisan; panah hanya turun:

1. **UI** — Preact + htm di-vendor ke repo, tanpa bundler; router hash per layar; store state reaktif.
2. **Layanan aplikasi** — satu-satunya pintu UI ke core. Setiap pemanggilan dicakup tes kontrak (`tests/ui-contract.mjs`). Backup, restore, `fixAllTags`, pratinjau batch, build center tinggal di sini.
3. **Core** — model proyek (dipecah per domain), QC, batch, registry engine dengan verifikasi round-trip universal, arsip (XP3, PFS) dengan streaming.
4. **Penyimpanan dan eksekusi** — IndexedDB v3 dengan operasi atomik (`store.tx` / batch op), tabel `history`, `batches`, `orphans`; kumpulan Web Worker (maks 3).

Selama Fase 2 layar lama tetap berjalan di dalam shell baru (strangler) supaya rilis tidak berhenti.

## 6. Alur kerja baru

Satu proyek, satu alur: **Impor → Terjemah → Cek → Build**. Arsip menjadi alat terpisah (Alat > Arsip) karena tidak bergantung pada proyek.

1. **Impor.** Seret file/folder/ZIP/arsip; engine terdeteksi otomatis; hasil dry-run dan log tampil sebelum disimpan.
2. **Terjemah.** Editor dua kolom JP/TL atau Batch AI; kamus (glosarium, speaker, VNDB) di samping.
3. **Cek.** QC per jenis isu, lompat ke baris, perbaiki sekaligus, ekspor batch QC ke AI.
4. **Build.** Preflight, pilih keluaran (folder game, folder biasa, ZIP, `adb`), bangun hanya file yang berubah, baca laporan verifikasi.

Navigasi desktop: rail kiri + panel inspector kanan. Mobile: bottom nav lima ikon (Beranda, Editor, Batch, Cek, Build); Impor, Kamus, Arsip, Pengaturan di menu Lainnya. Pintasan editor: `Ctrl+Enter` simpan + tandai selesai + pindah baris berikutnya; `Alt+↑/↓` pindah baris; `Ctrl+K` palet perintah; `Ctrl+F` cari dan ganti.

## 7. Arah visual (keputusan: A "Workbench")

Tampilan sekarang meminjam bahasa terminal (slate `#0b0d10`, emerald `#10b981`, label monospace, font 13,5px). Bagus untuk log, melelahkan untuk membaca dan menulis ribuan baris. Arah terpilih: tema terang dan gelap otomatis, permukaan netral hangat, satu aksen, teks naskah besar dan lega, monospace hanya untuk ID dan tag. Dua mockup dibuat dan disetujui sebelum Fase 2 dikerjakan.

Token awal (nilai final ditetapkan setelah mockup disetujui):

| Token | Nilai awal | Aturan |
|---|---|---|
| Warna status | todo abu, draft kuning, done hijau, flag merah | Konsisten di chip, lencana file, dan bilah progres; kontras teks min. 4,5:1 |
| Tipografi | skala 12 / 14 / 16 / 18 / 22 px | Baris naskah 16px, tinggi baris 1,6; JP 15px; ukuran bisa diatur pengguna |
| Jarak | grid 4px; mode Nyaman dan Padat | Padat untuk desktop, Nyaman untuk HP |
| Bentuk | radius 10 dan 14px | Bayangan hanya untuk sheet dan dialog |
| Gerak | 120–200 ms | Hormati `prefers-reduced-motion` |
| Target sentuh | min. 44px | Semua tombol dan baris daftar |
| Chip tag | `<T1>` dan `<BR>` sebagai pil tetap | Klik menyisipkan tag ke kolom TL |

Komponen dasar: Button, Field, Select, Tabs, Sheet, Dialog, Toast, Progress, Chip, Tree, VirtualList, EmptyState.

## 8. Upgrade parser, extract, insert, repack

Prinsip: perilaku ekstrak dan repack default tidak berubah. Peningkatan datang sebagai lapisan pembungkus atau opsi baru; setiap perubahan lolos tes golden byte-identik.

| # | Peningkatan | Masalah yang diselesaikan | Menyentuh | Risiko |
|---|---|---|---|---|
| 1 | Registry engine `registerEngine({ id, exts, detect, extract, repack, verify, caps })` | Rantai if di `engines/index.js`; engine baru butuh banyak edit | `core/engines/index.js` | Rendah |
| 2 | Verifikasi round-trip semua engine: re-extract hasil repack, bandingkan jumlah entri, idx, tanda tangan tag | Hanya `.scn` yang diverifikasi | `engines/index.js`, `project.repackFile` | Rendah |
| 3 | Profil wrap bersama: satu fungsi dipakai editor (pratinjau) dan repack; mode hitung karakter, lebar ganda, lebar piksel dengan font tertentu, batas baris per kotak teks; profil per proyek dan per file | Wrap hanya hitung karakter; game dengan kotak lebar-ganda atau berbasis piksel perlu coba-coba | `scn.js`, `artemis.js`, util wrap, UI | Sedang |
| 4 | Lint karakter berbahaya per engine, jadi isu QC `engine_unsafe` dengan perbaikan otomatis dan pemblokir build | Karakter yang membuat engine crash baru ketahuan di game | `core/qc.js` | Rendah |
| 5 | Re-import transaksional dengan pencocokan bertingkat (idx+sumber, sumber+nama, fuzzy ternormalisasi), laporan diff, penampung baris yatim | D1 dan D2: kehilangan data dan terjemahan menempel ke baris salah | `project.updateFileSource`, `db.js` | Sedang |
| 6 | Pool worker (maks 3) dan impor streaming; lewati parse bila hash file sama; hapus `setTimeout(16)` | P1: impor folder besar lambat | `engine-bridge.js`, `importFolderBatch` | Sedang |
| 7 | Build hanya yang berubah: hash set terjemahan per file, cache hasil repack | Build ulang seluruh proyek tiap kali | `repackFile`, tabel `files` | Rendah |
| 8 | Keluaran patch: ZIP, `patch.xp3` (kompresi opsional, indeks terkompresi), PFS, preset Kirikiroid2; build streaming per file | P3: semua byte menumpuk di memori | `archives/xp3.js`, UI repack | Sedang |
| 9 | Parser Lab: pilih file, lihat engine terdeteksi, strategi SCN yang dipakai (A–D), rentang byte tiap entri, peta mask tag, baris terlewat; tombol salin paket diagnosa (log, hash, 16 byte awal) | Debug file yang gagal parse sekarang butuh log mentah | `log.js`, `engines/*`, UI | Rendah |
| 10 | Munculkan opsi engine yang sudah ada: pemisah baris `custom`, `[n]`, `<br>`, `lf`; pilihan keluaran teks `auto / utf8 / utf8bom / utf16le` (lihat D5) | Opsi ada di `resolveWrapSep` / `encodeText` tetapi tak bisa dipilih | UI Pengaturan | Rendah |
| 11 | Stretch, butuh sampel: XP3 terenkripsi (filter per game), PSB berkunci, `.asb` | Batas dukungan arsip dan engine | `archives/xp3.js`, `scn.js` | Tinggi, belum pasti |

Butir 1–4 dan 9 aman dikerjakan paralel dengan perombakan UI karena hanya menyentuh `core/`. Butir 5 harus selesai sebelum UI re-import baru dibangun.

## 9. Roadmap dan gerbang

Alur: F0 → F1 → (F2 → F3) paralel dengan F4 → F5; F6 opsional. Spike S1 (Android) berjalan setelah F1; spike S2 (Tauri + Rust) setelah F4. Fase berikutnya hanya mulai setelah gerbang fase sebelumnya lolos dan dirilis.

| Fase | Ukuran | Isi | Rilis |
|---|---|---|---|
| F0 | S | Hotfix 3 tombol mati, jaring pengaman (lint seluruh repo, tes kontrak, satu sumber versi, SHELL otomatis, smoke CI, gerbang SHA-256 `dump`, tes lintas-platform) | 3.2.8 |
| F1 | M | Integritas data: transaksi atomik, re-import bertingkat, riwayat undo, skema v3, backup ZIP | 3.3.0 |
| S1 | S | Spike Android: tulis ke folder game lewat File System Access | tanpa rilis |
| F2 | L | Shell dan design system (Preact + htm), layar lama dibungkus | 3.4.0 |
| F3 | L | Editor, Cek (QC), Kamus, Find & Replace baru | 3.5.0 |
| F4 | L | Upgrade parser dan repack (butir 1–4, 6, 9, 10), hanya `core/` | 3.6.0 |
| F5 | L | Batch AI (pelacak + pratinjau diff) dan Build Center (butir 7, 8) | 3.7.0 |
| S2 | S | Spike Tauri 2 + satu perintah Rust membaca XP3 | tanpa rilis |
| F6 | ? | Stretch: butir 11, TM; hanya dengan sampel | — |

## 10. Arah jangka panjang

Keputusan 1 Des 2026: target utama GUI Windows (Tauri 2, UI web yang sama dengan PWA); Android tetap PWA dulu, APK diputuskan setelah spike S1; inti dipindah ke Rust bertahap. Fase 0–5 tetap berjalan di JS.

| Platform | Bentuk | Catatan |
|---|---|---|
| Windows | Tauri 2, UI web, akses file langsung | Inti Rust dipanggil lewat perintah Tauri; engine JS tetap jalan di webview selama belum diport |
| Android | PWA di Chrome dulu | File System Access didukung Chrome Android sejak M132 (Jan 2025); WebView mati secara default (cek status terbaru), jadi APK butuh plugin file native |
| CLI | `vien extract`, `repack`, `verify` | Dibuat sebelum GUI Rust; alat uji utama bagi AI eksekutor |

Urutan port ke Rust (setiap port wajib keluaran byte-identik dengan JS di semua fixture):

1. Kontrak format netral bahasa: baris `[idx|Nama]`, `tagStore`, skema proyek dan backup, fixture golden sebagai file data.
2. Arsip (XP3, PFS): pembaca dulu, lalu penulis; streaming; filter enkripsi sebagai plugin.
3. Engine ringan: Kirikiri `.ks` / `.txt`, Artemis, VNTP.
4. PSB/SCN paling akhir, atau tetap JS bila di Windows sudah cukup cepat.

Identitas nama: nama merek hanya untuk tampilan lewat satu file `brand`. ID internal dibekukan: DB IndexedDB `vien`, kunci localStorage `vien.*`, nama cache service worker, format backup `vien-tool-backup`. Pembaca backup tetap menerima nama lama (`kopipe-backup`), jadi ganti nama tidak memutus data lama.

Keluaran lewat abstraksi `OutputSink`:

| Tujuan | Platform | Cara kerja |
|---|---|---|
| Folder game ("Pasang ke game") | Windows; Android bila S1 lolos | Tulis `patch.xp3` atau file skrip langsung ke folder pilihan; file lama dibackup otomatis |
| Folder keluaran | Semua | Struktur folder sama dengan sumber |
| ZIP | Semua | Hanya untuk dibagikan |
| `adb push` | Windows ke HP | Kirim ke folder game di HP lewat USB atau wireless debugging |

Spike:

- **S1 (Android).** Dari PWA di Chrome HP asli: pilih folder game, baca XP3 besar, tulis `patch.xp3` ke folder itu. Lolos berarti Android tanpa ZIP; gagal berarti pilih antara APK dengan plugin file native atau tetap ZIP.
- **S2 (Tauri + Rust).** Shell Tauri 2 memuat UI web yang ada (uji platform: IndexedDB, worker, unduhan, drag-drop, backup antar-origin); satu potongan Rust (pembaca indeks XP3 + hash) dijalankan native lewat perintah Tauri dan sebagai WASM di worker, hasilnya dibandingkan dengan `inspectXp3` JS lewat fixture bersama. Keputusan: Tauri layak atau tidak, satu crate untuk dua target atau Rust hanya Windows, dan aturan jalur data (path, bukan byte lewat IPC). Lihat `docs/prompts/S2-tauri-rust-spike.md`.

Aturan kerja dengan Claude Code Pro: satu tugas kecil per sesi; kontrak dan daftar "jangan sentuh" disimpan di `CLAUDE.md`; port besar tidak diminta dalam satu prompt; tes golden menjadi juri; naik paket hanya bila sering mentok limit lima jam.

## 11. Rincian fase

Ukuran S/M/L hanya perbandingan relatif kerja, bukan janji waktu.

### Fase 0 — Hotfix dan jaring pengaman (S), rilis 3.2.8

- Sambungkan `backupProject` / `restoreProject` ke `exportProject` / `importProject`; buat `fixAllTags` di atas `qcFixTags` dengan cakupan scope aktif.
- Ganti Find & Replace dengan `replaceInTranslations` + hitungan pratinjau (`countSafeMatches`) + tombol Undo (`undoApply`).
- Tambah `tests/ui-contract.mjs`: baca `P.\w+` dan impor bernama di `ui/` dan `app.js`, gagal bila core tidak mengekspornya.
- Lint `eslint .`; satu sumber versi (`version.js`) untuk package, `sw.js`, app, dan `APP_VERSION`.
- Daftar `SHELL` service worker dibuat otomatis + tes cakupan; masukkan ikon PNG.
- CI menjalankan semua suite Node + smoke Playwright headless (buka app, impor `sample.ks`, edit, backup/restore, repack); `psb-ref` memeriksa SHA-256 `tests/ref/dump` sebelum menjalankannya; semua tes jalan di Windows.

**Selesai bila:** menghapus satu ekspor core membuat `npm test` gagal; backup lalu restore mengembalikan jumlah entri dan terjemahan yang sama; Find & Replace tidak pernah mengubah `<T#>` atau `<BR>`; CI hijau dan Pages ter-deploy.

### Fase 1 — Integritas data dan penyimpanan (M), rilis 3.3.0

- `store.tx(tables, fn)` di adapter IndexedDB dan memori untuk transaksi lintas `entries`, `files`, `blobs` (karena transaksi IndexedDB tidak bisa menunggu promise sembarang, pakai API batch operasi yang dieksekusi dalam satu transaksi).
- Tulis ulang `updateFileSource`: hitung semuanya di memori, lalu satu transaksi; bila gagal, tidak ada yang berubah.
- Pencocokan bertingkat: idx+sumber, sumber+nama, fuzzy ternormalisasi. Baris tak cocok ditandai `flag` dengan catatan "sumber berubah" atau masuk penampung yatim; status `flag` tidak diturunkan; hasilnya laporan diff (dipertahankan, dipindah, yatim, baru).
- Snapshot otomatis sebelum re-parse massal; tabel `history` (maks 20 operasi) menggantikan `lastUndo`.
- Skema v3 aditif (tabel `history`, `batches`, `orphans`) dengan migrasi yang membuat backup otomatis lebih dulu.
- Backup v3 berbentuk ZIP (`project.json`, `entries.ndjson`, satu blob per file); tambah pembaca ZIP (`DecompressionStream` deflate-raw); tetap bisa membaca JSON dan gzip lama.
- Tampilkan `navigator.storage.estimate()` dan status persist di Pengaturan.

**Selesai bila:** tes injeksi kegagalan (error dilempar di tengah penulisan) tidak mengubah data; migrasi v2→v3 lolos pada fixture; backup lalu restore menghasilkan hash entri identik; backup proyek sintetis 200 MB tetap di bawah batas memori yang ditetapkan tes.

### Fase 2 — Shell dan design system (L), rilis 3.4.0

- Setelah mockup disetujui: token CSS, tema terang/gelap/otomatis, komponen dasar.
- Kerangka UI: Preact + htm di-vendor ke repo tanpa bundler; router hash per layar; store state reaktif. Layar lama dipasang sementara di shell baru agar rilis tidak berhenti.
- Navigasi rail dan bottom nav; Beranda dan Pengaturan proyek; palet perintah.
- Hapus `render()` total dan dropdown global Engine/TL dari header.

**Selesai bila:** mengedit satu baris tidak merender ulang seluruh halaman; Lighthouse accessibility ≥ 90; tangkapan layar Playwright di 360×800, 768×1024, dan 1440×900 tanpa scroll horizontal; semua tes lama tetap hijau.

### Fase 3 — Editor dan Cek (L), rilis 3.5.0

- Editor: pohon file, daftar virtual, kolom JP dan TL, konteks ±2 baris, chip tag yang bisa diklik, meter panjang dan wrap (pakai fungsi wrap yang ada; profil baru menyusul di Fase 4), autosave dengan tanda tersimpan, pintasan, mode layar penuh di HP.
- Cek: isi per jenis dengan lompat ke baris dan perbaikan sekaligus; ekspor batch QC (`exportQcBatch`) ke AI.
- Kamus: glosarium, tabel speaker dengan `renameSpeakerGlobally`, impor VNDB.
- Find & Replace baru: regex, scope, pratinjau, undo.

**Selesai bila:** daftar 40.000 entri bergulir tanpa patah (anggaran render per frame di bawah 16 ms di desktop, diuji); seluruh alur bisa dijalankan dengan keyboard; tombol Done tidak memuat ulang daftar; tag tetap utuh setelah Find & Replace.

### Fase 4 — Upgrade parser dan repack (L), hanya `core/`, paralel dengan Fase 2–3, rilis 3.6.0

- Kerjakan butir 1, 2, 3, 4, 6, 9, dan 10 pada tabel di bagian 8.

**Selesai bila:** keluaran golden byte-identik untuk semua fixture lama; verifikasi round-trip mendeteksi korupsi yang disuntikkan untuk setiap engine (perluas pola `_corruptOutput` milik SCN); profil wrap punya tes properti (tidak ada baris melewati batas selama tidak ada kata tunggal yang lebih panjang dari batas, tag tidak terpotong); lint karakter berbahaya memblokir build tetapi bisa di-override; Parser Lab menghasilkan paket diagnosa untuk satu fixture per engine.

### Fase 5 — Batch AI dan Build (M), rilis 3.7.0

- Pelacak batch: tabel `batches` berisi rentang gid, prompt, waktu, dan status terapan; pratinjau diff sebelum Apply; undo bertingkat dari tabel `history`.
- Build Center: preflight (QC kritis nol, verifikasi lolos, overflow wrap), tujuan keluaran lewat `OutputSink` (folder game, folder biasa, ZIP, `adb`) dan preset `patch.xp3`, PFS, Kirikiroid2; build hanya yang berubah (butir 7); build streaming (butir 8); riwayat build.

**Selesai bila:** batch yang sama diterapkan dua kali memunculkan peringatan; build ulang tanpa perubahan memakai cache (nol file direpack); build 3.000 file tidak menahan semua byte di memori (puncak memori diukur); `patch.xp3` hasil build terbaca ulang oleh `inspectXp3`.

### Fase 6 — Stretch, butuh sampel (ukuran belum pasti)

XP3 terenkripsi, PSB berkunci, `.asb`, dan memori terjemahan (TM) untuk baris identik. Dimulai hanya setelah pemilik menyerahkan sampel file dan judul gamenya; tiap item diperlakukan sebagai proyek kecil dengan fixture dan tesnya sendiri.

## 12. Risiko dan strategi tes

Risiko terbesar adalah merusak keluaran repack tanpa sadar, karena itu tes golden menjadi gerbang di setiap fase.

| Risiko | Dampak | Mitigasi |
|---|---|---|
| Regresi parser saat refactor registry dan wrap | File game rusak tanpa terlihat | Golden byte-identik di setiap PR; `scn.js` dan `artemis.js` hanya dibungkus, tidak ditulis ulang |
| Migrasi skema v3 merusak data | Proyek hilang | Backup otomatis sebelum migrasi; tes migrasi dari fixture DB v2; restore sebagai jalan mundur |
| Pergantian kerangka UI | Fitur hilang di tengah jalan | Strangler: layar lama jalan sampai padanannya lolos daftar paritas fitur; rilis per fase |
| Memori Android | Tab dimatikan saat impor atau build besar | Anggaran memori diukur di tes; build streaming; pool worker maks 3 |
| Cache service worker menyajikan kode campuran | Bug yang tak bisa direproduksi | SHELL otomatis, satu sumber versi, tes cakupan |
| Binary referensi `tests/ref/dump` ikut zip dan folder kerja | Menjalankan ELF yang tidak diverifikasi; tes silang C++ tidak pernah jalan di CI | Gerbang SHA-256 sebelum dieksekusi; `psb-ref` melewati bagian C++ bila tidak cocok; README tes menjelaskan binary opsional dan di-gitignore |
| Eksekutor AI melebar ke luar lingkup | Diff besar yang sulit direview | Satu fase satu cabang, daftar "jangan sentuh" di prompt, PR kecil per butir |
| Selera visual tidak cocok | Fase 2 diulang | Mockup disetujui sebelum Fase 2 dimulai |

Lapisan tes yang dibutuhkan:

- **Golden dan referensi (sudah ada):** `golden`, `ks-ref`, `artemis-ref`, `psb-ref`, `project`, `archive`, `zip`.
- **Kontrak UI→core:** gagal bila UI memanggil fungsi yang tidak diekspor (Fase 0).
- **Properti dan fuzz:** round-trip mask/unmask tag; invarian wrap (tidak ada baris melewati batas, tag tidak terpotong).
- **Injeksi kegagalan:** error dilempar di tengah `store.tx`; data harus utuh.
- **Anggaran performa:** impor 3.000 file sintetis; daftar editor 40.000 entri; puncak memori backup dan build.
- **E2E Playwright headless:** impor, edit, cek, build di tiga ukuran layar; tangkapan layar tetap diperiksa manusia sebelum rilis.

## 13. Keputusan yang sudah diambil

Pemilik menjawab "ok gas" untuk semua rekomendasi:

| # | Keputusan |
|---|---|
| 1 | Arah visual A "Workbench"; dua mockup disetujui dulu sebelum Fase 2 |
| 2 | Kerangka UI: Preact + htm di-vendor, tanpa bundler dan tanpa langkah build |
| 3 | Platform: Windows GUI utama (Tauri 2), Android PWA dulu; APK setelah spike S1 |
| 4 | Bahasa UI: Indonesia penuh; istilah teknis (tag, batch, QC) tetap |
| 5 | Format backup: ZIP baru, tetap bisa membaca JSON dan gzip lama |
| 6 | Fase 6: dilewati sampai ada sampel; memori terjemahan (TM) ditunda |
| 7 | Eksekutor: Claude Code (Pro); satu tugas per sesi; kontrak ada di `CLAUDE.md` |
