# S1 — Spike Android: tulis ke folder game lewat File System Access

Cabang: `spike-s1-android-fs` · Tanpa rilis · Ukuran: S · Dua butir (A: bangun halaman uji, B: tulis keputusan setelah pemilik menguji di HP).

Syarat mulai: F1 dirilis. Pemilik punya HP Android dengan Chrome ≥ 132 dan satu folder game VN di penyimpanan bersama (misalnya folder Kirikiroid2 atau game yang berisi `data.xp3` besar).

## Tujuan

Menjawab satu pertanyaan dengan bukti: **dari PWA di Chrome Android, bisakah VIEN membaca arsip besar dan menulis `patch.xp3` / berkas skrip langsung ke folder game, tanpa lewat ZIP?** Jawabannya menentukan apakah Android cukup PWA atau perlu APK dengan plugin file native.

Ini spike: kode dibuang atau dipindahkan nanti. Jangan menyentuh aplikasi utama.

## Fakta yang sudah diverifikasi (jangan dicari ulang)

- File System Access API (`showDirectoryPicker`, handle file/direktori dengan `createWritable`) tersedia di Chrome Android sejak versi 132 (stabil Jan 2025). `showSaveFilePicker` terbatas. Tidak ada rename atomik di API; `createWritable()` menulis ke berkas sementara dan menukar saat `close()`.
- WebView Android menonaktifkan API ini secara default; status 2026 belum dicek. Spike ini menguji **Chrome / PWA terpasang**, bukan WebView.
- Dugaan risiko utama: Android membatasi folder yang boleh dipilih picker (umumnya `Android/data`, `Android/obb`, dan akar penyimpanan diblokir). Spike harus **mengukur** ini, bukan mengasumsikan.
- VIEN sudah punya tabel IndexedDB `handles` (menyimpan handle direktori) di `core/db.js`.
- Tes lokal lewat `localhost` dianggap secure context oleh Chrome. Dari komputer ke HP: `adb reverse tcp:8080 tcp:8080` lalu buka `http://localhost:8080/spikes/android-fs/` di Chrome HP.

## Butir

### S1-A — Bangun halaman uji (dikerjakan Claude Code)

Buat folder `spikes/android-fs/` (di luar daftar yang disalin workflow Pages, jadi tidak ikut deploy; jangan ubah workflow) berisi `index.html`, `spike.js` (ES module, tanpa dependensi), dan `README.md` (cara menjalankan; langkah `adb reverse`; alternatif: dorong ke repo percobaan dengan GitHub Pages). Halaman berbahasa Indonesia, besar tombol ≥ 48px, satu kolom, layak dipakai di layar HP, dan semua hasil dicatat di panel log + objek hasil.

Uji yang harus ada (tiap uji punya tombol sendiri, hasil `ok / gagal / dilewati` + waktu + pesan error mentah):

1. **Fitur.** Deteksi `showDirectoryPicker`, `FileSystemFileHandle.createWritable`, `navigator.storage.persist/estimate`, `isSecureContext`, `display-mode: standalone`, versi Chrome dari `navigator.userAgentData` atau UA.
2. **Pilih folder.** `showDirectoryPicker({ mode: 'readwrite' })`. Catat nama, hasil `queryPermission`. Tombol terpisah untuk mencoba tiga jenis lokasi (pemilik yang memilih): folder game di penyimpanan bersama; folder di `Documents`/`Download`; folder di dalam `Android/data/...` (diharapkan gagal; catat pesan persisnya).
3. **Daftar isi.** Iterasi `entries()`; hitung berkas, total ukuran, tampilkan 20 pertama dengan ukuran.
4. **Baca acak.** Untuk berkas terbesar yang ≥ 200 MB (pemilik bisa memilih dari daftar): `getFile()` lalu `file.slice(0, 64KB)`, `slice(size/2, +64KB)`, `slice(size-64KB)`; ukur waktu dan pastikan memori tidak melonjak (jangan `arrayBuffer()` seluruh berkas). Hitung CRC32 atau SHA-256 atas 8 MB pertama sebagai bukti baca benar.
5. **Tulis besar.** Buat `vien-spike-test.bin` ukuran dipilih (64 MB / 256 MB / 1 GB) lewat `createWritable()` dengan potongan 4 MB, tampilkan kemajuan; tutup; baca ulang ukuran dan hash 8 MB awal + 8 MB akhir. Catat waktu dan kecepatan MB/s. Tombol "hapus berkas uji".
6. **Timpa aman.** Tulis `vien-spike-swap.txt`, lalu tulis versi baru dengan pola: salin lama → `vien-spike-swap.txt.bak`, tulis baru, verifikasi isi, simpan. Pastikan hasil akhir konsisten bila halaman ditutup paksa di tengah (instruksi manual untuk pemilik: tutup tab saat menulis berkas 1 GB, lalu cek apakah berkas lama tetap utuh).
7. **Persistensi izin.** Simpan handle direktori ke IndexedDB (struktur seperti tabel `handles` VIEN), muat ulang halaman, panggil `queryPermission` dan `requestPermission` (butuh gestur); catat apakah izin bertahan, apakah perlu satu ketukan, dan apakah berbeda antara tab biasa dan PWA terpasang (instruksi pemasangan di README).
8. **Pembanding.** Input `<input type=file multiple webkitdirectory>` dan `<a download>` untuk membandingkan: apa yang berhasil tanpa File System Access (membaca ya, menulis ke folder tidak).
9. **Ekspor hasil.** Tombol "Salin hasil" yang menyalin JSON berisi semua hasil uji + info perangkat (merek/model dari `userAgentData.getHighEntropyValues` bila ada, versi Chrome, RAM `navigator.deviceMemory`, apakah `standalone`).

Tambahan:

- Template hasil `docs/spikes/S1-result.md` dengan tabel kosong: perangkat, versi Chrome, mode (tab/PWA), lokasi folder yang dicoba, tiap uji ok/gagal/catatan, kecepatan baca/tulis, kejadian crash/tab dimatikan, keputusan akhir.
- Tulis di README spike urutan uji yang disarankan dan berapa lama kira-kira (hanya perkiraan kasar, tanpa janji).
- Jangan mengimpor modul dari `core/` atau `ui/`; spike berdiri sendiri.

**Selesai bila (S1-A):** halaman terbuka di Chrome desktop tanpa error konsol (uji yang butuh folder tampil jelas "butuh gestur"); `npm run lint` dan `npm test` tetap hijau; folder `spikes/` tidak ikut dalam `_site` (jelaskan bagaimana kamu memastikan); README bisa diikuti pemilik tanpa bertanya.

Commit: `spike: android file system access test page`.

### Langkah pemilik (bukan tugas Claude Code)

Jalankan halaman di HP, lakukan uji 1–9 minimal pada satu folder game nyata, tekan "Salin hasil", tempel ke `docs/spikes/S1-result.md` (atau kirim ke asisten perencana). Catat juga crash atau tab yang dimatikan.

### S1-B — Tulis keputusan (sesi baru setelah hasil ada)

Syarat: `docs/spikes/S1-result.md` terisi. Tugas: tulis `docs/decisions/android-output.md` (≤ 60 baris) berisi: ringkasan hasil dalam tabel; keputusan memakai kriteria di bawah; konsekuensi untuk Fase 5 (`OutputSink` di Android) dan untuk jalur APK; pertanyaan terbuka. Jangan mengubah kode aplikasi.

Kriteria keputusan:

| Hasil | Keputusan |
|---|---|
| Folder game biasa bisa dipilih, baca acak berkas ≥ 1 GB lancar, tulis ≥ 500 MB lengkap tanpa tab mati, izin bertahan dengan paling banyak satu ketukan | **PWA cukup**: tambah `OutputSink` "Folder game" di Android pada F5; tanpa APK |
| Picker bekerja tetapi folder game berada di `Android/data` (diblokir) | **PWA sebagian**: pasang ke folder game hanya untuk game di penyimpanan bersama; sisanya ZIP/berbagi; pertimbangkan APK dengan plugin file native bila banyak game di `Android/data` |
| Tulis besar sering mematikan tab, atau izin hilang tiap muat ulang | **APK diperlukan** untuk keluaran langsung; PWA tetap untuk menerjemah dan ZIP |
| API tidak ada di Chrome pemilik | **Tetap ZIP**; cek lagi setelah Chrome diperbarui |

Commit: `docs: record S1 android output decision`.

## Jangan sentuh

Seluruh `core/`, `ui/`, `app.js`, `sw.js`, `.github/`, `manifest.json`, `package.json` (kecuali menambah skrip `npm run spike:s1` yang menjalankan server statis kecil bila tidak ada dependensi baru).

## Laporan akhir

Format di `CLAUDE.md`. Tambahkan: cara kamu memastikan `spikes/` tidak ikut deploy.
