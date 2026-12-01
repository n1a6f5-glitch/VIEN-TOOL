# F0 — Hotfix dan jaring pengaman

Cabang: `fase-0-hotfix` · Rilis: 3.2.8 · Ukuran: S · Empat butir (A–D), satu sesi per butir.

## Tujuan

Hidupkan tiga tombol yang mati (Backup, Restore, Fix All Tags), ganti Find & Replace yang berbahaya dengan versi aman milik core, lalu tutup lubang jaring pengaman supaya hal serupa tidak lolos lagi: tes kontrak UI→core, lint seluruh repo, satu sumber versi, daftar cache service worker otomatis, smoke test browser di CI, dan cek checksum binary referensi.

Tidak ada perubahan perilaku engine. Tidak ada perubahan tampilan selain yang disebut.

## Baca dulu (jangan baca yang lain)

- `CLAUDE.md`, `docs/PLAN.md` bagian 3 (Temuan teknis) dan bagian 11 (Fase 0).
- `ui/modal.js`: `openWorkspaceModal` (restore di sekitar baris 110–125, backup di sekitar 145–150) dan `openFindReplaceModal` (sekitar 186–235).
- `ui/editor.js` sekitar baris 55–75 (`fixTagsBtn`) dan pembuatan scope di baris 28–29.
- `core/backup.js` (`exportProject`, `importProject`).
- `core/project.js`: `qcFixTags` (sekitar 1054), `undoApply` (1149), `buildFindRegex` (1195), `replaceSafeSegments` (1223), `countSafeMatches` (1239), `replaceInTranslations` (1253), `listEntries` (503), `ensureMigrated`.
- `tests/project.mjs` (pola tes, pembantu `t`), `tests/psb-ref.mjs` bagian atas, `sw.js`, `eslint.config.mjs`, `package.json`, `.github/workflows/pages.yml`, `tests/smoke.mjs`.

## Fakta yang sudah diverifikasi (jangan dicari ulang)

- UI memanggil tiga fungsi yang tidak diekspor `core/project.js`: `P.backupProject` (modal.js ±147), `P.restoreProject` (modal.js ±121), `P.fixAllTags` (editor.js ±68). Pemanggil mengharapkan: `backupProject(store, pid)` → `{ filename, bytes }`; `restoreProject(store, bytes)` → `{ project, entries }` (`project.id`, `project.name`, `entries` = jumlah baris); `fixAllTags(store, pid, scope)` → jumlah entri yang diperbaiki.
- `core/backup.js` mengimpor `getFileBlob`, `recount`, `normPath` dari `project.js`. Jangan mengekspor ulang fungsi backup dari `project.js` (akan membuat siklus impor). Letakkan adaptor di modul baru `core/services/workspace.js` dan impor langsung dari UI.
- `exportProject(store, pid, { gzip })` mengembalikan `Uint8Array` (gzip jika `CompressionStream` ada). `importProject(store, bytes)` mengembalikan `pid` baru dan menerima JSON polos, gzip, serta format lama `kopipe-backup` / `kopipe-legacy-backup`.
- `qcFixTags(store, pid, ids)` sudah benar dan mengembalikan jumlah entri yang berubah; `ids` null berarti semua entri. Ia juga menurunkan `flag` → `draft` bila tag jadi valid dan memperbarui statistik lewat `applyStatDelta`.
- `replaceInTranslations(store, pid, { findText, replaceText, fid, folder, fids, targetField: 'tgt'|'speaker', regex, matchCase, preserveCase, exactMatch, translatedOnly, excludeIds })` → `{ replacedEntries, occurrences, canUndo }`. Ia menyimpan `p.lastUndo` pada record proyek; `undoApply(store, pid)` memulihkan dan menghapus `lastUndo`. `lastUndo` dipakai bersama oleh Apply batch AI, jadi setelah memanggil keduanya, ambil ulang `ctx.proj` lewat `P.ensureMigrated` agar UI melihat nilai terbaru.
- `APP_VERSION` di `project.js` (`'2.0.0'`) tidak dipakai di mana pun.
- Versi sekarang tidak sinkron: `package.json` 3.2.5; `sw.js` dan log di `app.js` 3.2.7.
- Ikon PNG (`icons/icon-192.png`, `icon-512.png`, `icon-maskable-512.png`) ada di `manifest.json` tetapi tidak di `SHELL` service worker.
- `index.html` memakai `<meta name="theme-color" content="#0b0d10">` sedangkan `manifest.json` memakai `#09090b` untuk `theme_color` dan `background_color`. Biarkan; diselesaikan di F2.
- `tests/psb-ref.mjs` menjalankan `./tests/ref/dump` (ELF Linux, 41.832 byte) kapan pun file itu ada, tanpa verifikasi; bila tidak ada, ia hanya menjalankan sisi JS (`HAVE_REF`). `.gitignore` mengecualikan `tests/ref/dump`, `psb.cpp`, `psb.hpp` (sumber pihak ketiga, lisensi tidak jelas), jadi di clone baru dan di CI binary itu tidak ada dan tes silang C++ tidak pernah jalan di CI. Binary itu ikut di zip yang dianalisis, jadi mungkin ada di folder kerja pemilik.
- Tes tidak lintas-platform (pemilik memakai Windows): `tests/psb-ref.mjs` menulis ke `/tmp/*.psb`; `tests/zip.mjs` menulis `/tmp/t.zip` dan memanggil CLI `unzip`.
- `tests/smoke.mjs` memakai selektor lama (`#view input`, `text=New Project`, `#nav button.on`) yang tidak cocok dengan UI sekarang.
- Contoh kontrak siap pakai ada di `docs/prompts/assets/ui-contract.mjs` (sudah diuji: pada kode sekarang melaporkan tepat tiga simbol hilang di atas).

## Di luar lingkup

Tampilan baru, pemindahan layar, perubahan skema DB, pembuatan backup format ZIP (itu F1), perubahan engine, perubahan `core/qc.js`, menambah fitur baru selain yang tertulis.

## Butir

### F0-A — Sambungkan tiga tombol mati + tes kontrak

1. Salin `docs/prompts/assets/ui-contract.mjs` ke `tests/ui-contract.mjs`. Jalankan: harus gagal dengan tepat tiga masalah (`fixAllTags`, `restoreProject`, `backupProject`). Ini bukti tes bekerja.
2. Buat `core/services/workspace.js`:
   - `backupProject(store, pid)` → `{ filename, bytes, mime }`. `bytes` dari `exportProject`. Deteksi gzip dari dua byte pertama (`0x1f 0x8b`). Nama berkas: `vien-<slug-nama-proyek>-<yyyymmdd-hhmm>.json.gz` (atau `.json` bila tidak gzip); slug hanya `[a-z0-9-]`, fallback `workspace`. `mime`: `application/gzip` atau `application/json`.
   - `restoreProject(store, bytes)` → `{ project, entries }` memakai `importProject`, lalu `store.get('projects', pid)` dan `entries` = `project.stats.total` bila ada, kalau tidak hitung `store.where('entries','pid',pid).length`.
3. Tambah `fixAllTags(store, pid, { fid, fids, folder } = {})` di `core/project.js` tepat di bawah `qcFixTags`: kumpulkan id entri dalam scope lewat `listEntries(store, pid, { fid, fids, folder })`, panggil `qcFixTags(store, pid, ids)`, kembalikan jumlahnya. Scope kosong berarti seluruh proyek. Ekspor.
4. Ubah `ui/modal.js`: impor `* as W from '../core/services/workspace.js'`; pakai `W.restoreProject` dan `W.backupProject`; gunakan `bk.mime` pada `download(...)`. Perluas `accept` input restore menjadi `.json,.gz,.kopipe,.vien`.
5. Ubah `ui/editor.js`: `P.fixAllTags(ctx.store, p.id, { fids })` memakai `fids` dari `resolveScopeFids(files)` yang sudah ada (kirim `undefined` bila scope = semua). Jangan mengubah teks atau gaya tombol.
6. Tambah `node tests/ui-contract.mjs` ke skrip `npm test` (paling depan) dan buat skrip `npm run contract`.

Tes yang ditambah (di `tests/project.mjs` atau berkas baru `tests/workspace.mjs` yang juga masuk `npm test`):

- Backup → restore dengan `createMemoryStore`: jumlah file, jumlah entri, dan untuk setiap entri `(gid, src, tgt, status, name)` identik; restore menghasilkan proyek baru (id beda); berlaku untuk gzip dan non-gzip.
- Restore menerima berkas dengan `format: 'kopipe-backup'` (ubah JSON hasil `exportProject` secara manual) dan menolak berkas sampah dengan pesan yang jelas.
- `fixAllTags`: proyek dengan tiga entri, dua tag rusak, satu utuh; scope satu file hanya memperbaiki file itu; mengembalikan jumlah yang benar; entri `flag` yang tag-nya jadi valid menjadi `draft`; statistik proyek dan file konsisten (pakai pembantu `assertCountersMatch` yang ada di `tests/project.mjs`).
- `ui-contract` sendiri: tes yang sengaja mengekspor nama palsu tidak perlu; cukup pastikan skrip lulus pada kode akhir.

Commit: `fix: wire backup/restore/fixAllTags to core`, `test: add UI-to-core contract test`.

### F0-B — Find & Replace aman

Ganti isi `openFindReplaceModal(files)` di `ui/modal.js` agar memakai API core. Pertahankan tanda tangan fungsi dan tempat pemanggilnya.

Kontrol: kolom Cari, kolom Ganti; kotak centang Regex, Huruf besar/kecil sama, Cocok kata utuh (`exactMatch`), Jaga huruf besar (`preserveCase`), Hanya yang sudah diterjemahkan (`translatedOnly`); pilihan target (Terjemahan / Nama speaker → `targetField`); pilihan scope: seluruh proyek atau satu file dari `files` (kirim `fid`). Label sementara boleh Inggris (UI diterjemahkan di F2).

Perilaku:

1. Ketik di kolom Cari → hitung pratinjau (debounce ±250 ms): bangun `re = P.buildFindRegex(...)` (null berarti pola tidak valid, tampilkan pesan), ambil entri scope dengan `P.listEntries`, jumlahkan `P.countSafeMatches(e.tgt, re)` untuk `tgt` (atau nama speaker bila target speaker). Tampilkan "N kemunculan di M baris". Teks di dalam `<T#>` dan `<BR>` tidak boleh ikut terhitung (itu perilaku `countSafeMatches`; jangan menulis ulang).
2. Tombol Ganti → `P.replaceInTranslations(ctx.store, ctx.proj.id, opts)`; tampilkan hasil `replacedEntries` dan `occurrences`; panggil `markQcDirty()`; ambil ulang `ctx.proj = await P.ensureMigrated(...)`; jangan menutup modal.
3. Tombol Urungkan (aktif bila `canUndo`) → `P.undoApply(ctx.store, ctx.proj.id)`; tampilkan jumlah baris yang dipulihkan; ambil ulang `ctx.proj`.
4. Tutup modal memanggil `render()` sekali bila ada perubahan.

Tes yang ditambah di `tests/project.mjs` (periksa dulu apakah sudah ada; jangan menggandakan):

- Mengganti `T1` atau `BR` atau `<T1>` dengan teks lain tidak mengubah token `<T#>`/`<BR>` di `tgt` (invarian "tag tidak pernah berubah").
- `replaceInTranslations` lalu `undoApply` mengembalikan `tgt`, `status`, dan statistik seperti semula.
- Scope `fid` hanya mengubah file itu.

Commit: `feat: safe find & replace modal using core API`.

### F0-C — Jaring pengaman: lint, versi, cache

1. **Lint seluruh repo.** Ubah `package.json`: `"lint": "eslint ."`. Perbarui `eslint.config.mjs`: tambah blok untuk `ui/**`, `app.js`, `sw.js` (global browser, `sw.js` global ServiceWorker `self`, `caches`, `clients`), `tests/**` dan `scripts/**` (global Node); abaikan `tests/ref/**`, `node_modules/**`. Boleh menambah devDependency `globals`. Aturan: `no-undef` error; `no-unused-vars` warn (jangan memperbaiki seluruh warning, hanya error). Perbaiki error `no-undef` yang muncul dengan perubahan minimal; bila ada yang menunjuk bug sungguhan, catat di laporan.
2. **Satu sumber versi.** Buat `core/version.js`: `export const VERSION = '3.2.8';`. Hapus `APP_VERSION` dari `project.js`. `app.js` memakai `VERSION` untuk baris log. `package.json` `version` diset 3.2.8 manual (dijaga tes, bukan kode). `sw.js` tidak bisa mengimpor modul, jadi diisi oleh skrip di langkah 3.
3. **Daftar SHELL otomatis.** Buat `scripts/gen-shell.mjs` (Node): memindai `index.html`, `app.js`, `manifest.json`, `core/**/*.js`, `ui/**/*.{js,css}`, `icons/*` dan menulis ulang blok di `sw.js` di antara penanda `// <GENERATED:BEGIN>` dan `// <GENERATED:END>` yang berisi `const VERSION = 'vien-v<VERSION>'` dan `const SHELL = [...]` (urut abjad, awalan `./`, ditambah `'./'`). Tambah skrip `npm run gen:shell`. Jalankan sekali dan commit hasilnya. Nama cache tetap berawalan `vien-v` (ID internal dibekukan).
4. **Tes cakupan** `tests/sw-shell.mjs` (masuk `npm test`): (a) setiap berkas yang akan dipindai ada di `SHELL` dan sebaliknya tidak ada entri `SHELL` yang berkasnya tidak ada; (b) `package.json.version === VERSION` dari `core/version.js`; (c) `sw.js` mengandung `vien-v${VERSION}`; (d) setiap ikon di `manifest.json` ada di `SHELL` kecuali yang tidak ada di disk (harus nol).
5. **Tes lintas-platform dan gerbang checksum.**
   - `tests/psb-ref.mjs`: ganti semua `/tmp/...` dengan direktori sementara dari `fs.mkdtempSync(path.join(os.tmpdir(), 'vien-'))`. Sebelum `chmod`/menjalankan `./tests/ref/dump`, hitung SHA-256 dengan `node:crypto` dan bandingkan dengan isi `tests/ref/dump.sha256`; bila `process.platform !== 'linux'`, berkas tidak ada, atau checksum beda, anggap `HAVE_REF = false` dan cetak sekali `SKIP C++ cross-check (alasan)`. Sisi JS tetap berjalan penuh.
   - Buat `tests/ref/dump.sha256` berisi `5ee3365acf53c5748373c0d98309a659ad7dd0f90cba50f485f5394d08b93b8a  dump` dan commit (berkas kecil ini boleh masuk git; binary-nya tetap diabaikan). Jangan menjalankan `dump` untuk memeriksanya; cukup hitung hash.
   - `tests/zip.mjs`: tulis ke direktori sementara; panggil `unzip` hanya bila tersedia (`spawnSync('unzip', ['-v'])` sukses), kalau tidak cetak `SKIP unzip check` dan lewati bagian itu saja. Pemeriksaan lain di berkas itu tetap jalan.
   - Tambah `tests/ref/README.md` (pendek): binary adalah pembanding C++ opsional, dibangun lokal dari `psb.cpp`/`psb.hpp`/`dump.cpp` yang tidak didistribusikan, wajib cocok dengan checksum agar dipakai, dan CI tidak menjalankannya.
6. Perbaiki `README.md`: hapus rujukan ke `themes/vn-classic.css` yang tidak ada; tambahkan perintah `npm run lint`, `npm test`, `npm run gen:shell`, `npm run smoke` (dibuat di F0-D).

Tes: lihat `tests/sw-shell.mjs` di atas; tidak ada tes lain.

Commit: `chore: lint whole repo`, `chore: single version source`, `chore: generate service worker shell list`, `test: skip psb-ref unless checksum matches`.

### F0-D — CI: smoke browser + checksum

1. **Hook uji tipis di UI.** Tambah atribut `data-testid` (tanpa mengubah tampilan) pada elemen yang dipakai smoke: tombol Workspace/Backup/Restore/New workspace, input nama workspace, area drop file, kartu entri dan textarea-nya, tombol Done, tab/menu Repack dan tombol unduh, toast. Cari selektor sebenarnya dengan membaca `ui/modal.js`, `ui/extract.js`, `ui/editor.js`, `ui/repack.js`, `ui/dom.js` (jangan menebak). Nama `data-testid` stabil dan akan dipertahankan di F2.
2. **Tulis ulang `tests/smoke.mjs`** (Playwright, headless Chromium, server statis kecil seperti yang sudah ada) dengan skenario: buka app; buat workspace "Tes"; impor `tests/fixtures/sample.ks` (3 entri); ketik terjemahan di entri kedua; tandai Done; buka Workspace → Backup (tangkap unduhan, pastikan tidak kosong); hapus data atau buat workspace kedua lalu Restore berkas tadi (pastikan toast sukses dan jumlah baris sama); jalankan Fix All Tags (tanpa error); Find & Replace satu kata lalu Urungkan; Repack dan pastikan berkas unduhan memuat terjemahan. Gagal bila ada `pageerror` atau `console.error`. Ukuran viewport 390×800 dan 1280×800 (dua kali jalan).
3. Tambah `playwright` sebagai devDependency; skrip `npm run smoke` (`node tests/smoke.mjs`). `npm test` tidak berubah (tetap Node murni).
4. **Workflow.** Ubah `.github/workflows/pages.yml`: job `test` tetap (lint + test); tambah job `smoke` (`needs: test`) yang `npm ci`/`npm install`, `npx playwright install --with-deps chromium`, `npm run smoke`; job `deploy` `needs: [test, smoke]`. Jangan mengubah langkah perakitan situs; tambahkan `scripts` tidak perlu disalin.
5. Tes `deploy.mjs` dan `perf.mjs` yang ada: jangan diubah; catat di laporan apakah masih berjalan dan apa isinya (satu kalimat masing-masing).

Commit: `test: rewrite browser smoke test`, `ci: add smoke job and gate deploy on it`.

## Selesai bila (gerbang fase)

- Menghapus satu ekspor yang dipakai UI dari `core/` membuat `npm test` gagal (coba sungguhan lalu kembalikan).
- Backup lalu restore mengembalikan jumlah entri dan terjemahan yang sama (tes + smoke).
- Find & Replace tidak pernah mengubah `<T#>` atau `<BR>` (tes).
- `npm run lint` hijau pada seluruh repo; `npm test` hijau di Linux dan Windows (bagian C++ `psb-ref` dan `unzip` tercatat SKIP bila tidak tersedia).
- `tests/sw-shell.mjs` hijau; versi sinkron di 3.2.8.
- CI hijau (test + smoke) dan Pages ter-deploy dari `main` setelah merge.

## Jangan sentuh

`core/engines/*`, `tests/ref/dump*` (selain membuat `dump.sha256`), `core/qc.js`, `core/batch.js`, `core/archives/*`, `core/db.js`, `manifest.json`, `icons/*`, `tests/fixtures/sample.ks`, `tests/golden.mjs`, `tests/*-ref.mjs` (kecuali perubahan jalur sementara dan gerbang checksum di `psb-ref.mjs`), `ui/styles.css`.

## Laporan akhir

Format di `CLAUDE.md`. Tambahkan: hasil percobaan "hapus satu ekspor" dan ringkasan satu kalimat untuk `deploy.mjs` dan `perf.mjs`.

## Rencana rilis

Setelah keempat butir digabung ke `main` dan CI hijau: tag `v3.2.8`. Jangan membuat tag sendiri; minta pemilik.
