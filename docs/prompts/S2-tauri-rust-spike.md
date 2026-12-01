# S2 — Spike Tauri 2 + satu potongan Rust (XP3 inspect)

Cabang: `spike-s2-tauri-rust` · Tanpa rilis · Ukuran: S (3 sesi) · Tiga butir: A (cangkang Tauri), B (satu potongan Rust: native dan WASM, dengan pengukuran), C (tulis keputusan setelah pemilik menguji di Windows).

Syarat mulai: F4 dirilis (core engine sudah stabil dan punya tes golden/snapshot) dan F5 sebaiknya sudah (store adapter dan `OutputSink` jadi acuan). Sesi A dan B harus dijalankan **di Windows pemilik** (Rust toolchain MSVC, WebView2). Jika sesi berjalan di Linux/cloud, kerjakan hanya bagian yang bisa diverifikasi di sana (crate Rust murni, `cargo test`, WASM di Node), tandai sisanya "belum diuji di Windows", dan berhenti di situ; jangan mengarang hasil.

## Tujuan

Menjawab tiga pertanyaan dengan angka, bukan dugaan, sebelum satu baris pun inti VIEN dipindah ke Rust:

1. **Apakah UI web yang sama berjalan layak di Tauri 2 (WebView2)?** IndexedDB bertahan antar-restart, Web Worker modul jalan, unduhan/drag-drop/clipboard/File System Access berperilaku, service worker tidak merusak.
2. **Apakah satu potongan inti Rust (pembaca indeks XP3 + hash) menghasilkan keluaran yang sama persis dengan JS**, dan berapa biayanya lewat tiga jalur: perintah native Tauri (berbasis path), perintah native dengan byte lewat IPC, dan WASM di worker yang sama dipakai PWA?
3. **Apakah satu crate Rust bisa melayani Windows (native) sekaligus PWA Android (WASM)**, atau perlu dua implementasi?

Ini spike: tidak ada perubahan perilaku aplikasi, tidak ada rilis, tidak ada pemindahan engine.

## Baca dulu

`CLAUDE.md`, `docs/PLAN.md` bagian 10 (arah jangka panjang) dan 11; `core/archives/xp3.js` (`detectXp3`, `parseXp3Index`, `inspectXp3`, `packXp3`), `core/io/source.js` (`createArchiveSource`, `createBlobSource`, `zlibInflate`, `sha1`, `adler32`), `tests/archive.mjs` (cara fixture XP3 dibuat), `core/db.js` (adapter, tabel `handles`), `app.js` (registrasi service worker), `core/engine-bridge.js` (cara worker dibuat), `.github/workflows/pages.yml` (daftar berkas yang di-deploy), `docs/decisions/android-output.md` bila ada.

## Fakta yang sudah diverifikasi

- Bentuk keluaran referensi JS (`inspectXp3`): `{ kind:'xp3', version:'xp3-v1'|'xp3-v2', name, size, meta:{ version, indexCompressed, encryptedCount }, entries:[{ index, path, rawPath, offset, size, packedSize, compressed, encrypted, adler, flags, segments:[{ compressed, flags, offset, origSize, packedSize }] }] }`. `path` = `normArchivePath(rawPath)`. Nama dalam indeks UTF-16LE. Header v2: bila offset indeks = `0x17`, `u32@19 == 1` dan `byte@23 == 0x80`, offset indeks sebenarnya `u64@32`. Indeks bisa terkompresi zlib (flag bit 0) atau mentah. Entri terenkripsi hanya ditandai (`flags & 0x80000000`), tidak didekripsi.
- Bukti dari dokumentasi/sumber sekunder Tauri 2 (belum diukur di sini): `tauri::ipc::Response` mengirim byte mentah Rust→JS tanpa JSON; `Channel<T>` untuk streaming/progres; `invoke()` menerima `ArrayBuffer`/`Uint8Array` sebagai argumen tanpa base64; tidak ada batas byte resmi yang tercatat dan sumbernya menyarankan microbenchmark; ada plugin resmi `tauri-plugin-localhost` yang menyajikan frontend lewat HTTP localhost (cadangan bila protokol bawaan bermasalah).
- **Belum diverifikasi, harus diukur**: asal (origin) halaman di Windows, apakah service worker/IndexedDB/`navigator.storage.persist`/`showDirectoryPicker`/unduhan Blob/drag-drop HTML5 berperilaku seperti Chrome biasa di WebView2; efek opsi jendela `dragDropEnabled`; apakah `FileReaderSync` di worker dapat dipakai Rust-WASM untuk membaca Blob besar secara sinkron; ukuran WASM.
- IndexedDB di Tauri **tidak berbagi data** dengan PWA di GitHub Pages (origin berbeda): proyek lama hanya bisa pindah lewat backup ZIP/JSON (F1). Ini bagian dari uji.

## Aturan khusus spike

- Jangan ubah `core/`, `ui/`, `app.js`, `sw.js`, `index.html`, `manifest.json`, `.github/`, versi, atau `eslint.config.mjs` kecuali menambah `ignores` untuk `src-tauri/`, `crates/`, `spikes/`, dan `**/pkg/`. Boleh menambah skrip di `package.json` (`desktop:stage`, `rust:test`, `wasm:build`, `test:wasm`) tanpa dependensi JS baru; pasang Tauri CLI dengan `cargo install tauri-cli --version "^2"` (bukan devDependency npm).
- Struktur: `crates/vien-core` (pustaka murni, `#![forbid(unsafe_code)]`, tanpa dependensi Tauri/WASM), `crates/vien-wasm` (pembungkus `wasm-bindgen`, target `web`, tanpa bundler), `src-tauri/` (aplikasi Tauri; memakai `vien-core`), `spikes/tauri/` (halaman uji, JS biasa), `scripts/` (staging dan pembuat fixture), `docs/spikes/S2-result.md`. Satu `Cargo.toml` workspace di akar, `Cargo.lock` di-commit, `target/` dan `**/pkg/` masuk `.gitignore`.
- `frontendDist` Tauri **tidak boleh** menunjuk akar repo (akan menyertakan `node_modules`, `tests`, dll). Buat `scripts/stage-desktop.mjs` yang menyalin daftar berkas yang sama dengan job `deploy` (`index.html app.js sw.js manifest.json icons core ui`) ditambah `spikes/tauri/` ke `src-tauri/dist-web/` (gitignored). Daftar itu diduplikasi dengan komentar pointer; jangan mengubah workflow.
- Spike tidak menyentuh enkripsi, `psb`, atau engine mana pun. Rust hanya: pembaca XP3 (deteksi, header v1/v2, indeks mentah/zlib, parse entri), dan hash (SHA-256, CRC32/Adler-32 untuk benchmark).
- Rust: `cargo fmt --check` dan `cargo clippy --all-targets -- -D warnings` bersih untuk `vien-core`. Dependensi minimal dan dicatat (misalnya inflate: `flate2`/`miniz_oxide`; hash: `sha2`, `crc32fast`/`adler`), versi tercatat di laporan.
- Semua angka benchmark: jalankan minimal 5 kali, laporkan median dan rentang; sebutkan CPU, RAM, jenis disk (SSD/HDD), versi Windows/WebView2, versi `rustc`/`cargo`/Tauri/Chrome. Build rilis (`--release`) untuk semua perbandingan.
- Jangan commit berkas besar; fixture besar dibuat skrip ke luar repo.

## Butir

### S2-A — Cangkang Tauri dan halaman uji platform

1. Siapkan `src-tauri/` (Tauri 2) yang memuat UI VIEN apa adanya dari `src-tauri/dist-web/` lewat `scripts/stage-desktop.mjs`; jendela utama membuka `index.html` VIEN. Identifier aplikasi `com.vien.tool` (hanya untuk spike; catat bahwa identifier final belum diputuskan). Skrip `npm run desktop:stage`; `cargo tauri dev` dan `cargo tauri build` terdokumentasi di `spikes/tauri/README.md` (prasyarat Windows: Rust MSVC, Build Tools "Desktop development with C++", WebView2, Node ≥ 22).
2. Halaman uji `spikes/tauri/index.html` + `spike.js` (ES module, bahasa Indonesia, tombol ≥ 44px, hasil ok/gagal/dilewati + waktu + pesan error mentah + tombol "Salin hasil" JSON). Dapatkan akses API Tauri tanpa bundler (opsi `app.withGlobalTauri` atau berkas `@tauri-apps/api` yang di-vendor); catat yang dipakai. Uji:
   1. **Lingkungan**: `location.origin`, `isSecureContext`, UA/versi WebView2, `crossOriginIsolated`, `navigator.deviceMemory`, apakah jendela dalam mode `tauri` (`window.__TAURI_INTERNALS__`).
   2. **IndexedDB**: buka `vien-spike`, tulis 64 MB lalu 512 MB, 1 GB, 2 GB (Blob per 16 MB) dan ukur waktu; `navigator.storage.estimate()` dan `persist()`; tombol "baca ulang" yang dipakai setelah **restart aplikasi** (pemilik menutup dan membuka lagi) untuk membuktikan data bertahan.
   3. **Worker**: `new Worker(url, { type:'module' })` dari berkas yang sama sumbernya dengan `core/engine-worker.js` (impor modul relatif); jalankan satu `importScript`/`exportScript` kecil dan bandingkan hasil dengan main thread. Catat bila pola `import.meta.url` bermasalah.
   4. **Service worker**: coba `navigator.serviceWorker.register('/sw.js')` dari halaman uji dan dari aplikasi VIEN asli (amati konsol); catat apakah mendaftar, apakah ada galat, apakah cache tumbuh. Jangan mengubah `app.js`.
   5. **File System Access**: `showDirectoryPicker({ mode:'readwrite' })`, daftar isi, tulis/baca ulang berkas 256 MB, simpan handle ke IndexedDB dan cek `queryPermission` setelah restart.
   6. **Unduhan**: `<a download>` dengan Blob 1 MB dan 300 MB; catat apakah muncul dialog simpan, ke mana berkas jatuh, apakah nama berkas benar.
   7. **Drag-drop dan impor**: drop 1 berkas, banyak berkas, dan sebuah folder ke halaman; `<input webkitdirectory>`; lakukan dengan opsi jendela `dragDropEnabled` bernilai `true` dan `false` dan catat perbedaannya.
   8. **Clipboard dan kontrol**: `navigator.clipboard.writeText/readText` (dipakai Batch), `CompressionStream/DecompressionStream`, `crypto.subtle.digest` (SHA-256 256 MB: waktu).
   9. **Alur nyata**: di aplikasi VIEN asli: impor sampel `.ks` dan arsip `.xp3` kecil (fixture tes), terjemahkan satu baris, Repack ke ZIP (unduh), buat backup (F1), **hapus data situs**, lalu **restore** backup itu; di sini pastikan proyek kembali utuh. Jika Playwright dapat terhubung ke WebView2 lewat `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222` dan `connectOverCDP`, otomatiskan alur ini di `spikes/tauri/drive.mjs`; jika tidak, tulis daftar manual di README spike dan catat bahwa otomasi belum berhasil beserta alasannya.
3. Ukur: ukuran `.exe` dan installer (`cargo tauri build`; catat mode pemasangan WebView2 pada konfigurasi bundel dan jangan mengubah default), waktu dari klik ikon sampai UI interaktif (median 5 kali, dingin dan hangat), memori proses (aplikasi + proses WebView2) saat diam setelah impor 1.000 baris.
4. Buat `docs/spikes/S2-result.md` dari template: bagian Lingkungan, Tabel A (uji 1–9: ok/gagal/catatan), Tabel ukuran/startup/memori, Tabel B (diisi di S2-B), Penghalang yang ditemukan, Keputusan sementara (kosong).

**Selesai bila (S2-A):** `cargo tauri dev` membuka VIEN dan halaman uji tanpa galat fatal; hasil yang bisa diotomatiskan terisi di `S2-result.md`; yang butuh pemilik ditandai "menunggu pemilik"; `npm run lint` dan `npm test` tetap hijau; `src-tauri/`, `crates/`, `spikes/` tidak ikut `_site` (jelaskan bagaimana kamu memastikan).

Commit: `spike: tauri 2 shell and platform test page`.

### Langkah pemilik (setelah S2-A)

Jalankan halaman uji di Windows nyata (Windows 10 dan 11 bila ada keduanya), selesaikan uji yang menandai "menunggu pemilik" (restart aplikasi, 1–2 GB IndexedDB, drag-drop folder, unduhan 300 MB), tekan "Salin hasil", tempel ke `docs/spikes/S2-result.md`. Catat jika WebView2 Runtime belum terpasang di mesin bersih dan apa yang terjadi.

### S2-B — Satu potongan Rust: native dan WASM

1. **Kontrak fixture dulu.** `scripts/gen-xp3-fixtures.mjs` membuat `tests/fixtures/xp3/*.xp3` (kecil, di-commit) dan `*.expected.json` dari `inspectXp3` JS sebagai referensi. Cakupan minimal: indeks mentah, indeks zlib; entri terkompresi/tak terkompresi dan multi-segmen; header v2 (dibuat dengan menambal header fixture v1); entri bertanda terenkripsi; nama Jepang/emoji (pasangan pengganti UTF-16); jalur dengan `\` dan `./`; arsip kosong; kasus galat (tanda tangan salah, offset indeks di luar batas, indeks terpotong) dengan **kelas** galat yang diharapkan (bukan teks persis). Fixture dibuat deterministik (seed tetap).
2. **`vien-core`**: sifat `ByteSource { fn size(&self) -> u64; fn read_at(&self, off: u64, len: usize) -> Result<Vec<u8>> }` (cermin `createArchiveSource`) dengan implementasi file (`std::fs`, `seek` + `read_exact`, tidak pernah memuat seluruh berkas) dan irisan memori; `inspect_xp3(&dyn ByteSource) -> Result<Xp3Info>` yang membaca **hanya header dan indeks**; struktur serde dengan nama bidang identik dengan JSON referensi (`camelCase`), `normalize_archive_path` setara `normArchivePath` (baca implementasi JS dulu; tulis tes untuk semua kasus tepinya). Hash: `sha256_hex`, `crc32`, `adler32`. `cargo test` memuat parity: setiap fixture → JSON hasil Rust sama persis dengan `*.expected.json` (perbandingan nilai, bukan teks), kecuali bidang `name`/`size` yang diisi pemanggil.
3. **Perintah native** di `src-tauri`: `xp3_inspect(path) -> Xp3Info` (berbasis path; byte arsip tidak melewati IPC), `xp3_read_entry(path, index) -> tauri::ipc::Response` (byte mentah), `hash_file(path, algo)`, dan `xp3_inspect_bytes(bytes)` yang menerima `Uint8Array` dari JS (untuk mengukur biaya JS→Rust). Halaman uji memanggil ketiganya. Tambah uji ukur: baca entri 1 MB/50 MB/500 MB via `Response`; kirim 1/50/200 MB dari JS lewat `invoke`; catat waktu dan puncak memori proses.
4. **WASM**: `crates/vien-wasm` (wasm-bindgen, `--target web`, tanpa bundler; versi `wasm-bindgen` di `Cargo.toml` harus cocok dengan `wasm-bindgen-cli`). Ekspor `inspectXp3Bytes(Uint8Array)` dan varian pembaca-Blob untuk worker: JS menyediakan callback sinkron `readAt(offset, len) -> Uint8Array` yang memakai `FileReaderSync` pada `blob.slice(...)` (hanya di worker). Jika pendekatan sinkron ini tidak dapat dipakai, catat alasannya dan coba protokol dua tahap (Rust menyebutkan rentang yang dibutuhkan, JS menyuplai); jangan memuat seluruh arsip besar ke memori untuk menyiasatinya, kecuali sebagai pembanding yang diberi label. `scripts/build-wasm.mjs` menjalankan `cargo build --release --target wasm32-unknown-unknown` dan `wasm-bindgen`, menulis `crates/vien-wasm/pkg/` (gitignored); catat ukuran `.wasm` mentah dan gzip. `tests/wasm-parity.mjs` (skrip `npm run test:wasm`, **bukan** bagian `npm test`) memuat WASM di Node dan menjalankan parity penuh atas fixture; halaman uji memuatnya di worker modul dan mengukur.
5. **Benchmark** (semua `--release`; catat median dan rentang; masukkan ke Tabel B): arsip sintetis 1,2 GB dan 4 GB (dibuat `scripts/make-big-xp3.mjs --size <MB> --out <path>` ke **luar repo**: header + payload tak terkompresi + 5.000 entri kecil + satu entri besar + indeks zlib; skrip menulis streaming, tidak menahan payload di memori):
   - `inspect`: JS (`inspectXp3` dengan `BlobSource` di halaman), Rust-WASM (worker), Rust native (`xp3_inspect` path), Rust native via IPC bytes (hanya arsip ≤ 200 MB). Waktu dan puncak memori.
   - Hash 256 MB: JS (`crypto.subtle`), WASM, native.
   - Baca satu entri 50 MB: JS (`Blob.slice`), native `Response`.
   - Waktu inisialisasi WASM dan ukuran paket.
6. Isi `S2-result.md` Tabel B dan bagian "Temuan" (angka, bukan penilaian). Jangan menyimpulkan keputusan; itu S2-C.

**Selesai bila (S2-B):** `cargo test`, `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings` bersih di Windows (dan Linux bila ada); `npm run test:wasm` hijau; parity fixture JS = Rust native = Rust WASM; Tabel B terisi dengan angka terukur dan spesifikasi mesin; `npm run lint` dan `npm test` tetap hijau; `src-tauri/`, `crates/`, `spikes/` tidak ikut `_site`.

Commit: `spike: vien-core xp3 inspect in rust (native and wasm)`, `spike: xp3 fixtures and benchmarks`.

### S2-C — Tulis keputusan (sesi baru setelah S2-A pemilik dan S2-B selesai)

Syarat: `docs/spikes/S2-result.md` terisi (termasuk bagian pemilik). Tugas: tulis `docs/decisions/rust-core.md` (≤ 80 baris): ringkasan hasil dalam tabel; empat keputusan memakai kriteria di bawah; konsekuensi untuk PLAN (urutan port, CI, `OutputSink`, store adapter); pertanyaan terbuka. Jangan mengubah kode.

| Pertanyaan | Hasil | Keputusan |
|---|---|---|
| D1 Tauri sebagai cangkang Windows | IndexedDB bertahan antar-restart, worker modul jalan, backup→restore antar-origin utuh, unduhan dan impor berfungsi (mungkin dengan satu-dua shim kecil) | **Lanjut Tauri** dengan UI yang sama; daftar shim (dialog/fs/unduhan) menjadi adapter `platform` di JS |
| | Ada penghalang yang tak bisa ditambal (data hilang, worker/unduhan rusak, WebView2 tidak ada di mesin target) | **Tahan**; laporkan ke pemilik, jangan beralih kerangka tanpa persetujuan |
| D2 Penyimpanan di desktop | IndexedDB 2 GB menulis/membaca dalam batas wajar dan bertahan | Tetap IndexedDB di Windows |
| | Lambat/tidak stabil di ≥ 1 GB | Adaptor store ketiga `native` (SQLite/berkas di Rust) di balik `store.batch` (F1) pada fase Rust |
| D3 Bentuk inti Rust | WASM sama persis (parity), baca Blob besar tanpa memuat penuh, kecepatan ≤ ~2× native pada `inspect`/hash, paket wajar | **Satu crate, dua target**: native di Tauri (perintah berbasis path), WASM di PWA Android dan di worker web |
| | WASM tak bisa membaca arsip besar secara hemat memori, atau jauh lebih lambat | **Rust hanya untuk Windows**; JS tetap implementasi PWA; parity JS↔Rust menjadi tes wajib; inti JS tidak dipensiunkan |
| D4 Jalur data | Perintah berbasis path jauh lebih cepat dari IPC bytes | Aturan desain: byte arsip/hasil repack tidak melewati IPC; Rust membaca dan menulis berkas sendiri, JS hanya mengirim path dan perintah |

Jika angka berada di antara kriteria, tuliskan angka dan pilihan yang paling konservatif beserta syarat untuk meninjau ulang. Rekomendasi tindak lanjut (bukan pekerjaan): urutan port setelah kontrak fixture (arsip → engine ringan → PSB/SCN terakhir), job CI untuk `cargo test` (Linux + Windows) dan `test:wasm`, dan apakah perlu spike S3 untuk enkripsi arsip.

Commit: `docs: record S2 rust core decision`.

## Jangan sentuh

Seluruh `core/`, `ui/`, `app.js`, `sw.js`, `index.html`, `manifest.json`, `.github/`, `core/version.js`, `package.json` (selain skrip yang disebut di atas), `tests/` yang sudah ada (tes baru ditambah, yang lama tak diubah), `tests/ref/*`.

## Laporan akhir

Format di `CLAUDE.md`. Tambahkan: versi alat yang terpasang (rustc, cargo, Tauri CLI/crate, wasm-bindgen, WebView2, Windows), tabel angka utama (inspect/hash/entri/startup/ukuran), penghalang yang ditemukan, cara kamu memastikan `src-tauri/`, `crates/`, `spikes/` tidak ikut deploy, dan bagian yang belum diuji di Windows bila ada.
