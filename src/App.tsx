import { useCallback, useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { XIcon } from "lucide-react";
import {
  Titlebar,
  type InstalledMushafOption,
} from "@/components/chrome/Titlebar";
import { CopyAsImageDialog } from "@/components/mushaf/CopyAsImageDialog";
import {
  MushafSinglePageView,
  type HighlightedAyahTarget,
} from "@/components/mushaf/MushafSinglePageView";
import { MushafSpreadView } from "@/components/mushaf/MushafSpreadView";
import {
  QiraatInspectorDialog,
  type QiraatInspectorAyahTarget,
} from "@/components/mushaf/QiraatInspectorDialog";
import type { AyahTeleportTarget } from "@/components/search/HizbRubuTab";
import {
  FloatingSidebar,
  type SidebarTab,
} from "@/components/sidebar/FloatingSidebar";
import { ResourcesDialog, type ResourceTab } from "@/components/resources/ResourcesDialog";
import { TafsirDialog, type TafsirAyahTarget } from "@/components/tafsir/TafsirDialog";
import { AboutDialog } from "@/components/updater/AboutDialog";
import { TasmeeHudBar } from "@/components/tasmee/TasmeeHudBar";
import { TasmeeModelDialog } from "@/components/tasmee/TasmeeModelDialog";
import { TasmeeSetupDialog } from "@/components/tasmee/TasmeeSetupDialog";
import { TasmeeSummaryDialog } from "@/components/tasmee/TasmeeSummaryDialog";
import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  compareAyahs,
  useAyahSelection,
  type SelectedAyah,
} from "@/hooks/useAyahSelection";
import { useAppUpdater } from "@/hooks/useAppUpdater";
import { useBookmarks } from "@/hooks/useBookmarks";
import { useReadingMode } from "@/hooks/useReadingMode";
import { useTasmeeSession } from "@/hooks/useTasmeeSession";
import {
  formatCopiedAyahsText,
  type CopyableAyahEntry,
} from "@/lib/ayah-copy";
import {
  getActiveMushaf,
  getLastPage,
  inspectLocalResources,
  setActiveMushaf,
  setLastPage,
} from "@/lib/ipc";
import {
  getAyahTexts,
  type VerseSearchResult,
} from "@/lib/quran-search";
import {
  acquireMushafPage,
  clampMushafPage,
  getEngineActiveMushaf,
  MUSHAF_MIN_PAGE,
  releaseMushafPage,
  setEngineActiveMushaf,
} from "@/lib/quran-engine";
import { getQiraatRiwayahForMushaf } from "@/lib/qiraat-tajweed";

const SAVE_DEBOUNCE_MS = 200;

const DEFAULT_HAFS_OPTION: InstalledMushafOption = {
  id: "hafs",
  nameAr: "حفص عن عاصم",
};

async function writeTextToClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall back to execCommand below when Clipboard API is restricted.
    }
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand("copy");
  document.body.removeChild(textarea);
}

function App() {
  const { mode, spreadPageWidth, spreadPageHeight } = useReadingMode();
  const [currentPage, setCurrentPage] = useState<number>(MUSHAF_MIN_PAGE);
  const [activeMushafId, setActiveMushafId] = useState<string>("hafs");
  const [isResourcesOpen, setIsResourcesOpen] = useState<boolean>(false);
  const [resourcesInitialTab, setResourcesInitialTab] = useState<ResourceTab>("mushaf");
  const [isAboutOpen, setIsAboutOpen] = useState<boolean>(false);
  const updater = useAppUpdater();
  const [installedMushafs, setInstalledMushafs] = useState<
    InstalledMushafOption[]
  >([DEFAULT_HAFS_OPTION]);

  const refreshInstalledMushafs = useCallback(async () => {
    if (!isTauri()) return;
    try {
      const resources = await inspectLocalResources();
      const verifiedMushafs = resources
        .filter(
          (r) =>
            r.type === "mushaf" &&
            (r.status === "verified" || r.status === "update_available") &&
            r.id !== DEFAULT_HAFS_OPTION.id,
        )
        .map((r) => ({ id: r.id, nameAr: r.nameAr }));
      setInstalledMushafs([DEFAULT_HAFS_OPTION, ...verifiedMushafs]);
    } catch {
      // Keep bundled hafs option on inspection failure.
    }
  }, []);

  const [isHydrated, setIsHydrated] = useState<boolean>(false);
  const [jumpToken, setJumpToken] = useState<number>(0);
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(false);
  const [isTafsirOpen, setIsTafsirOpen] = useState<boolean>(false);
  const [tafsirTargetAyahs, setTafsirTargetAyahs] = useState<TafsirAyahTarget[]>([]);
  const [tafsirRefreshToken, setTafsirRefreshToken] = useState<number>(0);
  const [isQiraatInspectorOpen, setIsQiraatInspectorOpen] = useState<boolean>(false);
  const [qiraatInspectorTargetAyahs, setQiraatInspectorTargetAyahs] = useState<QiraatInspectorAyahTarget[]>([]);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>("index");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [highlightedAyah, setHighlightedAyah] =
    useState<HighlightedAyahTarget | null>(null);
  const [isTasmeeSetupOpen, setIsTasmeeSetupOpen] = useState<boolean>(false);
  const [isTasmeeModelOpen, setIsTasmeeModelOpen] = useState<boolean>(false);
  const [imageExportAyahs, setImageExportAyahs] = useState<
    SelectedAyah[] | null
  >(null);
  const [isTajweedEnabled, setIsTajweedEnabled] = useState<boolean>(false);
  const [disabledTajweedFamilies, setDisabledTajweedFamilies] = useState<
    Set<string>
  >(() => new Set());
  const {
    bookmarks,
    isLoading: isLoadingBookmarks,
    error: bookmarksError,
    createBookmark,
    updateBookmark,
    deleteBookmark,
    assignSingleBookmark,
    toggleMultiBookmarkForAyahs,
  } = useBookmarks(activeMushafId);
  const {
    selectedAyahs,
    selectedAyahKeySet,
    selectSingleAyah,
    selectRangeToAyah,
    ensureContextMenuSelection,
    clearSelection,
  } = useAyahSelection();
  const lastPersistedPageRef = useRef<number | null>(null);
  const highlightTokenRef = useRef<number>(0);

  // Restore last viewed page from SQLite on mount; default to Page 1 on first run.
  useEffect(() => {
    let cancelled = false;

    Promise.all([
      getLastPage().catch(() => MUSHAF_MIN_PAGE),
      getActiveMushaf().catch(() => "hafs"),
    ])
      .then(([savedPage, savedMushaf]) => {
        if (cancelled) {
          return;
        }
        setEngineActiveMushaf(savedMushaf);
        setActiveMushafId(savedMushaf);
        const safePage = clampMushafPage(savedPage);
        lastPersistedPageRef.current = safePage;
        setCurrentPage(safePage);
        setJumpToken((token) => token + 1);
        setIsHydrated(true);
        void refreshInstalledMushafs();
      })
      .catch(() => {
        if (cancelled) {
          return;
        }
        lastPersistedPageRef.current = MUSHAF_MIN_PAGE;
        setCurrentPage(MUSHAF_MIN_PAGE);
        setIsHydrated(true);
        void refreshInstalledMushafs();
      });

    return () => {
      cancelled = true;
    };
  }, [refreshInstalledMushafs]);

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

  // Safety cleanup so a teleport shine never sticks if the target page unmounts.
  useEffect(() => {
    if (!highlightedAyah) {
      return;
    }
    const activeToken = highlightedAyah.token;
    const timerId = window.setTimeout(() => {
      setHighlightedAyah((prev) => (prev?.token === activeToken ? null : prev));
    }, 2500);
    return () => window.clearTimeout(timerId);
  }, [highlightedAyah]);

  const handleVisiblePageChange = useCallback((page: number) => {
    setCurrentPage(clampMushafPage(page));
  }, []);

  const handlePageJump = useCallback((targetPage: number) => {
    const safePage = clampMushafPage(targetPage);
    setCurrentPage(safePage);
    setHighlightedAyah(null);
    clearSelection();
    setJumpToken((token) => token + 1);
  }, [clearSelection]);

  const handleJumpToAyah = useCallback(
    (target: AyahTeleportTarget) => {
      const safePage = clampMushafPage(target.page);
      const nextToken = ++highlightTokenRef.current;
      setCurrentPage(safePage);
      clearSelection();
      setHighlightedAyah({
        surah: target.surah,
        ayah: target.ayah,
        page: safePage,
        wordNumber: target.wordNumber,
        token: nextToken,
      });
      setJumpToken((token) => token + 1);
      if (isTafsirOpen) {
        setTafsirTargetAyahs([
          {
            surah: target.surah,
            ayah: target.ayah,
            page: safePage,
          },
        ]);
      }
    },
    [clearSelection, isTafsirOpen],
  );

  const handleHighlightComplete = useCallback((token: number) => {
    setHighlightedAyah((prev) => (prev?.token === token ? null : prev));
  }, []);

  const tasmee = useTasmeeSession(handleJumpToAyah);

  const handleOpenTasmee = useCallback(() => {
    if (activeMushafId !== "hafs") {
      return;
    }
    setIsTasmeeSetupOpen(true);
    void tasmee.refreshHistory();
    if (tasmee.modelStatus === "idle") {
      void tasmee.checkModelStatus();
    }
  }, [activeMushafId, tasmee]);

  const handleActivateMushaf = useCallback(
    async (nextMushafId: string) => {
      const resolved = await setActiveMushaf(nextMushafId);
      if (resolved !== "hafs" && tasmee.isActive) {
        await tasmee.stopSession();
      }
      setEngineActiveMushaf(resolved);
      setActiveMushafId(resolved);
      clearSelection();
      setHighlightedAyah(null);
      setJumpToken((token) => token + 1);
      void refreshInstalledMushafs();
    },
    [clearSelection, refreshInstalledMushafs, tasmee],
  );

  const handleSelectSearchVerse = useCallback(
    (result: VerseSearchResult) => {
      handleJumpToAyah({
        surah: result.surah,
        ayah: result.ayah,
        page: result.page,
      });
    },
    [handleJumpToAyah],
  );

  const handleSelectSingleAyah = useCallback(
    (ayah: SelectedAyah) => {
      setHighlightedAyah(null);
      selectSingleAyah(ayah);
      if (isTafsirOpen) {
        setTafsirTargetAyahs([
          {
            surah: ayah.surah,
            ayah: ayah.ayah,
            page: ayah.page,
          },
        ]);
      }
    },
    [isTafsirOpen, selectSingleAyah],
  );

  const handleSelectRangeToAyah = useCallback(
    (ayah: SelectedAyah) => {
      setHighlightedAyah(null);
      selectRangeToAyah(ayah);
    },
    [selectRangeToAyah],
  );

  const handleEnsureContextSelection = useCallback(
    (ayah: SelectedAyah) => {
      setHighlightedAyah(null);
      return ensureContextMenuSelection(ayah);
    },
    [ensureContextMenuSelection],
  );

  const handleClearSelection = useCallback(() => {
    setHighlightedAyah(null);
    clearSelection();
  }, [clearSelection]);

  const handleToggleSidebar = useCallback(() => {
    setIsSidebarOpen((open) => !open);
  }, []);

  const handleCloseSidebar = useCallback(() => {
    setIsSidebarOpen(false);
  }, []);


  const handleOpenTafsirForAyahs = useCallback((ayahs: readonly SelectedAyah[]) => {
    if (ayahs.length === 0) {
      return;
    }
    const ordered = [...ayahs].sort(compareAyahs).map((a) => ({
      surah: a.surah,
      ayah: a.ayah,
      page: a.page,
    }));
    setTafsirTargetAyahs(ordered);
    setIsTafsirOpen(true);
  }, []);

  const handleOpenQiraatInspectorForAyahs = useCallback((ayahs: readonly SelectedAyah[]) => {
    if (ayahs.length === 0) {
      return;
    }
    const ordered = [...ayahs].sort(compareAyahs).map((a) => ({
      surah: a.surah,
      ayah: a.ayah,
      page: a.page,
    }));
    setQiraatInspectorTargetAyahs(ordered);
    setIsQiraatInspectorOpen(true);
  }, []);

  const handleOpenBookmarks = useCallback(() => {
    setSidebarTab("bookmarks");
    setIsSidebarOpen(true);
  }, []);

  const handleToggleTajweed = useCallback(() => {
    if (activeMushafId !== "hafs" && getQiraatRiwayahForMushaf(activeMushafId) === null) {
      return;
    }
    setIsTajweedEnabled((prev) => !prev);
  }, [activeMushafId]);

  const handleToggleTajweedFamily = useCallback((familyId: string) => {
    setDisabledTajweedFamilies((prev) => {
      const next = new Set(prev);
      if (next.has(familyId)) {
        next.delete(familyId);
      } else {
        next.add(familyId);
      }
      return next;
    });
  }, []);

  const handleCopyAyahs = useCallback(async (ayahs: readonly SelectedAyah[]) => {
    if (ayahs.length === 0) {
      return;
    }

    const ordered = [...ayahs].sort(compareAyahs);
    let entries: CopyableAyahEntry[];

    try {
      const results = await getAyahTexts(
        ordered.map(({ surah, ayah }) => ({ surah, ayah })),
      );
      entries = results
        .map((entry) => ({
          surah: entry.surah,
          ayah: entry.ayah,
          text: entry.textDisplay.trim(),
        }))
        .filter((entry) => entry.text.length > 0);
    } catch {
      entries = [];
    }

    // Browser-dev fallback using QvpPage.text() when outside Tauri runtime.
    if (entries.length === 0) {
      const fetched: CopyableAyahEntry[] = [];
      const targetMushafId = getEngineActiveMushaf();
      for (const ayah of ordered) {
        try {
          const page = await acquireMushafPage(ayah.page, targetMushafId);
          try {
            const text = page.text(`${ayah.surah}:${ayah.ayah}`).trim();
            if (text.length > 0) {
              fetched.push({ surah: ayah.surah, ayah: ayah.ayah, text });
            }
          } finally {
            releaseMushafPage(ayah.page, targetMushafId);
          }
        } catch {
          // Skip pages that cannot be decoded.
        }
      }
      entries = fetched;
    }

    const formatted = formatCopiedAyahsText(entries);
    if (formatted.length > 0) {
      await writeTextToClipboard(formatted);
    }
  }, []);

  const handleCopyAyahsAsImage = useCallback(
    (ayahs: readonly SelectedAyah[]) => {
      if (ayahs.length === 0) {
        return;
      }
      setImageExportAyahs([...ayahs].sort(compareAyahs));
    },
    [],
  );

  const handleAssignSingleBookmark = useCallback(
    (bookmarkId: number, ayah: SelectedAyah) => {
      assignSingleBookmark({
        bookmarkId,
        surah: ayah.surah,
        ayah: ayah.ayah,
        page: ayah.page,
      }).catch(() => {});
    },
    [assignSingleBookmark],
  );

  const handleToggleMultiBookmark = useCallback(
    (bookmarkId: number, ayahs: readonly SelectedAyah[]) => {
      toggleMultiBookmarkForAyahs(bookmarkId, ayahs).catch(() => {});
    },
    [toggleMultiBookmarkForAyahs],
  );

  const isHafsActive = activeMushafId === "hafs";
  const isQiraatTajweedSupported = getQiraatRiwayahForMushaf(activeMushafId) !== null;
  const isTajweedSupported = isHafsActive || isQiraatTajweedSupported;
  const effectiveTajweedEnabled = isTajweedSupported && isTajweedEnabled;

  return (
    <TooltipProvider delay={300}>
      <div className="flex h-svh flex-col overflow-hidden bg-background text-foreground">
        <Titlebar
          isSidebarOpen={isSidebarOpen}
          isBookmarksActive={sidebarTab === "bookmarks"}
          isTasmeeActive={tasmee.isActive}
          isTajweedEnabled={effectiveTajweedEnabled}
          isTajweedDisabled={!isTajweedSupported}
          isTasmeeDisabled={!isHafsActive}
          activeMushafId={activeMushafId}
          installedMushafs={installedMushafs}
          hasAvailableUpdate={Boolean(updater.availableUpdate)}
          onToggleSidebar={handleToggleSidebar}
          onOpenBookmarks={handleOpenBookmarks}
          onOpenTasmee={handleOpenTasmee}
          onToggleTajweed={handleToggleTajweed}
          onOpenResources={() => {
            setResourcesInitialTab("mushaf");
            setIsResourcesOpen(true);
          }}
          onSelectMushaf={(id) => void handleActivateMushaf(id)}
          onOpenAbout={() => setIsAboutOpen(true)}
          searchQuery={searchQuery}
          onSearchQueryChange={setSearchQuery}
          onSelectSearchVerse={handleSelectSearchVerse}
          onJumpToAyah={handleJumpToAyah}
        />

        <main className="relative min-h-0 flex-1 overflow-hidden bg-background text-foreground">
          {updater.availableUpdate && !updater.isBannerDismissed && (
            <div
              role="status"
              aria-live="polite"
              className="pointer-events-auto absolute top-3 end-3 z-20 flex items-center gap-2 rounded-lg border border-border bg-card/95 px-3 py-2 text-xs shadow-md"
            >
              <span className="text-foreground">
                يتوفر إصدار جديد{" "}
                <span
                  dir="ltr"
                  className="tabular-nums [unicode-bidi:isolate]"
                >
                  v{updater.availableUpdate.version}
                </span>
              </span>
              <Button
                type="button"
                size="sm"
                onClick={() => setIsAboutOpen(true)}
              >
                عرض التحديث
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={updater.dismissBanner}
                aria-label="إغلاق إشعار التحديث"
              >
                <XIcon />
              </Button>
            </div>
          )}

          <FloatingSidebar
            open={isSidebarOpen}
            activeTab={sidebarTab}
            readingMode={mode}
            currentPage={currentPage}
            bookmarks={bookmarks}
            isLoadingBookmarks={isLoadingBookmarks}
            bookmarksError={bookmarksError}
            onClose={handleCloseSidebar}
            onTabChange={setSidebarTab}
            onJumpToAyah={handleJumpToAyah}
            onCreateBookmark={createBookmark}
            onUpdateBookmark={updateBookmark}
            onDeleteBookmark={deleteBookmark}
          />

          <TafsirDialog
            open={isTafsirOpen}
            activeMushafId={activeMushafId}
            targetAyahs={tafsirTargetAyahs}
            refreshToken={tafsirRefreshToken}
            onOpenChange={setIsTafsirOpen}
            onSelectAyahs={setTafsirTargetAyahs}
            onJumpToAyah={handleJumpToAyah}
          />

          <QiraatInspectorDialog
            open={isQiraatInspectorOpen}
            activeMushafId={activeMushafId}
            mushafNameAr={
              installedMushafs.find((m) => m.id === activeMushafId)?.nameAr ??
              activeMushafId
            }
            targetAyahs={qiraatInspectorTargetAyahs}
            onOpenChange={setIsQiraatInspectorOpen}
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
              key={activeMushafId}
              currentPage={currentPage}
              pageWidth={spreadPageWidth}
              pageHeight={spreadPageHeight}
              highlightedAyah={highlightedAyah}
              onHighlightComplete={handleHighlightComplete}
              isTajweedEnabled={effectiveTajweedEnabled}
              disabledTajweedFamilies={disabledTajweedFamilies}
              onToggleTajweedFamily={handleToggleTajweedFamily}
              tasmeeOverlay={tasmee.canvasOverlay}
              onInspectTasmeeFlag={tasmee.setInspectedFlagKey}
              bookmarks={bookmarks}
              selectedAyahs={selectedAyahs}
              selectedAyahKeySet={selectedAyahKeySet}
              onPageChange={handlePageJump}
              onSelectSingleAyah={handleSelectSingleAyah}
              onSelectRangeToAyah={handleSelectRangeToAyah}
              onEnsureContextSelection={handleEnsureContextSelection}
              onClearSelection={handleClearSelection}
              onCopyAyahs={handleCopyAyahs}
              onCopyAyahsAsImage={handleCopyAyahsAsImage}
              onAssignSingleBookmark={handleAssignSingleBookmark}
              onToggleMultiBookmark={handleToggleMultiBookmark}
              onOpenBookmarksSidebar={handleOpenBookmarks}
              onOpenTafsir={handleOpenTafsirForAyahs}
              activeMushafId={activeMushafId}
              onOpenQiraatInspector={handleOpenQiraatInspectorForAyahs}
            />
          ) : (
            <MushafSinglePageView
              key={activeMushafId}
              currentPage={currentPage}
              jumpToken={jumpToken}
              highlightedAyah={highlightedAyah}
              onHighlightComplete={handleHighlightComplete}
              isTajweedEnabled={effectiveTajweedEnabled}
              disabledTajweedFamilies={disabledTajweedFamilies}
              onToggleTajweedFamily={handleToggleTajweedFamily}
              tasmeeOverlay={tasmee.canvasOverlay}
              onInspectTasmeeFlag={tasmee.setInspectedFlagKey}
              bookmarks={bookmarks}
              selectedAyahs={selectedAyahs}
              selectedAyahKeySet={selectedAyahKeySet}
              onVisiblePageChange={handleVisiblePageChange}
              onPageJump={handlePageJump}
              onSelectSingleAyah={handleSelectSingleAyah}
              onSelectRangeToAyah={handleSelectRangeToAyah}
              onEnsureContextSelection={handleEnsureContextSelection}
              onClearSelection={handleClearSelection}
              onCopyAyahs={handleCopyAyahs}
              onCopyAyahsAsImage={handleCopyAyahsAsImage}
              onAssignSingleBookmark={handleAssignSingleBookmark}
              onToggleMultiBookmark={handleToggleMultiBookmark}
              onOpenBookmarksSidebar={handleOpenBookmarks}
              onOpenTafsir={handleOpenTafsirForAyahs}
              activeMushafId={activeMushafId}
              onOpenQiraatInspector={handleOpenQiraatInspectorForAyahs}
            />
          )}

          {tasmee.isActive && (
            <TasmeeHudBar
              isStarting={tasmee.isStarting}
              isListening={tasmee.isListening}
              isPaused={tasmee.isPaused}
              speechDetected={tasmee.speechDetected}
              heardText={tasmee.heardText}
              wordsRecited={tasmee.cursorSnapshot?.cursorWordIndex ?? 0}
              totalWords={tasmee.slice?.words.length ?? 0}
              mistakesCount={tasmee.flags.length}
              attemptsOnCurrentWord={
                tasmee.cursorSnapshot?.attemptsOnCurrentWord ?? 0
              }
              inspectedFlags={tasmee.inspectedFlags}
              isProcessing={tasmee.isProcessing}
              processingStage={tasmee.processingStage}
              error={tasmee.sessionError}
              showUnverifiedPrompt={Boolean(
                tasmee.calibrationSummary?.hasCalibration &&
                  !tasmee.calibrationSummary.hasValidatedSites &&
                  !tasmee.activeConfig?.includeUnverifiedChecks,
              )}
              onEnableUnverifiedChecks={tasmee.enableUnverifiedChecksNow}
              onPause={() => void tasmee.pauseSession()}
              onResume={() => void tasmee.resumeSession()}
              onStop={() => void tasmee.stopSession()}
              onPeekWord={tasmee.peekNextWord}
              onDismissFlag={(key, ruleClass) => void tasmee.dismissFlag(key, ruleClass)}
              onCloseFlagInspector={() => tasmee.setInspectedFlagKey(null)}
              onDismissError={tasmee.clearSessionError}
            />
          )}

          {!tasmee.isActive && tasmee.sessionError && (
            <div
              dir="rtl"
              role="alert"
              className="pointer-events-none fixed inset-x-0 bottom-4 z-30 flex justify-center px-4"
            >
              <div className="pointer-events-auto flex max-w-md items-center gap-3 rounded-lg border border-destructive/40 bg-card px-4 py-2.5 text-sm shadow-lg">
                <div className="flex-1">
                  <p className="font-semibold text-destructive">
                    {tasmee.sessionError.titleAr}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {tasmee.sessionError.messageAr}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={tasmee.clearSessionError}
                  className="rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  إغلاق
                </button>
              </div>
            </div>
          )}
        </main>

        <TasmeeSetupDialog
          open={isTasmeeSetupOpen}
          currentPage={currentPage}
          modelStatus={tasmee.modelStatus}
          calibrationSummary={tasmee.calibrationSummary}
          recentSessions={tasmee.recentSessions}
          onOpenChange={setIsTasmeeSetupOpen}
          onOpenModelDialog={() => {
            setIsTasmeeModelOpen(true);
            void tasmee.checkModelStatus();
          }}
          onStartSession={(config) => void tasmee.startSession(config)}
          onOpenSessionReview={(id) => void tasmee.openSavedSessionReview(id)}
          onDeleteAllSessions={tasmee.clearAllSavedSessions}
        />

        <TasmeeModelDialog
          open={isTasmeeModelOpen}
          status={tasmee.modelStatus}
          progress={tasmee.downloadProgress}
          storage={tasmee.storageSummary}
          error={tasmee.modelError}
          onOpenChange={setIsTasmeeModelOpen}
          onDownload={() => void tasmee.downloadModel()}
          onRemoveModels={() => void tasmee.clearCachedModel()}
        />

        <TasmeeSummaryDialog
          summary={tasmee.summary}
          onClose={tasmee.dismissSummary}
          onDismissFlag={(key, ruleClass) =>
            void tasmee.dismissFlag(key, ruleClass)
          }
          onJumpToAyah={handleJumpToAyah}
          onFocusWord={handleJumpToAyah}
        />

        <CopyAsImageDialog
          ayahs={imageExportAyahs}
          activeMushafId={activeMushafId}
          mushafDisabledTajweedFamilies={disabledTajweedFamilies}
          onClose={() => setImageExportAyahs(null)}
        />

        <ResourcesDialog
          open={isResourcesOpen}
          initialTab={resourcesInitialTab}
          onTafsirChanged={() => setTafsirRefreshToken((t) => t + 1)}
          activeMushafId={activeMushafId}
          tasmeeModelStatus={tasmee.modelStatus}
          tasmeeDownloadProgress={tasmee.downloadProgress}
          tasmeeStorage={tasmee.storageSummary}
          onOpenChange={(open) => {
            setIsResourcesOpen(open);
            if (!open) void refreshInstalledMushafs();
          }}
          onActivateMushaf={handleActivateMushaf}
          onDownloadTasmeeModel={() => void tasmee.downloadModel()}
          onRemoveTasmeeModel={() => void tasmee.clearCachedModel()}
          onCheckTasmeeModel={() => void tasmee.checkModelStatus()}
        />

        <AboutDialog
          open={isAboutOpen}
          currentVersion={updater.currentVersion}
          updateState={updater.state}
          onOpenChange={setIsAboutOpen}
          onCheckUpdates={() => void updater.checkForUpdates()}
          onInstallUpdate={(update) => void updater.installAvailableUpdate(update)}
          onRelaunch={() => void updater.relaunchApp()}
        />
      </div>
    </TooltipProvider>
  );
}

export default App;
