# String yang sengaja tetap Inggris

Daftar teks yang tampil di UI tetapi sengaja tidak diterjemahkan pada F2-F. Literal yang diizinkan
`tests/ui-strings.mjs` (`ALLOW`) harus tercantum di sini.

## Nama fitur dan istilah teknis (UI)

| String | Alasan |
|---|---|
| `Fix All Tags`, `Fix All Tags (seluruh proyek)` | Nama fitur yang disebut prompt F2-D/F3 dan dicari di palet perintah. |
| `Find & Replace` | Nama fitur (judul modal, tombol, palet); layar F3 memakai nama yang sama. |
| `Editor & QC` | Nama subtab lama yang tersembunyi; Editor dan QC istilah teknis. |
| `Regex` | Istilah teknis tanpa padanan lazim. |
| `Log`, `Backup`, `Batch`, `QC`, `Build`, `Repack`, `Pack`, `Patch`, `Wrap`, `Speaker`, `Snapshot`, `Draft`, `Flag`, `Script`, `Engine` | Istilah teknis yang dipakai komunitas fan-translation; aturan F2 membiarkannya. |
| `Kirikiri / KAG`, `Artemis Engine`, `VNTextPatch`, `VNDB`, `SCN`, `AST`, `PSB`, `ZIP`, `CRLF`, `ASCII`, `JP`, `TL` | Nama engine, format, layanan, atau singkatan. |
| `Enter`, `Escape` | Nama tombol keyboard yang dibandingkan dengan `e.key`, bukan teks tampilan. |

## Data (tidak boleh diubah)

| String | Alasan |
|---|---|
| `-extracted.txt`, `-repacked.zip`, `-extracted.zip` | Akhiran nama berkas keluaran. |
| Nilai `value` di `<option>` (`keep`, `ascii`, `curly`, `auto`, `rt2`, `[r]`, `lit-n`, `crlf`, `todo`, …) | Nilai yang disimpan ke pengaturan proyek. |
| Contoh format `000001. ...` dan `JP=TL` di placeholder | Menunjukkan format baris batch/glosarium yang diparse. |
| Awalan `[ERR]` pada baris log | Penanda yang dibaca `logOut` untuk menandai tombol Log. |
| Teks prompt AI (`P.DEFAULT_PROMPTS`) dan isi batch hasil `P.exportBatch` | Data yang dikirim pengguna ke AI. |

## Berasal dari `core/` (di luar lingkup F2; `core/` tidak disentuh)

| String | Alasan |
|---|---|
| Label target pack: `Repack to .xp3`, `Repack to .pfs`, `Repack to .pfs (pf6)` | Didefinisikan di `core/archives/*.js`; tampil di pilihan Build dan Arsip. |
| Label arsip: `Kirikiri (.xp3)`, `Artemis (.pfs)` | `core/archives/*.js`. |
| Isi log impor/repack per file (`formatLog`, `Processed … lines`) | `core/log.js` / `core/project.js`; tampil di modal Log. |
| Id jenis isu QC (`${type}` di ringkasan QC) | Id dari `core/qc.js`. |
| Pesan galat yang dilempar core | Diteruskan apa adanya oleh `toastError`; sebagian sudah berbahasa Indonesia. |
