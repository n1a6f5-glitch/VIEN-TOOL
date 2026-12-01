# F2 — Shell dan design system

Cabang: `fase-2-shell` · Rilis: 3.4.0 · Ukuran: L · Tujuh butir (A–G), satu sesi per butir, urut. **Butir A berhenti menunggu persetujuan pemilik.**

Syarat mulai: F1 dirilis (3.3.0). Fase 4 (core saja) boleh jalan paralel di cabang lain; F2 dan F4 tidak boleh menyentuh berkas yang sama.

## Tujuan

Ganti kerangka UI: shell baru (navigasi rail/bottom nav, header proyek, router hash, state reaktif) dengan design system sendiri (token CSS, tema terang/gelap otomatis, komponen dasar), tanpa bundler. Layar lama (Impor, Terjemah, Build, Arsip) tetap berjalan di dalam shell baru lewat pembungkus sementara (strangler) sehingga rilis tidak berhenti; layar yang dirancang ulang sungguhan (Editor, Cek, Kamus, Find & Replace) menyusul di F3. Tujuan akhir fase: tampilan konsisten, nyaman di HP dan desktop, Indonesia penuh, tanpa `render()` total.

Tidak ada perubahan di `core/`. Tidak ada perubahan perilaku fungsi yang sudah ada.

## Baca dulu

- `CLAUDE.md`, `docs/PLAN.md` bagian 4 (UX), 5, 6, 7 (arah visual), 11 (Fase 2).
- `index.html`, `app.js`, `ui/state.js` (seluruhnya), `ui/dom.js` (seluruhnya), `ui/modal.js`, `ui/styles.css` (daftar variabel `:root` dan kelas yang dipakai bersama), bagian atas `ui/batch.js` (`renderTranslate`, subtab), `manifest.json`.
- Ringkasan `ui/editor.js`, `ui/extract.js`, `ui/repack.js`, `ui/archive.js`: baca hanya tanda tangan fungsi ekspor dan penggunaan `render()`, `S.*`, `ctx.*`.

## Fakta yang sudah diverifikasi

- UI ±2.100 baris JS + 448 baris CSS. Setiap layar adalah `async function(container)` yang membangun DOM dengan `h()` (`ui/dom.js`) dan memanggil `render()` global untuk menggambar ulang seluruh layar. Router: `registerRoutes({ extract, translate, repack, archive })`; `S.tool` memilih layar; layar Terjemah punya tiga subtab di `S.subtab`: `batch` (AI Batch), `glossary`, dan `editor` ("Editor & QC" — QC sekarang hidup di dalam layar Editor, belum ada layar Cek sendiri).
- `render()` di `ui/state.js`: pastikan workspace, `renderNav()`, kosongkan `#view`, panggil layar. Header (`index.html`) berisi nav, pill status, `#engine-sel`, `#lang-sel`, tombol Formats dan Workspace, tombol Update (service worker), strip progres `#bar-fill`, footer log (`#logbar`, `#console-body`), `#toast`.
- `#engine-sel` hanya mengubah `S.engine` → `getEnginePrefs()` → `txtHint`. `#lang-sel` mengubah `S.lang` dan `ctx.proj.settings.promptLang` / `qcPromptLang`.
- Kunci localStorage yang ada (harus dipertahankan): `vien.pid`, `vien.tool`, `vien.subtab`, `vien.engine`, `vien.lang`, `vien.astLang`, `vien.scnLang`, `vien.tagless`, `vien.preview`.
- `app.js` mengatur registrasi service worker dan tombol Update (`#upd-btn`) yang muncul bila ada SW baru. Perilaku ini dipertahankan; tombolnya pindah ke shell baru.
- Meta `theme-color` di `index.html` (#0b0d10) beda dengan `theme_color`/`background_color` manifest (#09090b). Diselesaikan di butir B.
- Smoke test F0 memakai atribut `data-testid`; semua `data-testid` yang ada harus tetap ada setelah layar dipindah.

## Aturan khusus fase ini

- Tanpa bundler dan tanpa langkah build. Pustaka UI: **Preact + htm di-vendor** sebagai berkas di repo (satu berkas `htm/preact/standalone.module.js` dari paket `htm`, yang membundel Preact + hooks; pasang versi tepat lewat `npm pack`/`npm install` sementara, salin berkas ke `vendor/preact/`, sertakan berkas LICENSE, catat versi dan sumber di `vendor/README.md`, jangan commit `node_modules`). `scripts/gen-shell.mjs` dan workflow deploy harus ikut menyalin `vendor/`.
- Kelas CSS komponen baru berawalan `v-` agar tidak bentrok dengan kelas layar lama (`.btn`, `.inp`, `.container`, dst.). Layar lama dibungkus dalam `.legacy-host` yang memetakan variabel lamanya (`--bg`, `--border`, `--surface-3`, …) ke token baru, sehingga layar lama ikut tema terang/gelap. Jangan menulis ulang CSS lama; hanya tambahkan pemetaan dan perbaikan kecil yang dibutuhkan.
- Semua teks baru berbahasa Indonesia lewat `ui/strings.js` (objek datar + `t(key, vars)`); istilah teknis (tag, batch, QC, build, patch) tidak diterjemahkan. Teks layar lama diterjemahkan di tempat (butir F).
- Aksesibilitas bukan tambahan: tombol punya label, fokus terlihat, urutan tab logis, kontras teks ≥ 4,5:1, target sentuh ≥ 44px, `prefers-reduced-motion` dihormati.
- Jangan menghapus kunci localStorage atau mengganti namanya.

## Butir

### F2-A — Dua mockup, lalu BERHENTI (butuh persetujuan pemilik)

Arah visual terpilih: **A "Workbench"**. Terang dan gelap otomatis; permukaan netral hangat; satu warna aksen; teks naskah besar dan lega; monospace hanya untuk ID baris dan tag; chip tag `<T1>` / `<BR>` sebagai pil tetap; warna status todo abu / draft kuning / done hijau / flag merah (selalu disertai ikon atau label, jangan hanya warna).

Buat mockup statis (HTML + CSS saja, tanpa JS kerangka, data contoh Jepang–Indonesia yang masuk akal) di `docs/design/mockups/`:

- Mockup 1 "Hangat": permukaan krem/abu hangat, aksen biru-hijau tua, tipografi serif lembut untuk teks naskah.
- Mockup 2 "Netral": permukaan abu dingin, aksen indigo, tipografi sans-serif.
- Masing-masing berisi layar **Beranda**, **Editor** (dua kolom JP | TL, konteks ±2 baris, chip tag, meter panjang/wrap, baris status), **Cek** (daftar isu per jenis), dan **Build** (preflight + tujuan keluaran), dalam mode terang dan gelap, pada tiga lebar (360, 768, 1440 px).
- Tangkap layar dengan Playwright ke `docs/design/mockups/shots/*.png` (device scale 2) dan buat `docs/design/mockups/index.html` yang menautkan semuanya.
- Tulis `docs/design/tokens-draft.md`: tabel token awal (warna per mode, skala tipografi 12/14/16/18/22, jarak grid 4px, radius 10/14px, gerak 120–200 ms, tinggi minimal sentuh 44px) untuk kedua mockup.

**Berhenti di sini.** Laporkan lokasi berkas dan minta pemilik memilih satu mockup (atau campuran) dan memberi koreksi. Jangan mengerjakan butir B sebelum jawaban pemilik tercatat di `docs/design/DECISION.md` (satu paragraf, ditulis Claude Code berdasarkan jawaban pemilik).

Commit: `docs: design mockups for shell direction`.

### F2-B — Token dan komponen dasar

1. `ui/tokens.css`: variabel CSS final sesuai keputusan (`--v-*`), mode terang/gelap lewat `@media (prefers-color-scheme)` dengan override `[data-theme="light|dark"]` di `<html>`; mode kepadatan `[data-density="comfy|compact"]`.
2. `ui/base.css`: reset kecil, tipografi, fokus, `prefers-reduced-motion`, utilitas tata letak.
3. Komponen Preact (`ui/components/*.js`, htm): `Button`, `IconButton`, `Field`/`Input`/`Textarea`, `Select`, `Tabs`, `Sheet` (panel samping/bawah), `Dialog`, `Toast`/`ToastHost`, `Progress`, `Chip`/`TagChip`, `StatusBadge`, `EmptyState`, `Tree` (sederhana), `VirtualList` (ukuran baris variabel; dasar untuk F3). Setiap komponen punya prop yang terdokumentasi di komentar kepala dan didaftarkan di halaman galeri.
   Komponen `Busy`/`Progress` menggantikan tampilan overlay `withBusy(label, fn, { onProgress })` di `ui/dom.js` dengan API yang sama (termasuk `data-testid="busy"`), dipakai untuk semua operasi lama (backup, restore, hapus proyek, impor, repack, pack/extract arsip, apply batch); mode tombol legacy `withBusy(btn, …)` dimigrasi ke sini.
4. Halaman galeri `ui/gallery.html` (hanya dev; tidak di SHELL dan tidak di deploy) memperlihatkan semua komponen dalam tema terang/gelap dan dua kepadatan. Perbarui `scripts/gen-shell.mjs` bila perlu agar mengabaikannya.
5. Selaraskan warna: `<meta name="theme-color">` per skema (`media=` terang/gelap) dan `manifest.json` `theme_color`/`background_color` ke token permukaan gelap hasil keputusan (satu-satunya perubahan `manifest.json` di fase ini).
6. Tes: `tests/ui-components.mjs` (Playwright, halaman galeri): tiap komponen dirender tanpa error konsol; tombol dan input dapat difokus dengan keyboard; `VirtualList` dengan 40.000 item menyisakan < 100 simpul DOM.

Commit: `feat: design tokens and base styles`, `feat: base UI components`, `test: component gallery checks`.

### F2-C — Kerangka: store, router, shell, pembungkus layar lama

1. `ui/store.js`: store reaktif kecil (±40 baris, tanpa dependensi): `createStore(initial)`, `get`, `set(partial)`, `subscribe`, dan hook `useStore(selector)`. Isi awal: proyek aktif, statistik, tema, kepadatan, status SW, antrean toast.
2. `ui/router.js`: router hash (`#/beranda`, `#/impor`, `#/editor`, `#/batch`, `#/cek`, `#/kamus`, `#/build`, `#/arsip`, `#/pengaturan`) dengan `useRoute()`. Pemetaan layar lama: Impor → `renderExtract`; Editor dan Cek → `renderTranslate` dengan `S.subtab = 'editor'` (sementara keduanya membuka layar yang sama; Cek terpisah baru ada di F3), Batch → `'batch'`, Kamus → `'glossary'`; sembunyikan bilah `.subtabs` lama di dalam `.legacy-host` karena navigasi sekarang dipegang shell; Build → `renderRepack`; Arsip → `renderArchive`. Migrasi `vien.tool`/`vien.subtab` ke rute awal sekali.
3. `ui/shell/`: `App` (rail kiri di ≥ 900px; bottom nav lima ikon di bawahnya dengan menu "Lainnya" untuk Impor, Kamus, Arsip, Pengaturan), `Header` (nama proyek + pemilih proyek yang membuka Sheet, pill progres, tombol Log, tombol Update SW, tombol Palet), `LegacyHost` (komponen yang menyiapkan `<div class="legacy-host container">`, memanggil fungsi layar lama pada `useEffect`, dan menyediakan fungsi gambar-ulang untuk layar itu saja).
4. Ubah `ui/state.js`: `render()` kini hanya meminta `LegacyHost` aktif menggambar ulang kontainernya (bukan seluruh halaman); `renderNav()` menjadi no-op yang memperbarui store; `refreshStats()` menulis ke store (pill progres dan strip progres dari store, bukan `$('#status-meta')`). Pertahankan semua ekspor yang dipakai layar lama agar `tests/ui-contract.mjs` hijau.
5. `index.html` disederhanakan menjadi `<div id="root">` + `#toast` + skrip modul; `app.js` memasang shell. Log (`logOut`) tetap berfungsi: panel Log sekarang `Sheet` yang menampilkan isi yang sama.
6. Tes: smoke F0 tetap lulus (selektor lewat `data-testid`); router: menavigasi ke setiap rute tidak menimbulkan error konsol; tombol kembali browser bekerja.

Commit: `feat: reactive store and hash router`, `feat: app shell with legacy screen host`.

### F2-D — Beranda, Pengaturan proyek, palet perintah

1. **Beranda** (`#/beranda`, rute awal bila proyek punya file): kartu ringkasan (total baris, selesai %, draft, flag, todo), progres per folder dan per file (daftar dapat dilipat, lencana status file dari `logStatus`), tombol utama "Lanjutkan menerjemah" (membuka Editor dengan filter `todo` pada file/folder pertama yang belum selesai), pintasan Impor/Build, ringkasan QC bila `ctx.qcCache` ada (jangan menjalankan QC otomatis). Bila proyek kosong: `EmptyState` dengan ajakan Impor.
2. **Pengaturan proyek** (`#/pengaturan`): bagian Proyek (nama, ganti proyek, baru, hapus, backup/restore dari modal Workspace yang dipindah), Penerjemahan (bahasa target `promptLang`/`qcPromptLang`, mode kutip, ukuran batch), Wrap (lebar, pemisah baris dengan semua opsi yang sudah ada di `resolveWrapSep`: `auto`, `lf`, `[n]`, `<br>`, `custom`), Impor (petunjuk format `.txt`: otomatis/Kirikiri/Artemis menggantikan `#engine-sel`; bahasa SCN dan AST; tanpa tag), Tampilan (tema terang/gelap/otomatis, kepadatan, ukuran teks naskah), Penyimpanan (info dari F1), Tentang (versi). Setiap perubahan tersimpan seketika dan menampilkan "Tersimpan".
3. **Hapus** `#engine-sel` dan `#lang-sel` dari header; `getEnginePrefs()` membaca `ctx.proj.settings.txtHint` (default 'auto'; migrasikan nilai `vien.engine` lama ke pengaturan proyek aktif sekali); bahasa target membaca `ctx.proj.settings.promptLang` (`vien.lang` hanya default untuk proyek baru). Tombol Formats dipindah ke Pengaturan > Impor ("Format yang didukung").
4. **Palet perintah** (`Ctrl+K` / `Cmd+K`, juga tombol di header): daftar aksi (pindah layar, ganti proyek, Backup, Fix All Tags, Find & Replace, ganti tema, buka Log) dengan pencarian ketik; navigasi keyboard penuh.
5. Tes: Beranda menampilkan angka yang sama dengan `ctx.proj.stats`; mengubah bahasa target di Pengaturan menulis ke proyek dan tidak mengubah proyek lain; migrasi `vien.engine` jalan sekali; palet bisa dibuka dan dijalankan dengan keyboard saja.

Commit: `feat: home dashboard`, `feat: project settings screen`, `feat: command palette`, `refactor: remove global engine and language selectors`.

### F2-E — Navigasi mobile dan tata letak responsif layar lama

1. Bottom nav dan menu Lainnya berfungsi di < 900px; rail dengan label di ≥ 1200px dan hanya ikon di 900–1199px. Safe-area (`env(safe-area-inset-*)`) dipakai di bottom nav.
2. Layar lama: perbaiki hal yang mematahkan di 360px tanpa menulis ulang: tabel file lebar → scroll horizontal di dalam pembungkus (bukan halaman); tombol `sm` → tinggi sentuh ≥ 44px di layar sentuh (`@media (pointer: coarse)`); modal lama → mengikuti lebar layar dengan padding aman. Tetapkan aturan di `.legacy-host` saja.
3. Pill progres dan Log di header tidak memecah baris di 360px (singkat jadi ikon + angka).
4. Tes Playwright: pada 360×800, 768×1024, 1440×900: untuk setiap rute `document.documentElement.scrollWidth <= window.innerWidth`; tidak ada elemen interaktif di dalam shell dengan tinggi < 44px pada `pointer: coarse` (emulasi `hasTouch`).

Commit: `feat: responsive navigation`, `fix: legacy screens fit small viewport`.

### F2-F — Indonesia penuh

1. Terjemahkan semua teks tampilan di layar lama dan modal ke bahasa Indonesia di tempat (label tombol, placeholder, toast, judul modal, pesan galat yang tampil ke pengguna). Istilah teknis (tag, batch, QC, build, patch, wrap, speaker, glosarium → "glosarium") tetap atau memakai padanan lazim. Jangan mengubah string yang menjadi **data** (nama kolom ekspor, format baris batch, prompt AI, nama berkas keluaran, pesan log yang diuji tes).
2. Buat daftar string yang sengaja tetap Inggris di `docs/design/strings-kept-en.md` dengan alasan satu baris.
3. Tes: `tests/ui-strings.mjs` memindai `ui/**/*.js` dan `index.html` untuk literal teks yang tampil (daftar putih untuk istilah teknis dan data) dan gagal bila menemukan kalimat Inggris umum (heuristik sederhana: kata-kata dari daftar kecil seperti "Cancel", "Delete", "Loading", "Failed", "Save"). Tes ini bukan penjaga sempurna; cukup menangkap yang lupa.

Commit: `chore: translate UI strings to Indonesian`.

### F2-G — Gerbang, tangkapan layar, rilis

1. Hapus kode mati: kelas CSS lama yang tidak dipakai lagi (`rg` untuk tiap kelas), fungsi `renderNav` tersisa, rujukan `#status-meta`/`#bar-fill`/`#nav`. Jangan menghapus gaya yang masih dipakai layar lama.
2. Tambah `@axe-core/playwright` (devDependency) ke smoke: nol pelanggaran `serious`/`critical` di Beranda, Pengaturan, dan Impor pada tema terang dan gelap.
3. Skrip `npm run shots` membuat tangkapan layar semua rute × tiga ukuran × dua tema ke `docs/design/shots/` (tidak di-commit; masuk `.gitignore`); pemilik meninjau manual.
4. Uji identitas simpul: setelah mengetik di editor lama dan menyimpan baris, simpul DOM rail, header, dan bottom nav **identik** (tidak dibuat ulang); pill progres berubah lewat store.
5. Naikkan versi ke 3.4.0 (`core/version.js`, `package.json`, `npm run gen:shell`); perbarui README (struktur `ui/`, `vendor/`).

Commit: `chore: remove dead UI code`, `test: accessibility and layout gates`, `chore: release 3.4.0`.

## Selesai bila (gerbang fase)

- Mengedit satu baris tidak membuat ulang rail/header/nav (tes identitas simpul); `render()` hanya menggambar ulang kontainer layar aktif.
- Nol pelanggaran axe `serious`/`critical` pada Beranda, Pengaturan, Impor (terang dan gelap); pemilik menjalankan Lighthouse Accessibility ≥ 90 dan menempelkan angkanya (catat di laporan, bukan di CI).
- Playwright di 360×800, 768×1024, 1440×900: tanpa scroll horizontal di semua rute; smoke F0/F1 lulus di dua lebar.
- Semua tes lama (golden, referensi, project, kontrak UI→core) hijau; `core/` tidak berubah kecuali `core/version.js`.
- Tangkapan layar tiap rute baru dilampirkan ke PR dan ditinjau pemilik.

## Jangan sentuh

`core/*` (kecuali `core/version.js`), semua `tests/*-ref.mjs`/`golden.mjs`, `tests/fixtures/*`, isi logika di `ui/editor.js`/`ui/batch.js`/`ui/extract.js`/`ui/repack.js`/`ui/archive.js` selain terjemahan string (F) dan perubahan yang dipaksakan oleh `render()` baru (C), `manifest.json` selain warna (B).

## Laporan akhir

Format di `CLAUDE.md`. Tambahkan: ukuran `vendor/` dan versi Preact/htm, daftar kelas/berkas CSS lama yang masih dipakai layar lama (bahan F3), dan daftar `data-testid` yang ada.

## Rencana rilis

Setelah semua butir digabung dan CI hijau, pemilik membuat tag `v3.4.0`. Jangan membuat tag.
