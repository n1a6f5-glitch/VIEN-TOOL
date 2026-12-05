# F5 — Batch AI dan Build Center

Cabang: `fase-5-batch-build` · Rilis: 3.7.0 · Ukuran: L · Tujuh butir (A, B, C, D-1, D-2, E, F), satu sesi per butir, urut.

Syarat mulai: F3 dan F4 dirilis (3.5.0 dan 3.6.0); F1 (riwayat undo, tabel `batches`, backup ZIP) ada. Jika butir F4-H (UI) ditunda, kerjakan dulu sebelum E.

## Tujuan

**Batch AI**: ubah alur ekspor/tempel manual yang buta menjadi alur yang dilacak: setiap batch tercatat, balasan AI dipratinjau sebagai diff sebelum menulis apa pun, batch yang sama tidak diterapkan dua kali tanpa peringatan, dan semuanya bisa diurungkan bertingkat.

**Build Center**: ganti layar Repack dengan alur Preflight → Tujuan → Bangun → Laporan: pemeriksaan sebelum build (QC kritis, verifikasi, overflow wrap, encoding), build hanya yang berubah lewat cache hasil repack, build streaming yang tidak menumpuk semua byte di memori, tujuan keluaran lewat abstraksi `OutputSink` (ZIP, folder biasa, "Pasang ke game" dengan cadangan otomatis, `patch.xp3`/PFS), dan pembacaan ulang hasil untuk membuktikan keluaran benar.

## Baca dulu

- `CLAUDE.md`, `docs/PLAN.md` bagian 3 (D3, D4, P3), 6, 8 butir 7–8, 10 (OutputSink), 11 (Fase 5); `docs/decisions/android-output.md` bila ada (hasil S1).
- `core/project.js`: `exportBatch` (618), `exportQcBatch` (648), `applyBatch` (707), `repackFile` (790; versi F4 dengan laporan verifikasi), `importFolderBatch`; `core/batch.js` (`parseBatchUnified`, `formatBatchLine`, `padGlobalId`).
- `core/archives/index.js` (`packByTargetId`, `ARCHIVE_PACK_TARGETS`), `core/archives/xp3.js` (`packXp3` ±231–310, `inspectXp3`), `core/archives/pfs.js` (`packPfs` ±122–186, `inspectPfs`), `core/io/source.js`, `core/zip.js` (penulis dan `readZip` F1).
- `ui/batch.js` (bagian `batch`), `ui/repack.js`, `ui/dom.js`, komponen F2/F3, `core/wrap.js` dan `core/lint.js` (F4), `core/db.js` (tabel F1).
- `tests/archive.mjs`, `tests/project.mjs` (pola tes, `assertCountersMatch`).

## Fakta yang sudah diverifikasi

- `applyBatch(store, pid, text, { autofix })`: parse lewat `parseBatchUnified(stripPromptHeader(text), true)`; memuat **seluruh entri proyek** (`store.where('entries','pid',pid)`) ke Map `gid → entri` setiap pemanggilan; menimpa `tgt` entri target, `tgtName` (kosong bila narasi/pilihan/"Dialog"/sama dengan nama asli), `fixTags` otomatis (`autofix`), status: kosong → `todo`; tag tidak cocok → `flag`+catatan; selain itu `done` tetap `done`, lainnya `draft`. Mengembalikan `{ applied, flagged, fixed, unknown[], unreadable[], canUndo }`. Satu-satunya cara melihat apa yang berubah adalah membandingkan sendiri; tidak ada pratinjau. Penulisan undo: di F1 dipindah ke tabel `history`.
- `exportBatch(store, pid, { fmt, from, count, onlyStatus='todo', fid/folder/fids, tagless, stripAllTags, promptLang, customPrompt })` → `{ text, rawText, count, firstGid, lastGid }`, memilih entri berdasarkan `gid ≥ from` dan status; tidak mencatat apa pun.
- `repackFile` (F4) mengembalikan `{ name, path, bytes, translated, total, log, verify: { ok, errors, warnings }, fixedTags, quoteConverted, warnings }`; satu pemanggilan = satu file; pemanggil UI lama menumpuk hasil di array lalu `zip(out)` atau `packByTargetId(target, entries)`.
- `packByTargetId(id, entries[{path, bytes}], opts)` → `{ target, bytes (Uint8Array utuh), defaultName }`. Target yang ada: `xp3` (`patch.xp3`, `compress`, `compressIndex`) dan target PFS (lihat `ARCHIVE_PACK_TARGETS`). `packXp3(entries, { compress, compressIndex })` dan `packPfs(entries, { version })` menerima semua entri sekaligus.
- `core/zip.js`: `createZipWriter()`, `zip(files)`, `zipBlob(files)` (STORE); pembaca `readZip` ada sejak F1.
- UI lama: tombol "Repack (.zip)" dan "Repack & Pack" memuat hasil semua file ke array di memori lalu unduh.
- Tabel F1: `history`, `batches`, `orphans` ada (skema v3); `batches` belum dipakai.
- Browser desktop Chrome/Edge punya File System Access (`showDirectoryPicker`); Android Chrome ≥ 132 punya juga dengan batasan folder (lihat keputusan S1). `adb` hanya tersedia nanti di aplikasi Windows.

## Aturan khusus fase ini

- Setiap penulisan massal ke entri memakai `store.batch` + item `history` (F1). Tidak ada cara baru untuk menimpa terjemahan tanpa pratinjau di UI.
- Build **tidak boleh** menulis file yang gagal verifikasi ke keluaran kecuali pengguna mengizinkan eksplisit; file itu dilaporkan.
- Keluaran folder tidak pernah menghapus berkas pengguna dan tidak pernah menulis di luar folder yang dipilih; nama jalur disanitasi (tanpa `..`, tanpa jalur absolut, pemisah dinormalkan, tabrakan huruf besar-kecil dideteksi).
- Skema v4 hanya aditif (tabel `builds`, `buildruns`); migrasi diuji seperti F1.
- Teks UI Indonesia lewat `ui/strings.js`; `data-testid` stabil untuk semua kontrol baru.

## Butir

### F5-A — Inti Batch AI: rencana, pratinjau, pelacakan

1. Pecah `applyBatch` menjadi tiga langkah murni/terpisah tanpa mengubah perilaku akhir: `parseBatchReply(text)` (membungkus `parseBatchUnified`), `planBatchApply(store, pid, parsed, { autofix })` → rencana per entri `{ id, gid, fid, before: {tgt, tgtName, status}, after: {...}, flags: ['overwrite','tagfix','flag','narration'] }` plus `unknown[]`, `unreadable[]`, dan `commitBatchPlan(store, pid, plan, { label })` (satu `store.batch` + item `history` dari F1). `applyBatch` lama tetap ada dan sekarang `plan + commit` (hasil identik; tes lama hijau).
2. Pencarian entri per `gid` tanpa memuat semua entri: tambah di adapter `store.entriesByGids(pid, gids)` memakai indeks `pid_gid` (kedua adapter; tes dua adapter). `planBatchApply` memakainya.
3. `previewBatch(store, pid, text, opts)` → ringkasan `{ total, wouldApply, overwrites, tagFixed, flagged, unknown, unreadable, samples }` dan rencana lengkap untuk UI; tidak menulis.
4. Pelacak: `recordBatchExport(store, pid, { gidFrom, gidTo, count, scope, status, promptLang, fmt, textHash })` menulis record `batches` `{ id, pid, ts, gidFrom, gidTo, count, status: 'exported', textHash, appliedAt: null }`; `exportBatch` memakai ini bila `opts.record !== false`. Saat apply: cocokkan balasan dengan batch terbuka (rentang gid yang tercakup balasan) → set `status: 'applied' | 'partial'`, `appliedAt`, `replyHash`, `applyReport`. API: `listBatches(store, pid)`, `nextBatchRange(store, pid, { count, scope })` (rentang `todo` berikutnya).
4b. Tanda baca (dari F3-I): `planBatchApply` menerima opsi `punct` (bawaan aktif) dan memanggil `normalizePunctuation` (`core/services/punctuation.js`, aturan bawaan) pada tiap terjemahan balasan AI; entri yang berubah karenanya mendapat `flags: ['punct']`, dan pratinjau diff menampilkannya. `applyBatch` lama meneruskan `punct: false` agar hasilnya tetap identik dengan tes lama.
5. Deteksi penerapan ulang: `replyHash` (SHA-256 atas balasan setelah `stripPromptHeader` dan normalisasi spasi) yang sudah ada → `previewBatch` mengembalikan `alreadyApplied: { batchId, appliedAt }`; baris yang hasil akhirnya identik dengan keadaan sekarang ditandai `unchanged`.
6. Tes (`tests/batch-track.mjs`, masuk `npm test`): `applyBatch` lama vs `plan+commit` memberi hasil identik pada fixture (hash entri, statistik); pratinjau tidak menulis; penimpaan terjemahan ditandai `overwrite`; penerapan ganda terdeteksi; kegagalan komit (toko pembungkus) tidak mengubah apa pun; `entriesByGids` benar pada kedua adapter; undo mengembalikan seluruh batch.

Commit: `refactor: split applyBatch into plan and commit`, `feat: batch preview and tracker`, `feat: entriesByGids store method`.

### F5-B — Layar Batch AI

1. `#/batch` (ganti layar lama): panel kiri **Ekspor** — scope (dari Tree), status, jumlah baris (default `p.settings.batchSize`), mulai dari (`gid` atau "berikutnya"), bahasa prompt, sertakan glosarium, mode tag (tanpa tag/semua), tombol "Buat & salin", ringkasan token kasar (karakter/4, ditandai perkiraan). Panel kanan **Balasan**: area tempel, tombol "Pratinjau".
2. **Pratinjau diff**: daftar virtual (komponen F2) dengan filter (Berubah, Menimpa terjemahan, Tag diperbaiki, Flag, Tidak dikenal, Tidak terbaca); tiap baris menampilkan JP, TL lama → TL baru dengan diff kata, status baru, dan kotak centang; baris yang di-uncheck dikecualikan dari penerapan (`excludeIds`). Peringatan jelas bila `alreadyApplied`. Tombol "Terapkan N baris" → `commitBatchPlan`; hasil + tombol "Urungkan" (label dari riwayat F1); "Batch berikutnya" mengisi rentang berikutnya.
3. **Daftar batch**: tabel `batches` (rentang gid, jumlah, status, waktu) dengan aksi "Ekspor ulang rentang ini" dan "Lihat balasan" (bila `applyReport` ada). Tampilkan juga riwayat undo proyek (daftar `listHistory`) dengan tombol Urungkan untuk yang terbaru.
4. Ekspor QC (`exportQcBatch`) tetap dijangkau dari layar Cek (F3); di layar ini hanya tautan.
5. Tes Playwright: alur ekspor → balasan palsu → pratinjau menampilkan diff yang benar → uncheck satu baris → terapkan → baris itu tak berubah → urungkan; penerapan ganda menampilkan peringatan; proyek 5.000 baris: pratinjau 500 baris responsif (UI tidak membeku > 200 ms).

Commit: `feat: batch AI screen with diff preview and tracking`.

### F5-C — Inti Build: preflight, cache, riwayat build (skema v4)

1. Skema v4 (aditif): tabel `builds` (id = `fid`, indeks `pid`; `{ id, pid, key, bytes, size, ts, verifyOk }`) dan `buildruns` (indeks `pid`; riwayat). Migrasi + tes v3→v4 seperti F1; tambahkan ke `deleteProject`/`removeFile`/`removeAllFiles`.
2. `core/build/key.js`: `buildKey(store, fid, settings)` = SHA-256 atas (a) `f.srcHash` (F4-F), (b) hash kanonik entri file itu yang bertranslasi `(idx, tgt, tgtName)` setelah urut `idx`, (c) tanda tangan pengaturan yang memengaruhi keluaran: profil wrap efektif, `wrapSep`, `wrapSepCustom`, `textOut`, `quoteMode`, `scnLang`/`astLang`, hash glosarium, `PARSER_REV`, versi aplikasi (`VERSION`). Tes: mengubah satu terjemahan, satu opsi wrap, atau satu entri glosarium mengubah kunci; mengubah status tanpa mengubah teks tidak.
3. `core/build/repack.js`: `repackFileCached(store, fid, opts)` → memakai `builds` bila kunci cocok (kembalikan `{ ...hasil, fromCache: true }` tanpa memanggil engine), kalau tidak memanggil `repackFile` dan menyimpan hasil bila `verify.ok`. Batas ukuran cache (default 256 MB total per proyek, buang yang tertua) dan fungsi `clearBuildCache(store, pid)`.
4. `core/build/preflight.js`: `runPreflight(store, pid, { fids, target, onProgress, signal })` → `{ blocking: [], warnings: [], info: [] }` dengan item `{ code, title, count, samples (maks 10 dengan gid/file), fixable, action }`:
   - **blocking** (bisa di-override per kode): isu QC `BLOCKING_TYPES` (`qcRun` dengan `kind`); entri `flag` dengan alasan tag; tujuan tidak tersedia; tabrakan jalur keluaran (huruf besar-kecil); tidak ada file terjemahan.
   - **warnings**: baris `todo` (persentase per file); `flag` lain; yatim (`orphans`) dan `srcWas` belum ditinjau; overflow wrap (`analyzeWrap` dengan profil efektif per file: jumlah baris lebih lebar/lebih banyak dari `maxLines`); sumber Shift-JIS dengan `textOut` auto (peringatan D5); file `scn` dengan strategi cadangan; cache tidak cocok (info jumlah file yang akan di-repack ulang).
   - **info**: ringkasan file/baris/ukuran perkiraan, jumlah dari cache vs repack ulang.
5. Riwayat: `recordBuildRun(store, pid, summary)` dan `listBuildRuns`; ringkasan memuat tujuan, jumlah file (dari cache/repack ulang/gagal/dilewati), ukuran, peringatan, durasi, hasil baca-ulang.
6. Tes (`tests/build-core.mjs`): cache menghasilkan byte identik dengan repack langsung; hit/miss sesuai perubahan; file yang gagal verifikasi tidak masuk cache; preflight pada fixture melaporkan tiap kode yang disuntikkan; pembatalan menghentikan preflight; migrasi v4.

Commit: `feat: build cache and schema v4`, `feat: build preflight`.

### F5-D1 — OutputSink: ZIP dan folder (streaming, aman)

1. `core/output/sink.js`: kontrak. Dua bentuk: **sink koleksi** (`begin(meta)`, `writeFile(path, bytes|Blob, info)`, `finish() → report`, `abort()`) untuk ZIP dan folder; **sink arsip tunggal** (`begin({ name })`, `write(chunk)`, `seekWrite(pos, chunk)?`, `finish()`, `abort()`) untuk `patch.xp3`/PFS. Setiap sink punya `id`, `label`, `available() → { ok, reason }`.
2. Sink ZIP: menulis ke `Blob` bagian demi bagian (tanpa menahan semua byte sebagai satu `Uint8Array` besar); entri STORE (teks boleh `deflate` bila tersedia); hasil `Blob` + nama berkas. Unduhan lewat `download`.
3. Sink Folder (File System Access): `showDirectoryPicker({ mode: 'readwrite' })`; tulis per file lewat `createWritable()`; sebelum menimpa berkas yang sudah ada, salin berkas lama ke `<folder>/_vien_backup/<yyyymmdd-hhmmss>/<jalur>` (sekali per build, hanya berkas yang akan ditimpa); tulis `vien-build.json` (daftar berkas, hash baru, hash lama, waktu, versi VIEN); **tidak pernah menghapus** berkas; sanitasi jalur; deteksi tabrakan; setelah menulis, baca ulang dan bandingkan ukuran/hash (SHA-256 untuk ≤ 64 MB, ukuran + 8 MB awal/akhir untuk lebih besar). Fungsi `restoreFolderBackup(handle, timestamp)` mengembalikan berkas lama dari cadangan. Penyimpanan handle di tabel `handles` yang ada, dengan `queryPermission/requestPermission`.
4. Sink `adb` hanya sebagai antarmuka: `available()` mengembalikan `{ ok: false, reason: 'Tersedia di aplikasi Windows' }` dan implementasi menyusul di fase Tauri. Jangan menulis kode `adb`.
5. Tes (`tests/output.mjs`): kontrak sink dijalankan pada sink ZIP dan sink Folder dengan **direktori palsu di memori** (implementasi `FileSystemDirectoryHandle` minimal untuk tes): urutan penulisan, cadangan berkas lama, tidak ada penghapusan, sanitasi jalur (`../x`, `C:\x`, `a//b`, nama bertabrakan huruf besar-kecil ditolak), `abort()` tidak meninggalkan berkas separuh (swap), pembacaan ulang mendeteksi korupsi yang disuntikkan, ZIP hasil dapat dibaca `readZip` dengan CRC benar.

Commit: `feat: output sink contract with zip and folder sinks`.

### F5-D2 — Pengemasan arsip streaming (`patch.xp3`, PFS)

1. Baca `packXp3` dan `packPfs` terlebih dahulu. Buat `packXp3ToSink(entries, sink, opts)` dan `packPfsToSink(...)` yang menerima `entries` sebagai **async iterable** `{ path, getBytes() }` (satu file dimuat sekali waktu), menulis data berurutan ke sink arsip tunggal, mengumpulkan indeks, dan menutup dengan indeks serta menambal header (XP3: offset indeks lewat `seekWrite` bila sink mendukung, atau lewat susunan bagian `Blob` bila tidak). PFS membutuhkan ukuran semua file sebelum header/indeks: gunakan dua lintasan memakai cache build (lintasan 1 menghitung ukuran, lintasan 2 menulis).
2. **Wajib byte-identik**: untuk himpunan entri yang sama, keluaran `packXp3ToSink`/`packPfsToSink` sama persis dengan `packXp3`/`packPfs` lama (tes golden: bandingkan hash). `packByTargetId` lama tetap ada dan tidak berubah (dipakai layar Arsip dan tes).
3. Sink arsip untuk: Blob (unduhan), berkas di folder (File System Access dengan `seek`), dan "Pasang ke game" (berkas arsip ditulis ke folder pilihan dengan cadangan berkas lama bernama sama).
4. Pembacaan ulang: setelah menulis `patch.xp3`, buka hasilnya dengan `inspectXp3` dan cocokkan daftar jalur, ukuran, dan hash isi (sampel + total) dengan entri yang ditulis; PFS dengan `inspectPfs`.
5. Tes (`tests/archive-stream.mjs`): byte-identik dengan packer lama untuk set acak 1–200 entri berbagai ukuran (termasuk entri kosong dan nama Jepang); puncak memori saat mengemas 300 entri × 1 MB dibandingkan packer lama (catat angka; streaming harus jelas lebih rendah); `abort` di tengah tidak meninggalkan berkas; hasil terbaca ulang oleh `inspectXp3`/`inspectPfs`.

Commit: `feat: streaming xp3 and pfs packers`.

### F5-E — Layar Build Center

1. `#/build` (ganti `ui/repack.js`): stepper **Preflight → Tujuan → Bangun → Laporan**.
   - **Preflight**: jalankan `runPreflight` (kemajuan, bisa dibatalkan); kartu blocking/warnings/info; tiap item bisa diklik untuk membuka daftar contoh dan tautan ke Editor/Cek; item `fixable` punya tombol perbaiki (tag → `qcFixTags`, engine_unsafe → `qcFixUnsafe`). Blocking bisa di-override per kode dengan kotak centang "Saya paham" dan alasan.
   - **Tujuan**: pilihan sink — ZIP; Folder biasa; Pasang ke game (folder game + penjelasan cadangan `_vien_backup`); `patch.xp3` dan PFS (preset dari `ARCHIVE_PACK_TARGETS`; hasil diunduh atau ditulis ke folder pilihan); `adb` tampil nonaktif dengan alasan. Opsi: hanya file terjemahan, hanya yang berubah sejak build terakhir (untuk sink folder), verifikasi hasil (default aktif), izinkan file gagal verifikasi (default mati).
   - **Bangun**: progres per file (dari cache / repack / gagal), pembatalan, ringkasan langsung; file gagal verifikasi tidak ditulis dan masuk laporan.
   - **Laporan**: ringkasan (file, baris, ukuran, durasi), daftar peringatan per file (`fixedTags`, `quoteConverted`, warnings engine), hasil baca-ulang (✓/✗), tombol "Salin laporan", "Buka Log file" (log engine yang ada), dan untuk sink folder tombol "Kembalikan cadangan". Riwayat build (`listBuildRuns`) di tab sendiri.
2. Tabel per file dengan lencana status (kesehatan impor, status export, cache, verifikasi) dan aksi "Repack file ini" (unduh satu file) seperti layar lama.
3. Hapus `ui/repack.js` dan kelas CSS lama yang tak dipakai; pertahankan semua `data-testid` yang dipakai smoke (perbarui bila alurnya berubah).
4. Tes Playwright: build ZIP penuh dan baca ulang; build `patch.xp3` lalu `inspectXp3` di halaman cocok dengan entri; blocking menghentikan tombol Bangun hingga di-override; build kedua tanpa perubahan memakai cache (laporan: 0 file direpack); sink folder dengan direktori palsu (rute uji) membuat cadangan berkas lama.

Commit: `feat: build center screen`, `refactor: remove legacy repack screen`.

### F5-F — Gerbang memori/performa dan rilis

1. `tests/perf-build.mjs` (`npm run perf:build`, bukan `npm test`): proyek sintetis 3.000 file (campuran `.ks`/`.txt`/`.ast`, beberapa `.scn` sintetis) dengan terjemahan penuh; build ke ZIP dan ke `patch.xp3` via sink; ukur puncak `arrayBuffers`/`rss` (`--expose-gc`) dan bandingkan dengan jalur lama (`repackFile` semua → `zip(out)`/`packByTargetId`); build kedua dari cache. Tetapkan batas lulus dari angka **terukur** (catat); streaming harus jelas lebih rendah daripada jalur lama dan tidak tumbuh linear dengan jumlah file.
2. axe: nol pelanggaran `serious`/`critical` di Batch, Build (terang/gelap).
3. Perbarui smoke penuh: impor → terjemah → Cek → Batch (diff) → Build ZIP → baca ulang.
4. Naikkan versi ke 3.7.0 (`core/version.js`, `package.json`, `npm run gen:shell`); perbarui README (Batch AI, Build Center, OutputSink).

Commit: `test: build memory and cache gates`, `chore: release 3.7.0`.

## Selesai bila (gerbang fase)

- Batch yang sama diterapkan dua kali memunculkan peringatan; pratinjau tidak menulis; penerapan bisa diurungkan seluruhnya.
- Build ulang tanpa perubahan memakai cache (nol file direpack; ditunjukkan di laporan dan tes).
- Build 3.000 file tidak menahan semua byte di memori: puncak terukur jelas di bawah jalur lama dan tidak tumbuh linear (angka dicatat).
- `patch.xp3` hasil build terbaca ulang oleh `inspectXp3` dengan daftar dan hash yang sama; byte-identik dengan packer lama untuk himpunan yang sama.
- Keluaran folder membuat cadangan berkas lama, tidak menghapus apa pun, dan menolak jalur berbahaya.
- Semua tes lama (golden, snapshot F4, referensi) hijau.

## Jangan sentuh

`core/engines/*`, `core/wrap.js`, `core/lint.js` (hanya dipakai), `core/archives/*` selain penambahan fungsi `...ToSink` (jangan mengubah `packXp3`/`packPfs`/`packByTargetId`), `core/qc.js`, `core/backup.js`, layar F3 (Editor/Cek/Kamus), `ui/archive.js` dan `ui/extract.js` (selain `data-testid`).

## Laporan akhir

Format di `CLAUDE.md`. Tambahkan: angka `perf:build` (puncak memori streaming vs lama, 3.000 file; waktu build dingin vs cache), jumlah tes baru, dan daftar keterbatasan sink (mis. Android bergantung S1, `adb` ditunda).

## Rencana rilis

Setelah semua butir digabung dan CI hijau, pemilik membuat tag `v3.7.0`. Jangan membuat tag.
