# Matloo (متلو)

[العربية](./README.md) | **English**

An offline-first, cross-platform desktop Quran reader (**Hafs**) built with **Tauri v2**, **React**, **TypeScript**, **Tailwind CSS v4**, **shadcn/ui**, **SQLite**, and **[Quran Engine (`@quran.ws/engine`)](https://github.com/quran-ws/quran-engine)**.

Designed for calm, distraction-free Arabic RTL reading in a warm dark theme (**Warm Night Mushaf Paper**) on **Windows**, **macOS**, and **Linux**.

---

## Features (MVP v0.1)

- **100% Offline:** Zero runtime network requests. The Hafs vector Mushaf, normalized Arabic search index, and `IBM Plex Sans Arabic` font files ship bundled locally.
- **Lossless Vector Mushaf Rendering:** Powered by `@quran.ws/engine` for sharp calligraphy on standard and HiDPI desktop displays.
- **Responsive 1-Page & 2-Page Reading:**
  - Narrow window (`< 1024px`): continuous vertical PDF-like scroll locked at `100%` scale.
  - Wide window (`>= 1024px`): paginated RTL open-book spread (odd page right, even page left) with `←` (next 2 pages) and `→` (previous 2 pages) keyboard navigation.
- **Under-Page Editable Page Number:** Centered beneath each page inside a custom Quranic ornamental medallion (`1–604`) for direct page jumps.
- **Session Continuity:** Automatically persists your last viewed page in local SQLite and opens directly to it (defaults to Page `1` on first launch).
- **Minimal Desktop Chrome & Floating Sidebar:**
  - Slim `40px` custom Tauri titlebar with OS window controls, sidebar toggle (`Ctrl/Cmd+B`), center search popover, and quick Bookmarks trigger.
  - Right-anchored floating sidebar (**Index**: Surah filter, 114 Surahs, 30 Juz; **Bookmarks**: Single & Multi bookmarks) that overlays without shifting the Mushaf.
- **Ayah Selection, Context Menu & Dual-Mode Bookmarks:**
  - `Click` selects a single ayah; `Shift+Click` multi-selects ayahs (including across spread pages); `Escape` or clicking outside clears selection.
  - `Right-Click` opens an RTL context menu to copy full Uthmanic ayah text (`نسخ الآية` / `نسخ الآيات`), assign colored **Single-Bookmarks (`فاصل متحرك`)** atomically, or toggle **Multi-Bookmarks (`فاصل متعدد`)**.
  - Bookmarked ayahs display subtle translucent on-page highlight tints.
- **Offline Normalized Arabic Search:** Search verses without tashkeel/diacritics (`أ إ آ ٱ` → `ا`, `ة` → `ه`, `ى` → `ي`) or browse/filter all 60 Hizbs and 240 quarters (`الأحزاب والأرباع`).

---

## Downloads

Pre-built desktop installers are published automatically on [GitHub Releases](https://github.com/ali-ghamdan/Matloo/releases) whenever a version tag (`v*`) is pushed:

| Platform | Architectures | Packages |
| :--- | :--- | :--- |
| **Windows** | `x86_64`, `ARM64` | `.exe` (NSIS) |
| **macOS** | Apple Silicon (`aarch64`), Intel (`x86_64`) | `.dmg` |
| **Linux** | `x86_64`, `ARM64` | `.deb`, `.rpm`, `.AppImage` |

> **macOS note:** Releases are currently ad-hoc signed. If macOS Gatekeeper warns on first launch, right-click the app in Applications and choose **Open** (or allow it under **System Settings → Privacy & Security**).

---

## Keyboard Shortcuts

| Action | Shortcut |
| :--- | :--- |
| Toggle floating sidebar | `Ctrl+B` / `Cmd+B` |
| Next spread (2-page mode) | `←` |
| Previous spread (2-page mode) | `→` |
| Select single ayah | `Click` |
| Multi-select ayahs | `Shift+Click` |
| Open ayah context menu | `Right-Click` |
| Clear selection / close search | `Escape` |

---

## Development

### Prerequisites

- **Node.js** (LTS) & **pnpm** (`v10`)
- **Rust** (`>= 1.92`, `stable` toolchain)
- Platform prerequisites for [Tauri v2](https://v2.tauri.app/start/prerequisites/) (on Ubuntu/Debian: `libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf xdg-utils`)

### Commands

```bash
# Install frontend dependencies
pnpm install

# Run desktop app in development mode
pnpm tauri dev

# Lint and build frontend
pnpm lint
pnpm build

# Run Rust backend unit tests
cargo test --manifest-path src-tauri/Cargo.toml

# Build production desktop bundle for the current OS
pnpm tauri build
```

---

## Roadmap

See [`docs/IMPLEMENTATION.md`](./docs/IMPLEMENTATION.md) and [`DESIGN.md`](./DESIGN.md) for the implementation plan and design specification:

- **v0.2 (Next) — Local AI Tasmee' (TajweedFormer v4):** On-device memorization testing powered by [`@quran-lab/tajweedformer`](https://sdk.quranlab.ai/docs/quickstart/web) (word-by-word masking and reveal on the Mushaf canvas, calibrated mistake detection, desktop peek shortcuts, and SQLite weak-spot tracking) with a one-time ~55.5 MB SDK model download and offline reuse.
- **v0.3 — Resource Manager & Multi-Riwayat:** On-demand downloads for additional Quranic riwayat layouts.
- **v0.4 — Scholarly Study Layer:** Classical tafsir books and linguistic morphology/syntax integration.
- **v0.5 — Precision Audio:** Offline/downloadable recitations with word- and letter-level highlighting.
- **v1.0 — Cross-Platform Expansion:** Mobile builds (iOS & Android) via Tauri once desktop is mature.

---

## License

Matloo is released as a waqf under the **"Waqf" General Public License 2.0**:

- Official Arabic license text: [`LICENSE`](./LICENSE)
- Informal English translation: [`LICENSE-EN.txt`](./LICENSE-EN.txt)
- Third-party software, font, dataset, and model notices: [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)

The Waqf General Public License 2.0 is chosen to remain compatible with **Quran Engine (`@quran.ws/engine`)** and planned **TajweedFormer v4** (**Quran-Lab No-Profit License v1.3 / NPL-1.3**) integration.
