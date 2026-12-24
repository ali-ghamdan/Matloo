# Matloo (متلو) — Implementation Plan

**Hierarchy:** Project → Phase → Milestone → Task [→ Subtask]

**Current release:** `0.4.0` (desktop + Android preview).
**Detailed roadmap:** `docs/IMPLEMENTATION_PLAN.md` (wave-by-wave acceptance criteria and verification gates).
**Sources of truth:** `AGENTS.md` (invariants), `docs/MOBILE.md` (Android decisions/residuals), `docs/DEVELOPMENT.md` (build/credentials), `DESIGN.md` (UI tokens).

## Active wave progress (local commits after `origin/main`)

- **Complete (code & automated tests):**
  - Wave 0.1 (`ae058b8`): cleared baseline Rust Clippy failures.
  - Wave 1.1 offline (`c0797ac`): aligned Tasmee feedback with SDK calibration contract + v4.1.5 vector fixture (app remains pinned to `4.1.2`).
  - Wave 2.1 (`d6e5ad2`): completed React/Rust/Kotlin `MediaPlaybackService`/`MediaSession` bridge and contract tests.
  - Wave 1.3 hardening (`cafe0ec`): hardened native/JS Tasmee startup, cancellation, finish, and cleanup.
  - Wave 4.1 (`a77aed9`): added Tajweed family color editor controls with persistence and reset.
  - Wave 4.2 (`4f14380`): added unique non-color rule cues across settings, legend, and tooltips.
  - Wave 3.1 CI (`d094bc6`): `.github/workflows/android.yml` fails fast on partial release signing secrets.
  - Wave 7.1 (`32f07e9`): reconciled `AGENTS.md`, `docs/MOBILE.md`, and `docs/IMPLEMENTATION.md`.
  - Wave 5.1 (`a4c0a7e`): added Vitest + Testing Library React component harness (`5/5` files, `8/8` tests).
  - Wave 5.2 (`ba97c6e`): added Rust backup archive round-trip, corrupt-DB, and path-traversal tests (and hardened `is_allowed_backup_zip_path`).
  - Wave 6.1 (`cfc4b63`): lazy-loaded 10 optional dialogs/sidebars and removed the `tasmee-reference.ts` ineffective dynamic import warning (`index-*.js` reduced `10,644.73 kB` → `10,479.15 kB`).
  - Wave 2.1 follow-up (`02bdde7`): exposed `MediaPlaybackState` across `app` module; full `aarch64` debug APK rebuilt (`492M`) and installed on Samsung `SM-G975U` (`R38M603GWRK`, Android 12).
  - Wave 5.3 (`6d26701`): added reader workflow integration tests (`MobileBookmarksDialog`, `HizbRubuTab`, `MobileSearchDialog`); `pnpm test:ui` now `8/8` files (`13/13` tests).
  - Wave 6.2 baseline (device-measured on `R38M603GWRK`, debug APK `02bdde7`): cold launch `825 ms`, hot resume `107 ms`, post-resume `TOTAL PSS` `168,534 KB` (`TOTAL RSS` `285,872 KB`, Java `15,276 KB`, Native `28,972 KB`, Graphics `38,044 KB`), 0 crashes.
- **Blocked / pending:**
  - Wave 1.1 live inference: deferred/blocked on valid Quran Lab credentials (`invalid_key`) and explicit approval.
  - Wave 1.2 spoken Android Tasmee: `RECORD_AUDIO` is now `granted=true` on `R38M603GWRK`; still blocked on valid SDK config and live voice test.
  - Waves 1.3 (hardware recovery) & 2.2 (background audio/MediaSession lifecycle): `HEAD` debug APK installed and cold/hot launch smoke-tested (0 crashes, PID preserved); interactive lock-screen/Bluetooth/audio-focus/mic-revocation checks remain.
  - Waves 3.2, 3.3: pending keystore owner/CI signing secrets and clean-install/upgrade validation.
  - Wave 7.2 (RC `0.5.0`): pending above gates and release approval.

## Shipped phases

- **Phases 1–3 (v0.1):** Offline Hafs Mushaf (`@quran.ws/engine`), responsive 1-page/2-page layout, session restore, bookmarks, normalized Arabic search, Tajweed color-coding, copy ayah text/image.
- **Phases 4–6 (v0.2):** Local AI Tasmee' (TajweedFormer v4): strict hide/testing/follow-along, calibration-driven feedback, weak-spot mastery accounting, native `cpal` + RNNoise capture on Linux/Windows x86_64, Web SDK fallback.
- **Phase 7 (v0.3):** Resource manager (downloadable Mushaf/tafsir), tafsir reader, recitations/radio playback, ayah timings, repeat/cooldown, HUDs.
- **Phase 8 (v0.4):** Android Waves 1–8: safe-area mobile shell, touch selection/sheets, WebView audio via `matloo-audio.localhost`, Android Tasmee plugin (`ai.quranlab:tajweedformer:4.1.2`), mobile key support, release hardening/CI, docs. iOS deferred.

## Audit remediation waves

- **Wave 1 (P0):** Android Tasmee session-ended propagation, 15s silence timeout, pause/resume reason banner, mic-activity watchdog.
- **Wave 2 (P1):** Linux WebView permission origin/audio checks, narrowed CSP, client-key threat note, Android backups disabled, `save_image_with_dialog` via `tauri-plugin-fs` for SAF `content://`, docs refresh, SDK alignment record (native 4.1.1 latest published; web/Android 4.1.2).
- **Wave 3 (P2):** Android Tasmee denoising parity, Android background audio/MediaSession, sleep timer and persistent single-ayah loop.
- **Wave 4 (P3):** Silent peek mode, jump-to-playing-ayah pill, customizable Tajweed colors/non-color cues, portable ZIP backup/restore.

## Deferred / out of scope

- iOS build (deferred until Android parity stabilizes).
- Multi-riwayat corpus expansion, translations, manual zoom controls.
