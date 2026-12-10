import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from "react";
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
import type { TasmeeCanvasOverlay } from "@/hooks/useTasmeeSession";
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
  type AppliedTajweedSpan,
  type TajweedFamilyDef,
} from "@/lib/quran-tajweed";
import {
  getAyahSegment,
  type ResolvedAyahSegment,
} from "@/lib/quran-segments";
import { cn } from "@/lib/utils";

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
  isSegmentsEnabled?: boolean;
  disabledSegmentCategories?: ReadonlySet<string>;
  tasmeeOverlay?: TasmeeCanvasOverlay | null;
  onInspectTasmeeFlag?: (wordKey: string) => void;
  audioOverlay?: AudioMushafHighlight | null;
  onPlaySingleAyah?: (ayah: SelectedAyah) => void;
  onPlayFromAyah?: (ayah: SelectedAyah) => void;
  onPlaySelectedRange?: (ayahs: readonly SelectedAyah[]) => void;
  bookmarks: readonly BookmarkWithItems[];
  selectedAyahs: readonly SelectedAyah[];
  selectedAyahKeySet: ReadonlySet<string>;
  onSelectSingleAyah: (ayah: SelectedAyah) => void;
  onSelectRangeToAyah: (ayah: SelectedAyah) => void;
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
const SHINE_BASE_HEX = "#4BB58E";
const SHINE_PEAK_ALPHA = 0.42;
const SHINE_DURATION_MS = 1800;
const SHINE_REDUCED_DURATION_MS = 1200;
const SELECTION_HIGHLIGHT_BAND = "#3D997840";
const QIRAAT_KHILAF_RING = "#38BDF8";
const TASMEE_CURSOR_BAND = "#3D997855";
const TASMEE_RED_BAND = "#E0525245";
const TASMEE_AMBER_BAND = "#D4955345";
const TASMEE_MASK_BLOCK_COLOR = "#2A2622";
const AUDIO_ACTIVE_COLOR = "#00C8FF";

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
      drawPill(mark.cx, mark.cy, mark.r, SELECTION_HIGHLIGHT_BAND);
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
  isSegmentsEnabled = false,
  disabledSegmentCategories,
  tasmeeOverlay = null,
  onInspectTasmeeFlag,
  audioOverlay = null,
  onPlaySingleAyah,
  onPlayFromAyah,
  onPlaySelectedRange,
  bookmarks,
  selectedAyahs,
  selectedAyahKeySet,
  onSelectSingleAyah,
  onSelectRangeToAyah,
  onEnsureContextSelection,
  onClearSelection,
  onCopyAyahs,
  onCopyAyahsAsImage,
  onAssignSingleBookmark,
  onToggleMultiBookmark,
  onOpenBookmarksSidebar,
  onOpenTafsir,
  onOpenQiraatInspector,
  className,
}: MushafPageCanvasProps) {
  const safePage = clampMushafPage(pageNumber);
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
  const [status, setStatus] = useState<RenderStatus | null>(null);
  const [tajweedRevision, setTajweedRevision] = useState(0);
  const [tajweedTooltip, setTajweedTooltip] =
    useState<TajweedHoverTooltipState | null>(null);
  const [segmentTooltip, setSegmentTooltip] =
    useState<SegmentHoverTooltipState | null>(null);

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
        ? applyTajweedToPage(page, safePage, true, {
            disabledFamilies: disabledTajweedFamilies,
          })
        : getQiraatRiwayahForMushaf(activeMushafId) !== null
          ? applyQiraatTajweedToPage(page, safePage, activeMushafId, true, {
              disabledFamilies: disabledTajweedFamilies,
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
  }, [status, safePage, activeMushafId, isTajweedEnabled, disabledTajweedFamilies]);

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
      padLeft: PAGE_PAD_INLINE,
      padRight: PAGE_PAD_INLINE,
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

    // Layer 0 (base): Thematic ayah segment bands when enabled and not in Tasmee'.
    if (isSegmentsEnabled && !tasmeeOverlay?.active) {
      for (const frag of page.ayahs) {
        const ayahKey = `${frag.surah}:${frag.ayah}`;
        if (bookmarkColorsByAyah.has(ayahKey)) {
          continue;
        }
        const segment = getAyahSegment(activeMushafId, frag.surah, frag.ayah);
        if (segment && !disabledSegmentCategories?.has(segment.category)) {
          page.highlight(ayahKey, {
            mode: "band",
            band: segment.bandColor,
            layer: 0,
          });
        }
      }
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
            band: SELECTION_HIGHLIGHT_BAND,
            layer: 2,
          });
        }
      }
    }

    // Tasmee' word masking & live cursor / mistake overlays (Layers 3 & 4).
    let maskedWordIndices: number[] = [];
    let activeWordIndexOnPage = -1;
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
            blockColor: TASMEE_MASK_BLOCK_COLOR,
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
            page.highlight([activeIdx], {
              mode: "band",
              band: TASMEE_CURSOR_BAND,
              layer: 3,
            });
          }
        }
      }

      for (const [wordKey, wordStatus] of Object.entries(
        tasmeeOverlay.wordStatuses,
      )) {
        if (wordStatus === "correct" || tasmeeOverlay.flaggedWords.has(wordKey)) {
          continue;
        }
        const parts = wordKey.split(":").map(Number);
        if (parts.length === 3) {
          const idx = page.findWord(parts[0], parts[1], parts[2]);
          if (idx >= 0) {
            page.highlight([idx], {
              mode: "band",
              band: wordStatus === "error" ? TASMEE_RED_BAND : TASMEE_AMBER_BAND,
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
    if (audioOverlay?.active && audioOverlay.hasActiveMatch) {
      const pushStyleHandle = (handle: number) => {
        if (handle >= 0) {
          audioStyleHandlesRef.current.push(handle);
        }
      };

      if (
        audioOverlay.exactTextMatch &&
        activeMushafId === "hafs" &&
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
                page.style(Sel.wordChars(wordIdx, from, to), AUDIO_ACTIVE_COLOR, {
                  ms: 0,
                  layer: LAYER.HIGHLIGHT,
                }),
              );
            } catch {
              // Best-effort; next render reapplies.
            }
          } else {
            pushStyleHandle(
              page.style(Sel.wordChars(wordIdx, 0, 999), AUDIO_ACTIVE_COLOR, {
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
              page.style(Sel.wordChars(w.index, 0, 999), AUDIO_ACTIVE_COLOR, {
                ms: 0,
                layer: LAYER.HIGHLIGHT,
              }),
            );
          }
        }
      }
    }

    rendererRef.current.draw(page, view, dpr);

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
        for (const idx of maskedWordIndices) {
          const box = page.wordBoundsView(idx);
          if (box.x1 <= box.x0) continue;
          const isActive = idx === activeWordIndexOnPage;
          const y = (box.y1 + 1) * dpr;
          ctx.strokeStyle = isActive ? "#4BB58E" : "rgba(75, 181, 142, 0.55)";
          ctx.lineWidth = (isActive ? 2.5 : 1.75) * dpr;
          ctx.beginPath();
          ctx.moveTo((box.x0 + 2) * dpr, y);
          ctx.lineTo((box.x1 - 2) * dpr, y);
          ctx.stroke();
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
      null,
      !qiraatInlineAppliedRef.current && !isWordSegmented && qiraatAyahKeys.size > 0
        ? qiraatAyahKeys
        : undefined,
    );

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
    tasmeeOverlay,
    audioOverlay,
    pageBookmarkHighlights,
    selectedAyahs,
    selectedAyahKeySet,
    bookmarkColorsByAyah,
    tajweedRevision,
    onActiveTasmeeWordRect,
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
      const reducedBand = withHexAlpha(SHINE_BASE_HEX, toAlphaHex(0.28));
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
        const bandColor = withHexAlpha(SHINE_BASE_HEX, toAlphaHex(alpha));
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
              setTajweedTooltip({ family: tooltipFamily, x: vx, y: vy });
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
              setSegmentTooltip({ segment: visibleSegment, x: vx, y: vy });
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

  const handleCanvasClick = useCallback(
    (event: MouseEvent<HTMLCanvasElement>) => {
      event.stopPropagation();
      clearAllHovers();
      if (tasmeeOverlay?.active && onInspectTasmeeFlag) {
        const canvas = canvasRef.current;
        const page = pageRef.current;
        const view = viewRef.current;
        if (canvas && page && view) {
          const rect = canvas.getBoundingClientRect();
          const { x, y } = page.viewToLayout(
            view,
            event.clientX - rect.left,
            event.clientY - rect.top,
          );
          const hit = page.hitTestView(x, y, { maxDistance: 12 });
          if (hit && hit.wordKey && tasmeeOverlay.flaggedWords.has(hit.wordKey)) {
            onInspectTasmeeFlag(hit.wordKey);
            return;
          }
        }
      }
      const hitAyah = resolveAyahAtClientPoint(event.clientX, event.clientY);
      if (!hitAyah) {
        onClearSelection();
        return;
      }

      if (event.shiftKey) {
        onSelectRangeToAyah(hitAyah);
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
      } else {
        onSelectSingleAyah(hitAyah);
      }
    },
    [
      clearAllHovers,
      tasmeeOverlay,
      onInspectTasmeeFlag,
      resolveAyahAtClientPoint,
      onClearSelection,
      onSelectRangeToAyah,
      onSelectSingleAyah,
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
        "relative shrink-0 overflow-hidden rounded-lg bg-mushaf-page shadow-sm ring-1 ring-border/70",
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
      >
        <canvas
          ref={canvasRef}
          onClick={handleCanvasClick}
          onMouseMove={handleCanvasMouseMove}
          onMouseLeave={clearAllHovers}
          className="block size-full"
          style={{ width, height }}
          aria-label={`صفحة المصحف رقم ${safePage}`}
        />
      </AyahContextMenu>

      {visibleTajweedTooltip && (
        <div
          dir="rtl"
          role="tooltip"
          className="pointer-events-none absolute z-20 max-w-60 rounded-md border border-border bg-popover/95 px-2.5 py-1.5 text-xs text-popover-foreground shadow-md"
          style={{
            left: Math.min(Math.max(visibleTajweedTooltip.x, 48), width - 48),
            top: Math.max(8, visibleTajweedTooltip.y - 48),
            transform: "translateX(-50%)",
          }}
        >
          <div className="flex items-center gap-1.5 font-medium">
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: visibleTajweedTooltip.family.darkColor }}
            />
            <span>{visibleTajweedTooltip.family.labelAr}</span>
          </div>
          <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
            {visibleTajweedTooltip.family.descriptionAr}
          </p>
        </div>
      )}

      {visibleSegmentTooltip && (
        <div
          dir="rtl"
          role="tooltip"
          className="pointer-events-none absolute z-20 max-w-68 rounded-md border border-border bg-popover/95 px-2.5 py-2 text-xs text-popover-foreground shadow-md"
          style={{
            left: Math.min(Math.max(visibleSegmentTooltip.x, 64), width - 64),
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
        </div>
      )}

      {isTajweedEnabled &&
        onToggleTajweedFamily &&
        disabledTajweedFamilies &&
        (safePage === 1 || safePage === 2) && (
          <TajweedPageLegend
            pageNumber={safePage}
            activeMushafId={activeMushafId}
            disabledFamilies={disabledTajweedFamilies}
            onToggleFamily={onToggleTajweedFamily}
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
