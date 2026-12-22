# Local Development & Build Guide

This guide covers building **Matloo (متلو)** from source, configuring optional Quran Lab credentials, and populating the native `tajweedformer-c` vendor libraries required on Linux `x86_64` and Windows `x86_64`.

---

## 1. Prerequisites

| Tool | Required Version | Source |
| :--- | :--- | :--- |
| **Node.js** | LTS (e.g. `24.x`) | [nodejs.org](https://nodejs.org/) |
| **pnpm** | `10.x` | `corepack enable` |
| **Rust** | `>= 1.92` (`stable`) | [rustup.rs](https://rustup.rs/) |

### Linux System Dependencies (Ubuntu / Debian)

Matched to [`.github/workflows/ci.yml`](../.github/workflows/ci.yml):

```bash
sudo apt-get update
sudo apt-get install -y \
  libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf xdg-utils \
  cmake ninja-build libcurl4-openssl-dev libssl-dev libasound2-dev
```

For macOS and Windows Tauri prerequisites (Xcode Command Line Tools, WebView2, MSVC Build Tools), see the [Tauri v2 Prerequisites](https://v2.tauri.app/start/prerequisites/).

---

## 2. Native `tajweedformer-c` Vendor Libraries (Linux & Windows `x86_64`)

On **Linux `x86_64`** and **Windows `x86_64`**, [`src-tauri/build.rs`](../src-tauri/build.rs) unconditionally links `tajweedformer` from the git-ignored `src-tauri/vendor/` directory. On a fresh clone, `cargo test`, `pnpm tauri dev`, and `pnpm tauri build` will fail linking until these binaries are present.

On **macOS** (`aarch64`, `x86_64`), **Linux `ARM64`**, and **Windows `ARM64`**, the Rust stub backend compiles without `src-tauri/vendor/` and Tasmee' falls back to the `@quran-lab/tajweedformer` Web SDK.

> **SDK version alignment (2026-12-22):** Web (`package.json`) and Android (`plugins/tauri-plugin-tasmee-android/android/build.gradle.kts`) are pinned to `4.1.2`; native `tajweedformer-c` is pinned to `4.1.1` because `Quran-Lab/tajweedformer-c` has no `4.1.2` tag and the `cdn.quranlab.ai/sdk/native/4.1.2/` artifacts return HTTP 404. Bump the native workflow/script/docs together once 4.1.2 is published.

### Linux `x86_64` Setup (`src-tauri/vendor/lib/`)

```bash
./scripts/setup-native-tajweedformer.sh
```

Or manually (matching [`.github/workflows/ci.yml`](../.github/workflows/ci.yml)):

```bash
WORK_DIR="$(mktemp -d)"
pushd "$WORK_DIR"

curl -fsSLO https://cdn.quranlab.ai/sdk/native/4.1.1/qlcore-4.1.1-linux-x64.tar.gz
curl -fsSLO https://cdn.quranlab.ai/sdk/native/4.1.1/SHA256SUMS
grep "qlcore-4.1.1-linux-x64.tar.gz" SHA256SUMS | sha256sum -c -
mkdir -p "$WORK_DIR/qlcore"
tar -xzf qlcore-4.1.1-linux-x64.tar.gz -C "$WORK_DIR/qlcore"

git clone --depth 1 --branch 4.1.1 https://github.com/Quran-Lab/tajweedformer-c.git
cmake -S tajweedformer-c -B tajweedformer-c/build -G Ninja \
  -DCMAKE_BUILD_TYPE=Release \
  -DQLCORE_DIR="$WORK_DIR/qlcore"
cmake --build tajweedformer-c/build --target tajweedformer

popd
mkdir -p src-tauri/vendor/lib
cp "$WORK_DIR/tajweedformer-c/build/libtajweedformer.so" src-tauri/vendor/lib/
cp "$WORK_DIR/qlcore/qlcore.so" src-tauri/vendor/lib/
rm -rf "$WORK_DIR"
```

### Windows `x86_64` Setup (`src-tauri/vendor/win64/`)

Extract `tajweedformer-4.1.1-windows-x64.zip` from [`Quran-Lab/tajweedformer-c` v4.1.1](https://github.com/Quran-Lab/tajweedformer-c/releases/tag/4.1.1) (verified against `SHA256SUMS`), place `tajweedformer.dll`, `qlcore.dll`, and `libwinpthread-1.dll` into `src-tauri/vendor/win64/`, and generate `tajweedformer.lib` using MSVC `dumpbin` + `lib.exe` (see the exact PowerShell steps in [`.github/workflows/release.yml`](../.github/workflows/release.yml)).

---

## 3. Quran Lab Credentials (`.env.quranlab`)

Normal Mushaf reading, Arabic search, bookmarks, Tajweed color-coding, and image export work without any key. To initialize **Local AI Tasmee'**, copy [`.env.quranlab.example`](../.env.quranlab.example) to `.env.quranlab` (git-ignored):

```bash
cp .env.quranlab.example .env.quranlab
```

| Variable | Used By | Notes |
| :--- | :--- | :--- |
| `QURANLAB_KEY` | Native `tajweedformer-c` (`src-tauri/src/tajweed/mod.rs`) | Required key for Windows and Linux (`x86_64`) native backend (`QURANLAB_DESKTOP_KEY` is also accepted as an override). |
| `QURANLAB_KEY_MOBILE` | Android Tasmee plugin (mobile `apps`-type key for `com.matloo.app`) | Required on Android; preferred over `QURANLAB_KEY` there (runtime env → `.env.quranlab` → build-time). Desktop keys are refused on Android with `key_type_mismatch`. |
| `QURANLAB_KEY_WEB` | Web npm package `@quran-lab/tajweedformer` (`vite.config.ts`) | Required key for the TajweedFormer Web SDK (used on macOS and web). |
| `QURANLAB_APP_ID` | Both | Optional override; native backend defaults to `com.matloo.app`. |

Never commit `.env.quranlab` or embed keys in source files.

### Client-bundled key threat boundary

`QURANLAB_KEY_WEB` is inlined into every built frontend bundle by Vite (`vite.config.ts`) because the Web SDK requires a browser-side key; `QURANLAB_KEY_MOBILE` and `QURANLAB_KEY` are additionally compiled into native binaries when present at build time via `option_env!`. Treat every distributed key as a **public client identifier**: anyone can extract it from an APK or desktop bundle.

- In the Quran Lab dashboard, scope each key to its platform, app id (`com.matloo.app`), and allowed origins/bundle id; never reuse one key across surfaces.
- If a key is suspected of abuse, rotate it immediately in the dashboard and update local `.env.quranlab` or CI secrets.
- Keep `.env.quranlab`, keystores, and built artifacts out of git (`.gitignore` already excludes them).

---

## 4. Install, Run & Verify

```bash
# Install frontend dependencies
pnpm install --frozen-lockfile

# Run frontend lint, unit tests, and typecheck + Vite build
pnpm lint
pnpm test
pnpm build

# Run Rust tests and Clippy checks
cargo test --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings

# Launch desktop app in dev mode
pnpm tauri dev

# Build production installer for current OS/arch
pnpm tauri build
```

For Linux/Windows `x86_64` release bundles that package the `src-tauri/vendor/` dynamic libraries, pass the platform overlay config (`--config src-tauri/tauri.linux.x86_64.conf.json` or `--config src-tauri/tauri.windows.x86_64.conf.json`) as in [`.github/workflows/release.yml`](../.github/workflows/release.yml).

---

## 5. Android

Toolchain (verified locally; see also [`docs/MOBILE.md`](./MOBILE.md)):

| Tool | Version |
| :--- | :--- |
| JDK (Temurin) | 21 (`JAVA_HOME` must point at it; AGP rejects newer JDKs) |
| Android SDK platform | 37.0 (`platforms;android-37.0`, `compileSdk 37`) |
| Android NDK | 27.1.12297006 (`NDK_HOME`) |
| Gradle (wrapper in `src-tauri/gen/android`) | 9.9.2 |
| Rust targets | `aarch64-linux-android`, `armv7-linux-androideabi` |

```bash
export JAVA_HOME=/home/<user>/.local/jdks/current   # JDK 21 Temurin
export ANDROID_HOME=/home/<user>/Android/sdk
export NDK_HOME="$ANDROID_HOME/ndk/27.1.12297006"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH"
rustup target add aarch64-linux-android armv7-linux-androideabi

# Android needs the mobile (apps-type) key, and the app id baked into the
# build must be the Android applicationId — a QURANLAB_APP_ID meant for
# other surfaces causes `app_not_allowed` from the Quran Lab server.
set -a; . ./.env.quranlab; set +a
export QURANLAB_APP_ID=com.matloo.app

# Debug APK (installable on a phone/emulator)
pnpm tauri android build --debug --target aarch64 --apk
adb install -r src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk

# Release APK + AAB (phones only: arm64-v8a + armeabi-v7a ABI filters)
pnpm tauri android build --target aarch64 armv7 --apk --aab
```

Release builds block cleartext traffic except local offline audio: `res/xml/network_security_config.xml` permits cleartext only for `matloo-audio.localhost` (and `localhost`). Debug builds keep the scoped config but also set `usesCleartextTraffic=true` via the Gradle placeholder.

**Signing:** release signing is read from the git-ignored `src-tauri/gen/android/app/keystore.properties` (`storeFile`, `storePassword`, `keyAlias`, `keyPassword`) when present; without it the release build type is unsigned. Generate a local keystore with `./scripts/setup-android-signing.sh` (requires `ANDROID_KEYSTORE_PASSWORD`). Never commit a keystore or `keystore.properties` (`*.jks`, `*.keystore`, `keystore.properties` are git-ignored). CI (`.github/workflows/android.yml`) builds a debug APK on every run and, only when the `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, and `ANDROID_KEY_ALIAS` secrets exist (plus optional `ANDROID_KEY_PASSWORD`), decodes the keystore, writes `keystore.properties`, and builds signed release APK/AAB artifacts. The mobile key is supplied to CI as the `QURANLAB_KEY_MOBILE` secret and baked at build time via `option_env!`; it is never committed or logged.
