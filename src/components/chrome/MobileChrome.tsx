import { useRef, useState } from "react";
import {
  BookmarkIcon,
  ListIcon,
  MicIcon,
  SearchIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
  Volume2Icon,
} from "lucide-react";
import { MobileFastSettingsDialog } from "@/components/chrome/MobileFastSettingsDialog";
import { MobileIndexDialog } from "@/components/chrome/MobileIndexDialog";
import { MobileSegmentsDialog } from "@/components/chrome/MobileSegmentsDialog";
import { MobileSettingsDialog } from "@/components/chrome/MobileSettingsDialog";
import type { InstalledMushafOption } from "@/components/chrome/Titlebar";
import type { ResourceTab } from "@/components/resources/ResourcesDialog";
import type { AyahTeleportTarget } from "@/components/search/HizbRubuTab";
import { MobileSearchDialog } from "@/components/search/MobileSearchDialog";
import { Button } from "@/components/ui/button";
import { useAndroidBackHandler } from "@/lib/androidBack";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import type { ThemePreference } from "@/lib/display-settings";
import { getMobilePageMeta } from "@/lib/mobile-page-meta";
import type { VerseSearchResult } from "@/lib/quran-search";
import { cn } from "@/lib/utils";

export interface MobileChromeProps {
  visible: boolean;
  currentPage: number;
  isBookmarksOpen: boolean;
  isTasmeeActive: boolean;
  isTajweedEnabled: boolean;
  isTajweedDisabled: boolean;
  onToggleTajweed: () => void;
  onOpenTajweedSettings: () => void;
  isSegmentsEnabled: boolean;
  onToggleSegments: () => void;
  disabledSegmentCategories: ReadonlySet<string>;
  onToggleSegmentCategory: (categoryId: string) => void;
  themePreference: ThemePreference;
  onSelectTheme: (theme: ThemePreference) => void;
  uiZoom: number;
  onStepUiZoom: (direction: 1 | -1) => void;
  onResetUiZoom: () => void;
  installedMushafs?: readonly InstalledMushafOption[];
  activeMushafId?: string;
  onSelectMushaf?: (mushafId: string) => void;
  onToggleBookmarks: () => void;
  onOpenReciterPicker: () => void;
  onOpenResourcesTab: (tab: ResourceTab) => void;
  onOpenTasmeeSetup: (tab?: "setup" | "history") => void;
  onOpenAbout: () => void;
  onOpenTasmee: () => void;
  onQuickStartFreeTasmee?: () => void;
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  onSelectSearchVerse: (result: VerseSearchResult) => void;
  onJumpToAyah: (target: AyahTeleportTarget) => void;
}

const NAV_BUTTON_CLASS =
  "flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-muted-foreground outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none";

const TASMEE_LONG_PRESS_MS = 450;

export function MobileChrome({
  visible,
  currentPage,
  isBookmarksOpen,
  isTasmeeActive,
  isTajweedEnabled,
  isTajweedDisabled,
  onToggleTajweed,
  onOpenTajweedSettings,
  isSegmentsEnabled,
  onToggleSegments,
  disabledSegmentCategories,
  onToggleSegmentCategory,
  themePreference,
  onSelectTheme,
  uiZoom,
  onStepUiZoom,
  onResetUiZoom,
  installedMushafs,
  activeMushafId,
  onSelectMushaf,
  onToggleBookmarks,
  onOpenReciterPicker,
  onOpenResourcesTab,
  onOpenTasmeeSetup,
  onOpenAbout,
  onOpenTasmee,
  onQuickStartFreeTasmee,
  searchQuery,
  onSearchQueryChange,
  onSelectSearchVerse,
  onJumpToAyah,
}: MobileChromeProps) {
  const [isFastSettingsOpen, setIsFastSettingsOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isIndexOpen, setIsIndexOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isSegmentsDialogOpen, setIsSegmentsDialogOpen] = useState(false);

  const tasmeeHoldTimerRef = useRef<number | null>(null);
  const tasmeeLongPressedRef = useRef(false);

  useAndroidBackHandler(isFastSettingsOpen, () => {
    setIsFastSettingsOpen(false);
    return true;
  });
  useAndroidBackHandler(isSettingsOpen, () => {
    setIsSettingsOpen(false);
    return true;
  });
  useAndroidBackHandler(isSearchOpen, () => {
    setIsSearchOpen(false);
    return true;
  });
  useAndroidBackHandler(isIndexOpen, () => {
    setIsIndexOpen(false);
    return true;
  });
  useAndroidBackHandler(isSegmentsDialogOpen, () => {
    setIsSegmentsDialogOpen(false);
    return true;
  });

  const clearTasmeeHold = () => {
    if (tasmeeHoldTimerRef.current !== null) {
      window.clearTimeout(tasmeeHoldTimerRef.current);
      tasmeeHoldTimerRef.current = null;
    }
  };

  const handleTasmeePointerDown = () => {
    tasmeeLongPressedRef.current = false;
    if (isTasmeeActive || !onQuickStartFreeTasmee) {
      return;
    }
    clearTasmeeHold();
    tasmeeHoldTimerRef.current = window.setTimeout(() => {
      tasmeeHoldTimerRef.current = null;
      tasmeeLongPressedRef.current = true;
      navigator.vibrate?.(18);
      onQuickStartFreeTasmee();
    }, TASMEE_LONG_PRESS_MS);
  };

  const handleTasmeeClick = () => {
    if (tasmeeLongPressedRef.current) {
      tasmeeLongPressedRef.current = false;
      return;
    }
    onOpenTasmee();
  };

  const pageMeta = getMobilePageMeta(currentPage);
  const surahLabel = pageMeta.surahs[0]?.nameAr ?? `صفحة ${toArabicNumbers(pageMeta.page)}`;
  const juzLabel = `ج ${toArabicNumbers(pageMeta.juzNumber)}`;
  const pageLabel = `ص ${toArabicNumbers(pageMeta.page)}`;
  const contextChipText = `${surahLabel} • ${juzLabel} • ${pageLabel}`;

  return (
    <>
      <header
        aria-label="الشريط العلوي"
        aria-hidden={!visible}
        inert={!visible}
        className={cn(
          "fixed inset-x-0 top-0 z-30 flex items-center justify-between gap-1 border-b border-border/80 bg-sidebar/95 px-2 pt-[env(safe-area-inset-top)] text-foreground backdrop-blur-sm",
          "transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
          visible
            ? "translate-y-0 opacity-100"
            : "pointer-events-none -translate-y-full opacity-0",
        )}
      >
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={() => setIsFastSettingsOpen(true)}
          aria-label="إعدادات سريعة"
          aria-expanded={isFastSettingsOpen}
          className="size-11 shrink-0 text-muted-foreground hover:text-foreground"
        >
          <SlidersHorizontalIcon aria-hidden="true" className="size-5" />
        </Button>

        <button
          type="button"
          onClick={() => setIsIndexOpen(true)}
          aria-label={`التنقل السريع: ${surahLabel}، الجزء ${toArabicNumbers(pageMeta.juzNumber)}، صفحة ${toArabicNumbers(pageMeta.page)}`}
          aria-expanded={isIndexOpen}
          className="flex h-11 min-w-0 flex-1 items-center justify-center rounded-lg px-2 text-xs font-medium text-foreground outline-none transition-colors hover:bg-accent/70 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none"
        >
          <span className="max-w-full truncate whitespace-nowrap tabular-nums">
            {contextChipText}
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => setIsSearchOpen(true)}
            aria-label="فتح البحث"
            aria-expanded={isSearchOpen}
            className="size-11 shrink-0 text-muted-foreground hover:text-foreground"
          >
            <SearchIcon aria-hidden="true" className="size-5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => setIsSettingsOpen(true)}
            aria-label="الإعدادات"
            aria-expanded={isSettingsOpen}
            className="size-11 shrink-0 text-muted-foreground hover:text-foreground"
          >
            <SettingsIcon aria-hidden="true" className="size-5" />
          </Button>
        </div>
      </header>

      <nav
        aria-label="التنقل السفلي"
        aria-hidden={!visible}
        inert={!visible}
        className={cn(
          "fixed inset-x-0 bottom-0 z-30 flex border-t border-border/80 bg-sidebar/95 pb-[env(safe-area-inset-bottom)] text-foreground backdrop-blur-sm",
          "transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
          visible
            ? "translate-y-0 opacity-100"
            : "pointer-events-none translate-y-full opacity-0",
        )}
      >
        <button
          type="button"
          onPointerDown={handleTasmeePointerDown}
          onPointerUp={clearTasmeeHold}
          onPointerCancel={clearTasmeeHold}
          onPointerLeave={clearTasmeeHold}
          onClick={handleTasmeeClick}
          aria-label="التسميع"
          aria-pressed={isTasmeeActive}
          className={cn(
            NAV_BUTTON_CLASS,
            isTasmeeActive && "text-primary",
          )}
        >
          <MicIcon aria-hidden="true" className="size-5" />
          <span className="text-[0.6875rem] leading-none">التسميع</span>
        </button>

        <button
          type="button"
          onClick={onToggleBookmarks}
          aria-label="الفواصل"
          aria-pressed={isBookmarksOpen}
          className={cn(
            NAV_BUTTON_CLASS,
            isBookmarksOpen && "text-primary",
          )}
        >
          <BookmarkIcon aria-hidden="true" className="size-5" />
          <span className="text-[0.6875rem] leading-none">الفواصل</span>
        </button>

        <button
          type="button"
          onClick={() => setIsIndexOpen(true)}
          aria-label="الفهرس"
          aria-expanded={isIndexOpen}
          className={cn(
            NAV_BUTTON_CLASS,
            isIndexOpen && "text-primary",
          )}
        >
          <ListIcon aria-hidden="true" className="size-5" />
          <span className="text-[0.6875rem] leading-none">الفهرس</span>
        </button>

        <button
          type="button"
          onClick={onOpenReciterPicker}
          aria-label="الصوت"
          className={NAV_BUTTON_CLASS}
        >
          <Volume2Icon aria-hidden="true" className="size-5" />
          <span className="text-[0.6875rem] leading-none">الصوت</span>
        </button>
      </nav>

      <MobileFastSettingsDialog
        open={isFastSettingsOpen}
        onOpenChange={setIsFastSettingsOpen}
        isTajweedEnabled={isTajweedEnabled}
        isTajweedDisabled={isTajweedDisabled}
        onToggleTajweed={onToggleTajweed}
        isSegmentsEnabled={isSegmentsEnabled}
        onToggleSegments={onToggleSegments}
        themePreference={themePreference}
        onSelectTheme={onSelectTheme}
        uiZoom={uiZoom}
        onStepUiZoom={onStepUiZoom}
        onResetUiZoom={onResetUiZoom}
        installedMushafs={installedMushafs}
        activeMushafId={activeMushafId}
        onSelectMushaf={onSelectMushaf}
      />

      <MobileSearchDialog
        open={isSearchOpen}
        onOpenChange={setIsSearchOpen}
        query={searchQuery}
        onQueryChange={onSearchQueryChange}
        onSelectVerse={onSelectSearchVerse}
        onJumpToAyah={onJumpToAyah}
      />

      <MobileIndexDialog
        open={isIndexOpen}
        onOpenChange={setIsIndexOpen}
        currentPage={currentPage}
        onJumpToAyah={onJumpToAyah}
      />

      <MobileSettingsDialog
        open={isSettingsOpen}
        onOpenChange={setIsSettingsOpen}
        isTajweedEnabled={isTajweedEnabled}
        isTajweedDisabled={isTajweedDisabled}
        onOpenTajweedSettings={onOpenTajweedSettings}
        isSegmentsEnabled={isSegmentsEnabled}
        onOpenSegmentsManager={() => setIsSegmentsDialogOpen(true)}
        onOpenResourcesTab={onOpenResourcesTab}
        onOpenTasmeeSetup={onOpenTasmeeSetup}
        onOpenAbout={onOpenAbout}
      />

      <MobileSegmentsDialog
        open={isSegmentsDialogOpen}
        onOpenChange={setIsSegmentsDialogOpen}
        isSegmentsEnabled={isSegmentsEnabled}
        disabledSegmentCategories={disabledSegmentCategories}
        onToggleSegments={onToggleSegments}
        onToggleSegmentCategory={onToggleSegmentCategory}
      />
    </>
  );
}
