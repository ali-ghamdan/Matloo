import { useCallback, useEffect, useRef, useState } from "react";
import { Titlebar } from "@/components/chrome/Titlebar";
import {
  MushafSinglePageView,
  type HighlightedAyahTarget,
} from "@/components/mushaf/MushafSinglePageView";
import { MushafSpreadView } from "@/components/mushaf/MushafSpreadView";
import {
  FloatingSidebar,
  type SidebarTab,
} from "@/components/sidebar/FloatingSidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useBookmarks } from "@/hooks/useBookmarks";
import { useReadingMode } from "@/hooks/useReadingMode";
import {
  getLastPage,
  setLastPage,
  type VerseSearchResult,
} from "@/lib/ipc";
import { clampMushafPage, MUSHAF_MIN_PAGE } from "@/lib/quran-engine";

const SAVE_DEBOUNCE_MS = 200;

function App() {
  const { mode, spreadPageWidth, spreadPageHeight } = useReadingMode();
  const [currentPage, setCurrentPage] = useState<number>(MUSHAF_MIN_PAGE);
  const [isHydrated, setIsHydrated] = useState<boolean>(false);
  const [jumpToken, setJumpToken] = useState<number>(0);
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(false);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>("index");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [highlightedAyah, setHighlightedAyah] =
    useState<HighlightedAyahTarget | null>(null);
  const {
    bookmarks,
    isLoading: isLoadingBookmarks,
    error: bookmarksError,
    createBookmark,
    updateBookmark,
    deleteBookmark,
  } = useBookmarks();
  const lastPersistedPageRef = useRef<number | null>(null);

  // Restore last viewed page from SQLite on mount; default to Page 1 on first run.
  useEffect(() => {
    let cancelled = false;

    getLastPage()
      .then((savedPage) => {
        if (cancelled) {
          return;
        }
        const safePage = clampMushafPage(savedPage);
        lastPersistedPageRef.current = safePage;
        setCurrentPage(safePage);
        setJumpToken((token) => token + 1);
        setIsHydrated(true);
      })
      .catch(() => {
        if (cancelled) {
          return;
        }
        lastPersistedPageRef.current = MUSHAF_MIN_PAGE;
        setCurrentPage(MUSHAF_MIN_PAGE);
        setIsHydrated(true);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Persist last_page to SQLite whenever currentPage changes after hydration.
  useEffect(() => {
    if (!isHydrated) {
      return;
    }
    if (lastPersistedPageRef.current === currentPage) {
      return;
    }

    const timerId = window.setTimeout(() => {
      lastPersistedPageRef.current = currentPage;
      setLastPage(currentPage).catch(() => {
        // Ignore persistence errors when running outside Tauri runtime.
      });
    }, SAVE_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timerId);
    };
  }, [currentPage, isHydrated]);

  // Wire Ctrl/Cmd+B to toggle the floating sidebar.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === "b"
      ) {
        event.preventDefault();
        setIsSidebarOpen((open) => !open);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const handleVisiblePageChange = useCallback((page: number) => {
    setCurrentPage(clampMushafPage(page));
  }, []);

  const handlePageJump = useCallback((targetPage: number) => {
    const safePage = clampMushafPage(targetPage);
    setCurrentPage(safePage);
    setHighlightedAyah(null);
    setJumpToken((token) => token + 1);
  }, []);

  const handleSelectSearchVerse = useCallback((result: VerseSearchResult) => {
    const safePage = clampMushafPage(result.page);
    setCurrentPage(safePage);
    setHighlightedAyah({
      surah: result.surah,
      ayah: result.ayah,
      page: safePage,
    });
    setJumpToken((token) => token + 1);
  }, []);

  const handleToggleSidebar = useCallback(() => {
    setIsSidebarOpen((open) => !open);
  }, []);

  const handleCloseSidebar = useCallback(() => {
    setIsSidebarOpen(false);
  }, []);

  const handleOpenBookmarks = useCallback(() => {
    setSidebarTab("bookmarks");
    setIsSidebarOpen(true);
  }, []);

  return (
    <TooltipProvider delay={300}>
      <div className="flex h-svh flex-col overflow-hidden bg-background text-foreground">
        <Titlebar
          isSidebarOpen={isSidebarOpen}
          isBookmarksActive={sidebarTab === "bookmarks"}
          onToggleSidebar={handleToggleSidebar}
          onOpenBookmarks={handleOpenBookmarks}
          searchQuery={searchQuery}
          onSearchQueryChange={setSearchQuery}
          onSelectSearchVerse={handleSelectSearchVerse}
          onJumpToPage={handlePageJump}
        />

        <main className="relative min-h-0 flex-1 overflow-hidden bg-background text-foreground">
          <FloatingSidebar
            open={isSidebarOpen}
            activeTab={sidebarTab}
            currentPage={currentPage}
            bookmarks={bookmarks}
            isLoadingBookmarks={isLoadingBookmarks}
            bookmarksError={bookmarksError}
            onClose={handleCloseSidebar}
            onTabChange={setSidebarTab}
            onJumpToPage={handlePageJump}
            onCreateBookmark={createBookmark}
            onUpdateBookmark={updateBookmark}
            onDeleteBookmark={deleteBookmark}
          />

          {!isHydrated ? (
            <div
              className="flex h-full items-center justify-center text-[0.8125rem] leading-[1.45] text-muted-foreground"
              role="status"
              aria-live="polite"
            >
              جارٍ فتح المصحف...
            </div>
          ) : mode === "spread" ? (
            <MushafSpreadView
              currentPage={currentPage}
              pageWidth={spreadPageWidth}
              pageHeight={spreadPageHeight}
              highlightedAyah={highlightedAyah}
              onPageChange={handlePageJump}
            />
          ) : (
            <MushafSinglePageView
              currentPage={currentPage}
              jumpToken={jumpToken}
              highlightedAyah={highlightedAyah}
              onVisiblePageChange={handleVisiblePageChange}
              onPageJump={handlePageJump}
            />
          )}
        </main>
      </div>
    </TooltipProvider>
  );
}

export default App;
