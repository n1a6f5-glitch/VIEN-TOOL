# F3-I — Rapikan tanda baca Jepang di terjemahan

Cabang: `fase-3i-tanda-baca` (dari `main` setelah F3 dirilis) · Rilis: 3.5.1 · Ukuran: S · Satu sesi, satu butir.

Syarat mulai: F3 dirilis (3.5.0): `ReplaceSheet` (`ui/ganti/`), `core/services/replace.js`, `replaceInEntry`, riwayat undo F1, `scanEntries` (F3-A).

## Masalah

Hasil AI (dan kadang sumber) membawa tanda baca Jepang ke teks Latin: `。` (kuten, titik berlubang), `、`, `・`/`･` (nakaguro, titik di tengah baris, sering dari `・・・`), karakter lebar penuh (`！？．，：；（）`, angka dan huruf lebar penuh), spasi ideografis `　`, dan kadang `…` yang di font Jepang tampil di tengah baris. Hari ini pemilik membetulkannya dengan Find & Replace satu per satu.

## Tujuan

Satu aksi "Rapikan tanda baca": pratinjau per baris, kecualikan baris, satu langkah Urungkan, aman terhadap tag. Fungsi murninya dipakai ulang di F5 untuk hasil AI.

## Baca dulu

- `CLAUDE.md`, `ui/ganti/ReplaceSheet.js`, `core/services/replace.js`, `core/project.js`: `replaceSafeSegments`, `replaceInEntry`, `replaceInTranslations` (pola snapshot undo, label riwayat, statistik, `commitEntryOps`), `convertJpQuotes`.
- `core/qc.js`: `CJK_RE`, aturan `jepang`.
- `tests/replace.mjs`, `tests/e2e-replace.mjs` (pola tes dua adapter, bukti mutasi, tes Batal, axe, 360 px).

## Fakta yang sudah diverifikasi

- Kutip `「」『』` **sudah ditangani** saat keluaran lewat `convertJpQuotes` dan pengaturan `quoteMode` (`keep`/`ascii`/`curly`); terjemahan tersimpan tidak diubah. **Butir ini tidak boleh menyentuh `「」『』`.**
- Aturan Cek `jepang` hanya menyala bila `nt >= 4` atau (`ns >= 3` dan `nt > 0.5 × ns`), jadi satu-dua `。` nyasar **tidak** terlihat di Cek. Butir ini menutup celah itu tanpa mengubah `qcRun`/`validate`.
- `CJK_RE = [　-ヿ一-鿿＀-￯]` sudah mencakup semua karakter di bawah kecuali `…` (U+2026).
- `replaceSafeSegments` memisah teks di `<T#>`/`<BR>` dan hanya mengubah potongan di antaranya. Cara itu dipertahankan.

## Aturan

- `qcRun`, `validate`, `convertJpQuotes`, `replaceInTranslations` tidak berubah perilaku. Tes lama hijau tanpa diubah.
- Teks UI lewat `ui/strings.js`; `data-testid` stabil.
- Terapkan hanya ke terjemahan (`tgt`), bukan nama speaker dan bukan sumber.
- Idempoten: menjalankan dua kali sama dengan sekali.

## Butir

1. **Core murni** `core/services/punctuation.js`: `normalizePunctuation(text, { rules })` → `{ out, count, byRule }`. Bekerja per potongan di antara tag (pakai pemisah yang sama dengan `replaceSafeSegments`; ekspor pembantu kecil bila perlu). Aturan (urutan penting; tiap aturan punya `id` dan bisa dimatikan):

   | id | Cari | Ganti | Bawaan |
   |---|---|---|---|
   | `ellipsis-dots` | `[・･]{2,}` dan `。{2,}` | `...` | aktif |
   | `kuten` | `。` | `.` | aktif |
   | `touten` | `、` | `,` | aktif |
   | `fullwidth` | U+FF01–FF5E (kurangi 0xFEE0: `！？．，：；（）０-９Ａ-Ｚａ-ｚ～` dst.) | padanan ASCII | aktif |
   | `ideo-space` | `　` | spasi | aktif |
   | `ellipsis-char` | `…{1,2}` | `...` | **mati** (opt-in) |
   | `prolonged` | `ー` | `-` | **mati** (opt-in; bisa sah di nama) |

   `・` tunggal (mis. pemisah nama `ジョン・スミス`) **tidak diubah otomatis**; hitung dan laporkan sebagai "perlu dicek" di pratinjau. Jangan menambah perilaku spasi baru; `fixTagSpacing` yang sudah dipakai `replaceSafeSegments` tetap berlaku seperti di Find & Replace.
2. **Aksi massal core** (di `core/project.js`, memakai `undoItem`/`commitEntryOps` seperti `replaceInTranslations`): `normalizePunctuationInTranslations(store, pid, { rules, fids/fid/folder, excludeIds })` → `{ replacedEntries, occurrences }`; satu item riwayat, label "Rapikan tanda baca (N baris)". `previewPunctuation(store, pid, opts, { limit, signal, onProgress })` di `core/services/punctuation.js` memakai `scanEntries` dan fungsi per baris yang **sama** dengan aksi massal (pola `replaceInEntry`), mendukung batas 200 dengan total benar, pembatalan, dan kemajuan.
3. **UI**: mode kedua di `ReplaceSheet` ("Ganti" | "Rapikan tanda baca"), memakai ulang daftar pratinjau, kotak centang per baris, scope Tree, kemajuan + Batal, hasil, dan `UndoButton`. Daftar aturan sebagai kotak centang (bawaan seperti tabel), jumlah kecocokan per aturan, dan baris info "N baris berisi ・ tunggal (periksa manual)". Perintah palet "Rapikan tanda baca" dan tombol di layar Cek membuka sheet pada mode ini. Semua aturan Find & Replace yang sudah ada tetap (debounce 500 ms, satu pindai berjalan, tombol aktif hanya bila pratinjau segar, pratinjau basi setelah Ganti/Urungkan/`dataRev`).
4. **Tes**:
   - `tests/punctuation.mjs` (masuk `npm test`, dua adapter): tabel kasus per aturan; `<T#>`/`<BR>` tidak pernah berubah (bandingkan `match(TAG_RE)` sebelum/sesudah untuk tiap kasus); idempoten; teks tanpa tanda baca Jepang tidak berubah; `「」『』` tidak berubah; `・` tunggal tidak berubah tetapi terhitung; pratinjau = hasil aksi massal untuk semua kombinasi aturan dan scope; Urungkan memulihkan; batas 200 dengan total benar; pembatalan.
   - `tests/e2e-punctuation.mjs` (masuk `npm run smoke`): alur sheet end-to-end di browser, satu baris dikecualikan, Urungkan, axe tanpa `serious`/`critical`, lebar 360 px, dan 40.000 baris tidak membekukan UI (Batal < 200 ms; laporkan waktu pindai).
   - **Bukti mutasi** dilaporkan: (a) aturan jalan tanpa pemisah tag; (b) `excludeIds` diabaikan; (c) aturan `ellipsis-dots` dijalankan setelah `kuten`.
5. **Rilis kecil**: versi 3.5.1 (`core/version.js`, `package.json`, `npm run gen:shell`). Perbarui README bagian struktur UI. Di pack dokumen: tambah baris F3-I di tabel `docs/prompts/README.md`, dan satu butir di F5-A: `planBatchApply` memanggil `normalizePunctuation` (opsi `punct`, bawaan aktif) pada tiap balasan AI, menandai `flags: ['punct']`, dan pratinjau diff menampilkannya.

Commit: `feat: japanese punctuation cleanup`, `chore: release 3.5.1`, `docs: note punctuation cleanup in prompt pack`.

## Selesai bila

- Satu aksi merapikan `。 、 ・・・` dan karakter lebar penuh di seluruh proyek, dengan pratinjau dan satu langkah Urungkan; tag tidak pernah berubah.
- `「」『』`, nama speaker, dan sumber tidak tersentuh.
- 40.000 baris: UI tetap merespons; angka pindai dilaporkan.
- Semua tes lama hijau; `qcRun`/`validate` tidak berubah.

## Jangan sentuh

`core/qc.js`, `core/engines/*`, `convertJpQuotes`, perilaku `replaceInTranslations`.

## Laporan akhir

Format di `CLAUDE.md`. Tambahkan: waktu pindai 40.000 baris, hasil bukti mutasi, dan jumlah `・` tunggal yang ditemukan pada proyek uji.
