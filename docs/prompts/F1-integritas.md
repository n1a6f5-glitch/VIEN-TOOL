# F1 — Integritas data dan penyimpanan

Cabang: `fase-1-integritas` · Rilis: 3.3.0 · Ukuran: M · Enam butir (A–F), satu sesi per butir, urut.

Syarat mulai: F0 sudah di `main` dan dirilis (3.2.8). Cek `core/version.js` dan `tests/ui-contract.mjs` ada.

## Tujuan

Pastikan terjemahan tidak bisa hilang atau menempel ke baris yang salah: operasi tulis besar jadi atomik, re-import memakai pencocokan bertingkat dengan laporan, undo menjadi tumpukan bertingkat di tabel sendiri, backup berbentuk ZIP yang tidak menumpuk seluruh proyek di memori, dan ada snapshot otomatis sebelum operasi massal.

Perilaku engine dan format baris tidak berubah. UI hanya menyentuh hal minimal yang dibutuhkan (lihat tiap butir); desain ulang UI ada di F2.

## Baca dulu

- `CLAUDE.md`, `docs/PLAN.md` bagian 3 (D1–D4), bagian 8 butir 5, bagian 11 (Fase 1).
- `core/db.js` (seluruhnya, ±230 baris), `core/backup.js`, `core/zip.js`.
- `core/project.js`: `putEntriesChunked` (171), `touch` (214), `recount` (221), `ensureMigrated` (271), `getFileBlob` (286), `addFile` (295), `updateFileSource` (347), `removeAllFiles`, `removeFile`, `deleteProject`, `importFolderBatch` (868; panggilan `updateFileSource` di ±957), `setTranslation` (592), `applyBatch` (707; `lastUndo` ditulis di ±746), `qcFixTags` (1054), `undoApply` (1149), `replaceInTranslations` (1253), `renameSpeakerGlobally`, `reparseStoredFiles` (1333).
- `ui/batch.js` (pembacaan `ctx.proj.lastUndo`, baris ±131, ±202, ±217), `ui/extract.js` (±132 reparse, ±154 hapus semua, ±201 hapus file), `ui/modal.js` (backup/restore dari F0), `ui/dom.js` (`download`).
- `tests/project.mjs` (pola tes dan `assertCountersMatch`), `tests/zip.mjs`.

## Fakta yang sudah diverifikasi

- Tabel IndexedDB (DB_VERSION 2): `projects(id)`, `files(id; idx pid)`, `blobs(id; idx pid)`, `entries(id; idx pid, fid; indeks gabungan pid_gid, fid_gid, pid_status_gid)`, `handles(id)`. Tidak ada transaksi lintas tabel; setiap panggilan adapter membuka transaksi sendiri. `deleteWhere` memecah per 2000 kunci dan tidak atomik.
- Adapter `createMemoryStore()` dan `createIdbStore(name)` punya API sama: `get put putMany delete all where deleteWhere queryEntries`. App memakai `createStore('vien')`.
- Bentuk record entri: `{ id, pid, fid, idx, gid, name, src, tgt, tgtName, status: 'todo'|'draft'|'done'|'flag', kind, note? }`. File: `{ id, pid, name, path, size, kind, meta, order, entryCount, stats, logStatus, importLog }`. Blob: `{ id (= fid), pid, bytes, tagStore }`. Proyek: `{ id, name, settings, glossary, stats, nextGid, nextOrder, schemaVersion, lastUndo?, updatedAt, ... }`. Ada dua konsep versi berbeda: `DB_VERSION` (skema IndexedDB) dan `SCHEMA_VERSION` (bentuk record proyek, ditangani `ensureMigrated`).
- Logika `updateFileSource` sekarang: parse → bangun `byIdx` dan `bySrc` (kunci `name\0src`, hanya entri lama yang punya `tgt`) → untuk tiap baris baru: cocok dengan idx; bila sumber beda coba `bySrc`; bila masih tidak ada dan entri idx-cocok tidak punya `tgt` → tanpa cocok; **bila entri idx-cocok punya `tgt` tetapi sumber beda, terjemahan lama tetap menempel (bug D2)**. Status: `done` tetap `done`, selain itu (termasuk `flag`) jadi `draft`; bila `checkTags` gagal → `flag` + catatan. `gid` dipakai ulang per posisi (`oldEntries[i].gid`), sisanya `p.nextGid++`. Terakhir: `deleteWhere('entries','fid')`, `put('blobs')`, `put('files')`, `putEntriesChunked` — **empat tulisan terpisah (bug D1)**. Cabang `astLangChanged` dan `initialTranslations` harus tetap berperilaku sama.
- `lastUndo` hidup di record proyek dan dibagi dua penulis: Apply batch AI (`applyBatch`, ±746) dan `replaceInTranslations` (1301); `qcFixTags` dan `renameSpeakerGlobally` tidak punya undo. `undoApply` memakai `p.lastUndo.items` (`{id,tgt,tgtName,status,note}`), mengembalikan jumlah baris, lalu menghapus `lastUndo`. `removeAllFiles` dan `importProject` menghapus `lastUndo`.
- `backup.js` sekarang: satu JSON `{format:'vien-tool-backup', version:2, project, files:[{...meta, bytes: base64, tagStore}], entries}` (gzip bila ada `CompressionStream`); `importProject` mengganti id (proyek, file, entri), menambahkan " (pulih)" bila id proyek sudah ada, lalu `recount`.
- `core/zip.js` hanya punya penulis (STORE) dan `crc32`; belum ada pembaca ZIP.
- Untuk menguji adapter IndexedDB di Node, tambahkan devDependency `fake-indexeddb` (sudah disetujui).

## Aturan khusus fase ini

- Transaksi IndexedDB tidak boleh menunggu promise di luar IndexedDB (transaksi otomatis selesai). Karena itu API atomik berbentuk **daftar operasi** yang dijalankan dalam satu transaksi, bukan callback bebas.
- Jangan mengubah isi `entries.src` untuk entri yang tidak berubah. Jangan mengubah nilai `gid` yang sudah ada kecuali lewat aturan posisi yang sudah ada.
- Setiap butir menambah tes yang gagal sebelum perbaikan; jalankan keduanya (adapter memori dan adapter IndexedDB lewat `fake-indexeddb`) untuk perilaku yang bergantung pada penyimpanan.
- String UI baru ditulis dalam bahasa Indonesia.

## Butir

### F1-A — API atomik di adapter penyimpanan

1. Tambah `store.batch(ops)` di `createMemoryStore` dan `createIdbStore`. `ops` berisi objek `{ op: 'put', table, rec }`, `{ op: 'putMany', table, recs }`, `{ op: 'delete', table, id }`, `{ op: 'deleteWhere', table, field, value }`. Semua dijalankan dalam **satu transaksi** pada gabungan tabel yang disebut; semuanya berhasil atau tidak ada yang berubah. Mengembalikan array hasil per operasi (`deleteWhere` → jumlah terhapus).
   - IndexedDB: satu `db.transaction([...tables], 'readwrite')`; `deleteWhere` memakai `index(field).getAllKeys(IDBKeyRange.only(value))` lalu `delete` per kunci di dalam transaksi yang sama, disambung lewat callback `onsuccess` (bukan `await` di luar transaksi). Error apa pun → `tx.abort()` dan tolak promise.
   - Memori: salin Map tabel yang disentuh, terapkan ke salinan, ganti saat semua sukses. Klon nilai dengan `structuredClone` seperti metode lain.
2. Perluas tes penyimpanan: buat `tests/store.mjs` (masuk `npm test`) yang menjalankan rangkaian yang sama pada kedua adapter (`fake-indexeddb/auto` untuk IDB): operasi dasar, `queryEntries`, `deleteWhere`, dan **injeksi kegagalan**: batch berisi beberapa operasi sah diikuti `put` dengan record berisi fungsi (menyebabkan `DataCloneError`) → seluruh batch harus tidak berefek (periksa semua tabel).
3. Dokumentasikan kontrak singkat di komentar kepala `core/db.js`.

Commit: `feat: atomic batch operations in store adapters`, `test: store contract tests for both adapters`.

### F1-B — Pembaca ZIP dan backup v3

1. `core/zip.js`: tambah `readZip(source)` dengan `source` berupa `Uint8Array` atau `Blob`/`File` (baca lewat `slice().arrayBuffer()` supaya berkas besar tidak dimuat utuh). Kembalikan `{ names, has(name), size(name), read(name) → Promise<Uint8Array>, readText(name) }`. Dukung metode 0 (STORE) dan 8 (DEFLATE lewat `DecompressionStream('deflate-raw')`); verifikasi CRC32 (`crc32` yang ada); nama UTF-8 (flag bit 11); tolak ZIP64 dan enkripsi dengan pesan jelas; tolak nama berawalan `/` atau mengandung `..` (zip-slip). Tambahkan pilihan penulis `deflate: true` per berkas teks (`deflate-raw` via `CompressionStream`) bila tersedia; default STORE untuk blob.
2. `core/backup.js` format **v3**: ZIP berisi `manifest.json` (`{ format:'vien-tool-backup', version:3, app: VERSION, exportedAt, counts:{files,entries,orphans} }`), `project.json` (tanpa `lastUndo`), `files.json` (metadata file + `tagStore`, tanpa byte), `blobs/<fid>.bin` (byte asli, satu per file), `entries.ndjson` (satu entri per baris), `orphans.ndjson` (kosong sampai F1-D). Penulisan satu blob sekali waktu; hasil berupa `Blob` (bukan satu `Uint8Array` raksasa). `exportProject(store, pid, opts)` sekarang mengembalikan `Blob` v3; `exportProjectLegacy` (JSON/gzip lama) dipertahankan hanya untuk tes dan tidak dipakai UI.
3. `importProject(store, input)` menerima `Uint8Array | Blob`: deteksi magic `PK\x03\x04` → v3; gzip `1f 8b` → lama; selain itu JSON lama. Tetap menerima format lama `vien-tool-backup` v2, `kopipe-backup`, `kopipe-legacy-backup`. Penulisan: buat `pid` baru, tulis blob/file/entri dengan id baru, **tulis record proyek paling akhir** (proyek baru baru terlihat setelah lengkap); bila gagal di tengah, hapus semua baris dengan `pid` itu (`deleteWhere`) dan lempar ulang error. Pertahankan perilaku " (pulih)" dan `recount`.
4. Perbarui `core/services/workspace.js` (F0): `backupProject` mengembalikan `{ filename: 'vien-<slug>-<yyyymmdd-hhmm>.vien.zip', blob, mime: 'application/zip' }`; `restoreProject` menerima `File`/`Blob`. Sesuaikan `ui/modal.js` (`download` di `ui/dom.js` sudah menerima `Blob`) dan `accept` input restore menjadi `.zip,.vien,.json,.gz,.kopipe`.
5. Skrip ukur `tests/perf-backup.mjs` (`npm run perf:backup`, **tidak** masuk `npm test`): bangun proyek sintetis ±200 MB (mis. 40 blob × 5 MB acak + 200 ribu entri), backup lalu restore ke toko memori, lapor puncak `process.memoryUsage()` (jalankan dengan `--expose-gc`, ukur setelah `gc()`); tetapkan batas lulus di skrip berdasarkan angka yang **diukur** (catat angkanya di komentar dan di laporan), bukan tebakan. Bila angka hasil ukur lebih dari ±1,5× ukuran keluaran, jangan lulus: cari tahu penyebabnya.

Tes yang ditambah (`tests/backup.mjs`, masuk `npm test`):

- `readZip` ↔ penulis: round-trip beberapa berkas termasuk nama Jepang; berkas DEFLATE yang dibuat dengan `zlib.deflateRawSync` secara manual; CRC rusak ditolak; nama `../x` ditolak.
- Backup v3 → restore pada kedua adapter: jumlah file/entri sama; hash kanonik entri identik (`gid, idx, name, src, tgt, tgtName, status, kind, note` diurut `gid`); byte blob identik; `tagStore` identik; restore tidak mengubah proyek asli.
- Kompatibilitas: berkas JSON v2 dan gzip dan `kopipe-backup` hasil `exportProjectLegacy` tetap bisa direstore; sampah ditolak dengan pesan "Bukan file backup VIEN TOOL yang valid".
- Injeksi kegagalan di tengah restore (toko pembungkus yang melempar pada panggilan ke-N) → tidak ada baris yatim dengan `pid` baru dan tidak ada proyek baru.

Commit: `feat: zip reader`, `feat: backup v3 zip format with legacy import`, `test: backup round trip and failure injection`.

### F1-C — Skema v3 dan operasi tulis atomik

1. `core/db.js`: `DB_VERSION = 3`; tambah tabel `history` (indeks `pid`), `batches` (indeks `pid`), `orphans` (indeks `pid`, `fid`) di kedua adapter. Migrasi hanya aditif (tidak mengubah data lama). Tambahkan ketiganya ke `deleteProject`, `removeAllFiles`, `removeFile` (`orphans` per `fid`, `history`/`batches`/`orphans` per `pid`). Masukkan `orphans` ke backup v3.
2. Tes migrasi (`tests/migrate.mjs`, masuk `npm test`): dengan `fake-indexeddb`, buat DB `vien-test` versi 2 menggunakan definisi tabel lama (salin konstanta lama ke tes), isi proyek/file/blob/entri, lalu buka lewat `createIdbStore('vien-test')` baru: semua data lama terbaca utuh, tiga tabel baru ada, indeks lama ada.
3. Pindahkan penulisan multi-tabel ke `store.batch`:
   - `addFile`: `put blobs`, `put files`, `putMany entries`, `put projects` dalam satu batch.
   - Pembantu baru `commitEntries(store, ops)` bila perlu; `putEntriesChunked` tetap untuk operasi satu tabel yang besar, tetapi operasi yang juga mengubah statistik proyek/file memakai batch agar entri dan statistik selalu konsisten.
   - `qcFixTags`, `setTranslation`, `renameSpeakerGlobally`: entri + `files` + `projects` dalam satu batch (statistik tidak boleh lepas dari entri).
4. Tes: untuk `addFile`, `qcFixTags`, `setTranslation` — toko pembungkus yang menggagalkan `batch` → data dan statistik tidak berubah; `assertCountersMatch` lulus setelah operasi sukses.

Commit: `feat: schema v3 with history, batches, orphans tables`, `refactor: write entries and stats in one atomic batch`.

### F1-D — Re-import transaksional dengan pencocokan bertingkat

1. Modul baru `core/match.js` (fungsi murni, tanpa penyimpanan): 
   - `normalizeForMatch(s)`: NFKC, hapus `<T#>`/`<BR>`, hapus spasi dan tanda baca, huruf kecil.
   - `matchEntries(oldEntries, newLines)` dengan `newLines = [{ idx, name, src }]`; setiap entri lama dipakai **paling banyak sekali**, tingkat berurutan, tingkat awal mengklaim lebih dulu:
     1. `exact`: `idx` sama dan `src` sama (nama boleh beda; nama baru dipakai).
     2. `moved`: `name` + `src` sama, `idx` beda; bila ada beberapa kandidat pilih yang posisinya terdekat.
     3. `normalized`: `normalizeForMatch(src)` sama (kandidat unik atau terdekat).
     4. `similar`: `idx` sama, koefisien Dice atas bigram karakter ≥ 0.8 (hanya pasangan idx sama; jangan O(n²)).
   - Mengembalikan `{ pairs: [{ newIndex, old, tier }], unmatchedOld: [...] }`.
2. Tulis ulang `updateFileSource` memakai `matchEntries`, sambil mempertahankan perilaku lain (`astLangChanged`, `initialTranslations`, reuse `gid` per posisi, `kind` via `detectEntryKind`, log). Aturan hasil:
   - `exact`/`moved`/`normalized`: terjemahan dan **status lama dipertahankan persis** (termasuk `flag` dan `note`); bila `checkTags(src_baru, tgt)` gagal → `flag` + catatan `tag <T#> tidak cocok`. `id` entri lama dipakai ulang (agar riwayat undo tetap valid).
   - `similar`: terjemahan dipertahankan, status `flag`, `note: 'sumber berubah, periksa ulang'`, simpan `srcWas` = sumber lama pada record entri (akan dipakai UI di F3; hapus `srcWas` di `setTranslation` ketika status menjadi `done`).
   - Entri lama bertranslasi yang tidak cocok sama sekali → baris di tabel `orphans`: `{ id, pid, fid, ts, gid, idx, name, src, tgt, tgtName, status, reason: 'unmatched' }`. Entri baru tanpa pasangan: `todo` (atau `initialTranslations` bila ada).
   - Semua perubahan (hapus entri lama, blob baru, file, entri baru, orphans baru, statistik proyek) dalam **satu `store.batch`**; hitung semuanya dulu di memori. Bila batch gagal, tidak ada yang berubah.
3. Kembalikan `{ file, count, kept, skipped, log, report }`. `report` = `{ total, kept, moved, normalized, flagged, orphaned, added, removed, samples }` dengan `samples` per kategori maksimal 20 `{ idx, src(60 huruf), tgt(60 huruf) }`. Tambah `previewFileSource(store, fid, bytes, opts)` yang menghitung `report` yang sama tanpa menulis apa pun.
4. API orphan di `core/project.js`: `listOrphans(store, pid, { fid })`, `reattachOrphan(store, orphanId, entryId)` (isi `tgt/tgtName`, status `draft`, hapus orphan, perbarui statistik, satu batch), `discardOrphans(store, pid, { fid, ids })`.
5. Panggilan: `importFolderBatch` (±957) dan `reparseStoredFiles` memakai laporan baru; kembalikan jumlah `orphaned` dan `flagged` di ringkasannya. UI minimal: di `ui/extract.js` (±132), `ui/extract.js` dan `ui/repack.js` tempat ringkasan impor ditampilkan, tambahkan satu baris log dan toast seperti "N baris dipertahankan, M dipindah, K perlu dicek, J yatim". Jangan membuat dialog baru.

Tes yang ditambah (`tests/match.mjs` dan di `tests/project.mjs`):

- Tabel kasus `matchEntries` untuk setiap tingkat, termasuk pemakaian sekali dan prioritas tingkat.
- Re-import dengan baris disisipkan di awal: terjemahan ikut baris yang benar (tidak bergeser).
- Sumber berubah sedikit pada idx sama → terjemahan tetap, `flag`, `srcWas` terisi; sumber berubah total → orphan dan baris baru `todo` (tidak ada terjemahan menempel — ini kebalikan perilaku lama).
- Status `flag` dan `note` pada kecocokan `exact` tidak berubah; `done` tetap `done`.
- Re-import byte yang sama: `id` dan `gid` entri tidak berubah, nol orphan, laporan semua `kept`.
- Kegagalan: toko pembungkus yang menggagalkan `batch` → `entries`, `blobs`, `files`, `projects` identik dengan sebelumnya (bandingkan hash kanonik).
- `assertCountersMatch` setelah semua skenario di atas; `previewFileSource` tidak menulis (bandingkan hash).
- Cabang `astLangChanged` dan `initialTranslations` memberi hasil sama dengan sebelum perubahan (gunakan tes yang sudah ada di `tests/project.mjs`; jangan melemahkannya).

Commit: `feat: tiered entry matching`, `fix: transactional file re-import with orphan tracking`, `feat: orphan API`.

### F1-E — Riwayat undo bertingkat

1. Tabel `history`: record `{ id, pid, ts, kind: 'replace'|'batch'|'fixtags'|'speaker'|'orphan', label, items: [{ id, tgt, tgtName, status, note }] }`. Maksimum 20 per proyek (hapus yang tertua dalam batch yang sama dengan penulisan baru).
2. Ubah penulis lama: `applyBatch` (±746) dan `replaceInTranslations` menulis entri + statistik + satu item `history` dalam **satu** `store.batch`; tambahkan riwayat juga untuk `qcFixTags` dan `renameSpeakerGlobally` (kini bisa diurungkan). `label` singkat dan terbaca ("Ganti 'x' → 'y' (12 baris)", "Apply batch (80 baris)", "Fix tags (5 baris)").
3. API: `listHistory(store, pid)` (terbaru dulu, tanpa `items`), `canUndo(store, pid)` → `{ id, label, count } | null`, `undoApply(store, pid)` mengurungkan **item terbaru saja** (tumpukan), mengembalikan jumlah baris yang dipulihkan seperti sekarang, memperbarui statistik dengan `applyStatDelta`, dan menghapus item itu dalam satu batch. Entri yang sudah tidak ada dilewati seperti sekarang.
4. Migrasi: bila record proyek masih punya `lastUndo`, `ensureMigrated` memindahkannya menjadi satu item `history` (kind `batch`, label "Perubahan sebelumnya") lalu menghapus field itu. `lastUndo` tidak ditulis lagi di mana pun.
5. UI minimal: ganti pembacaan `ctx.proj.lastUndo` di `ui/batch.js` (±131, ±202, ±217) dengan `P.canUndo`; teks tombol memuat label ("Urungkan: …"). Modal Find & Replace dari F0 memakai `canUndo` juga. Tidak ada layar riwayat penuh (F3/F5).
6. `removeAllFiles` menghapus `history` proyek itu.

Tes: urung bertingkat (tiga operasi → tiga kali `undoApply` mengembalikan keadaan satu per satu, statistik konsisten); batas 20; migrasi `lastUndo` lama; kegagalan di tengah penulisan tidak meninggalkan item riwayat tanpa perubahan entri (atau sebaliknya); `qcFixTags` dan `renameSpeakerGlobally` bisa diurungkan.

Commit: `feat: stacked undo history table`, `refactor: remove lastUndo from project record`.

### F1-F — Snapshot otomatis, info penyimpanan, rilis

1. `core/snapshot.js`: `createSnapshotManager(dirProvider)` di mana `dirProvider()` mengembalikan handle direktori bergaya OPFS (`getDirectoryHandle`, `getFileHandle`, `createWritable`, `removeEntry`, `entries()`), atau `null` bila tidak tersedia. Fungsi: `snapshotProject(store, pid, label)` menulis backup v3 ke `snapshots/<pid>/<yyyymmdd-hhmmss>-<slug>.vien.zip`; `listSnapshots(pid)`; `restoreSnapshot(store, pid, name)` (memakai `importProject`, nama proyek diberi akhiran "(snapshot <waktu>)"); pangkas ke 3 terbaru. Penyedia nyata: `navigator.storage.getDirectory()` bila ada. Untuk tes sediakan direktori palsu di memori.
2. Panggil snapshot otomatis (bila manajer tersedia, gagal-diam dengan log bila snapshot gagal tetapi **jangan** melanjutkan operasi destruktif bila pemilik memilih "wajib"; default: lanjut dengan peringatan) sebelum `reparseStoredFiles` dan `removeAllFiles`. Pasang manajer di `app.js` dan teruskan lewat `ctx`/opsi (jangan membuat global tersembunyi di `core/`).
3. UI minimal di modal Workspace: baris "Penyimpanan: X MB dari Y MB (persist: ya/tidak)" dari `navigator.storage.estimate()` dan `persisted()`, tombol "Minta persist" (`navigator.storage.persist()`); daftar snapshot proyek aktif dengan tombol "Pulihkan" (maksimal 3 baris). Semua bergaya sama dengan elemen modal yang ada.
4. Naikkan versi ke 3.3.0 (`core/version.js`, `package.json`; jalankan `npm run gen:shell`; tes `sw-shell` harus hijau).
5. Perbarui `README.md` bagian format backup dalam 3–5 baris.

Tes: snapshot → ubah → restore snapshot memberi data identik (hash kanonik); pangkas ke 3; snapshot dilewati dengan log bila `dirProvider` mengembalikan `null`; `reparseStoredFiles` membuat snapshot sebelum menulis (periksa urutan dengan toko pembungkus).

Commit: `feat: automatic project snapshots`, `feat: storage estimate and persist control`, `chore: release 3.3.0`.

## Selesai bila (gerbang fase)

- Tes injeksi kegagalan (error dilempar di tengah penulisan) tidak mengubah data, untuk `addFile`, `updateFileSource`, restore backup, dan operasi undo.
- Migrasi DB v2 → v3 lolos pada fixture; data lama utuh.
- Backup lalu restore menghasilkan hash kanonik entri identik, juga untuk berkas lama (JSON, gzip, `kopipe-backup`).
- Re-import dengan baris disisipkan tidak menggeser terjemahan; terjemahan tak cocok masuk `orphans`, tidak menempel ke baris lain.
- `npm run perf:backup` lulus dengan batas hasil ukur (angka dicatat); proyek sintetis ±200 MB tidak membuat puncak memori melebihi batas itu.
- `npm run lint`, `npm test`, `npm run smoke` hijau (smoke F0 diperluas: backup ZIP lalu restore lewat UI).
- Semua tes lama (golden dan referensi) tetap hijau tanpa perubahan expected output.

## Jangan sentuh

`core/engines/*`, `core/qc.js`, `core/batch.js`, `core/archives/*`, `core/engine-bridge.js`, `core/engine-worker.js`, `ui/styles.css`, tampilan di luar elemen minimal yang disebut, `manifest.json`, `icons/*`, workflow deploy (kecuali menambah `npm ci` bila perlu untuk devDependency baru).

## Laporan akhir

Format di `CLAUDE.md`. Tambahkan: angka ukur `perf:backup` (ukuran keluaran, puncak memori), jumlah tes per berkas baru, dan daftar perubahan perilaku yang terlihat pengguna (terutama: terjemahan yang dulu menempel diam-diam kini menjadi `flag`/orphan).

## Rencana rilis

Setelah keenam butir digabung dan CI hijau, pemilik membuat tag `v3.3.0`. Jangan membuat tag.
