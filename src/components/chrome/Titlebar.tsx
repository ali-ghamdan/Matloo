import { useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  AlertTriangleIcon,
  BookmarkIcon,
  CopyIcon,
  FolderDownIcon,
  InfoIcon,
  LayersIcon,
  Loader2Icon,
  MicIcon,
  MinusIcon,
  PanelRightIcon,
  RadioIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import { CenterSearchPopover } from "@/components/search/CenterSearchPopover";
import type { AyahTeleportTarget } from "@/components/search/HizbRubuTab";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { VerseSearchResult } from "@/lib/quran-search";
import { cn } from "@/lib/utils";

export interface InstalledMushafOption {
  id: string;
  nameAr: string;
}

const MANAGE_RESOURCES_VALUE = "__manage_resources__";

export interface TitlebarProps {
  isSidebarOpen: boolean;
  isBookmarksActive: boolean;
  isTasmeeActive?: boolean;
  isRadioActive?: boolean;
  isRadioLoading?: boolean;
  radioReciterName?: string | null;
  isTajweedEnabled?: boolean;
  isTajweedDisabled?: boolean;
  isTasmeeDisabled?: boolean;
  isSegmentsEnabled?: boolean;
  activeMushafId: string;
  installedMushafs: readonly InstalledMushafOption[];
  hasAvailableUpdate?: boolean;
  onToggleSidebar: () => void;
  onOpenBookmarks: () => void;
  onOpenTasmee: () => void;
  onToggleRadio: () => void;
  onToggleTajweed: () => void;
  onToggleSegments?: () => void;
  onSelectMushaf: (mushafId: string) => void;
  onOpenResources: () => void;
  onOpenAbout: () => void;
  searchQuery?: string;
  onSearchQueryChange?: (value: string) => void;
  onSelectSearchVerse: (result: VerseSearchResult) => void;
  onJumpToAyah: (target: AyahTeleportTarget) => void;
}

export function Titlebar({
  isSidebarOpen,
  isBookmarksActive,
  isTasmeeActive = false,
  isRadioActive = false,
  isRadioLoading = false,
  radioReciterName = null,
  isTajweedEnabled = false,
  isTajweedDisabled = false,
  isTasmeeDisabled = false,
  isSegmentsEnabled = false,
  activeMushafId,
  installedMushafs,
  hasAvailableUpdate = false,
  onToggleSidebar,
  onOpenBookmarks,
  onOpenTasmee,
  onToggleRadio,
  onToggleTajweed,
  onToggleSegments,
  onSelectMushaf,
  onOpenResources,
  onOpenAbout,
  searchQuery = "",
  onSearchQueryChange,
  onSelectSearchVerse,
  onJumpToAyah,
}: TitlebarProps) {
  const [isMaximized, setIsMaximized] = useState(false);
  const activeMushafLabel =
    installedMushafs.find((mushaf) => mushaf.id === activeMushafId)?.nameAr ??
    "حفص عن عاصم";
  const isNonHafsTajweed = !isTajweedDisabled && activeMushafId !== "hafs";

  useEffect(() => {
    if (!isTauri()) {
      return;
    }

    const appWindow = getCurrentWindow();
    let active = true;
    let unlistenResize: (() => void) | undefined;

    const syncMaximized = () => {
      appWindow
        .isMaximized()
        .then((maximized) => {
          if (active) {
            setIsMaximized(maximized);
          }
        })
        .catch(() => {
          // Ignore window state query errors outside desktop runtime.
        });
    };

    syncMaximized();
    appWindow
      .onResized(() => {
        syncMaximized();
      })
      .then((unlisten) => {
        if (active) {
          unlistenResize = unlisten;
        } else {
          unlisten();
        }
      })
      .catch(() => {
        // Ignore listener registration errors outside desktop runtime.
      });

    return () => {
      active = false;
      unlistenResize?.();
    };
  }, []);

  const handleMinimize = () => {
    if (!isTauri()) return;
    getCurrentWindow().minimize().catch(() => {});
  };

  const handleToggleMaximize = () => {
    if (!isTauri()) return;
    const appWindow = getCurrentWindow();
    appWindow
      .toggleMaximize()
      .then(() => appWindow.isMaximized())
      .then((maximized) => setIsMaximized(maximized))
      .catch(() => {});
  };

  const handleClose = () => {
    if (!isTauri()) return;
    getCurrentWindow().close().catch(() => {});
  };

  return (
    <header
      data-tauri-drag-region
      className="flex h-10 shrink-0 select-none items-center justify-between gap-4 border-b border-border bg-sidebar px-2 text-foreground"
    >
      {/* Right corner (Start in RTL): OS window controls + sidebar toggle */}
      <div className="flex shrink-0 items-center gap-3">
        <div
          className="flex items-center gap-1"
          role="group"
          aria-label="أزرار التحكم في النافذة"
        >
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={handleClose}
                  aria-label="إغلاق النافذة"
                  className="text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                />
              }
            >
              <XIcon />
            </TooltipTrigger>
            <TooltipContent side="bottom">إغلاق</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={handleToggleMaximize}
                  aria-label={isMaximized ? "استعادة حجم النافذة" : "تكبير النافذة"}
                  className="text-muted-foreground hover:text-foreground"
                />
              }
            >
              {isMaximized ? <CopyIcon /> : <SquareIcon />}
            </TooltipTrigger>
            <TooltipContent side="bottom">
              {isMaximized ? "استعادة" : "تكبير"}
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={handleMinimize}
                  aria-label="تصغير النافذة"
                  className="text-muted-foreground hover:text-foreground"
                />
              }
            >
              <MinusIcon />
            </TooltipTrigger>
            <TooltipContent side="bottom">تصغير</TooltipContent>
          </Tooltip>
        </div>

        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={onToggleSidebar}
                aria-label="إظهار أو إخفاء القائمة الجانبية"
                aria-pressed={isSidebarOpen}
                className={cn(
                  "text-muted-foreground hover:text-foreground",
                  isSidebarOpen && "bg-accent text-accent-foreground",
                )}
              />
            }
          >
            <PanelRightIcon />
          </TooltipTrigger>
          <TooltipContent side="bottom">
            <span>الفهرس والفواصل</span>
            <Kbd dir="ltr" className="[unicode-bidi:isolate]">
              Ctrl+B
            </Kbd>
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={onOpenResources}
                aria-label="إدارة الموارد"
                className="text-muted-foreground hover:text-foreground"
              />
            }
          >
            <FolderDownIcon />
          </TooltipTrigger>
          <TooltipContent side="bottom">إدارة الموارد</TooltipContent>
        </Tooltip>

        <Select
          value={activeMushafId}
          onValueChange={(value) => {
            if (!value) return;
            if (value === MANAGE_RESOURCES_VALUE) {
              onOpenResources();
              return;
            }
            if (value !== activeMushafId) {
              onSelectMushaf(value);
            }
          }}
        >
          <SelectTrigger
            size="sm"
            aria-label="اختيار الرواية"
            className="h-7 max-w-[190px] border-border/70 bg-background/50 text-xs text-foreground"
          >
            <SelectValue placeholder="حفص عن عاصم">
              {activeMushafLabel}
            </SelectValue>
          </SelectTrigger>
          <SelectContent dir="rtl" align="start">
            <SelectGroup>
              {installedMushafs.map((mushaf) => (
                <SelectItem key={mushaf.id} value={mushaf.id}>
                  {mushaf.nameAr}
                </SelectItem>
              ))}
            </SelectGroup>
            <SelectSeparator />
            <SelectGroup>
              <SelectItem
                value={MANAGE_RESOURCES_VALUE}
                className="text-primary"
              >
                تحميل روايات أخرى...
              </SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>

      {/* Center: Search input with floating Verses & Hizb/Rub' Popover */}
      <div
        data-tauri-drag-region
        className="flex min-w-0 flex-1 items-center justify-center"
      >
        <CenterSearchPopover
          query={searchQuery}
          onQueryChange={(value) => onSearchQueryChange?.(value)}
          onSelectVerse={onSelectSearchVerse}
          onJumpToAyah={onJumpToAyah}
        />
      </div>

      {/* Left corner (End in RTL): About, Tajweed, Tasmee' & Quick Bookmark triggers */}
      <div className="flex shrink-0 items-center gap-1">


        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onToggleTajweed}
                disabled={isTajweedDisabled}
                aria-label={
                  isNonHafsTajweed ? "تلوين التجويد (تجريبي)" : "تلوين التجويد"
                }
                aria-pressed={isTajweedEnabled && !isTajweedDisabled}
                className={cn(
                  "h-7 px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground",
                  isTajweedEnabled &&
                    !isTajweedDisabled &&
                    "bg-primary/20 text-primary hover:bg-primary/25 hover:text-primary",
                )}
              />
            }
          >
            {isNonHafsTajweed && (
              <AlertTriangleIcon
                aria-hidden="true"
                className="size-3.5 text-bookmark-multi"
              />
            )}
            <span>تجويد</span>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            {isTajweedDisabled
              ? "تلوين التجويد متاح لمصحف حفص فقط حالياً"
              : activeMushafId === "hafs"
                ? "إظهار أو إخفاء ألوان التجويد"
                : "إظهار أو إخفاء مواضع الخلاف والأحكام (تجريبي)"}
          </TooltipContent>
        </Tooltip>


        {onToggleSegments && (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={onToggleSegments}
                  aria-label="التظليل الموضوعي للآيات"
                  aria-pressed={isSegmentsEnabled}
                  className={cn(
                    "h-7 gap-1 px-2 text-xs font-medium text-muted-foreground hover:text-foreground",
                    isSegmentsEnabled &&
                      "bg-primary/20 text-primary hover:bg-primary/25 hover:text-primary",
                  )}
                />
              }
            >
              <LayersIcon aria-hidden="true" className="size-3.5" />
              <span>الموضوعات</span>
            </TooltipTrigger>
            <TooltipContent side="bottom">إظهار أو إخفاء التظليل الموضوعي للآيات</TooltipContent>
          </Tooltip>
        )}

        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onToggleRadio}
                disabled={isRadioLoading}
                aria-label={
                  isRadioLoading
                    ? "جارٍ تشغيل إذاعة ٢٤/٧"
                    : isRadioActive && radioReciterName
                      ? `إيقاف إذاعة ٢٤/٧ — ${radioReciterName}`
                      : "تشغيل إذاعة ٢٤/٧"
                }
                aria-pressed={isRadioActive}
                className={cn(
                  "h-7 gap-1.5 px-2 text-xs font-medium text-muted-foreground hover:text-foreground",
                  isRadioActive &&
                    "bg-primary/20 text-primary hover:bg-primary/25 hover:text-primary",
                )}
              />
            }
          >
            {isRadioLoading ? (
              <Loader2Icon aria-hidden="true" className="size-3.5 animate-spin" />
            ) : (
              <RadioIcon aria-hidden="true" className="size-3.5" />
            )}
            {isRadioActive && radioReciterName ? (
              <span>{radioReciterName}</span>
            ) : null}
          </TooltipTrigger>
          <TooltipContent side="bottom">
            {isRadioLoading
              ? "جارٍ تحضير التلاوة..."
              : isRadioActive && radioReciterName
                ? `إيقاف إذاعة ٢٤/٧ — ${radioReciterName}`
                : "إذاعة ٢٤/٧ — تلاوات عشوائية متواصلة"}
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={onOpenTasmee}
                disabled={isTasmeeDisabled}
                aria-label="التسميع الذكي المحلي"
                aria-pressed={isTasmeeActive}
                className={cn(
                  "text-muted-foreground hover:text-foreground",
                  isTasmeeActive && "bg-primary/20 text-primary",
                )}
              />
            }
          >
            <MicIcon />
          </TooltipTrigger>
          <TooltipContent side="bottom">
            {isTasmeeDisabled
              ? "التسميع الذكي متاح للمصحف الافتراضي فقط حالياً"
              : "التسميع الذكي"}
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={onOpenBookmarks}
                aria-label="فتح الفواصل"
                aria-pressed={isSidebarOpen && isBookmarksActive}
                className={cn(
                  "text-muted-foreground hover:text-foreground",
                  isSidebarOpen &&
                    isBookmarksActive &&
                    "bg-accent text-accent-foreground",
                )}
              />
            }
          >
            <BookmarkIcon />
          </TooltipTrigger>
          <TooltipContent side="bottom">الفواصل</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={onOpenAbout}
                aria-label={
                  hasAvailableUpdate
                    ? "حول متلو — يتوفر تحديث جديد"
                    : "حول متلو"
                }
                className="relative text-muted-foreground hover:text-foreground"
              />
            }
          >
            <InfoIcon />
            {hasAvailableUpdate && (
              <span
                aria-hidden="true"
                className="absolute end-1.5 top-1.5 size-2 rounded-full bg-primary ring-2 ring-sidebar"
              />
            )}
          </TooltipTrigger>
          <TooltipContent side="bottom">
            {hasAvailableUpdate
              ? "حول متلو (يتوفر تحديث جديد)"
              : "حول متلو"}
          </TooltipContent>
        </Tooltip>
      </div>
    </header>
  );
}
