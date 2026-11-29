# AGENTS.md — Matloo (`ali-ghamdan/Matloo`)

Project rules and guardrails for AI coding agents working on **Matloo (متلو)** — an offline-first, Arabic-only RTL desktop Quran reader.

## Stack

* **Desktop Shell:** Tauri (Rust) — Windows, macOS, Linux

* **Frontend:** Vite + React + TypeScript

* **Styling & UI:** Tailwind CSS v4 + [shadcn/ui](https://ui.shadcn.com/)

* **Mushaf Rendering:** [Quran Engine (`@quran.ws/engine`)](https://npm.io/package/@quran.ws/engine) (bundled Hafs \~26 MB vector bundle)

* **Local Persistence:** SQLite (state, bookmarks, normalized Arabic search index)

## Non-Negotiable MVP Invariants

1. **100% Offline:** Zero network requests at runtime. Bundle Hafs Mushaf data, normalized search text, and `IBM Plex Sans Arabic` locally.

2. **Arabic-Only RTL (`lang="ar"`, `dir="rtl"`):** Wrap the app in `<DirectionProvider direction="rtl">` so portaled overlays (`ContextMenu`, `Popover`, `Dialog`, `Sheet`) inherit RTL alignment and keyboard direction.

3. **Dark Theme Only (MVP):** Ship Warm Night Mushaf Paper dark tokens only; do not add a light mode toggle or multi-theme switcher.

4. **Responsive 1-Page / 2-Page (No Manual Toggle):**

   * **Small window width:** 1-Page Mode — continuous PDF-like vertical scroll, **locked at 100% scale** (never shrink to fit viewport height).

   * **Large window width:** 2-Page Mode — **paginated** RTL open-book spread (odd page on the right, even page on the left; `←` advances 2 pages, `→` goes back 2 pages).

5. **Main-Screen Topology:**

   * **Custom Tauri Slim Titlebar (RTL):** Right corner = OS window controls + Sidebar toggle; Center = Search bar (tabs for **Verses** & **Hizb / Rub'**); Left corner = Bookmark quick button.

   * **Floating Collapsible Sidebar:** Floats over the desk on the right edge (never pushes/reflows the Mushaf). Two tabs: **Index** (small filter input → Surahs list → Juz list below) and **Bookmarks** (create with name/type/color, rename, delete, jump).

   * **Page Number:** Placed **under each Mushaf page** inside a custom Quranic border with an inline editable number (`1–604`).

6. **Ayah Selection & Context Menu:** `Click` = select ayah, `Shift+Click` = multi-select, `Right-Click` = `ContextMenu` with **Copy Ayah Text**, **Single-Bookmark submenu**, and **Multi-Bookmark submenu** (listing pre-created colored bookmarks). Bookmarked ayahs render with a subtle highlight tint.

7. **Dual-Bookmark SQLite Integrity:**

   * `single` bookmark = at most **1 ayah** at a time. Reassigning MUST run in an atomic SQLite transaction (`DELETE` previous row for `bookmark_id`, then `INSERT` new row).

   * `multi` bookmark = **many ayahs** (`UNIQUE (bookmark_id, surah, ayah)`).

8. **Session Continuity:** Persist `last_page` in SQLite and open directly to it on launch (Page 1 Hafs on first run).

9. **Strict MVP Boundary:** Do not scaffold v2 features (Download Manager, extra riwayat, tafsir, corpus, audio, TajweedFormer V4, zoom controls, or mobile builds).

## Common AI Mistakes to Avoid

* **Physical Tailwind classes in RTL:** Never write `pl-*`, `pr-*`, `ml-*`, `mr-*`, `left-*`, `right-*`, `text-left`, `border-l-*`. Always use logical classes (`ps-*`, `pe-*`, `ms-*`, `me-*`, `start-*`, `end-*`, `text-start`, `border-s-*`) and `rtl:rotate-180` on directional icons.

* **Wrong `shadcn/ui` foundation API:** `shadcn/ui` supports Base UI, Radix, and React Aria (`render` prop vs `asChild`). Always run `npx shadcn@latest info` and `npx shadcn@latest docs <component>` before editing or composing primitives.

* **Shrinking 1-Page Mode to viewport height:** 1-Page Mode must scroll vertically like a PDF at `100%` default scale.

* **Pushing the Mushaf when opening the sidebar:** The sidebar must float over the reading desk so the Mushaf never shifts horizontally.

* **Reversing 2-Page RTL spreads:** In Arabic books, odd pages sit on the **right** and even pages sit on the **left**; `←` goes forward (next page) and `→` goes backward (previous page).

* **Reversing keyboard hints in RTL:** Always wrap `<kbd>` hints in `dir="ltr"` with `unicode-bidi: isolate`.

* **Searching raw Arabic without normalization:** Always strip tashkeel/diacritics and tatweel, and normalize Alef (`أ إ آ ٱ` → `ا`), Teh Marbuta (`ة` → `ه`), and Alef Maksura (`ى` → `ي`) on both index and query.

* **Over-animating or breaking focus rings:** Never use `transition-all` or `outline-none` without a `2px` `:focus-visible` ring. Keep transitions `150–200ms` and honor `prefers-reduced-motion`.

* **English screen-reader leaks:** Override default English `aria-label` / `sr-only` strings in installed `shadcn/ui` components (e.g., `SidebarTrigger`, `DialogClose`) with Arabic labels.

## shadcn/ui

### 1. CLI Examples

```
# add
npx shadcn@latest add button dialog context-menu sheet tabs input scroll-area

# remove (components are local files; delete file + prune unused deps)
rm src/components/ui/button.tsx

# search
npx shadcn@latest search @shadcn -q "menu"

# docs
npx shadcn@latest docs context-menu

# info
npx shadcn@latest info

```

### 2. Available Components

* Accordion

* Alert

* Alert Dialog

* Aspect Ratio

* Attachment

* Avatar

* Badge

* Breadcrumb

* Bubble

* Button

* Button Group

* Calendar

* Card

* Carousel

* Chart

* Checkbox

* Code Block

* Collapsible

* Combobox

* Command

* Context Menu

* Data Table

* Date Picker

* Dialog

* Direction

* Drawer

* Dropdown Menu

* Empty

* Field

* Hover Card

* Input

* Input Group

* Input OTP

* Item

* Kbd

* Label

* Marker

* Menubar

* Message

* Message Scroller

* Native Select

* Navigation Menu

* Pagination

* Popover

* Progress

* Questionnaire

* Radio Group

* Resizable

* Scroll Area

* Select

* Separator

* Sheet

* Sidebar

* Skeleton

* Slider

* Spinner

* Switch

* Table

* Tabs

* Textarea

* Toast

* Toggle

* Toggle Group

* Tooltip

* Trace

* Typography

### 3. When to Use

* **Use `shadcn/ui`** for all desktop app chrome and standard interactive controls: floating sidebar (`Sheet` / `Sidebar`), sidebar & search tabs (`Tabs`), Surah/Juz/Bookmarks/Search lists (`ScrollArea`), ayah right-click actions (`ContextMenu` + submenus), bookmark creation/rename/delete modals (`Dialog`, `AlertDialog`, `Input`, `Label`, `RadioGroup`, `Button`), search overlay (`Popover`), keyboard hints (`Kbd`), tooltips (`Tooltip`), and RTL context (`Direction`).

* **Do NOT use `shadcn/ui`** for the Mushaf page surface itself (`@quran.ws/engine` canvas), the custom Quranic ornamental page-number border under each page, or raw Tauri window drag regions (`data-tauri-drag-region`) — build those as focused, lightweight custom components styled with the same OKLCH tokens.
