# F4 — Upgrade parser, extract, insert, repack

Cabang: `fase-4-parser` · Rilis: 3.6.0 · Ukuran: L · Delapan butir (A–H), satu sesi per butir, urut. Butir A–G hanya menyentuh `core/` dan `tests/`; butir H menyentuh UI dan baru boleh dikerjakan setelah F2 dirilis.

Syarat mulai: F1 dirilis (3.3.0). F4 boleh berjalan paralel dengan F2–F3 di cabang terpisah; berkas yang disentuh tidak bertabrakan (core vs ui) kecuali butir H.

## Tujuan

Menguatkan jantung alat tanpa mengubah keluaran yang sudah benar: registry engine yang bersih, verifikasi round-trip untuk semua engine (bukan hanya `.scn`), profil wrap yang bisa menangani game dengan kotak teks lebar-ganda atau berbasis piksel, lint karakter berbahaya per engine berdasarkan bukti, opsi keluaran yang sudah ada di kode tetapi tidak terjangkau, impor paralel yang tidak lagi menunggu 16 ms per file, dan paket diagnosa untuk berkas yang gagal parse.

**Aturan emas fase ini:** keluaran ekstrak dan repack default **byte-identik** dengan sebelum fase. Butir A membuat jaring pengaman untuk itu sebelum kode apa pun diubah.

## Baca dulu

- `CLAUDE.md`, `docs/PLAN.md` bagian 8 (butir 1–4, 6, 9, 10) dan bagian 11 (Fase 4).
- `core/engines/index.js` (seluruhnya, 187 baris), `core/engine-bridge.js`, `core/engine-worker.js`, `core/log.js`, `core/util.js` (`wrapText`, `cfg`, `maskTxtTags`), `core/qc.js`.
- `core/project.js`: `repackFile` (790), `importFolderBatch` (868), `updateFileSource` (347; sudah ditulis ulang di F1), `qcRun` (1026).
- Tanda tangan saja (jangan baca isinya) dari `core/engines/scn.js` (`extractFromScn`, `repackScn`, `verifyRepackedScn`, `_corruptOutput`), `kirikiri.js`, `txt.js`, `artemis.js`, `vntp.js`.
- `tests/golden.mjs`, `tests/project.mjs` (bangun fixture sintetis: `KS`, `TXT`, `ARTTXT`, `AST`, `VJ`, `SCN` via `tests/psb-builder.mjs`), `tests/psb-ref.mjs`.

## Fakta yang sudah diverifikasi

- `importScript(name, bytes, opts)` dan `exportScript(rec, translations, opts)` di `engines/index.js` adalah rantai `if` berdasarkan ekstensi; `detectKind` memilih `ks`, `txt`, `artemis-txt` (heuristik `looksLikeArtemisTxt` atau `txtHint`), `ast`/`ast-generic`, `scn`, `vntp`. `project.js` memanggil keduanya lewat `engine-bridge.js` (`runImportScript`/`runExportScript`), yang memakai **satu** Web Worker dengan fallback main-thread; tes Node selalu memakai fallback.
- Hanya `.scn` punya verifikasi mandiri (`verifyRepackedScn`, opsi `verify`, hook uji `_corruptOutput`). `repackFile` mengirim `verify: f.kind === 'scn'` dan hasilnya `{ verifyOk, verifyErrors, warnings }`.
- `repackFile` memanggil `fixTags(src, tgt)` secara diam-diam bila `checkTags` gagal, dan `convertJpQuotes` per mode kutip; tidak ada laporan berapa baris yang diperbaiki (D4).
- `wrapText(text, width, nl)` di `core/util.js` memecah per kata berdasarkan jumlah karakter terlihat (`<T#>` tidak dihitung) dan dipanggil langsung di dalam repack setiap engine (`artemis.js`, `kirikiri.js`, `txt.js`, `vntp.js`, `scn.js`). `util.js` sudah punya objek konfigurasi global `cfg` (`cfg.maskJpQuotes`) sebagai preseden pola "pengaturan modul". Engine membandingkan `wrapWidth > 0` sebagai angka.
- `encodeText` di `engines/index.js`: `enc = meta.enc`, kecuali `opts.textOut === 'utf16le'`; `encodeKs(text, enc)` hanya menangani `utf-16le` dan `utf-16be`; **untuk `shift-jis` dan `utf-8` ia memakai `TextEncoder` (UTF-8)**. Artinya berkas sumber Shift-JIS keluar sebagai UTF-8 **tanpa BOM** (BOM hanya ditambahkan bila sumber punya BOM). Apakah game bisa membaca itu tergantung game/Kirikiri; opsi `textOut: 'utf16le'` sudah ada di kode tetapi tidak bisa dipilih dari UI.
- `resolveWrapSep` mendukung `auto`, `lf`, `crlf`, `lit-n`, `[r]`, `[n]`, `<br>`, `rt2`, `custom` (+ `wrapSepCustom`); UI sekarang hanya menyimpan sebagian.
- `importFolderBatch`: berurutan, `await new Promise(r => setTimeout(r, 16))` per file (3.000 file ≈ 48 detik menganggur). `gid` diberikan berurutan lewat `p.nextGid++` di `addFile`, jadi urutan komit menentukan `gid`.
- Log: `createLog({cap, meta})`, `summarizeLog`, `hexHead`, `fnv1aHex`, `sha256Hex` di `core/log.js`.
- `qcRun` membuang isu `overflow` dan `quote`; `CRIT_TYPES = ['tag','tag_malformed','br','jepang']`. Jangan mengubah ini; tambahan baru dibuat sebagai daftar/jenis terpisah.
- `tests/ref/dump` (pembanding C++ untuk PSB) opsional dan hanya jalan di Linux dengan checksum cocok (F0).

## Aturan khusus fase ini

- Setiap perubahan lulus **snapshot karakterisasi** dari butir A tanpa mengubah berkasnya. Bila snapshot berubah, berhenti dan jelaskan; jangan menjalankan `--update` untuk membuatnya hijau.
- `scn.js` dan `artemis.js`: hanya dibungkus. Perubahan di dalamnya hanya yang disebut butir (hook kecil) dan harus minimal.
- Tidak ada dependensi runtime baru. Tidak ada perubahan format data penyimpanan (kecuali bidang opsional baru di record file/proyek yang dibaca dengan nilai bawaan).
- Semua pesan yang tampil ke pengguna berbahasa Indonesia.

## Butir

### F4-A — Jaring pengaman: snapshot karakterisasi (lakukan SEBELUM refactor apa pun)

1. `tests/snapshot-engines.mjs`: menghasilkan dan memverifikasi `tests/snapshots/engines.json`. Untuk setiap kasus (daftar kasus di dalam skrip): jalankan `importScript` dan simpan `{ kind, meta, lines (hash SHA-256 atas gabungan), tagStore (hash), entryCount, skipped }`; lalu `exportScript` dengan beberapa kombinasi terjemahan dan opsi dan simpan SHA-256 byte keluaran. Mode: tanpa argumen = verifikasi (gagal bila beda); `--update` menulis ulang (hanya dipakai di langkah ini, sekali).
2. Cakupan kasus minimum: tiap fixture sintetis dari `tests/project.mjs` (KS, TXT, ARTTXT, AST, JSON VNTP, SCN via `psb-builder`) ditambah variasi: CRLF vs LF, dengan/tanpa BOM, sumber Shift-JIS (encode manual dengan tabel kecil atau `TextDecoder`-terbalik — bila tidak mungkin tanpa dependensi, gunakan teks ASCII+bytes SJIS mentah), `txtHint` `artemis`/`kirikiri`, `astLang` ja/en/id, `scnLang` 0–1, `vntpFilter` on/off; terjemahan: tidak ada, sebagian, semua, dengan tag, dengan `<BR>`; opsi ekspor: `wrapWidth` 0/24/45, `wrapSep` `auto`/`lf`/`[n]`/`<br>`/`custom`, `textOut` `undefined`/`utf16le`, `rt2AsSpace`. Gunakan kombinasi yang masuk akal per engine, bukan hasil kali penuh; target ±150 kasus.
3. Jalankan `--update` pada kode **sekarang** (sebelum perubahan apa pun), commit `tests/snapshots/engines.json`, dan masukkan verifikasinya ke `npm test`. Tambahkan pemeriksaan bahwa berkas snapshot berubah hanya lewat commit khusus (komentar di kepala skrip).
4. Karakterisasi tambahan untuk fungsi proyek: `repackFile` pada fixture (byte keluaran + `translated/total/verifyOk`), `importFolderBatch` pada set 20 berkas (urutan `gid`, hash seluruh entri) — masukkan ke snapshot yang sama.

Commit: `test: characterization snapshots for engines and repack`.

### F4-B — Registry engine

1. `core/engines/registry.js`: `registerEngine({ id, label, exts, detect(name, ctx), extract(name, bytes, opts), repack(rec, translations, opts), verify?, caps })` dan `getEngine(kind)`, `detectEngine(name, bytes, opts)`, `listEngines()`. `caps` memuat flag yang sudah dipakai kode (mis. `wrap`, `rt2`, `needsDecode`). `kind` yang dikembalikan harus tetap: `ks`, `txt`, `artemis-txt`, `ast`, `ast-generic`, `scn`, `vntp`. `KIND_LABEL` diturunkan dari registry (ekspor tetap ada).
2. Pindahkan isi rantai `if` `importScript`/`exportScript` menjadi adaptor per engine (satu berkas kecil per engine di `core/engines/adapters/` atau di dalam berkas engine bila lebih rapi) **tanpa mengubah logika**; `importScript`/`exportScript` menjadi dispatcher tipis berdasarkan registry. Urutan deteksi harus sama persis dengan `detectKind` lama (ekstensi dulu, lalu heuristik `.txt`, lalu `.ast` struktural → generik).
3. Tidak ada perubahan pada `engine-bridge.js`/`engine-worker.js` selain impor jika diperlukan.
4. Tes: snapshot A hijau tanpa perubahan; tes baru `tests/registry.mjs`: setiap engine terdaftar dengan id unik; mendaftarkan engine palsu (ekstensi `.fake`) membuatnya dapat diimpor/diekspor lewat dispatcher tanpa menyentuh `index.js`; ekstensi tak dikenal tetap melempar `Ekstensi tidak dikenali`.

Commit: `refactor: engine registry with thin dispatchers`.

### F4-C — Verifikasi round-trip untuk semua engine + laporan tag

1. `core/engines/verify.js`: `verifyRoundTrip({ kind, name, original: bytes, output: bytes, translations, rec, opts })` → `{ ok, errors: [], warnings: [] }`. Ia mengimpor ulang `output` lewat `importScript` dengan opsi yang sama lalu memeriksa: (a) jumlah entri sama dengan yang asli; (b) `idx` urut dan sama; (c) untuk entri bertranslasi, teks terekstrak setelah dinormalkan (hapus pemisah baris wrap/`<BR>`/spasi ganda, bandingkan terhadap terjemahan yang diharapkan setelah transformasi `convertJpQuotes`/glosarium yang sama) sama; (d) tanda tangan tag (`tagDiff`/urutan `<T#>`) setiap entri sama dengan sumber; (e) nama speaker yang diharapkan; (f) untuk entri tak bertranslasi, teks sama dengan aslinya. Kasus yang tak bisa dibandingkan persis (mis. transformasi rt2) dicatat sebagai `warnings`, bukan `errors`.
2. `exportScript` menerima `opts.verify` untuk semua engine (kini hanya `.scn` yang menghormatinya); hasil lewat `opts.onRepackMeta({ verifyOk, verifyErrors, warnings })`. `.scn` tetap memakai `verifyRepackedScn` yang ada dan **ditambah** pemeriksaan umum; jangan menghapus yang lama. Hook uji `opts._corruptOutput(bytes)` berlaku untuk semua engine.
3. `repackFile` (project.js): kirim `verify: true` untuk semua jenis; tambahkan ke hasil: `fixedTags` (jumlah entri yang `fixTags`-nya mengubah teks), `quoteConverted` (jumlah baris yang berubah oleh `convertJpQuotes`), `verify: { ok, errors, warnings }`. Pertahankan bidang lama (`verifyOk`, `verifyErrors`, `warnings`) agar pemanggil lama tidak rusak. Simpan ringkasannya di `f.lastExportLog` seperti sekarang.
4. Opsi `verify: false` untuk melewatkan (kinerja) tersedia di opsi `repackFile` dan pengaturan proyek (`settings.verifyRepack`, default true).
5. Tes (`tests/verify.mjs`): untuk **setiap** engine pada fixture sintetis: repack normal → `ok`; lalu injeksi korupsi lewat `_corruptOutput` (potong keluaran di tengah; ubah satu karakter di terjemahan; hapus satu baris dialog; hapus satu `<T#>`; geser `idx`) → `ok === false` dengan pesan yang menunjuk entri; verifikasi tidak melaporkan positif palsu untuk kasus wrap dan `rt2`; `repackFile` melaporkan `fixedTags` benar pada terjemahan bertag rusak.

Commit: `feat: round-trip verification for all engines`, `feat: repack report for fixed tags and quote conversion`.

### F4-D — Profil wrap

Tujuan: satu fungsi wrap dipakai pratinjau editor dan repack, dengan mode yang cocok untuk game yang berbeda, tanpa mengubah hasil default.

1. `core/wrap.js` (murni): `normalizeWrapProfile(settingsOrProfile)` → `{ mode: 'chars'|'wide'|'pixels', width, maxLines?, wideWeight?: 2, advance?: { default, map: { 'a': 7.2, ... } } }`. Bawaan: `mode: 'chars'`, `width = settings.wrapWidth || 0`.
   - `chars`: persis perilaku `wrapText` sekarang (hitung karakter terlihat; `<T#>` tidak dihitung).
   - `wide`: setiap karakter lebar-penuh (CJK, fullwidth forms) bernilai `wideWeight`, lainnya 1; `<T#>` 0.
   - `pixels`: lebar = jumlah `advance.map[ch] ?? advance.default`; tabel dibuat dari luar (UI mengukur lewat Canvas dan menyimpan tabelnya; inti tetap murni dan bisa diuji di Node).
   - `maxLines`: tidak memotong teks; hanya dilaporkan.
2. `wrapWith(profile)(text, width, nl)` mengembalikan fungsi dengan tanda tangan yang sama seperti `wrapText`; `analyzeWrap(text, profile, nl)` → `{ lines, maxWidth, overflowLines, overMaxLines }` untuk meter editor dan preflight.
3. Pemasangan tanpa menulis ulang engine: `util.js` `wrapText` mendelegasikan ke `cfg.wrapProfile` bila diatur dan modenya bukan `chars`; jalur `chars`/tanpa profil **tidak boleh berubah satu byte pun**. `exportScript` mengatur `cfg.wrapProfile` tepat sebelum bagian repack yang sinkron dan **selalu** menghapusnya di `finally` (tidak ada `await` di antara atur dan hapus, jadi aman terhadap interleaving). Untuk `.scn`, atur di sekitar pemanggilan `repackScn` saja.
4. Pengaturan: `p.settings.wrapProfile` (opsional) dan override per file `f.wrapProfile` (opsional); resolusi: file → proyek → `{ mode: 'chars', width: wrapWidth }`. `repackFile` menyelesaikan profil dan mengirimkannya lewat opsi; `wrapWidth` numerik tetap dikirim agar engine yang membandingkan `wrapWidth > 0` tidak berubah.
5. Tes (`tests/wrap.mjs`): snapshot A tetap hijau (default tak berubah); mode `chars` sama persis dengan `wrapText` lama pada 2.000 string acak (properti); `wide` menghitung kana/kanji 2; `pixels` dengan tabel palsu memecah di titik yang benar; **properti**: tidak ada baris melebihi batas selama tidak ada satu kata tunggal yang lebih panjang dari batas; `<T#>`/`<BR>` tidak terpotong dan jumlah tag sama sebelum/sesudah wrap; `cfg.wrapProfile` selalu direset setelah `exportScript` bahkan saat engine melempar error.

Commit: `feat: wrap profiles (chars, wide, pixels)`, `feat: per-project and per-file wrap profile resolution`.

### F4-E — Lint karakter berbahaya berbasis bukti + opsi keluaran

1. **Temukan bahayanya dulu, jangan menebak.** Tulis skrip `tests/hazards.mjs` (bukan bagian `npm test`; dijalankan manual dan hasilnya dicatat) yang untuk setiap engine dan setiap karakter/urutan kandidat — `[ ] { } < > " ' \ / % ; * @ # | $ \` ~ ^ & =`, tab, `\r`, `\n`, `\u0000`, kontrol `\u0001–\u001f`, ` `, ` `, `﻿`, pasangan surrogat tunggal, dan urutan seperti `[l]`, `%x;`, `<T9>`, `{"rt2"}`, `\"`, baris yang diawali `;`/`*`/`@` — membuat terjemahan `"A<c>B"` untuk satu entri fixture, menjalankan `exportScript` lalu `importScript` + `verifyRoundTrip` (F4-C), dan mencatat apakah (i) melempar, (ii) verifikasi gagal, (iii) entri lain ikut bergeser/rusak. Simpan hasilnya di `docs/engine-hazards.md` sebagai tabel per engine (karakter → akibat → bukti singkat). Hanya hal yang **terbukti** oleh kode atau tes yang masuk lint.
2. `core/lint.js`: `lintTranslation({ kind, meta, src, tgt })` → `[{ type: 'engine_unsafe', code, desc, fix?: (text) => text }]` dengan aturan dari `docs/engine-hazards.md` (mis. escape/penggantian otomatis untuk karakter yang aman diganti, peringatan untuk yang tidak). Tambahkan `engine_unsafe` ke `ISSUE_LABEL` ("KARAKTER BERBAHAYA") dan ekspor `BLOCKING_TYPES = [...CRIT_TYPES, 'engine_unsafe']` di `core/qc.js` **tanpa** mengubah `CRIT_TYPES`. `validate(raw, tl, opts)` menerima `opts.kind`/`opts.meta` opsional; bila ada, menjalankan lint; `qcRun` meneruskan `kind` file per entri. Perilaku tanpa opsi baru tidak berubah (tes lama hijau).
3. `fixEngineUnsafe(kind, meta, tgt)` untuk perbaikan otomatis yang aman; `qcFixTags` tidak berubah; tambahkan `qcFixUnsafe(store, pid, ids)` di `project.js` (satu batch + riwayat undo seperti operasi massal F1).
4. **Opsi keluaran** (butir 10, sisi core): `textOut` mendukung `'auto'` (perilaku sekarang), `'utf8'`, `'utf8bom'`, `'utf16le'`; `'auto'` harus byte-identik dengan sekarang. `repackFile` meneruskan `p.settings.textOut` dan `p.settings.wrapSep`/`wrapSepCustom` (sudah). Tambahkan peringatan `warnings` pada hasil repack: "Sumber Shift-JIS dikeluarkan sebagai UTF-8 tanpa BOM; periksa apakah game membacanya (pilihan: UTF-8 BOM, UTF-16LE)" bila `meta.enc === 'shift-jis'` dan `textOut` auto. Dokumentasikan semantik masing-masing nilai di komentar kepala `engines/index.js`.
5. Tes: tiap aturan lint punya tes positif/negatif dari tabel bahaya; `validate` tanpa opsi baru identik dengan sebelumnya (snapshot hasil `qcRun` atas fixture); `textOut` tiga nilai baru menghasilkan BOM/encoding yang benar; `'auto'` identik dengan snapshot A.

Commit: `docs: engine hazard evidence table`, `feat: engine_unsafe lint with safe fixes`, `feat: text output encoding options`.

### F4-F — Pool worker, impor paralel, lewati bila tidak berubah

1. `core/engine-bridge.js`: ganti satu worker dengan **pool** (`min(3, max(1, hardwareConcurrency - 1))`), antrean FIFO, `transfer` buffer bila aman, pemulihan worker yang mati (permintaan tertunda ditolak dengan `WORKER_UNAVAILABLE` lalu fallback main-thread seperti sekarang). Tes Node tetap lewat fallback; tambahkan tes pool dengan `Worker` palsu yang mensimulasikan kegagalan.
2. `importFolderBatch`: hapus `setTimeout(16)`. Ganti dengan: parse paralel (sampai ukuran pool) di depan, **komit berurutan sesuai urutan file terurut** (agar `gid` tetap deterministik dan identik dengan sebelumnya); sela napas UI hanya bila sudah lewat ±12 ms sejak sela terakhir (`scheduler.yield()` bila ada, kalau tidak `setTimeout(0)`); di Node tanpa penantian. `onProgress`, `signal`, `dryRun`, `onDuplicate` berperilaku sama. Batasi byte yang sedang diproses di memori (mis. ≤ 64 MB antrean parse) agar impor folder besar tidak menumpuk memori di Android.
3. **Lewati bila tidak berubah**: simpan `srcHash` (SHA-256, `core/log.js sha256Hex`) dan `parseSig` (tanda tangan opsi parse: `txtHint`, `vntpFilter`, `scnLang`, `astLang`, dan `PARSER_REV`) di record file; `updateFileSource`/impor ulang dengan hash dan tanda tangan sama mengembalikan laporan `unchanged` tanpa parse dan tanpa menulis apa pun. `reparseStoredFiles` melewati file yang `srcHash` dan `parseSig` sama **kecuali** parser berubah (`PARSER_REV` konstanta di `core/version.js`; naikkan bila logika ekstraksi berubah) atau pengguna meminta paksa.
4. Tes: impor 3.000 berkas sintetis kecil ke toko memori selesai dalam waktu yang diukur tanpa 48 detik menganggur (catat angka; batas lulus dari hasil ukur); hasil `gid`/entri **identik** antara impor paralel dan berurutan (hash seluruh entri); `signal.abort` menghentikan di tengah tanpa meninggalkan file separuh tertulis; berkas yang hash-nya sama tidak memanggil `importScript` (hitung dengan pembungkus); snapshot A hijau.

Commit: `feat: engine worker pool`, `perf: parallel folder import with ordered commit`, `feat: skip re-parse for unchanged files`.

### F4-G — Paket diagnosa (sisi core Parser Lab)

1. `core/diagnostics.js`: `buildDiagnostics(name, bytes, opts)` → objek JSON berisi: nama, ukuran, `head16`, `sha256`, hasil deteksi engine (kind + alasan: ekstensi/heuristik yang cocok), `meta` (enc, bom, crlf; untuk `.scn`: mdf, strategi yang dipakai A–D dan alasan strategi lain gagal bila log punya, `scnLang`/`scnLangCount`), jumlah entri, `skipped` (baris terlewat + alasan), ringkasan peta mask tag (jumlah tag per entri, 20 contoh), 20 entri pertama (`idx`, nama, teks termask), dan isi `log` (maksimum 200 entri). Rentang byte per entri hanya bila engine sudah menyediakannya; **jangan** menambah pelacakan offset ke engine di fase ini — tandai `byteRanges: 'tidak tersedia'`.
2. `diagnosticsToText(packet)`: teks ringkas untuk disalin ke laporan bug; tidak memuat teks naskah penuh (hanya 20 entri pertama dipotong 80 karakter).
3. Fungsi diagnosa tidak menulis apa pun ke penyimpanan.
4. Tes: satu paket per engine pada fixture; nilai deterministik (hash, jumlah entri); tidak ada teks > 80 karakter di `diagnosticsToText`; kegagalan parse menghasilkan paket dengan `error` terisi (bukan melempar).

Commit: `feat: parser diagnostics packet`.

### F4-H — Permukaan UI (hanya setelah F2 dirilis)

Syarat: shell F2 ada (`ui/shell`, `ui/components`, `ui/strings.js`, rute hash). Jika F2 belum dirilis, **lewati butir ini** dan kerjakan di awal F5 (catat di laporan).

1. **Parser Lab** (`#/lab`, di menu Lainnya): pilih berkas (file input/seret) atau berkas yang sudah ada di proyek; tampilkan paket `buildDiagnostics` dalam kartu (engine & alasan, encoding, strategi SCN, jumlah entri, baris terlewat, peta tag), daftar 20 entri pertama, log; tombol "Salin paket diagnosa" (`diagnosticsToText`) dan "Unduh JSON". Tidak menyimpan apa pun ke proyek.
2. **Pengaturan > Wrap**: mode (`Karakter`/`Lebar ganda`/`Piksel`), lebar, maksimum baris; untuk Piksel: pilih berkas font, ukur lebar karakter (Canvas `measureText` untuk set karakter dasar Latin+angka+tanda baca) → simpan tabel `advance`; pratinjau teks contoh; override per file dari menu file.
3. **Pengaturan > Keluaran**: `textOut` (Otomatis/UTF-8/UTF-8 BOM/UTF-16LE) dengan penjelasan satu kalimat dan peringatan Shift-JIS; `wrapSep` semua pilihan + kolom `custom`; "Verifikasi hasil repack" (`settings.verifyRepack`).
4. Meter editor (F3) beralih memakai `analyzeWrap` dengan profil efektif file; label isu `engine_unsafe` tampil di Cek dengan "Perbaiki yang aman".
5. Naikkan versi ke 3.6.0 (`core/version.js`, `package.json`, `npm run gen:shell`); perbarui README (bagian engine, wrap, keluaran, Parser Lab).
6. Tes Playwright: Parser Lab menghasilkan paket untuk `sample.ks`; mengubah mode wrap menyimpan ke proyek dan memengaruhi meter; pilihan `textOut` mengubah byte unduhan (BOM) pada repack fixture.

Commit: `feat: parser lab screen`, `feat: wrap profile and output settings UI`, `chore: release 3.6.0`.

## Selesai bila (gerbang fase)

- Snapshot karakterisasi (butir A) hijau tanpa perubahan di seluruh fase; `npm test` hijau.
- Verifikasi round-trip mendeteksi setiap korupsi yang disuntikkan untuk **setiap** engine (tes), tanpa positif palsu pada fixture normal, wrap, dan `rt2`.
- Profil wrap punya tes properti (tidak ada baris melewati batas kecuali satu kata tunggal lebih panjang dari batas; tag tidak terpotong; jumlah tag tetap); mode default byte-identik.
- Lint `engine_unsafe` hanya berisi aturan yang terbukti di `docs/engine-hazards.md`; bisa memblokir build (via `BLOCKING_TYPES`, dipakai F5) dan bisa di-override.
- Impor folder 3.000 berkas tidak lagi menganggur ±48 detik (angka terukur dicatat); `gid` identik dengan impor berurutan.
- Parser Lab menghasilkan paket diagnosa satu fixture per engine (butir H bila F2 sudah ada).
- Tes referensi C++ (`psb-ref`) tetap hijau bila tersedia, atau SKIP bila tidak.

## Jangan sentuh

Logika inti `core/engines/scn.js` dan `core/engines/artemis.js` (selain hook kecil yang disebut), `tests/golden.mjs` dan `tests/*-ref.mjs` expected values, `core/db.js`, `core/backup.js`, `core/qc.js` selain tambahan aditif yang disebut (`engine_unsafe`, `BLOCKING_TYPES`), `ui/*` kecuali butir H.

## Laporan akhir

Format di `CLAUDE.md`. Tambahkan: jumlah kasus snapshot, tabel ringkas `docs/engine-hazards.md` (per engine: berapa karakter berbahaya terbukti), angka impor 3.000 berkas sebelum/sesudah, dan butir yang ditunda (mis. H bila F2 belum ada).

## Rencana rilis

Setelah butir A–H digabung dan CI hijau, pemilik membuat tag `v3.6.0`. Jangan membuat tag.
