# F3 — Editor, Cek, Kamus, Find & Replace

Cabang: `fase-3-editor` · Rilis: 3.5.0 · Ukuran: L · Delapan butir (A–H), satu sesi per butir, urut.

Syarat mulai: F2 dirilis (3.4.0): shell baru, komponen dasar (`VirtualList`, `Sheet`, `Chip`, …), router hash, `ui/store.js`.

## Tujuan

Bangun ulang empat layar kerja inti di atas design system baru, memakai fungsi core yang sudah ada dan teruji: **Editor** (dua kolom JP | TL, daftar virtual, konteks baris, chip tag yang bisa diklik, meter panjang/wrap, autosave dengan penanda tersimpan, pintasan keyboard, mode fokus di HP), **Cek** (QC per jenis dengan lompat ke baris, perbaikan sekaligus, ekspor batch QC, baris yatim dan "sumber berubah" dari F1), **Kamus** (glosarium, speaker, VNDB), dan **Find & Replace** (pratinjau per baris, kecualikan baris, urungkan). Setelah ini layar lama untuk empat hal itu dihapus.

Logika core dipertahankan; tambahan core hanya yang disebut di butir A.

## Baca dulu

- `CLAUDE.md`, `docs/PLAN.md` bagian 4 (U2, U6), 6 (pintasan), 7, 11 (Fase 3), `docs/design/DECISION.md` dan `docs/design/tokens-draft.md`.
- `ui/editor.js` (209 baris, layar lama: paging, kartu, tombol QC/Fix Tags, `convertJpQuotes`), `ui/batch.js` bagian subtab `glossary` dan `editor`, `ui/modal.js` (`openFindReplaceModal` dari F0).
- `ui/components/*` dan `ui/store.js`, `ui/router.js`, `ui/shell/*` (F2).
- `core/project.js`: `listEntriesPage` (539), `listEntries`, `setTranslation` (592), `qcRun` (1026), `qcFixTags`, `exportQcBatch` (648), `scanSpeakerNames`, `vndbGlossaryDraft`, `setGlossary`, `reapplyGlossary`, `renameSpeakerGlobally`, `replaceInTranslations`, `countSafeMatches`, `convertJpQuotes` (754), API orphan dan riwayat dari F1 (`listOrphans`, `reattachOrphan`, `canUndo`, `undoApply`).
- `core/qc.js` (`validate`, `ISSUE_LABEL`, `CRIT_TYPES`, `tagDiff`, `maxVisibleSegmentLen`), `core/db.js` (`queryEntries`, `matchEntryFilter`).

## Fakta yang sudah diverifikasi

- Layar lama memuat 40 kartu per halaman dengan satu `<textarea>` per kartu dan menyimpan pada `change`; tombol Done memuat ulang halaman.
- `listEntriesPage` memakai jalur kursor berindeks (`pid_gid`, `pid_status_gid`, `fid_gid`) bila tanpa `q`/`onlyChoices` dan `knownTotal` tersedia; dengan `q` atau `onlyChoices` ia memanggil `getAll` pada seluruh indeks **setiap halaman** (O(n) per halaman) dan menyaring di JS. Itu tidak cukup untuk daftar virtual 40.000 baris dengan pencarian.
- `qcRun` mengembalikan `[{ entry, issues, critical }]` dan **membuang** isu `overflow` dan `quote` secara sengaja (tes lama menegaskan kutip ganjil tidak dilaporkan). Jenis isu yang muncul: `tag`, `tag_malformed`, `br`, `jepang`, `gls` (dan `name` hanya bila `checkName`, tidak dipakai). `CRIT_TYPES = ['tag','tag_malformed','br','jepang']`. Label ada di `ISSUE_LABEL`. Jangan mengubah perilaku ini di F3 (isu wrap/overflow berbasis profil baru datang di F4/F5).
- `setTranslation(store, id, { tgt, tgtName, status, autoFix })` memeriksa tag, mengubah status (`flag` bila tag tidak cocok, kembali `draft` bila sudah cocok), memperbarui statistik file/proyek. Setelah F1, penulisan entri + statistik atomik.
- Entri bisa punya `note` (alasan flag) dan, setelah F1, `srcWas` (sumber lama saat pencocokan `similar`); `setTranslation` menghapus `srcWas` ketika status menjadi `done`.
- `wrapText(text, width, nl)` (`core/util.js`) memecah per kata berdasarkan jumlah karakter terlihat (tag `<T#>` tidak dihitung). Lebar wrap proyek ada di `p.settings.wrapWidth` (0 = mati). Profil wrap baru datang di F4; di F3 meter memakai hitungan karakter yang sama.
- Ada `ui/dom.js` `toast`, `logOut`; dari F2 ada `ToastHost` dan panel Log.

## Aturan khusus fase ini

- Semua teks Indonesia lewat `ui/strings.js`. Semua komponen interaktif punya `data-testid` stabil (`editor-row`, `editor-tl`, `editor-status`, `editor-save-indicator`, `qc-group-<type>`, `qc-fix-all`, `glossary-row`, `fr-preview-row`, …).
- Tidak ada panggilan langsung `store.*` dari komponen UI; UI memanggil fungsi `core/project.js` atau layanan di `core/services/*`.
- Tidak boleh memuat semua entri proyek ke memori UI untuk menampilkan daftar. Daftar virtual membaca jendela (±100 baris + 2 baris konteks di tiap sisi).
- Setiap aksi yang mengubah banyak baris (Fix tags, Ganti semua, Terapkan batch, Rename speaker) harus muncul di riwayat undo F1 dan bisa diurungkan dari tombol "Urungkan" yang menampilkan labelnya.

## Butir

### F3-A — Dukungan core untuk daftar besar (satu-satunya perubahan core di fase ini)

1. `core/db.js` kedua adapter: `store.getMany(table, ids)` (urutan sesuai `ids`, hilang → `undefined`), dan `store.scanEntries(pid, { fid, fids, status, gidFrom }, onChunk, { chunk = 2000 })` yang membaca lewat **satu kursor** pada indeks yang sesuai dan memanggil `onChunk(arrayEntri)` per potongan sambil memberi napas (`setTimeout 0`) antar potongan; `onChunk` boleh mengembalikan `false` untuk berhenti.
2. `core/search.js` (baru): `searchEntryIds(store, pid, { fid, fids, folder, status, q, onlyChoices, signal })` → `{ ids: string[] (urut gid), total }`, memakai `scanEntries` sekali jalan dan fungsi pencocokan yang sama dengan `matchEntryFilter` (ekspor dari `db.js` bila belum). Mendukung pembatalan (`signal`). Tidak menyimpan cache; cache ada di UI (kunci: filter + `ctx.qcRev`).
3. `core/project.js`: `getEntryWindow(store, pid, { ids, start, count, context = 2 })` yang mengembalikan entri `ids[start-context .. start+count+context)` memakai `getMany`, ditandai mana yang konteks; dan varian tanpa `ids` untuk jalur tanpa filter (kursor `listEntriesPage`).
4. Tes (`tests/search.mjs`, masuk `npm test`, dua adapter): hasil `searchEntryIds` identik dengan `listEntries(..., { q })` untuk beragam filter; urut `gid`; `getEntryWindow` mengembalikan konteks yang benar di tepi awal/akhir; pembatalan berhenti cepat; `scanEntries` tidak memuat semua entri sekaligus (pembungkus penghitung membuktikan potongan ≤ ukuran chunk).

Commit: `feat: getMany and scanEntries on stores`, `feat: entry id search for large lists`.

### F3-B — Inti Editor: daftar virtual, baris, autosave

1. `ui/editor/EditorList.js`: memakai `VirtualList` (F2) dengan tinggi baris variabel (`ResizeObserver`), jangkar scroll saat tinggi berubah, tombol "ke baris #gid" dan "ke baris yang belum diterjemahkan". Sumber data: tanpa filter → jalur kursor; dengan filter/pencarian → daftar id dari `searchEntryIds` (cache per filter, dibuang bila `ctx.qcRev` berubah atau ada penulisan yang mengubah kecocokan).
2. `ui/editor/EntryRow.js`: kolom JP (teks sumber dengan tag sebagai `TagChip`, speaker JP) dan kolom TL (`textarea` tumbuh otomatis, kolom nama speaker TL, `StatusBadge` yang bisa diubah lewat menu: todo/draft/done/flag). Di layar < 900px kolom ditumpuk (JP di atas). Baris konteks ±2 (redup, hanya baca) di atas/bawah baris aktif.
3. **Autosave**: ketik → status penanda "Mengetik…" → debounce 700 ms → `setTranslation` → "Tersimpan ✓" (atau "Gagal menyimpan — coba lagi" dengan tombol). Navigasi/penutupan tab dengan perubahan belum tersimpan memicu penyimpanan segera (`visibilitychange`, `pagehide`) dan `beforeunload` hanya bila ada yang gagal. Tombol Done tidak memuat ulang daftar; ia mengubah status baris itu saja dan memperbarui statistik lewat store.
4. Perbarui statistik di header/Beranda lewat `ui/store.js` setelah tiap penyimpanan (tanpa menghitung ulang seluruh proyek).
5. Tes Playwright (`tests/e2e-editor.mjs`, masuk `npm run smoke`): impor `sample.ks`, ketik, tunggu "Tersimpan", muat ulang halaman, nilai tetap; tombol Done tidak membuat ulang simpul baris lain (identitas simpul); penyimpanan gagal (toko disabotase lewat `page.evaluate`) menampilkan pesan dan data tetap di textarea.

Commit: `feat: virtual editor list`, `feat: entry row with autosave`.

### F3-C — Editor: pohon file, filter, pintasan, meter, mode fokus

1. Panel kiri (desktop) / sheet (HP): `Tree` file dan folder dengan bilah progres mini dan hitungan status; memilih node mengatur scope (kompatibel dengan `S.fid`/`S.folder`).
2. Bilah filter: status (semua/todo/draft/done/flag), "hanya pilihan" (`onlyChoices`), kotak cari (debounce 250 ms, menampilkan jumlah hasil), pemilih urutan tidak diperlukan (selalu `gid`).
3. Pintasan: `Ctrl+Enter` simpan + tandai selesai + pindah ke baris berikutnya (`todo`/`draft` berikutnya bila dipegang `Shift`); `Alt+↑/↓` baris sebelum/sesudah; `Ctrl+F` fokus kotak cari; `Ctrl+K` palet (F2); `Esc` keluar dari textarea; `Ctrl+Shift+T` sisipkan tag berikutnya yang belum ada di TL. Tampilkan bantuan pintasan di `Sheet` (tombol `?`). Semua tombol punya tooltip dan label aksesibel.
4. `TagChip` di kolom JP: klik menyisipkan tag di posisi kursor TL; tag yang sudah ada di TL tampil redup; tag yang hilang/berlebih ditandai dengan ikon, bukan hanya warna.
5. Meter panjang/wrap di bawah TL: jumlah karakter terlihat per segmen (`maxVisibleSegmentLen`) dibanding `wrapWidth` proyek; bila di atas batas, tampil peringatan lembut (bukan error) dan tombol "Wrap otomatis" yang memakai `wrapText` dengan pemisah proyek (`resolveWrapSep`, dari `core/engines`) — jangan menambah aturan wrap baru.
6. Baris dengan `note` menampilkan alasan; baris dengan `srcWas` menampilkan diff kecil sumber lama vs baru dengan tombol "Terjemahan masih cocok" (status `draft`, hapus `srcWas`) dan "Perlu direvisi".
7. **Mode fokus (HP)**: mengetuk baris membuka `Sheet` layar penuh dengan teks lebih besar, konteks ±2, tombol Sebelumnya/Berikutnya dan Simpan & lanjut; keyboard virtual tidak menutupi textarea (`visualViewport`).
8. Tes: pintasan berjalan (Playwright keyboard); alur penuh impor→terjemah→selesai hanya dengan keyboard; meter tampil pada TL melebihi batas; chip menyisipkan tag di posisi kursor.

Commit: `feat: editor file tree and filters`, `feat: editor shortcuts, tag chips, wrap meter`, `feat: mobile focus mode`.

### F3-D — Cek

1. Layar `#/cek`: jalankan `qcRun` (scope dari Tree/filters, kemajuan lewat `onProgress`, bisa dibatalkan lewat `signal`); hasil dikelompokkan per jenis (urut: kritis dulu) dengan hitungan, `ISSUE_LABEL`, dan deskripsi. Tidak otomatis jalan saat layar dibuka bila ada cache valid (`ctx.qcCache`).
2. Daftar isu per kelompok memakai `VirtualList`; mengetuk isu membuka Editor pada baris itu (`#/editor?gid=…`), dan di desktop menampilkan baris di panel inspector kanan dengan perbaikan cepat.
3. "Perbaiki semua" untuk `tag`, `tag_malformed`, `br` memakai `qcFixTags` (via `fixAllTags` dari F0 dengan scope) dan melaporkan jumlah; sisanya perbaikan manual. Setiap perbaikan massal masuk riwayat undo dan menyegarkan hasil Cek tanpa menjalankan ulang semuanya (hapus isu yang teratasi dari cache).
4. "Ekspor batch QC ke AI": panel yang memakai `exportQcBatch` (opsi `targetMode`, `issueFilter`, `from`, `count`, bahasa prompt dari proyek), tombol salin, dan tempel balasan memakai alur `applyBatch` yang sudah ada (pratinjau diff menyusul di F5).
5. Dua kelompok tambahan di luar `qcRun`: **Sumber berubah** (entri dengan `srcWas`, aksi: terima/revisi) dan **Baris yatim** (`listOrphans`; tiap yatim menampilkan sumber lama dan terjemahannya; aksi "Pasang ke baris…" membuka pencari baris dalam file yang sama lalu `reattachOrphan`, dan "Buang"). 
6. Tes: hasil Cek untuk fixture project identik dengan `qcRun` langsung; "Perbaiki semua" menurunkan jumlah isu tag menjadi nol pada fixture; pemasangan orphan memindahkan terjemahan dan mengurangi hitungan yatim; pembatalan menghentikan pemindaian.

Commit: `feat: qc screen`, `feat: orphan and changed-source review`.

### F3-E — Kamus

1. Layar `#/kamus` dengan tiga tab: **Glosarium** (tabel `JP = TL` dapat disunting dengan pencarian, tambah/hapus baris, impor/ekspor teks `JP=TL` per baris seperti layar lama, tombol "Terapkan ke terjemahan" = `reapplyGlossary` dengan konfirmasi dan jumlah dampak), **Speaker** (`scanSpeakerNames` → tabel nama JP, jumlah baris, input nama TL; menyimpan memakai `renameSpeakerGlobally`, masuk riwayat undo), **VNDB** (ID/URL VNDB → `vndbGlossaryDraft`/`fetchVndb`; pratinjau karakter yang ditemukan dan draf entri; terapkan ke glosarium).
2. Port perilaku dari subtab `glossary` lama (`ui/batch.js`); jangan mengubah format penyimpanan glosarium (`p.glossary` objek `JP → TL`).
3. Tes: ekspor lalu impor glosarium bolak-balik tidak mengubah isi; rename speaker mengubah semua entri dan bisa diurungkan; VNDB dengan `fetch` palsu menghasilkan draf yang benar (rute VNDB dimock seperti di smoke lama).

Commit: `feat: glossary, speakers, and vndb screen`.

### F3-F — Find & Replace baru

1. Ganti modal F0 dengan `Sheet` (`Ctrl+H` dan palet): Cari, Ganti, opsi (Regex, Besar-kecil, Kata utuh, Jaga huruf besar, Hanya yang sudah diterjemahkan), target (Terjemahan / Speaker), scope (proyek / file / folder dari Tree).
2. **Pratinjau**: daftar kecocokan (maks 200 ditampilkan, hitungan total tetap benar) dengan teks lama → baru (`replaceSafeSegments` untuk hitung hasil), kotak centang per baris (baris yang di-uncheck masuk `excludeIds`), kemajuan pemindaian untuk proyek besar (gunakan `scanEntries`). Regex tidak valid → pesan, bukan error.
3. "Ganti" → `replaceInTranslations(..., { excludeIds })`; hasil dan tombol Urungkan (label dari riwayat); jangan menutup sheet.
4. Tes: invarian tag (tidak pernah mengubah `<T#>`/`<BR>`) di tingkat UI; pengecualian baris bekerja; Urungkan memulihkan; proyek 40.000 baris tidak membekukan UI selama pemindaian (UI tetap merespons klik Batal dalam 200 ms).

Commit: `feat: find and replace sheet with preview`.

### F3-G — Pensiunkan layar lama

1. Router: `#/editor`, `#/cek`, `#/kamus` memakai layar baru. Hapus `ui/editor.js`, subtab `glossary` dan `editor` di `ui/batch.js`, dan `openFindReplaceModal` di `ui/modal.js` bila tak ada pemanggil lagi. `#/batch` tetap layar lama sampai F5.
2. Hapus kelas CSS lama yang kini tak dipakai (verifikasi dengan `rg`). `tests/ui-contract.mjs` harus tetap hijau.
3. Perbarui `data-testid` di smoke; perluas smoke: alur impor → terjemah (keyboard) → Cek → perbaiki tag → Find & Replace → Urungkan → Build/unduh.
4. Perbarui README bagian struktur UI.

Commit: `refactor: remove legacy editor, glossary, and replace modal`.

### F3-H — Gerbang performa, aksesibilitas, rilis

1. `tests/e2e-perf.mjs` (Playwright, masuk `npm run smoke:perf`, bukan CI wajib bila terlalu lambat): bangun proyek sintetis 40.000 entri langsung ke IndexedDB di dalam halaman (satu `kodebase` pembantu di tes; panggil `recount`), buka Editor, gulir dari atas ke bawah dalam langkah tetap, ukur jarak antar frame (`requestAnimationFrame`), jumlah simpul DOM di bawah daftar, waktu pencarian teks, waktu `qcRun` penuh. Tetapkan batas lulus di CI dari angka **yang diukur** (catat angkanya) dan laporkan p95 frame di desktop; target pemilik < 16 ms, batas CI longgar (mis. p95 < 50 ms) agar tidak flaky.
2. axe: nol pelanggaran `serious`/`critical` di Editor, Cek, Kamus (terang dan gelap). Navigasi keyboard penuh didokumentasikan di sheet bantuan.
3. Naikkan versi ke 3.5.0 (`core/version.js`, `package.json`, `npm run gen:shell`).

Commit: `test: performance and accessibility gates`, `chore: release 3.5.0`.

## Selesai bila (gerbang fase)

- Daftar 40.000 entri bergulir tanpa patah (p95 frame diukur dan dilaporkan; batas CI lulus); simpul DOM daftar < 400.
- Seluruh alur impor → terjemah → cek → build bisa dijalankan hanya dengan keyboard (tes).
- Tombol Done tidak memuat ulang daftar; mengedit satu baris tidak menggambar ulang baris lain.
- Tag tetap utuh setelah Find & Replace di tingkat UI dan core.
- Semua aksi massal bisa diurungkan dari riwayat; hasil Cek identik dengan `qcRun`.
- Semua tes lama hijau; `qcRun` dan `validate` tidak berubah perilaku.

## Jangan sentuh

`core/engines/*`, `core/archives/*`, `core/qc.js`, `core/batch.js`, `core/backup.js`, isi `qcRun`/`validate`, `ui/repack.js`, `ui/archive.js`, `ui/extract.js` (selain `data-testid`), layar Batch AI (`ui/batch.js` bagian `batch`; F5).

## Laporan akhir

Format di `CLAUDE.md`. Tambahkan: angka performa terukur (p95 frame, simpul DOM, waktu cari/QC pada 40.000 entri), daftar pintasan final, dan kode lama yang dihapus (jumlah baris).

## Rencana rilis

Setelah semua butir digabung dan CI hijau, pemilik membuat tag `v3.5.0`. Jangan membuat tag.
