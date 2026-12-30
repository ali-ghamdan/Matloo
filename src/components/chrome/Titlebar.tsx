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
  Maximize2Icon,
  MicIcon,
  Minimize2Icon,
  MinusIcon,
  MonitorIcon,
  MoreVerticalIcon,
  MoonIcon,
  PaletteIcon,
  PanelRightIcon,
  RadioIcon,
  RotateCcwIcon,
  Settings2Icon,
  SlidersHorizontalIcon,
  SquareIcon,
  SunIcon,
  XIcon,
} from "lucide-react";
import { CenterSearchPopover } from "@/components/search/CenterSearchPopover";
import type { AyahTeleportTarget } from "@/components/search/HizbRubuTab";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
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
import { toArabicNumbers } from "@/lib/arabic-numbers";
import {
  UI_ZOOM_MAX,
  UI_ZOOM_MIN,
  UI_ZOOM_STEP,
  type ThemePreference,
} from "@/lib/display-settings";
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
  onOpenTajweedSettings?: () => void;
  onToggleSegments?: () => void;
  onSelectMushaf: (mushafId: string) => void;
  onOpenResources: () => void;
  onOpenAbout: () => void;
  searchQuery?: string;
  onSearchQueryChange?: (value: string) => void;
  onSelectSearchVerse: (result: VerseSearchResult) => void;
  onJumpToAyah: (target: AyahTeleportTarget) => void;
  themePreference: ThemePreference;
  uiZoom: number;
  isFocusMode: boolean;
  onSelectTheme: (theme: ThemePreference) => void;
  onChangeUiZoom: (zoom: number) => void;
  onResetUiZoom: () => void;
  onToggleFocusMode: () => void;
  className?: string;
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
  onOpenTajweedSettings,
  onToggleSegments,
  onSelectMushaf,
  onOpenResources,
  onOpenAbout,
  searchQuery = "",
  onSearchQueryChange,
  onSelectSearchVerse,
  onJumpToAyah,
  themePreference,
  uiZoom,
  isFocusMode,
  onSelectTheme,
  onChangeUiZoom,
  onResetUiZoom,
  onToggleFocusMode,
  className,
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
      className={cn(
        "flex h-10 shrink-0 select-none items-center justify-between gap-2 border-b border-border bg-sidebar px-2 text-foreground sm:gap-3",
        className,
      )}
    >
      {/* Right corner (Start in RTL): OS window controls + sidebar toggle */}
      <div className="flex shrink-0 items-center gap-2">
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
              <XIcon aria-hidden="true" />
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
                  className="text-muted-foreground hover:bg-accent/60 hover:text-foreground active:bg-accent/80"
                />
              }
            >
              {isMaximized ? <CopyIcon aria-hidden="true" /> : <SquareIcon aria-hidden="true" />}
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
                  className="text-muted-foreground hover:bg-accent/60 hover:text-foreground active:bg-accent/80"
                />
              }
            >
              <MinusIcon aria-hidden="true" />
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
            <PanelRightIcon aria-hidden="true" />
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
            <FolderDownIcon aria-hidden="true" />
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
            className="h-7 max-w-[190px] cursor-pointer truncate border-border/70 bg-background/50 text-xs text-foreground"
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
        <Popover>
          <Tooltip>
            <TooltipTrigger
              render={
                <PopoverTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label="المظهر والتكبير ووضع التركيز"
                      className="text-muted-foreground hover:text-foreground"
                    />
                  }
                />
              }
            >
              <SlidersHorizontalIcon aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent side="bottom">المظهر والتكبير ووضع التركيز</TooltipContent>
          </Tooltip>
          <PopoverContent dir="rtl" align="end" side="bottom" className="w-72 p-3">
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-foreground">المظهر</span>
                <div className="grid grid-cols-5 gap-1" role="group" aria-label="المظهر">
                  {(
                    [
                      { value: "system", label: "النظام", Icon: MonitorIcon },
                      { value: "dark", label: "داكن", Icon: MoonIcon },
                      { value: "oled", label: "أسود", Icon: SquareIcon },
                      { value: "light", label: "فاتح", Icon: SunIcon },
                      { value: "sepia", label: "ورقي", Icon: PaletteIcon },
                    ] as const
                  ).map(({ value, label, Icon }) => (
                    <Button
                      key={value}
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => onSelectTheme(value)}
                      aria-pressed={themePreference === value}
                      className={cn(
                        "h-8 flex-col gap-0.5 px-1 text-[0.7rem] text-muted-foreground hover:text-foreground",
                        themePreference === value &&
                          "bg-primary/20 text-primary hover:bg-primary/25 hover:text-primary",
                      )}
                    >
                      <Icon aria-hidden="true" className="size-3.5" />
                      <span>{label}</span>
                    </Button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-foreground">تكبير الواجهة</span>
                  <span className="flex items-center gap-1">
                    <span className="text-[0.75rem] tabular-nums text-muted-foreground">
                      {toArabicNumbers(Math.round(uiZoom * 100))}%
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      onClick={onResetUiZoom}
                      aria-label="إعادة تكبير الواجهة إلى ١٠٠٪"
                      className="text-muted-foreground hover:text-foreground"
                    >
                      <RotateCcwIcon aria-hidden="true" />
                    </Button>
                  </span>
                </div>
                <input
                  type="range"
                  min={UI_ZOOM_MIN}
                  max={UI_ZOOM_MAX}
                  step={UI_ZOOM_STEP}
                  value={uiZoom}
                  onChange={(event) => onChangeUiZoom(Number(event.target.value))}
                  aria-label="تكبير الواجهة"
                  className="w-full cursor-pointer rounded-sm accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                <span className="flex items-center gap-1 text-[0.6875rem] text-muted-foreground">
                  <Kbd dir="ltr" className="[unicode-bidi:isolate]">Ctrl+0</Kbd>
                  <span>للمقاس الافتراضي،</span>
                  <Kbd dir="ltr" className="[unicode-bidi:isolate]">Ctrl+/-</Kbd>
                  <span>للتكبير والتصغير</span>
                </span>
              </div>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onToggleFocusMode}
                aria-pressed={isFocusMode}
                className={cn(
                  "w-full justify-between gap-2 text-xs",
                  isFocusMode && "border-primary/50 bg-primary/15 text-primary hover:bg-primary/20 hover:text-primary",
                )}
              >
                <span className="flex items-center gap-1.5">
                  {isFocusMode ? (
                    <Minimize2Icon aria-hidden="true" className="size-3.5" />
                  ) : (
                    <Maximize2Icon aria-hidden="true" className="size-3.5" />
                  )}
                  {isFocusMode ? "إنهاء وضع التركيز" : "تفعيل وضع التركيز"}
                </span>
                <Kbd dir="ltr" className="[unicode-bidi:isolate]">F11 / F</Kbd>
              </Button>
            </div>
          </PopoverContent>
        </Popover>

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

        {onOpenTajweedSettings && (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={onOpenTajweedSettings}
                  disabled={isTajweedDisabled}
                  aria-label="إدارة أحكام التجويد"
                  className="hidden text-muted-foreground hover:text-foreground lg:inline-flex"
                />
              }
            >
              <Settings2Icon aria-hidden="true" className="size-3.5" />
            </TooltipTrigger>
            <TooltipContent side="bottom">إدارة أحكام التجويد</TooltipContent>
          </Tooltip>
        )}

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
                    "hidden h-7 gap-1 px-2 text-xs font-medium text-muted-foreground hover:text-foreground lg:inline-flex",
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
            <MicIcon aria-hidden="true" />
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
            <BookmarkIcon aria-hidden="true" />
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
                className="relative hidden text-muted-foreground hover:text-foreground lg:inline-flex"
              />
            }
          >
            <InfoIcon aria-hidden="true" />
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

        <div className="lg:hidden">
          <Popover>
            <PopoverTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={
                    hasAvailableUpdate
                      ? "المزيد — يتوفر تحديث جديد"
                      : "المزيد"
                  }
                  className="relative text-muted-foreground hover:text-foreground"
                />
              }
            >
              <MoreVerticalIcon aria-hidden="true" className="size-4" />
              {hasAvailableUpdate && (
                <span
                  aria-hidden="true"
                  className="absolute end-1.5 top-1.5 size-2 rounded-full bg-primary ring-2 ring-sidebar"
                />
              )}
            </PopoverTrigger>
            <PopoverContent
              dir="rtl"
              align="end"
              side="bottom"
              className="flex w-56 flex-col gap-1 p-1.5"
            >
              {onOpenTajweedSettings && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={onOpenTajweedSettings}
                  disabled={isTajweedDisabled}
                  className="h-8 w-full justify-start gap-2 px-2 text-xs"
                >
                  <Settings2Icon aria-hidden="true" className="size-3.5" />
                  <span>إدارة أحكام التجويد</span>
                </Button>
              )}
              {onToggleSegments && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={onToggleSegments}
                  aria-pressed={isSegmentsEnabled}
                  className={cn(
                    "h-8 w-full justify-start gap-2 px-2 text-xs",
                    isSegmentsEnabled && "bg-primary/20 text-primary",
                  )}
                >
                  <LayersIcon aria-hidden="true" className="size-3.5" />
                  <span>التظليل الموضوعي</span>
                  <span className="ms-auto text-[0.6875rem] text-muted-foreground">
                    {isSegmentsEnabled ? "مفعّل" : "متوقف"}
                  </span>
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onOpenAbout}
                className="relative h-8 w-full justify-start gap-2 px-2 text-xs"
              >
                <InfoIcon aria-hidden="true" className="size-3.5" />
                <span>
                  {hasAvailableUpdate
                    ? "حول متلو (يتوفر تحديث)"
                    : "حول متلو"}
                </span>
              </Button>
            </PopoverContent>
          </Popover>
        </div>
      </div>
    </header>
  );
}
