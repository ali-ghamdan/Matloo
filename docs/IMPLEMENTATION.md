# Matloo (متلو) — Implementation Plan

**Hierarchy:** Project → Phase → Milestone → Task [→ Subtask]  
**References:** `DESIGN.md`, `AGENTS.md`, `https://sdk.quranlab.ai/docs/quickstart/web`

---

## Release v0.1 — Offline Hafs Mushaf Reader (MVP — Completed)

### Phase 1: Foundation & App Shell

#### Milestone 1.1: Project Initialization
- [x] Scaffold Tauri v2 + Vite + React + TypeScript app
- [x] Configure Tailwind CSS v4
- [x] Initialize `shadcn/ui` with `"rtl": true` in `components.json`
- [x] Install `@quran.ws/engine` package

#### Milestone 1.2: Offline RTL & Dark Theme Setup
- [x] Set `lang="ar"` and `dir="rtl"` on `<html>` in `index.html`
- [x] Wrap root React tree in `<DirectionProvider direction="rtl">`
- [x] Bundle `IBM Plex Sans Arabic` font files (`400`, `500`, `600`) in `src/assets/fonts/`
- [x] Register `@font-face` rules and Warm Night Mushaf Paper OKLCH tokens in `src/index.css`

#### Milestone 1.3: Custom Tauri Window Configuration
- [x] Set `decorations: false` on main window in `src-tauri/tauri.conf.json`
- [x] Grant `core:window:allow-minimize`, `allow-toggle-maximize`, `allow-close`, and `allow-start-dragging` in `src-tauri/capabilities/default.json`

### Phase 2: Local SQLite & Rust Backend

#### Milestone 2.1: Database Initialization & Migrations
- [x] Add `rusqlite` (bundled) to `src-tauri/Cargo.toml` and register `Mutex<Connection>` in `src-tauri/src/lib.rs`
- [x] Create startup migrations for `app_state`, `bookmarks`, `bookmark_items`, and `quran_search_index`

#### Milestone 2.2: Offline Quran Text Seeding & Normalization
- [x] Bundle Hafs Quran text dataset (`src-tauri/resources/hafs.json`)
- [x] Implement Rust Arabic normalizer and seed `quran_search_index` on first launch

#### Milestone 2.3: Rust IPC Commands
- [x] Implement state, bookmark CRUD, atomic single-bookmark move, multi-bookmark toggle, and verse search commands
- [x] Register commands in `tauri::generate_handler![]` and wrap in `src/lib/ipc.ts`

### Phase 3: Mushaf Canvas & Responsive Reading

#### Milestone 3.1: Quran Engine Integration
- [x] Bundle Hafs vector pages (`public/mushaf/*.qvp`) and initialize `@quran.ws/engine` locally
- [x] Render Mushaf pages with `--mushaf-page` and `--mushaf-ink` tokens

#### Milestone 3.2: Responsive 1-Page & 2-Page Modes
- [x] Build responsive `< 1024px` 1-Page `100%` virtualized vertical scroll view
- [x] Build `>= 1024px` 2-Page paginated RTL open-book spread view with `←`/`→` navigation

#### Milestone 3.3: Under-Page Editable Quranic Page Number
- [x] Build custom Quranic ornamental border SVG with inline `1–604` page jump input

#### Milestone 3.4: Session Continuity
- [x] Restore `last_page` on mount (default Page `1`) and persist on navigation

### Phase 4: Chrome, Floating Sidebar & Navigation

#### Milestone 4.1: `shadcn/ui` Component Installation
- [x] Install core `shadcn/ui` primitives and localize default `aria-label` / `sr-only` strings to Arabic

#### Milestone 4.2: Custom Tauri Slim Titlebar
- [x] Build `40px` draggable RTL titlebar with OS controls, sidebar toggle (`Ctrl/Cmd+B`), center search trigger, and bookmark trigger

#### Milestone 4.3: Floating Collapsible Sidebar
- [x] Build right-anchored floating sidebar with Index tab (Surah filter, 114 Surahs, 30 Juz) and Bookmarks tab (Single & Multi CRUD)

### Phase 5: Center Search Panel

#### Milestone 5.1: Search Overlay & Tabs
- [x] Attach floating `Popover` with `الآيات` and `الأحزاب والأرباع` tabs and `Escape` dismissal

#### Milestone 5.2: Verses Search Tab (`الآيات`)
- [x] Wire debounced `search_verses` IPC, result jump/highlight, and empty/no-results states

#### Milestone 5.3: Hizb & Rub' Tab (`الأحزاب والأرباع`)
- [x] Bundle 60 Hizbs / 240 quarters metadata with instant filtering and page jump

### Phase 6: Ayah Interaction & MVP Verification

#### Milestone 6.1: Ayah Selection (`hitTestExactView`)
- [x] Implement `Click` select, `Shift+Click` multi-select, and click-outside clear

#### Milestone 6.2: Right-Click `ContextMenu` & On-Page Highlights
- [x] Implement Copy Ayah Text, Single-Bookmark submenu (disabled on multi-select), Multi-Bookmark submenu, and subtle bookmark highlight tints

#### Milestone 6.3: End-to-End MVP Verification
- [x] Verify offline launch, session persistence, responsive modes, bookmarks, search, and cross-platform release CI/CD

---

## Release v0.2 — Local AI Tasmee' (TajweedFormer v4)

### Phase 7: TajweedFormer v4 SDK Integration & Environment Setup

#### Milestone 7.1: SDK Installation & `.env.quranlab` Configuration
- [x] Install `@quran-lab/tajweedformer@4.0.3` via `pnpm add @quran-lab/tajweedformer@4.0.3`
- [x] Update `vite.config.ts` to load `QURANLAB_KEY` and `QURANLAB_APP_ID` from `.env.quranlab` (fallback to process environment variables for CI)
  - [x] Expose `QURANLAB_KEY` and `QURANLAB_APP_ID` via typed Vite environment definitions in `src/vite-env.d.ts`
  - [x] Verify `.env.quranlab` remains git-ignored and create `.env.quranlab.example` with empty placeholder keys
- [x] Pass `QURANLAB_KEY` and `QURANLAB_APP_ID` secrets into the build step of `.github/workflows/release.yml`
- [x] Configure macOS microphone bundle metadata
  - [x] Create `src-tauri/Info.plist` with `NSMicrophoneUsageDescription`
  - [x] Create `src-tauri/Entitlements.plist` with `com.apple.security.device.audio-input` set to `true`
  - [x] Reference `Entitlements.plist` under `bundle.macOS.entitlements` in `src-tauri/tauri.conf.json`
- [x] Verify CSP rules if `app.security.csp` is enabled (allow Quran Lab `script-src`, `frame-src`, `connect-src`, and `blob:` hosts per Web Quick Start docs)

#### Milestone 7.2: Lazy TajweedFormer Client & Model Lifecycle Service
- [x] Create `src/lib/tajweedformer.ts` wrapping `TajweedClient` from `@quran-lab/tajweedformer`
  - [x] Initialize `TajweedClient.create({ key, appId })` lazily only when the user opens or triggers Tasmee' (zero network calls during normal Mushaf reading)
  - [x] Implement model status check and first-run download/prefetch flow (`client.prefetch()` / `client.model()`, ~55.5 MB download cached in browser storage for offline reuse)
  - [x] Fetch and cache `model.reference` once per model version
  - [x] Read `model.calibration` and available contexts dynamically from the loaded model (never hardcode thresholds)
  - [x] Map SDK errors (`needs_connection`, `invalid_key`, `server_rejected`) to clear Arabic user-facing states
  - [x] Expose `model.sampleClips` runner helper for headless/no-mic verification

### Phase 8: Calibrated Feedback & Streaming Alignment Engine

#### Milestone 8.1: Reference Unit Mapping to `@quran.ws/engine` Word Keys
- [x] Create `src/lib/tasmee-reference.ts` to slice `model.reference` units and word boundaries for any target `(startSurah:startAyah .. endSurah:endAyah)` range
- [x] Map reference word boundaries to canonical `@quran.ws/engine` word keys (`"surah:ayah:word"`)
- [x] Handle multi-page and page-spanning ayahs using `page.ayahWordCount(s, a)`

#### Milestone 8.2: Live Word Tracking & Calibrated LLR Scorer
- [x] Create `src/lib/tasmee-feedback.ts` implementing the Quran Lab feedback engine specification (`https://sdk.quranlab.ai/docs/engine`)
  - [x] Consume streaming `session.chunks` (`chunk.decoded`: `text`, `tokens`, `words`, `settled`, `isFinal`) every `320 ms` to advance the live word cursor
  - [x] Hold cursor cleanly during Waqf / breath pauses without triggering false errors
  - [x] Allow bounded backward self-correction within the active ayah so repeating a stumbled phrase clears pending amber warnings
  - [x] Compute full-sequence CTC forward log-likelihood ratios (`LLR`) fusing `log_probs` and prepared `inter1_log_probs` using `model.calibration` weights and clip values
  - [x] Apply user-selected calibration sensitivity profile (`strict`, `balanced`, `sensitive`, `very_sensitive`) across validated error classes (`vowel_sub`, `vowel_del`, `vowel_ins`, `short_to_long`, `long_to_short`, `cons_sub`, `cons_del`, `insertion`)
  - [x] Add opt-in Tajweed checks reading `timing_log_probs` (madd lengthening) and `attr_qalqalah` (respecting `experimental`/`unverified`/`off` status flags in `model.calibration`)
  - [x] Support `"hold_on_mistake"` mode (pause progression until corrected) vs. `"continue_and_flag"` mode
- [x] Write unit tests verifying LLR fusion, sensitivity threshold evaluation, and word cursor progression against test vectors

### Phase 9: Tasmee' SQLite Persistence & Rust IPC

#### Milestone 9.1: SQLite WAL Mode & Tasmee' Schema Migrations
- [x] Enable `PRAGMA journal_mode = WAL;` during database initialization in `src-tauri/src/db/mod.rs`
- [x] Add migration for `tasmee_sessions` table (`id`, `mode`, `range_type`, range bounds, `mask_style`, `sensitivity`, `hold_on_mistake`, `detect_tajweed`, `counts_for_mastery`, `last_word_key`, counters, `status`, timestamps)
- [x] Add migration for `tasmee_events` table (`session_id`, `word_key`, `surah`, `ayah`, `word_index`, `page_number`, `event_type`, `severity`, `tajweed_rule`, `expected_text`, `predicted_text`, `confidence`, `dismissed`, `created_at`)
- [x] Add migration for `weak_spots` table (`word_key`, `surah`, `ayah`, `word_index`, `page_number`, `mistake_count`, `peek_count`, `clean_streak`, `mastery_state`, timestamps)
- [x] Add indexes on `tasmee_events(session_id, created_at)`, `tasmee_events(word_key, dismissed)`, and `weak_spots(mastery_state, next_review_at)`

#### Milestone 9.2: Tasmee' Rust IPC Commands & Typed Frontend Wrapper
- [x] Implement `create_tasmee_session` command in `src-tauri/src/commands/tasmee.rs`
- [x] Implement `record_tasmee_event` command (logging mistakes, peeks, and self-corrections)
- [x] Implement `update_tasmee_session_progress` command (persisting `last_word_key`, counters, and `paused`/`active` status)
- [x] Implement `finish_tasmee_session` command (finalizing session and updating `weak_spots` only when `counts_for_mastery = 1`)
- [x] Implement `dismiss_tasmee_mistake` command (marking `dismissed = 1` and recalculating `weak_spots`)
- [x] Implement `list_tasmee_sessions` and `list_weak_spots` query commands
- [x] Register all Tasmee' commands in `tauri::generate_handler![]` and add typed wrappers in `src/lib/ipc.ts`
- [x] Write Rust unit tests verifying session persistence, `follow_along` mastery exclusion, and false-positive dismissal rollback

### Phase 10: Mushaf Tasmee' Canvas & Desktop UI

#### Milestone 10.1: `@quran.ws/engine` Word Masking & Live Overlay Bridge
- [x] Verify exact `mask`, `revealNext`, `unmask`, `rehighlight`, and `wordKey` APIs in installed `@quran.ws/engine` (`^0.11.0`)
- [x] Extend `src/types/quran-engine.d.ts` with verified word masking and rehighlight declarations
- [x] Integrate Tasmee' canvas overlays in `src/components/mushaf/MushafPageCanvas.tsx`
  - [x] Mask unrecited words via `page.mask(target, maskStyle)` (`'hide'` or `'blur'`) in `strict_hide` and `testing_sheikh` modes
  - [x] Reveal confirmed words sequentially via `page.revealNext()` without shifting the Mushaf layout
  - [x] Render animated active-word cursor via `page.rehighlight()` + `page.tick(now)`
  - [x] Render red bands for word mistakes and amber bands for pending warnings / opt-in Tajweed flags
  - [x] Auto-advance Mushaf page or 2-page spread when recitation crosses a page boundary
  - [x] Support clicking a flagged word to inspect the error class and dismiss false positives

#### Milestone 10.2: Tasmee' Setup, Model Status & Floating Control HUD
- [x] Add needed `shadcn/ui` components (e.g., `progress`, `select`, `switch`, `badge`) via the `shadcn` skill with Arabic `aria-label` / `sr-only` strings
- [x] Add Tasmee' trigger button in `src/components/chrome/Titlebar.tsx` (preserving the `40px` slim RTL layout)
- [x] Build Model Readiness / Download dialog (`src/components/tasmee/TasmeeModelDialog.tsx`)
  - [x] Show first-run download prompt (~55.5 MB via TajweedFormer v4 SDK), offline cached status, and retry/error states (`needs_connection`, `invalid_key`, `server_rejected`)
- [x] Build Tasmee' Setup dialog (`src/components/tasmee/TasmeeSetupDialog.tsx`)
  - [x] Mode selector: `حفظ مخفي` (Strict Hide), `اختبار عشوائي` (Sheikh/Testing), `متابعة التلاوة` (Follow-Along)
  - [x] Range selector: Current Page, Page Range, Surah, Juz, Hizb, or Custom Ayah Range
  - [x] Sensitivity profile selector (`strict`, `balanced`, `sensitive`, `very_sensitive`), `"توقف عند الخطأ"` (Hold on Mistake) toggle, and opt-in Tajweed checks toggle
  - [x] Display mandatory NPL-1.3 disclaimer stating AI feedback is a study aid and never an authoritative religious ruling
- [x] Build minimal floating Tasmee' HUD (`src/components/tasmee/TasmeeHudBar.tsx`)
  - [x] Show live listening state, Pause/Resume/Stop controls, and Peek action
  - [x] Wire desktop keyboard shortcuts: `Space` (peek next word), `Shift+Space` (peek next ayah's first word), `Hold Tab` (temporarily unmask active ayah)

#### Milestone 10.3: Session Summary & Weak Spots Review
- [x] Build end-of-session summary dialog (`src/components/tasmee/TasmeeSummaryDialog.tsx`) showing words recited, mistakes, peeks, and jump-to-word links
- [x] Add Tasmee' History & Weak Spots view to jump directly to recurring weak words on the Mushaf

### Phase 11: End-to-End Verification & Release Hardening

#### Milestone 11.1: Offline, Headless & Live Mic Verification
- [x] Verify cold launch performs zero network requests when Tasmee' is not opened
- [ ] Verify TajweedFormer v4 SDK downloads the model once on first Tasmee' launch and runs offline on subsequent launches with network disabled
- [ ] Run automated/headless verification using `model.listen({ from: model.sampleClips[0] })`
- [x] Verify Strict Hide reveal, Hold-on-Mistake, Peek shortcuts, false-positive dismissal, and SQLite persistence across restarts

#### Milestone 11.2: Quality Gates & Cross-Platform Build Verification
- [x] Run `pnpm lint` and `pnpm build` with zero errors
- [x] Run `cargo test --manifest-path src-tauri/Cargo.toml` and `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` with zero warnings
- [ ] Verify macOS microphone prompt on a packaged `pnpm tauri build` `.app` bundle
- [ ] Verify GitHub Actions CI (`ci.yml`) and Release (`release.yml`) pass across all 6 desktop targets with `QURANLAB_KEY` and `QURANLAB_APP_ID` configured
