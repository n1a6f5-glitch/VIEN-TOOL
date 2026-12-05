# VIEN TOOL — Visual Novel Archive & Script Workbench

**VIEN TOOL** is a fast, offline-first Visual Novel modding and localization workbench built with pure ES Modules, Web Workers, and IndexedDB — designed for Web PWA, PC CLI, and Tauri desktop builds.

## Supported Script Engines & Formats
- **Kirikiri / KAG**: `.ks` and `.txt` scripts (Shift-JIS, UTF-8, UTF-16LE)
- **Kirikiri M2 / PSB**: `.scn` compiled binary scenes (plain PSB, dual-key XOR, MDF zlib containers, multi-language slots `0..3`) with diagnostic logs and self-verification on repack
- **Artemis Engine**: `.ast` Lua AST scripts (v1 & v2.0, multi-language `ja`/`en`/`id`, `select` choices, `phonechat` orphan names) and Artemis `.txt`
- **VNTextPatch**: `.json` (`[{ name, message }]`) arrays

## Architecture
- `core/` — 100% platform-agnostic headless core (script engines, project store, QC, batch, Web Worker bridge, and upcoming random-access archive engines `.pfs`/`.xp3`).
- `ui/` — zero-bundler ES Module UI (Preact + htm, no build step):
  - `shell/` — app shell: rail / bottom nav, header, hash routes, Beranda, Pengaturan, command palette, Log sheet, `LegacyHost` for the older screens.
  - `components/` — base components (`Button`, `Field`, `Select`, `Tabs`, `Sheet`, `Dialog`, `Toast`, `Progress`, `Chip`/`TagChip`, `StatusBadge`, `Tree`, `VirtualList`, …); `gallery.html` shows them all (dev only, not deployed).
  - `store.js` (reactive store), `router.js` (hash router), `strings.js` (Indonesian UI text), `state.js` (bridge for the older screens).
  - `tokens.css` (design tokens, light/dark, density), `base.css`, `components.css`, `shell.css`; `styles.css` holds the older screens' styles.
  - `editor/` (Editor), `qc/` (Cek), `kamus/` (glossary, speakers, VNDB), `ganti/` (Find & Replace, with a second mode that cleans up Japanese punctuation such as 。、・・・ and full-width characters; opened from the palette and from Cek) — the redesigned work screens.
  - `extract.js`, `batch.js`, `repack.js`, `archive.js`, `modal.js` — the older screens and modals, hosted inside the shell until they are redesigned.
- `vendor/` — third-party files copied verbatim (Preact + htm); versions, sources, licenses and checksums in `vendor/README.md`.

## Backup Format
- Workspace backups are ZIP files (`vien-<name>-<yyyymmdd-hhmm>.vien.zip`, format `vien-tool-backup` v3): `manifest.json`, `project.json`, `files.json`, `blobs/<fid>.bin` (original bytes), `entries.ndjson`, `orphans.ndjson`.
- Restore always creates a new workspace; older backups (v2 JSON, gzip, `kopipe-backup`) can still be restored.
- Before Re-parse and Clear, a safety snapshot in the same format is written to the browser's private storage (OPFS); the 3 newest per workspace are kept and can be restored from the Workspaces dialog.

## Development & Verification
```bash
npm install
npm run lint        # ESLint over the whole repo
npm test            # all Node test suites
npm run gen:shell   # regenerate the service worker SHELL list after adding/removing app files
npm run smoke       # browser checks (Playwright): smoke, shell, a11y (axe), responsive, deploy/offline
npm run perf:ui     # browser performance gate on a 22,024-line project
npm run shots       # screenshots of every route x 3 widths x light/dark to docs/design/shots/ (not committed)
```
