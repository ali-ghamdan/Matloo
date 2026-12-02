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
    id: "warm-parchment",
    nameAr: "ورقي دافئ",
    backgroundColor: "#F6EFE2",
    accentColor: "#8C6B43",
  },
  {
    id: "sand-classic",
    nameAr: "رملي كلاسيكي",
    backgroundColor: "#D4B996",
    accentColor: "#6B4F35",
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
}

export const DEFAULT_QURAN_IMAGE_OPTIONS: QuranImageExportOptions = {
  width: 1080,
  backgroundColor: QURAN_IMAGE_THEME_PRESETS[0].backgroundColor,
  accentColor: QURAN_IMAGE_THEME_PRESETS[0].accentColor,
  showHeader: true,
  showFrame: true,
  showPageNumber: true,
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

interface RenderedPageSlice {
  readonly page: number;
  readonly canvas: HTMLCanvasElement;
  readonly minY: number;
  readonly maxY: number;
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

function findVerticalInkBounds(
  canvas: HTMLCanvasElement,
): { minY: number; maxY: number } | null {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    return null;
  }
  const { width, height } = canvas;
  const data = ctx.getImageData(0, 0, width, height).data;

  let minY = height;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width * 4;
    let rowHasInk = false;
    for (let x = 0; x < width; x += 1) {
      if (data[rowOffset + x * 4 + 3] > 10) {
        rowHasInk = true;
        break;
      }
    }
    if (rowHasInk) {
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  if (maxY < minY) {
    return null;
  }
  return { minY, maxY };
}

async function renderPageSlice(
  pageNumber: number,
  ayahsOnPage: readonly SelectedAyah[],
  contentWidth: number,
  inkColor: string,
  accentColor: string,
): Promise<RenderedPageSlice | null> {
  const page = await loadIsolatedQvpPage(pageNumber);
  try {
    page.setDefaultColor(inkColor);
    page.theme({
      ink: inkColor,
      ayahMark: accentColor,
      numeral: accentColor,
      headers: accentColor,
    });
    page.buildPaths();

    const pageHeight = Math.round(contentWidth / MUSHAF_ASPECT_RATIO);
    const offscreen = document.createElement("canvas");
    offscreen.width = contentWidth;
    offscreen.height = pageHeight;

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

    if (hiddenWordIndices.length > 0) {
      page.mask(hiddenWordIndices, "hide");
    }

    const renderer = new CanvasRenderer(offscreen);
    renderer.draw(page, view, 1);

    const bounds = findVerticalInkBounds(offscreen);
    if (!bounds) {
      return null;
    }

    const padY = Math.round(contentWidth * 0.025);
    return {
      page: pageNumber,
      canvas: offscreen,
      minY: Math.max(0, bounds.minY - padY),
      maxY: Math.min(pageHeight - 1, bounds.maxY + padY),
    };
  } finally {
    page.free();
  }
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
  const mutedInk = dark ? "rgba(245, 239, 230, 0.72)" : "rgba(28, 25, 23, 0.68)";
  const accentColor = options.accentColor;

  const width = options.width;
  const outerPadX = Math.round(width * 0.08);
  const outerPadY = Math.round(width * 0.075);
  const contentWidth = width - outerPadX * 2;

  const slices: RenderedPageSlice[] = [];
  for (const [pageNumber, pageAyahs] of byPage.entries()) {
    const slice = await renderPageSlice(
      pageNumber,
      pageAyahs,
      contentWidth,
      inkColor,
      accentColor,
    );
    if (slice) {
      slices.push(slice);
    }
  }

  if (slices.length === 0) {
    throw new Error("تعذّر رسم الآيات المحددة كصورة.");
  }

  const headerHeight = options.showHeader ? Math.round(width * 0.095) : 0;
  const pageDividerHeight = options.showPageNumber ? Math.round(width * 0.05) : 0;
  const sliceGap = Math.round(width * 0.025);
  const footerHeight = Math.round(width * 0.055);

  let slicesTotalHeight = 0;
  for (let i = 0; i < slices.length; i += 1) {
    const slice = slices[i];
    slicesTotalHeight += slice.maxY - slice.minY + 1;
    if (options.showPageNumber) {
      slicesTotalHeight += pageDividerHeight;
    }
    if (i < slices.length - 1) {
      slicesTotalHeight += sliceGap;
    }
  }

  const totalHeight = Math.max(
    Math.round(width * 0.45),
    outerPadY * 2 + headerHeight + slicesTotalHeight + footerHeight,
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

  // Optional decorative double-line frame
  if (options.showFrame) {
    const insetOuter = Math.round(width * 0.028);
    const insetInner = insetOuter + Math.round(width * 0.01);
    ctx.save();
    ctx.strokeStyle = accentColor;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = Math.max(2, Math.round(width * 0.0025));
    ctx.strokeRect(
      insetOuter,
      insetOuter,
      width - insetOuter * 2,
      totalHeight - insetOuter * 2,
    );
    ctx.globalAlpha = 0.28;
    ctx.lineWidth = Math.max(1, Math.round(width * 0.0014));
    ctx.strokeRect(
      insetInner,
      insetInner,
      width - insetInner * 2,
      totalHeight - insetInner * 2,
    );
    ctx.restore();
  }

  let cursorY = outerPadY;

  // Optional Surah & Ayah range header
  if (options.showHeader) {
    const title = formatAyahRangeTitle(ordered);
    const titleFontSize = Math.round(width * 0.032);
    ctx.save();
    ctx.direction = "rtl";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `600 ${titleFontSize}px "IBM Plex Sans Arabic", sans-serif`;
    ctx.fillStyle = accentColor;
    ctx.fillText(title, width / 2, cursorY + headerHeight * 0.42);

    // Subtle ornamental divider line under header
    const lineHalfWidth = Math.round(width * 0.18);
    const dividerY = cursorY + headerHeight * 0.78;
    ctx.strokeStyle = accentColor;
    ctx.globalAlpha = 0.35;
    ctx.lineWidth = Math.max(1.5, Math.round(width * 0.0018));
    ctx.beginPath();
    ctx.moveTo(width / 2 - lineHalfWidth, dividerY);
    ctx.lineTo(width / 2 + lineHalfWidth, dividerY);
    ctx.stroke();
    ctx.restore();

    cursorY += headerHeight;
  }

  // Draw each cropped calligraphic page slice
  for (let i = 0; i < slices.length; i += 1) {
    const slice = slices[i];
    const sliceHeight = slice.maxY - slice.minY + 1;
    ctx.drawImage(
      slice.canvas,
      0,
      slice.minY,
      contentWidth,
      sliceHeight,
      outerPadX,
      cursorY,
      contentWidth,
      sliceHeight,
    );
    cursorY += sliceHeight;

    if (options.showPageNumber) {
      const pageFontSize = Math.round(width * 0.02);
      ctx.save();
      ctx.direction = "rtl";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `500 ${pageFontSize}px "IBM Plex Sans Arabic", sans-serif`;
      ctx.fillStyle = mutedInk;
      ctx.fillText(
        `— ص ${toArabicNumbers(slice.page)} —`,
        width / 2,
        cursorY + pageDividerHeight * 0.52,
      );
      ctx.restore();
      cursorY += pageDividerHeight;
    }

    if (i < slices.length - 1) {
      cursorY += sliceGap;
    }
  }

  // Subtle footer attribution
  const footerFontSize = Math.round(width * 0.017);
  ctx.save();
  ctx.direction = "rtl";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `400 ${footerFontSize}px "IBM Plex Sans Arabic", sans-serif`;
  ctx.fillStyle = mutedInk;
  ctx.fillText(
    options.showHeader ? "مُصحف متلو" : `${formatAyahRangeTitle(ordered)} · متلو`,
    width / 2,
    totalHeight - outerPadY * 0.72,
  );
  ctx.restore();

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
