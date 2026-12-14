# Matloo — Project Summary & Plan

> Generated 2026-12-14 by an `explore` subagent in plan style (OpenCode `plan` agent is primary-only and cannot run as a subagent). Read-only pass — unknowns marked.

## Project

**Matloo (متلو)** — offline-first desktop Quran reader, Arabic RTL dark UI only.

- Hafs mushaf rendering (`@quran.ws/engine`, bundled), 1-page `<1024px` / 2-page spread `≥1024px`, page `1–604`, session restore.
- Local AI **Tasmee'**: recitation practice with word hiding, error detection, weak-spot tracking — on-device via TajweedFormer v4, no cloud/subscription/network during reading.
- Bookmarks (single/multi), Arabic-normalized search (verses + hizb/rub'), tajweed color-coding, copy ayah as text/image.
- License: Waqf 2.0 (`LICENSE`); model under NPL-1.3 (`THIRD_PARTY_NOTICES.md`) — study aid, not religious ruling; explicit disclaimer required in UI (`AGENTS.md`).
- Stated status: experimental preview, tested mainly on Linux (`README.md`). Windows/macOS/ARM = preview. Explicitly out of readahead scope per README: tafsir, translations, audio, manual zoom, mobile — **but code already contains tafsir/audio/resources implementations** (see Current state).

## Stack & Entry Points

| Layer | Detail |
|---|---|
| Frontend | React 19.3, TypeScript ~6.0, Vite 8.4, Tailwind CSS v4 (`@tailwindcss/vite`), shadcn/ui + Base UI, Lucide |
| Desktop | Tauri v2.13 (`@tauri-apps/api`, plugins: updater, process) |
| Backend | Rust 2024, `rust-version = 1.92` (`src-tauri/Cargo.toml`): rusqlite bundled/SQLite WAL, cpal audio, symphonia, nnnoiseless (RNNoise), reqwest+rustls, tokio |
| Quran data | `@quran.ws/engine ^0.11`, `quran-search-engine 0.4.0`; local SQLite assets (~103 MB per README, not verified) |
| Tasmee' AI | `@quran-lab/tajweedformer 4.0.3` Web SDK (macOS/ARM64) or native `tajweedformer-c` FFI + qlcore via `cpal` (Linux/Windows x86_64); ~55.5 MB model downloaded once on first use |
| Version | `0.4.0` in `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` — README still says `v0.3.0` |

Entry points:

- Web: `index.html` → `src/main.tsx` (RTL `DirectionProvider`, error boundary) → `src/App.tsx` (1,491 lines, central composition)
- Rust: `src-tauri/src/main.rs` → `src-tauri/src/lib.rs::run()` — registers ~40 IPC commands, `matloo-audio://` protocol, media controls, updater
- Build: `vite.config.ts` injects `QURANLAB_KEY_WEB`/`QURANLAB_APP_ID` from git-ignored `.env.quranlab` as `__QURANLAB_*__` defines; `pnpm build`, `pnpm tauri dev/build`

## Top-Level Structure

```
/home/ali-ghamdan/Projects/Matloo/
├── src/
│   ├── App.tsx, main.tsx, index.css
│   ├── components/   chrome (Titlebar), mushaf, sidebar, search, tasmee,
│   │                 audio, tafsir, resources, updater, ui (shadcn)
│   ├── hooks/        useTasmeeSession, useAudioPlayer, useRadioPlayer,
│   │                 useBookmarks, useAppUpdater, useReadingMode, …
│   ├── lib/          quran-engine, tajweedformer, tasmee-* (state machine,
│   │                 VAD, feedback, audio pipeline, hafs rules), ipc, search;
│   │                 19 *.test.ts files (node:test)
│   ├── data/         quran-metadata, hizb-metadata, quran-segments.json
│   └── workers/      tasmee-eval.worker.ts
├── src-tauri/
│   ├── src/commands/ state, bookmarks, resources, tafsir, export,
│   │                 tasmee, tasmee_native, audio
│   ├── src/          db (migrations), tajweed (FFI), audio_cache/stream,
│   │                 media_controls, lib.rs, main.rs
│   ├── vendor/       git-ignored native libs (lib/ Linux, win64/ Windows)
│   └── tauri.conf.json + linux/windows x86_64 overlays, Entitlements.plist
├── docs/             DEVELOPMENT.md, IMPLEMENTATION.md, assets/
├── scripts/setup-native-tajweedformer.sh
├── .github/workflows/ci.yml, release.yml (tag v* → multi-platform bundles)
├── DESIGN.md, AGENTS.md, README.md / README_EN.md, components.json
└── .env.quranlab (git-ignored, present locally; contents not inspected)
```

## Current State

- **Very active**: latest commits 2026-12-13/14 on `main` — Tasmee' auto-detect starting ayah, RNNoise denoising in native mic pipeline, audio repeat cooldown + HUD; preceding series: speaking-rate normalization, quiz mode, sensitivity presets. Feature velocity concentrated almost entirely in Tasmee'/audio.
- **Uncommitted WIP** (`git status`): `src-tauri/src/lib.rs` + `src-tauri/Cargo.toml` (+78/−2) — adds `tray-icon` feature, system tray menu (show/hide, play/pause, quit), and hide-on-close instead of quit. Unreviewed, untested in this pass.
- **Implemented beyond README scope**: `components/tafsir/`, `components/audio/` + `useRadioPlayer`/`mp3quran.ts`, `components/resources/` + `commands/resources.rs` (downloadable mushaf/tafsir/recitation resources, pause/resume), `qiraat-*` libs + `QiraatInspectorDialog`. Maturity/quality of these: **unknown** (not exercised).
- **Tests exist but CI under-runs them**: 19 TS test files in `src/lib/`; `package.json` `test:tasmee` covers `tasmee-*.test.ts` only; `.github/workflows/ci.yml` runs just 2 TS files (`tasmee-feedback`, `tajweed-errors`) + lint + build, and Rust tests/clippy (~41 `#[test]` in `src-tauri/src/`). Whether full suite passes: **unknown** (not run — read-only).
- **Docs drift**: `docs/IMPLEMENTATION.md` was gutted 2026-12-03 (`12e46a4`, 197→3 lines, now only a title/hierarchy line) yet `AGENTS.md` and `README.md` still cite it as source of phases/tasks. README version/features lag code (`0.3.0` vs `0.4.0`; tafsir/audio listed as future/out-of-scope).
- No `TODO`/`FIXME`/`XXX`/`HACK` markers found in `src/` or `src-tauri/src/`.
- Branches: `main` (+ origin), plus stale `copilot/fix-build-release-windows-x86-64`, `feat/milestone-1.3-window-config`. `dist/` present locally (114 MB, git-ignored).

## Risks / Blockers

1. **Fresh-clone build failure (Linux/Windows x86_64)**: `src-tauri/build.rs` unconditionally links `tajweedformer` from git-ignored `src-tauri/vendor/`; requires `scripts/setup-native-tajweedformer.sh` (curl + cmake/ninja build of tajweedformer-c) before `cargo test`/`tauri dev`. macOS/ARM fall back to Web SDK stub.
2. **Secrets in frontend bundle**: `QURANLAB_KEY_WEB` is inlined via Vite `define` — shipped to every client by design of Web SDK; ensure per-app key scoping/rotation policy acceptable, and native key never leaves `.env.quranlab`/CI secrets.
3. **CSP disabled**: `"csp": null` in `src-tauri/tauri.conf.json` — no content-level XSS containment in webview.
4. **Tray WIP UX trap**: hide-on-close with quit only via tray menu can strand users unfamiliar with tray; needs discoverability decision before merge.
5. **NPL-1.3 compliance**: model files must never be extracted/copied/bundled outside `@quran-lab/tajweedformer`; native vendor libs are downloaded, not vendored in git — keep release workflow aligned.
6. **Platform risk**: Windows/macOS/ARM64 are preview/unverified per README; release matrix in `.github/workflows/release.yml` is the only evidence they build.
7. **Test/coverage gap**: most TS tests not in CI — regressions in tasmee state machine, VAD, audio pipeline can land silently.
8. **AI correctness**: Tasmee' feedback is calibrated-helper output, can err; thresholds/contexts must come from `model.calibration` at runtime (per `AGENTS.md`), never hardcoded.

## Suggested Next Steps (prioritized)

1. **Decide & land tray WIP**: review `src-tauri/src/lib.rs` diff, test hide/show/play-pause/quit on Linux, add first-run hint or setting to quit-on-close; commit or revert.
2. **Run full verification**: `pnpm lint`, all `node --test src/lib/*.test.ts`, `pnpm build`, `cargo test` + `cargo clippy -D warnings` — record pass/fail (currently unknown).
3. **Expand CI** (`.github/workflows/ci.yml` frontend job) to run all 19 TS test files, not 2.
4. **Restore `docs/IMPLEMENTATION.md`** (or repoint `AGENTS.md`/`README.md` references): current phase tasks for resources/tafsir/audio/qiraat, since code has overtaken the old roadmap.
5. **Sync README/version**: bump feature/status text to `0.4.0`, document tafsir/audio/resources/motion-to-multi-riwayat state accurately in both `README.md` and `README_EN.md`.
6. **Platform QA pass**: smoke-test Windows/macOS release builds from `release.yml` (mic permission, tray/updater, Web SDK tasmee'); file gaps as issues.
7. **Security hardening (later)**: set a Tauri CSP, audit key exposure in built bundle, confirm `.env.quranlab` never in artifacts.

Unknowns marked above were not verified: test/build pass status, runtime behavior of tafsir/audio/resources features, Windows/macOS functionality, and intent behind the `IMPLEMENTATION.md` gutting.
