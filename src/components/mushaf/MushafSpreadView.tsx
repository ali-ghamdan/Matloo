import { useEffect } from "react";
import { DesktopPageHeader } from "@/components/mushaf/DesktopPageHeader";
import {
  MushafPageCanvas,
  type SilentPeekCanvasOverlay,
} from "@/components/mushaf/MushafPageCanvas";
import type { HighlightedAyahTarget } from "@/components/mushaf/MushafSinglePageView";
import { QuranicPageNumber } from "@/components/mushaf/QuranicPageNumber";
import type { SelectedAyah } from "@/hooks/useAyahSelection";
import { getSpreadPages } from "@/hooks/useReadingMode";
import type { TasmeeCanvasOverlay } from "@/hooks/useTasmeeSession";
import type { AudioMushafHighlight } from "@/hooks/useAudioPlayer";
import type { BookmarkWithItems } from "@/lib/ipc";
import { MUSHAF_MAX_PAGE, MUSHAF_MIN_PAGE } from "@/lib/quran-engine";
import type { ResolvedTheme } from "@/lib/display-settings";
import type { TajweedSchemeId } from "@/lib/tajweed-settings";

export interface MushafSpreadViewProps {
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
  onPageChange: (targetPage: number) => void;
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

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tagName = target.tagName;
  return (
    tagName === "INPUT" ||
    tagName === "TEXTAREA" ||
    tagName === "SELECT" ||
    target.isContentEditable
  );
}

export function MushafSpreadView({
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
  onPageChange,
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
}: MushafSpreadViewProps) {
  const { rightPage, leftPage } = getSpreadPages(currentPage);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        isEditableTarget(event.target)
      ) {
        return;
      }

      if (event.key === "ArrowLeft") {
        event.preventDefault();
        const nextRightPage = rightPage + 2;
        if (nextRightPage <= MUSHAF_MAX_PAGE) {
          onPageChange(nextRightPage);
        }
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        const prevRightPage = rightPage - 2;
        if (prevRightPage >= MUSHAF_MIN_PAGE) {
          onPageChange(prevRightPage);
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [rightPage, onPageChange]);

  return (
    <div
      onClick={onClearSelection}
      className="flex h-full w-full flex-col items-center justify-center gap-3 overflow-auto bg-background px-8 py-4"
      aria-label={`عرض المصحف بصفحتين: الصفحة ${rightPage} والصفحة ${leftPage}`}
    >
      <div className="flex items-start justify-center">
      <div className="flex items-start justify-center">
        {/* Odd page — right side (start in RTL) */}
        <section
          aria-label={`الصفحة ${rightPage}`}
          className="flex flex-col items-center"
        >
          <DesktopPageHeader
            pageNumber={rightPage}
            width={pageWidth}
            activeMushafId={activeMushafId}
            hidden={isFocusMode}
          />
          <div className="relative">
            <MushafPageCanvas
              pageNumber={rightPage}
              width={pageWidth}
              height={pageHeight}
              highlightedAyahKey={
                highlightedAyah?.page === rightPage
                  ? `${highlightedAyah.surah}:${highlightedAyah.ayah}`
                  : null
              }
              highlightedWordNumber={
                highlightedAyah?.page === rightPage
                  ? (highlightedAyah.wordNumber ?? null)
                  : null
              }
              highlightedAyahToken={
                highlightedAyah?.page === rightPage ? highlightedAyah.token : null
              }
              onHighlightComplete={onHighlightComplete}
              isTajweedEnabled={isTajweedEnabled}
              disabledTajweedFamilies={disabledTajweedFamilies}
              onToggleTajweedFamily={onToggleTajweedFamily}
              tajweedColorOverrides={tajweedColorOverrides}
              tajweedScheme={tajweedScheme}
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
              className="rounded-e-none shadow-none ring-1 ring-border/70"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 end-0 w-4 bg-gradient-to-l from-transparent to-background/30"
            />
          </div>
          <QuranicPageNumber pageNumber={rightPage} onPageJump={onPageChange} />
        </section>

        {/* Subtle central spine seam */}
        <div
          aria-hidden="true"
          className="mt-8 w-px shrink-0 bg-gradient-to-b from-border/30 via-border to-border/30"
          style={{ height: pageHeight }}
        />

        {/* Even page — left side (end in RTL) */}
        <section
          aria-label={`الصفحة ${leftPage}`}
          className="flex flex-col items-center"
        >
          <DesktopPageHeader
            pageNumber={leftPage}
            width={pageWidth}
            activeMushafId={activeMushafId}
            hidden={isFocusMode}
          />
          <div className="relative">
            <MushafPageCanvas
              pageNumber={leftPage}
              width={pageWidth}
              height={pageHeight}
              highlightedAyahKey={
                highlightedAyah?.page === leftPage
                  ? `${highlightedAyah.surah}:${highlightedAyah.ayah}`
                  : null
              }
              highlightedWordNumber={
                highlightedAyah?.page === leftPage
                  ? (highlightedAyah.wordNumber ?? null)
                  : null
              }
              highlightedAyahToken={
                highlightedAyah?.page === leftPage ? highlightedAyah.token : null
              }
              onHighlightComplete={onHighlightComplete}
              isTajweedEnabled={isTajweedEnabled}
              disabledTajweedFamilies={disabledTajweedFamilies}
              onToggleTajweedFamily={onToggleTajweedFamily}
              tajweedColorOverrides={tajweedColorOverrides}
              tajweedScheme={tajweedScheme}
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
              className="rounded-s-none shadow-none ring-1 ring-border/70"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 start-0 w-4 bg-gradient-to-r from-transparent to-background/30"
            />
          </div>
          <QuranicPageNumber pageNumber={leftPage} onPageJump={onPageChange} />
        </section>
      </div>
      </div>
    </div>
  );
}
