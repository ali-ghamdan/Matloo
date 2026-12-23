import { useMemo, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { MobilePageIndicator } from "@/components/mushaf/MobilePageIndicator";
import {
  MushafPageCanvas,
  type SilentPeekCanvasOverlay,
} from "@/components/mushaf/MushafPageCanvas";
import type { HighlightedAyahTarget } from "@/components/mushaf/MushafSinglePageView";
import { QuranicPageNumber } from "@/components/mushaf/QuranicPageNumber";
import type { AudioMushafHighlight } from "@/hooks/useAudioPlayer";
import type { SelectedAyah } from "@/hooks/useAyahSelection";
import type { TasmeeCanvasOverlay } from "@/hooks/useTasmeeSession";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import type { ResolvedTheme } from "@/lib/display-settings";
import type { BookmarkWithItems } from "@/lib/ipc";
import { getMobilePageMeta } from "@/lib/mobile-page-meta";
import {
  clampMushafPage,
  MUSHAF_MAX_PAGE,
  MUSHAF_MIN_PAGE,
} from "@/lib/quran-engine";

const SWIPE_MIN_DISTANCE_PX = 48;
const SWIPE_AXIS_RATIO = 1.4;

export interface MobileMushafViewProps {
  currentPage: number;
  pageWidth: number;
  pageHeight: number;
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
  tajweedNonColorCues?: boolean;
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
  onPageJump: (targetPage: number) => void;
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
  onToggleChrome?: () => void;
}

export function MobileMushafView({
  currentPage,
  pageWidth,
  pageHeight,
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
  tajweedNonColorCues = false,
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
  onPageJump,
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
  onToggleChrome,
}: MobileMushafViewProps) {
  const safePage = clampMushafPage(currentPage);
  const meta = useMemo(() => getMobilePageMeta(safePage), [safePage]);
  const swipeStartRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
  } | null>(null);
  const suppressTapAfterSwipeRef = useRef(false);

  const surahHeaderLabel = useMemo(
    () => meta.surahs.map((s) => s.nameAr).join(" • "),
    [meta.surahs],
  );

  const highlightedOnPage =
    highlightedAyah && highlightedAyah.page === safePage
      ? highlightedAyah
      : null;

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "touch" || !event.isPrimary) {
      return;
    }
    swipeStartRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    };
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start || start.pointerId !== event.pointerId) {
      return;
    }
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (
      Math.abs(dx) < SWIPE_MIN_DISTANCE_PX ||
      Math.abs(dx) < Math.abs(dy) * SWIPE_AXIS_RATIO
    ) {
      return;
    }
    // RTL reading order: swiping right (positive dx) moves forward to the next page;
    // swiping left (negative dx) moves back to the previous page.
    const nextPage = dx > 0 ? safePage + 1 : safePage - 1;
    if (nextPage >= MUSHAF_MIN_PAGE && nextPage <= MUSHAF_MAX_PAGE) {
      suppressTapAfterSwipeRef.current = true;
      window.setTimeout(() => {
        suppressTapAfterSwipeRef.current = false;
      }, 300);
      onPageJump(nextPage);
    }
  };

  const handlePointerCancel = () => {
    swipeStartRef.current = null;
  };

  const handleSurfaceClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!onToggleChrome) {
      return;
    }
    // Only toggle chrome when tapping empty reading frame outside buttons/inputs/canvas.
    if (event.target === event.currentTarget) {
      onToggleChrome();
    }
  };

  return (
    <section
      aria-label={`صفحة المصحف ${toArabicNumbers(safePage)}`}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onClick={handleSurfaceClick}
      className="flex h-full w-full flex-col items-center justify-between bg-background pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] select-none touch-pan-y"
    >
      {/* In-page compact top header: Juz + optional Rub' (start/right) & Surah(s) (end/left) */}
      <div className="flex w-full shrink-0 items-center justify-between gap-2 px-3 pt-1.5 pb-1 text-[0.75rem] leading-tight text-muted-foreground">
        <div className="flex min-w-0 items-center gap-1.5 truncate">
          <span className="font-medium tabular-nums">
            الجزء {toArabicNumbers(meta.juzNumber)}
          </span>
          {meta.rubuStart && (
            <>
              <span aria-hidden="true" className="opacity-45">
                •
              </span>
              <span className="truncate">{meta.rubuStart.quarterLabel}</span>
            </>
          )}
        </div>
        <span className="shrink-0 truncate font-medium text-foreground/85">
          {surahHeaderLabel}
        </span>
      </div>

      {/* Frameless Mushaf leaf fitted to viewport */}
      <div className="flex min-h-0 flex-1 items-center justify-center">
        <MushafPageCanvas
          pageNumber={safePage}
          width={pageWidth}
          height={pageHeight}
          activeMushafId={activeMushafId}
          highlightedAyahKey={
            highlightedOnPage
              ? `${highlightedOnPage.surah}:${highlightedOnPage.ayah}`
              : null
          }
          highlightedWordNumber={highlightedOnPage?.wordNumber ?? null}
          highlightedAyahToken={highlightedOnPage?.token ?? null}
          onHighlightComplete={onHighlightComplete}
          isTajweedEnabled={isTajweedEnabled}
          disabledTajweedFamilies={disabledTajweedFamilies}
          onToggleTajweedFamily={onToggleTajweedFamily}
          tajweedColorOverrides={tajweedColorOverrides}
          tajweedNonColorCues={tajweedNonColorCues}
          isSegmentsEnabled={isSegmentsEnabled}
          disabledSegmentCategories={disabledSegmentCategories}
          resolvedTheme={resolvedTheme}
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
          forceRangeSelection={forceRangeSelection}
          onEnsureContextSelection={onEnsureContextSelection}
          onClearSelection={onClearSelection}
          onCopyAyahs={onCopyAyahs}
          onCopyAyahsAsImage={onCopyAyahsAsImage}
          onAssignSingleBookmark={onAssignSingleBookmark}
          onToggleMultiBookmark={onToggleMultiBookmark}
          onOpenBookmarksSidebar={onOpenBookmarksSidebar}
          onOpenTafsir={onOpenTafsir}
          onOpenQiraatInspector={onOpenQiraatInspector}
          onMobileLongPressAyah={onMobileLongPressAyah}
          frameless
          inlinePaddingPx={2}
          onCanvasTap={() => {
            if (suppressTapAfterSwipeRef.current) {
              suppressTapAfterSwipeRef.current = false;
              return;
            }
            onToggleChrome?.();
          }}
        />
      </div>

      {/* In-page compact bottom footer: centered page number + fixed end open-book side icon */}
      <div className="relative flex w-full shrink-0 items-center justify-center px-3 pt-0.5 pb-1">
        <QuranicPageNumber
          pageNumber={safePage}
          onPageJump={onPageJump}
          className="mt-0"
        />
        <MobilePageIndicator
          pageNumber={safePage}
          side={meta.side}
          className="absolute end-3"
        />
      </div>
    </section>
  );
}
