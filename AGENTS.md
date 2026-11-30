# AGENTS.md

Operating rules for agents working on **Matloo (متلو)** (`ali-ghamdan/Matloo`). Read `docs/PRD.md` for MVP scope/schema, `docs/IMPLEMENTATION.md` for current tasks/progress.

## Stack

* Tauri v2 (Rust, desktop only: Windows/macOS/Linux) · Vite + React + TypeScript · Tailwind CSS v4 + `shadcn/ui` · `@quran.ws/engine` (bundled Hafs ~26 MB) · SQLite

## Required Skills

* **`shadcn`:** Call the `shadcn` skill whenever adding, removing, styling, or debugging UI components. Use `shadcn/ui` for desktop chrome and interactive controls; build custom components for the `@quran.ws/engine` canvas, the custom Quranic under-page page-number border, and Tauri drag regions.

* **`tauri-v2`:** Call the `tauri-v2` skill whenever writing or modifying Rust commands, IPC, permissions/capabilities, custom titlebar config, or `tauri.conf.json`.

## Non-Obvious Invariants

* **100% offline, Arabic-only RTL, dark theme only:** Zero runtime network requests (bundle Hafs data, search text, and `IBM Plex Sans Arabic` locally). Keep `<html lang="ar" dir="rtl">` and `<DirectionProvider direction="rtl">` so portaled overlays inherit RTL. Do not add light mode or a theme switcher.

* **Responsive 1-Page / 2-Page (no manual toggle):** Small window width renders **1-Page** continuous PDF-like vertical scroll **locked at 100% scale** (never fit to viewport height). Large window width renders **2-Page paginated** RTL spreads (odd page right, even page left; `←` advances 2 pages, `→` goes back 2 pages).

* **Main-screen rules:** Custom slim Tauri titlebar (`Right`: OS controls + sidebar toggle; `Center`: search with Verses & Hizb/Rub' tabs; `Left`: bookmark trigger). Sidebar **floats** over the right edge without pushing or reflowing the Mushaf (Tabs: Index = Surah filter → Surahs → Juz below; Bookmarks). Editable page number (`1–604`) sits **under each page** inside a custom Quranic border.

* **Session restore:** Persist `last_page` in SQLite and open directly to it on launch (Page 1 Hafs on first run).

* **Strict MVP boundary:** Do not scaffold post-MVP features (Download Manager, extra riwayat, tafsir, corpus, audio, TajweedFormer V4, zoom controls, or mobile).

## Data, Search & UI Pitfalls

* **Single-bookmark atomicity:** Assigning a `single` bookmark MUST delete any existing `bookmark_items` row for that `bookmark_id` before inserting the new row in one atomic SQLite transaction.

* **Multi-select context menu:** `Click` selects one ayah, `Shift+Click` multi-selects, `Right-Click` opens `ContextMenu` (Copy Ayah Text, Single-Bookmark submenu, Multi-Bookmark submenu of pre-created colored bookmarks). Disable the Single-Bookmark submenu when multiple ayahs are selected.

* **Arabic search normalization (index + query):** Strip tashkeel (`U+064B–U+065F`, `U+0670`, `U+06D6–U+06ED`) and tatweel (`ـ`); map `أ إ آ ٱ` → `ا`, `ة` → `ه`, `ى` → `ي`.

* **RTL Tailwind & a11y traps:** Never use physical classes (`pl-*`, `pr-*`, `ml-*`, `mr-*`, `left-*`, `right-*`, `text-left`, `border-l-*`); use logical utilities (`ps-*`, `pe-*`, `ms-*`, `me-*`, `start-*`, `end-*`, `text-start`, `border-s-*`) and `rtl:rotate-180` on directional icons. Wrap `<kbd>` shortcuts in `dir="ltr"` (`unicode-bidi: isolate`). Override default English `aria-label` / `sr-only` strings in installed `shadcn/ui` components with Arabic.
