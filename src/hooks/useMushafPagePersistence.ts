import { useEffect, useRef, useState } from "react";
import {
  getActiveMushaf,
  getLastPage,
  getSegmentsEnabled,
  setLastPage,
} from "@/lib/ipc";
import {
  clampMushafPage,
  MUSHAF_MIN_PAGE,
  setEngineActiveMushaf,
} from "@/lib/quran-engine";
import { SAVE_DEBOUNCE_MS } from "@/lib/app-shell";

export function useMushafPagePersistence(options: {
  onHydrated: () => void;
}) {
  const { onHydrated } = options;
  const [currentPage, setCurrentPage] = useState<number>(MUSHAF_MIN_PAGE);
  const [activeMushafId, setActiveMushafId] = useState<string>("hafs");
  const [isSegmentsEnabled, setIsSegmentsEnabled] = useState<boolean>(false);
  const [isHydrated, setIsHydrated] = useState<boolean>(false);
  const [jumpToken, setJumpToken] = useState<number>(0);
  const lastPersistedPageRef = useRef<number | null>(null);

  // Restore last viewed page from SQLite on mount; default to Page 1 on first run.
  useEffect(() => {
    let cancelled = false;

    Promise.all([
      getLastPage().catch(() => MUSHAF_MIN_PAGE),
      getActiveMushaf().catch(() => "hafs"),
      getSegmentsEnabled().catch(() => false),
    ])
      .then(([savedPage, savedMushaf, savedSegmentsEnabled]) => {
        if (cancelled) {
          return;
        }
        setEngineActiveMushaf(savedMushaf);
        setActiveMushafId(savedMushaf);
        setIsSegmentsEnabled(savedSegmentsEnabled);
        const safePage = clampMushafPage(savedPage);
        lastPersistedPageRef.current = safePage;
        setCurrentPage(safePage);
        setJumpToken((token) => token + 1);
        setIsHydrated(true);
        void onHydrated();
      })
      .catch(() => {
        if (cancelled) {
          return;
        }
        lastPersistedPageRef.current = MUSHAF_MIN_PAGE;
        setCurrentPage(MUSHAF_MIN_PAGE);
        setIsHydrated(true);
        void onHydrated();
      });

    return () => {
      cancelled = true;
    };
  }, [onHydrated]);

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

  return {
    currentPage,
    setCurrentPage,
    activeMushafId,
    setActiveMushafId,
    isSegmentsEnabled,
    setIsSegmentsEnabled,
    isHydrated,
    setIsHydrated,
    jumpToken,
    setJumpToken,
  };
}
