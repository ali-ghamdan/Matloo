import type { QvpPage, QvpView, QvpWordBounds } from "@quran.ws/engine";
import { withHexAlpha } from "@/hooks/useAyahSelection";
import { getAyahSegment } from "@/lib/quran-segments";

export const PAGE_PAD_TOP = 12;
export const PAGE_PAD_BOTTOM = 12;
export const PAGE_PAD_INLINE = 16;
export const SHINE_PEAK_ALPHA = 0.42;
export const SHINE_DURATION_MS = 1800;
export const SHINE_REDUCED_DURATION_MS = 1200;
const QIRAAT_KHILAF_RING = "#38BDF8";
export const TASMEE_CURSOR_BAND = "#3D997855";
export const TASMEE_RED_BAND = "#E0525245";
export const TASMEE_AMBER_BAND = "#D4955345";
export const TASMEE_GREEN_BAND = "#4BB58E30";
export const TASMEE_PEEK_BAND = "#9333EA45";
export const TASMEE_SKIPPED_BAND = "#D9770628";

export function toAlphaHex(alpha: number): string {
  const clamped = Math.max(0, Math.min(1, alpha));
  return Math.round(clamped * 255)
    .toString(16)
    .padStart(2, "0")
    .toUpperCase();
}

export function computeShineAlpha(elapsedMs: number): number {
  if (elapsedMs <= 0 || elapsedMs >= SHINE_DURATION_MS) {
    return 0;
  }
  if (elapsedMs < 240) {
    return SHINE_PEAK_ALPHA * (elapsedMs / 240);
  }
  if (elapsedMs < 620) {
    return SHINE_PEAK_ALPHA;
  }
  const progress = (elapsedMs - 620) / (SHINE_DURATION_MS - 620);
  const eased = 1 - progress;
  return SHINE_PEAK_ALPHA * eased * eased;
}

/**
 * Draws matching translucent highlight bands underneath end-of-ayah number
 * medallions (`page.ayahMarksView()`) so selecting, bookmarking, or shining
 * an ayah highlights its verse number alongside its words.
 */
export function drawAyahMarkHighlights(
  canvas: HTMLCanvasElement,
  page: QvpPage,
  view: QvpView,
  dpr: number,
  bookmarkColorsByAyah: ReadonlyMap<string, string>,
  selectedAyahKeySet: ReadonlySet<string>,
  selectionBandColor: string,
  shineOverlay?: { ayahKey: string; color: string } | null,
  qiraatAyahKeySet?: ReadonlySet<string>,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const marks = page.ayahMarksView();
  if (marks.length === 0) return;

  ctx.save();
  ctx.globalCompositeOperation = "destination-over";
  ctx.setTransform(1, 0, 0, 1, 0, 0);

  const drawPill = (cx: number, cy: number, r: number, color: string) => {
    const vx = (view.offsetX + view.scale * cx) * dpr;
    const vy = (view.offsetY + view.scale * cy) * dpr;
    const vr = Math.max(4, (view.scale * r + 2.5) * dpr);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(vx, vy, vr, 0, Math.PI * 2);
    ctx.fill();
  };

  for (const mark of marks) {
    const key = `${mark.surah}:${mark.ayah}`;
    if (selectedAyahKeySet.has(key)) {
      drawPill(mark.cx, mark.cy, mark.r, selectionBandColor);
    }
    if (shineOverlay && shineOverlay.ayahKey === key) {
      drawPill(mark.cx, mark.cy, mark.r, shineOverlay.color);
    }
    const bookmarkColor = bookmarkColorsByAyah.get(key);
    if (bookmarkColor) {
      drawPill(mark.cx, mark.cy, mark.r, withHexAlpha(bookmarkColor, "59"));
    }
    if (qiraatAyahKeySet?.has(key)) {
      const vx = (view.offsetX + view.scale * mark.cx) * dpr;
      const vy = (view.offsetY + view.scale * mark.cy) * dpr;
      const vr = Math.max(4, (view.scale * mark.r + 2.5) * dpr);
      ctx.strokeStyle = QIRAAT_KHILAF_RING;
      ctx.lineWidth = 1.5 * dpr;
      ctx.beginPath();
      ctx.arc(vx, vy, vr, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.restore();
}

export interface SegmentBandRect {
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
}

export interface SegmentGeometryWord {
  surah: number;
  ayah: number;
  line: number;
  /** Word box in layout viewport px through the page's current layout. */
  box: QvpWordBounds;
}

export interface SegmentGeometryMark {
  surah: number;
  ayah: number;
  line: number;
  /** Medallion centre/radius in layout viewport px through the current layout. */
  cx: number;
  cy: number;
  r: number;
}

export interface SegmentBandGeometryInput {
  words: readonly SegmentGeometryWord[];
  marks: readonly SegmentGeometryMark[];
  /** Placed line rows (e.g. `layout.slots`) in layout viewport px, indexed by line. */
  lineBounds: ReadonlyArray<readonly [number, number]>;
  view: QvpView;
  dpr: number;
  activeMushafId: string;
  disabledSegmentCategories?: ReadonlySet<string>;
  bookmarkColorsByAyah: ReadonlyMap<string, string>;
  resolveSegment?: typeof getAyahSegment;
}

interface SegmentLineItem {
  x0: number;
  x1: number;
  segKey: string;
  bandColor: string;
}

function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Computes viewport-device-pixel segment bands from the same placed geometry
 * the QVP renderer paints: `wordBoundsView()` / `ayahMarksView()` / `lineBounds`
 * are already through `page.currentLayout` (including `lineDy`/group offsets),
 * so only the host `view` transform and `dpr` are applied here.
 */
export function computeSegmentHighlightBands(
  input: SegmentBandGeometryInput,
): SegmentBandRect[] {
  const {
    words,
    marks,
    lineBounds,
    view,
    dpr,
    activeMushafId,
    disabledSegmentCategories,
    bookmarkColorsByAyah,
  } = input;
  const resolveSegment = input.resolveSegment ?? getAyahSegment;

  const toViewX = (x: number) => view.offsetX + view.scale * x;
  const toViewY = (y: number) => view.offsetY + view.scale * y;

  const lineRows = new Map<number, { top: number; bottom: number }>();
  for (let line = 0; line < lineBounds.length; line += 1) {
    const bounds = lineBounds[line];
    if (!bounds) continue;
    const top = toViewY(bounds[0]);
    const bottom = toViewY(bounds[1]);
    if (bottom > top) {
      lineRows.set(line, { top, bottom });
    }
  }

  if (lineRows.size === 0) return [];

  const itemsByLine = new Map<number, SegmentLineItem[]>();
  const addItem = (line: number, item: SegmentLineItem) => {
    const lineItems = itemsByLine.get(line);
    if (lineItems) {
      lineItems.push(item);
    } else {
      itemsByLine.set(line, [item]);
    }
  };

  const orphanSymbols: Array<{ line: number; x0: number; x1: number }> = [];
  const wordHeights: number[] = [];

  for (const word of words) {
    const { box } = word;
    if (box.x1 <= box.x0 || box.y1 <= box.y0) continue;
    wordHeights.push((box.y1 - box.y0) * view.scale);

    const x0 = toViewX(box.x0);
    const x1 = toViewX(box.x1);
    if (x1 <= x0 || !lineRows.has(word.line)) continue;

    if (word.surah <= 0 || word.ayah <= 0) {
      orphanSymbols.push({ line: word.line, x0, x1 });
      continue;
    }

    const ayahKey = `${word.surah}:${word.ayah}`;
    if (bookmarkColorsByAyah.has(ayahKey)) continue;

    const segment = resolveSegment(activeMushafId, word.surah, word.ayah);
    if (!segment || disabledSegmentCategories?.has(segment.category)) continue;

    addItem(word.line, {
      x0,
      x1,
      segKey: `${segment.surah}:${segment.segmentIndex}`,
      bandColor: segment.bandColor,
    });
  }

  for (const mark of marks) {
    const ayahKey = `${mark.surah}:${mark.ayah}`;
    if (bookmarkColorsByAyah.has(ayahKey)) continue;

    const segment = resolveSegment(activeMushafId, mark.surah, mark.ayah);
    if (!segment || disabledSegmentCategories?.has(segment.category)) continue;
    if (!lineRows.has(mark.line)) continue;

    const cx = toViewX(mark.cx);
    const halfW = Math.max(4, view.scale * mark.r + 2);
    addItem(mark.line, {
      x0: cx - halfW,
      x1: cx + halfW,
      segKey: `${segment.surah}:${segment.segmentIndex}`,
      bandColor: segment.bandColor,
    });
  }

  if (itemsByLine.size === 0) return [];

  const medianWordH = computeMedian(wordHeights);

  // Attach non-ayah symbol glyphs (e.g., hizb/sajdah markers) to the nearest segment on their own placed line.
  for (const sym of orphanSymbols) {
    const lineItems = itemsByLine.get(sym.line);
    if (!lineItems || lineItems.length === 0) continue;
    const symCx = (sym.x0 + sym.x1) * 0.5;
    let nearest = lineItems[0];
    let bestDist = Math.abs(symCx - (nearest.x0 + nearest.x1) * 0.5);
    for (let i = 1; i < lineItems.length; i += 1) {
      const candidate = lineItems[i];
      const dist = Math.abs(symCx - (candidate.x0 + candidate.x1) * 0.5);
      if (dist < bestDist) {
        bestDist = dist;
        nearest = candidate;
      }
    }
    if (bestDist <= Math.max(36, medianWordH * 2.5)) {
      lineItems.push({
        x0: sym.x0,
        x1: sym.x1,
        segKey: nearest.segKey,
        bandColor: nearest.bandColor,
      });
    }
  }

  const maxSymbolGap = Math.max(24, medianWordH * 2.2);
  const rects: SegmentBandRect[] = [];
  const sortedLines = Array.from(itemsByLine.keys()).sort((a, b) => a - b);

  for (const line of sortedLines) {
    const row = lineRows.get(line);
    const lineItems = itemsByLine.get(line);
    if (!row || !lineItems || lineItems.length === 0) continue;

    const rowY = Math.round(row.top * dpr);
    const rowBottom = Math.round(row.bottom * dpr);
    const rowH = Math.max(1, rowBottom - rowY);

    // Sort left-to-right and merge consecutive items of the same segment (including verse numbers).
    const rowItems = [...lineItems].sort((a, b) => a.x0 - b.x0);
    const merged: SegmentLineItem[] = [];
    for (const item of rowItems) {
      const prev = merged[merged.length - 1];
      if (prev && prev.segKey === item.segKey) {
        prev.x1 = Math.max(prev.x1, item.x1);
      } else {
        merged.push({ ...item });
      }
    }

    // Prevent horizontal overlap and bridge narrow symbol gaps (e.g., hizb/sajdah markers) between adjacent segments.
    for (let si = 1; si < merged.length; si += 1) {
      const gap = merged[si].x0 - merged[si - 1].x1;
      if (gap < 0) {
        const mid = (merged[si - 1].x1 + merged[si].x0) * 0.5;
        merged[si - 1].x1 = mid;
        merged[si].x0 = mid;
      } else if (gap > 0 && gap <= maxSymbolGap) {
        const mid = (merged[si - 1].x1 + merged[si].x0) * 0.5;
        merged[si - 1].x1 = mid;
        merged[si].x0 = mid;
      }
    }

    for (const span of merged) {
      const spanW = (span.x1 - span.x0) * dpr;
      if (spanW <= 0) continue;
      rects.push({
        x: span.x0 * dpr,
        y: rowY,
        width: spanW,
        height: rowH,
        color: span.bandColor,
      });
    }
  }

  return rects;
}

/**
 * Draws non-overlapping, uniform-opacity, line-aligned thematic segment bands
 * behind Quranic text and end-of-ayah medallions (`destination-over`), including
 * square verse-number backgrounds seamlessly connected to adjacent words.
 */
export function drawSegmentHighlights(
  canvas: HTMLCanvasElement,
  page: QvpPage,
  view: QvpView,
  dpr: number,
  activeMushafId: string,
  disabledSegmentCategories: ReadonlySet<string> | undefined,
  bookmarkColorsByAyah: ReadonlyMap<string, string>,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const layout = page.currentLayout;
  if (!layout) return;

  const bands = computeSegmentHighlightBands({
    words: page.words.map((word) => ({
      surah: word.surah,
      ayah: word.ayah,
      line: word.lineIndex,
      box: page.wordBoundsView(word.index),
    })),
    marks: page.ayahMarksView().map((mark) => ({
      surah: mark.surah,
      ayah: mark.ayah,
      line: mark.line,
      cx: mark.cx,
      cy: mark.cy,
      r: mark.r,
    })),
    lineBounds: layout.slots,
    view,
    dpr,
    activeMushafId,
    disabledSegmentCategories,
    bookmarkColorsByAyah,
  });

  if (bands.length === 0) return;

  ctx.save();
  ctx.globalCompositeOperation = "destination-over";
  ctx.setTransform(1, 0, 0, 1, 0, 0);

  for (const band of bands) {
    ctx.fillStyle = band.color;
    ctx.fillRect(band.x, band.y, band.width, band.height);
  }

  ctx.restore();
}
