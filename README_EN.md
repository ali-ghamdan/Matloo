# Matloo (متلو)

[العربية](./README.md) | **English**

[![Version](https://img.shields.io/github/v/tag/ali-ghamdan/Matloo?label=version)](https://github.com/ali-ghamdan/Matloo/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/ali-ghamdan/Matloo/ci.yml?branch=main&label=CI)](https://github.com/ali-ghamdan/Matloo/actions/workflows/ci.yml)
[![License: Waqf-2.0](https://img.shields.io/badge/license-Waqf--2.0-2d6a4f)](./LICENSE-EN.txt)

Read the Hafs Mushaf and test your Quran memorization completely on-device — no cloud audio uploads, no subscriptions, and zero background network requests.

Built with **Tauri v2**, **React**, **SQLite**, and [`@quran.ws/engine`](https://github.com/quran-ws/quran-engine) (**Arabic-only RTL UI**, dark theme) for **Linux**, **Windows**, and **macOS**. **Status:** experimental preview (`v0.4.0`, Linux-tested primarily; Android preview available from source). **License:** [Waqf-2.0](./LICENSE-EN.txt) & [Quran-Lab NPL-1.3](./THIRD_PARTY_NOTICES.md) (non-profit/waqf).

![Matloo (متلو) dark banner](./docs/assets/banner.jpg)

![Matloo two-page Mushaf during Local AI Tasmee' with masked words and bottom HUD](./docs/assets/feature-tasmee.webp)

---

## Why Matloo

| Alternative | Pick it instead if you need… | Why pick Matloo |
| :--- | :--- | :--- |
| **Tarteel AI** | Mobile apps or mature multi-accent tracking today. | Desktop (`Tauri v2`), local **TajweedFormer v4** (`~55.5 MB` once) — no cloud audio or subscription. |
| **Ayat / Quran Companion / Zekr** | Tafsir, translations, multi-riwayat, or Qari audio. | On-device AI Tasmee' (word masking, mistake flags, weak spots) + vector Hafs Mushaf. |
| **Quran.com / PDFs** | Zero install in a browser. | Bundled SQLite workspace (`~103 MB` Mushaf + `3.0 MB` text), zero reading traffic. |

**Scope:** Hafs Mushaf with optional tafsir, recitation/radio audio, downloadable Mushaf/tafsir resources, and Android (preview). No translations, manual zoom controls, or iOS build.

---

## Status & Licensing

- **Preview:** Experimental (`v0.4.0`, Linux-tested primarily; breaking changes possible).
- **Tasmee' backend:** Native `tajweedformer-c 4.1.1` + `cpal` on **Linux/Windows `x86_64`**; `@quran-lab/tajweedformer 4.1.2` Web SDK on **macOS** and **ARM64**; `ai.quranlab:tajweedformer 4.1.2` on **Android**. Native 4.1.2 has not been published yet (tracked in `docs/DEVELOPMENT.md`).
- **Offline & NPL-1.3:** Reading, search, bookmarks, Tajweed colors, and export use zero network. Tasmee' fetches `~55.5 MB` once from Quran Lab; automated feedback is a practice aid only — not a religious ruling or teacher substitute.

---

## Download & First Run

Preview bundles publish to [GitHub Releases](https://github.com/ali-ghamdan/Matloo/releases) on `v*` tags:

| OS | Targets & Packages | Tasmee' Backend |
| :--- | :--- | :--- |
| **Linux** *(primary)* | `x86_64`, `ARM64` (`.deb`, `.rpm`, `.AppImage`) | Native (`x86_64`), Web SDK (`ARM64`) |
| **Windows** *(preview)* | `x86_64`, `ARM64` (`.exe` NSIS) | Native (`x86_64`), Web SDK (`ARM64`) |
| **macOS** *(preview)* | `aarch64`, `x86_64` (`.dmg`, right-click → Open) | Web SDK fallback |
| **Android** *(preview)* | `arm64-v8a`, `armeabi-v7a` (APK/AAB from source) | Android AAR (`4.1.2`) |

Opens offline to Page `1` (restores last page later); click the mic icon to download the `~55.5 MB` model once.

For `.rpm` installations (e.g., Fedora), import the release signing public key once so in-app updates verify cleanly:

```bash
sudo rpm --import https://raw.githubusercontent.com/ali-ghamdan/matloo/main/GPG-KEY-matloo
```

---

## Build from Source

Requires **Node.js (LTS)**, **pnpm 10**, and **Rust `>= 1.92`**. Frontend lint/tests/build run directly; Rust tests and `tauri dev` on Linux/Windows `x86_64` need `src-tauri/vendor/` + `.env.quranlab` first ([`docs/DEVELOPMENT.md`](./docs/DEVELOPMENT.md)).

```bash
pnpm install --frozen-lockfile
pnpm lint && pnpm test && pnpm build
cargo test --manifest-path src-tauri/Cargo.toml   # Rust unit tests
pnpm tauri dev
```

---

## Features (`v0.4.0`)

- **Local AI Tasmee' (`TajweedFormer v4`):** Choose **Strict Hide** (`blur` or full word hiding), **Testing**, or **Follow-Along** over any Surah or ayah range. Tracks active cursor, flags mistakes with calibrated sensitivity profiles plus opt-in experimental Qalqalah/verse checks, and records weak spots locally (`Strict Hide` and `Testing` sessions only, excluding dismissed false positives).
- **Responsive Vector Mushaf:** Lossless `@quran.ws/engine` rendering in a **Warm Night Mushaf Paper** dark RTL UI. Narrow windows (`< 1024px`) scroll vertically at `100%` scale; wide windows (`>= 1024px`) show a paginated 2-page RTL spread with an editable under-page page number (`1–604`).
- **Tajweed Color-Coding:** Toggleable per-letter Tajweed highlighting across the Mushaf canvas with a rule legend below each page.

![Matloo two-page opening spread of Surah Al-Fatihah and Al-Baqarah with Tajweed rule color-coding and legend bar enabled](./docs/assets/feature-tajweed.webp)

- **Dual Bookmarks & Normalized Search:** Floating right sidebar (`Ctrl+B` / `Cmd+B`) with Surahs/Juz index and color-coded **Single** (atomic move) & **Multi** bookmarks. Center search matches Arabic without tashkeel/tatweel (`أ إ آ ٱ` → `ا`, `ة` → `ه`, `ى` → `ي`) and browses all 60 Hizbs / 240 quarters.

![Matloo spread on Surah Al-Anbiya with the floating right-hand Bookmarks sidebar open and green/teal translucent ayah highlights on the canvas](./docs/assets/feature-bookmarks.webp)

- **Copy Ayah as Text or Image:** Right-click any selected ayah (or `Shift+Click` range) to copy Uthmanic text or open **Copy as Image** (`PNG`, `JPEG`, `WebP`) with customizable light/dark themes, borders, and optional Tajweed legend.
- **Audio Recitations & Radio:** Streaming or offline recitations from mp3quran with ayah timings, repeat/cooldown controls, and a 24/7 radio mode.
- **Resources & Tafsir:** Downloadable Mushaf/tafsir resources with cached previews plus an inline tafsir reader.
- **Android Preview:** Touch-first mobile chrome, Tasmee' Android plugin, WebView audio/radio, and release CI (from source; iOS deferred).

![Matloo Copy Ayahs as Image dialog showing Surah An-Nas rendered on a crisp white card preview with theme presets, Tajweed legend, and JPEG/PNG/WebP export buttons](./docs/assets/feature-copy-image.webp)

---

## Keyboard Shortcuts

| Action | Shortcut |
| :--- | :--- |
| Toggle floating sidebar | `Ctrl+B` / `Cmd+B` |
| Next / previous 2 pages (spread mode) | `←` / `→` |
| Select single / range of ayahs | `Click` / `Shift+Click` |
| Open ayah context menu (copy text/image, bookmarks) | `Right-Click` |
| Peek next word / next ayah first word (during Tasmee') | `Space` / `Shift+Space` |
| Temporarily unmask active ayah (during Tasmee') | Hold `Tab` |
| Clear selection / close search | `Escape` |

---

## License

Licensed as a waqf under the **Waqf General Public License 2.0**: [`LICENSE`](./LICENSE) (authoritative Arabic text), [`LICENSE-EN.txt`](./LICENSE-EN.txt) (informal English translation), and [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) (Quran Engine MIT/CC-BY-4.0, IBM Plex Sans Arabic SIL OFL 1.1, TajweedFormer v4 NPL-1.3).
