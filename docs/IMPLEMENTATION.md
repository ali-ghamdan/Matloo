# Matloo (متلو) — MVP v0.1 Implementation Plan

**Hierarchy:** Project → Phase → Milestone → Task [→ Subtask]  
**References:** `docs/PRD.md`, `DESIGN.md`, `AGENTS.md`

## Phase 1: Foundation & App Shell

### Milestone 1.1: Project Initialization

- [x] Scaffold Tauri v2 + Vite + React + TypeScript app
- [x] Configure Tailwind CSS v4
- [x] Initialize `shadcn/ui` with `"rtl": true` in `components.json`
- [x] Install `@quran.ws/engine` package
  - note: (https://quran.ws/docs/reference/quran-engine)

### Milestone 1.2: Offline RTL & Dark Theme Setup

- [x] Set `lang="ar"` and `dir="rtl"` on `<html>` in `index.html`
- [x] Wrap root React tree in `<DirectionProvider direction="rtl">`
- [x] Bundle `IBM Plex Sans Arabic` font files locally in `src/assets/fonts/`
  - [x] Add `400` regular weight file
  - [x] Add `500` medium weight file
  - [x] Add `600` semibold weight file
- [x] Register `@font-face` rules for local font files
- [x] Add Warm Night Mushaf Paper OKLCH tokens to global CSS

### Milestone 1.3: Custom Tauri Window Configuration

- [x] Set `decorations: false` on main window in `src-tauri/tauri.conf.json`
- [x] Grant `core:window:allow-minimize` in `src-tauri/capabilities/default.json`
- [x] Grant `core:window:allow-toggle-maximize` in `src-tauri/capabilities/default.json`
- [x] Grant `core:window:allow-close` in `src-tauri/capabilities/default.json`
- [x] Grant `core:window:allow-start-dragging` in `src-tauri/capabilities/default.json`

## Phase 2: Local SQLite & Rust Backend

### Milestone 2.1: Database Initialization & Migrations

- [x] Add SQLite crate dependency to `src-tauri/Cargo.toml`
- [x] Resolve database file path via `app.path().app_data_dir()`
- [x] Register `Mutex<Connection>` in Tauri managed state in `src-tauri/src/lib.rs`
- [x] Create migration for `app_state` table
- [x] Create migration for `bookmarks` table
- [x] Create migration for `bookmark_items` table
- [x] Create migration for `quran_search_index` table

### Milestone 2.2: Offline Quran Text Seeding & Normalization

- [x] Bundle Hafs Quran text dataset (`surah:ayah` keys) in app resources
- [x] Implement Rust Arabic text normalizer
  - [x] Strip tashkeel diacritics (`U+064B–U+065F`, `U+0670`, `U+06D6–U+06ED`)
  - [x] Strip tatweel (`ـ`)
  - [x] Normalize Alef variants (`أ إ آ ٱ` → `ا`)
  - [x] Normalize Teh Marbuta (`ة` → `ه`)
  - [x] Normalize Alef Maksura (`ى` → `ي`)
- [x] Seed `quran_search_index` table on first run when empty

### Milestone 2.3: Rust IPC Commands

- [x] Implement `get_last_page` command
- [x] Implement `set_last_page` command
- [x] Implement `list_bookmarks` command
- [x] Implement `create_bookmark` command
- [x] Implement `update_bookmark` command
- [x] Implement `delete_bookmark` command
- [x] Implement `assign_single_bookmark` command
  - [x] Delete existing `bookmark_items` row for `bookmark_id` inside SQLite transaction
  - [x] Insert new `(bookmark_id, surah, ayah, page)` row inside SQLite transaction
- [x] Implement `toggle_multi_bookmark` command
- [x] Implement `search_verses` command using Arabic normalizer
- [x] Register all commands in `tauri::generate_handler![]`
- [x] Create typed frontend IPC wrapper module (`src/lib/ipc.ts`)

## Phase 3: Mushaf Canvas & Responsive Reading

### Milestone 3.1: Quran Engine Integration

- [ ] Bundle Hafs vector binary (~26 MB) in local app assets
- [ ] Initialize `@quran.ws/engine` from local bundle
- [ ] Create single Mushaf page canvas component
- [ ] Apply `--mushaf-page` surface and `--mushaf-ink` calligraphy colors

### Milestone 3.2: Responsive 1-Page & 2-Page Modes

- [ ] Implement window-width breakpoint hook (`1-page` vs `2-page`)
- [ ] Build 1-Page continuous vertical scroll view
  - [ ] Center pages horizontally on `--background` desk
  - [ ] Lock page scale at `100%`
  - [ ] Virtualize off-screen pages
  - [ ] Track current visible page with `IntersectionObserver`
- [ ] Build 2-Page paginated RTL spread view
  - [ ] Render odd page on right side
  - [ ] Render even page on left side
  - [ ] Add subtle central spine seam
  - [ ] Wire `←` key to advance 2 pages
  - [ ] Wire `→` key to retreat 2 pages

### Milestone 3.3: Under-Page Editable Quranic Page Number

- [ ] Create custom Quranic ornamental border SVG component
- [ ] Render page number centered directly beneath each Mushaf page
- [ ] Switch page number to inline numeric input on click
- [ ] Validate input range (`1–604`)
- [ ] Jump to entered page on `Enter`

### Milestone 3.4: Session Continuity

- [ ] Load `last_page` via `get_last_page` on app mount
- [ ] Default to Page `1` when no saved state exists
- [ ] Persist `last_page` via `set_last_page` on page change

## Phase 4: Chrome, Floating Sidebar & Navigation

### Milestone 4.1: `shadcn/ui` Component Installation

- [ ] Add `sheet` component
- [ ] Add `tabs` component
- [ ] Add `scroll-area` component
- [ ] Add `input` component
- [ ] Add `button` component
- [ ] Add `popover` component
- [ ] Add `dialog` component
- [ ] Add `alert-dialog` component
- [ ] Add `radio-group` component
- [ ] Add `label` component
- [ ] Add `context-menu` component
- [ ] Add `tooltip` component
- [ ] Add `kbd` component
- [ ] Add `empty` component
- [ ] Replace default English `aria-label` and `sr-only` strings with Arabic

### Milestone 4.2: Custom Tauri Slim Titlebar

- [ ] Build `40px` draggable titlebar bar (`data-tauri-drag-region`)
- [ ] Add OS minimize button in right corner
- [ ] Add OS maximize/restore button in right corner
- [ ] Add OS close button in right corner
- [ ] Add sidebar toggle button next to OS controls
- [ ] Wire `Ctrl/Cmd+B` shortcut to toggle sidebar
- [ ] Add search trigger input in center slot
- [ ] Add quick bookmark button in left corner

### Milestone 4.3: Floating Collapsible Sidebar

- [ ] Build right-anchored floating sidebar (`300px`, overlays desk without pushing canvas)
- [ ] Add two-tab switcher (`الفهرس` and `الفواصل`)
- [ ] Bundle static Surah metadata (114 Surahs)
- [ ] Bundle static Juz metadata (30 Juz)
- [ ] Build Index tab (`الفهرس`)
  - [ ] Add compact Surah filter input at top
  - [ ] Render scrollable 114 Surahs list
  - [ ] Wire Surah row click to jump to starting page
  - [ ] Render 30 Juz list beneath Surahs list
  - [ ] Wire Juz row click to jump to starting page
- [ ] Build Bookmarks tab (`الفواصل`)
  - [ ] Render Single-Bookmarks list with ribbon icon and color
  - [ ] Render Multi-Bookmarks list with collection icon and color
  - [ ] Wire bookmark item click to jump to target page
  - [ ] Build create bookmark dialog (name, type, color)
  - [ ] Build rename bookmark dialog
  - [ ] Build delete bookmark confirmation dialog
  - [ ] Add empty state when no bookmarks exist

## Phase 5: Center Search Panel

### Milestone 5.1: Search Overlay & Tabs

- [ ] Attach floating `Popover` to center titlebar search input
- [ ] Add two tabs (`الآيات` and `الأحزاب والأرباع`)
- [ ] Wire `Escape` key to close search overlay

### Milestone 5.2: Verses Search Tab (`الآيات`)

- [ ] Debounce search input queries
- [ ] Invoke `search_verses` IPC command
- [ ] Render result rows (Surah name, ayah number, page number, snippet)
- [ ] Wire result click to jump to page and highlight ayah
- [ ] Add empty query prompt state
- [ ] Add no-results state

### Milestone 5.3: Hizb & Rub' Tab (`الأحزاب والأرباع`)

- [ ] Bundle static metadata for 60 Hizbs and 240 quarters
- [ ] Filter Hizb/Rub' list by query input
- [ ] Wire item click to jump to starting page

## Phase 6: Ayah Interaction & MVP Verification

### Milestone 6.1: Ayah Selection (`hitTestExact`)

- [ ] Map canvas pointer coordinates to ayah via `hitTestExact`
- [ ] Select single ayah on `Click`
- [ ] Multi-select ayahs on `Shift+Click`
- [ ] Clear selection when clicking outside ayahs

### Milestone 6.2: Right-Click `ContextMenu` & On-Page Highlights

- [ ] Bind `Right-Click` on selected ayah(s) to `shadcn/ui` `ContextMenu`
- [ ] Implement `نسخ الآية / نسخ الآيات` clipboard copy action
- [ ] Build `فاصل متحرك` submenu listing pre-created Single-Bookmarks
- [ ] Disable `فاصل متحرك` submenu when multiple ayahs are selected
- [ ] Wire Single-Bookmark item click to `assign_single_bookmark`
- [ ] Build `فاصل متعدد` submenu listing pre-created Multi-Bookmarks with check states
- [ ] Wire Multi-Bookmark item click to `toggle_multi_bookmark` for all selected ayahs
- [ ] Render bookmarked ayahs with subtle translucent highlight tint on canvas

### Milestone 6.3: End-to-End MVP Verification

- [ ] Verify 100% offline launch with network disabled
- [ ] Verify first-launch Page `1` default
- [ ] Verify `last_page` restoration across app restarts
- [ ] Verify responsive 1-page `100%` scroll mode on small widths
- [ ] Verify responsive 2-page paginated RTL spread on large widths
- [ ] Verify under-page editable Quranic page jump (`1–604`)
- [ ] Verify single-bookmark atomic move persistence
- [ ] Verify multi-bookmark toggle persistence
- [ ] Verify normalized Arabic search without tashkeel
