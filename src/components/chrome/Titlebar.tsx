import { useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  BookmarkIcon,
  BookOpenTextIcon,
  CopyIcon,
  FolderDownIcon,
  MicIcon,
  MinusIcon,
  PanelRightIcon,
  RefreshCwIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import { CenterSearchPopover } from "@/components/search/CenterSearchPopover";
import type { AyahTeleportTarget } from "@/components/search/HizbRubuTab";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { VerseSearchResult } from "@/lib/quran-search";
import { cn } from "@/lib/utils";

export interface TitlebarProps {
  isSidebarOpen: boolean;
  isBookmarksActive: boolean;
  isTasmeeActive?: boolean;
  isTajweedEnabled?: boolean;
  isTafsirOpen?: boolean;
  isTasmeeDisabled?: boolean;
  onToggleSidebar: () => void;
  onOpenBookmarks: () => void;
  onOpenTasmee: () => void;
  onToggleTajweed: () => void;
  onToggleTafsir: () => void;
  onOpenResources: () => void;
  onOpenUpdater: () => void;
  searchQuery?: string;
  onSearchQueryChange?: (value: string) => void;
  onSelectSearchVerse: (result: VerseSearchResult) => void;
  onJumpToAyah: (target: AyahTeleportTarget) => void;
}

export function Titlebar({
  isSidebarOpen,
  isBookmarksActive,
  isTasmeeActive = false,
  isTajweedEnabled = false,
  isTafsirOpen = false,
  isTasmeeDisabled = false,
  onToggleSidebar,
  onOpenBookmarks,
  onOpenTasmee,
  onToggleTajweed,
  onToggleTafsir,
  onOpenResources,
  onOpenUpdater,
  searchQuery = "",
  onSearchQueryChange,
  onSelectSearchVerse,
  onJumpToAyah,
}: TitlebarProps) {
  const [isMaximized, setIsMaximized] = useState(false);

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

        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={onOpenUpdater}
                aria-label="التحقق من التحديثات"
                className="text-muted-foreground hover:text-foreground"
              />
            }
          >
            <RefreshCwIcon />
          </TooltipTrigger>
          <TooltipContent side="bottom">التحقق من التحديثات</TooltipContent>
        </Tooltip>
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

      {/* Left corner (End in RTL): Tajweed, Tasmee' & Quick Bookmark triggers */}
      <div className="flex shrink-0 items-center gap-1">
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onToggleTajweed}
                aria-label="تلوين التجويد"
                aria-pressed={isTajweedEnabled}
                className={cn(
                  "h-7 px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground",
                  isTajweedEnabled &&
                    "bg-primary/20 text-primary hover:bg-primary/25 hover:text-primary",
                )}
              />
            }
          >
            تجويد
          </TooltipTrigger>
          <TooltipContent side="bottom">إظهار أو إخفاء ألوان التجويد</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={onToggleTafsir}
                aria-label="التفسير"
                aria-pressed={isTafsirOpen}
                className={cn(
                  "text-muted-foreground hover:text-foreground",
                  isTafsirOpen && "bg-primary/20 text-primary",
                )}
              />
            }
          >
            <BookOpenTextIcon />
          </TooltipTrigger>
          <TooltipContent side="bottom">التفسير</TooltipContent>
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
      </div>
    </header>
  );
}
