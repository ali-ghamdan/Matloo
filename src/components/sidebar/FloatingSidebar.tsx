import { XIcon } from "lucide-react";
import type { AyahTeleportTarget } from "@/components/search/HizbRubuTab";
import { SidebarBookmarksTab } from "@/components/sidebar/SidebarBookmarksTab";
import { SidebarIndexTab } from "@/components/sidebar/SidebarIndexTab";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { BookmarkType, BookmarkWithItems } from "@/lib/ipc";
import type { ReadingMode } from "@/hooks/useReadingMode";
import { cn } from "@/lib/utils";

export type SidebarTab = "index" | "bookmarks";

export interface FloatingSidebarProps {
  open: boolean;
  activeTab: SidebarTab;
  readingMode: ReadingMode;
  currentPage: number;
  bookmarks: BookmarkWithItems[];
  isLoadingBookmarks: boolean;
  bookmarksError: string | null;
  onClose: () => void;
  onTabChange: (tab: SidebarTab) => void;
  onJumpToAyah: (target: AyahTeleportTarget) => void;
  onPlaySurah?: (surah: number, ayahCount: number) => void;
  onCreateBookmark: (input: {
    name: string;
    bookmarkType: BookmarkType;
    color: string;
  }) => Promise<BookmarkWithItems>;
  onUpdateBookmark: (input: {
    id: number;
    name?: string;
    color?: string;
  }) => Promise<BookmarkWithItems>;
  onDeleteBookmark: (id: number) => Promise<void>;
}

export function FloatingSidebar({
  open,
  activeTab,
  readingMode,
  currentPage,
  bookmarks,
  isLoadingBookmarks,
  bookmarksError,
  onClose,
  onTabChange,
  onJumpToAyah,
  onPlaySurah,
  onCreateBookmark,
  onUpdateBookmark,
  onDeleteBookmark,
}: FloatingSidebarProps) {
  return (
    <aside
      aria-label="القائمة الجانبية"
      aria-hidden={!open}
      inert={!open}
      className={cn(
        "absolute inset-y-0 start-0 z-20 flex w-[300px] flex-col border-e border-sidebar-border bg-sidebar text-sidebar-foreground shadow-xl",
        "transition-[transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
        open
          ? "translate-x-0 opacity-100"
          : "pointer-events-none translate-x-full opacity-0",
      )}
    >
      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          if (value === "index" || value === "bookmarks") {
            onTabChange(value);
          }
        }}
        className="flex min-h-0 flex-1 flex-col gap-3 pt-3"
      >
        <div className="flex shrink-0 items-center gap-2 px-4">
          <TabsList className="grid flex-1 grid-cols-2">
            <TabsTrigger value="index">الفهرس</TabsTrigger>
            <TabsTrigger value="bookmarks">الفواصل</TabsTrigger>
          </TabsList>

          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            aria-label="إغلاق القائمة الجانبية"
            className="shrink-0 text-muted-foreground hover:text-foreground"
          >
            <XIcon />
          </Button>
        </div>

        <TabsContent
          value="index"
          className="flex min-h-0 flex-1 flex-col data-[hidden]:hidden"
        >
          <SidebarIndexTab
            isOpen={open && activeTab === "index"}
            readingMode={readingMode}
            currentPage={currentPage}
            onJumpToAyah={onJumpToAyah}
            onPlaySurah={onPlaySurah}
          />
        </TabsContent>

        <TabsContent
          value="bookmarks"
          className="flex min-h-0 flex-1 flex-col data-[hidden]:hidden"
        >
          <SidebarBookmarksTab
            bookmarks={bookmarks}
            isLoading={isLoadingBookmarks}
            error={bookmarksError}
            onJumpToAyah={onJumpToAyah}
            onCreateBookmark={onCreateBookmark}
            onUpdateBookmark={onUpdateBookmark}
            onDeleteBookmark={onDeleteBookmark}
          />
        </TabsContent>
      </Tabs>
    </aside>
  );
}
