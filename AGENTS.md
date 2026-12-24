# AGENTS.md

Operating rules for agents working on **Matloo (متلو)** (`ali-ghamdan/Matloo`). Read `docs/IMPLEMENTATION.md` for current phases/tasks and `DESIGN.md` for UI tokens and layout rules.

## Stack

* Tauri v2 (Rust: desktop Windows/macOS/Linux + Android; iOS deferred) · Vite + React + TypeScript · Tailwind CSS v4 + `shadcn/ui` · `@quran.ws/engine` (bundled Hafs ~26 MB) · SQLite (`rusqlite`, WAL mode)
* Local AI Tasmee' (v0.2): `@quran-lab/tajweedformer@4.1.2` (TajweedFormer v4 Web SDK, `https://sdk.quranlab.ai/docs/quickstart/web`) · credentials in git-ignored `.env.quranlab` (`QURANLAB_KEY` for Windows/Linux native, `QURANLAB_KEY_WEB` for Web npm package, `QURANLAB_KEY_MOBILE` for the Android/iOS `apps`-key, `QURANLAB_APP_ID`)

## Required Skills

* **`shadcn`:** Call the `shadcn` skill whenever adding, removing, styling, or debugging UI components. Use `shadcn/ui` for desktop chrome and interactive controls; build custom components for the `@quran.ws/engine` canvas, the custom Quranic under-page page-number border, and Tauri drag regions.
* **`tauri-v2`:** Call the `tauri-v2` skill whenever writing or modifying Rust commands, IPC, permissions/capabilities, custom titlebar config, macOS entitlements, or `tauri.conf.json`.

## Non-Obvious Invariants

* **Offline-first core, Arabic-only RTL, multi-theme:** Zero runtime network requests on launch or during normal reading. Initialize `TajweedClient` lazily only when the user explicitly opens/starts Tasmee' (the SDK downloads ~55.5 MB once and caches it for offline reuse). Keep `<html lang="ar" dir="rtl">` and `<DirectionProvider direction="rtl">`. Supported themes are `dark`, `light`, `sepia`, and `system` (via `useDisplaySettings`).
* **Secrets hygiene (`.env.quranlab`):** `QURANLAB_KEY`, `QURANLAB_KEY_WEB`, `QURANLAB_KEY_MOBILE`, and `QURANLAB_APP_ID` live exclusively in git-ignored `.env.quranlab` (locally) or CI secrets. Never hardcode, log, or commit keys. On Android the mobile key wins over the desktop key (desktop keys are refused with `key_type_mismatch`), and the baked `QURANLAB_APP_ID` must be `com.matloo.app` or the server refuses the key with `app_not_allowed`.
* **NPL-1.3 compliance:** Never extract, decrypt, convert, copy, or bundle TajweedFormer v4 model files outside `@quran-lab/tajweedformer`. Never present AI output as an authoritative religious ruling—always show a clear study-aid disclaimer in Tasmee' UI.
* **Responsive 1-Page / 2-Page (no manual toggle):** Small width (`< 1024px`) renders **1-Page** continuous vertical scroll **locked at 100% scale**. Large width (`>= 1024px`) renders **2-Page paginated** RTL spreads (odd right, even left; `←` next 2 pages, `→` previous 2 pages).
* **Main-screen rules:** Custom slim `40px` Tauri titlebar (`Right`: OS controls + sidebar toggle; `Center`: search with Verses & Hizb/Rub' tabs; `Left`: bookmark & Tasmee' triggers). Sidebar **floats** over the right edge without pushing or reflowing the Mushaf. Editable page number (`1–604`) sits **under each page** inside a custom Quranic border.
* **Session restore:** Persist `last_page` in SQLite and open directly to it on launch (Page 1 Hafs on first run).
* **Active scope (v0.4+):** Core Hafs Mushaf, resource manager, tafsir reader, multi-theme display (`dark`/`light`/`sepia`/`system`), recitations/radio, backup/restore, Tajweed color overrides/non-color cues, and Local AI Tasmee' are implemented. Android preview includes the `MediaPlaybackService`/`MediaSession` bridge (`d6e5ad2`) and Tasmee session recovery hardening (`cafe0ec`), with physical-device lifecycle checks, live SDK inference, and signed release artifacts still open. Do not scaffold deferred items (translations, manual zoom controls, or iOS) unless requested.

## Data, TajweedFormer & UI Pitfalls

* **Single-bookmark atomicity:** Assigning a `single` bookmark MUST delete any existing `bookmark_items` row for that `bookmark_id` before inserting the new row in one atomic SQLite transaction.
* **Multi-select context menu:** `Click` selects one ayah, `Shift+Click` multi-selects, `Right-Click` opens `ContextMenu`. Disable the Single-Bookmark submenu when multiple ayahs are selected.
* **Arabic search normalization (index + query):** Strip tashkeel (`U+064B–U+065F`, `U+0670`, `U+06D6–U+06ED`) and tatweel (`ـ`); map `أ إ آ ٱ` → `ا`, `ة` → `ه`, `ى` → `ي`.
* **Never hardcode TajweedFormer thresholds or contexts:** Always read `model.calibration`, `model.reference`, and available contexts from the loaded model at runtime. Check `status` (`validated`, `experimental`, `unverified`, `off`) and check whether the optional `word` block exists before reading it.
* **Headless testing without mic:** Use `model.listen({ from: model.sampleClips[0] })` to test real TajweedFormer v4 inference on machines without a microphone.
* **Mastery accounting:** Only count hidden/testing sessions (`strict_hide`, `testing_sheikh` — not `follow_along`) toward `weak_spots` mastery, and exclude user-dismissed false positives.
* **RTL Tailwind & a11y traps:** Never use physical classes (`pl-*`, `pr-*`, `ml-*`, `mr-*`, `left-*`, `right-*`, `text-left`, `border-l-*`); use logical utilities (`ps-*`, `pe-*`, `ms-*`, `me-*`, `start-*`, `end-*`, `text-start`, `border-s-*`) and `rtl:rotate-180` on directional icons. Wrap `<kbd>` shortcuts in `dir="ltr"` (`unicode-bidi: isolate`). Override default English `aria-label` / `sr-only` strings in installed `shadcn/ui` components with Arabic.

<!-- quranlab-sdk:begin -->
## Quran Lab SDK
This project uses Quran Lab's TajweedFormer SDK. Skill: https://sdk.quranlab.ai/skills/quranlab-sdk/SKILL.md, version 3.1.36, installed at /home/ali-ghamdan/.agents/skills/quranlab-sdk/SKILL.md.
Any judgement of a recitation in this project (a mistake shown, a highlight, a score) is built on the documented engine of https://sdk.quranlab.ai/skills/quranlab-sdk/ref/engine.md, read before any change to it, and passes that page's engine vectors in the project's tests; what it adds to catch more (the model's other heads) is measured on correct recitation first: never a diff of decoded text or tokens against the ayah, never calibration thresholds in code, never an added head or threshold nobody measured, never an LLM or another model judging the audio or the text, never words that sound like a religious ruling.
Before any change that touches the Quran Lab SDK, fetch https://api.quranlab.ai/v1/sdk/latest and compare the `version` of each platform this project uses (android, apple, web, c) with the version pinned in its build files. If a newer one exists, tell the developer in one line (version, `summary`, `severity`) and offer to upgrade as the skill's Update mode says; never upgrade without their yes. A `required` severity goes first, stated plainly.
The skill keeps itself current by one rule, its first section ("Before anything else"): at most once a day before work that touches the Quran Lab SDK, and at once when Quran Lab's API says `skill_version.outdated` or the developer asks, compare the version above with https://sdk.quranlab.ai/skills/quranlab-sdk/VERSION and, when that is newer, replace the skill at /home/ali-ghamdan/.agents/skills/quranlab-sdk/SKILL.md from https://sdk.quranlab.ai/skills/quranlab-sdk/manifest.json (that address only, each file checked against its SHA-256), update this block, and tell the developer in one line. With a stored Quran Lab sign-in, GET https://api.quranlab.ai/v1/assistant/updates once per session also says whether a newer model version is available: tell the developer, change nothing without their yes (the skill's "The model the app is served").
<!-- quranlab-sdk:end -->
