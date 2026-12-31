# Matloo (متلو) — Design System Specification (`DESIGN.md`)

**Repository:** [ali-ghamdan/Matloo](https://github.com/ali-ghamdan/Matloo)  
**Version:** `v0.5.0` (Beta)  
**Platforms:** Desktop (Linux, Windows, macOS) & Android  
**UI Stack:** React 19 + TypeScript + Tailwind CSS v4 + `shadcn/ui` (`@base-ui/react`)  
**Language & Direction:** Arabic Only (`<html lang="ar" dir="rtl">`, `<DirectionProvider direction="rtl">`)  
**Source of Truth:** `src/index.css`, `src/lib/display-settings.ts`, `src/lib/design-tokens-contrast.test.ts`

---

## 1. Color System — 4 Explicit Themes

All semantic tokens are defined in OKLCH inside `src/index.css` and verified automatically by `src/lib/design-tokens-contrast.test.ts`. Elevation separates four planes: **Desk** (`--background`), **Sidebar** (`--sidebar`), **Mushaf Leaf** (`--mushaf-page`), and **Floating Overlay** (`--card` / `--popover`).

### 1.1 `dark` (Default — `:root`)

```css
:root {
  color-scheme: dark;
  --background: oklch(0.1784 0.0026 67.7);
  --foreground: oklch(0.9269 0.019 83.1);
  --mushaf-page: oklch(0.2106 0.005 67.6);
  --mushaf-ink: oklch(0.9269 0.019 83.1);
  --card: oklch(0.2373 0.0073 67.5);
  --card-foreground: oklch(0.9269 0.019 83.1);
  --popover: oklch(0.2373 0.0073 67.5);
  --popover-foreground: oklch(0.9269 0.019 83.1);
  --primary: oklch(0.6185 0.1014 166.4);
  --primary-foreground: oklch(0.1851 0.0088 169.2);
  --secondary: oklch(0.2715 0.0094 67.4);
  --secondary-foreground: oklch(0.9269 0.019 83.1);
  --muted: oklch(0.2715 0.0094 67.4);
  --muted-foreground: oklch(0.7159 0.0224 79);
  --accent: oklch(0.2715 0.0094 67.4);
  --accent-foreground: oklch(0.9269 0.019 83.1);
  --destructive: oklch(0.65 0.1776 23.7);
  --destructive-foreground: oklch(0.1784 0.0026 67.7);
  --border: oklch(0.2876 0.0107 73.5);
  --input: oklch(0.5464 0.0214 75.2);
  --ring: oklch(0.6185 0.1014 166.4);
  --sidebar: oklch(0.1928 0.0051 67.5);
  --sidebar-foreground: oklch(0.9269 0.019 83.1);
  --sidebar-primary: oklch(0.6185 0.1014 166.4);
  --sidebar-primary-foreground: oklch(0.1851 0.0088 169.2);
  --sidebar-accent: oklch(0.2715 0.0094 67.4);
  --sidebar-accent-foreground: oklch(0.9269 0.019 83.1);
  --sidebar-border: oklch(0.2876 0.0107 73.5);
  --sidebar-ring: oklch(0.6185 0.1014 166.4);
  --bookmark-single: oklch(0.7005 0.1144 165.9);
  --bookmark-multi: oklch(0.7184 0.1123 65.6);
  --radius: 0.5rem;
}
```

### 1.2 `oled` (`:root[data-theme="oled"]`)

True-black canvas and desk for OLED screens; shares primary, ink, and bookmark hues with `dark`.

```css
:root[data-theme="oled"] {
  color-scheme: dark;
  --background: oklch(0 0 0);
  --foreground: oklch(0.9269 0.019 83.1);
  --mushaf-page: oklch(0 0 0);
  --mushaf-ink: oklch(0.9269 0.019 83.1);
  --card: oklch(0.14 0.002 67.7);
  --popover: oklch(0.14 0.002 67.7);
  --secondary: oklch(0.2 0.004 67.4);
  --muted: oklch(0.2 0.004 67.4);
  --accent: oklch(0.2 0.004 67.4);
  --border: oklch(0.24 0.006 73.5);
  --sidebar: oklch(0.08 0.001 67.5);
  --sidebar-accent: oklch(0.2 0.004 67.4);
  --sidebar-border: oklch(0.24 0.006 73.5);
}
```

### 1.3 `light` (`:root[data-theme="light"]`)

```css
:root[data-theme="light"] {
  color-scheme: light;
  --background: oklch(0.975 0.002 90);
  --foreground: oklch(0.18 0.01 70);
  --mushaf-page: oklch(1 0 0);
  --mushaf-ink: oklch(0.18 0.01 70);
  --card: oklch(1 0 0);
  --card-foreground: oklch(0.18 0.01 70);
  --popover: oklch(1 0 0);
  --popover-foreground: oklch(0.18 0.01 70);
  --primary: oklch(0.48 0.115 166.4);
  --primary-foreground: oklch(0.99 0 0);
  --secondary: oklch(0.945 0.004 85);
  --secondary-foreground: oklch(0.2 0.01 70);
  --muted: oklch(0.945 0.004 85);
  --muted-foreground: oklch(0.46 0.012 75);
  --accent: oklch(0.935 0.006 85);
  --accent-foreground: oklch(0.18 0.01 70);
  --destructive: oklch(0.55 0.19 25);
  --destructive-foreground: oklch(0.99 0 0);
  --border: oklch(0.88 0.006 80);
  --input: oklch(0.64 0.01 75);
  --ring: oklch(0.48 0.115 166.4);
  --sidebar: oklch(0.96 0.003 90);
  --sidebar-foreground: oklch(0.18 0.01 70);
  --sidebar-primary: oklch(0.48 0.115 166.4);
  --sidebar-primary-foreground: oklch(0.99 0 0);
  --sidebar-accent: oklch(0.92 0.006 85);
  --sidebar-accent-foreground: oklch(0.18 0.01 70);
  --sidebar-border: oklch(0.88 0.006 80);
  --sidebar-ring: oklch(0.48 0.115 166.4);
  --bookmark-single: oklch(0.50 0.12 165.9);
  --bookmark-multi: oklch(0.54 0.13 65.6);
}
```

### 1.4 `sepia` (`:root[data-theme="sepia"]`)

```css
:root[data-theme="sepia"] {
  color-scheme: light;
  --background: oklch(0.903 0.033 85.5);
  --foreground: oklch(0.258 0.022 72.8);
  --mushaf-page: oklch(0.944 0.028 88.8);
  --mushaf-ink: oklch(0.258 0.022 72.8);
  --card: oklch(0.968 0.020 87.5);
  --card-foreground: oklch(0.258 0.022 72.8);
  --popover: oklch(0.968 0.020 87.5);
  --popover-foreground: oklch(0.258 0.022 72.8);
  --primary: oklch(0.4426 0.0792 167.2);
  --primary-foreground: oklch(0.968 0.020 87.5);
  --secondary: oklch(0.8798 0.0376 84.6);
  --secondary-foreground: oklch(0.3960 0.0344 73.5);
  --muted: oklch(0.8798 0.0376 84.6);
  --muted-foreground: oklch(0.455 0.037 74.6);
  --accent: oklch(0.8617 0.0406 84.6);
  --accent-foreground: oklch(0.258 0.022 72.8);
  --destructive: oklch(0.4669 0.1535 28.5);
  --destructive-foreground: oklch(0.968 0.020 87.5);
  --border: oklch(0.828 0.041 83.1);
  --input: oklch(0.588 0.050 81.0);
  --ring: oklch(0.4426 0.0792 167.2);
  --sidebar: oklch(0.924 0.030 85.6);
  --sidebar-foreground: oklch(0.258 0.022 72.8);
  --sidebar-primary: oklch(0.4426 0.0792 167.2);
  --sidebar-primary-foreground: oklch(0.968 0.020 87.5);
  --sidebar-accent: oklch(0.8617 0.0406 84.6);
  --sidebar-accent-foreground: oklch(0.258 0.022 72.8);
  --sidebar-border: oklch(0.828 0.041 83.1);
  --sidebar-ring: oklch(0.4426 0.0792 167.2);
  --bookmark-single: oklch(0.4426 0.0792 167.2);
  --bookmark-multi: oklch(0.4665 0.1009 70.2);
}
```

### 1.5 Canvas & Meta Hex Constants (`src/lib/display-settings.ts`)

| Token | `dark` | `oled` | `light` | `sepia` |
| :--- | :---: | :---: | :---: | :---: |
| `theme-color` (desk) | `#121110` | `#000000` | `#F7F7F5` | `#E9DEC7` |
| Mushaf ink | `#EDE6D9` | `#EDE6D9` | `#1A1917` | `#2A2218` |
| Tasmee' mask block | `#2A2622` | `#141414` | `#E5E5E5` | `#E4D7BD` |
| Selection band | `#3D997840` | `#3D997840` | `#10B9814D` | `#0D948852` |
| Active audio highlight | `#00C8FF` | `#00C8FF` | `#0284C7` | `#0284C7` |
| Shine base | `#4BB58E` | `#4BB58E` | `#059669` | `#059669` |

Text selection uses `color-mix(in oklab, var(--primary) 28%, transparent)` with `var(--foreground)`.

### 1.6 Automated WCAG Contrast Gates (`design-tokens-contrast.test.ts`)

* **All 4 themes (`>= 4.5:1`):** `foreground` on `background`/`mushaf-page`/`sidebar`, `card-foreground` on `card`, `popover-foreground` on `popover`, `sidebar-foreground` on `sidebar`, `muted-foreground` on `background`/`sidebar`/`popover`, `primary-foreground` on `primary`, `secondary-foreground` on `secondary`, `accent-foreground` on `accent`, `destructive-foreground` on `destructive`, `sidebar-primary-foreground` on `sidebar-primary`, `sidebar-accent-foreground` on `sidebar-accent`.
* **`dark` thresholds:** `foreground` on `mushaf-page`/`sidebar` (`>= 7:1`), `muted-foreground` on `sidebar` (`>= 7:1`), `bookmark-multi` on `sidebar` (`>= 7:1`), `muted-foreground` on `popover` (`>= 4.5:1`), `primary-foreground` on `primary` (`>= 4.5:1`), `input` on `popover` (`>= 3:1`).
* **Semantic & UI pairs:** `destructive` on `card` (`dark`/`oled >= 4.5:1`), `input` on `background` (`light`/`sepia >= 3:1`), `bookmark-multi` on `sidebar` (`light`/`sepia >= 4.5:1`), `primary` & `bookmark-single` on `sidebar` (`sepia >= 4.5:1`), `destructive` on `background` (`sepia >= 4.5:1`).

---

## 2. Typography, Spacing, Radius & Elevation

* **UI Font:** Locally bundled `IBM Plex Sans Arabic` (`400`, `500`, `600`, `font-display: swap`), mapped to `--font-sans` and `--font-heading`.
* **Mushaf Calligraphy:** Vector-rendered exclusively by `@quran.ws/engine`.
* **Numerals:** Use `tabular-nums` (`font-variant-numeric: tabular-nums`) for Surah, Juz, Hizb, page numbers, and percentages.
* **Keyboard shortcuts:** Wrap `<Kbd>` contents in `dir="ltr"` with `[unicode-bidi:isolate]` so symbols never invert in RTL.
* **UI Zoom (`src/lib/display-settings.ts`):** `0.8` to `1.4` (`0.05` step, default `1.0`).
* **Type Scale:**
  * Title: `1.125rem` (`18px`, `600`, `leading-snug`)
  * Body / rows / menus: `0.9375rem` (`15px`, `400/500`, `leading-relaxed`)
  * Controls / compact chrome: `0.75rem–0.875rem` (`12–14px`)
  * Meta / mobile nav labels: `0.6875rem–0.8125rem` (`11–13px`)
* **Spacing Scale:** `4px` base grid (`4, 8, 12, 16, 20, 24, 32px`). Touch controls maintain minimum `44×44px` (`size-11`) or `56px` (`min-h-14`) height on mobile.
* **Border Radius (`--radius: 0.5rem`):**
  * `--radius-sm`: `calc(var(--radius) * 0.6)` (`4.8px`)
  * `--radius-md`: `calc(var(--radius) * 0.8)` (`6.4px`)
  * `--radius-lg`: `var(--radius)` (`8px`)
  * `--radius-xl`: `calc(var(--radius) * 1.4)` (`11.2px`)
  * `--radius-2xl`: `calc(var(--radius) * 1.8)` (`14.4px`)
  * `--radius-3xl`: `calc(var(--radius) * 2.2)` (`17.6px`)
  * `--radius-4xl`: `calc(var(--radius) * 2.6)` (`20.8px`)
* **Elevation & Shadows:**
  * Floating overlays (`Popover`, `Select`, `ContextMenu`): `bg-popover shadow-md ring-1 ring-foreground/10`.
  * Modal overlays (`Dialog`, `AlertDialog`): `bg-popover ring-1 ring-foreground/10` over `bg-black/10 supports-backdrop-filter:backdrop-blur-xs`.
  * Chrome dividers: `1px` `border-border` / `border-border/80`.
* **Motion:**
  * Popover/dialog/menu enter & exit: `duration-100` (`fade-in-0`/`zoom-in-95`, slide from logical side).
  * Controls, hover states, and progress bars: `duration-150` explicit properties (`transition-colors`, `transition-[width]`).
  * Mobile chrome auto-hide & floating bars: `duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]` on `transform`/`opacity`/`bottom`.
  * Always include `motion-reduce:transition-none` and respect `prefers-reduced-motion: reduce` on canvas animations.

---

## 3. Desktop Layout Anatomy

### 3.1 Custom `40px` Titlebar (`src/components/chrome/Titlebar.tsx`)

`h-10 border-b border-border bg-sidebar px-2` with `data-tauri-drag-region`:

* **Start (Right in RTL):** OS window controls (`×`, `□`, `—`), floating sidebar toggle (`Ctrl+B`), Resources button, active Mushaf/Riwayah `Select` (with `تحميل روايات أخرى...`).
* **Center:** `CenterSearchPopover` (`w-[448px] max-w-[calc(100vw-2rem)]`) with **الآيات (Verses)** and **الأحزاب والأرباع (Hizb/Rub')** tabs.
* **End (Left in RTL):** Display popover (theme selector, UI zoom slider `80%–140%`, focus mode `F11 / F`), Tajweed toggle (`تجويد`), Tajweed settings (`lg+`), thematic segments toggle (`الموضوعات`, `lg+`), 24/7 Radio toggle, Tasmee' mic trigger, Bookmarks trigger, About/Update indicator (`lg+`). Below `lg`, secondary controls collapse into an overflow `MoreVerticalIcon` popover.

### 3.2 Floating Sidebar & Docked Tafsir

* **Right Floating Sidebar (`300px`):** Overlays the right edge without pushing or reflowing the Mushaf canvas. Tabs: **الفهرس** (Surah filter + 114 Surahs + 30 Juz) and **الفواصل** (Single & Multi bookmarks).
* **Docked Tafsir Split-Pane:** On desktop, `TafsirDialog` can dock as an RTL side panel instead of a modal overlay.

### 3.3 Responsive Mushaf Surface

* **`< 1024px`:** 1-Page continuous vertical scroll, locked at `100%` scale, centered on `--background` with `24px` vertical gaps.
* **`>= 1024px`:** 2-Page paginated RTL spread (odd right, even left; `←` next 2 pages, `→` previous 2 pages).
* **Under-Page Medallion (`QuranicPageNumber.tsx`):** Centered directly beneath each page inside an ornamental SVG border; click to edit inline (`1–604`) and press `Enter` to jump.
* **Selection & Context Menu:** `Click` selects one ayah; `Shift+Click` multi-selects; `Right-Click` opens `ContextMenu` (copy text, copy as image, tafsir, play audio, Single-Bookmark submenu disabled on multi-select, Multi-Bookmark toggle submenu).

---

## 4. Mobile Layout Anatomy (`src/components/chrome/MobileChrome.tsx`)

No desktop titlebar, drag regions, or window controls on Android. `viewport-fit=cover` with `env(safe-area-inset-top)` / `env(safe-area-inset-bottom)`.

* **Top Bar (auto-hiding `fixed inset-x-0 top-0 z-30 bg-sidebar/95 backdrop-blur-sm`):**
  * Start: Fast settings (`MobileFastSettingsDialog` — theme including `oled`, UI zoom, Tajweed, segments, Mushaf switcher).
  * Center: Tappable context chip (`السورة • ج X • ص Y`, `tabular-nums`) opening `MobileIndexDialog`.
  * End: Search (`MobileSearchDialog`) and Settings (`MobileSettingsDialog` — Tajweed rules, segments manager, resources, Tasmee' setup/history, about).
* **Bottom Navigation (auto-hiding `fixed inset-x-0 bottom-0 z-30 bg-sidebar/95 backdrop-blur-sm`):** 4 equal `min-h-14` tabs: **التسميع** (tap opens sheet; `450ms` long-press vibrates `18ms` and quick-starts free Tasmee'), **الفواصل**, **الفهرس**, **الصوت**.
* **Floating Bars & Sheets:**
  * `MobileTasmeeBar` (unhideable during active Tasmee', smoothly tracks `bottom` via `duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]`).
  * `MobileAudioHud` sits above the bottom navigation bar with transport, offline download, and progress bar.
  * `MobileVerseSheet` opens on `450ms` long-press with quick actions, inline bookmark pills, and an in-place RTL share sub-view.
* **Touch Ergonomics:** `-webkit-tap-highlight-color: transparent`, `user-select: none` and `overscroll-behavior: none` on `<canvas>`, minimum `44px` tap targets.

---

## 5. Tajweed Schemes, Non-Color Cues & Tasmee' States

* **Schemes (`src/lib/tajweed-settings.ts`):**
  * `dar-al-maarifa` (default): Dar Al-Ma'rifah printed mushaf preset (`21` QTD1 class indices).
  * `classic`: color-coded Hafs Tajweed families from `@quran.ws/tajweed-schemes` / `src/lib/quran-tajweed.ts`.
  * Supports per-family hex color overrides (`#RRGGBB`) persisted in `matloo.tajweedSettings.v2` (non-destructive `v1 → v2` migration preserving an explicit `classic` choice) with instant fallback to `darkColor`, `lightColor`, or `sepiaColor`.
* **Non-Color Cues:** Pair every Tajweed rule family and bookmark type with a unique non-color visual cue/icon and Arabic label (single ribbon vs stacked collection icon for bookmarks; distinct legend markers and tooltips for Tajweed rules).
* **Tasmee' Visual Feedback:**
  * Mask blocks follow theme (`#2A2622` dark, `#141414` oled, `#E5E5E5` light, `#E4D7BD` sepia).
  * Experimental or low-SNR uncertain detections must be labeled with non-color uncertainty cues and never styled or worded as definitive rulings.
  * Review sidebar (`TasmeeReviewSidebar.tsx`) and live HUD show clear error classifications (`hifz` / `tashkeel` / `tajweed`), expected vs heard phoneme diffs, and user-dismissible flags.

---

## 6. Component State & Accessibility Checklist

- [ ] Logical Tailwind utilities only (`ps-*`, `pe-*`, `ms-*`, `me-*`, `start-*`, `end-*`, `text-start`, `border-s-*`).
- [ ] All interactive controls have default, hover, active, disabled (`disabled:opacity-50`), and `:focus-visible` ring (`ring-ring`) states.
- [ ] All `aria-label` and `sr-only` strings are in Arabic (override English defaults in `shadcn/ui`).
- [ ] `aria-hidden="true"` on decorative Lucide icons; `aria-pressed` / `aria-expanded` on toggles and triggers.
- [ ] Auto-hidden mobile chrome sets both `aria-hidden={!visible}` and `inert={!visible}`.
- [ ] Empty states guide the user in concise Arabic instead of showing blank space.
- [ ] Transitions name explicit properties and include `motion-reduce:transition-none`.
- [ ] New theme token changes pass `pnpm test` (`src/lib/design-tokens-contrast.test.ts`).
