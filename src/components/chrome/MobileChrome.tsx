import { useRef, useState } from "react";
import {
  BookmarkIcon,
  FolderDownIcon,
  InfoIcon,
  ListIcon,
  Loader2Icon,
  MicIcon,
  RadioIcon,
  SearchIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
  Volume2Icon,
} from "lucide-react";
import { MobileFastSettingsDialog } from "@/components/chrome/MobileFastSettingsDialog";
import { MobileIndexDialog } from "@/components/chrome/MobileIndexDialog";
import type { AyahTeleportTarget } from "@/components/search/HizbRubuTab";
import { MobileSearchDialog } from "@/components/search/MobileSearchDialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAndroidBackHandler } from "@/lib/androidBack";
import type { ThemePreference } from "@/lib/display-settings";
import type { VerseSearchResult } from "@/lib/quran-search";
import { cn } from "@/lib/utils";

export interface MobileChromeProps {
  visible: boolean;
  currentPage: number;
  isSidebarOpen: boolean;
  isTasmeeActive: boolean;
  isTajweedEnabled: boolean;
  isTajweedDisabled: boolean;
  onToggleTajweed: () => void;
  isSegmentsEnabled: boolean;
  onToggleSegments: () => void;
  themePreference: ThemePreference;
  onSelectTheme: (theme: ThemePreference) => void;
  onOpenBookmarks: () => void;
  onOpenReciterPicker: () => void;
  onPlaySurah?: (surah: number, ayahCount: number) => void;
  isRadioActive: boolean;
  isRadioLoading: boolean;
  onToggleRadio: () => void;
  onOpenResources: () => void;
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
  isSidebarOpen,
  isTasmeeActive,
  isTajweedEnabled,
  isTajweedDisabled,
  onToggleTajweed,
  isSegmentsEnabled,
  onToggleSegments,
  themePreference,
  onSelectTheme,
  onOpenBookmarks,
  onOpenReciterPicker,
  onPlaySurah,
  isRadioActive,
  isRadioLoading,
  onToggleRadio,
  onOpenResources,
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

  const openSettingsDestination = (action: () => void) => () => {
    setIsSettingsOpen(false);
    action();
  };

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

  return (
    <>
      <header
        aria-label="الشريط العلوي"
        aria-hidden={!visible}
        inert={!visible}
        className={cn(
          "fixed inset-x-0 top-0 z-30 flex items-center justify-between border-b border-border/80 bg-sidebar/95 px-2 pt-[env(safe-area-inset-top)] text-foreground backdrop-blur-sm",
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

        <div className="flex items-center gap-1">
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
          onClick={onOpenBookmarks}
          aria-label="الفواصل"
          aria-pressed={isSidebarOpen}
          className={cn(
            NAV_BUTTON_CLASS,
            isSidebarOpen && "text-primary",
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
        onPlaySurah={onPlaySurah}
      />

      <Dialog open={isSettingsOpen} onOpenChange={setIsSettingsOpen}>
        <DialogContent dir="rtl" className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>الإعدادات</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Button
              type="button"
              variant={isRadioActive ? "default" : "outline"}
              className="h-11 justify-start gap-2 ps-3"
              disabled={isRadioLoading}
              onClick={onToggleRadio}
              aria-label={
                isRadioLoading
                  ? "جارٍ تشغيل إذاعة ٢٤/٧"
                  : isRadioActive
                    ? "إيقاف إذاعة ٢٤/٧"
                    : "تشغيل إذاعة ٢٤/٧"
              }
              aria-pressed={isRadioActive}
            >
              {isRadioLoading ? (
                <Loader2Icon aria-hidden="true" className="animate-spin" />
              ) : (
                <RadioIcon aria-hidden="true" />
              )}
              <span className="flex-1 text-start">إذاعة ٢٤/٧</span>
              <span className="text-xs opacity-80">
                {isRadioLoading
                  ? "جارٍ التشغيل…"
                  : isRadioActive
                    ? "تعمل الآن"
                    : "اضغط للتشغيل"}
              </span>
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-10 justify-start gap-2 ps-3"
              onClick={openSettingsDestination(onOpenResources)}
            >
              <FolderDownIcon aria-hidden="true" />
              إدارة المصاحف والموارد
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-10 justify-start gap-2 ps-3"
              onClick={openSettingsDestination(onOpenTasmee)}
            >
              <MicIcon aria-hidden="true" />
              التسميع الذكي
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-10 justify-start gap-2 ps-3"
              onClick={openSettingsDestination(onOpenAbout)}
            >
              <InfoIcon aria-hidden="true" />
              حول متلو
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
