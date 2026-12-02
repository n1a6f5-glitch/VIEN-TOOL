# Draf token desain (F2-A)

Draf untuk dua mockup di `docs/design/mockups/`. Nilai final ditetapkan di F2-B (`ui/tokens.css`) setelah pemilik memilih arah di `DECISION.md`. Nama token sudah memakai awalan `--v-` agar bisa dipindah langsung. Sumber nilai warna: `mockups/hangat/style.css` dan `mockups/netral/style.css`.

## Bersama (kedua mockup)

| Token | Nilai | Aturan |
|---|---|---|
| Skala tipografi | 12 / 14 / 16 / 18 / 22 px | 12 lencana, ID, dan tag; 14 UI; 16 naskah TL (tinggi baris 1,6) dan judul kartu; 18 judul bagian; 22 judul layar dan angka statistik. JP 15px, tinggi baris 1,7 |
| Grid jarak | 4px | Jarak yang dipakai: 4, 8, 12, 16, 20, 24 |
| `--v-radius` | 10px | Tombol, field, chip tujuan |
| `--v-radius-lg` | 14px | Kartu, daftar baris |
| `--v-dur` | 160ms (Hangat) / 140ms (Netral) | Rentang 120–200ms; `prefers-reduced-motion` mematikan semua transisi |
| Tinggi sentuh minimal | 44px | Tombol, chip filter, item nav (bottom nav 60px), tombol sisip tag |
| Fokus | `outline: 2px solid var(--v-focus)`, offset 2px | Memakai `:focus-visible` |
| Status | todo abu, draft kuning, done hijau, flag merah | Selalu ikon + label (lencana `.badge`) |
| Chip tag | Pil monospace 12px, `--v-tag-*` | Tidak pernah terpotong baris (`nowrap`) |
| Monospace | `--v-font-mono` | Hanya untuk ID baris, tag, dan `kbd` |
| Breakpoint | 600 / 768 / 900 / 1200 px | Di bawah 900 bottom nav; 900–1199 rail ikon saja; mulai 1200 rail berlabel dan inspector |

## Tipografi per mockup

| Token | Hangat | Netral |
|---|---|---|
| `--v-font-ui` | Segoe UI, system-ui, Noto Sans | Inter, Segoe UI, system-ui, Noto Sans |
| `--v-font-script` (TL) | Iowan Old Style, Palatino Linotype, Georgia, Noto Serif | sama dengan UI (sans) |
| `--v-font-jp` | Yu Mincho, Hiragino Mincho ProN, Noto Serif JP | Yu Gothic UI, Hiragino Sans, Noto Sans JP |
| `--v-font-mono` | Cascadia Mono, Consolas, SF Mono | sama |

Semua font berasal dari sistem; tidak ada font yang diunduh (aturan tanpa jaringan baru).

## Warna

| Token | Peran | Hangat terang | Hangat gelap | Netral terang | Netral gelap |
|---|---|---|---|---|---|
| `bg` | Latar halaman | `#f3efe7` | `#1a1815` | `#f2f4f7` | `#0f1115` |
| `surface` | Kartu, header, rail | `#fbf9f4` | `#22201c` | `#ffffff` | `#171a20` |
| `surface-2` | Pill, kepala tabel, hover | `#ece6db` | `#2d2a25` | `#eaedf2` | `#21252d` |
| `field` | Kotak input TL | `#ffffff` | `#1c1a17` | `#ffffff` | `#12141a` |
| `ctx` | Baris konteks ±2 | `#f6f2ea` | `#1e1c19` | `#f7f8fa` | `#14171c` |
| `line` | Garis pemisah | `#ddd5c7` | `#3a362f` | `#d9dde4` | `#2c313b` |
| `line-strong` | Bingkai kontrol | `#c9bfae` | `#4d483f` | `#c3c9d3` | `#3d4350` |
| `track` | Rel bilah progres | `#e3dccf` | `#36322c` | `#e1e5eb` | `#2a2f39` |
| `text` | Teks utama | `#29241d` | `#ede6da` | `#1a1e26` | `#e6e8ed` |
| `muted` | Teks redup | `#625a4e` | `#b2a897` | `#545c6a` | `#a2a9b7` |
| `ctx-text` | Naskah baris konteks | `#4e473d` | `#c7bfb1` | `#3f4652` | `#bec4cf` |
| `accent` | Aksen, tautan, tombol utama | `#1d5f5a` | `#6cc0b5` | `#4338ca` | `#9b9cff` |
| `accent-hover` | Tombol utama (hover) | `#164b47` | `#86cfc5` | `#3730a3` | `#b3b4ff` |
| `on-accent` | Teks di atas aksen | `#ffffff` | `#0f2421` | `#ffffff` | `#16133d` |
| `accent-soft` | Nav/chip aktif, tujuan terpilih | `#d9ebe7` | `#1f3633` | `#e3e2fb` | `#262751` |
| `on-accent-soft` | Teks di atas `accent-soft` | `#14423e` | `#a6ddd5` | `#312a91` | `#c9caff` |
| `focus` | Cincin fokus | `#1d5f5a` | `#6cc0b5` | `#4338ca` | `#9b9cff` |
| `todo-bg` / `todo-fg` | Lencana todo | `#e7e1d6` / `#4d473e` | `#34302a` / `#cfc6b7` | `#e5e8ed` / `#474e5b` | `#282c34` / `#c4c9d3` |
| `draft-bg` / `draft-fg` | Lencana draft | `#f6e4ad` / `#5f4600` | `#3b3218` / `#f0d17d` | `#faeab3` / `#5d4300` | `#382f15` / `#f1d06f` |
| `done-bg` / `done-fg` | Lencana done | `#d6eadb` / `#1b5a2c` | `#1e3324` / `#95d3a4` | `#d4eedc` / `#185a30` | `#18311f` / `#8bd5a3` |
| `flag-bg` / `flag-fg` | Lencana flag | `#f6d8d3` / `#8f1d16` | `#3d2320` / `#f4a59c` | `#f9dad7` / `#941c17` | `#3c1e21` / `#f6a39c` |
| `draft-text` | Teks peringatan di permukaan | `#7a5400` | `#e8c463` | `#7a5300` | `#ebc659` |
| `done-text` | Teks OK di permukaan | `#23693a` | `#8ccc9c` | `#1d6a38` | `#7fcd98` |
| `flag-text` | Teks galat, lewat wrap | `#a3241b` | `#f19a90` | `#b0241c` | `#f3968e` |
| `done-bar` / `draft-bar` / `flag-bar` | Segmen bilah progres (non-teks) | `#3f8a57` / `#d3a332` / `#c4473b` | `#5aa871` / `#c99b2e` / `#d2584b` | `#2f9257` / `#e0ad2e` / `#d6453a` | `#46a86a` / `#cfa02c` / `#dc5a4f` |
| `tag-bg` / `tag-fg` / `tag-line` | Chip tag | `#e9e2f1` / `#45346a` / `#d6cbe6` | `#302a3b` / `#d6c9ee` / `#453c55` | `#e6eaf2` / `#2f3a52` / `#cfd6e3` | `#252b38` / `#cdd5e6` / `#394152` |
| `mark` | Sorotan masalah di Cek | `#f6e4ad` | `#4a3d17` | `#faeab3` | `#45391a` |

Calon `theme-color`/`background_color` manifest untuk F2-B: `surface` gelap dari mockup terpilih (Hangat `#22201c`, Netral `#171a20`).

## Kontras (WCAG 2.x)

Dihitung dengan `node scripts/mockup-contrast.mjs` (rumus luminans relatif WCAG; skrip gagal bila ada pasangan di bawah batas). Batasnya 4,5:1 untuk semua teks, termasuk teks besar, dan 3:1 untuk elemen non-teks. Selain tabel pasangan token ini, `scripts/mockup-shots.mjs` memeriksa setiap elemen teks yang terlihat di 48 tangkapan layar (warna terhitung terhadap latar efektifnya) dan gagal bila ada yang di bawah 4,5:1. Pada putaran terakhir semua lulus.

| Pemakaian | Token (teks / latar) | Min | Hangat terang | Hangat gelap | Netral terang | Netral gelap |
|---|---|---|---:|---:|---:|---:|
| Teks utama di latar halaman | `text` / `bg` | 4.5:1 | 13.42 | 14.28 | 15.15 | 15.41 |
| Teks utama di kartu | `text` / `surface` | 4.5:1 | 14.63 | 13.11 | 16.70 | 14.22 |
| Teks utama di pill/bilah status | `text` / `surface-2` | 4.5:1 | 12.39 | 11.52 | 14.23 | 12.53 |
| Teks naskah di kotak TL | `text` / `field` | 4.5:1 | 15.39 | 14.00 | 16.70 | 15.02 |
| Teks yang disorot di Cek | `text` / `mark` | 4.5:1 | 12.18 | 8.59 | 13.90 | 9.24 |
| Teks redup di latar halaman | `muted` / `bg` | 4.5:1 | 5.92 | 7.54 | 6.12 | 8.00 |
| Teks redup di kartu | `muted` / `surface` | 4.5:1 | 6.46 | 6.92 | 6.74 | 7.38 |
| Teks redup di pill/kepala tabel | `muted` / `surface-2` | 4.5:1 | 5.47 | 6.08 | 5.74 | 6.51 |
| ID baris di baris konteks | `muted` / `ctx` | 4.5:1 | 6.08 | 7.24 | 6.34 | 7.61 |
| Naskah baris konteks | `ctx-text` / `ctx` | 4.5:1 | 8.20 | 9.32 | 8.95 | 10.25 |
| Tautan aksen di latar halaman | `accent` / `bg` | 4.5:1 | 6.46 | 8.30 | 7.17 | 7.73 |
| Tautan/tombol ghost di kartu | `accent` / `surface` | 4.5:1 | 7.04 | 7.62 | 7.90 | 7.13 |
| Label tombol utama | `on-accent` / `accent` | 4.5:1 | 7.40 | 7.60 | 7.90 | 7.19 |
| Label tombol utama (hover) | `on-accent` / `accent-hover` | 4.5:1 | 9.85 | 9.07 | 9.93 | 9.12 |
| Navigasi aktif, chip filter aktif | `on-accent-soft` / `accent-soft` | 4.5:1 | 9.04 | 8.52 | 8.84 | 8.97 |
| Lencana todo | `todo-fg` / `todo-bg` | 4.5:1 | 7.06 | 7.75 | 6.82 | 8.43 |
| Lencana draft | `draft-fg` / `draft-bg` | 4.5:1 | 7.03 | 8.53 | 7.71 | 8.82 |
| Lencana done | `done-fg` / `done-bg` | 4.5:1 | 6.54 | 7.81 | 6.71 | 8.11 |
| Lencana flag | `flag-fg` / `flag-bg` | 4.5:1 | 6.66 | 7.34 | 6.58 | 7.60 |
| Teks peringatan di kartu | `draft-text` / `surface` | 4.5:1 | 6.45 | 9.69 | 6.85 | 10.58 |
| Teks peringatan di bilah status | `draft-text` / `surface-2` | 4.5:1 | 5.46 | 8.51 | 5.84 | 9.33 |
| Teks OK di kartu | `done-text` / `surface` | 4.5:1 | 6.33 | 8.70 | 6.62 | 9.20 |
| Teks OK di bilah status | `done-text` / `surface-2` | 4.5:1 | 5.36 | 7.64 | 5.64 | 8.11 |
| Teks galat/lewat wrap di kartu | `flag-text` / `surface` | 4.5:1 | 7.06 | 7.56 | 6.74 | 7.94 |
| Meter lewat wrap di baris konteks | `flag-text` / `ctx` | 4.5:1 | 6.66 | 7.90 | 6.34 | 8.18 |
| Chip tag <T1>/<BR> | `tag-fg` / `tag-bg` | 4.5:1 | 8.51 | 8.85 | 9.42 | 9.62 |
| Cincin fokus (non-teks) di latar | `focus` / `bg` | 3:1 | 6.46 | 8.30 | 7.17 | 7.73 |
| Cincin fokus (non-teks) di kartu | `focus` / `surface` | 3:1 | 7.04 | 7.62 | 7.90 | 7.13 |
| Bingkai kotak TL aktif (non-teks) | `accent` / `field` | 3:1 | 7.40 | 8.14 | 7.90 | 7.53 |
