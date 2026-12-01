import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import { CanvasRenderer, type QvpPage, type QvpView } from "@quran.ws/engine";
import { AyahContextMenu } from "@/components/mushaf/AyahContextMenu";
import {
  getPageBookmarkHighlights,
  parseAyahKey,
  withHexAlpha,
  type SelectedAyah,
} from "@/hooks/useAyahSelection";
import type { TasmeeCanvasOverlay } from "@/hooks/useTasmeeSession";
import type { BookmarkWithItems } from "@/lib/ipc";
import {
  acquireMushafPage,
  clampMushafPage,
  releaseMushafPage,
} from "@/lib/quran-engine";
import { cn } from "@/lib/utils";

export interface MushafPageCanvasProps {
  pageNumber: number;
  width: number;
  height: number;
  highlightedAyahKey?: string | null;
  tasmeeOverlay?: TasmeeCanvasOverlay | null;
  onInspectTasmeeFlag?: (wordKey: string) => void;
  bookmarks: readonly BookmarkWithItems[];
  selectedAyahs: readonly SelectedAyah[];
  selectedAyahKeySet: ReadonlySet<string>;
  onSelectSingleAyah: (ayah: SelectedAyah) => void;
  onToggleMultiSelectAyah: (ayah: SelectedAyah) => void;
  onEnsureContextSelection: (ayah: SelectedAyah) => SelectedAyah[];
  onClearSelection: () => void;
  onCopyAyahs: (ayahs: readonly SelectedAyah[]) => void;
  onAssignSingleBookmark: (bookmarkId: number, ayah: SelectedAyah) => void;
  onToggleMultiBookmark: (
    bookmarkId: number,
    ayahs: readonly SelectedAyah[],
  ) => void;
  onOpenBookmarksSidebar: () => void;
  className?: string;
}

type RenderStatus =
  | { kind: "ready"; page: number }
  | { kind: "error"; page: number };

const PAGE_PAD_TOP = 12;
const PAGE_PAD_BOTTOM = 12;
const PAGE_PAD_INLINE = 16;
const SEARCH_HIGHLIGHT_BAND = "#3D997833";
const SELECTION_HIGHLIGHT_BAND = "#3D997840";
const TASMEE_CURSOR_BAND = "#3D997855";
const TASMEE_RED_BAND = "#E0525245";
const TASMEE_AMBER_BAND = "#D4955345";
const TASMEE_MASK_BLOCK_COLOR = "#2A2622";

export function MushafPageCanvas({
  pageNumber,
  width,
  height,
  highlightedAyahKey = null,
  tasmeeOverlay = null,
  onInspectTasmeeFlag,
  bookmarks,
  selectedAyahs,
  selectedAyahKeySet,
  onSelectSingleAyah,
  onToggleMultiSelectAyah,
  onEnsureContextSelection,
  onClearSelection,
  onCopyAyahs,
  onAssignSingleBookmark,
  onToggleMultiBookmark,
  onOpenBookmarksSidebar,
  className,
}: MushafPageCanvasProps) {
  const safePage = clampMushafPage(pageNumber);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<CanvasRenderer | null>(null);
  const pageRef = useRef<QvpPage | null>(null);
  const viewRef = useRef<QvpView | null>(null);
  const [status, setStatus] = useState<RenderStatus | null>(null);

  const pageBookmarkHighlights = useMemo(
    () => getPageBookmarkHighlights(bookmarks, safePage),
    [bookmarks, safePage],
  );

  // Acquire and hold the decoded QvpPage only when safePage changes.
  useEffect(() => {
    let cancelled = false;
    let acquired = false;
    pageRef.current = null;
    viewRef.current = null;

    acquireMushafPage(safePage)
      .then((page) => {
        if (cancelled) {
          releaseMushafPage(safePage);
          return;
        }
        acquired = true;
        pageRef.current = page;
        setStatus({ kind: "ready", page: safePage });
      })
      .catch(() => {
        if (!cancelled) {
          pageRef.current = null;
          setStatus({ kind: "error", page: safePage });
        }
      });

    return () => {
      cancelled = true;
      pageRef.current = null;
      viewRef.current = null;
      if (acquired) {
        releaseMushafPage(safePage);
      }
    };
  }, [safePage]);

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
    page.unmask();

    // Layer 0: Subtle translucent tint (16.9% alpha) for bookmarked ayahs.
    for (const bookmarkHighlight of pageBookmarkHighlights) {
      page.highlight(bookmarkHighlight.ayahKey, {
        mode: "band",
        band: withHexAlpha(bookmarkHighlight.color, "2B"),
        layer: 0,
      });
    }

    // Layer 1: Search jump highlight.
    if (highlightedAyahKey) {
      page.highlight(highlightedAyahKey, {
        mode: "band",
        band: SEARCH_HIGHLIGHT_BAND,
        layer: 1,
      });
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
    if (tasmeeOverlay?.active) {
      if (tasmeeOverlay.maskStyle !== "none") {
        const maskedWordIndices: number[] = [];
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
            page.highlight([activeIdx], {
              mode: "band",
              band: TASMEE_CURSOR_BAND,
              layer: 3,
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

    rendererRef.current.draw(page, view, dpr);
  }, [
    status,
    safePage,
    width,
    height,
    highlightedAyahKey,
    tasmeeOverlay,
    pageBookmarkHighlights,
    selectedAyahs,
    selectedAyahKeySet,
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
      const hit = page.hitTestExactView(x, y);
      if (!hit || hit.word < 0 || !hit.ayahKey) {
        return null;
      }

      const parsed = parseAyahKey(hit.ayahKey);
      if (!parsed) {
        return null;
      }

      return {
        surah: parsed.surah,
        ayah: parsed.ayah,
        page: safePage,
      };
    },
    [safePage],
  );

  const handleCanvasClick = useCallback(
    (event: MouseEvent<HTMLCanvasElement>) => {
      event.stopPropagation();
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
          const hit = page.hitTestExactView(x, y);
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
        onToggleMultiSelectAyah(hitAyah);
      } else {
        onSelectSingleAyah(hitAyah);
      }
    },
    [
      tasmeeOverlay,
      onInspectTasmeeFlag,
      resolveAyahAtClientPoint,
      onClearSelection,
      onToggleMultiSelectAyah,
      onSelectSingleAyah,
    ],
  );

  const isLoading = status?.page !== safePage;
  const hasError = status?.kind === "error" && status.page === safePage;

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
        onAssignSingleBookmark={onAssignSingleBookmark}
        onToggleMultiBookmark={onToggleMultiBookmark}
        onOpenBookmarksSidebar={onOpenBookmarksSidebar}
      >
        <canvas
          ref={canvasRef}
          onClick={handleCanvasClick}
          className="block size-full"
          style={{ width, height }}
          aria-label={`صفحة المصحف رقم ${safePage}`}
        />
      </AyahContextMenu>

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
          className="absolute inset-0 flex items-center justify-center bg-mushaf-page p-4 text-center text-[0.8125rem] leading-[1.45] text-destructive"
          role="alert"
        >
          تعذّر تحميل الصفحة رقم {safePage}
        </div>
      )}
    </div>
  );
}
