import { useEffect, useRef, useState } from "react";
import {
  FolderDownIcon,
  InfoIcon,
  LayersIcon,
  ListIcon,
  Loader2Icon,
  MicIcon,
  PanelRightIcon,
  RadioIcon,
  SearchIcon,
  SettingsIcon,
  Volume2Icon,
  XIcon,
} from "lucide-react";
import { CenterSearchPopover } from "@/components/search/CenterSearchPopover";
import type { AyahTeleportTarget } from "@/components/search/HizbRubuTab";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SURAHS } from "@/data/quran-metadata";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import { useAndroidBackHandler } from "@/lib/androidBack";
import type { VerseSearchResult } from "@/lib/quran-search";
import { cn } from "@/lib/utils";

export interface MobileChromeProps {
  activePageSurah: number;
  currentPage: number;
  isSidebarOpen: boolean;
  isSegmentsEnabled: boolean;
  onOpenIndex: () => void;
  onToggleSegments: () => void;
  onOpenReciterPicker: () => void;
  isRadioActive: boolean;
  isRadioLoading: boolean;
  onToggleRadio: () => void;
  onOpenResources: () => void;
  onOpenAbout: () => void;
  onOpenTasmee: () => void;
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  onSelectSearchVerse: (result: VerseSearchResult) => void;
  onJumpToAyah: (target: AyahTeleportTarget) => void;
}

const NAV_BUTTON_CLASS =
  "flex flex-1 flex-col items-center justify-center gap-1 text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

export function MobileChrome({
  activePageSurah,
  currentPage,
  isSidebarOpen,
  isSegmentsEnabled,
  onOpenIndex,
  onToggleSegments,
  onOpenReciterPicker,
  isRadioActive,
  isRadioLoading,
  onToggleRadio,
  onOpenResources,
  onOpenAbout,
  onOpenTasmee,
  searchQuery,
  onSearchQueryChange,
  onSelectSearchVerse,
  onJumpToAyah,
}: MobileChromeProps) {
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const searchRowRef = useRef<HTMLDivElement | null>(null);

  useAndroidBackHandler(isSettingsOpen, () => {
    setIsSettingsOpen(false);
    return true;
  });
  useAndroidBackHandler(isSearchOpen, () => {
    setIsSearchOpen(false);
    return true;
  });

  const surahName =
    SURAHS.find((surah) => surah.number === activePageSurah)?.nameAr ??
    `سورة ${toArabicNumbers(activePageSurah)}`;

  useEffect(() => {
    if (!isSearchOpen) {
      return;
    }
    searchRowRef.current?.querySelector<HTMLInputElement>("input")?.focus();
  }, [isSearchOpen]);

  const openSettingsDestination = (action: () => void) => () => {
    setIsSettingsOpen(false);
    action();
  };

  return (
    <>
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border bg-sidebar px-2 text-foreground">
        <div className="flex min-w-0 items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onOpenIndex}
            aria-label="فتح الفهرس"
            aria-pressed={isSidebarOpen}
            className={cn(
              "shrink-0 text-muted-foreground hover:text-foreground",
              isSidebarOpen && "bg-accent text-accent-foreground",
            )}
          >
            <PanelRightIcon />
          </Button>
          <div className="flex min-w-0 flex-col">
            <span className="truncate text-sm leading-tight font-medium">
              {surahName}
            </span>
            <span className="text-xs leading-tight text-muted-foreground">
              الصفحة {toArabicNumbers(currentPage)}
            </span>
          </div>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={() => setIsSearchOpen((open) => !open)}
          aria-label={isSearchOpen ? "إغلاق البحث" : "فتح البحث"}
          aria-expanded={isSearchOpen}
          className="shrink-0 text-muted-foreground hover:text-foreground"
        >
          {isSearchOpen ? <XIcon /> : <SearchIcon />}
        </Button>
      </header>

      {isSearchOpen && (
        <div
          ref={searchRowRef}
          className="shrink-0 border-b border-border bg-sidebar px-3 py-2"
        >
          <CenterSearchPopover
            query={searchQuery}
            onQueryChange={onSearchQueryChange}
            onSelectVerse={onSelectSearchVerse}
            onJumpToAyah={onJumpToAyah}
          />
        </div>
      )}

      <nav
        aria-label="التنقل السفلي"
        className="fixed inset-x-0 bottom-0 z-40 flex h-14 border-t border-border bg-sidebar text-foreground"
      >
        <button
          type="button"
          onClick={onOpenIndex}
          aria-label="الفهرس"
          className={NAV_BUTTON_CLASS}
        >
          <ListIcon aria-hidden="true" className="size-5" />
          <span className="text-[0.6875rem] leading-none">الفهرس</span>
        </button>
        <button
          type="button"
          onClick={() => setIsSearchOpen(true)}
          aria-label="البحث"
          aria-pressed={isSearchOpen}
          className={cn(
            NAV_BUTTON_CLASS,
            isSearchOpen && "text-primary hover:text-primary",
          )}
        >
          <SearchIcon aria-hidden="true" className="size-5" />
          <span className="text-[0.6875rem] leading-none">البحث</span>
        </button>
        <button
          type="button"
          onClick={onToggleSegments}
          aria-label="الفواصل — التظليل الموضوعي"
          aria-pressed={isSegmentsEnabled}
          className={cn(
            NAV_BUTTON_CLASS,
            isSegmentsEnabled && "text-primary hover:text-primary",
          )}
        >
          <LayersIcon aria-hidden="true" className="size-5" />
          <span className="text-[0.6875rem] leading-none">الفواصل</span>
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
        <button
          type="button"
          onClick={() => setIsSettingsOpen(true)}
          aria-label="الإعدادات"
          aria-expanded={isSettingsOpen}
          className={NAV_BUTTON_CLASS}
        >
          <SettingsIcon aria-hidden="true" className="size-5" />
          <span className="text-[0.6875rem] leading-none">الإعدادات</span>
        </button>
      </nav>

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
