# Matloo (متلو) — Design System & UI/UX Specification (`DESIGN.md`)

**Repository:** [ali-ghamdan/Matloo](https://github.com/ali-ghamdan/Matloo)  
**Scope:** MVP v0.1 (Desktop Offline-First Hafs Reader)  
**UI Stack:** Vite + React + TypeScript + Tailwind CSS v4 + [shadcn/ui](https://ui.shadcn.com/)  
**Theme:** Dark Theme Only (Warm Night Mushaf Paper)  
**Language & Direction:** Arabic Only (`lang="ar"`, `dir="rtl"`)

## 1. Main-Screen UI/UX Architecture

Matloo separates the viewport into two quiet layers: the **Mushaf Reading Surface** (Read mode) and minimal **Desktop Chrome** (Operate mode) built with [shadcn/ui](https://ui.shadcn.com/).

### 1.1 Custom Tauri Slim Titlebar (RTL: Right → Left)

A single compact `40px` custom Tauri window bar (`data-tauri-drag-region`) keeps vertical space dedicated to the Mushaf:

| Zone (RTL) | Contents | Behavior |
| :--- | :--- | :--- |
| **Right Corner (Start)** | OS window controls (`× □ —`) + Sidebar toggle button | Toggles the floating right-hand sidebar (`Ctrl/Cmd+B`). |
| **Center** | Search bar (`ابحث في القرآن أو الأحزاب...`) | Opens a floating search panel with two tabs: **الآيات (Verses)** and **الأحزاب والأرباع (Hizb / Rub')**. |
| **Left Corner (End)** | Bookmark quick button | Opens the floating sidebar directly to the **الفواصل (Bookmarks)** tab. |

### 1.2 Floating Collapsible Sidebar

Anchored to the right edge (`dir="rtl"`) as a floating panel (`300px` wide) so opening or closing it **never pushes or reflows** the 100%-scaled Mushaf canvas:

* **Tab 1 — Index (`الفهرس`):**
  * Compact search/filter input pinned at the top to filter Surahs instantly.
  * Full scrollable **Surahs (`السور`)** list (114 Surahs: number, Arabic name, Makki/Madani, ayah count, starting page).
  * Beneath the Surahs list, a **Juz (`الأجزاء`)** list (30 Juz with starting page) for direct jumps.
* **Tab 2 — Bookmarks (`الفواصل`):**
  * Lists all user-created **Single-Bookmarks (`فواصل متحركة`)** and **Multi-Bookmarks (`فواصل متعددة`)**.
  * Provides creation (`+ فاصل جديد` with name, type, and color), rename, delete, and instant click-to-jump navigation.

### 1.3 Responsive Mushaf Reading Canvas

Layout adapts automatically to desktop window width (no manual 1-page/2-page toggle in MVP):

* **Small Window Width → 1-Page Mode:**
  * Continuous vertical PDF-like scrollable stack of Mushaf pages centered horizontally on `--background`, separated by `24px` vertical gaps.
  * **Locked at 100% scale** (not shrunk to fit viewport height).
* **Large Window Width → 2-Page Mode:**
  * **Paginated** open-book spread in native Arabic RTL order (odd page on the right, even page on the left) with a subtle central spine seam.
  * Page turning advances or retreats by 2 pages via RTL arrow keys (`←` next, `→` previous).
* **Under-Page Editable Page Number:**
  * Positioned centered **directly beneath each Mushaf page** (like a printed Mushaf and Wahy) inside a **custom Quranic ornamental border**.
  * Clicking the number turns it into an inline numeric input (`1–604`); pressing `Enter` jumps directly to that page.

### 1.4 Ayah Selection & Right-Click `ContextMenu`

* **Click:** Selects a single ayah on the vector canvas (`hitTestExact`).
* **`Shift + Click`:** Multi-selects ayahs.
* **Right-Click:** Opens a `shadcn/ui` `ContextMenu` with:
  1. **نسخ الآية / نسخ الآيات** — Copies the selected ayah(s) text to clipboard.
  2. **فاصل متحرك ◀** (Submenu) — Lists pre-created colored Single-Bookmarks; selecting one moves it to the active ayah (disabled when multiple ayahs are selected).
  3. **فاصل متعدد ◀** (Submenu) — Lists pre-created colored Multi-Bookmarks with check states; selecting toggles membership for all selected ayahs.
  * *Bookmark Creation Rule:* Bookmarks are created first with a name and color in the Bookmarks tab, then applied via the context submenus.
* **On-Page Bookmark Indicator:** Subtle translucent highlight tint behind bookmarked ayahs using the bookmark's assigned color.

### 1.5 Mobile Chrome (Android)

No desktop titlebar, drag regions, or window controls on Android. Dedicated one-handed chrome on the same tokens:

* **Top bar (`48px`, `--sidebar`):** index toggle at the start, current surah name + page number, search toggle at the end; expanding search replaces the row below the bar.
* **Bottom navigation (`56px`, fixed, `--sidebar`):** الفهرس · البحث · الفواصل · الصوت · الإعدادات (settings sheet: إذاعة ٢٤/٧, resources, Tasmee', about).
* **Selection bar:** floats directly above the bottom nav while ayahs are selected (تحديد نطاق / نسخ / تفسير / تشغيل / مسح); the reading surface reserves space above it (`pb-40`, vs `pb-14` nav-only and `pb-56` with the audio HUD open) so no page content hides behind fixed bars.
* **Audio HUD:** sits above the bottom nav, never under it.
* **Safe areas:** `viewport-fit=cover` with the document shell reserving the fixed-bar heights at the bottom; top bar is in-flow (not fixed) so it never overlaps the Mushaf.

## 2. Color System — Warm Night Mushaf Paper (Dark Only)

Every surface uses warm charcoal tones (avoiding harsh `#000000` / `#FFFFFF` halation) with four distinct elevation planes: **Desk** (`--background`), **Sidebar** (`--sidebar`), **Mushaf Leaf** (`--mushaf-page`), and **Floating Overlay** (`--popover`).

```css
:root {
  --background: oklch(0.1784 0.0026 67.7);          /* #121110 — Reading desk */
  --foreground: oklch(0.9269 0.0190 83.1);          /* #EDE6D9 — Warm off-white ink */

  --mushaf-page: oklch(0.2106 0.0050 67.6);         /* #1A1816 — Mushaf leaf */
  --mushaf-ink: oklch(0.9269 0.0190 83.1);          /* #EDE6D9 — Vector calligraphy */

  --card: oklch(0.2373 0.0073 67.5);                /* #211E1B */
  --card-foreground: oklch(0.9269 0.0190 83.1);
  --popover: oklch(0.2373 0.0073 67.5);             /* #211E1B — ContextMenu / Search */
  --popover-foreground: oklch(0.9269 0.0190 83.1);

  --primary: oklch(0.6185 0.1014 166.4);            /* #3D9978 — Deep Mushaf emerald */
  --primary-foreground: oklch(0.1851 0.0088 169.2); /* #0F1412 */

  --secondary: oklch(0.2715 0.0094 67.4);           /* #2A2622 */
  --secondary-foreground: oklch(0.9269 0.0190 83.1);

  --muted: oklch(0.2715 0.0094 67.4);               /* #2A2622 */
  --muted-foreground: oklch(0.7159 0.0224 79.0);    /* #ABA294 */

  --accent: oklch(0.2715 0.0094 67.4);              /* #2A2622 — Hover / active row */
  --accent-foreground: oklch(0.9269 0.0190 83.1);

  --destructive: oklch(0.6294 0.1776 23.7);         /* #E05252 */
  --destructive-foreground: oklch(0.1784 0.0026 67.7);

  --border: oklch(0.2876 0.0107 73.5);              /* #2E2A25 — Subtle hairlines */
  --input: oklch(0.5464 0.0214 75.2);               /* #786F63 — Control border (>= 3:1) */
  --ring: oklch(0.6185 0.1014 166.4);               /* #3D9978 — Focus ring */

  --sidebar: oklch(0.1928 0.0051 67.5);             /* #161412 — Floating sidebar */
  --sidebar-foreground: oklch(0.9269 0.0190 83.1);
  --sidebar-primary: oklch(0.6185 0.1014 166.4);
  --sidebar-primary-foreground: oklch(0.1851 0.0088 169.2);
  --sidebar-accent: oklch(0.2715 0.0094 67.4);
  --sidebar-accent-foreground: oklch(0.9269 0.0190 83.1);
  --sidebar-border: oklch(0.2876 0.0107 73.5);
  --sidebar-ring: oklch(0.6185 0.1014 166.4);

  --bookmark-single: oklch(0.7005 0.1144 165.9);    /* #4BB58E */
  --bookmark-multi: oklch(0.7184 0.1123 65.6);      /* #D49553 */

  --radius: 0.5rem;
}
```

### Verified WCAG 2.1 Contrast Ratios

| Token Pair | Contrast | Standard |
| :--- | :---: | :--- |
| `foreground` on `mushaf-page` | **14.27:1** | AAA (≥ 7:1) |
| `foreground` on `sidebar` | **14.81:1** | AAA (≥ 7:1) |
| `muted-foreground` on `sidebar` | **7.29:1** | AAA (≥ 7:1) |
| `muted-foreground` on `popover` | **6.58:1** | AA (≥ 4.5:1) |
| `primary-foreground` on `primary` | **5.34:1** | AA (≥ 4.5:1) |
| `bookmark-multi` on `sidebar` | **7.20:1** | AAA (≥ 7:1) |
| `input` border on `popover` | **3.36:1** | AA Non-Text (≥ 3:1) |

## 3. Typography & 4-Point Spacing Scale

* **UI Font:** Single locally bundled family (`IBM Plex Sans Arabic`, weights `400`, `500`, `600`). Use `font-variant-numeric: tabular-nums` for Surah, Juz, Hizb, and page numbers instead of adding a monospace font.
* **Mushaf Calligraphy:** Exclusively rendered by [Quran Engine (`@quran.ws/engine`)](https://npm.io/package/@quran.ws/engine).
* **Fixed 3-Size Desktop `rem` Scale:**
  * **Title:** `1.125rem` (18px, `600`, `line-height: 1.35`) — Dialog headers, section titles.
  * **Body:** `0.9375rem` (15px, `400/500`, `line-height: 1.6`) — Surah/Juz rows, search results, menu items, inputs.
  * **Meta:** `0.8125rem` (13px, `400/500`, `line-height: 1.45`) — Ayah count, Makki/Madani, page numbers, bookmark type.
* **4-Point Spacing Scale:** Every margin, padding, and gap uses `4, 8, 12, 16, 20, 24, 32px` (never arbitrary values like `13px` or `18px`).

## 4. Tips for Making Great Designs in Matloo

1. **Let the Mushaf Page Lead — Everything Else Recedes:** Treat the UI chrome like a quiet library reading lamp. Keep the titlebar slim (`40px`), keep the sidebar floating and closed by default when reading, and avoid visual noise that competes with the Quranic calligraphy.
2. **Separate Layers by Subtle Luminance, Not Heavy Borders:** On dark warm paper, lift surfaces in gentle 2–3% lightness steps (`#121110` desk → `#161412` sidebar → `#1A1816` Mushaf page → `#211E1B` popover). Reserve visible borders (`--input`) strictly for interactive controls and `--border` for quiet hairlines.
3. **Never Use Pure White on Pure Black:** Pure `#FFFFFF` on `#000000` causes halation and eye fatigue during long Quran sessions. Warm off-white (`#EDE6D9`) on deep charcoal (`#1A1816`) preserves 14:1+ legibility while feeling calm at night.
4. **Enforce Inner-vs-Outer Proximity Everywhere:** Container padding must always exceed the gap between siblings inside it (e.g., `16px` sidebar padding with `8px` between rows; `4px` between clustered icon buttons vs `16px` between unrelated toolbar groups).
5. **Never Rely on Color Alone for Bookmarks:** Even though bookmarks have user-chosen colors, always pair color with distinct iconography (**single ribbon** for `فاصل متحرك` vs **stacked/collection icon** for `فاصل متعدد`), Arabic type labels, and checkmarks in submenus so color-blind readers never lose meaning.
6. **Keep On-Page Highlight Tints Whisper-Quiet:** Bookmarked ayah tints should sit at roughly `14%–20%` alpha so the calligraphy's contrast stays well above AAA and tajweed/diacritic marks remain crisp.
7. **Respect Native Arabic RTL Ergonomics:** Always use logical Tailwind properties (`ps-`, `pe-`, `ms-`, `me-`, `start-`, `end-`, `text-start`), wrap keyboard shortcuts in `<kbd dir="ltr">` so symbols never invert, and keep `←` as next page and `→` as previous page.
8. **Design All Interactive States, Including Empty States:** Every control needs default, hover, active, disabled, and an instant (`0ms`) `2px` `:focus-visible` ring. Empty bookmark and search states should briefly teach the user what to do rather than showing a blank void.
9. **Keep Motion Fast and Purposeful:** Limit transitions (floating sidebar slide, popover fade, ayah jump highlight) to `150–200ms` with `cubic-bezier(0.22, 1, 0.36, 1)`, name explicit CSS properties (never `transition-all`), and honor `prefers-reduced-motion: reduce`.
10. **Keep the Custom Quranic Page Border Authentic and Uncluttered:** Place the editable page number cleanly centered beneath each Mushaf page with generous breathing room (`12–16px` below the page frame) so it feels like a real printed Mushaf medallion rather than a web form input.
