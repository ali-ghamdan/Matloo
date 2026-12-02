import { CanvasRenderer, type QvpPage, type QvpView } from "@quran.ws/engine";
import { SURAHS } from "@/data/quran-metadata";
import { compareAyahs, type SelectedAyah } from "@/hooks/useAyahSelection";
import {
  clampMushafPage,
  formatPageFileName,
  getQuranEngine,
  MUSHAF_ASPECT_RATIO,
} from "@/lib/quran-engine";

export type QuranImageFormat = "image/png" | "image/webp";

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
    id: "emerald-night",
    nameAr: "زمردي ليلي",
    backgroundColor: "#0F1F1B",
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

export interface QuranImageExportOptions {
  readonly width: 1080 | 1440 | 1920;
  readonly backgroundColor: string;
  readonly accentColor: string;
  readonly showHeader: boolean;
  readonly showFrame: boolean;
  readonly showPageNumber: boolean;
  readonly centerVerses: boolean;
}

export const DEFAULT_QURAN_IMAGE_OPTIONS: QuranImageExportOptions = {
  width: 1080,
  backgroundColor: QURAN_IMAGE_THEME_PRESETS[0].backgroundColor,
  accentColor: QURAN_IMAGE_THEME_PRESETS[0].accentColor,
  showHeader: true,
  showFrame: true,
  showPageNumber: true,
  centerVerses: true,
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

export function toArabicNumbers(num: number): string {
  return String(num).replace(/\d/g, (digit) =>
    String.fromCharCode(0x0660 + Number(digit)),
  );
}

export function formatAyahRangeTitle(ayahs: readonly SelectedAyah[]): string {
  if (ayahs.length === 0) {
    return "";
  }
  const ordered = [...ayahs].sort(compareAyahs);
  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  const firstSurah = SURAHS[first.surah - 1]?.nameAr ?? `سورة ${first.surah}`;
  const lastSurah = SURAHS[last.surah - 1]?.nameAr ?? `سورة ${last.surah}`;

  if (first.surah === last.surah) {
    if (first.ayah === last.ayah) {
      return `سورة ${firstSurah} · آية ${toArabicNumbers(first.ayah)}`;
    }
    return `سورة ${firstSurah} · الآيات ${toArabicNumbers(first.ayah)} – ${toArabicNumbers(last.ayah)}`;
  }

  return `سورة ${firstSurah} (${toArabicNumbers(first.ayah)}) – سورة ${lastSurah} (${toArabicNumbers(last.ayah)})`;
}

function formatSurahBannerText(ayahs: readonly SelectedAyah[]): {
  primary: string;
  subtitle: string | null;
} {
  const ordered = [...ayahs].sort(compareAyahs);
  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  const firstMeta = SURAHS[first.surah - 1];
  const lastMeta = SURAHS[last.surah - 1];
  const firstName = firstMeta?.nameAr ?? `${first.surah}`;
  const lastName = lastMeta?.nameAr ?? `${last.surah}`;

  if (first.surah === last.surah) {
    const isWholeSurah =
      firstMeta !== undefined &&
      first.ayah === 1 &&
      last.ayah === firstMeta.ayahCount;
    const subtitle = isWholeSurah
      ? null
      : first.ayah === last.ayah
        ? `الآية ${toArabicNumbers(first.ayah)}`
        : `الآيات ${toArabicNumbers(first.ayah)} – ${toArabicNumbers(last.ayah)}`;
    return { primary: `سُورَةُ ${firstName}`, subtitle };
  }

  return {
    primary: `سُورَةُ ${firstName} – سُورَةُ ${lastName}`,
    subtitle: `${toArabicNumbers(first.surah)}:${toArabicNumbers(first.ayah)} – ${toArabicNumbers(last.surah)}:${toArabicNumbers(last.ayah)}`,
  };
}

export function buildImageFilename(
  ayahs: readonly SelectedAyah[],
  format: QuranImageFormat,
): string {
  const ext = format === "image/webp" ? "webp" : "png";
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

interface ExtractedLineBox {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

interface RenderedPageLines {
  readonly page: number;
  readonly canvas: HTMLCanvasElement;
  readonly lines: readonly ExtractedLineBox[];
}

async function loadIsolatedQvpPage(pageNumber: number): Promise<QvpPage> {
  const safePage = clampMushafPage(pageNumber);
  const [engine, response] = await Promise.all([
    getQuranEngine(),
    fetch(`/mushaf/${formatPageFileName(safePage)}`),
  ]);
  if (!response.ok) {
    throw new Error(
      `Failed to load local Mushaf page ${safePage} (${response.status})`,
    );
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  return engine.loadPage(bytes);
}

/**
 * Splits an isolated-ink canvas into horizontal calligraphic line boxes,
 * merging small vertical gaps so diacritics stay attached to their parent line.
 */
function extractLineBoxes(
  canvas: HTMLCanvasElement,
  mergeGapPx: number,
): ExtractedLineBox[] {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    return [];
  }
  const { width, height } = canvas;
  const data = ctx.getImageData(0, 0, width, height).data;

  const rowMinX = new Int32Array(height).fill(-1);
  const rowMaxX = new Int32Array(height).fill(-1);

  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width * 4;
    let minX = width;
    let maxX = -1;
    for (let x = 0; x < width; x += 1) {
      if (data[rowOffset + x * 4 + 3] > 12) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
    }
    if (maxX >= minX) {
      rowMinX[y] = minX;
      rowMaxX[y] = maxX;
    }
  }

  const rawBands: Array<{ minX: number; maxX: number; minY: number; maxY: number }> = [];
  let inBand = false;
  let bandMinY = 0;
  let bandMaxY = 0;
  let bandMinX = width;
  let bandMaxX = -1;

  for (let y = 0; y < height; y += 1) {
    if (rowMaxX[y] >= 0) {
      if (!inBand) {
        inBand = true;
        bandMinY = y;
        bandMaxY = y;
        bandMinX = rowMinX[y];
        bandMaxX = rowMaxX[y];
      } else {
        bandMaxY = y;
        if (rowMinX[y] < bandMinX) bandMinX = rowMinX[y];
        if (rowMaxX[y] > bandMaxX) bandMaxX = rowMaxX[y];
      }
    } else if (inBand) {
      rawBands.push({
        minX: bandMinX,
        maxX: bandMaxX,
        minY: bandMinY,
        maxY: bandMaxY,
      });
      inBand = false;
    }
  }
  if (inBand) {
    rawBands.push({
      minX: bandMinX,
      maxX: bandMaxX,
      minY: bandMinY,
      maxY: bandMaxY,
    });
  }

  // Merge adjacent bands separated by <= mergeGapPx (keeps tashkeel with its line).
  const merged: ExtractedLineBox[] = [];
  for (const band of rawBands) {
    const prev = merged[merged.length - 1];
    if (prev && band.minY - prev.maxY <= mergeGapPx) {
      merged[merged.length - 1] = {
        minX: Math.min(prev.minX, band.minX),
        maxX: Math.max(prev.maxX, band.maxX),
        minY: prev.minY,
        maxY: band.maxY,
      };
    } else {
      merged.push(band);
    }
  }

  return merged;
}

/**
 * Renders only the selected ayahs on `pageNumber` using a two-pass `destination-in`
 * mask so unselected ayah medallions and page decorations are completely removed.
 */
async function renderPageLines(
  pageNumber: number,
  ayahsOnPage: readonly SelectedAyah[],
  contentWidth: number,
  inkColor: string,
  accentColor: string,
): Promise<RenderedPageLines | null> {
  const page = await loadIsolatedQvpPage(pageNumber);
  try {
    const pageHeight = Math.round(contentWidth / MUSHAF_ASPECT_RATIO);
    page.buildPaths();

    const layout = page.layout({
      viewportW: contentWidth,
      viewportH: pageHeight,
      padTop: 24,
      padBottom: 24,
      padLeft: 24,
      padRight: 24,
      lineSpacing: 1.0,
      fillHeight: false,
      gridLines: 0,
      surahFrames: false,
    });

    const view: QvpView = {
      scale: layout.fitScale,
      offsetX: layout.fitX,
      offsetY: layout.fitY,
    };

    const visibleWordIndices = new Set<number>();
    for (const ayah of ayahsOnPage) {
      const { count } = page.ayahWordCount(ayah.surah, ayah.ayah);
      for (let w = 1; w <= count; w += 1) {
        const idx = page.findWord(ayah.surah, ayah.ayah, w);
        if (idx >= 0) {
          visibleWordIndices.add(idx);
        }
      }
    }

    const hiddenWordIndices: number[] = [];
    for (let idx = 0; idx < page.nWords; idx += 1) {
      if (!visibleWordIndices.has(idx)) {
        hiddenWordIndices.push(idx);
      }
    }

    // Pass 1: Render ink + ayah end marks for selected words.
    const inkCanvas = document.createElement("canvas");
    inkCanvas.width = contentWidth;
    inkCanvas.height = pageHeight;

    page.setDefaultColor(inkColor);
    page.theme({
      ink: inkColor,
      ayahMark: accentColor,
      numeral: accentColor,
      headers: "#00000000",
    });
    if (hiddenWordIndices.length > 0) {
      page.mask(hiddenWordIndices, "hide");
    }
    const inkRenderer = new CanvasRenderer(inkCanvas);
    inkRenderer.draw(page, view, 1);

    // Pass 2: Render solid white highlight bands covering ONLY the selected ayahs
    // (including their own end-of-ayah medallions), with all glyphs transparent.
    const maskCanvas = document.createElement("canvas");
    maskCanvas.width = contentWidth;
    maskCanvas.height = pageHeight;

    page.unmask();
    page.clearHighlights();
    page.setDefaultColor("#00000000");
    page.theme({
      ink: "#00000000",
      diacritics: "#00000000",
      dots: "#00000000",
      waqf: "#00000000",
      sifr: "#00000000",
      ayahMark: "#00000000",
      numeral: "#00000000",
      headers: "#00000000",
    });

    for (const ayah of ayahsOnPage) {
      page.highlight(`${ayah.surah}:${ayah.ayah}`, {
        mode: "band",
        height: "lineSpacing",
        band: "#FFFFFFFF",
        padX: 2,
        padY: 6,
        radius: 0,
        layer: 0,
      });
    }

    const maskRenderer = new CanvasRenderer(maskCanvas);
    maskRenderer.draw(page, view, 1);

    // Clip inkCanvas to maskCanvas so unselected ayah medallions disappear completely.
    const inkCtx = inkCanvas.getContext("2d");
    if (!inkCtx) {
      return null;
    }
    inkCtx.save();
    inkCtx.globalCompositeOperation = "destination-in";
    inkCtx.drawImage(maskCanvas, 0, 0);
    inkCtx.restore();

    const mergeGapPx = Math.max(10, Math.round(contentWidth * 0.014));
    const lines = extractLineBoxes(inkCanvas, mergeGapPx);
    if (lines.length === 0) {
      return null;
    }

    return {
      page: pageNumber,
      canvas: inkCanvas,
      lines,
    };
  } finally {
    page.free();
  }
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

function drawRosette(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  color: string,
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = color;
  const petals = 8;
  for (let i = 0; i < petals; i += 1) {
    ctx.rotate((Math.PI * 2) / petals);
    ctx.beginPath();
    ctx.ellipse(radius * 0.52, 0, radius * 0.42, radius * 0.16, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.22, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/**
 * Draws a traditional Mushaf-style ornamental Surah banner inspired by
 * `ali-ghamdan/quran-image-creator`.
 */
function drawSurahHeaderBanner(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  primaryTitle: string,
  subtitle: string | null,
  backgroundColor: string,
  accentColor: string,
  inkColor: string,
): void {
  ctx.save();

  // Outer frame
  drawRoundedRectPath(ctx, x, y, w, h, h * 0.16);
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = Math.max(2, h * 0.025);
  ctx.stroke();

  // Inner filled decorative band
  const pad = h * 0.08;
  drawRoundedRectPath(ctx, x + pad, y + pad, w - pad * 2, h - pad * 2, h * 0.12);
  ctx.fillStyle = accentColor;
  ctx.fill();

  // Left and right ornamental rosettes inside the accent band
  const rosetteY = y + h / 2;
  const rosetteR = h * 0.28;
  drawRosette(ctx, x + w * 0.14, rosetteY, rosetteR, backgroundColor);
  drawRosette(ctx, x + w * 0.86, rosetteY, rosetteR, backgroundColor);

  // Subtle decorative diamonds flanking the rosettes
  const drawDiamond = (dx: number, dy: number, s: number) => {
    ctx.beginPath();
    ctx.moveTo(dx, dy - s);
    ctx.lineTo(dx + s, dy);
    ctx.lineTo(dx, dy + s);
    ctx.lineTo(dx - s, dy);
    ctx.closePath();
    ctx.fillStyle = backgroundColor;
    ctx.globalAlpha = 0.72;
    ctx.fill();
    ctx.globalAlpha = 1;
  };
  drawDiamond(x + w * 0.06, rosetteY, h * 0.1);
  drawDiamond(x + w * 0.94, rosetteY, h * 0.1);

  // Central scalloped cartouche plaque for the Surah title
  const plaqueW = w * 0.46;
  const plaqueX = x + (w - plaqueW) / 2;
  const plaqueY = y + pad * 0.55;
  const plaqueH = h - pad * 1.1;
  const notch = h * 0.2;

  ctx.beginPath();
  ctx.moveTo(plaqueX + notch, plaqueY);
  ctx.lineTo(plaqueX + plaqueW - notch, plaqueY);
  ctx.quadraticCurveTo(
    plaqueX + plaqueW - notch * 0.2,
    plaqueY + plaqueH * 0.22,
    plaqueX + plaqueW,
    plaqueY + plaqueH / 2,
  );
  ctx.quadraticCurveTo(
    plaqueX + plaqueW - notch * 0.2,
    plaqueY + plaqueH * 0.78,
    plaqueX + plaqueW - notch,
    plaqueY + plaqueH,
  );
  ctx.lineTo(plaqueX + notch, plaqueY + plaqueH);
  ctx.quadraticCurveTo(
    plaqueX + notch * 0.2,
    plaqueY + plaqueH * 0.78,
    plaqueX,
    plaqueY + plaqueH / 2,
  );
  ctx.quadraticCurveTo(
    plaqueX + notch * 0.2,
    plaqueY + plaqueH * 0.22,
    plaqueX + notch,
    plaqueY,
  );
  ctx.closePath();
  ctx.fillStyle = backgroundColor;
  ctx.fill();
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = Math.max(2, h * 0.028);
  ctx.stroke();

  // Surah title text centered in plaque
  ctx.direction = "rtl";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = inkColor;

  if (subtitle) {
    const mainFontSize = Math.round(h * 0.36);
    const subFontSize = Math.round(h * 0.19);
    ctx.font = `600 ${mainFontSize}px "IBM Plex Sans Arabic", sans-serif`;
    ctx.fillText(primaryTitle, x + w / 2, y + h * 0.4);
    ctx.font = `500 ${subFontSize}px "IBM Plex Sans Arabic", sans-serif`;
    ctx.globalAlpha = 0.75;
    ctx.fillText(subtitle, x + w / 2, y + h * 0.75);
  } else {
    const mainFontSize = Math.round(h * 0.44);
    ctx.font = `600 ${mainFontSize}px "IBM Plex Sans Arabic", sans-serif`;
    ctx.fillText(primaryTitle, x + w / 2, y + h * 0.52);
  }

  ctx.restore();
}

/**
 * Draws a scalloped Quranic page-number medallion matching `quran-image-creator`
 * and Matloo's `QuranicPageNumber` border.
 */
function drawPageNumberCartouche(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  centerY: number,
  width: number,
  height: number,
  pageNumber: number,
  accentColor: string,
  inkColor: string,
): void {
  ctx.save();
  const x = centerX - width / 2;
  const y = centerY - height / 2;
  const r = height * 0.24;

  // Outer pill
  drawRoundedRectPath(ctx, x, y, width, height, r);
  ctx.fillStyle = accentColor;
  ctx.globalAlpha = 0.14;
  ctx.fill();
  ctx.globalAlpha = 0.75;
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = Math.max(1.5, height * 0.045);
  ctx.stroke();

  // Side diamonds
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

  // Arabic-Indic page number
  ctx.globalAlpha = 1;
  ctx.direction = "rtl";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = inkColor;
  ctx.font = `600 ${Math.round(height * 0.54)}px "IBM Plex Sans Arabic", sans-serif`;
  ctx.fillText(toArabicNumbers(pageNumber), centerX, centerY + height * 0.03);

  ctx.restore();
}

/**
 * Renders the selected contiguous ayah range into a styled high-resolution
 * `HTMLCanvasElement` completely offline using `@quran.ws/engine`.
 */
export async function renderAyahRangeToCanvas(
  ayahs: readonly SelectedAyah[],
  options: QuranImageExportOptions,
): Promise<HTMLCanvasElement> {
  if (ayahs.length === 0) {
    throw new Error("لا توجد آيات محددة للتصدير.");
  }

  const ordered = [...ayahs].sort(compareAyahs);
  const byPage = new Map<number, SelectedAyah[]>();
  for (const ayah of ordered) {
    const list = byPage.get(ayah.page);
    if (list) {
      list.push(ayah);
    } else {
      byPage.set(ayah.page, [ayah]);
    }
  }

  const dark = isColorDark(options.backgroundColor);
  const inkColor = dark ? "#F5EFE6" : "#1C1917";
  const accentColor = options.accentColor;

  const width = options.width;
  const outerPadX = Math.round(width * 0.075);
  const outerPadY = Math.round(width * 0.065);
  const contentWidth = width - outerPadX * 2;

  const renderedPages: RenderedPageLines[] = [];
  for (const [pageNumber, pageAyahs] of byPage.entries()) {
    const result = await renderPageLines(
      pageNumber,
      pageAyahs,
      contentWidth,
      inkColor,
      accentColor,
    );
    if (result) {
      renderedPages.push(result);
    }
  }

  if (renderedPages.length === 0) {
    throw new Error("تعذّر رسم الآيات المحددة كصورة.");
  }

  const bannerHeight = options.showHeader ? Math.round(width * 0.115) : 0;
  const bannerGap = options.showHeader ? Math.round(width * 0.055) : 0;
  const lineGap = Math.round(width * 0.028);
  const cartoucheWidth = Math.round(width * 0.145);
  const cartoucheHeight = Math.round(width * 0.044);
  const pageNumberBlockHeight = options.showPageNumber
    ? cartoucheHeight + Math.round(width * 0.045)
    : 0;
  const interPageGap = Math.round(width * 0.035);

  let bodyHeight = 0;
  for (let p = 0; p < renderedPages.length; p += 1) {
    const pageItem = renderedPages[p];
    for (let l = 0; l < pageItem.lines.length; l += 1) {
      const box = pageItem.lines[l];
      bodyHeight += box.maxY - box.minY + 1;
      if (l < pageItem.lines.length - 1) {
        bodyHeight += lineGap;
      }
    }
    if (options.showPageNumber) {
      bodyHeight += pageNumberBlockHeight;
    }
    if (p < renderedPages.length - 1) {
      bodyHeight += interPageGap;
    }
  }

  const totalHeight = Math.max(
    Math.round(width * 0.4),
    outerPadY * 2 + bannerHeight + bannerGap + bodyHeight,
  );

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = totalHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("تعذّر تهيئة لوحة الرسم.");
  }

  // Background fill
  ctx.fillStyle = options.backgroundColor;
  ctx.fillRect(0, 0, width, totalHeight);

  // Optional subtle double-line outer frame
  if (options.showFrame) {
    const insetOuter = Math.round(width * 0.022);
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

  // Optional ornamental Mushaf Surah header banner
  if (options.showHeader) {
    const { primary, subtitle } = formatSurahBannerText(ordered);
    drawSurahHeaderBanner(
      ctx,
      outerPadX,
      cursorY,
      contentWidth,
      bannerHeight,
      primary,
      subtitle,
      options.backgroundColor,
      accentColor,
      inkColor,
    );
    cursorY += bannerHeight + bannerGap;
  }

  // Draw each isolated calligraphic line (centered or Mushaf-aligned)
  for (let p = 0; p < renderedPages.length; p += 1) {
    const pageItem = renderedPages[p];
    for (let l = 0; l < pageItem.lines.length; l += 1) {
      const box = pageItem.lines[l];
      const lineW = box.maxX - box.minX + 1;
      const lineH = box.maxY - box.minY + 1;
      const destX = options.centerVerses
        ? Math.round((width - lineW) / 2)
        : outerPadX + box.minX;

      ctx.drawImage(
        pageItem.canvas,
        box.minX,
        box.minY,
        lineW,
        lineH,
        destX,
        cursorY,
        lineW,
        lineH,
      );
      cursorY += lineH;
      if (l < pageItem.lines.length - 1) {
        cursorY += lineGap;
      }
    }

    if (options.showPageNumber) {
      const cartoucheCenterY =
        cursorY + Math.round(width * 0.032) + cartoucheHeight / 2;
      drawPageNumberCartouche(
        ctx,
        width / 2,
        cartoucheCenterY,
        cartoucheWidth,
        cartoucheHeight,
        pageItem.page,
        accentColor,
        inkColor,
      );
      cursorY += pageNumberBlockHeight;
    }

    if (p < renderedPages.length - 1) {
      cursorY += interPageGap;
    }
  }

  return canvas;
}

export function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: QuranImageFormat,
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
  const pngBlob = await canvasToBlob(canvas, "image/png");
  await navigator.clipboard.write([
    new ClipboardItem({ "image/png": pngBlob }),
  ]);
}

export async function downloadCanvasImage(
  canvas: HTMLCanvasElement,
  filename: string,
  mimeType: QuranImageFormat,
): Promise<void> {
  const blob = await canvasToBlob(canvas, mimeType);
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
}
