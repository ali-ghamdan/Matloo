# Matloo — Project Summary

**Snapshot:** 2026-12-22 · **Version:** 0.4.0 · **Platforms:** desktop (Linux/Windows/macOS) + Android preview (iOS deferred)

**Matloo (متلو)** — offline-first Hafs Mushaf reader with local AI Tasmee', Arabic-only RTL dark UI.

## Stack

- **Frontend:** React 19, TypeScript 6, Vite 8, Tailwind CSS v4, shadcn/ui + Base UI, Lucide.
- **Desktop:** Tauri v2, SQLite (WAL), `cpal` + `nnnoiseless` (RNNoise) capture, `souvlaki` media controls, `tauri-plugin-updater`.
- **Android:** Tauri v2 mobile, `plugins/tauri-plugin-tasmee-android`, `ai.quranlab:tajweedformer:4.1.2`, WebView audio via `matloo-audio.localhost`, edge-to-edge mobile chrome.
- **Tasmee' AI:** Native `tajweedformer-c 4.1.1` (Linux/Windows x86_64) + `@quran-lab/tajweedformer 4.1.2` Web SDK; model downloaded once (~55.5 MB) and reused offline.
- **Docs:** `docs/DEVELOPMENT.md` (build/credentials), `docs/MOBILE.md` (Android decisions/residuals), `docs/IMPLEMENTATION.md` (phases), `DESIGN.md` (UI tokens).

## Current capabilities

- Hafs Mushaf via `@quran.ws/engine`; 1-page `<1024px`, 2-page RTL spread `>=1024px`; editable page `1–604`; session restore.
- Bookmarks (single atomic / multi), normalized Arabic search (verses + hizb/rub'), Tajweed color-coding.
- Copy ayah text/image (`PNG`/`JPEG`/`WebP`) with themes and optional Tajweed legend.
- Local AI Tasmee' (strict hide / testing / follow-along), calibrated flags, weak spots (strict_hide + testing_sheikh only, dismissed excluded), review playback.
- Resource downloads (Mushaf/tafsir) with cached previews, tafsir reader, mp3quran recitations/radio, ayah timings, repeat/cooldown, HUDs.
- Android: touch selection/sheets, mobile chrome/audio/Tasmee bars, hardware back handling, host audio via custom local protocol.

## Verification baseline

Run from repo root: `pnpm lint`, `pnpm test` (all `src/lib/*.test.ts`), `pnpm build`, `cargo test --manifest-path src-tauri/Cargo.toml`, and Kotlin plugin compile with JDK 21. Device-only checks (real microphone scoring, clipboard, signed release APK) remain unverified without hardware.

## Known residuals

- Release signing is presence-gated in Android CI and has not been exercised with real secrets.
- Native TajweedFormer 4.1.2 is not yet published; native stays on 4.1.1 while web/Android use 4.1.2.
- Android background playback/MediaSession, Tasmee RNNoise parity, and de-Googled/offline Scribe checks remain tracked in `docs/IMPLEMENTATION.md`.
