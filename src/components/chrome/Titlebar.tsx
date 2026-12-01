import { useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  BookmarkIcon,
  CopyIcon,
  MinusIcon,
  PanelRightIcon,
  SearchIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export interface TitlebarProps {
  isSidebarOpen: boolean;
  isBookmarksActive: boolean;
  onToggleSidebar: () => void;
  onOpenBookmarks: () => void;
  searchQuery?: string;
  onSearchQueryChange?: (value: string) => void;
  onSearchFocus?: () => void;
}

export function Titlebar({
  isSidebarOpen,
  isBookmarksActive,
  onToggleSidebar,
  onOpenBookmarks,
  searchQuery = "",
  onSearchQueryChange,
  onSearchFocus,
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
      </div>

      {/* Center: Search trigger input (Popover panel attached in Phase 5) */}
      <div
        data-tauri-drag-region
        className="flex min-w-0 flex-1 items-center justify-center"
      >
        <div className="relative w-full max-w-md">
          <SearchIcon
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 start-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            value={searchQuery}
            onChange={(event) => onSearchQueryChange?.(event.target.value)}
            onFocus={onSearchFocus}
            placeholder="ابحث في القرآن أو الأحزاب..."
            aria-label="ابحث في القرآن أو الأحزاب"
            className="h-7 bg-background/70 ps-8 pe-3 text-[0.8125rem] leading-[1.45] placeholder:text-muted-foreground"
          />
        </div>
      </div>

      {/* Left corner (End in RTL): Quick Bookmark trigger */}
      <div className="flex shrink-0 items-center gap-1">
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
