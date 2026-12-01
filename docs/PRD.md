# Matloo (متلو) — MVP Product Requirements Document (PRD)

**Repository:** [ali-ghamdan/Matloo](https://github.com/ali-ghamdan/Matloo)  
**Version:** v0.1 (MVP)  
**Platform:** Desktop (Windows, macOS, Linux) via Tauri  
**UI Language:** Arabic Only (RTL)  
**Theme:** Dark Theme Only (Warm Night Mushaf Paper)

## 1. Product Vision & Problem Statement

Desktop users lack a fast, modern, offline-first Quran reader that matches the craft of leading mobile apps. While mobile ecosystems offer mature Mushaf and recitation apps, desktop users are mostly limited to web apps or dated legacy software.

**Matloo (متلو)** is an offline-first, cross-platform Quran reader built with **Tauri**. Its long-term vision is to bring together desktop-grade reading, multi-riwayat Mushaf layouts, underused classical tafsir books, open linguistic datasets such as the [Quranic Arabic Corpus](https://corpus.quran.com/) and [Itqan Community](https://community.itqan.dev/) resources, word/letter-level recitation timings, and local AI tasmee' (TajweedFormer V4).

To build on a clean, rock-solid foundation, **MVP v0.1** follows a strict *"everything in its time"* philosophy: ship a serene, blazing-fast, offline desktop **Hafs Mushaf reader** with responsive 1-page/2-page reading, floating navigation, dual-mode bookmarks, and normalized Arabic search — with zero premature complexity.

## 2. MVP Scope Boundaries

| Area | In Scope — MVP (v0.1) | Out of Scope — Post-MVP Roadmap |
| :--- | :--- | :--- |
| **Platform** | Desktop only (Windows, macOS, Linux) via Tauri | Mobile (iOS / Android) |
| **Theme** | Dark theme only (Warm Night Mushaf Paper) | Light / Sepia theme switcher |
| **Mushaf Layout** | Bundled **Hafs** layout via [Quran Engine](https://github.com/quran-ws/quran-engine) | Download Manager & additional 5 riwayat layouts |
| **Reading Views** | Responsive: small width = 1-page scrollable (locked 100%); large width = 2-page paginated RTL spread | Manual view toggle, zoom controls, custom reflow |
| **Session Continuity** | Automatically opens last viewed Mushaf page | Cloud sync / multi-device profiles |
| **Navigation & Chrome** | Custom Tauri slim titlebar (OS controls + center search with Verses & Hizb/Rub' tabs + bookmark button), floating sidebar (Surahs + Juz + Bookmarks), under-page editable Quranic page number | Command palette, reading plans / Khatmah analytics |
| **Ayah Interaction & Bookmarks** | Click select, `Shift+Click` multi-select, right-click `ContextMenu` (Copy + Single-Bookmark & Multi-Bookmark submenus), subtle highlight tint | Notes, highlights, export/import |
| **Search** | Offline normalized Arabic text search (Verses + Hizb/Rub' tabs) | Morphological / root search ([Quranic Arabic Corpus](https://corpus.quran.com/)) |
| **Study & Audio** | None | Tafsir books, word/letter recitations, local AI Tasmee' (TajweedFormer V4) |
| **Localization** | Arabic-only UI (RTL) | Multilingual UI (English, etc.) |

## 3. Target User & Core Reading Flow

Matloo serves any Muslim reading the Quran on a desktop computer who wants an immediate, offline, distraction-free Mushaf experience.

**Primary Flow (Zero-Friction Launch):**
1. User launches Matloo.
2. The app immediately opens to the **last opened Mushaf page**, defaulting to **Page 1 (Al-Fatihah, Hafs)** on first launch, automatically displaying 1-page (small width) or 2-page spread (large width).
3. The user reads without chrome clutter, turns or scrolls pages naturally, clicks the under-page Quranic border to jump to a page, opens the floating sidebar for Surahs/Juz/Bookmarks, searches Verses or Hizb/Rub' from the center titlebar, or right-clicks selected ayahs to copy or bookmark.

## 4. Functional Requirements (MVP v0.1)

### 4.1 Mushaf Rendering & Responsive View Modes

* **Rendering Engine:** Powered by [Quran Engine (`quran-ws/quran-engine`)](https://github.com/quran-ws/quran-engine) via [`@quran.ws/engine`](https://npm.io/package/@quran.ws/engine). Each Mushaf page is drawn as lossless vectors on native canvas (~26 MB Hafs bundle, ~0.6 MB web engine), ensuring sharp rendering at any desktop resolution or HiDPI scale.
* **Bundled Edition:** Hafs layout ships bundled inside the application for 100% offline operation from first launch.
* **Responsive Mode Switching (No Manual Toggle in MVP):**
  * **Small Window Width — 1-Page Mode:** Continuous vertical PDF-like scrollable pages centered horizontally, **locked at 100% scale** (not constrained to viewport height).
  * **Large Window Width — 2-Page Mode:** **Paginated** facing spread in natural Arabic book order (right-hand page = odd page number; left-hand page = even page number). Turning advances or retreats by 2 pages via RTL arrow keys (`←` next, `→` previous).
* **Under-Page Editable Page Number:** Displayed centered directly beneath each Mushaf page inside a **custom Quranic border** with an editable number (`1–604`) for direct page jumps.

### 4.2 Session State Persistence

* On page navigation, Matloo persists `last_page` locally in SQLite.
* Re-opening the app restores the exact last viewed page without requiring user action.

### 4.3 Custom Tauri Slim Titlebar & Floating Sidebar

* **Custom Tauri Slim Titlebar (RTL):**
  * **Right corner:** OS window controls + floating sidebar toggle.
  * **Center:** Search bar opening a panel with two tabs — **Verses (`الآيات`)** and **Hizb / Rub' (`الأحزاب والأرباع`)**.
  * **Left corner:** Quick Bookmark button (opens sidebar directly to Bookmarks tab).
* **Floating Collapsible Sidebar (Anchored Right in RTL):**
  * Floats over the reading desk so opening/closing never shifts the Mushaf.
  * **Tab 1 — Index (`الفهرس`):** Small filter input at top → full **Surahs (`السور`)** list (114 Surahs) → **Juz (`الأجزاء`)** list (30 Juz) underneath.
  * **Tab 2 — Bookmarks (`الفواصل`):** Create, rename, delete, and jump to **Single-Bookmarks** and **Multi-Bookmarks**.

### 4.4 Ayah Selection, `ContextMenu` & Dual-Type Bookmark System

* **Selection Mechanics:** Using [Quran Engine's](https://npm.io/package/@quran.ws/engine) `hitTestExact`:
  * **Click:** Select single ayah.
  * **`Shift + Click`:** Multi-select ayahs.
  * **Right-Click:** Opens a [shadcn/ui](https://ui.shadcn.com/) `ContextMenu` containing:
    1. **Copy Ayah Text (`نسخ الآية` / `نسخ الآيات`)**
    2. **Single-Bookmark Submenu (`فاصل متحرك`)** — lists pre-created colored Single-Bookmarks (single selection only).
    3. **Multi-Bookmark Submenu (`فاصل متعدد`)** — lists pre-created colored Multi-Bookmarks with toggle state for all selected ayahs.
* **Two Bookmark Types:**

| Bookmark Type | Behavior | Primary Use Case |
| :--- | :--- | :--- |
| **Single-Bookmark** *(فاصل متحرك)* | **1 bookmark → at most 1 ayah at a time.** Assigning it to a new ayah automatically moves it off the previously marked ayah. | Tracking current reading spot, daily wird, Khatmah progress, or memorization checkpoint. |
| **Multi-Bookmark** *(فاصل متعدد)* | **1 bookmark → many ayahs.** Assigning it to a new ayah adds that ayah without removing existing ones. | Collecting favorite ayahs, thematic verses, or mutashabihat for review. |

* **Creation & On-Page Visual:** Users create bookmarks with a name, type (`single` or `multi`), and color inside the Bookmarks tab, then apply them from the right-click submenus. Bookmarked ayahs display a **subtle highlight tint** on the Mushaf page.

### 4.5 Offline Normalized Arabic Search (Center Titlebar)

* **Search Source:** Bundled offline Quran text (aligned with [quran-ws/quran-text](https://github.com/quran-ws/quran-text) ayah keys `surah:ayah`) indexed in local SQLite.
* **Search Tabs:**
  * **Verses (`الآيات`):** Normalized Arabic text search (strip tashkeel/diacritics and tatweel; normalize `أ إ آ ٱ` → `ا`, `ة` → `ه`, `ى` → `ي`). Clicking a result jumps to that Mushaf page and highlights the matched ayah.
  * **Hizb / Rub' (`الأحزاب والأرباع`):** Browse or filter all 60 Hizbs and their quarters (`أرباع`) to jump straight to any starting page.

## 5. Technical Architecture & Data Model

### 5.1 Tech Stack

| Layer | Technology | Role |
| :--- | :--- | :--- |
| **Desktop Shell & Native Core** | Tauri (Rust) | Cross-platform desktop packaging, custom titlebar, filesystem & SQLite access |
| **Frontend Framework** | Vite + React + TypeScript | Reactive desktop UI |
| **Styling & UI Components** | Tailwind CSS v4 + [shadcn/ui](https://ui.shadcn.com/) | Utility-first RTL styling (`dir="rtl"`) and accessible desktop primitives |
| **Mushaf Renderer** | [Quran Engine (`@quran.ws/engine`)](https://npm.io/package/@quran.ws/engine) | Offline lossless vector Mushaf rendering & word/ayah hit-testing |
| **Local Database** | SQLite | Persisting app state, bookmarks, and normalized Arabic search index |

### 5.2 SQLite Schema (MVP)

```sql
CREATE TABLE app_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE bookmarks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('single', 'multi')),
  color TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE bookmark_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bookmark_id INTEGER NOT NULL REFERENCES bookmarks(id) ON DELETE CASCADE,
  surah INTEGER NOT NULL,
  ayah INTEGER NOT NULL,
  page INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (bookmark_id, surah, ayah)
);

CREATE TABLE quran_search_index (
  surah INTEGER NOT NULL,
  ayah INTEGER NOT NULL,
  page INTEGER NOT NULL,
  text_display TEXT NOT NULL,
  text_normalized TEXT NOT NULL,
  PRIMARY KEY (surah, ayah)
);
```

**Single-Bookmark Integrity Rule:** When assigning a `single` bookmark to `(surah, ayah, page)`, execute an atomic SQLite transaction that deletes any existing row in `bookmark_items` for that `bookmark_id` before inserting the new row.

## 6. Non-Functional Requirements

* **100% Offline Operation:** Zero network requests required at launch or during normal reading, navigation, bookmarking, or search.
* **Fast Cold Start:** App launches directly to the last opened Mushaf page with minimal latency.
* **Strict RTL Integrity:** All layouts, floating sidebar, 2-page spreads, and arrow-key navigation follow native Arabic RTL conventions.
* **Crisp Rendering:** Vector Mushaf pages scale cleanly across standard and HiDPI desktop displays.

## 7. MVP Acceptance Criteria (Definition of Done)

- [x] App builds and runs cleanly on Desktop via Tauri (Vite + React + Tailwind v4 + shadcn/ui + SQLite) in Dark Theme only.
- [x] First launch opens Page 1 (Hafs) fully offline; subsequent launches restore the exact last opened page.
- [x] Window responsively displays **1-page** (continuous PDF scroll locked at 100%) on small widths and **2-page** (paginated RTL spread) on large widths.
- [x] Editable page number inside a custom Quranic border sits under each page and jumps to any page `1–604`.
- [x] Custom Tauri slim titlebar hosts OS controls + sidebar toggle (right), Search with Verses & Hizb/Rub' tabs (center), and Bookmark button (left).
- [x] Floating sidebar opens over the desk without shifting the Mushaf, providing Index (filter + Surahs + Juz) and Bookmarks tabs.
- [x] `Click` selects, `Shift+Click` multi-selects, and `Right-Click` opens `ContextMenu` with Copy Ayah Text, Single-Bookmark submenu, and Multi-Bookmark submenu; bookmarked ayahs show a subtle highlight tint.
- [x] Normalized Arabic search works offline without tashkeel and jumps to and highlights the matched ayah.

## 8. Post-MVP Roadmap (For Context Only)

1. **v0.2 — Resource & Download Manager + Multi-Riwayat:** In-app pack manager to download additional 5 riwayat Mushaf layouts on demand.
2. **v0.3 — Scholarly Study Layer:** Underused classical tafsir books and linguistic morphology/syntax integration from [Quranic Arabic Corpus](https://corpus.quran.com/) and [Itqan Community](https://community.itqan.dev/) datasets.
3. **v0.4 — Precision Audio:** Offline/downloadable recitations with per-word and per-letter highlighting powered by [Quran Engine](https://github.com/quran-ws/quran-engine).
4. **v0.5 — Local AI Tasmee':** On-device recitation tracking and mistake feedback powered by TajweedFormer V4.
5. **v1.0 — Cross-Platform Expansion:** Mobile builds via Tauri once the desktop experience is mature.
