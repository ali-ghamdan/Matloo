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

### Linux `x86_64` Setup (`src-tauri/vendor/lib/`)

```bash
./scripts/setup-native-tajweedformer.sh
```

Or manually (matching [`.github/workflows/ci.yml`](../.github/workflows/ci.yml)):

```bash
WORK_DIR="$(mktemp -d)"
pushd "$WORK_DIR"

curl -fsSLO https://cdn.quranlab.ai/sdk/native/4.0.3/qlcore-4.0.3-linux-x64.tar.gz
curl -fsSLO https://cdn.quranlab.ai/sdk/native/4.0.3/SHA256SUMS
grep "qlcore-4.0.3-linux-x64.tar.gz" SHA256SUMS | sha256sum -c -
mkdir -p "$WORK_DIR/qlcore"
tar -xzf qlcore-4.0.3-linux-x64.tar.gz -C "$WORK_DIR/qlcore"

git clone --depth 1 --branch 4.0.3 https://github.com/Quran-Lab/tajweedformer-c.git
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

Extract `tajweedformer-4.0.3-windows-x64.zip` from [`Quran-Lab/tajweedformer-c` v4.0.3](https://github.com/Quran-Lab/tajweedformer-c/releases/tag/4.0.3) (verified against `SHA256SUMS`), place `tajweedformer.dll`, `qlcore.dll`, and `libwinpthread-1.dll` into `src-tauri/vendor/win64/`, and generate `tajweedformer.lib` using MSVC `dumpbin` + `lib.exe` (see the exact PowerShell steps in [`.github/workflows/release.yml`](../.github/workflows/release.yml)).

---

## 3. Quran Lab Credentials (`.env.quranlab`)

Normal Mushaf reading, Arabic search, bookmarks, Tajweed color-coding, and image export work without any key. To initialize **Local AI Tasmee'**, copy [`.env.quranlab.example`](../.env.quranlab.example) to `.env.quranlab` (git-ignored):

```bash
cp .env.quranlab.example .env.quranlab
```

| Variable | Used By | Notes |
| :--- | :--- | :--- |
| `QURANLAB_KEY` | Native `tajweedformer-c` (`src-tauri/src/tajweed/mod.rs`) | Required key for Windows and Linux (`x86_64`) native backend (`QURANLAB_DESKTOP_KEY` is also accepted as an override). |
| `QURANLAB_KEY_WEB` | Web npm package `@quran-lab/tajweedformer` (`vite.config.ts`) | Required key for the TajweedFormer Web SDK (used on macOS and web). |
| `QURANLAB_APP_ID` | Both | Optional override; native backend defaults to `com.matloo.app`. |

Never commit `.env.quranlab` or embed keys in source files.

---

## 4. Install, Run & Verify

```bash
# Install frontend dependencies
pnpm install --frozen-lockfile

# Run frontend lint, unit tests, and typecheck + Vite build
pnpm lint
node --test src/lib/tasmee-feedback.test.ts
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
