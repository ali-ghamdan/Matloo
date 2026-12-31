import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { DesktopPageHeader } from "@/components/mushaf/DesktopPageHeader";
import {
  MushafPageCanvas,
  type SilentPeekCanvasOverlay,
} from "@/components/mushaf/MushafPageCanvas";
import { QuranicPageNumber } from "@/components/mushaf/QuranicPageNumber";
import { HEADER_BLOCK_HEIGHT } from "@/lib/page-header-meta";
import type { SelectedAyah } from "@/hooks/useAyahSelection";
import type { TasmeeCanvasOverlay } from "@/hooks/useTasmeeSession";
import type { AudioMushafHighlight } from "@/hooks/useAudioPlayer";
import type { BookmarkWithItems } from "@/lib/ipc";
import type { ResolvedTheme } from "@/lib/display-settings";
import type { TajweedSchemeId } from "@/lib/tajweed-settings";
import {
  clampMushafPage,
  MUSHAF_MAX_PAGE,
  MUSHAF_MIN_PAGE,
} from "@/lib/quran-engine";

export interface HighlightedAyahTarget {
  surah: number;
  ayah: number;
  page: number;
  wordNumber?: number;
  token: number;
}

export interface MushafSinglePageViewProps {
  currentPage: number;
  jumpToken: number;
  pageWidth?: number;
  pageHeight?: number;
  activeMushafId?: string;
  highlightedAyah?: HighlightedAyahTarget | null;
  onHighlightComplete?: (token: number) => void;
  isTajweedEnabled: boolean;
  disabledTajweedFamilies: ReadonlySet<string>;
  onToggleTajweedFamily: (familyId: string) => void;
  isSegmentsEnabled?: boolean;
  disabledSegmentCategories?: ReadonlySet<string>;
  resolvedTheme?: ResolvedTheme;
  tasmeeOverlay?: TasmeeCanvasOverlay | null;
  silentPeek?: SilentPeekCanvasOverlay | null;
  tajweedColorOverrides?: Readonly<Record<string, string>>;
  tajweedScheme?: TajweedSchemeId;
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
  onVisiblePageChange: (page: number) => void;
  onPageJump: (targetPage: number) => void;
  isFocusMode?: boolean;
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
}

const MEDALLION_BLOCK_HEIGHT = 48; // mt-3 (12px) + h-9 (36px)
const PAGE_GAP = 24; // 24px vertical gap between pages (DESIGN.md)
const DESK_PADDING_Y = 24; // py-6
const OVERSCAN_PAGES = 2;

export function MushafSinglePageView({
  currentPage,
  jumpToken,
  pageWidth = 552,
  pageHeight = 880,
  activeMushafId,
  highlightedAyah = null,
  onHighlightComplete,
  isTajweedEnabled,
  disabledTajweedFamilies,
  onToggleTajweedFamily,
  isSegmentsEnabled = false,
  disabledSegmentCategories,
  resolvedTheme = "dark",
  tasmeeOverlay = null,
  silentPeek = null,
  tajweedColorOverrides,
  tajweedScheme = "dar-al-maarifa",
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
  onVisiblePageChange,
  onPageJump,
  isFocusMode = false,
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
}: MushafSinglePageViewProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const pageElementsRef = useRef<Map<number, HTMLElement>>(new Map());
  const ratiosRef = useRef<Map<number, number>>(new Map());
  const programmaticTargetRef = useRef<number | null>(null);
  const programmaticTimerRef = useRef<number | null>(null);
  const lastReportedPageRef = useRef<number>(clampMushafPage(currentPage));

  const [windowCenter, setWindowCenter] = useState<number>(() =>
    clampMushafPage(currentPage),
  );

  const { slotHeight, pageStride, totalStackHeight } = useMemo(() => {
    const computedSlotHeight =
      pageHeight + HEADER_BLOCK_HEIGHT + MEDALLION_BLOCK_HEIGHT;
    const computedPageStride = computedSlotHeight + PAGE_GAP;
    return {
      slotHeight: computedSlotHeight,
      pageStride: computedPageStride,
      totalStackHeight:
        MUSHAF_MAX_PAGE * computedSlotHeight +
        (MUSHAF_MAX_PAGE - 1) * PAGE_GAP,
    };
  }, [pageHeight]);

  const scrollTopForPage = useCallback(
    (page: number): number => (clampMushafPage(page) - 1) * pageStride,
    [pageStride],
  );

  // Scroll immediately to the target page on mount or whenever jumpToken increments.
  useLayoutEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) {
      return;
    }

    const targetPage = clampMushafPage(currentPage);
    lastReportedPageRef.current = targetPage;
    programmaticTargetRef.current = targetPage;

    if (programmaticTimerRef.current !== null) {
      window.clearTimeout(programmaticTimerRef.current);
    }
    programmaticTimerRef.current = window.setTimeout(() => {
      programmaticTargetRef.current = null;
      programmaticTimerRef.current = null;
    }, 200);

    const targetTop = scrollTopForPage(targetPage);
    container.scrollTop = targetTop;

    // Schedule window sync inside rAF so jump works even if scrollTop did not change.
    const frameId = window.requestAnimationFrame(() => {
      setWindowCenter((prev) => (prev === targetPage ? prev : targetPage));
    });

    return () => {
      window.cancelAnimationFrame(frameId);
    };
    // Intentionally keyed only on jumpToken (plus initial mount) so user scrolling
    // updates to `currentPage` do not trigger programmatic scroll-back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jumpToken]);

  useEffect(() => {
    return () => {
      if (programmaticTimerRef.current !== null) {
        window.clearTimeout(programmaticTimerRef.current);
      }
    };
  }, []);

  const handleScroll = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container) {
      return;
    }

    const viewportCenterY =
      container.scrollTop + container.clientHeight / 2 - DESK_PADDING_Y;
    const approxPage = clampMushafPage(
      Math.floor(viewportCenterY / pageStride) + 1,
    );

    setWindowCenter((prev) => (prev === approxPage ? prev : approxPage));
  }, [pageStride]);

  const handleFocusTargetRect = useCallback(
    ({ page, top, bottom }: { page: number; token: number; top: number; bottom: number }) => {
      const container = scrollContainerRef.current;
      if (!container) {
        return;
      }
      const targetCenterY =
        DESK_PADDING_Y +
        (clampMushafPage(page) - 1) * pageStride +
        HEADER_BLOCK_HEIGHT +
        (top + bottom) / 2;
      const desiredScrollTop = Math.max(
        0,
        targetCenterY - container.clientHeight / 2,
      );
      programmaticTargetRef.current = clampMushafPage(page);
      if (programmaticTimerRef.current !== null) {
        window.clearTimeout(programmaticTimerRef.current);
      }
      programmaticTimerRef.current = window.setTimeout(() => {
        programmaticTargetRef.current = null;
        programmaticTimerRef.current = null;
      }, 300);
      container.scrollTo({ top: desiredScrollTop, behavior: "smooth" });
    },
    [pageStride],
  );

  const handleActiveTasmeeWordRect = useCallback(
    ({ page, top, bottom }: { page: number; wordKey: string; top: number; bottom: number }) => {
      const container = scrollContainerRef.current;
      if (!container) {
        return;
      }
      const pageTop =
        DESK_PADDING_Y +
        (clampMushafPage(page) - 1) * pageStride +
        HEADER_BLOCK_HEIGHT;
      const absTop = pageTop + top;
      const absBottom = pageTop + bottom;
      const viewTop = container.scrollTop + 72;
      const viewBottom = container.scrollTop + container.clientHeight - 168;
      if (absTop < viewTop || absBottom > viewBottom) {
        const desiredScrollTop = Math.max(
          0,
          (absTop + absBottom) / 2 - container.clientHeight * 0.4,
        );
        container.scrollTo({ top: desiredScrollTop, behavior: "smooth" });
      }
    },
    [pageStride],
  );

  const windowStart = Math.max(MUSHAF_MIN_PAGE, windowCenter - OVERSCAN_PAGES);
  const windowEnd = Math.min(MUSHAF_MAX_PAGE, windowCenter + OVERSCAN_PAGES);

  const visiblePages: number[] = [];
  for (let p = windowStart; p <= windowEnd; p += 1) {
    visiblePages.push(p);
  }

  const registerPageRef = useCallback(
    (page: number) => (node: HTMLElement | null) => {
      if (node) {
        pageElementsRef.current.set(page, node);
      } else {
        pageElementsRef.current.delete(page);
        ratiosRef.current.delete(page);
      }
    },
    [],
  );

  // Observe mounted virtualized page sections to report the active visible page.
  useEffect(() => {
    const root = scrollContainerRef.current;
    if (!root) {
      return;
    }

    const ratios = ratiosRef.current;
    ratios.clear();

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const rawPage = (entry.target as HTMLElement).dataset.page;
          if (!rawPage) {
            continue;
          }
          const page = Number.parseInt(rawPage, 10);
          if (entry.isIntersecting) {
            ratios.set(page, entry.intersectionRatio);
          } else {
            ratios.delete(page);
          }
        }

        let bestPage: number | null = null;
        let bestRatio = 0;
        for (const [page, ratio] of ratios.entries()) {
          if (ratio > bestRatio) {
            bestRatio = ratio;
            bestPage = page;
          }
        }

        if (bestPage === null) {
          return;
        }

        if (programmaticTargetRef.current !== null) {
          if (bestPage === programmaticTargetRef.current) {
            programmaticTargetRef.current = null;
          }
          return;
        }

        if (bestPage !== lastReportedPageRef.current) {
          lastReportedPageRef.current = bestPage;
          onVisiblePageChange(bestPage);
        }
      },
      {
        root,
        threshold: [0.1, 0.25, 0.5, 0.75, 0.9],
      },
    );

    for (let p = windowStart; p <= windowEnd; p += 1) {
      const el = pageElementsRef.current.get(p);
      if (el) {
        observer.observe(el);
      }
    }

    return () => {
      observer.disconnect();
    };
  }, [windowStart, windowEnd, onVisiblePageChange]);

  return (
    <div
      ref={scrollContainerRef}
      onScroll={handleScroll}
      onClick={onClearSelection}
      className="h-full w-full overflow-x-hidden overflow-y-auto bg-background px-3 py-6"
      aria-label="عرض المصحف بصفحة واحدة"
    >
      <div
        className="relative mx-auto"
        style={{
          width: pageWidth,
          height: totalStackHeight,
        }}
      >
        {visiblePages.map((page) => (
          <section
            key={page}
            ref={registerPageRef(page)}
            data-page={page}
            aria-label={`الصفحة ${page}`}
            className="absolute inset-x-0 flex flex-col items-center"
            style={{
              top: (page - 1) * pageStride,
              height: slotHeight,
            }}
          >
            <DesktopPageHeader
              pageNumber={page}
              width={pageWidth}
              activeMushafId={activeMushafId}
              hidden={isFocusMode}
            />
            <MushafPageCanvas
              pageNumber={page}
              width={pageWidth}
              height={pageHeight}
              resolvedTheme={resolvedTheme}
              highlightedAyahKey={
                highlightedAyah?.page === page
                  ? `${highlightedAyah.surah}:${highlightedAyah.ayah}`
                  : null
              }
              highlightedWordNumber={
                highlightedAyah?.page === page
                  ? (highlightedAyah.wordNumber ?? null)
                  : null
              }
              highlightedAyahToken={
                highlightedAyah?.page === page ? highlightedAyah.token : null
              }
              onHighlightComplete={onHighlightComplete}
              onFocusTargetRect={handleFocusTargetRect}
              onActiveTasmeeWordRect={handleActiveTasmeeWordRect}
              isTajweedEnabled={isTajweedEnabled}
              disabledTajweedFamilies={disabledTajweedFamilies}
              onToggleTajweedFamily={onToggleTajweedFamily}
              tajweedColorOverrides={tajweedColorOverrides}
              tajweedScheme={tajweedScheme}
              isSegmentsEnabled={isSegmentsEnabled}
              disabledSegmentCategories={disabledSegmentCategories}
              tasmeeOverlay={tasmeeOverlay}
              silentPeek={silentPeek}
              onInspectTasmeeFlag={onInspectTasmeeFlag}
              audioOverlay={audioOverlay}
              onPlaySingleAyah={onPlaySingleAyah}
              onPlayFromAyah={onPlayFromAyah}
              onPlaySelectedRange={onPlaySelectedRange}
              onTasmeeFromAyah={onTasmeeFromAyah}
              onTasmeeSelectedRange={onTasmeeSelectedRange}
              bookmarks={bookmarks}
              selectedAyahs={selectedAyahs}
              selectedAyahKeySet={selectedAyahKeySet}
              onSelectSingleAyah={onSelectSingleAyah}
              onSelectRangeToAyah={onSelectRangeToAyah}
              onEnsureContextSelection={onEnsureContextSelection}
              onClearSelection={onClearSelection}
              onCopyAyahs={onCopyAyahs}
              onCopyAyahsAsImage={onCopyAyahsAsImage}
              onAssignSingleBookmark={onAssignSingleBookmark}
              onToggleMultiBookmark={onToggleMultiBookmark}
              onOpenBookmarksSidebar={onOpenBookmarksSidebar}
              onOpenTafsir={onOpenTafsir}
              activeMushafId={activeMushafId}
              onOpenQiraatInspector={onOpenQiraatInspector}
            />
            <QuranicPageNumber pageNumber={page} onPageJump={onPageJump} />
          </section>
        ))}
      </div>
    </div>
  );
}
