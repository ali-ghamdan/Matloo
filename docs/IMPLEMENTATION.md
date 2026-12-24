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
- **Blocked / pending:**
  - Wave 1.1 live inference: deferred/blocked on valid Quran Lab credentials and explicit approval.
  - Waves 1.2, 1.3 (hardware), 2.2 (hardware): blocked (no physical `arm64` Android device attached).
  - Waves 3.2, 3.3: pending keystore owner/secrets and physical device.
  - Phase 5 (React component harness, backup round-trip, E2E) & Phase 6 (bundle/perf): pending.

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
