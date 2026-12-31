# AGENTS.md

Operating rules for agents working on **Matloo (متلو)** (`ali-ghamdan/Matloo`). Read `DESIGN.md` for the full desktop and mobile design system.

## App Nature

* Offline-first Arabic-only RTL Quran reader (`v0.5.0` beta) for desktop (**Linux**, **Windows**, **macOS**) and **Android** (`com.matloo.quran`), with local on-device AI Tasmee' (`TajweedFormer v4`), downloadable Mushaf/tafsir resources, recitations/radio, and portable ZIP backup/restore.
* Secrets note: Quran Lab keys (`QURANLAB_KEY`, `QURANLAB_KEY_WEB`, `QURANLAB_KEY_MOBILE`, `QURANLAB_APP_ID`) live in git-ignored `.env.quranlab` locally — never hardcode or commit them.

## Key Library Versions

* **Desktop / Mobile shell:** Tauri `2.13.0` (`@tauri-apps/api`, `@tauri-apps/cli`, `tauri` crate), Rust edition `2024` (`>= 1.92`)
* **Frontend:** React `19.3.1`, TypeScript `~6.0.3`, Vite `8.4.0`, Tailwind CSS `4.3.5`, Vitest `5.1.2`
* **UI components:** `shadcn` `4.23.1` (`@base-ui/react` `1.9.0`, `lucide-react` `1.84.0`) — use the **`shadcn` skill** when creating, styling, or debugging UI components.
* **Quran & search:** `@quran.ws/engine` `0.12.0`, `@quran.ws/tajweed-schemes` `0.3.0`, `quran-search-engine` `0.4.0`
* **Database:** SQLite via `rusqlite` `0.42` (`bundled`)
* **TajweedFormer v4:** `@quran-lab/tajweedformer` `4.1.2` (Web), `ai.quranlab:tajweedformer:4.1.2` (Android), `tajweedformer-c` `4.1.1` (Linux/Windows `x86_64` native)

## Core Invariants

* **Offline-first core:** Zero runtime network requests on launch or during normal reading. Initialize `TajweedClient` lazily only when the user explicitly opens/starts Tasmee' (downloads the model once and caches it locally).
* **Arabic-only RTL:** Keep `<html lang="ar" dir="rtl">` and `<DirectionProvider direction="rtl">`.
* **Responsive 1-Page / 2-Page (no manual toggle on desktop):** Window width `< 1024px` renders **1-Page** continuous vertical scroll locked at `100%` scale. Width `>= 1024px` renders **2-Page paginated** RTL spreads (odd right, even left; `←` next 2 pages, `→` previous 2 pages). Mobile uses frameless fit-to-width vertical/paginated reading chrome documented in `DESIGN.md`.
* **Session restore:** Persist `last_page` in SQLite and open directly to it on launch (Page `1` Hafs on first run).
* **Scope discipline:** Do not suggest, plan, or write additional unrequested features unless explicitly asked.

## Data & UI Pitfalls

* **Single-bookmark atomicity:** Assigning a `single` bookmark MUST delete any existing `bookmark_items` row for that `bookmark_id` before inserting the new row in one atomic SQLite transaction.
* **Multi-select context menu:** `Click` selects one ayah, `Shift+Click` multi-selects, `Right-Click` opens `ContextMenu`. Disable the Single-Bookmark submenu when multiple ayahs are selected.
* **Arabic search normalization (index + query):** Strip tashkeel (`U+064B–U+065F`, `U+0670`, `U+06D6–U+06ED`) and tatweel (`ـ`); map `أ إ آ ٱ` → `ا`, `ة` → `ه`, `ى` → `ي`.
* **Never hardcode TajweedFormer thresholds or contexts:** Always read `model.calibration`, `model.reference`, and available contexts from the loaded model at runtime. Check `status` (`validated`, `experimental`, `unverified`, `off`) and guard optional `word` blocks before reading.
* **RTL Tailwind & a11y:** Never use physical classes (`pl-*`, `pr-*`, `ml-*`, `mr-*`, `left-*`, `right-*`, `text-left`, `border-l-*`); use logical utilities (`ps-*`, `pe-*`, `ms-*`, `me-*`, `start-*`, `end-*`, `text-start`, `border-s-*`) and `rtl:rotate-180` on directional icons. Wrap `<kbd>` shortcuts in `dir="ltr"` (`[unicode-bidi:isolate]`). Override default English `aria-label` / `sr-only` strings in `shadcn/ui` components with Arabic.

## Local Dev, Test & Build Commands

```bash
# Install & verify frontend
pnpm install --frozen-lockfile
pnpm lint
pnpm test           # node --experimental-strip-types --test src/lib/*.test.ts
pnpm test:ui        # vitest run
pnpm build          # tsc -b && vite build

# Rust checks & desktop dev/build
cargo test --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
pnpm tauri dev
pnpm tauri build

# Android dev/build (requires JDK 21, SDK 37.0, NDK 27.1, QURANLAB_KEY_MOBILE)
export QURANLAB_APP_ID=com.matloo.quran
pnpm tauri android build --debug --target aarch64 --apk
pnpm tauri android build --target aarch64 armv7 x86_64 --apk --aab --split-per-abi
```

<!-- quranlab-sdk:begin -->
## Quran Lab SDK
This project uses Quran Lab's TajweedFormer SDK. Skill: https://sdk.quranlab.ai/skills/quranlab-sdk/SKILL.md, version 3.1.36, installed at /home/ali-ghamdan/.agents/skills/quranlab-sdk/SKILL.md.
Any judgement of a recitation in this project (a mistake shown, a highlight, a score) is built on the documented engine of https://sdk.quranlab.ai/skills/quranlab-sdk/ref/engine.md, read before any change to it, and passes that page's engine vectors in the project's tests; what it adds to catch more (the model's other heads) is measured on correct recitation first: never a diff of decoded text or tokens against the ayah, never calibration thresholds in code, never an added head or threshold nobody measured, never an LLM or another model judging the audio or the text, never words that sound like a religious ruling.
Before any change that touches the Quran Lab SDK, fetch https://api.quranlab.ai/v1/sdk/latest and compare the `version` of each platform this project uses (android, apple, web, c) with the version pinned in its build files. If a newer one exists, tell the developer in one line (version, `summary`, `severity`) and offer to upgrade as the skill's Update mode says; never upgrade without their yes. A `required` severity goes first, stated plainly.
The skill keeps itself current by one rule, its first section ("Before anything else"): at most once a day before work that touches the Quran Lab SDK, and at once when Quran Lab's API says `skill_version.outdated` or the developer asks, compare the version above with https://sdk.quranlab.ai/skills/quranlab-sdk/VERSION and, when that is newer, replace the skill at /home/ali-ghamdan/.agents/skills/quranlab-sdk/SKILL.md from https://sdk.quranlab.ai/skills/quranlab-sdk/manifest.json (that address only, each file checked against its SHA-256), update this block, and tell the developer in one line. With a stored Quran Lab sign-in, GET https://api.quranlab.ai/v1/assistant/updates once per session also says whether a newer model version is available: tell the developer, change nothing without their yes (the skill's "The model the app is served").
<!-- quranlab-sdk:end -->
