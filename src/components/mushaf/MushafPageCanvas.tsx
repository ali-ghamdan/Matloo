import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  CanvasRenderer,
  LAYER,
  Sel,
  type QvpPage,
  type QvpView,
} from "@quran.ws/engine";
import { AyahContextMenu } from "@/components/mushaf/AyahContextMenu";
import { TajweedPageLegend } from "@/components/mushaf/TajweedLegendBar";
import {
  getPageBookmarkHighlights,
  parseAyahKey,
  withHexAlpha,
  type SelectedAyah,
} from "@/hooks/useAyahSelection";
import {
  getRuleLabelAr,
  type TasmeeCanvasOverlay,
} from "@/hooks/useTasmeeSession";
import type { AudioMushafHighlight } from "@/hooks/useAudioPlayer";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import type { BookmarkWithItems } from "@/lib/ipc";
import {
  acquireMushafPage,
  clampMushafPage,
  getEngineActiveMushaf,
  releaseMushafPage,
} from "@/lib/quran-engine";
import {
  getQiraatLegend,
  getQiraatRiwayahForMushaf,
  getQiraatWordRules,
  hasQiraatWordRules,
  mapBaseLetterRangeToCodePoints,
} from "@/lib/qiraat-tajweed";
import {
  applyQiraatTajweedToPage,
  applyTajweedToPage,
  ensurePageLettersAttached,
  findTajweedFamilyAtLetter,
  TAJWEED_FAMILIES,
  type AppliedTajweedSpan,
  type TajweedFamilyDef,
} from "@/lib/quran-tajweed";
import { resolveFamilyColor } from "@/lib/tajweed-settings";
import {
  getAyahSegment,
  type ResolvedAyahSegment,
} from "@/lib/quran-segments";
import {
  phonemeIdsToArabic,
  tokenIndexToCharRange,
} from "@/lib/tasmee-phoneme-arabic";
import {
  getAudioActiveColorForTheme,
  getMushafInkHexForTheme,
  getSelectionHighlightBandForTheme,
  getShineBaseHexForTheme,
  getTasmeeMaskBlockColorForTheme,
  isDarkResolvedTheme,
  type ResolvedTheme,
} from "@/lib/display-settings";
import { cn } from "@/lib/utils";

export interface SilentPeekCanvasOverlay {
  readonly revealedWordKeys: ReadonlySet<string>;
  readonly onRevealWord: (wordKey: string) => void;
}

export interface MushafPageCanvasProps {
  pageNumber: number;
  width: number;
  height: number;
  highlightedAyahKey?: string | null;
  highlightedWordNumber?: number | null;
  highlightedAyahToken?: number | null;
  onHighlightComplete?: (token: number) => void;
  onFocusTargetRect?: (info: {
    page: number;
    token: number;
    top: number;
    bottom: number;
  }) => void;
  onActiveTasmeeWordRect?: (info: {
    page: number;
    wordKey: string;
    top: number;
    bottom: number;
  }) => void;
  activeMushafId?: string;
  isTajweedEnabled?: boolean;
  disabledTajweedFamilies?: ReadonlySet<string>;
  onToggleTajweedFamily?: (familyId: string) => void;
  tajweedColorOverrides?: Readonly<Record<string, string>>;
  tajweedNonColorCues?: boolean;
  isSegmentsEnabled?: boolean;
  disabledSegmentCategories?: ReadonlySet<string>;
  resolvedTheme?: ResolvedTheme;
  tasmeeOverlay?: TasmeeCanvasOverlay | null;
  silentPeek?: SilentPeekCanvasOverlay | null;
  onInspectTasmeeFlag?: (wordKey: string) => void;
  audioOverlay?: AudioMushafHighlight | null;
  onPlaySingleAyah?: (ayah: SelectedAyah) => void;
  onPlayFromAyah?: (ayah: SelectedAyah) => void;
  onPlaySelectedRange?: (ayahs: readonly SelectedAyah[]) => void;
  onTasmeeFromAyah?: (ayah: SelectedAyah) => void;
  onTasmeeSelectedRange?: (ayahs: readonly SelectedAyah[]) => void;
  bookmarks: readonly BookmarkWithItems[];
  selectedAyahs: readonly SelectedAyah[];
  selectedAyahKeySet: ReadonlySet<string>;
  onSelectSingleAyah: (ayah: SelectedAyah) => void;
  onSelectRangeToAyah: (ayah: SelectedAyah) => void;
  forceRangeSelection?: boolean;
  onEnsureContextSelection: (ayah: SelectedAyah) => SelectedAyah[];
  onClearSelection: () => void;
  onCopyAyahs: (ayahs: readonly SelectedAyah[]) => void;
  onCopyAyahsAsImage: (ayahs: readonly SelectedAyah[]) => void;
  onAssignSingleBookmark: (bookmarkId: number, ayah: SelectedAyah) => void;
  onToggleMultiBookmark: (
    bookmarkId: number,
    ayahs: readonly SelectedAyah[],
  ) => void;
  onOpenBookmarksSidebar: () => void;
  onOpenTafsir?: (ayahs: readonly SelectedAyah[]) => void;
  onOpenQiraatInspector?: (ayahs: readonly SelectedAyah[]) => void;
  onMobileLongPressAyah?: (ayah: SelectedAyah) => void;
  /** Optional override for internal horizontal canvas padding (defaults to 16px). */
  inlinePaddingPx?: number;
  /** Optional mobile tap callback: when set, plain taps call this instead of selecting an ayah. */
  onCanvasTap?: () => void;
  /** Optional frameless mode: drops the page card/background frame and embedded timing legend. */
  frameless?: boolean;
  className?: string;
}

interface TajweedHoverTooltipState {
  family: TajweedFamilyDef;
  x: number;
  y: number;
}

interface SegmentHoverTooltipState {
  segment: ResolvedAyahSegment;
  x: number;
  y: number;
}

type RenderStatus =
  | { kind: "ready"; page: number }
  | { kind: "error"; page: number; message?: string };

const PAGE_PAD_TOP = 12;
const PAGE_PAD_BOTTOM = 12;
const PAGE_PAD_INLINE = 16;
const SHINE_PEAK_ALPHA = 0.42;
const SHINE_DURATION_MS = 1800;
const SHINE_REDUCED_DURATION_MS = 1200;
const QIRAAT_KHILAF_RING = "#38BDF8";
const TASMEE_CURSOR_BAND = "#3D997855";
const TASMEE_RED_BAND = "#E0525245";
const TASMEE_AMBER_BAND = "#D4955345";
const TASMEE_GREEN_BAND = "#4BB58E30";
const TASMEE_PEEK_BAND = "#9333EA45";
const TASMEE_SKIPPED_BAND = "#D9770628";

function toAlphaHex(alpha: number): string {
  const clamped = Math.max(0, Math.min(1, alpha));
  return Math.round(clamped * 255)
    .toString(16)
    .padStart(2, "0")
    .toUpperCase();
}

function computeShineAlpha(elapsedMs: number): number {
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
function drawAyahMarkHighlights(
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
      drawPill(mark.cx, mark.cy, mark.r, withHexAlpha(bookmarkColor, "2B"));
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
function drawSegmentHighlights(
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

export function MushafPageCanvas({
  pageNumber,
  width,
  height,
  highlightedAyahKey = null,
  highlightedWordNumber = null,
  highlightedAyahToken = null,
  onHighlightComplete,
  onFocusTargetRect,
  onActiveTasmeeWordRect,
  activeMushafId = "hafs",
  isTajweedEnabled = false,
  disabledTajweedFamilies,
  onToggleTajweedFamily,
  tajweedColorOverrides,
  tajweedNonColorCues = false,
  isSegmentsEnabled = false,
  disabledSegmentCategories,
  resolvedTheme = "dark",
  tasmeeOverlay = null,
  silentPeek = null,
  onInspectTasmeeFlag,
  audioOverlay = null,
  onPlaySingleAyah,
  onPlayFromAyah,
  onPlaySelectedRange,
  onTasmeeFromAyah,
  onTasmeeSelectedRange,
  bookmarks,
  selectedAyahs,
  selectedAyahKeySet,
  onSelectSingleAyah,
  onSelectRangeToAyah,
  forceRangeSelection = false,
  onEnsureContextSelection,
  onClearSelection,
  onCopyAyahs,
  onCopyAyahsAsImage,
  onAssignSingleBookmark,
  onToggleMultiBookmark,
  onOpenBookmarksSidebar,
  onOpenTafsir,
  onOpenQiraatInspector,
  onMobileLongPressAyah,
  inlinePaddingPx = PAGE_PAD_INLINE,
  onCanvasTap,
  frameless = false,
  className,
}: MushafPageCanvasProps) {
  const safePage = clampMushafPage(pageNumber);
  const isDarkTheme = isDarkResolvedTheme(resolvedTheme);
  const selectionBandColor = getSelectionHighlightBandForTheme(resolvedTheme);
  const shineBaseHex = getShineBaseHexForTheme(resolvedTheme);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<CanvasRenderer | null>(null);
  const pageRef = useRef<QvpPage | null>(null);
  const viewRef = useRef<QvpView | null>(null);
  const shineHandleRef = useRef<number | null>(null);
  const lastReportedFocusTokenRef = useRef<number | null>(null);
  const lastReportedTasmeeWordRef = useRef<string | null>(null);
  const audioStyleHandlesRef = useRef<number[]>([]);
  const tajweedHandlesRef = useRef<number[]>([]);
  const tajweedSpansRef = useRef<Map<number, AppliedTajweedSpan[]>>(new Map());
  const qiraatInlineAppliedRef = useRef<boolean>(false);
  const qiraatWordTooltipsRef = useRef<Map<number, TajweedFamilyDef>>(new Map());
  const hoverTimerRef = useRef<number | null>(null);
  const hoverTargetKeyRef = useRef<string | null>(null);
  const segmentHoverTimerRef = useRef<number | null>(null);
  const segmentHoverKeyRef = useRef<string | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressStartRef = useRef<{
    pointerId: number;
    clientX: number;
    clientY: number;
  } | null>(null);
  const suppressNextClickRef = useRef<boolean>(false);
  const suppressClickTimerRef = useRef<number | null>(null);
  const [status, setStatus] = useState<RenderStatus | null>(null);
  const [tajweedRevision, setTajweedRevision] = useState(0);
  const [tajweedTooltip, setTajweedTooltip] =
    useState<TajweedHoverTooltipState | null>(null);
  const [segmentTooltip, setSegmentTooltip] =
    useState<SegmentHoverTooltipState | null>(null);
  const [tasmeeWordPopover, setTasmeeWordPopover] = useState<{
    wordKey: string;
    x: number;
    y: number;
    titleAr: string;
    expectedAr: string;
    heardAr: string;
    severity: "red" | "amber";
  } | null>(null);

  const pageBookmarkHighlights = useMemo(
    () => getPageBookmarkHighlights(bookmarks, safePage),
    [bookmarks, safePage],
  );

  const bookmarkColorsByAyah = useMemo(
    () =>
      new Map(
        pageBookmarkHighlights.map((item) => [item.ayahKey, item.color]),
      ),
    [pageBookmarkHighlights],
  );

  // Acquire and hold the decoded QvpPage only when safePage changes.
  useEffect(() => {
    let cancelled = false;
    let acquired = false;
    const targetMushafId = getEngineActiveMushaf();
    pageRef.current = null;
    viewRef.current = null;

    acquireMushafPage(safePage, targetMushafId)
      .then((page) => {
        if (cancelled) {
          releaseMushafPage(safePage, targetMushafId);
          return;
        }
        acquired = true;
        pageRef.current = page;
        setStatus({ kind: "ready", page: safePage });
      })
      .catch((error: unknown) => {
        console.error(
          `[MushafPageCanvas] Failed loading page ${safePage}:`,
          error,
        );
        if (!cancelled) {
          pageRef.current = null;
          const message =
            error instanceof Error
              ? error.message
              : typeof error === "string"
                ? error
                : undefined;
          setStatus({ kind: "error", page: safePage, message });
        }
      });

    return () => {
      cancelled = true;
      const activePage = pageRef.current;
      if (activePage && audioStyleHandlesRef.current.length > 0) {
        for (const h of audioStyleHandlesRef.current) {
          try {
            activePage.removeStyle(h);
          } catch {
            // Ignore if the underlying WASM page was already disposed.
          }
        }
      }
      audioStyleHandlesRef.current = [];
      if (activePage && tajweedHandlesRef.current.length > 0) {
        for (const h of tajweedHandlesRef.current) {
          try {
            activePage.removeStyle(h);
          } catch {
            // Ignore if the underlying WASM page was already disposed.
          }
        }
      }
      tajweedHandlesRef.current = [];
      tajweedSpansRef.current = new Map();
      pageRef.current = null;
      viewRef.current = null;
      if (acquired) {
        releaseMushafPage(safePage, targetMushafId);
      }
    };
  }, [safePage]);

  // Apply or clear letter-level Tajweed styles when toggled or rule filters change.
  useEffect(() => {
    if (status?.kind !== "ready" || status.page !== safePage) {
      return;
    }
    const page = pageRef.current;
    if (!page) {
      return;
    }

    let cancelled = false;
    const clearHandles = () => {
      if (tajweedHandlesRef.current.length === 0) {
        return;
      }
      for (const h of tajweedHandlesRef.current) {
        try {
          page.removeStyle(h);
        } catch {
          // Ignore if the underlying WASM page was already disposed.
        }
      }
      tajweedHandlesRef.current = [];
    };

    clearHandles();
    tajweedSpansRef.current = new Map();
    qiraatInlineAppliedRef.current = false;

    if (!isTajweedEnabled) {
      const rafId = window.requestAnimationFrame(() => {
        if (!cancelled) {
          setTajweedRevision((rev) => rev + 1);
        }
      });
      return () => {
        cancelled = true;
        window.cancelAnimationFrame(rafId);
      };
    }

    const applyPromise =
      activeMushafId === "hafs"
        ? applyTajweedToPage(page, safePage, isDarkTheme, {
            disabledFamilies: disabledTajweedFamilies,
            colorOverrides: tajweedColorOverrides,
          })
        : getQiraatRiwayahForMushaf(activeMushafId) !== null
          ? applyQiraatTajweedToPage(page, safePage, activeMushafId, isDarkTheme, {
              disabledFamilies: disabledTajweedFamilies,
              colorOverrides: tajweedColorOverrides,
            })
          : null;

    if (!applyPromise) {
      const rafId = window.requestAnimationFrame(() => {
        if (!cancelled) {
          setTajweedRevision((rev) => rev + 1);
        }
      });
      return () => {
        cancelled = true;
        window.cancelAnimationFrame(rafId);
      };
    }

    applyPromise
      .then((res) => {
        if (cancelled || pageRef.current !== page) {
          for (const h of res.handles) {
            try {
              page.removeStyle(h);
            } catch {
              // Ignore if the underlying WASM page was already disposed.
            }
          }
          return;
        }
        tajweedHandlesRef.current = res.handles;
        tajweedSpansRef.current = res.spansByWord;
        qiraatInlineAppliedRef.current =
          activeMushafId !== "hafs" && res.applied;
        setTajweedRevision((rev) => rev + 1);
      })
      .catch(() => {
        // Keep standard Mushaf ink if letter layer fails to load.
      });

    return () => {
      cancelled = true;
      if (pageRef.current === page && tajweedHandlesRef.current.length > 0) {
        for (const h of tajweedHandlesRef.current) {
          try {
            page.removeStyle(h);
          } catch {
            // Ignore if the underlying WASM page was already disposed.
          }
        }
        tajweedHandlesRef.current = [];
        tajweedSpansRef.current = new Map();
      }
    };
  }, [status, safePage, activeMushafId, isTajweedEnabled, disabledTajweedFamilies, tajweedColorOverrides, isDarkTheme]);

  // Ensure letter data is attached during audio playback even when Tajweed is off.
  useEffect(() => {
    if (
      status?.kind !== "ready" ||
      status.page !== safePage ||
      !audioOverlay?.active ||
      isTajweedEnabled
    ) {
      return;
    }
    const page = pageRef.current;
    if (!page || page.hasLetters()) {
      return;
    }
    let cancelled = false;
    void ensurePageLettersAttached(page, safePage, activeMushafId).then(
      (attached) => {
        if (!cancelled && attached && pageRef.current === page) {
          setTajweedRevision((rev) => rev + 1);
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [status, safePage, activeMushafId, audioOverlay?.active, isTajweedEnabled]);

  // Synchronously redraw whenever layout dimensions or highlight layers change.
  useEffect(() => {
    if (status?.kind !== "ready" || status.page !== safePage) {
      return;
    }

    const page = pageRef.current;
    const canvas = canvasRef.current;
    if (!page || !canvas || width <= 0 || height <= 0) {
      return;
    }

    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const backingWidth = Math.max(1, Math.round(width * dpr));
    const backingHeight = Math.max(1, Math.round(height * dpr));

    if (canvas.width !== backingWidth || canvas.height !== backingHeight) {
      canvas.width = backingWidth;
      canvas.height = backingHeight;
    }

    if (!rendererRef.current) {
      rendererRef.current = new CanvasRenderer(canvas);
    }

    const layout = page.layout({
      viewportW: width,
      viewportH: height,
      padTop: PAGE_PAD_TOP,
      padBottom: PAGE_PAD_BOTTOM,
      padLeft: inlinePaddingPx,
      padRight: inlinePaddingPx,
      lineSpacing: 1.0,
      fillHeight: false,
      gridLines: 0,
    });

    const view: QvpView = {
      scale: layout.fitScale,
      offsetX: layout.fitX,
      offsetY: layout.fitY,
    };
    viewRef.current = view;

    page.clearHighlights();
    shineHandleRef.current = null;
    page.unmask();
    if (audioStyleHandlesRef.current.length > 0) {
      for (const h of audioStyleHandlesRef.current) {
        try {
          page.removeStyle(h);
        } catch {
          // Ignore if already removed.
        }
      }
      audioStyleHandlesRef.current = [];
    }

    // Layer 0: Subtle translucent tint (16.9% alpha) for bookmarked ayahs.
    for (const bookmarkHighlight of pageBookmarkHighlights) {
      page.highlight(bookmarkHighlight.ayahKey, {
        mode: "band",
        band: withHexAlpha(bookmarkHighlight.color, "2B"),
        layer: 0,
      });
    }

    // Layer 1: Non-Hafs Qiraat annotations (word-level bands + medallion ring).
    const qiraatAyahKeys = new Set<string>();
    qiraatWordTooltipsRef.current = new Map();
    const isWordSegmented = page.ayahs.some((frag) => frag.nWords > 1);
    if (
      isTajweedEnabled &&
      activeMushafId !== "hafs" &&
      getQiraatRiwayahForMushaf(activeMushafId) !== null
    ) {
      const legendByRule = new Map(
        getQiraatLegend(activeMushafId).map((item) => [item.rule, item]),
      );
      const seenAyahKeys = new Set<string>();
      for (const frag of page.ayahs) {
        const key = `${frag.surah}:${frag.ayah}`;
        if (seenAyahKeys.has(key)) {
          continue;
        }
        seenAyahKeys.add(key);
        if (!hasQiraatWordRules(activeMushafId, frag.surah, frag.ayah)) {
          continue;
        }
        if (!qiraatInlineAppliedRef.current && !isWordSegmented) {
          qiraatAyahKeys.add(key);
        }
        if (!qiraatInlineAppliedRef.current && isWordSegmented) {
          for (const ruleItem of getQiraatWordRules(
            activeMushafId,
            frag.surah,
            frag.ayah,
          )) {
            if (disabledTajweedFamilies?.has(ruleItem.rule)) {
              continue;
            }
            const wordIdx = page.findWord(
              frag.surah,
              frag.ayah,
              ruleItem.word,
            );
            if (wordIdx < 0) {
              continue;
            }
            const leg = legendByRule.get(ruleItem.rule);
            page.highlight([wordIdx], {
              mode: "band",
              band: withHexAlpha(leg?.darkColor ?? "#38BDF8", "3D"),
              layer: 1,
            });
            if (!qiraatWordTooltipsRef.current.has(wordIdx)) {
              const spanLabel =
                ruleItem.firstLetter === -1 || ruleItem.lastLetter === -1
                  ? "الكلمة كاملة"
                  : ruleItem.firstLetter === ruleItem.lastLetter
                    ? `الحرف ${toArabicNumbers(ruleItem.firstLetter)}`
                    : `الأحرف ${toArabicNumbers(ruleItem.firstLetter)}–${toArabicNumbers(ruleItem.lastLetter)}`;
              qiraatWordTooltipsRef.current.set(wordIdx, {
                id: ruleItem.rule,
                labelAr: leg?.arabic ?? ruleItem.rule,
                descriptionAr: `${spanLabel} · ${leg?.short ?? ""}`.trim(),
                lightColor: leg?.lightColor ?? "#0284C7",
                darkColor: leg?.darkColor ?? "#38BDF8",
                prefixes: [],
                verbosityTier: 1,
              });
            }
          }
        }
      }
    }

    // Layer 2: Active selection highlight for ayahs on this page.
    for (const ayah of selectedAyahs) {
      if (ayah.page === safePage) {
        const key = `${ayah.surah}:${ayah.ayah}`;
        if (selectedAyahKeySet.has(key)) {
          page.highlight(key, {
            mode: "band",
            band: selectionBandColor,
            layer: 2,
          });
        }
      }
    }

    // Tasmee' word masking & live cursor / mistake overlays (Layers 3 & 4).
    let maskedWordIndices: number[] = [];
    let activeWordIndexOnPage = -1;
    const selfCorrectedIndices: number[] = [];
    const skippedIndices: number[] = [];
    if (tasmeeOverlay?.active) {
      if (tasmeeOverlay.maskStyle !== "none") {
        maskedWordIndices = [];
        for (const word of tasmeeOverlay.rangeWords) {
          const ayahKey = `${word.surah}:${word.ayah}`;
          if (
            tasmeeOverlay.revealedWordKeySet.has(word.wordKey) ||
            tasmeeOverlay.tempUnmaskedAyahKey === ayahKey
          ) {
            continue;
          }
          const idx = page.findWord(word.surah, word.ayah, word.wordNumber);
          if (idx >= 0) {
            maskedWordIndices.push(idx);
          }
        }
        if (maskedWordIndices.length > 0) {
          page.maskOptions({
            blockColor: getTasmeeMaskBlockColorForTheme(resolvedTheme),
            radius: 4,
          });
          page.mask(maskedWordIndices, tasmeeOverlay.maskStyle);
        }
      }

      if (tasmeeOverlay.activeWordKey) {
        const parts = tasmeeOverlay.activeWordKey.split(":").map(Number);
        if (parts.length === 3) {
          const activeIdx = page.findWord(parts[0], parts[1], parts[2]);
          if (activeIdx >= 0) {
            activeWordIndexOnPage = activeIdx;
            const isActiveWordMasked =
              tasmeeOverlay.maskStyle !== "none" &&
              !tasmeeOverlay.revealedWordKeySet.has(
                tasmeeOverlay.activeWordKey,
              ) &&
              tasmeeOverlay.tempUnmaskedAyahKey !== `${parts[0]}:${parts[1]}`;
            if (isActiveWordMasked) {
              page.highlight([activeIdx], {
                mode: "band",
                band: TASMEE_CURSOR_BAND,
                layer: 3,
              });
            } else {
              const activePhoneme = tasmeeOverlay.activePhoneme;
              let styledPhoneme = false;
              if (
                activePhoneme &&
                activePhoneme.wordKey === tasmeeOverlay.activeWordKey
              ) {
                try {
                  const qpc = page.wordForm(activeIdx, "qpc");
                  const expectedTokenIds =
                    tasmeeOverlay.activePhonemeTokenIds ??
                    tasmeeOverlay.rangeWords.find(
                      (word) => word.wordKey === activePhoneme.wordKey,
                    )?.tokenIds ??
                    [];
                  const charRange = qpc
                    ? tokenIndexToCharRange(
                        qpc,
                        expectedTokenIds,
                        activePhoneme.tokenIndexInWord,
                      )
                    : null;
                  if (charRange) {
                    const phonemeHandle = page.style(
                      Sel.wordChars(activeIdx, charRange.from, charRange.to),
                      getAudioActiveColorForTheme(resolvedTheme),
                      { ms: 0, layer: LAYER.HIGHLIGHT },
                    );
                    if (phonemeHandle >= 0) {
                      audioStyleHandlesRef.current.push(phonemeHandle);
                    }
                    styledPhoneme = true;
                  }
                } catch {
                  // Best-effort; fall back to whole-word highlight.
                }
              }
              if (!styledPhoneme) {
                const activeHandle = page.style(
                  Sel.wordChars(activeIdx, 0, 999),
                  getAudioActiveColorForTheme(resolvedTheme),
                  { ms: 0, layer: LAYER.HIGHLIGHT },
                );
                if (activeHandle >= 0) {
                  audioStyleHandlesRef.current.push(activeHandle);
                }
              }
            }
          }
        }
      }

      const statusMap =
        tasmeeOverlay.wordFullStatuses ?? tasmeeOverlay.wordStatuses;
      for (const [wordKey, wordStatus] of Object.entries(statusMap)) {
        if (wordStatus === "hidden") {
          continue;
        }
        const parts = wordKey.split(":").map(Number);
        if (parts.length === 3) {
          const idx = page.findWord(parts[0], parts[1], parts[2]);
          if (idx >= 0) {
            if (wordStatus === "self_corrected") {
              selfCorrectedIndices.push(idx);
            } else if (wordStatus === "skipped") {
              skippedIndices.push(idx);
            }
            if (tasmeeOverlay.flaggedWords.has(wordKey)) {
              continue;
            }
            const band =
              wordStatus === "error"
                ? TASMEE_RED_BAND
                : wordStatus === "warning"
                  ? TASMEE_AMBER_BAND
                  : wordStatus === "peeked"
                    ? TASMEE_PEEK_BAND
                    : wordStatus === "skipped"
                      ? TASMEE_SKIPPED_BAND
                      : TASMEE_GREEN_BAND;
            page.highlight([idx], {
              mode: "band",
              band,
              layer: 4,
            });
          }
        }
      }

      if (
        tasmeeOverlay.pendingWarningWordKey &&
        !tasmeeOverlay.flaggedWords.has(tasmeeOverlay.pendingWarningWordKey)
      ) {
        const parts = tasmeeOverlay.pendingWarningWordKey.split(":").map(Number);
        if (parts.length === 3) {
          const pendingIdx = page.findWord(parts[0], parts[1], parts[2]);
          if (pendingIdx >= 0) {
            page.highlight([pendingIdx], {
              mode: "band",
              band: TASMEE_AMBER_BAND,
              layer: 4,
            });
          }
        }
      }

      for (const flag of tasmeeOverlay.flaggedWords.values()) {
        const idx = page.findWord(flag.surah, flag.ayah, flag.wordNumber);
        if (idx >= 0) {
          page.highlight([idx], {
            mode: "band",
            band: flag.severity === "red" ? TASMEE_RED_BAND : TASMEE_AMBER_BAND,
            layer: 4,
          });
        }
      }
    }

    // Audio player sync overlay: foreground text color (bright blue) without background bands.
    if (
      !tasmeeOverlay?.active &&
      audioOverlay?.active &&
      audioOverlay.hasActiveMatch
    ) {
      const pushStyleHandle = (handle: number) => {
        if (handle >= 0) {
          audioStyleHandlesRef.current.push(handle);
        }
      };

      if (
        audioOverlay.exactTextMatch &&
        audioOverlay.level !== "ayah" &&
        audioOverlay.wordPosition !== null &&
        audioOverlay.displayAyahs.length > 0
      ) {
        const wordIdx = page.findWord(
          audioOverlay.surah,
          audioOverlay.displayAyahs[0],
          audioOverlay.wordPosition,
        );
        if (wordIdx >= 0) {
          if (
            (audioOverlay.level === "letter" ||
              audioOverlay.level === "phoneme") &&
            audioOverlay.letterIndex !== null &&
            audioOverlay.letterIndex >= 1 &&
            page.hasLetters()
          ) {
            try {
              const qpc = page.wordForm(wordIdx, "qpc");
              const cpRange = qpc
                ? mapBaseLetterRangeToCodePoints(
                    qpc,
                    audioOverlay.letterIndex,
                    audioOverlay.letterIndex,
                  )
                : null;
              const from = cpRange ? cpRange.from : 0;
              const to = cpRange ? cpRange.to : 999;
              pushStyleHandle(
                page.style(Sel.wordChars(wordIdx, from, to), getAudioActiveColorForTheme(resolvedTheme), {
                  ms: 0,
                  layer: LAYER.HIGHLIGHT,
                }),
              );
            } catch {
              // Best-effort; next render reapplies.
            }
          } else {
            pushStyleHandle(
              page.style(Sel.wordChars(wordIdx, 0, 999), getAudioActiveColorForTheme(resolvedTheme), {
                ms: 0,
                layer: LAYER.HIGHLIGHT,
              }),
            );
          }
        }
      } else if (audioOverlay.displayAyahs.length > 0) {
        const targetAyahSet = new Set(audioOverlay.displayAyahs);
        for (const w of page.words) {
          if (w.surah === audioOverlay.surah && targetAyahSet.has(w.ayah)) {
            pushStyleHandle(
              page.style(Sel.wordChars(w.index, 0, 999), getAudioActiveColorForTheme(resolvedTheme), {
                ms: 0,
                layer: LAYER.HIGHLIGHT,
              }),
            );
          }
        }
      }
    }

    if (silentPeek && !tasmeeOverlay?.active) {
      const silentMasked: number[] = [];
      for (const word of page.words) {
        if (!silentPeek.revealedWordKeys.has(`${word.surah}:${word.ayah}:${word.word}`)) {
          silentMasked.push(word.index);
        }
      }
      if (silentMasked.length > 0) {
        page.maskOptions({
          blockColor: getTasmeeMaskBlockColorForTheme(resolvedTheme),
          radius: 4,
        });
        page.mask(silentMasked, "hide");
      }
    }

    page.setDefaultColor(getMushafInkHexForTheme(resolvedTheme));
    rendererRef.current.draw(page, view, dpr);

    if (
      isTajweedEnabled &&
      tajweedNonColorCues &&
      tajweedSpansRef.current.size > 0
    ) {
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        const familyById = new Map(
          TAJWEED_FAMILIES.map((family, index) => [family.id, { family, index }]),
        );
        const dashPatterns: number[][] = [
          [5, 3],
          [2, 2],
          [8, 2, 2, 2],
          [1, 2],
        ];
        for (const [wordIndexRaw, spans] of tajweedSpansRef.current.entries()) {
          const primary = spans[0];
          if (!primary) continue;
          const box = page.wordBoundsView(wordIndexRaw);
          if (box.x1 <= box.x0 || box.y1 <= box.y0) continue;
          const known = familyById.get(primary.familyId);
          const pattern =
            dashPatterns[(known?.index ?? 0) % dashPatterns.length] ?? dashPatterns[0];
          const color = known
            ? resolveFamilyColor(
                known.family,
                isDarkTheme,
                tajweedColorOverrides,
              )
            : (tajweedColorOverrides?.[primary.familyId] ??
              (isDarkTheme ? "#38BDF8" : "#0284C7"));
          ctx.strokeStyle = color;
          ctx.lineWidth = Math.max(1.5, 1.5 * dpr);
          ctx.setLineDash(pattern.map((value) => value * dpr));
          const y = Math.min(
            canvas.height - 2 * dpr,
            (box.y1 + 1.5) * dpr,
          );
          ctx.beginPath();
          ctx.moveTo((box.x0 + 1) * dpr, y);
          ctx.lineTo((box.x1 - 1) * dpr, y);
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    if (
      tasmeeOverlay?.active &&
      tasmeeOverlay.maskStyle === "hide" &&
      maskedWordIndices.length > 0
    ) {
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.lineCap = "round";
        const maskedItems: Array<{
          idx: number;
          box: { x0: number; y0: number; x1: number; y1: number };
        }> = [];
        for (const idx of maskedWordIndices) {
          const box = page.wordBoundsView(idx);
          if (box.x1 <= box.x0 || box.y1 <= box.y0) continue;
          maskedItems.push({ idx, box });
        }
        const sortedHeights = maskedItems
          .map((item) => item.box.y1 - item.box.y0)
          .sort((a, b) => a - b);
        const medianHeight =
          sortedHeights[Math.floor(sortedHeights.length / 2)] ?? 0;
        const lineThreshold = Math.max(8, medianHeight * 0.55);
        const sortedByCenter = [...maskedItems].sort(
          (a, b) =>
            (a.box.y0 + a.box.y1) * 0.5 - (b.box.y0 + b.box.y1) * 0.5,
        );
        const lineClusters: typeof maskedItems[] = [];
        for (const item of sortedByCenter) {
          const center = (item.box.y0 + item.box.y1) * 0.5;
          const current = lineClusters[lineClusters.length - 1];
          const anchorCenter = current
            ? (current[0].box.y0 + current[0].box.y1) * 0.5
            : null;
          if (current && anchorCenter !== null && center - anchorCenter <= lineThreshold) {
            current.push(item);
          } else {
            lineClusters.push([item]);
          }
        }
        for (const cluster of lineClusters) {
          const lineBaselineY =
            (Math.max(...cluster.map((c) => c.box.y1)) + 2) * dpr;
          for (const { idx, box } of cluster) {
            const isActive = idx === activeWordIndexOnPage;
            ctx.strokeStyle = isActive
              ? getAudioActiveColorForTheme(resolvedTheme)
              : "rgba(75, 181, 142, 0.55)";
            ctx.lineWidth = (isActive ? 2.5 : 1.75) * dpr;
            ctx.beginPath();
            ctx.moveTo((box.x0 + 2) * dpr, lineBaselineY);
            ctx.lineTo((box.x1 - 2) * dpr, lineBaselineY);
            ctx.stroke();
          }
        }
        ctx.restore();
      }
    }

    if (
      tasmeeOverlay?.active &&
      (selfCorrectedIndices.length > 0 || skippedIndices.length > 0)
    ) {
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        for (const idx of selfCorrectedIndices) {
          const box = page.wordBoundsView(idx);
          if (box.x1 <= box.x0) continue;
          ctx.fillStyle = "#4BB58E";
          ctx.beginPath();
          ctx.arc((box.x0 + 4) * dpr, Math.max(4 * dpr, (box.y0 + 3) * dpr), 3 * dpr, 0, Math.PI * 2);
          ctx.fill();
        }
        if (skippedIndices.length > 0) {
          ctx.strokeStyle = "#D97706";
          ctx.lineWidth = 1.75 * dpr;
          ctx.setLineDash([4 * dpr, 3 * dpr]);
          for (const idx of skippedIndices) {
            const box = page.wordBoundsView(idx);
            if (box.x1 <= box.x0) continue;
            const y = (box.y1 + 1.5) * dpr;
            ctx.beginPath();
            ctx.moveTo((box.x0 + 2) * dpr, y);
            ctx.lineTo((box.x1 - 2) * dpr, y);
            ctx.stroke();
          }
        }
        ctx.restore();
      }
    }

    drawAyahMarkHighlights(
      canvas,
      page,
      view,
      dpr,
      bookmarkColorsByAyah,
      selectedAyahKeySet,
      selectionBandColor,
      null,
      !qiraatInlineAppliedRef.current && !isWordSegmented && qiraatAyahKeys.size > 0
        ? qiraatAyahKeys
        : undefined,
    );

    if (isSegmentsEnabled && !tasmeeOverlay?.active) {
      drawSegmentHighlights(
        canvas,
        page,
        view,
        dpr,
        activeMushafId,
        disabledSegmentCategories,
        bookmarkColorsByAyah,
      );
    }

    if (
      tasmeeOverlay?.active &&
      tasmeeOverlay.activeWordKey &&
      activeWordIndexOnPage >= 0 &&
      lastReportedTasmeeWordRef.current !== tasmeeOverlay.activeWordKey
    ) {
      const box = page.wordBoundsView(activeWordIndexOnPage);
      if (box.y1 > box.y0) {
        lastReportedTasmeeWordRef.current = tasmeeOverlay.activeWordKey;
        onActiveTasmeeWordRect?.({
          page: safePage,
          wordKey: tasmeeOverlay.activeWordKey,
          top: box.y0,
          bottom: box.y1,
        });
      }
    } else if (!tasmeeOverlay?.active) {
      lastReportedTasmeeWordRef.current = null;
    }
  }, [
    status,
    safePage,
    width,
    height,
    activeMushafId,
    isTajweedEnabled,
    disabledTajweedFamilies,
    isSegmentsEnabled,
    disabledSegmentCategories,
    resolvedTheme,
    selectionBandColor,
    tasmeeOverlay,
    silentPeek,
    audioOverlay,
    pageBookmarkHighlights,
    selectedAyahs,
    selectedAyahKeySet,
    bookmarkColorsByAyah,
    tajweedRevision,
    tajweedColorOverrides,
    tajweedNonColorCues,
    onActiveTasmeeWordRect,
    inlinePaddingPx,
  ]);

  // Layer 1: Transient teleport shine animation that fades out automatically.
  useEffect(() => {
    if (
      status?.kind !== "ready" ||
      status.page !== safePage ||
      !highlightedAyahKey ||
      highlightedAyahToken === null
    ) {
      return;
    }

    const page = pageRef.current;
    const canvas = canvasRef.current;
    const renderer = rendererRef.current;
    const view = viewRef.current;
    if (!page || !canvas || !renderer || !view) {
      return;
    }

    const parsedAyah = parseAyahKey(highlightedAyahKey);
    const targetWordIndex =
      parsedAyah && highlightedWordNumber != null
        ? page.findWord(
            parsedAyah.surah,
            parsedAyah.ayah,
            highlightedWordNumber,
          )
        : -1;
    const highlightTarget: string | number[] =
      targetWordIndex >= 0 ? [targetWordIndex] : highlightedAyahKey;
    const showAyahMarkShine = targetWordIndex < 0;

    if (lastReportedFocusTokenRef.current !== highlightedAyahToken) {
      lastReportedFocusTokenRef.current = highlightedAyahToken;
      if (targetWordIndex >= 0) {
        const box = page.wordBoundsView(targetWordIndex);
        if (box.y1 > box.y0) {
          onFocusTargetRect?.({
            page: safePage,
            token: highlightedAyahToken,
            top: box.y0,
            bottom: box.y1,
          });
        }
      } else if (parsedAyah) {
        let minY = Number.POSITIVE_INFINITY;
        let maxY = Number.NEGATIVE_INFINITY;
        for (const frag of page.ayahs) {
          if (frag.surah === parsedAyah.surah && frag.ayah === parsedAyah.ayah) {
            minY = Math.min(minY, view.offsetY + view.scale * frag.y0);
            maxY = Math.max(maxY, view.offsetY + view.scale * frag.y1);
          }
        }
        if (Number.isFinite(minY) && maxY > minY) {
          onFocusTargetRect?.({
            page: safePage,
            token: highlightedAyahToken,
            top: minY,
            bottom: maxY,
          });
        }
      }
    }

    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const clearShineHandle = () => {
      if (shineHandleRef.current !== null) {
        try {
          page.removeHighlight(shineHandleRef.current);
        } catch {
          // Ignore if the underlying WASM page was already disposed.
        }
        shineHandleRef.current = null;
      }
    };

    const prefersReducedMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (prefersReducedMotion) {
      clearShineHandle();
      const reducedBand = withHexAlpha(shineBaseHex, toAlphaHex(0.28));
      shineHandleRef.current = page.highlight(highlightTarget, {
        mode: "band",
        band: reducedBand,
        layer: 1,
      });
      renderer.draw(page, view, dpr);
      drawAyahMarkHighlights(
        canvas,
        page,
        view,
        dpr,
        bookmarkColorsByAyah,
        selectedAyahKeySet,
        selectionBandColor,
        showAyahMarkShine
          ? { ayahKey: highlightedAyahKey, color: reducedBand }
          : null,
      );

      const timerId = window.setTimeout(() => {
        clearShineHandle();
        renderer.draw(page, view, dpr);
        drawAyahMarkHighlights(
          canvas,
          page,
          view,
          dpr,
          bookmarkColorsByAyah,
          selectedAyahKeySet,
        selectionBandColor,
        );
        onHighlightComplete?.(highlightedAyahToken);
      }, SHINE_REDUCED_DURATION_MS);

      return () => {
        window.clearTimeout(timerId);
        clearShineHandle();
        if (pageRef.current === page && viewRef.current) {
          renderer.draw(page, viewRef.current, dpr);
          drawAyahMarkHighlights(
            canvas,
            page,
            viewRef.current,
            dpr,
            bookmarkColorsByAyah,
            selectedAyahKeySet,
          selectionBandColor,
          );
        }
      };
    }

    let frameId = 0;
    const startedAt = performance.now();

    const step = (now: number) => {
      if (pageRef.current !== page || !viewRef.current) {
        return;
      }
      const elapsed = now - startedAt;
      const alpha = computeShineAlpha(elapsed);

      clearShineHandle();
      let shineOverlay: { ayahKey: string; color: string } | null = null;
      if (alpha > 0.005) {
        const bandColor = withHexAlpha(shineBaseHex, toAlphaHex(alpha));
        shineHandleRef.current = page.highlight(highlightTarget, {
          mode: "band",
          band: bandColor,
          layer: 1,
        });
        if (showAyahMarkShine) {
          shineOverlay = { ayahKey: highlightedAyahKey, color: bandColor };
        }
      }
      renderer.draw(page, viewRef.current, dpr);
      drawAyahMarkHighlights(
        canvas,
        page,
        viewRef.current,
        dpr,
        bookmarkColorsByAyah,
        selectedAyahKeySet,
        selectionBandColor,
        shineOverlay,
      );

      if (elapsed < SHINE_DURATION_MS) {
        frameId = window.requestAnimationFrame(step);
      } else {
        clearShineHandle();
        renderer.draw(page, viewRef.current, dpr);
        drawAyahMarkHighlights(
          canvas,
          page,
          viewRef.current,
          dpr,
          bookmarkColorsByAyah,
          selectedAyahKeySet,
        selectionBandColor,
        );
        onHighlightComplete?.(highlightedAyahToken);
      }
    };

    frameId = window.requestAnimationFrame(step);

    return () => {
      window.cancelAnimationFrame(frameId);
      clearShineHandle();
      if (pageRef.current === page && viewRef.current) {
        renderer.draw(page, viewRef.current, dpr);
        drawAyahMarkHighlights(
          canvas,
          page,
          viewRef.current,
          dpr,
          bookmarkColorsByAyah,
          selectedAyahKeySet,
        selectionBandColor,
        );
      }
    };
  }, [
    status,
    safePage,
    highlightedAyahKey,
    highlightedWordNumber,
    highlightedAyahToken,
    onHighlightComplete,
    onFocusTargetRect,
    width,
    height,
    tasmeeOverlay,
    pageBookmarkHighlights,
    selectedAyahs,
    selectedAyahKeySet,
    bookmarkColorsByAyah,
    tajweedRevision,
    onActiveTasmeeWordRect,
    resolvedTheme,
    selectionBandColor,
    shineBaseHex,
  ]);

  const resolveAyahAtClientPoint = useCallback(
    (clientX: number, clientY: number): SelectedAyah | null => {
      const canvas = canvasRef.current;
      const page = pageRef.current;
      const view = viewRef.current;
      if (!canvas || !page || !view) {
        return null;
      }

      const rect = canvas.getBoundingClientRect();
      const vx = clientX - rect.left;
      const vy = clientY - rect.top;
      if (vx < 0 || vy < 0 || vx > rect.width || vy > rect.height) {
        return null;
      }

      const { x, y } = page.viewToLayout(view, vx, vy);
      const hit = page.hitTestView(x, y, { maxDistance: 12 });
      if (hit && hit.word >= 0 && hit.ayahKey) {
        const parsed = parseAyahKey(hit.ayahKey);
        if (parsed) {
          return {
            surah: parsed.surah,
            ayah: parsed.ayah,
            page: safePage,
          };
        }
      }

      // Fallback: check if the user clicked directly on an end-of-ayah medallion.
      const marks = page.ayahMarksView();
      for (const mark of marks) {
        const dx = x - mark.cx;
        const dy = y - mark.cy;
        const hitR = mark.r + 4;
        if (dx * dx + dy * dy <= hitR * hitR) {
          return {
            surah: mark.surah,
            ayah: mark.ayah,
            page: safePage,
          };
        }
      }

      return null;
    },
    [safePage],
  );

  const clearTajweedHover = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    hoverTargetKeyRef.current = null;
    setTajweedTooltip((prev) => (prev === null ? prev : null));
  }, []);

  const clearSegmentHover = useCallback(() => {
    if (segmentHoverTimerRef.current !== null) {
      window.clearTimeout(segmentHoverTimerRef.current);
      segmentHoverTimerRef.current = null;
    }
    segmentHoverKeyRef.current = null;
    setSegmentTooltip((prev) => (prev === null ? prev : null));
  }, []);

  const clearAllHovers = useCallback(() => {
    clearTajweedHover();
    clearSegmentHover();
  }, [clearTajweedHover, clearSegmentHover]);

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current);
      }
      if (segmentHoverTimerRef.current !== null) {
        window.clearTimeout(segmentHoverTimerRef.current);
      }
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
      }
      if (suppressClickTimerRef.current !== null) {
        window.clearTimeout(suppressClickTimerRef.current);
      }
    };
  }, []);

  const handleCanvasMouseMove = useCallback(
    (event: MouseEvent<HTMLCanvasElement>) => {
      if (!isTajweedEnabled && !isSegmentsEnabled) {
        return;
      }
      const page = pageRef.current;
      const canvas = canvasRef.current;
      const view = viewRef.current;
      if (!page || !canvas || !view) {
        clearAllHovers();
        return;
      }

      const rect = canvas.getBoundingClientRect();
      const vx = event.clientX - rect.left;
      const vy = event.clientY - rect.top;
      const { x, y } = page.viewToLayout(view, vx, vy);

      if (isTajweedEnabled) {
        let targetWord = -1;
        let family: TajweedFamilyDef | null = null;

        if (page.hasLetters() && tajweedSpansRef.current.size > 0) {
          const letterHit = page.hitTestLetterView(x, y, { maxDistance: 6 });
          if (letterHit && letterHit.word >= 0 && letterHit.at >= 0) {
            family = findTajweedFamilyAtLetter(
              tajweedSpansRef.current,
              letterHit.word,
              letterHit.at,
              activeMushafId,
            );
            targetWord = letterHit.word;
          }
        } else if (
          activeMushafId !== "hafs" &&
          qiraatWordTooltipsRef.current.size > 0
        ) {
          const wordHit = page.hitTestView(x, y, { maxDistance: 6 });
          if (wordHit && wordHit.word >= 0) {
            family = qiraatWordTooltipsRef.current.get(wordHit.word) ?? null;
            targetWord = wordHit.word;
          }
        }

        if (!family || targetWord < 0) {
          clearTajweedHover();
        } else {
          const tooltipFamily = family;
          const targetKey = `${targetWord}:${tooltipFamily.id}`;
          if (hoverTargetKeyRef.current !== targetKey) {
            if (hoverTimerRef.current !== null) {
              window.clearTimeout(hoverTimerRef.current);
              hoverTimerRef.current = null;
            }
            hoverTargetKeyRef.current = targetKey;
            setTajweedTooltip(null);

            hoverTimerRef.current = window.setTimeout(() => {
              hoverTimerRef.current = null;
              setTajweedTooltip({
                family: tooltipFamily,
                x: rect.left + vx,
                y: rect.top + vy,
              });
            }, 250);
          }
        }
      }

      if (isSegmentsEnabled && !tasmeeOverlay?.active) {
        const hit = page.hitTestView(x, y, { maxDistance: 6 });
        const parsedHit =
          hit && hit.word >= 0 && hit.ayahKey
            ? parseAyahKey(hit.ayahKey)
            : null;
        const matchedSegment =
          parsedHit
            ? getAyahSegment(activeMushafId, parsedHit.surah, parsedHit.ayah)
            : null;
        const visibleSegment =
          matchedSegment &&
          !disabledSegmentCategories?.has(matchedSegment.category)
            ? matchedSegment
            : null;

        if (!visibleSegment) {
          clearSegmentHover();
        } else {
          const segKey = `${visibleSegment.surah}:${visibleSegment.segmentIndex}`;
          if (segmentHoverKeyRef.current !== segKey) {
            if (segmentHoverTimerRef.current !== null) {
              window.clearTimeout(segmentHoverTimerRef.current);
              segmentHoverTimerRef.current = null;
            }
            segmentHoverKeyRef.current = segKey;
            setSegmentTooltip(null);

            segmentHoverTimerRef.current = window.setTimeout(() => {
              segmentHoverTimerRef.current = null;
              setSegmentTooltip({
                segment: visibleSegment,
                x: rect.left + vx,
                y: rect.top + vy,
              });
            }, 250);
          }
        }
      }
    },
    [
      isTajweedEnabled,
      isSegmentsEnabled,
      tasmeeOverlay?.active,
      disabledSegmentCategories,
      activeMushafId,
      clearAllHovers,
      clearTajweedHover,
      clearSegmentHover,
    ],
  );

  const cancelLongPress = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressStartRef.current = null;
  }, []);

  const handleCanvasPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLCanvasElement>) => {
      if (event.pointerType !== "touch" || tasmeeOverlay?.active || silentPeek) {
        return;
      }
      if (!event.isPrimary || longPressStartRef.current !== null) {
        cancelLongPress();
        return;
      }
      const { pointerId, clientX, clientY } = event;
      longPressStartRef.current = { pointerId, clientX, clientY };
      longPressTimerRef.current = window.setTimeout(() => {
        longPressTimerRef.current = null;
        const canvas = canvasRef.current;
        if (!canvas) {
          return;
        }
        const hit = resolveAyahAtClientPoint(clientX, clientY);
        if (!hit) {
          return;
        }
        suppressNextClickRef.current = true;
        if (suppressClickTimerRef.current !== null) {
          window.clearTimeout(suppressClickTimerRef.current);
        }
        suppressClickTimerRef.current = window.setTimeout(() => {
          suppressClickTimerRef.current = null;
          suppressNextClickRef.current = false;
        }, 1000);
        if (onMobileLongPressAyah) {
          onMobileLongPressAyah(hit);
          return;
        }
        canvas.dispatchEvent(
          new MouseEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
            clientX,
            clientY,
            button: 2,
          }),
        );
      }, 450);
    },
    [
      cancelLongPress,
      onMobileLongPressAyah,
      resolveAyahAtClientPoint,
      tasmeeOverlay?.active,
      silentPeek,
    ],
  );

  const handleCanvasPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLCanvasElement>) => {
      const start = longPressStartRef.current;
      if (!start || event.pointerId !== start.pointerId) {
        return;
      }
      if (
        Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) >
        10
      ) {
        cancelLongPress();
      }
    },
    [cancelLongPress],
  );

  const handleCanvasPointerEnd = useCallback(
    (event: ReactPointerEvent<HTMLCanvasElement>) => {
      const start = longPressStartRef.current;
      if (start && event.pointerId !== start.pointerId) {
        return;
      }
      cancelLongPress();
    },
    [cancelLongPress],
  );

  const handleCanvasClick = useCallback(
    (event: MouseEvent<HTMLCanvasElement>) => {
      event.stopPropagation();
      if (suppressNextClickRef.current) {
        suppressNextClickRef.current = false;
        if (suppressClickTimerRef.current !== null) {
          window.clearTimeout(suppressClickTimerRef.current);
          suppressClickTimerRef.current = null;
        }
        return;
      }
      clearAllHovers();
      if (silentPeek) {
        const canvas = canvasRef.current;
        const page = pageRef.current;
        const view = viewRef.current;
        if (canvas && page && view) {
          const rect = canvas.getBoundingClientRect();
          const localX = event.clientX - rect.left;
          const localY = event.clientY - rect.top;
          const { x, y } = page.viewToLayout(view, localX, localY);
          const hit = page.hitTestView(x, y, { maxDistance: 12 });
          if (hit?.wordKey) {
            silentPeek.onRevealWord(hit.wordKey);
          }
        }
        return;
      }
      if (tasmeeOverlay?.active) {
        const canvas = canvasRef.current;
        const page = pageRef.current;
        const view = viewRef.current;
        if (canvas && page && view) {
          const rect = canvas.getBoundingClientRect();
          const localX = event.clientX - rect.left;
          const localY = event.clientY - rect.top;
          const { x, y } = page.viewToLayout(view, localX, localY);
          const hit = page.hitTestView(x, y, { maxDistance: 12 });
          const statusMap =
            tasmeeOverlay.wordFullStatuses ?? tasmeeOverlay.wordStatuses;
          const hitStatus = hit?.wordKey ? statusMap[hit.wordKey] : undefined;
          const flagged = hit?.wordKey
            ? tasmeeOverlay.flaggedWords.get(hit.wordKey)
            : undefined;
          const isInspectableStatus =
            hitStatus === "error" ||
            hitStatus === "warning" ||
            hitStatus === "skipped";

          if (hit?.wordKey && (flagged || isInspectableStatus)) {
            const ruleKey = flagged
              ? flagged.isUncertain
                ? "low_snr_uncertain"
                : flagged.ruleClass
              : (hitStatus ?? "word");
            setTasmeeWordPopover({
              wordKey: hit.wordKey,
              x: localX,
              y: localY,
              titleAr: getRuleLabelAr(ruleKey),
              expectedAr: flagged?.expectedUnits
                ? phonemeIdsToArabic(flagged.expectedUnits)
                : "",
              heardAr: flagged?.predictedUnits
                ? phonemeIdsToArabic(flagged.predictedUnits)
                : "",
              severity: flagged?.severity ?? (hitStatus === "error" ? "red" : "amber"),
            });
            onInspectTasmeeFlag?.(hit.wordKey);
            return;
          }
        }
        setTasmeeWordPopover(null);
      }
      if (onCanvasTap) {
        onCanvasTap();
        return;
      }
      const hitAyah = resolveAyahAtClientPoint(event.clientX, event.clientY);
      if (!hitAyah) {
        onClearSelection();
        return;
      }

      if (event.shiftKey || forceRangeSelection) {
        onSelectRangeToAyah(hitAyah);
        if (event.shiftKey) {
          const canvasEl = canvasRef.current;
          const { clientX, clientY } = event;
          if (canvasEl) {
            window.requestAnimationFrame(() => {
              canvasEl.dispatchEvent(
                new MouseEvent("contextmenu", {
                  bubbles: true,
                  cancelable: true,
                  clientX,
                  clientY,
                  button: 2,
                }),
              );
            });
          }
        }
      } else {
        onSelectSingleAyah(hitAyah);
      }
    },
    [
      clearAllHovers,
      silentPeek,
      tasmeeOverlay,
      onInspectTasmeeFlag,
      onCanvasTap,
      resolveAyahAtClientPoint,
      onClearSelection,
      onSelectRangeToAyah,
      onSelectSingleAyah,
      forceRangeSelection,
    ],
  );

  const isLoading = status?.page !== safePage;
  const hasError = status?.kind === "error" && status.page === safePage;
  const visibleTajweedTooltip = isTajweedEnabled ? tajweedTooltip : null;
  const visibleSegmentTooltip =
    isSegmentsEnabled &&
    !tasmeeOverlay?.active &&
    !visibleTajweedTooltip
      ? segmentTooltip
      : null;

  return (
    <div
      className={cn(
        "relative shrink-0 overflow-hidden",
        frameless
          ? "bg-transparent"
          : "rounded-lg bg-mushaf-page shadow-sm ring-1 ring-border/70",
        className,
      )}
      style={{ width, height }}
      aria-busy={isLoading}
    >
      <AyahContextMenu
        selectedAyahs={selectedAyahs}
        bookmarks={bookmarks}
        onResolveContextAyah={resolveAyahAtClientPoint}
        onEnsureContextSelection={onEnsureContextSelection}
        onClearSelection={onClearSelection}
        onCopyAyahs={onCopyAyahs}
        onCopyAyahsAsImage={onCopyAyahsAsImage}
        onAssignSingleBookmark={onAssignSingleBookmark}
        onToggleMultiBookmark={onToggleMultiBookmark}
        onOpenBookmarksSidebar={onOpenBookmarksSidebar}
        onOpenTafsir={onOpenTafsir}
        showQiraatInspector={getQiraatRiwayahForMushaf(activeMushafId) !== null}
        onOpenQiraatInspector={onOpenQiraatInspector}
        onPlaySingleAyah={onPlaySingleAyah}
        onPlayFromAyah={onPlayFromAyah}
        onPlaySelectedRange={onPlaySelectedRange}
        onTasmeeFromAyah={onTasmeeFromAyah}
        onTasmeeSelectedRange={onTasmeeSelectedRange}
      >
        <canvas
          ref={canvasRef}
          onClick={handleCanvasClick}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerEnd}
          onPointerCancel={handleCanvasPointerEnd}
          onPointerLeave={handleCanvasPointerEnd}
          onMouseMove={handleCanvasMouseMove}
          onMouseLeave={clearAllHovers}
          className="block size-full select-none touch-manipulation"
          style={{ width, height }}
          aria-label={`صفحة المصحف رقم ${safePage}`}
        />
      </AyahContextMenu>

      {visibleTajweedTooltip &&
        createPortal(
          <div
            dir="rtl"
            role="tooltip"
            className="pointer-events-none fixed z-[120] max-w-60 rounded-md border border-border bg-popover/95 px-2.5 py-1.5 text-xs text-popover-foreground shadow-md"
            style={{
              left: Math.min(
                Math.max(visibleTajweedTooltip.x, 80),
                Math.max(80, window.innerWidth - 80),
              ),
              top: Math.max(8, visibleTajweedTooltip.y - 48),
              transform: "translateX(-50%)",
            }}
          >
            <div className="flex items-center gap-1.5 font-medium">
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full"
                style={{
                  backgroundColor: resolveFamilyColor(
                    visibleTajweedTooltip.family,
                    isDarkTheme,
                    tajweedColorOverrides,
                  ),
                }}
              />
              <span>{visibleTajweedTooltip.family.labelAr}</span>
            </div>
          </div>,
          document.body,
        )}

      {visibleSegmentTooltip &&
        createPortal(
          <div
            dir="rtl"
            role="tooltip"
            className="pointer-events-none fixed z-[120] max-w-68 rounded-md border border-border bg-popover/95 px-2.5 py-2 text-xs text-popover-foreground shadow-md"
            style={{
              left: Math.min(
                Math.max(visibleSegmentTooltip.x, 96),
                Math.max(96, window.innerWidth - 96),
              ),
              top: Math.max(8, visibleSegmentTooltip.y - 68),
              transform: "translateX(-50%)",
            }}
          >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-medium">
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full"
                style={{
                  backgroundColor: visibleSegmentTooltip.segment.swatchColor,
                }}
              />
              <span>{visibleSegmentTooltip.segment.categoryNameAr}</span>
            </div>
            <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">
              الآيات {toArabicNumbers(visibleSegmentTooltip.segment.start)}–
              {toArabicNumbers(visibleSegmentTooltip.segment.end)}
            </span>
          </div>
          <p className="mt-1 font-medium text-foreground">
            {visibleSegmentTooltip.segment.theme}
          </p>
          <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
            {visibleSegmentTooltip.segment.description}
          </p>
          </div>,
          document.body,
        )}

      {tasmeeOverlay?.active && tasmeeWordPopover && (
        <div
          dir="rtl"
          role="dialog"
          aria-label="تفسير ملاحظة التسميع"
          className="absolute z-30 w-56 rounded-lg border border-border bg-popover/95 p-2.5 text-xs text-popover-foreground shadow-lg backdrop-blur"
          style={{
            left: Math.min(Math.max(tasmeeWordPopover.x, 118), width - 118),
            top: Math.max(8, tasmeeWordPopover.y - 84),
            transform: "translateX(-50%)",
          }}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold">
              <span
                className={`size-2 shrink-0 rounded-full ${
                  tasmeeWordPopover.severity === "red"
                    ? "bg-destructive"
                    : "bg-bookmark-multi"
                }`}
                aria-hidden="true"
              />
              <span>{tasmeeWordPopover.titleAr}</span>
            </div>
            <button
              type="button"
              onClick={() => setTasmeeWordPopover(null)}
              aria-label="إغلاق التفسير"
              className="rounded px-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              ×
            </button>
          </div>
          {(tasmeeWordPopover.expectedAr || tasmeeWordPopover.heardAr) && (
            <div className="mt-1.5 space-y-0.5 text-[0.75rem] text-muted-foreground">
              {tasmeeWordPopover.expectedAr && (
                <p>المتوقع: {tasmeeWordPopover.expectedAr}</p>
              )}
              {tasmeeWordPopover.heardAr && (
                <p>المسموع: {tasmeeWordPopover.heardAr}</p>
              )}
            </div>
          )}
        </div>
      )}

      {!frameless &&
        isTajweedEnabled &&
        onToggleTajweedFamily &&
        disabledTajweedFamilies &&
        (safePage === 1 || safePage === 2) && (
          <TajweedPageLegend
            pageNumber={safePage}
            activeMushafId={activeMushafId}
            disabledFamilies={disabledTajweedFamilies}
            onToggleFamily={onToggleTajweedFamily}
            isDarkTheme={isDarkTheme}
            colorOverrides={tajweedColorOverrides}
          />
        )}

      {isLoading && (
        <div
          className="pointer-events-none absolute inset-0 flex items-center justify-center bg-mushaf-page/90 text-[0.8125rem] leading-[1.45] text-muted-foreground"
          role="status"
          aria-live="polite"
        >
          جارٍ تحميل الصفحة...
        </div>
      )}

      {hasError && (
        <div
          className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-mushaf-page p-4 text-center text-[0.8125rem] leading-[1.45] text-destructive"
          role="alert"
        >
          <span>تعذّر تحميل الصفحة رقم {safePage}</span>
          {status?.kind === "error" && status.message && (
            <span
              dir="ltr"
              className="max-w-full break-words text-xs text-muted-foreground"
            >
              {status.message}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
