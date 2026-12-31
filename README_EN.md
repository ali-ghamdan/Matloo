# Matloo (متلو)

[العربية](./README.md) | **English**

[![Version](https://img.shields.io/github/v/tag/ali-ghamdan/Matloo?label=version)](https://github.com/ali-ghamdan/Matloo/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/ali-ghamdan/Matloo/ci.yml?branch=main&label=CI)](https://github.com/ali-ghamdan/Matloo/actions/workflows/ci.yml)
[![License: Waqf-2.0](https://img.shields.io/badge/license-Waqf--2.0-2d6a4f)](./LICENSE-EN.txt)

Read the Hafs Mushaf and test your memorization with on-device AI Tasmee' — no cloud audio uploads, no subscriptions, and zero network traffic during reading.

An **Arabic-only RTL** app for **Linux**, **Windows**, **macOS**, and **Android**, built with **Tauri v2**, **React**, **SQLite**, and [`@quran.ws/engine`](https://github.com/quran-ws/quran-engine). **Status:** **beta** (`v0.5.0`) on desktop and Android.

![Matloo (متلو) banner](./docs/assets/banner.jpg)

---

## Features (`v0.5.0`)

- **Core Hafs Mushaf & Responsive Layout:** Vector rendering via `@quran.ws/engine` with automatic `last_page` (`1–604`) session restore. Desktop adapts automatically (`< 1024px` 1-page vertical scroll locked at `100%`; `>= 1024px` 2-page RTL spread with editable under-page medallion). Android provides dedicated auto-hiding mobile chrome.
- **Local AI Tasmee' (`TajweedFormer v4`):** Three modes (**Strict Hide**, **Testing**, **Follow-Along**), free recitation with auto-start ayah detection, defensive position tracking, review sidebar with expected/heard phoneme diffs, mistake dismissal, opt-in failure report export, and per-ayah overdue review scheduling. Model downloads once and runs locally.
  > **NPL-1.3 disclaimer:** Automated feedback is a study aid only — not a religious ruling or substitute for a qualified teacher.
- **Recitations, Radio & Background Audio:** Streaming and offline audio with ayah/word/phoneme timings, repeat cooldowns, sleep timer, 24/7 radio mode, Android `MediaSession` foreground playback controls, and desktop system tray.
- **Resource Manager, Tafsir & Backup/Restore:** Downloadable Mushaf/tafsir resources with storage summary and Wi-Fi-only download preference, desktop docked split-pane or modal tafsir reader, and portable `ZIP` backup/restore.
- **Themes, Tajweed & Study Tools:** Themes (`dark`, `oled` true black, `light`, `sepia`, `system`), UI zoom, Tajweed schemes (`classic` and `dar-al-maarifa`) with color overrides and non-color rule cues, thematic ayah segments, dual bookmarks (single & multi), normalized Arabic search, and copy ayah as text or image (`PNG`, `JPEG`, `WebP`).

---

## Downloads

Beta builds (`v0.5.0`) are published on [GitHub Releases](https://github.com/ali-ghamdan/Matloo/releases):

| Platform | Architectures & Formats |
| :--- | :--- |
| **Linux** | `x86_64`, `ARM64` (`.deb`, `.rpm`, `.AppImage`) |
| **Windows** | `x86_64`, `ARM64` (`.exe` NSIS) |
| **macOS** | `aarch64`, `x86_64` (`.dmg`) |
| **Android** | `arm64-v8a`, `armeabi-v7a`, `x86_64` (`.apk`, `.aab`) |

**Obtainium (Android):** Set the APK filter regex to `_armv8\.apk$` for `arm64-v8a` phones, `_armv7\.apk$` for 32-bit `armeabi-v7a` devices, or `_x86_64\.apk$` for `x86_64`. The suffix stays stable across releases.

---

## Roadmap & Out of Scope

- **Current (`v0.5.0` beta):** Desktop (Linux, Windows, macOS) and Android.
- **Deferred / out of scope:** iOS is deferred; translations and manual Mushaf zoom are not included.

---

## Build from Source

**Desktop (Linux / Windows / macOS):** Requires `Node.js (LTS)`, `pnpm 10`, and `Rust >= 1.92`. On Linux/Windows `x86_64`, native Tasmee' requires `tajweedformer-c 4.1.1` libraries in `src-tauri/vendor/` and Quran Lab keys in `.env.quranlab` (see `.env.quranlab.example`).

```bash
# 1) Install dependencies (on Linux x86_64, also run ./scripts/setup-native-tajweedformer.sh)
pnpm install --frozen-lockfile

# 2) Lint, test, and build frontend
pnpm lint && pnpm test && pnpm test:ui && pnpm build

# 3) Run dev app
pnpm tauri dev

# 4) Build release installer
pnpm tauri build
```

**Android:** Requires `JDK 21` (Temurin), `Android SDK platform 37.0`, `NDK 27.1.12297006`, Rust targets (`aarch64-linux-android`, `armv7-linux-androideabi`, `x86_64-linux-android`), and `QURANLAB_KEY_MOBILE` with `QURANLAB_APP_ID=com.matloo.quran`. For signed builds, configure `keystore.properties` (see `./scripts/setup-android-signing.sh`).

```bash
# Set Android environment
export ANDROID_HOME=/path/to/Android/sdk
export NDK_HOME="$ANDROID_HOME/ndk/27.1.12297006"
export QURANLAB_APP_ID=com.matloo.quran

# Build debug APK
pnpm tauri android build --debug --target aarch64 --apk

# Build release APK and AAB
pnpm tauri android build --target aarch64 armv7 x86_64 --apk --aab --split-per-abi
```

---

## License & Credits

Licensed as a waqf under the **Waqf General Public License 2.0**:

- [`LICENSE`](./LICENSE) — Authoritative Arabic text.
- [`LICENSE-EN.txt`](./LICENSE-EN.txt) — Informal English translation.
- [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) — Third-party notices, including **TajweedFormer v4** under **`NPL-1.3`** (non-profit; study aid only, not a religious ruling).

Credits to [`@quran.ws/engine`](https://github.com/quran-ws/quran-engine) (vector Mushaf rendering & Tajweed schemes) and **Quran Lab** (`TajweedFormer v4` on-device Tasmee' SDK).
