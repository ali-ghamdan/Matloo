import { isTauri } from "@tauri-apps/api/core";
import {
  CanvasRenderer,
  type QvpEngine,
  type QvpPage,
  type QvpPassage,
  type QvpPassageLayout,
  type QvpSurahHeader,
} from "@quran.ws/engine";
import { SURAHS } from "@/data/quran-metadata";
import { compareAyahs, type SelectedAyah } from "@/hooks/useAyahSelection";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import {
  readResourcePage,
  saveImageToGallery,
  saveImageWithDialog,
  shareExportedImage,
} from "@/lib/ipc";
import { getQiraatRiwayahForMushaf } from "@/lib/qiraat-tajweed";
import {
  clampMushafPage,
  findAyahPageInActiveMushaf,
  formatPageFileName,
  getEngineActiveMushaf,
  getQuranEngine,
  MUSHAF_MAX_PAGE,
} from "@/lib/quran-engine";
import {
  applyDarAlMaarifaTajweedToPage,
  applyQiraatTajweedToPage,
  applyTajweedToPage,
  getHafsTajweedFamilies,
  getTajweedFamiliesForMushaf,
  resolveExportDisabledTajweedFamilies,
} from "@/lib/quran-tajweed";
import type { TajweedSchemeId } from "@/lib/tajweed-settings";

export { toArabicNumbers };

export type QuranImageFormat = "image/png" | "image/jpeg" | "image/webp";
export type PageNumberMode = "canvas_end" | "after_each_page" | "none";
export type QuranImageExportTheme = "light" | "sepia" | "dark" | "oled";

/** PNG default avoids 4:2:0 chroma smear on tajweed tashkeel marks. */
export const DEFAULT_QURAN_IMAGE_FORMAT: QuranImageFormat = "image/png";

export const EXPORT_MAX_CANVAS_WIDTH = 8192;
export const EXPORT_MAX_CANVAS_HEIGHT = 8192;
export const EXPORT_MAX_CANVAS_PIXELS = 16_777_216;

/**
 * Export scale: at least 2x devicePixelRatio, capped to the browser canvas
 * width/height/area budget so very tall ranges stay encodable.
 */
export function resolveExportCanvasScale(
  logicalWidth: number,
  logicalHeight: number,
  devicePixelRatio: number,
): number {
  const requested = Math.max(
    2,
    Number.isFinite(devicePixelRatio) && devicePixelRatio > 0
      ? devicePixelRatio
      : 2,
  );
  const safeWidth = Math.max(1, logicalWidth);
  const safeHeight = Math.max(1, logicalHeight);
  const byWidth = EXPORT_MAX_CANVAS_WIDTH / safeWidth;
  const byHeight = EXPORT_MAX_CANVAS_HEIGHT / safeHeight;
  const byArea = Math.sqrt(EXPORT_MAX_CANVAS_PIXELS / (safeWidth * safeHeight));
  return Math.min(requested, byWidth, byHeight, byArea);
}

export interface TajweedFamilyColorSource {
  readonly lightColor: string;
  readonly darkColor: string;
  readonly sepiaColor?: string;
}

/** 4-theme polarity: sepia → sepiaColor, dark/oled → darkColor, light → lightColor. */
export function resolveTajweedFamilyColor(
  family: TajweedFamilyColorSource,
  theme: QuranImageExportTheme,
): string {
  switch (theme) {
    case "sepia":
      return family.sepiaColor ?? family.lightColor;
    case "dark":
    case "oled":
      return family.darkColor;
    case "light":
    default:
      return family.lightColor;
  }
}

export function resolveExportThemePolarity(
  theme: QuranImageExportTheme | undefined,
  backgroundColor: string,
): QuranImageExportTheme {
  if (theme) {
    return theme;
  }
  return isColorDark(backgroundColor) ? "dark" : "light";
}

const EXPORT_WIDTH = 1440;
const QVP_NONE = 0xffffffff;

export interface QuranImageThemePreset {
  readonly id: string;
  readonly nameAr: string;
  readonly backgroundColor: string;
  readonly accentColor: string;
}

export const QURAN_IMAGE_THEME_PRESETS: readonly QuranImageThemePreset[] = [
  {
    id: "matloo-dark",
    nameAr: "متلو الداكن",
    backgroundColor: "#181715",
    accentColor: "#4BB58E",
  },
  {
    id: "raw-black",
    nameAr: "أسود خام",
    backgroundColor: "#000000",
    accentColor: "#52B788",
  },
  {
    id: "midnight-gold",
    nameAr: "كحلي مذهّب",
    backgroundColor: "#111827",
    accentColor: "#D4A373",
  },
  {
    id: "slate-ice",
    nameAr: "رمادي هادئ",
    backgroundColor: "#DCE3F0",
    accentColor: "#5E6B7C",
  },
  {
    id: "warm-parchment",
    nameAr: "ورقي دافئ",
    backgroundColor: "#F6EFE2",
    accentColor: "#8C6B43",
  },
  {
    id: "pure-light",
    nameAr: "أبيض نقي",
    backgroundColor: "#FFFFFF",
    accentColor: "#2D6A4F",
  },
];

export function getDefaultQuranImageThemePreset(
  theme: QuranImageExportTheme | undefined,
): QuranImageThemePreset {
  const id =
    theme === "sepia"
      ? "warm-parchment"
      : theme === "light"
        ? "pure-light"
        : theme === "oled"
          ? "raw-black"
          : "matloo-dark";
  return (
    QURAN_IMAGE_THEME_PRESETS.find((preset) => preset.id === id) ??
    QURAN_IMAGE_THEME_PRESETS[0]
  );
}

export interface QuranImageExportOptions {
  readonly backgroundColor: string;
  readonly accentColor: string;
  readonly showHeader: boolean;
  readonly showFrame: boolean;
  readonly pageNumberMode: PageNumberMode;
  readonly centerVerses: boolean;
  readonly tajweedColors: boolean;
  readonly tajweedCustomRules: readonly string[];
  readonly tajweedHideAll: boolean;
  readonly showTajweedLegend: boolean;
  /** Defaults to "dar-al-maarifa" when omitted. */
  readonly tajweedScheme?: TajweedSchemeId;
  /** 4-theme polarity for Tajweed colors; falls back to background luminance. */
  readonly theme?: QuranImageExportTheme;
}

export const DEFAULT_QURAN_IMAGE_OPTIONS: QuranImageExportOptions = {
  backgroundColor: QURAN_IMAGE_THEME_PRESETS[0].backgroundColor,
  accentColor: QURAN_IMAGE_THEME_PRESETS[0].accentColor,
  showHeader: true,
  showFrame: false,
  pageNumberMode: "canvas_end",
  centerVerses: false,
  tajweedColors: false,
  tajweedCustomRules: [],
  tajweedHideAll: false,
  showTajweedLegend: true,
  tajweedScheme: "dar-al-maarifa",
};

/**
 * HSP luminance check inspired by `ali-ghamdan/quran-image-creator`
 * to automatically pick high-contrast ink for any background color.
 */
export function isColorDark(hexColor: string): boolean {
  const cleaned = hexColor.trim().replace(/^#/, "");
  const expanded =
    cleaned.length === 3
      ? cleaned
          .split("")
          .map((ch) => `${ch}${ch}`)
          .join("")
      : cleaned.slice(0, 6);
  const value = Number.parseInt(expanded, 16);
  if (Number.isNaN(value)) {
    return true;
  }
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  const hsp = Math.sqrt(0.299 * r * r + 0.587 * g * g + 0.114 * b * b);
  return hsp <= 127.5;
}

function rgbaU32ToCss(color: number): string {
  const r = (color >>> 24) & 0xff;
  const g = (color >>> 16) & 0xff;
  const b = (color >>> 8) & 0xff;
  const a = (color & 0xff) / 255;
  return a >= 0.999
    ? `rgb(${r}, ${g}, ${b})`
    : `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
}

export function formatAyahRangeTitle(ayahs: readonly SelectedAyah[]): string {
  if (ayahs.length === 0) {
    return "";
  }
  const ordered = [...ayahs].sort(compareAyahs);
  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  const firstSurah =
    SURAHS[first.surah - 1]?.nameAr ?? `سورة ${toArabicNumbers(first.surah)}`;
  const lastSurah =
    SURAHS[last.surah - 1]?.nameAr ?? `سورة ${toArabicNumbers(last.surah)}`;

  if (first.surah === last.surah) {
    if (first.ayah === last.ayah) {
      return `سورة ${firstSurah} · آية ${toArabicNumbers(first.ayah)}`;
    }
    return `سورة ${firstSurah} · الآيات ${toArabicNumbers(first.ayah)} – ${toArabicNumbers(last.ayah)}`;
  }

  return `سورة ${firstSurah} (${toArabicNumbers(first.ayah)}) – سورة ${lastSurah} (${toArabicNumbers(last.ayah)})`;
}

export function buildImageFilename(
  ayahs: readonly SelectedAyah[],
  format: QuranImageFormat,
): string {
  const ext =
    format === "image/webp" ? "webp" : format === "image/jpeg" ? "jpg" : "png";
  if (ayahs.length === 0) {
    return `matloo.${ext}`;
  }
  const ordered = [...ayahs].sort(compareAyahs);
  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  if (first.surah === last.surah && first.ayah === last.ayah) {
    return `matloo-${first.surah}-${first.ayah}.${ext}`;
  }
  if (first.surah === last.surah) {
    return `matloo-${first.surah}-${first.ayah}-${last.ayah}.${ext}`;
  }
  return `matloo-${first.surah}_${first.ayah}-${last.surah}_${last.ayah}.${ext}`;
}

interface SurahSegmentSpec {
  readonly surah: number;
  readonly from: number;
  readonly to: number;
  readonly pageNumbers: number[];
}

function groupIntoSurahSegments(
  orderedAyahs: readonly SelectedAyah[],
): SurahSegmentSpec[] {
  const segments: SurahSegmentSpec[] = [];
  for (const item of orderedAyahs) {
    const current = segments[segments.length - 1];
    if (current && current.surah === item.surah) {
      if (item.ayah > current.to) {
        (current as { to: number }).to = item.ayah;
      }
      if (!current.pageNumbers.includes(item.page)) {
        current.pageNumbers.push(item.page);
      }
    } else {
      segments.push({
        surah: item.surah,
        from: item.ayah,
        to: item.ayah,
        pageNumbers: [item.page],
      });
    }
  }
  for (const seg of segments) {
    seg.pageNumbers.sort((a, b) => a - b);
  }
  return segments;
}

export interface LoadIsolatedQvpPageOptions {
  readonly theme?: QuranImageExportTheme;
  readonly tajweedScheme?: TajweedSchemeId;
}

export async function loadIsolatedQvpPage(
  engine: QvpEngine,
  pageNumber: number,
  inkColor: string,
  dark: boolean,
  tajweedColors: boolean,
  options?: LoadIsolatedQvpPageOptions,
): Promise<QvpPage> {
  const safePage = clampMushafPage(pageNumber);
  const activeMushafId = getEngineActiveMushaf();
  let bytes: Uint8Array;
  if (activeMushafId === "hafs") {
    const response = await fetch(`/mushaf/${formatPageFileName(safePage)}`);
    if (!response.ok) {
      throw new Error(
        `Failed to load local Mushaf page ${safePage} (${response.status})`,
      );
    }
    bytes = new Uint8Array(await response.arrayBuffer());
  } else {
    bytes = await readResourcePage(activeMushafId, safePage);
  }
  const page = engine.loadPage(bytes);
  page.setDefaultColor(inkColor);
  page.theme({
    ink: inkColor,
    ayahMark: inkColor,
    numeral: inkColor,
    headers: inkColor,
  });
  page.buildPaths();

  if (tajweedColors) {
    const theme: QuranImageExportTheme =
      options?.theme ?? (dark ? "dark" : "light");
    const isDarkPolarity = theme === "dark" || theme === "oled";
    const isSepiaTheme = theme === "sepia";
    if (activeMushafId === "hafs") {
      if ((options?.tajweedScheme ?? "dar-al-maarifa") === "dar-al-maarifa") {
        await applyDarAlMaarifaTajweedToPage(page, safePage, isDarkPolarity, {
          isSepiaTheme,
        });
      } else {
        await applyTajweedToPage(page, safePage, isDarkPolarity, {
          isSepiaTheme,
        });
      }
    } else if (getQiraatRiwayahForMushaf(activeMushafId) !== null) {
      await applyQiraatTajweedToPage(page, safePage, activeMushafId, isDarkPolarity, {
        isSepiaTheme,
      });
    }
  }

  return page;
}

export interface ResolveUsedTajweedFamiliesOptions {
  readonly theme?: QuranImageExportTheme;
  readonly tajweedScheme?: TajweedSchemeId;
}

export async function resolveUsedTajweedFamilyIdsForAyahs(
  ayahs: readonly SelectedAyah[],
  options: ResolveUsedTajweedFamiliesOptions = {},
): Promise<string[]> {
  if (ayahs.length === 0) {
    return [];
  }
  const activeMushaf = getEngineActiveMushaf();
  const canApplyTajweed =
    activeMushaf === "hafs" ||
    getQiraatRiwayahForMushaf(activeMushaf) !== null;
  if (!canApplyTajweed) {
    return [];
  }

  const scheme = options.tajweedScheme ?? "dar-al-maarifa";
  const theme = options.theme;
  const dark = theme === "dark" || theme === "oled";
  const isSepiaTheme = theme === "sepia";
  const ordered = [...ayahs].sort(compareAyahs);
  const selectedAyahKeySet = new Set(
    ordered.map((a) => `${a.surah}:${a.ayah}`),
  );
  const engine = await getQuranEngine();
  const pageMap = new Map<number, QvpPage>();
  const usedFamilySet = new Set<string>();

  const loadPage = async (pageNumber: number): Promise<QvpPage> => {
    const safe = clampMushafPage(pageNumber);
    let page = pageMap.get(safe);
    if (!page) {
      page = await loadIsolatedQvpPage(
        engine,
        safe,
        "#1C1917",
        false,
        false,
      );
      pageMap.set(safe, page);
    }
    return page;
  };

  try {
    const isNonHafs = activeMushaf !== "hafs";
    for (const spec of groupIntoSurahSegments(ordered)) {
      const minPage = isNonHafs
        ? await findAyahPageInActiveMushaf(
            spec.surah,
            spec.from,
            spec.pageNumbers[0],
          )
        : spec.pageNumbers[0];
      let maxPage = isNonHafs
        ? await findAyahPageInActiveMushaf(
            spec.surah,
            spec.to,
            spec.pageNumbers[spec.pageNumbers.length - 1],
          )
        : spec.pageNumbers[spec.pageNumbers.length - 1];
      if (maxPage < minPage) {
        maxPage = minPage;
      }
      let lastPage: QvpPage | null = null;
      for (let p = minPage; p <= maxPage; p += 1) {
        lastPage = await loadPage(p);
      }
      if (
        lastPage &&
        !lastPage.ayahWordCount(spec.surah, spec.to).isComplete &&
        maxPage < MUSHAF_MAX_PAGE
      ) {
        await loadPage(maxPage + 1);
      }
    }

    for (const [pageNumber, page] of pageMap) {
      const selectedWordsOnPage = new Set<number>();
      for (const w of page.words) {
        if (selectedAyahKeySet.has(`${w.surah}:${w.ayah}`)) {
          selectedWordsOnPage.add(w.index);
        }
      }
      if (selectedWordsOnPage.size === 0) {
        continue;
      }
      const res =
        activeMushaf === "hafs"
          ? scheme === "dar-al-maarifa"
            ? await applyDarAlMaarifaTajweedToPage(page, pageNumber, dark, {
                selectedWordIndices: selectedWordsOnPage,
                isSepiaTheme,
              })
            : await applyTajweedToPage(page, pageNumber, dark, {
                selectedWordIndices: selectedWordsOnPage,
                isSepiaTheme,
              })
          : await applyQiraatTajweedToPage(
              page,
              pageNumber,
              activeMushaf,
              dark,
              {
                selectedWordIndices: selectedWordsOnPage,
                isSepiaTheme,
              },
            );
      for (const id of res.usedFamilyIds) {
        usedFamilySet.add(id);
      }
    }
  } finally {
    for (const page of pageMap.values()) {
      page.free();
    }
  }

  const families =
    activeMushaf === "hafs"
      ? getHafsTajweedFamilies(scheme)
      : getTajweedFamiliesForMushaf(activeMushaf);
  return families
    .filter((family) => usedFamilySet.has(family.id))
    .map((family) => family.id);
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

/**
 * Draws the original KFGQPC Madani calligraphic Surah name directly from the
 * surah's start page `.qvp` vector paths — borderless and without any sans font.
 */
function drawOriginalSurahName(
  ctx: CanvasRenderingContext2D,
  headerPage: QvpPage,
  header: QvpSurahHeader,
  omitted: Set<number> | null,
  centerX: number,
  topY: number,
  targetHeight: number,
  maxWidth: number,
  color: string,
): number {
  const deco = headerPage.decorations[header.decoration];
  if (!deco) {
    return 0;
  }

  const titleW = Math.max(1, header.titleX1 - header.titleX0);
  const titleH = Math.max(1, header.titleY1 - header.titleY0);
  const scale = Math.min(targetHeight / titleH, maxWidth / titleW);
  const drawnW = titleW * scale;
  const drawnH = titleH * scale;
  const destX = centerX - drawnW / 2;

  const paths = headerPage.buildPaths();
  ctx.save();
  ctx.fillStyle = color;
  ctx.translate(destX, topY);
  ctx.scale(scale, scale);
  ctx.translate(-header.titleX0, -header.titleY0);

  const endPath = deco.firstPath + deco.nPaths;
  for (let p = deco.firstPath; p < endPath; p += 1) {
    if (omitted?.has(p)) {
      continue;
    }
    const path2d = paths[p];
    if (path2d) {
      ctx.fill(path2d, headerPage.pathEvenOdd(p) ? "evenodd" : "nonzero");
    }
  }
  ctx.restore();
  return drawnH;
}

/**
 * Draws a scalloped Quranic page-number cartouche with Arabic-Indic numerals.
 */
function drawPageNumberCartouche(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  centerY: number,
  width: number,
  height: number,
  pageLabel: string,
  accentColor: string,
  inkColor: string,
): void {
  ctx.save();
  const x = centerX - width / 2;
  const y = centerY - height / 2;
  const r = height * 0.24;

  drawRoundedRectPath(ctx, x, y, width, height, r);
  ctx.fillStyle = accentColor;
  ctx.globalAlpha = 0.14;
  ctx.fill();
  ctx.globalAlpha = 0.75;
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = Math.max(1.5, height * 0.045);
  ctx.stroke();

  const diamondS = height * 0.2;
  const drawSideDiamond = (dx: number) => {
    ctx.beginPath();
    ctx.moveTo(dx, centerY - diamondS);
    ctx.lineTo(dx + diamondS, centerY);
    ctx.lineTo(dx, centerY + diamondS);
    ctx.lineTo(dx - diamondS, centerY);
    ctx.closePath();
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = Math.max(1.2, height * 0.038);
    ctx.stroke();
  };
  drawSideDiamond(x + height * 0.45);
  drawSideDiamond(x + width - height * 0.45);

  ctx.globalAlpha = 1;
  ctx.direction = "rtl";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = inkColor;
  ctx.font = `600 ${Math.round(height * 0.52)}px "IBM Plex Sans Arabic", sans-serif`;
  ctx.fillText(pageLabel, centerX, centerY + height * 0.03);

  ctx.restore();
}

interface MeasuredLegendRow {
  readonly items: Array<{ label: string; color: string; width: number }>;
  readonly totalWidth: number;
}

interface TajweedLegendFamily extends TajweedFamilyColorSource {
  readonly labelAr: string;
}

function layoutTajweedLegendRows(
  ctx: CanvasRenderingContext2D,
  familyIds: readonly string[],
  familyMap: ReadonlyMap<string, TajweedLegendFamily>,
  maxWidth: number,
  fontSize: number,
  theme: QuranImageExportTheme,
): MeasuredLegendRow[] {
  ctx.save();
  ctx.font = `500 ${fontSize}px "IBM Plex Sans Arabic", sans-serif`;
  const dotSize = Math.round(fontSize * 0.52);
  const dotGap = Math.round(fontSize * 0.45);
  const chipPadX = Math.round(fontSize * 0.85);
  const itemGap = Math.round(fontSize * 0.75);

  const rows: MeasuredLegendRow[] = [];
  let currentItems: Array<{ label: string; color: string; width: number }> = [];
  let currentW = 0;

  for (const id of familyIds) {
    const fam = familyMap.get(id);
    if (!fam) continue;
    const textW = ctx.measureText(fam.labelAr).width;
    const chipW = textW + dotSize + dotGap + chipPadX * 2;
    const nextW = currentItems.length > 0 ? currentW + itemGap + chipW : chipW;

    const legendColor = resolveTajweedFamilyColor(fam, theme);
    if (currentItems.length > 0 && nextW > maxWidth) {
      rows.push({ items: currentItems, totalWidth: currentW });
      currentItems = [{ label: fam.labelAr, color: legendColor, width: chipW }];
      currentW = chipW;
    } else {
      currentItems.push({ label: fam.labelAr, color: legendColor, width: chipW });
      currentW = nextW;
    }
  }
  if (currentItems.length > 0) {
    rows.push({ items: currentItems, totalWidth: currentW });
  }
  ctx.restore();
  return rows;
}

function drawTajweedLegendRows(
  ctx: CanvasRenderingContext2D,
  rows: readonly MeasuredLegendRow[],
  centerX: number,
  topY: number,
  fontSize: number,
  rowHeight: number,
  rowGap: number,
  inkColor: string,
  accentColor: string,
): void {
  ctx.save();
  ctx.font = `500 ${fontSize}px "IBM Plex Sans Arabic", sans-serif`;
  ctx.direction = "rtl";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";

  const dotRadius = fontSize * 0.28;
  const dotGap = Math.round(fontSize * 0.45);
  const chipPadX = Math.round(fontSize * 0.85);
  const itemGap = Math.round(fontSize * 0.75);

  let y = topY;
  for (const row of rows) {
    // Lay chips right-to-left centered on `centerX`.
    let rightX = centerX + row.totalWidth / 2;
    const midY = y + rowHeight / 2;

    for (const item of row.items) {
      const chipX = rightX - item.width;
      drawRoundedRectPath(ctx, chipX, y, item.width, rowHeight, rowHeight / 2);
      ctx.fillStyle = accentColor;
      ctx.globalAlpha = 0.08;
      ctx.fill();
      ctx.strokeStyle = accentColor;
      ctx.globalAlpha = 0.28;
      ctx.lineWidth = 1.25;
      ctx.stroke();

      ctx.globalAlpha = 1;
      const dotX = rightX - chipPadX - dotRadius;
      ctx.fillStyle = item.color;
      ctx.beginPath();
      ctx.arc(dotX, midY, dotRadius, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = inkColor;
      ctx.fillText(item.label, dotX - dotRadius - dotGap, midY + fontSize * 0.04);

      rightX -= item.width + itemGap;
    }
    y += rowHeight + rowGap;
  }
  ctx.restore();
}

interface PreparedPageVectorSlice {
  readonly page: QvpPage;
  readonly pageNumber: number;
  readonly pathIndices: readonly number[];
  readonly cropX0: number;
  readonly cropY0: number;
  readonly scale: number;
  readonly destX: number;
  readonly drawHeight: number;
}

/**
 * Extracts all vector path indices for the selected ayahs on `page` — including
 * EVERY selected ayah's words AND every selected ayah's end medallion — at their
 * exact printed Mushaf coordinates.
 */
function buildPageVectorSlice(
  page: QvpPage,
  surah: number,
  from: number,
  to: number,
  outerPadX: number,
  canvasWidth: number,
  contentWidth: number,
): PreparedPageVectorSlice | null {
  const pathIndices: number[] = [];
  const selectedWordSet = new Set<number>();
  const selectedDecoPathSet = new Set<number>();
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const expandBox = (x0: number, y0: number, x1: number, y1: number) => {
    if (x0 < minX) minX = x0;
    if (y0 < minY) minY = y0;
    if (x1 > maxX) maxX = x1;
    if (y1 > maxY) maxY = y1;
  };

  for (const w of page.words) {
    if (w.surah === surah && w.ayah >= from && w.ayah <= to) {
      selectedWordSet.add(w.index);
      expandBox(w.x0, w.y0, w.x1, w.y1);
      if (!page.hasLetters()) {
        const end = w.firstPath + w.nPaths;
        for (let p = w.firstPath; p < end; p += 1) {
          pathIndices.push(p);
        }
      }
    }
  }

  const seenDecorations = new Set<number>();
  for (const a of page.ayahs) {
    if (
      a.surah === surah &&
      a.ayah >= from &&
      a.ayah <= to &&
      a.ayahMarkDecoration !== QVP_NONE &&
      !seenDecorations.has(a.ayahMarkDecoration)
    ) {
      seenDecorations.add(a.ayahMarkDecoration);
      const deco = page.decorations[a.ayahMarkDecoration];
      if (deco) {
        expandBox(deco.x0, deco.y0, deco.x1, deco.y1);
        const end = deco.firstPath + deco.nPaths;
        for (let p = deco.firstPath; p < end; p += 1) {
          selectedDecoPathSet.add(p);
          if (!page.hasLetters()) {
            pathIndices.push(p);
          }
        }
      }
    }
  }

  for (const deco of page.decorations) {
    if (
      (deco.decoration === 3 || deco.decoration === 4) &&
      deco.surah === surah &&
      deco.ayah >= from &&
      deco.ayah <= to &&
      !seenDecorations.has(deco.index)
    ) {
      seenDecorations.add(deco.index);
      expandBox(deco.x0, deco.y0, deco.x1, deco.y1);
      const end = deco.firstPath + deco.nPaths;
      for (let p = deco.firstPath; p < end; p += 1) {
        selectedDecoPathSet.add(p);
        if (!page.hasLetters()) {
          pathIndices.push(p);
        }
      }
    }
  }

  if (page.hasLetters()) {
    page.layout({
      viewportW: page.width,
      viewportH: page.height,
      surahFrames: false,
    });
    const drawList = page.layoutDrawList(0, page.height);
    for (let k = 0; k < drawList.length; k += 2) {
      const p = drawList[k];
      if (selectedWordSet.has(page.pathWord(p)) || selectedDecoPathSet.has(p)) {
        pathIndices.push(p);
      }
    }
  }

  if (pathIndices.length === 0 || !Number.isFinite(minX)) {
    return null;
  }

  const pad = 2;
  const cropX0 = Math.max(0, minX - pad);
  const cropY0 = Math.max(0, minY - pad);
  const cropX1 = Math.min(page.width, maxX + pad);
  const cropY1 = Math.min(page.height, maxY + pad);

  const cropW = Math.max(1, cropX1 - cropX0);
  const cropH = Math.max(1, cropY1 - cropY0);
  const printedBlockWidth = Math.max(cropW, page.width * 0.86);
  const pageMarginX = (page.width - printedBlockWidth) / 2;
  const scale = contentWidth / printedBlockWidth;

  const drawWidth = cropW * scale;
  const drawHeight = cropH * scale;
  const rawDestX = outerPadX + (cropX0 - pageMarginX) * scale;
  const destX = Math.max(
    outerPadX,
    Math.min(canvasWidth - outerPadX - drawWidth, rawDestX),
  );

  return {
    page,
    pageNumber: page.page,
    pathIndices,
    cropX0,
    cropY0,
    scale,
    destX,
    drawHeight,
  };
}

function drawPageVectorSlice(
  ctx: CanvasRenderingContext2D,
  slice: PreparedPageVectorSlice,
  topY: number,
): void {
  const paths = slice.page.buildPaths();
  const colors = slice.page.colors();
  ctx.save();
  ctx.translate(slice.destX, topY);
  ctx.scale(slice.scale, slice.scale);
  ctx.translate(-slice.cropX0, -slice.cropY0);

  let lastColor = -1;
  for (const p of slice.pathIndices) {
    const path2d = paths[p];
    if (!path2d) continue;
    const col = colors[p];
    if (col !== lastColor) {
      ctx.fillStyle = rgbaU32ToCss(col);
      lastColor = col;
    }
    ctx.fill(path2d, slice.page.pathEvenOdd(p) ? "evenodd" : "nonzero");
  }
  ctx.restore();
}

interface PreparedSegment {
  readonly spec: SurahSegmentSpec;
  readonly passage: QvpPassage | null;
  readonly layout: QvpPassageLayout | null;
  readonly vectorSlices: readonly PreparedPageVectorSlice[];
  readonly basmalah: QvpPassage | null;
  readonly basmalahLayout: QvpPassageLayout | null;
  readonly contentHeight: number;
  readonly headerPage: QvpPage | null;
  readonly headerInfo: QvpSurahHeader | null;
  readonly headerOmitted: Set<number> | null;
  readonly headerHeight: number;
}

/**
 * Renders the selected contiguous ayah range into a crisp high-resolution
 * `HTMLCanvasElement` completely offline using `@quran.ws/engine`.
 */
export async function renderAyahRangeToCanvas(
  ayahs: readonly SelectedAyah[],
  options: QuranImageExportOptions,
  mushafDisabledTajweedFamilies: ReadonlySet<string> = new Set(),
): Promise<HTMLCanvasElement> {
  if (ayahs.length === 0) {
    throw new Error("لا توجد آيات محددة للتصدير.");
  }

  const ordered = [...ayahs].sort(compareAyahs);
  const segments = groupIntoSurahSegments(ordered);
  const engine = await getQuranEngine();

  const backgroundDark = isColorDark(options.backgroundColor);
  const inkColor = backgroundDark ? "#F5EFE6" : "#1C1917";
  const accentColor = options.accentColor;
  const theme = resolveExportThemePolarity(
    options.theme,
    options.backgroundColor,
  );
  const dark = theme === "dark" || theme === "oled";
  const isSepiaTheme = theme === "sepia";
  const tajweedScheme: TajweedSchemeId =
    options.tajweedScheme ?? "dar-al-maarifa";
  const activeMushafForExport = getEngineActiveMushaf();
  const schemeFamilies =
    activeMushafForExport === "hafs"
      ? getHafsTajweedFamilies(tajweedScheme)
      : null;
  const effectiveDisabledFamilies = schemeFamilies
    ? new Set(
        options.tajweedHideAll
          ? schemeFamilies.map((f) => f.id)
          : options.tajweedCustomRules.length > 0
            ? schemeFamilies
                .filter((f) => !options.tajweedCustomRules.includes(f.id))
                .map((f) => f.id)
            : schemeFamilies
                .filter((f) => mushafDisabledTajweedFamilies.has(f.id))
                .map((f) => f.id),
      )
    : resolveExportDisabledTajweedFamilies(
        options.tajweedCustomRules,
        options.tajweedHideAll,
        mushafDisabledTajweedFamilies,
        activeMushafForExport,
      );

  const width = EXPORT_WIDTH;
  const outerPadX = Math.round(width * 0.08);
  const outerPadY = Math.round(width * 0.07);
  const contentWidth = width - outerPadX * 2;
  const targetLineSpacingPx = Math.round(width * 0.095);
  const targetSurahNameHeight = Math.round(width * 0.068);
  const headerGap = Math.round(width * 0.04);
  const basmalahGap = Math.round(width * 0.025);
  const cropPageGap = Math.round(width * 0.022);
  const segmentGap = Math.round(width * 0.06);
  const cartoucheWidth = Math.round(width * 0.145);
  const cartoucheHeight = Math.round(width * 0.044);
  const perPageCartoucheBlock = cartoucheHeight + Math.round(width * 0.045);

  const pageMap = new Map<number, QvpPage>();
  const passagesToFree: QvpPassage[] = [];
  const allUsedFamilySet = new Set<string>();

  const selectedAyahKeySet = new Set(
    ordered.map((a) => `${a.surah}:${a.ayah}`),
  );

  const getOrLoadPage = async (
    pageNumber: number,
    forSelectedContent = true,
  ): Promise<QvpPage> => {
    const safe = clampMushafPage(pageNumber);
    const existing = pageMap.get(safe);
    if (existing) {
      return existing;
    }
    const activeMushaf = getEngineActiveMushaf();
    const canApplyTajweed =
      activeMushaf === "hafs" ||
      getQiraatRiwayahForMushaf(activeMushaf) !== null;
    const loaded = await loadIsolatedQvpPage(
      engine,
      safe,
      inkColor,
      backgroundDark,
      false,
      { theme, tajweedScheme },
    );
    if (forSelectedContent && options.tajweedColors && canApplyTajweed) {
      const selectedWordsOnPage = new Set<number>();
      for (const w of loaded.words) {
        if (selectedAyahKeySet.has(`${w.surah}:${w.ayah}`)) {
          selectedWordsOnPage.add(w.index);
        }
      }
      const res =
        activeMushaf === "hafs"
          ? tajweedScheme === "dar-al-maarifa"
            ? await applyDarAlMaarifaTajweedToPage(loaded, safe, dark, {
                disabledFamilies: effectiveDisabledFamilies,
                selectedWordIndices: selectedWordsOnPage,
                isSepiaTheme,
              })
            : await applyTajweedToPage(loaded, safe, dark, {
                disabledFamilies: effectiveDisabledFamilies,
                selectedWordIndices: selectedWordsOnPage,
                isSepiaTheme,
              })
          : await applyQiraatTajweedToPage(loaded, safe, activeMushaf, dark, {
              disabledFamilies: effectiveDisabledFamilies,
              selectedWordIndices: selectedWordsOnPage,
              isSepiaTheme,
            });
      for (const id of res.usedFamilyIds) {
        allUsedFamilySet.add(id);
      }
    }
    pageMap.set(safe, loaded);
    return loaded;
  };

  try {
    const prepared: PreparedSegment[] = [];

    for (const spec of segments) {
      const isNonHafs = getEngineActiveMushaf() !== "hafs";
      const minPage = isNonHafs
        ? await findAyahPageInActiveMushaf(spec.surah, spec.from, spec.pageNumbers[0])
        : spec.pageNumbers[0];
      let maxPage = isNonHafs
        ? await findAyahPageInActiveMushaf(
            spec.surah,
            spec.to,
            spec.pageNumbers[spec.pageNumbers.length - 1],
          )
        : spec.pageNumbers[spec.pageNumbers.length - 1];
      if (maxPage < minPage) {
        maxPage = minPage;
      }
      const segPageNumbers: number[] = [];
      for (let p = minPage; p <= maxPage; p += 1) {
        segPageNumbers.push(p);
      }

      const segPages: QvpPage[] = [];
      for (const p of segPageNumbers) {
        segPages.push(await getOrLoadPage(p));
      }

      // If the final ayah continues onto the next page, include that page too.
      const lastLoaded = segPages[segPages.length - 1];
      if (
        lastLoaded &&
        !lastLoaded.ayahWordCount(spec.surah, spec.to).isComplete &&
        maxPage < MUSHAF_MAX_PAGE
      ) {
        maxPage += 1;
        segPages.push(await getOrLoadPage(maxPage));
      }

      let passage: QvpPassage | null = null;
      let layout: QvpPassageLayout | null = null;
      const vectorSlices: PreparedPageVectorSlice[] = [];
      let contentHeight = 0;
      let basmalahScale = targetLineSpacingPx / (segPages[0]?.lineSpacing || 30);

      if (options.centerVerses) {
        passage = engine.loadPassage(segPages, spec.surah, spec.from, spec.to);
        passagesToFree.push(passage);

        const passageScale = targetLineSpacingPx / passage.lineSpacing;
        basmalahScale = passageScale * 0.92;
        layout = passage.layout({
          width: contentWidth,
          scale: passageScale,
          lineSpacing: 1.18,
          padding: Math.round(width * 0.01),
          align: "center",
        });

        if (!layout) {
          throw new Error("تعذّر تنسيق الآيات المحددة للتصدير.");
        }
        contentHeight = Math.ceil(layout.height);
        if (options.pageNumberMode === "after_each_page") {
          contentHeight += perPageCartoucheBlock;
        }
      } else {
        // Exact printed Mushaf positions with EVERY selected ayah's end medallion
        for (const page of segPages) {
          const slice = buildPageVectorSlice(
            page,
            spec.surah,
            spec.from,
            spec.to,
            outerPadX,
            width,
            contentWidth,
          );
          if (!slice) {
            continue;
          }
          basmalahScale = slice.scale * 0.92;
          if (vectorSlices.length > 0) {
            contentHeight += cropPageGap;
          }
          vectorSlices.push(slice);
          contentHeight += Math.ceil(slice.drawHeight);
          if (options.pageNumberMode === "after_each_page") {
            contentHeight += perPageCartoucheBlock;
          }
        }

        if (vectorSlices.length === 0) {
          throw new Error("تعذّر استخراج الآيات المحددة من صفحات المصحف.");
        }
      }

      // Optional Basmalah when range starts at ayah 1 (except Surah 1 & Surah 9)
      let basmalah: QvpPassage | null = null;
      let basmalahLayout: QvpPassageLayout | null = null;
      if (spec.from === 1 && spec.surah !== 1 && spec.surah !== 9) {
        try {
          basmalah = engine.loadBasmalah(segPages, spec.surah);
          passagesToFree.push(basmalah);
          basmalahLayout = basmalah.layout({
            width: contentWidth,
            scale: basmalahScale,
            lineSpacing: 1.0,
            padding: 4,
            align: "center",
          });
        } catch {
          basmalah = null;
          basmalahLayout = null;
        }
      }

      // Original calligraphic Surah name from surah's startPage (no border)
      let headerPage: QvpPage | null = null;
      let headerInfo: QvpSurahHeader | null = null;
      let headerOmitted: Set<number> | null = null;
      let headerHeight = 0;

      if (options.showHeader) {
        const surahMeta = SURAHS[spec.surah - 1];
        if (surahMeta) {
          const activeStartPage =
            getEngineActiveMushaf() === "hafs"
              ? surahMeta.startPage
              : await findAyahPageInActiveMushaf(spec.surah, 1, surahMeta.startPage);
          const candidatePages =
            activeStartPage > 1
              ? [activeStartPage, activeStartPage - 1]
              : [activeStartPage];
          for (const candidate of candidatePages) {
            const p = await getOrLoadPage(candidate, false);
            const hdrLayout = p.layout({
              viewportW: p.width,
              viewportH: p.height,
              surahFrames: false,
            });
            const found =
              p.surahHeaders().find((h) => h.surah === spec.surah) ?? null;
            if (found) {
              headerPage = p;
              headerInfo = found;
              headerOmitted = hdrLayout.omitted;
              break;
            }
          }
          if (headerInfo) {
            const titleW = Math.max(1, headerInfo.titleX1 - headerInfo.titleX0);
            const titleH = Math.max(1, headerInfo.titleY1 - headerInfo.titleY0);
            const scale = Math.min(
              targetSurahNameHeight / titleH,
              (contentWidth * 0.65) / titleW,
            );
            headerHeight = Math.ceil(titleH * scale);
          }
        }
      }

      prepared.push({
        spec,
        passage,
        layout,
        vectorSlices,
        basmalah,
        basmalahLayout,
        contentHeight,
        headerPage,
        headerInfo,
        headerOmitted,
        headerHeight,
      });
    }

    // Measure optional used-rules Tajweed legend below the verses
    const activeMushafId = getEngineActiveMushaf();
    const legendFamilies =
      activeMushafId === "hafs"
        ? getHafsTajweedFamilies(tajweedScheme)
        : getTajweedFamiliesForMushaf(activeMushafId);
    const usedFamilyIds = legendFamilies
      .filter((f) => allUsedFamilySet.has(f.id))
      .map((f) => f.id);
    const legendFontSize = Math.round(width * 0.017);
    const legendRowHeight = Math.round(legendFontSize * 1.9);
    const legendRowGap = Math.round(legendFontSize * 0.55);
    const legendTopGap = Math.round(width * 0.038);
    let legendRows: MeasuredLegendRow[] = [];
    let legendBlockHeight = 0;

    if (options.tajweedColors && options.showTajweedLegend && usedFamilyIds.length > 0) {
      const measureCanvas = document.createElement("canvas");
      const measureCtx = measureCanvas.getContext("2d");
      if (measureCtx) {
        legendRows = layoutTajweedLegendRows(
          measureCtx,
          usedFamilyIds,
          new Map(legendFamilies.map((f) => [f.id, f])),
          contentWidth,
          legendFontSize,
          theme,
        );
        if (legendRows.length > 0) {
          legendBlockHeight =
            legendTopGap +
            legendRows.length * legendRowHeight +
            (legendRows.length - 1) * legendRowGap;
        }
      }
    }

    const canvasEndFooterBlock =
      options.pageNumberMode === "canvas_end"
        ? cartoucheHeight + Math.round(width * 0.05)
        : 0;

    let bodyHeight = 0;
    for (let i = 0; i < prepared.length; i += 1) {
      const seg = prepared[i];
      if (options.showHeader && seg.headerHeight > 0) {
        bodyHeight += seg.headerHeight + headerGap;
      }
      if (seg.basmalahLayout) {
        bodyHeight += Math.ceil(seg.basmalahLayout.height) + basmalahGap;
      }
      bodyHeight += seg.contentHeight;
      if (i < prepared.length - 1) {
        bodyHeight += segmentGap;
      }
    }

    const totalHeight = Math.max(
      Math.round(width * 0.36),
      outerPadY * 2 + bodyHeight + legendBlockHeight + canvasEndFooterBlock,
    );

    const canvas = document.createElement("canvas");
    const exportScale = resolveExportCanvasScale(
      width,
      totalHeight,
      typeof window !== "undefined" ? window.devicePixelRatio : 2,
    );
    canvas.width = Math.round(width * exportScale);
    canvas.height = Math.round(totalHeight * exportScale);
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("تعذّر تهيئة لوحة الرسم.");
    }

    // Explicit opaque matte before any drawing: JPEG has no alpha channel,
    // so an unpainted canvas would encode transparent corners as black.
    ctx.fillStyle = options.backgroundColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(exportScale, exportScale);

    // Optional outer card frame
    if (options.showFrame) {
      const insetOuter = Math.round(width * 0.024);
      const insetInner = insetOuter + Math.round(width * 0.008);
      ctx.save();
      ctx.strokeStyle = accentColor;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = Math.max(2, Math.round(width * 0.0022));
      drawRoundedRectPath(
        ctx,
        insetOuter,
        insetOuter,
        width - insetOuter * 2,
        totalHeight - insetOuter * 2,
        Math.round(width * 0.015),
      );
      ctx.stroke();

      ctx.globalAlpha = 0.22;
      ctx.lineWidth = Math.max(1, Math.round(width * 0.0012));
      drawRoundedRectPath(
        ctx,
        insetInner,
        insetInner,
        width - insetInner * 2,
        totalHeight - insetInner * 2,
        Math.round(width * 0.011),
      );
      ctx.stroke();
      ctx.restore();
    }

    let cursorY = outerPadY;

    for (let i = 0; i < prepared.length; i += 1) {
      const seg = prepared[i];

      // 1. Borderless original KFGQPC calligraphic Surah name
      if (options.showHeader && seg.headerPage && seg.headerInfo) {
        const drawnH = drawOriginalSurahName(
          ctx,
          seg.headerPage,
          seg.headerInfo,
          seg.headerOmitted,
          width / 2,
          cursorY,
          targetSurahNameHeight,
          contentWidth * 0.65,
          inkColor,
        );
        cursorY += drawnH + headerGap;
      }

      // 2. Optional original calligraphic Basmalah
      if (seg.basmalah && seg.basmalahLayout) {
        ctx.save();
        CanvasRenderer.drawPassage(ctx, seg.basmalahLayout, pageMap, {
          x: outerPadX,
          y: cursorY,
          dpr: exportScale,
          ink: inkColor,
        });
        ctx.restore();
        cursorY += Math.ceil(seg.basmalahLayout.height) + basmalahGap;
      }

      // 3. Selected ayahs (exact printed Mushaf vectors or centered QvpPassage)
      if (seg.passage && seg.layout) {
        ctx.save();
        CanvasRenderer.drawPassage(ctx, seg.layout, pageMap, {
          x: outerPadX,
          y: cursorY,
          dpr: exportScale,
          ink: "page",
          draws: seg.passage.styledDrawList(pageMap),
        });
        ctx.restore();
        cursorY += Math.ceil(seg.layout.height);

        if (options.pageNumberMode === "after_each_page") {
          const pages = seg.spec.pageNumbers;
          const label =
            pages.length === 1
              ? toArabicNumbers(pages[0])
              : `${toArabicNumbers(pages[0])} – ${toArabicNumbers(pages[pages.length - 1])}`;
          const w =
            pages.length === 1 ? cartoucheWidth : Math.round(cartoucheWidth * 1.35);
          drawPageNumberCartouche(
            ctx,
            width / 2,
            cursorY + perPageCartoucheBlock / 2,
            w,
            cartoucheHeight,
            label,
            accentColor,
            inkColor,
          );
          cursorY += perPageCartoucheBlock;
        }
      } else {
        for (let s = 0; s < seg.vectorSlices.length; s += 1) {
          const slice = seg.vectorSlices[s];
          drawPageVectorSlice(ctx, slice, cursorY);
          cursorY += Math.ceil(slice.drawHeight);

          if (options.pageNumberMode === "after_each_page") {
            drawPageNumberCartouche(
              ctx,
              width / 2,
              cursorY + perPageCartoucheBlock / 2,
              cartoucheWidth,
              cartoucheHeight,
              toArabicNumbers(slice.pageNumber),
              accentColor,
              inkColor,
            );
            cursorY += perPageCartoucheBlock;
          }

          if (s < seg.vectorSlices.length - 1) {
            cursorY += cropPageGap;
          }
        }
      }

      if (i < prepared.length - 1) {
        cursorY += segmentGap;
      }
    }

    // Optional used-rules Tajweed legend below the verses
    if (legendRows.length > 0) {
      drawTajweedLegendRows(
        ctx,
        legendRows,
        width / 2,
        cursorY + legendTopGap,
        legendFontSize,
        legendRowHeight,
        legendRowGap,
        inkColor,
        accentColor,
      );
    }

    // Single page-number cartouche at canvas end
    if (options.pageNumberMode === "canvas_end") {
      const uniquePages = Array.from(
        new Set(ordered.map((a) => a.page)),
      ).sort((a, b) => a - b);
      const pageLabel =
        uniquePages.length === 1
          ? toArabicNumbers(uniquePages[0])
          : `${toArabicNumbers(uniquePages[0])} – ${toArabicNumbers(uniquePages[uniquePages.length - 1])}`;
      const effectiveCartoucheW =
        uniquePages.length === 1
          ? cartoucheWidth
          : Math.round(cartoucheWidth * 1.35);
      const cartoucheCenterY =
        totalHeight - outerPadY * 0.78 - cartoucheHeight / 2;

      drawPageNumberCartouche(
        ctx,
        width / 2,
        cartoucheCenterY,
        effectiveCartoucheW,
        cartoucheHeight,
        pageLabel,
        accentColor,
        inkColor,
      );
    }

    return canvas;
  } finally {
    for (const passage of passagesToFree) {
      passage.free();
    }
    for (const page of pageMap.values()) {
      page.free();
    }
  }
}

export function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: QuranImageFormat = DEFAULT_QURAN_IMAGE_FORMAT,
  quality = 0.94,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error("تعذّر تحويل الصورة."));
        }
      },
      mimeType,
      quality,
    );
  });
}

export async function copyCanvasPngToClipboard(
  canvas: HTMLCanvasElement,
): Promise<void> {
  if (
    typeof ClipboardItem === "undefined" ||
    !navigator.clipboard?.write
  ) {
    throw new Error(
      "نسخ الصور إلى الحافظة غير مدعوم في هذه البيئة؛ استخدم زر حفظ الصورة.",
    );
  }
  // Construct the item with a promise and call write() synchronously so the
  // user gesture is preserved in WebKit/WKWebView.
  const pngBlobPromise = canvasToBlob(canvas, "image/png");
  await navigator.clipboard.write([
    new ClipboardItem({ "image/png": pngBlobPromise }),
  ]);
}

export async function downloadCanvasImage(
  canvas: HTMLCanvasElement,
  filename: string,
  mimeType: QuranImageFormat,
): Promise<boolean> {
  const blob = await canvasToBlob(canvas, mimeType);

  if (isTauri()) {
    const ext =
      mimeType === "image/webp"
        ? "webp"
        : mimeType === "image/jpeg"
          ? "jpg"
          : "png";
    const bytes = Array.from(new Uint8Array(await blob.arrayBuffer()));
    const savedPath = await saveImageWithDialog(filename, ext, bytes);
    return savedPath !== null;
  }

  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return true;
}

export async function shareCanvasImage(
  canvas: HTMLCanvasElement,
  filename: string,
  mimeType: QuranImageFormat,
): Promise<void> {
  const blob = await canvasToBlob(canvas, mimeType);
  const bytes = Array.from(new Uint8Array(await blob.arrayBuffer()));
  await shareExportedImage(filename, mimeType, bytes);
}

export async function saveCanvasImageToGallery(
  canvas: HTMLCanvasElement,
  filename: string,
  mimeType: QuranImageFormat,
): Promise<void> {
  const blob = await canvasToBlob(canvas, mimeType);
  const bytes = Array.from(new Uint8Array(await blob.arrayBuffer()));
  await saveImageToGallery(filename, mimeType, bytes);
}
