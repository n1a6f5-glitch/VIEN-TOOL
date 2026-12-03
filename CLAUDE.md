# CLAUDE.md — VIEN (VN script & archive localization workbench)

Konteks tetap untuk setiap sesi. Baca sampai habis sebelum menyentuh kode. Rencana lengkap: `docs/PLAN.md`. Prompt per fase: `docs/prompts/`.

## Siapa dan bagaimana bekerja

- Pemilik proyek: programmer/lead fan-translation VN dari Indonesia. Bicara santai dalam bahasa Indonesia; kamu membalas dalam bahasa Indonesia yang ringkas. Kode, nama identifier, komentar kode, dan pesan commit dalam bahasa Inggris. Teks UI dalam bahasa Indonesia mulai Fase 2 (istilah teknis seperti tag, batch, QC tetap).
- "gas" berarti setuju. Jangan minta konfirmasi untuk hal yang sudah ada di prompt fase; tanya hanya bila ada keputusan yang tidak bisa diurungkan.
- **Mulai setiap tugas dalam plan mode.** Baca file yang disebut prompt, tulis rencana pendek, tunggu persetujuan, baru ubah kode.
- **Satu sesi, satu tugas.** Kerjakan satu butir prompt, jalankan tes, commit, lapor. Jangan melebar ke butir lain atau "sekalian merapikan". Paket Claude Pro punya limit per 5 jam; sesi kecil lebih aman daripada sesi besar yang terpotong.
- Satu fase = satu cabang `fase-N-nama` = satu PR; tiap butir jadi commit di cabang itu. Jangan menggabung fase.

## Aturan GitHub (gh CLI terpasang dan terautentikasi)

- **Boleh tanpa tanya:** push cabang kerja (`git push -u origin <cabang>`, bukan `main`); membuka PR dengan `gh pr create --base main` (body diakhiri baris atribusi); memantau CI dengan `gh pr checks --watch` dan, bila gagal, `gh run view --log-failed`; lalu melaporkan hasil CI (lulus/gagal dan ringkasan penyebab).
- PR fase dibuka sebagai draf setelah butir pertama di-push agar CI jalan; ditandai siap-review di butir terakhir.
- **Dilarang kecuali pemilik memerintahkannya secara eksplisit di pesan itu juga:** push langsung ke `main`, `gh pr merge`, membuat tag atau release (`git tag`, `gh release`), force push (`--force`, `--force-with-lease`), dan menghapus cabang jauh. Izin di pesan sebelumnya tidak berlaku untuk pesan berikutnya.
- Jangan mengubah workflow deploy kecuali prompt memintanya.

## Apa ini

VIEN: workbench untuk mengekstrak, menerjemahkan, dan memasang ulang (repack) skrip visual novel, plus alat arsip. PWA ES-module murni, tanpa bundler, dideploy ke GitHub Pages. Versi saat ini 3.2.7.

- Engine skrip: Kirikiri `.ks`/`.txt`, Kirikiri M2 PSB `.scn`, Artemis `.txt`/`.ast`, VNTextPatch `.json`.
- Arsip: `.xp3` (tanpa enkripsi), `.pfs` (pf6/pf8). `.asb` belum didukung.
- Data di IndexedDB (DB bernama `vien`), parsing berat di Web Worker (fallback main-thread), service worker network-first.

Arah jangka panjang (jangan dikerjakan di luar prompt fase): GUI Windows lewat Tauri 2 dengan UI web yang sama, Android tetap PWA, inti dipindah ke Rust bertahap dengan keluaran byte-identik terhadap JS. Fase 0–5 seluruhnya JS.

## Peta repo

```
index.html  app.js  sw.js  manifest.json  eslint.config.mjs  package.json
core/            inti tanpa DOM; jalan di Node dan browser
  engines/       scn.js artemis.js kirikiri.js txt.js vntp.js  + index.js (dispatcher)
  archives/      xp3.js pfs.js index.js
  io/source.js   sumber byte
  project.js     model proyek (file, entri, status, QC, batch AI, undo, repack) ~1350 baris
  db.js          adapter IndexedDB + memori (DB_VERSION 2)
  qc.js batch.js backup.js zip.js vndb.js log.js util.js
  engine-bridge.js engine-worker.js
ui/              UI vanilla h(): state.js dom.js modal.js editor.js batch.js repack.js extract.js archive.js styles.css
tests/           golden ks-ref artemis-ref psb-ref project zip archive  (+ smoke deploy perf: browser, belum di npm test)
tests/ref/       dump (ELF Linux, di-gitignore, JANGAN dijalankan sembarangan), dump.cpp; psb.cpp/psb.hpp di-gitignore
```

## Perintah

```
npm install
npm run lint
npm test              # semua suite Node
node tests/<nama>.mjs # satu suite
```

Tes harus hijau sebelum dan sesudah setiap perubahan. Bila tes merah sebelum kamu mulai, laporkan dan berhenti. Pemilik memakai Windows; sebelum F0-C selesai, `psb-ref` dan `zip` bisa gagal di Windows karena jalur `/tmp` dan CLI `unzip` (bukan bug aplikasi). Beri tahu pemilik, jangan memperbaikinya di luar F0-C.

## Aturan keras (jangan dilanggar)

1. **Output engine tidak boleh berubah.** Hasil ekstrak dan repack default harus byte-identik dengan sebelum perubahan; tes golden dan fixture referensi adalah juri. Jangan mengubah expected output di tes agar tes lulus. Bila tes golden harus berubah, berhenti dan jelaskan alasannya.
2. **`core/engines/scn.js` dan `core/engines/artemis.js` dibungkus, bukan ditulis ulang.** Perubahan di dalamnya hanya bila prompt fase memintanya dan harus minimal.
3. **Pertahankan logika berikut perilakunya**: format baris `[idx|Nama] teks`; mask tag `<T#>` dan `<BR>`; `parseBatchUnified` yang longgar; verifikasi mandiri repack SCN dan strategi widen lewat tree rewrite; gid global per entri; status `todo / draft / done / flag`; statistik cache lewat `applyStatDelta`; mode kutip `keep / ascii / curly`; fallback main-thread di `engine-bridge.js` (tes Node bergantung padanya).
4. **`core/` tidak boleh mengimpor apa pun dari `ui/` dan tidak boleh memakai DOM.** UI hanya memanggil core lewat lapisan layanan (setelah Fase 0) dan setiap simbol yang dipakai UI harus diekspor core (dijaga `tests/ui-contract.mjs`).
5. **Tidak ada bundler, tidak ada langkah build, tidak ada dependensi runtime baru** tanpa persetujuan pemilik. `devDependencies` boleh bertambah bila prompt menyebutnya. Library pihak ketiga yang diperlukan di-vendor sebagai file di repo dengan versi dan lisensi dicatat.
6. **ID internal dibekukan** (agar ganti nama tool tidak memutus data lama): DB IndexedDB `vien`, kunci localStorage berawalan `vien.`, nama cache service worker berawalan `vien-v`, format backup `vien-tool-backup`. Pembaca backup tetap menerima nama format lama (`kopipe-backup`, `kopipe-legacy-backup`). Nama tampilan hanya boleh berasal dari satu file `brand`.
7. **Jangan menjalankan `tests/ref/dump`** kecuali checksum SHA-256-nya cocok dengan `tests/ref/dump.sha256` (dibuat di F0). Nilai yang diketahui: `5ee3365acf53c5748373c0d98309a659ad7dd0f90cba50f485f5394d08b93b8a` (41.832 byte). Binary dan `psb.cpp`/`psb.hpp` sengaja di-gitignore (lisensi pihak ketiga tidak jelas); jangan meng-commit-nya, jangan menghapus entri `.gitignore`-nya.
8. **Jangan menambahkan telemetri, panggilan jaringan baru, atau mengunggah file pengguna.** Satu-satunya jaringan yang sudah ada: VNDB (`core/vndb.js`) dan fetch aset aplikasi sendiri.
9. **Data pengguna adalah prioritas pertama.** Tidak boleh ada jalur kode yang menghapus entri atau terjemahan sebelum data pengganti tertulis penuh. Operasi yang menulis banyak baris harus atomik atau punya snapshot.
10. **Jangan menyentuh** `.github/workflows/pages.yml` (kecuali prompt F0), `manifest.json`, `icons/`, atau `tests/fixtures/*` yang sudah ada, selain yang disebut prompt.

## Konvensi kode

- ES modules, `"type": "module"`, Node 22. Tanpa TypeScript. Gaya mengikuti file sekitar (2 spasi, tanda kutip tunggal, titik koma).
- Fungsi core `async (store, pid, ...)`; store adalah adapter `createIdbStore` / `createMemoryStore` dengan API yang sama. Jangan memanggil `indexedDB` langsung di luar `core/db.js`.
- Tes memakai pola `t(nama, async fn)` dengan `node:assert/strict` seperti `tests/project.mjs`; tes baru ditambahkan ke skrip `npm test`.
- Setiap bug yang diperbaiki mendapat tes yang gagal sebelum perbaikan.
- Komentar menjelaskan *kenapa*, bukan *apa*. Jangan menambah file dokumentasi di luar yang diminta prompt.
- Commit kecil, imperatif, bahasa Inggris, awalan tipe: `fix:`, `feat:`, `test:`, `refactor:`, `chore:`, `docs:`.

## Cara melapor di akhir tugas

Balas dengan: (1) apa yang berubah dalam 3–6 kalimat; (2) daftar file yang disentuh; (3) hasil `npm run lint` dan `npm test` (jumlah lulus); (4) bila PR dibuka: link PR dan status CI; (5) hal yang tidak selesai atau meragukan; (6) satu langkah berikutnya yang disarankan. Jangan menyalin diff ke laporan.

## Bila mentok

Tiga kali mencoba pendekatan yang sama gagal → berhenti, jelaskan apa yang dicoba dan kenapa gagal, tanyakan arah. Jangan menurunkan standar tes, mematikan lint, atau mengomentari tes yang gagal.
