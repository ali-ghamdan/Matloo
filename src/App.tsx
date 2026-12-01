import { useCallback, useEffect, useRef, useState } from "react";
import { MushafSinglePageView } from "@/components/mushaf/MushafSinglePageView";
import { MushafSpreadView } from "@/components/mushaf/MushafSpreadView";
import { useReadingMode } from "@/hooks/useReadingMode";
import { getLastPage, setLastPage } from "@/lib/ipc";
import { clampMushafPage, MUSHAF_MIN_PAGE } from "@/lib/quran-engine";

const SAVE_DEBOUNCE_MS = 200;

function App() {
  const { mode, spreadPageWidth, spreadPageHeight } = useReadingMode();
  const [currentPage, setCurrentPage] = useState<number>(MUSHAF_MIN_PAGE);
  const [isHydrated, setIsHydrated] = useState<boolean>(false);
  const [jumpToken, setJumpToken] = useState<number>(0);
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

  const handleVisiblePageChange = useCallback((page: number) => {
    setCurrentPage(clampMushafPage(page));
  }, []);

  const handlePageJump = useCallback((targetPage: number) => {
    const safePage = clampMushafPage(targetPage);
    setCurrentPage(safePage);
    setJumpToken((token) => token + 1);
  }, []);

  if (!isHydrated) {
    return (
      <main
        className="flex min-h-svh items-center justify-center bg-background text-[0.8125rem] leading-[1.45] text-muted-foreground"
        role="status"
        aria-live="polite"
      >
        جارٍ فتح المصحف...
      </main>
    );
  }

  return (
    <main className="min-h-svh bg-background text-foreground">
      {mode === "spread" ? (
        <MushafSpreadView
          currentPage={currentPage}
          pageWidth={spreadPageWidth}
          pageHeight={spreadPageHeight}
          onPageChange={handlePageJump}
        />
      ) : (
        <MushafSinglePageView
          currentPage={currentPage}
          jumpToken={jumpToken}
          onVisiblePageChange={handleVisiblePageChange}
          onPageJump={handlePageJump}
        />
      )}
    </main>
  );
}

export default App;
