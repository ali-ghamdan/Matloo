import type { QvpPage, QvpView } from "@quran.ws/engine";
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

interface SegmentLineItem {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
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

  const rawItems: SegmentLineItem[] = [];
  const orphanSymbols: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
  const wordHeights: number[] = [];

  for (const w of page.words) {
    const box = page.wordBoundsView(w.index);
    if (box.x1 <= box.x0 || box.y1 <= box.y0) continue;
    wordHeights.push(box.y1 - box.y0);

    if (w.surah <= 0 || w.ayah <= 0) {
      orphanSymbols.push({ x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1 });
      continue;
    }

    const ayahKey = `${w.surah}:${w.ayah}`;
    if (bookmarkColorsByAyah.has(ayahKey)) continue;

    const segment = getAyahSegment(activeMushafId, w.surah, w.ayah);
    if (!segment || disabledSegmentCategories?.has(segment.category)) continue;

    rawItems.push({
      x0: box.x0,
      y0: box.y0,
      x1: box.x1,
      y1: box.y1,
      segKey: `${segment.surah}:${segment.segmentIndex}`,
      bandColor: segment.bandColor,
    });
  }

  const medianWordH = computeMedian(wordHeights);

  for (const mark of page.ayahMarksView()) {
    const ayahKey = `${mark.surah}:${mark.ayah}`;
    if (bookmarkColorsByAyah.has(ayahKey)) continue;

    const segment = getAyahSegment(activeMushafId, mark.surah, mark.ayah);
    if (!segment || disabledSegmentCategories?.has(segment.category)) continue;

    const cx = view.offsetX + view.scale * mark.cx;
    const cy = view.offsetY + view.scale * mark.cy;
    const halfW = Math.max(4, view.scale * mark.r + 2);
    const halfH = medianWordH > 0 ? medianWordH * 0.5 : halfW;

    rawItems.push({
      x0: cx - halfW,
      y0: cy - halfH,
      x1: cx + halfW,
      y1: cy + halfH,
      segKey: `${segment.surah}:${segment.segmentIndex}`,
      bandColor: segment.bandColor,
    });
  }

  if (rawItems.length === 0) return;

  // Cluster items into visual lines by vertical center so every line gets a uniform band.
  const sortedByY = [...rawItems].sort(
    (a, b) => (a.y0 + a.y1) * 0.5 - (b.y0 + b.y1) * 0.5,
  );
  const clusterThreshold = Math.max(8, medianWordH * 0.55);
  const lines: Array<{ centerSum: number; count: number; items: SegmentLineItem[] }> = [];

  for (const item of sortedByY) {
    const cy = (item.y0 + item.y1) * 0.5;
    const last = lines[lines.length - 1];
    if (last && Math.abs(cy - last.centerSum / last.count) <= clusterThreshold) {
      last.centerSum += cy;
      last.count += 1;
      last.items.push(item);
    } else {
      lines.push({ centerSum: cy, count: 1, items: [item] });
    }
  }

  // Attach any non-ayah symbol glyphs (e.g., hizb/sajdah markers) to the nearest segment on their line.
  for (const sym of orphanSymbols) {
    const symCy = (sym.y0 + sym.y1) * 0.5;
    const symCx = (sym.x0 + sym.x1) * 0.5;
    const targetLine = lines.find(
      (l) => Math.abs(symCy - l.centerSum / l.count) <= clusterThreshold,
    );
    if (!targetLine || targetLine.items.length === 0) continue;
    let nearest = targetLine.items[0];
    let bestDist = Math.abs(symCx - (nearest.x0 + nearest.x1) * 0.5);
    for (let i = 1; i < targetLine.items.length; i += 1) {
      const cand = targetLine.items[i];
      const dist = Math.abs(symCx - (cand.x0 + cand.x1) * 0.5);
      if (dist < bestDist) {
        bestDist = dist;
        nearest = cand;
      }
    }
    if (bestDist <= Math.max(36, medianWordH * 2.5)) {
      targetLine.items.push({
        x0: sym.x0,
        y0: sym.y0,
        x1: sym.x1,
        y1: sym.y1,
        segKey: nearest.segKey,
        bandColor: nearest.bandColor,
      });
    }
  }

  const lineCenters = lines.map((l) => l.centerSum / l.count);
  const lineGaps: number[] = [];
  for (let i = 1; i < lineCenters.length; i += 1) {
    const delta = lineCenters[i] - lineCenters[i - 1];
    if (delta > 4) lineGaps.push(delta);
  }
  const medianStride = computeMedian(lineGaps);
  const baseHalfH =
    medianStride > 0
      ? Math.max(medianWordH * 0.54, medianStride * 0.5)
      : Math.max(6, medianWordH * 0.56);

  const lineBounds = lineCenters.map((cy) => ({
    top: cy - baseHalfH,
    bottom: cy + baseHalfH,
  }));

  // Guarantee zero vertical overlap between adjacent lines.
  for (let i = 1; i < lineBounds.length; i += 1) {
    if (lineBounds[i - 1].bottom > lineBounds[i].top) {
      const mid = (lineBounds[i - 1].bottom + lineBounds[i].top) * 0.5;
      lineBounds[i - 1].bottom = mid;
      lineBounds[i].top = mid;
    }
  }

  ctx.save();
  ctx.globalCompositeOperation = "destination-over";
  ctx.setTransform(1, 0, 0, 1, 0, 0);

  for (let li = 0; li < lines.length; li += 1) {
    const { top, bottom } = lineBounds[li];
    const rowY = Math.round(top * dpr);
    const rowBottom = Math.round(bottom * dpr);
    const rowH = Math.max(1, rowBottom - rowY);

    // Sort left-to-right and merge consecutive items of the same segment (including verse numbers).
    const rowItems = [...lines[li].items].sort((a, b) => a.x0 - b.x0);
    const merged: Array<{ x0: number; x1: number; segKey: string; bandColor: string }> = [];
    for (const item of rowItems) {
      const prev = merged[merged.length - 1];
      if (prev && prev.segKey === item.segKey) {
        prev.x1 = Math.max(prev.x1, item.x1);
      } else {
        merged.push({
          x0: item.x0,
          x1: item.x1,
          segKey: item.segKey,
          bandColor: item.bandColor,
        });
      }
    }

    // Prevent horizontal overlap and bridge narrow symbol gaps (e.g., hizb/sajdah markers) between adjacent segments.
    const maxSymbolGap = Math.max(24, medianWordH * 2.2);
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
      ctx.fillStyle = span.bandColor;
      ctx.fillRect(span.x0 * dpr, rowY, spanW, rowH);
    }
  }

  ctx.restore();
}
