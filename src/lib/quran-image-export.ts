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
  clampMushafPage,
  formatPageFileName,
  getQuranEngine,
  MUSHAF_MAX_PAGE,
} from "@/lib/quran-engine";

export { toArabicNumbers };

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
  showFrame: false,
  showPageNumber: true,
  centerVerses: false,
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

export function formatAyahRangeTitle(ayahs: readonly SelectedAyah[]): string {
  if (ayahs.length === 0) {
    return "";
  }
  const ordered = [...ayahs].sort(compareAyahs);
  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  const firstSurah = SURAHS[first.surah - 1]?.nameAr ?? `سورة ${toArabicNumbers(first.surah)}`;
  const lastSurah = SURAHS[last.surah - 1]?.nameAr ?? `سورة ${toArabicNumbers(last.surah)}`;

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

async function loadIsolatedQvpPage(
  engine: QvpEngine,
  pageNumber: number,
  inkColor: string,
  accentColor: string,
): Promise<QvpPage> {
  const safePage = clampMushafPage(pageNumber);
  const response = await fetch(`/mushaf/${formatPageFileName(safePage)}`);
  if (!response.ok) {
    throw new Error(
      `Failed to load local Mushaf page ${safePage} (${response.status})`,
    );
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  const page = engine.loadPage(bytes);
  page.setDefaultColor(inkColor);
  page.theme({
    ink: inkColor,
    ayahMark: accentColor,
    numeral: accentColor,
    headers: inkColor,
  });
  page.buildPaths();
  return page;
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
  ctx.setTransform(
    scale,
    0,
    0,
    scale,
    destX - header.titleX0 * scale,
    topY - header.titleY0 * scale,
  );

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

function loadSvgImage(svgMarkup: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const blob = new Blob([svgMarkup], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("تعذّر رسم مقطع الآيات."));
    };
    img.src = url;
  });
}

interface PreparedMushafCrop {
  readonly image: HTMLImageElement;
  readonly destX: number;
  readonly drawWidth: number;
  readonly drawHeight: number;
}

interface PreparedSegment {
  readonly spec: SurahSegmentSpec;
  readonly passage: QvpPassage | null;
  readonly layout: QvpPassageLayout | null;
  readonly mushafCrops: readonly PreparedMushafCrop[];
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
 * `HTMLCanvasElement` completely offline using `@quran.ws/engine` `QvpPassage`.
 */
export async function renderAyahRangeToCanvas(
  ayahs: readonly SelectedAyah[],
  options: QuranImageExportOptions,
): Promise<HTMLCanvasElement> {
  if (ayahs.length === 0) {
    throw new Error("لا توجد آيات محددة للتصدير.");
  }

  const ordered = [...ayahs].sort(compareAyahs);
  const segments = groupIntoSurahSegments(ordered);
  const engine = await getQuranEngine();

  const dark = isColorDark(options.backgroundColor);
  const inkColor = dark ? "#F5EFE6" : "#1C1917";
  const accentColor = options.accentColor;

  const width = options.width;
  const outerPadX = Math.round(width * 0.08);
  const outerPadY = Math.round(width * 0.07);
  const contentWidth = width - outerPadX * 2;
  const targetLineSpacingPx = Math.round(width * 0.095);
  const targetSurahNameHeight = Math.round(width * 0.068);
  const headerGap = Math.round(width * 0.04);
  const basmalahGap = Math.round(width * 0.025);
  const cropPageGap = Math.round(width * 0.018);
  const segmentGap = Math.round(width * 0.06);

  const pageMap = new Map<number, QvpPage>();
  const passagesToFree: QvpPassage[] = [];

  const getOrLoadPage = async (pageNumber: number): Promise<QvpPage> => {
    const safe = clampMushafPage(pageNumber);
    const existing = pageMap.get(safe);
    if (existing) {
      return existing;
    }
    const loaded = await loadIsolatedQvpPage(engine, safe, inkColor, accentColor);
    pageMap.set(safe, loaded);
    return loaded;
  };

  try {
    const prepared: PreparedSegment[] = [];

    for (const spec of segments) {
      const minPage = spec.pageNumbers[0];
      let maxPage = spec.pageNumbers[spec.pageNumbers.length - 1];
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
      const mushafCrops: PreparedMushafCrop[] = [];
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
      } else {
        // Exact printed Mushaf layout: crop each page's selected ayahs via cropSvg
        // so words stay at their exact printed Mushaf x/y positions.
        const target =
          spec.from === spec.to
            ? `${spec.surah}:${spec.from}`
            : `${spec.surah}:${spec.from}-${spec.to}`;

        for (const page of segPages) {
          const bounds = page.cropBounds(target, { pad: 2, keepAyahMarks: true });
          const svg = page.cropSvg(target, { pad: 2, keepAyahMarks: true });
          if (!bounds || !svg) {
            continue;
          }
          const cropW = Math.max(1, bounds.x1 - bounds.x0);
          const cropH = Math.max(1, bounds.y1 - bounds.y0);
          const printedBlockWidth = Math.max(cropW, page.width * 0.86);
          const pageMarginX = (page.width - printedBlockWidth) / 2;
          const scale = contentWidth / printedBlockWidth;
          basmalahScale = scale * 0.92;

          const drawWidth = cropW * scale;
          const drawHeight = cropH * scale;
          const rawDestX = outerPadX + (bounds.x0 - pageMarginX) * scale;
          const destX = Math.max(
            outerPadX,
            Math.min(width - outerPadX - drawWidth, rawDestX),
          );
          const image = await loadSvgImage(svg);
          mushafCrops.push({ image, destX, drawWidth, drawHeight });
          if (mushafCrops.length > 1) {
            contentHeight += cropPageGap;
          }
          contentHeight += Math.ceil(drawHeight);
        }

        if (mushafCrops.length === 0) {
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
          headerPage = await getOrLoadPage(surahMeta.startPage);
          const hdrLayout = headerPage.layout({
            viewportW: headerPage.width,
            viewportH: headerPage.height,
            surahFrames: false,
          });
          headerInfo =
            headerPage.surahHeaders().find((h) => h.surah === spec.surah) ?? null;
          headerOmitted = hdrLayout.omitted;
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
        mushafCrops,
        basmalah,
        basmalahLayout,
        contentHeight,
        headerPage,
        headerInfo,
        headerOmitted,
        headerHeight,
      });
    }

    const cartoucheWidth = Math.round(width * 0.145);
    const cartoucheHeight = Math.round(width * 0.044);
    const pageFooterBlock = options.showPageNumber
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
      outerPadY * 2 + bodyHeight + pageFooterBlock,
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
          dpr: 1,
          ink: inkColor,
        });
        ctx.restore();
        cursorY += Math.ceil(seg.basmalahLayout.height) + basmalahGap;
      }

      // 3. Selected ayahs (printed Mushaf crops by default, or centered QvpPassage)
      if (seg.passage && seg.layout) {
        ctx.save();
        CanvasRenderer.drawPassage(ctx, seg.layout, pageMap, {
          x: outerPadX,
          y: cursorY,
          dpr: 1,
          ink: "page",
          draws: seg.passage.styledDrawList(pageMap),
        });
        ctx.restore();
        cursorY += Math.ceil(seg.layout.height);
      } else {
        for (let c = 0; c < seg.mushafCrops.length; c += 1) {
          const crop = seg.mushafCrops[c];
          ctx.drawImage(
            crop.image,
            crop.destX,
            cursorY,
            crop.drawWidth,
            crop.drawHeight,
          );
          cursorY += Math.ceil(crop.drawHeight);
          if (c < seg.mushafCrops.length - 1) {
            cursorY += cropPageGap;
          }
        }
      }
      if (i < prepared.length - 1) {
        cursorY += segmentGap;
      }
    }

    // Optional scalloped Arabic-Indic page number cartouche
    if (options.showPageNumber) {
      const uniquePages = Array.from(
        new Set(ordered.map((a) => a.page)),
      ).sort((a, b) => a - b);
      const pageLabel =
        uniquePages.length === 1
          ? toArabicNumbers(uniquePages[0])
          : `${toArabicNumbers(uniquePages[0])} – ${toArabicNumbers(uniquePages[uniquePages.length - 1])}`;
      const effectiveCartoucheW =
        uniquePages.length === 1 ? cartoucheWidth : Math.round(cartoucheWidth * 1.35);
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
