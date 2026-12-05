# Paket prompt eksekutor VIEN

Untuk Claude Code (Pro). Semua prompt sudah berisi konteks sendiri; `CLAUDE.md` di root repo dibaca otomatis tiap sesi. Rencana lengkap ada di `docs/PLAN.md`.

## Pasang paket ke repo

1. Salin isi paket ke root repo VIEN: `CLAUDE.md`, folder `docs/`.
2. Commit di cabang `main`: `docs: add executor prompt pack`. (Tidak mengubah kode, aman.)
3. Pastikan `node -v` ≥ 22 dan `npm install` sukses. Jalankan `npm test` sekali; catat hasilnya. Di Windows, `psb-ref` dan `zip` bisa gagal (jalur `/tmp`, binary Linux, CLI `unzip`); itu bukan bug aplikasi dan diperbaiki di F0-C. Abaikan dua kegagalan itu sampai F0-C selesai. Di Windows jalankan suite satu per satu supaya satu kegagalan tidak menutupi yang lain: `node tests/golden.mjs`, `node tests/ks-ref.mjs`, `node tests/artemis-ref.mjs`, `node tests/project.mjs`, `node tests/archive.mjs` (semua harus hijau).

## Urutan

```
F0 hotfix ─► F1 integritas ─► S1 spike Android (kapan saja setelah F1)
                 │
                 ├─► F2 shell + design system ─► F3 editor & cek ─┐
                 │        (butuh 2 mockup disetujui dulu)         ├─► F5 batch AI & build ─► S2 spike Tauri+Rust
                 └─► F4 parser & repack (core saja, paralel) ─────┘
F6 stretch: hanya bila ada sampel file (tidak ada prompt; minta pemilik).
```

| Berkas | Fase | Ukuran | Rilis | Syarat mulai |
|---|---|---|---|---|
| `F0-hotfix.md` | Hotfix + jaring pengaman | S (4 sesi) | 3.2.8 | — |
| `F1-integritas.md` | Integritas data + backup ZIP | M (6 sesi) | 3.3.0 | F0 dirilis |
| `S1-android-spike.md` | Spike: tulis ke folder game di Android | S (2 sesi + uji di HP) | — | F1 dirilis, HP Android dengan Chrome ≥ 132 |
| `F2-shell-design-system.md` | Shell + design system | L (7 sesi) | 3.4.0 | F1 dirilis, mockup disetujui |
| `F3-editor-cek.md` | Editor, Cek, Kamus, Find & Replace | L (8 sesi) | 3.5.0 | F2 dirilis |
| `F3-I-tanda-baca.md` | Rapikan tanda baca Jepang di terjemahan | S (1 sesi) | 3.5.1 | F3 dirilis |
| `F4-parser-repack.md` | Parser/repack (core saja) | L (8 sesi) | 3.6.0 | F1 dirilis (boleh paralel F2–F3) |
| `F5-batch-build.md` | Batch AI + Build Center | L (7 sesi) | 3.7.0 | F3 dan F4 dirilis |
| `S2-tauri-rust-spike.md` | Spike: Tauri 2 + satu potongan Rust (XP3) | S (3 sesi + uji di Windows) | — | F4 dirilis (F5 sebaiknya sudah); dijalankan di Windows pemilik |

Ukuran hanya perbandingan relatif; "sesi" = satu sesi Claude Code dengan satu butir. Kolom "Rilis" adalah nomor versi di `core/version.js`; "dirilis" di kolom syarat berarti PR fase itu sudah di-merge ke `main` (tag/release GitHub tidak wajib).

## Cara menjalankan satu sesi

Di root repo, jalankan `claude` (terminal biasa, PowerShell, atau terminal di Antigravity sama saja). Masuk plan mode dengan Shift+Tab sampai indikatornya muncul. Lalu tempel satu baris ini, ganti nama berkas dan butir:

```
Baca CLAUDE.md dan docs/prompts/F0-hotfix.md. Kerjakan HANYA butir F0-A. Mulai dengan rencana singkat dan tunggu persetujuanku.
```

Setelah rencana kamu setujui ("gas"), Claude mengerjakan, menjalankan tes, dan commit. Satu butir selesai → tutup sesi (`/clear` atau keluar) → buka sesi baru untuk butir berikutnya. Jangan menumpuk beberapa butir di satu sesi; riwayat panjang menghabiskan limit lima jam dan membuat Claude lupa aturan.

Di akhir butir terakhir fase (atau butir mana pun bila kamu minta), Claude push cabang fase, membuka PR ke `main` dengan `gh pr create`, memantau CI, dan melaporkan hasilnya. Merge, tag, dan release tetap kamu yang lakukan (atau perintahkan eksplisit).

Tips hemat limit:

- Mulai sesi baru per butir; jangan melanjutkan percakapan lama.
- Jangan minta "baca seluruh repo". Setiap prompt sudah menyebut file yang perlu dibaca.
- Kalau limit habis di tengah butir, commit pekerjaan sementara di cabang (`wip:`), tunggu reset, lalu mulai sesi baru dengan: `Lanjutkan butir F0-B dari commit terakhir di cabang ini. Cek git log dan git diff dulu.`
- Tes golden adalah juri. Kalau Claude ingin mengubah expected output di tes golden, hentikan dan tanya aku.

## Aturan review (kamu sebagai pemilik)

Sebelum merge PR fase:

1. `npm run lint` dan `npm test` hijau (di Linux/CI; di Windows minimal semua kecuali `psb-ref`).
2. Baca daftar file yang disentuh di laporan; kalau ada file di daftar "jangan sentuh", minta Claude mengembalikannya.
3. Untuk perubahan UI, buka app (`npx serve .` atau `python -m http.server`) dan coba sendiri alur yang berubah.
4. Satu PR per fase sudah cukup; tiap butir cukup jadi commit di cabang fase. Merge setelah semua butir lulus gerbang "Selesai bila" dan CI hijau. Fase dianggap dirilis begitu PR-nya di `main` dengan versi di `core/version.js` sudah dinaikkan; tag/release GitHub opsional.

## Isi folder

```
CLAUDE.md                        konteks tetap (otomatis dibaca)
docs/PLAN.md                     rencana lengkap
docs/prompts/README.md           file ini
docs/prompts/F0-hotfix.md ...    prompt per fase
docs/prompts/assets/             berkas siap pakai (ui-contract.mjs)
```
