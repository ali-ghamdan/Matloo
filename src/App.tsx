import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { XIcon } from "lucide-react";
import { MobileChrome } from "@/components/chrome/MobileChrome";
import {
  Titlebar,
  type InstalledMushafOption,
} from "@/components/chrome/Titlebar";
import { AudioPlayerHud } from "@/components/audio/AudioPlayerHud";
import { NowPlayingPill } from "@/components/audio/NowPlayingPill";
import { MobileAudioHud } from "@/components/audio/MobileAudioHud";
import { MobileAudioSheet } from "@/components/audio/MobileAudioSheet";
import { ReciterPickerDialog } from "@/components/audio/ReciterPickerDialog";
import { CopyAsImageDialog } from "@/components/mushaf/CopyAsImageDialog";
import { MobileMushafView } from "@/components/mushaf/MobileMushafView";
import { MobileVerseSheet } from "@/components/mushaf/MobileVerseSheet";
import { MobileBookmarksDialog } from "@/components/sidebar/MobileBookmarksDialog";
import { SilentPeekBar } from "@/components/mushaf/SilentPeekBar";
import type { SilentPeekCanvasOverlay } from "@/components/mushaf/MushafPageCanvas";
import {
  MushafSinglePageView,
  type HighlightedAyahTarget,
} from "@/components/mushaf/MushafSinglePageView";
import { MushafSpreadView } from "@/components/mushaf/MushafSpreadView";
import { SegmentsLegendBar } from "@/components/mushaf/SegmentsLegendBar";
import { TajweedSettingsDialog } from "@/components/mushaf/TajweedSettingsDialog";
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
import { BackupRestoreDialog } from "@/components/settings/BackupRestoreDialog";
import { TasmeeHudBar } from "@/components/tasmee/TasmeeHudBar";
import { MobileTasmeeBar } from "@/components/tasmee/MobileTasmeeBar";
import { MobileTasmeeStartSheet } from "@/components/tasmee/MobileTasmeeStartSheet";
import { TasmeeModelDialog } from "@/components/tasmee/TasmeeModelDialog";
import { TasmeeSetupDialog } from "@/components/tasmee/TasmeeSetupDialog";
import { TasmeeReviewSidebar } from "@/components/tasmee/TasmeeReviewSidebar";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SURAHS } from "@/data/quran-metadata";
import {
  compareAyahs,
  useAyahSelection,
  type SelectedAyah,
} from "@/hooks/useAyahSelection";
import { useAppUpdater } from "@/hooks/useAppUpdater";
import { useBookmarks } from "@/hooks/useBookmarks";
import { useAudioPlayer, type AudioPlaybackRange } from "@/hooks/useAudioPlayer";
import { useRadioPlayer } from "@/hooks/useRadioPlayer";
import { useReadingMode } from "@/hooks/useReadingMode";
import { useDisplaySettings } from "@/hooks/useDisplaySettings";
import { useTajweedSettings } from "@/hooks/useTajweedSettings";
import {
  useTasmeeSession,
  type TasmeeCanvasOverlay,
} from "@/hooks/useTasmeeSession";
import {
  formatCopiedAyahsText,
  type CopyableAyahEntry,
} from "@/lib/ayah-copy";
import {
  getActiveMushaf,
  getLastPage,
  getSegmentsEnabled,
  inspectLocalResources,
  setActiveMushaf,
  setLastPage,
  setSegmentsEnabled,
  audioToggleFavoriteRecitation,
} from "@/lib/ipc";
import {
  getAyahPage,
  getAyahTexts,
  getFirstAyahOnPage,
  type VerseSearchResult,
} from "@/lib/quran-search";
import {
  acquireMushafPage,
  clampMushafPage,
  findAyahPageInActiveMushaf,
  getEngineActiveMushaf,
  MUSHAF_MIN_PAGE,
  releaseMushafPage,
  setEngineActiveMushaf,
} from "@/lib/quran-engine";
import { getQiraatRiwayahForMushaf } from "@/lib/qiraat-tajweed";
import type { ActivePlaybackPosition } from "@/lib/tasmee-review-playback";
import { isAndroidRuntime } from "@/lib/platform";
import {
  installAndroidBackBridge,
  useAndroidBackHandler,
} from "@/lib/androidBack";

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

const REVIEW_SIDEBAR_WIDTH_KEY = "matloo_tasmee_review_width";
const REVIEW_SIDEBAR_DEFAULT_WIDTH = 440;
const EMPTY_REVEALED_WORD_SET: ReadonlySet<string> = new Set<string>();

function readStoredReviewSidebarWidth(): number {
  if (typeof window === "undefined") {
    return REVIEW_SIDEBAR_DEFAULT_WIDTH;
  }
  const raw = Number(window.localStorage.getItem(REVIEW_SIDEBAR_WIDTH_KEY));
  if (!Number.isFinite(raw) || raw <= 0) {
    return REVIEW_SIDEBAR_DEFAULT_WIDTH;
  }
  return Math.round(raw);
}

function App() {
  const isAndroid = isAndroidRuntime();
  useEffect(() => {
    if (!isAndroid) {
      return;
    }
    return installAndroidBackBridge();
  }, [isAndroid]);
  const display = useDisplaySettings();
  const [isFocusMode, setIsFocusMode] = useState<boolean>(false);
  const [isFocusChromeVisible, setIsFocusChromeVisible] =
    useState<boolean>(false);
  const [reviewSidebarWidth, setReviewSidebarWidth] = useState<number>(
    readStoredReviewSidebarWidth,
  );

  useEffect(() => {
    window.localStorage.setItem(
      REVIEW_SIDEBAR_WIDTH_KEY,
      String(reviewSidebarWidth),
    );
  }, [reviewSidebarWidth]);
  const [currentPage, setCurrentPage] = useState<number>(MUSHAF_MIN_PAGE);
  const [activeMushafId, setActiveMushafId] = useState<string>("hafs");
  const [isResourcesOpen, setIsResourcesOpen] = useState<boolean>(false);
  const [resourcesInitialTab, setResourcesInitialTab] = useState<ResourceTab>("mushaf");
  const [isAboutOpen, setIsAboutOpen] = useState<boolean>(false);
  const [isBackupDialogOpen, setIsBackupDialogOpen] = useState(false);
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
        .map((r) => ({ id: r.id, nameAr: r.name }));
      setInstalledMushafs([DEFAULT_HAFS_OPTION, ...verifiedMushafs]);
    } catch {
      // Keep bundled hafs option on inspection failure.
    }
  }, []);

  const [isHydrated, setIsHydrated] = useState<boolean>(false);
  const [jumpToken, setJumpToken] = useState<number>(0);
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(false);
  const [isMobileBookmarksOpen, setIsMobileBookmarksOpen] =
    useState<boolean>(false);
  const [isMobileChromeVisible, setIsMobileChromeVisible] = useState<boolean>(true);
  const [isMobileTasmeeStartOpen, setIsMobileTasmeeStartOpen] =
    useState<boolean>(false);
  const [isMobileAudioSheetOpen, setIsMobileAudioSheetOpen] =
    useState<boolean>(false);
  const [mobileVerseSheetAyah, setMobileVerseSheetAyah] =
    useState<SelectedAyah | null>(null);
  const [isMobileRangeSelecting, setIsMobileRangeSelecting] =
    useState<boolean>(false);
  const { stepUiZoom, resetUiZoom } = display;

  const toggleFocusMode = useCallback(() => {
    setIsFocusMode((prev) => !prev);
    setIsFocusChromeVisible(false);
  }, []);

  const exitFocusMode = useCallback(() => {
    setIsFocusMode(false);
    setIsFocusChromeVisible(false);
  }, []);

  useEffect(() => {
    if (!isFocusMode) {
      return;
    }
    const handleMouseMove = (event: MouseEvent) => {
      if (event.clientY <= 48) {
        setIsFocusChromeVisible(true);
        return;
      }
      if (event.clientY > 96) {
        const target = event.target as HTMLElement | null;
        if (
          target?.closest(
            '[data-radix-popper-content-wrapper], [role="dialog"], [role="listbox"], [role="menu"]',
          )
        ) {
          return;
        }
        setIsFocusChromeVisible(false);
      }
    };
    window.addEventListener("mousemove", handleMouseMove);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
    };
  }, [isFocusMode]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      const isEditable =
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      const isDialogOpen =
        document.querySelector('[role="dialog"]') !== null;

      if ((event.ctrlKey || event.metaKey) && !isEditable) {
        if (
          event.key === "+" ||
          event.key === "=" ||
          event.code === "NumpadAdd"
        ) {
          event.preventDefault();
          stepUiZoom(1);
          return;
        }
        if (
          event.key === "-" ||
          event.key === "_" ||
          event.code === "NumpadSubtract"
        ) {
          event.preventDefault();
          stepUiZoom(-1);
          return;
        }
        if (event.key === "0" || event.code === "Numpad0") {
          event.preventDefault();
          resetUiZoom();
          return;
        }
      }

      if (event.key === "F11") {
        event.preventDefault();
        toggleFocusMode();
        return;
      }

      if (
        event.key === "Escape" &&
        isFocusMode &&
        !isSidebarOpen &&
        !isDialogOpen
      ) {
        exitFocusMode();
        return;
      }

      if (
        event.key === "f" &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.shiftKey &&
        !isEditable &&
        !isDialogOpen
      ) {
        event.preventDefault();
        toggleFocusMode();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [
    exitFocusMode,
    isFocusMode,
    isSidebarOpen,
    resetUiZoom,
    stepUiZoom,
    toggleFocusMode,
  ]);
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
  const [isSilentPeekActive, setIsSilentPeekActive] = useState<boolean>(false);
  const [silentPeekRevealed, setSilentPeekRevealed] = useState<{
    page: number;
    words: ReadonlySet<string>;
  }>({ page: 0, words: new Set<string>() });
  const [isTasmeeModelOpen, setIsTasmeeModelOpen] = useState<boolean>(false);
  const [isReciterPickerOpen, setIsReciterPickerOpen] =
    useState<boolean>(false);
  const [mutualExclusionPrompt, setMutualExclusionPrompt] = useState<{
    kind: "stop_audio_for_tasmee" | "stop_tasmee_for_audio";
    pendingRange?: AudioPlaybackRange;
    openConfiguratorOnly?: boolean;
  } | null>(null);
  const [imageExportAyahs, setImageExportAyahs] = useState<
    SelectedAyah[] | null
  >(null);
  const tajweedSettings = useTajweedSettings();
  const [isTajweedSettingsOpen, setIsTajweedSettingsOpen] = useState(false);
  const [isTajweedEnabled, setIsTajweedEnabled] = useState<boolean>(false);
  const [disabledTajweedFamilies, setDisabledTajweedFamilies] = useState<
    Set<string>
  >(() => new Set());
  const [isSegmentsEnabled, setIsSegmentsEnabled] = useState<boolean>(false);
  const [disabledSegmentCategories, setDisabledSegmentCategories] = useState<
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

  const [reviewPlaybackPosition, setReviewPlaybackPosition] =
    useState<ActivePlaybackPosition | null>(null);

  const handleActivePlaybackPosition = useCallback(
    (position: ActivePlaybackPosition | null) => {
      setReviewPlaybackPosition((prev) => {
        if (!prev && !position) {
          return prev;
        }
        if (
          prev &&
          position &&
          prev.level === position.level &&
          prev.ayahKey === position.ayahKey &&
          prev.wordKey === position.wordKey &&
          prev.tokenIndexInWord === position.tokenIndexInWord &&
          prev.tokenId === position.tokenId
        ) {
          return prev;
        }
        return position;
      });
    },
    [],
  );

  const tasmee = useTasmeeSession(handleJumpToAyah);
  const isReviewSidebarVisible = tasmee.summary !== null && !tasmee.isActive;
  const {
    mode,
    spreadPageWidth,
    spreadPageHeight,
    singlePageWidth,
    singlePageHeight,
    mobilePageWidth,
    mobilePageHeight,
  } = useReadingMode(
    isFocusMode,
    isReviewSidebarVisible ? reviewSidebarWidth : 0,
  );

  const handleReviewVerseChange = useCallback(
    (target: AyahTeleportTarget) => {
      const safePage = clampMushafPage(target.page);
      if (safePage === currentPage) {
        return;
      }
      handlePageJump(safePage);
    },
    [currentPage, handlePageJump],
  );

  const handlePlayerJumpToAyah = useCallback(
    (target: { surah: number; ayah: number }) => {
      if (activeMushafId === "hafs") {
        void getAyahPage(target.surah, target.ayah)
          .then((page) => {
            if (page !== null) {
              handlePageJump(page);
            }
          })
          .catch(() => {});
        return;
      }
      void findAyahPageInActiveMushaf(
        target.surah,
        target.ayah,
        currentPage,
      )
        .then((page) => handlePageJump(page))
        .catch(() => {});
    },
    [activeMushafId, currentPage, handlePageJump],
  );

  const audioPlayer = useAudioPlayer({
    activeMushafId,
    onJumpToAyah: handlePlayerJumpToAyah,
  });

  const radioPlayer = useRadioPlayer({
    activeMushafId,
    onJumpToAyah: handlePlayerJumpToAyah,
    onBeforeStart: () => {
      if (audioPlayer.status !== "closed") {
        audioPlayer.stop();
      }
      if (tasmee.isActive) {
        void tasmee.stopSession();
      }
    },
  });

  const [playingAyahLocation, setPlayingAyahLocation] = useState<{
    page: number;
    surah: number;
    ayah: number;
    reciterName: string | null;
    isRadio: boolean;
  } | null>(null);

  const playingAyahTarget = (() => {
    if (radioPlayer.isActive && radioPlayer.currentSegment) {
      const ayah = radioPlayer.mushafHighlight?.displayAyahs[0];
      if (ayah) {
        return {
          surah: radioPlayer.currentSegment.surah,
          ayah,
          reciterName: radioPlayer.currentReciterName,
          isRadio: true,
        };
      }
    }
    if (
      (audioPlayer.status === "playing" || audioPlayer.status === "paused") &&
      audioPlayer.currentAyah > 0
    ) {
      const ayah =
        audioPlayer.mushafHighlight?.displayAyahs[0] ?? audioPlayer.currentAyah;
      return {
        surah: audioPlayer.currentSurah,
        ayah,
        reciterName: audioPlayer.recitation?.reciterName ?? null,
        isRadio: false,
      };
    }
    return null;
  })();

  const playingSurah = playingAyahTarget?.surah ?? null;
  const playingAyah = playingAyahTarget?.ayah ?? null;
  const playingIsRadio = playingAyahTarget?.isRadio ?? false;
  const playingReciter = playingAyahTarget?.reciterName ?? null;

  useEffect(() => {
    if (playingSurah === null || playingAyah === null) {
      return;
    }
    let cancelled = false;
    const resolve = async () => {
      const page =
        activeMushafId === "hafs"
          ? await getAyahPage(playingSurah, playingAyah)
          : await findAyahPageInActiveMushaf(
              playingSurah,
              playingAyah,
              currentPage,
            );
      if (cancelled || page === null) {
        return;
      }
      setPlayingAyahLocation({
        page,
        surah: playingSurah,
        ayah: playingAyah,
        reciterName: playingReciter,
        isRadio: playingIsRadio,
      });
    };
    void resolve().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [
    activeMushafId,
    currentPage,
    playingAyah,
    playingIsRadio,
    playingReciter,
    playingSurah,
  ]);

  const handleJumpToPlayingAyah = useCallback(() => {
    if (!playingAyahLocation) {
      return;
    }
    handleJumpToAyah({
      surah: playingAyahLocation.surah,
      ayah: playingAyahLocation.ayah,
      page: playingAyahLocation.page,
    });
  }, [handleJumpToAyah, playingAyahLocation]);

  const activePageSurah = (() => {
    if (audioPlayer.status !== "closed" && audioPlayer.currentSurah >= 1) {
      return audioPlayer.currentSurah;
    }
    let surahNum = 1;
    for (const s of SURAHS) {
      if (s.startPage <= currentPage) {
        surahNum = s.number;
      } else {
        break;
      }
    }
    return surahNum;
  })();

  const handleOpenTasmee = useCallback(() => {
    if (activeMushafId !== "hafs") {
      return;
    }
    if (radioPlayer.isActive) {
      radioPlayer.stop();
    }
    if (audioPlayer.status !== "closed") {
      setMutualExclusionPrompt({ kind: "stop_audio_for_tasmee" });
      return;
    }
    setIsTasmeeSetupOpen(true);
    void tasmee.refreshHistory();
    if (tasmee.modelStatus === "idle") {
      void tasmee.checkModelStatus();
    }
  }, [activeMushafId, audioPlayer.status, radioPlayer, tasmee]);

  const handleMobileQuickStartFreeTasmee = useCallback(() => {
    if (radioPlayer.isActive) {
      radioPlayer.stop();
    }
    if (audioPlayer.status !== "closed") {
      audioPlayer.stop();
    }
    if (tasmee.modelStatus !== "ready") {
      setIsTasmeeModelOpen(true);
      void tasmee.checkModelStatus();
      return;
    }
    void (async () => {
      const first = await getFirstAyahOnPage(currentPage).catch(() => null);
      await tasmee.startSession({
        mode: "strict_hide",
        maskStyle: "hide",
        rangeType: "page_range",
        startPage: currentPage,
        endPage: null,
        startSurah: first?.surah ?? 1,
        startAyah: first?.ayah ?? 1,
        endSurah: first?.surah ?? 1,
        endAyah: first?.ayah ?? 1,
        sensitivity: "strict",
        holdOnMistake: true,
        detectTajweed: false,
        includeUnverifiedChecks: false,
        soundEnabled: true,
        freeRecitation: true,
      });
    })();
  }, [audioPlayer, currentPage, radioPlayer, tasmee]);

  const handleStartSilentPeek = useCallback(() => {
    if (radioPlayer.isActive) {
      radioPlayer.stop();
    }
    if (audioPlayer.status !== "closed") {
      audioPlayer.stop();
    }
    if (tasmee.isActive) {
      void tasmee.cancelSession();
    }
    setIsTasmeeSetupOpen(false);
    setIsMobileTasmeeStartOpen(false);
    setSilentPeekRevealed({ page: currentPage, words: new Set<string>() });
    setIsSilentPeekActive(true);
  }, [audioPlayer, currentPage, radioPlayer, tasmee]);

  const handleRevealSilentPeekWord = useCallback(
    (wordKey: string) => {
      setSilentPeekRevealed((prev) => {
        if (prev.page === currentPage && prev.words.has(wordKey)) {
          return prev;
        }
        const next = new Set(prev.page === currentPage ? prev.words : []);
        next.add(wordKey);
        return { page: currentPage, words: next };
      });
    },
    [currentPage],
  );

  const silentPeekOverlay = useMemo<SilentPeekCanvasOverlay | null>(() => {
    if (!isSilentPeekActive) {
      return null;
    }
    return {
      revealedWordKeys:
        silentPeekRevealed.page === currentPage
          ? silentPeekRevealed.words
          : EMPTY_REVEALED_WORD_SET,
      onRevealWord: handleRevealSilentPeekWord,
    };
  }, [currentPage, handleRevealSilentPeekWord, isSilentPeekActive, silentPeekRevealed]);

  const requestAudioAction = useCallback(
    (options: {
      range?: AudioPlaybackRange;
      openConfiguratorOnly?: boolean;
    }) => {
      if (radioPlayer.isActive) {
        radioPlayer.stop();
      }
      if (tasmee.isActive) {
        setMutualExclusionPrompt({
          kind: "stop_tasmee_for_audio",
          pendingRange: options.range,
          openConfiguratorOnly: options.openConfiguratorOnly,
        });
        return;
      }
      void audioPlayer.openConfigurator(options.range);
    },
    [audioPlayer, radioPlayer, tasmee.isActive],
  );

  const handleMutualExclusionConfirm = useCallback(async () => {
    const prompt = mutualExclusionPrompt;
    setMutualExclusionPrompt(null);
    if (!prompt) {
      return;
    }
    if (prompt.kind === "stop_audio_for_tasmee") {
      audioPlayer.stop();
      setIsTasmeeSetupOpen(true);
      void tasmee.refreshHistory();
      if (tasmee.modelStatus === "idle") {
        void tasmee.checkModelStatus();
      }
      return;
    }
    await tasmee.stopSession();
    await audioPlayer.openConfigurator(prompt.pendingRange);
  }, [audioPlayer, mutualExclusionPrompt, tasmee]);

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
      setIsMobileRangeSelecting(false);
      selectRangeToAyah(ayah);
    },
    [selectRangeToAyah],
  );

  const handlePlaySelectedRange = useCallback(
    (ayahs: readonly SelectedAyah[]) => {
      const sorted = [...ayahs].sort(compareAyahs);
      const first = sorted[0];
      const last = sorted[sorted.length - 1];
      if (first && last) {
        requestAudioAction({
          range: {
            startSurah: first.surah,
            startAyah: first.ayah,
            endSurah: last.surah,
            endAyah: last.ayah,
          },
        });
      }
    },
    [requestAudioAction],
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
    setIsMobileRangeSelecting(false);
    clearSelection();
  }, [clearSelection]);

  const handleToggleSidebar = useCallback(() => {
    setIsSidebarOpen((open) => !open);
  }, []);

  const handleCloseSidebar = useCallback(() => {
    setIsSidebarOpen(false);
  }, []);

  // Android hardware BACK dismisses the topmost open surface (LIFO by open time).
  useAndroidBackHandler(isAboutOpen, () => {
    setIsAboutOpen(false);
    return true;
  });
  useAndroidBackHandler(isResourcesOpen, () => {
    setIsResourcesOpen(false);
    void refreshInstalledMushafs();
    return true;
  });
  useAndroidBackHandler(isTafsirOpen, () => {
    setIsTafsirOpen(false);
    return true;
  });
  useAndroidBackHandler(isQiraatInspectorOpen, () => {
    setIsQiraatInspectorOpen(false);
    return true;
  });
  useAndroidBackHandler(isTasmeeModelOpen, () => {
    setIsTasmeeModelOpen(false);
    return true;
  });
  useAndroidBackHandler(isTasmeeSetupOpen, () => {
    setIsTasmeeSetupOpen(false);
    return true;
  });
  useAndroidBackHandler(isMobileTasmeeStartOpen, () => {
    setIsMobileTasmeeStartOpen(false);
    return true;
  });
  useAndroidBackHandler(isMobileAudioSheetOpen, () => {
    setIsMobileAudioSheetOpen(false);
    return true;
  });
  useAndroidBackHandler(mobileVerseSheetAyah !== null, () => {
    setMobileVerseSheetAyah(null);
    return true;
  });
  useAndroidBackHandler(isReciterPickerOpen, () => {
    setIsReciterPickerOpen(false);
    return true;
  });
  useAndroidBackHandler(imageExportAyahs !== null, () => {
    setImageExportAyahs(null);
    return true;
  });
  useAndroidBackHandler(mutualExclusionPrompt !== null, () => {
    setMutualExclusionPrompt(null);
    return true;
  });
  useAndroidBackHandler(tasmee.summary !== null && !tasmee.isActive, () => {
    tasmee.dismissSummary();
    return true;
  });
  useAndroidBackHandler(isSidebarOpen, () => {
    handleCloseSidebar();
    return true;
  });
  useAndroidBackHandler(isMobileBookmarksOpen, () => {
    setIsMobileBookmarksOpen(false);
    return true;
  });
  useAndroidBackHandler(isMobileRangeSelecting || selectedAyahs.length > 0, () => {
    handleClearSelection();
    return true;
  });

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

  const handleToggleSegments = useCallback(() => {
    setIsSegmentsEnabled((prev) => {
      const next = !prev;
      setSegmentsEnabled(next).catch(() => {
        // Ignore persistence errors outside Tauri runtime.
      });
      return next;
    });
  }, []);

  const handleToggleSegmentCategory = useCallback((categoryId: string) => {
    setDisabledSegmentCategories((prev) => {
      const next = new Set(prev);
      if (next.has(categoryId)) {
        next.delete(categoryId);
      } else {
        next.add(categoryId);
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

  const reviewTasmeeOverlay = useMemo<TasmeeCanvasOverlay | null>(() => {
    if (!reviewPlaybackPosition || !tasmee.summary || tasmee.isActive) {
      return null;
    }
    const { level, wordKey, tokenIndexInWord, tokenId } =
      reviewPlaybackPosition;
    if (level === "ayah" || !wordKey) {
      return null;
    }
    const activePhoneme =
      level === "phoneme"
        ? {
            wordKey,
            tokenIndexInWord: tokenIndexInWord ?? 0,
            tokenId: tokenId ?? 0,
          }
        : null;
    const word = tasmee.summary.ayahs
      .flatMap((ayah) => ayah.words)
      .find((item) => item.wordKey === wordKey);
    return {
      active: true,
      mode: "follow_along",
      maskStyle: "none",
      rangeWords: [],
      revealedWordKeySet: new Set<string>(),
      wordStatuses: {},
      activeWordKey: wordKey,
      activePhoneme,
      activePhonemeTokenIds: activePhoneme
        ? (word?.expectedTokenIds ?? [])
        : null,
      pendingWarningWordKey: null,
      tempUnmaskedAyahKey: null,
      flaggedWords: new Map(),
    };
  }, [reviewPlaybackPosition, tasmee.isActive, tasmee.summary]);

  const activeTasmeeOverlay = tasmee.canvasOverlay ?? reviewTasmeeOverlay;


  return (
    <TooltipProvider delay={300}>
      <div className="flex h-svh flex-col overflow-hidden bg-background text-foreground">
        {isAndroid ? (
          <MobileChrome
            visible={isMobileChromeVisible}
            currentPage={currentPage}
            isBookmarksOpen={isMobileBookmarksOpen}
            isTasmeeActive={tasmee.isActive}
            isTajweedEnabled={effectiveTajweedEnabled}
            isTajweedDisabled={!isTajweedSupported}
            onToggleTajweed={handleToggleTajweed}
            onOpenTajweedSettings={() => setIsTajweedSettingsOpen(true)}
            isSegmentsEnabled={isSegmentsEnabled}
            onToggleSegments={handleToggleSegments}
            disabledSegmentCategories={disabledSegmentCategories}
            onToggleSegmentCategory={handleToggleSegmentCategory}
            themePreference={display.themePreference}
            onSelectTheme={display.setThemePreference}
            onToggleBookmarks={() =>
              setIsMobileBookmarksOpen((prev) => !prev)
            }
            onOpenReciterPicker={() => {
              setIsMobileAudioSheetOpen(true);
              void audioPlayer.loadCatalogueAndPrefs().catch(() => {});
            }}
            onOpenResourcesTab={(tab) => {
              setResourcesInitialTab(tab);
              setIsResourcesOpen(true);
            }}
            onOpenTasmeeSetup={() => setIsTasmeeSetupOpen(true)}
            onOpenAbout={() => setIsAboutOpen(true)}
            onOpenTasmee={() => {
              if (tasmee.isActive) {
                setIsMobileChromeVisible(true);
              } else {
                setIsMobileTasmeeStartOpen(true);
              }
            }}
            onQuickStartFreeTasmee={handleMobileQuickStartFreeTasmee}
            searchQuery={searchQuery}
            onSearchQueryChange={setSearchQuery}
            onSelectSearchVerse={handleSelectSearchVerse}
            onJumpToAyah={handleJumpToAyah}
          />
        ) : (
          <Titlebar
          isSidebarOpen={isSidebarOpen}
          isBookmarksActive={sidebarTab === "bookmarks"}
          isTasmeeActive={tasmee.isActive}
          isRadioActive={radioPlayer.isActive}
          isRadioLoading={radioPlayer.isLoading}
          radioReciterName={radioPlayer.currentReciterName}
          isTajweedEnabled={effectiveTajweedEnabled}
          isTajweedDisabled={!isTajweedSupported}
          isTasmeeDisabled={!isHafsActive}
          isSegmentsEnabled={isSegmentsEnabled}
          activeMushafId={activeMushafId}
          installedMushafs={installedMushafs}
          hasAvailableUpdate={Boolean(updater.availableUpdate)}
          onToggleSidebar={handleToggleSidebar}
          onOpenBookmarks={handleOpenBookmarks}
          onOpenTasmee={handleOpenTasmee}
          themePreference={display.themePreference}
          uiZoom={display.uiZoom}
          isFocusMode={isFocusMode}
          onSelectTheme={display.setThemePreference}
          onChangeUiZoom={display.setUiZoom}
          onResetUiZoom={display.resetUiZoom}
          onToggleFocusMode={toggleFocusMode}
          className={
            isFocusMode
              ? `fixed inset-x-0 top-0 z-40 transition-transform duration-200 ${
                  isFocusChromeVisible
                    ? "translate-y-0"
                    : "pointer-events-none -translate-y-full"
                }`
              : undefined
          }
          onToggleRadio={radioPlayer.toggle}
          onToggleTajweed={handleToggleTajweed}
          onOpenTajweedSettings={() => setIsTajweedSettingsOpen(true)}
          onToggleSegments={handleToggleSegments}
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
        )}

        <main className="flex min-h-0 flex-1 overflow-hidden bg-background text-foreground">
          <div className="relative min-h-0 flex-1 overflow-hidden">
          {!isAndroid && updater.availableUpdate && !updater.isBannerDismissed && (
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

          {!isAndroid && (
            <FloatingSidebar
              open={isSidebarOpen && (!isFocusMode || isFocusChromeVisible)}
              activeTab={sidebarTab}
              readingMode={mode}
              currentPage={currentPage}
              bookmarks={bookmarks}
              isLoadingBookmarks={isLoadingBookmarks}
              bookmarksError={bookmarksError}
              onClose={handleCloseSidebar}
              onTabChange={setSidebarTab}
              onJumpToAyah={handleJumpToAyah}
              onPlaySurah={(surah, ayahCount) =>
                requestAudioAction({
                  range: {
                    startSurah: surah,
                    startAyah: 1,
                    endSurah: surah,
                    endAyah: ayahCount,
                  },
                })
              }
              onCreateBookmark={createBookmark}
              onUpdateBookmark={updateBookmark}
              onDeleteBookmark={deleteBookmark}
            />
          )}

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
              tajweedColorOverrides={tajweedSettings.settings.colorOverrides}
              tajweedNonColorCues={tajweedSettings.settings.nonColorCues}
              disabledTajweedFamilies={disabledTajweedFamilies}
              onToggleTajweedFamily={handleToggleTajweedFamily}
              isSegmentsEnabled={isSegmentsEnabled}
              disabledSegmentCategories={disabledSegmentCategories}
              resolvedTheme={display.resolvedTheme}
              tasmeeOverlay={activeTasmeeOverlay}
              silentPeek={silentPeekOverlay}
              onInspectTasmeeFlag={tasmee.setInspectedFlagKey}
              audioOverlay={
                radioPlayer.isActive
                  ? radioPlayer.mushafHighlight
                  : audioPlayer.mushafHighlight
              }
              onPlaySingleAyah={(ayah) =>
                requestAudioAction({
                  range: {
                    startSurah: ayah.surah,
                    startAyah: ayah.ayah,
                    endSurah: ayah.surah,
                    endAyah: ayah.ayah,
                  },
                })
              }
              onPlayFromAyah={(ayah) => {
                const endAyah =
                  SURAHS.find((s) => s.number === ayah.surah)?.ayahCount ??
                  ayah.ayah;
                requestAudioAction({
                  range: {
                    startSurah: ayah.surah,
                    startAyah: ayah.ayah,
                    endSurah: ayah.surah,
                    endAyah,
                  },
                });
              }}
              onPlaySelectedRange={handlePlaySelectedRange}
              onTasmeeFromAyah={(ayah) => {
                const endAyah =
                  SURAHS.find((s) => s.number === ayah.surah)?.ayahCount ??
                  ayah.ayah;
                void tasmee.startSession({
                  mode: "strict_hide",
                  maskStyle: "hide",
                  rangeType: "ayah_range",
                  startSurah: ayah.surah,
                  startAyah: ayah.ayah,
                  endSurah: ayah.surah,
                  endAyah,
                  startPage: ayah.page,
                  endPage: null,
                  sensitivity: "strict",
                  holdOnMistake: true,
                  detectTajweed: false,
                  includeUnverifiedChecks: false,
                  soundEnabled: true,
                });
              }}
              onTasmeeSelectedRange={(ayahs) => {
                const sorted = [...ayahs].sort((a, b) =>
                  a.surah !== b.surah ? a.surah - b.surah : a.ayah - b.ayah,
                );
                const first = sorted[0];
                const last = sorted[sorted.length - 1];
                if (!first || !last) {
                  return;
                }
                void tasmee.startSession({
                  mode: "strict_hide",
                  maskStyle: "hide",
                  rangeType: "ayah_range",
                  startSurah: first.surah,
                  startAyah: first.ayah,
                  endSurah: last.surah,
                  endAyah: last.ayah,
                  startPage: first.page,
                  endPage: last.page,
                  sensitivity: "strict",
                  holdOnMistake: true,
                  detectTajweed: false,
                  includeUnverifiedChecks: false,
                  soundEnabled: true,
                });
              }}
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
          ) : isAndroid ? (
            <MobileMushafView
              key={activeMushafId}
              currentPage={currentPage}
              pageWidth={mobilePageWidth}
              pageHeight={mobilePageHeight}
              highlightedAyah={highlightedAyah}
              onHighlightComplete={handleHighlightComplete}
              isTajweedEnabled={effectiveTajweedEnabled}
              tajweedColorOverrides={tajweedSettings.settings.colorOverrides}
              tajweedNonColorCues={tajweedSettings.settings.nonColorCues}
              disabledTajweedFamilies={disabledTajweedFamilies}
              onToggleTajweedFamily={handleToggleTajweedFamily}
              isSegmentsEnabled={isSegmentsEnabled}
              disabledSegmentCategories={disabledSegmentCategories}
              resolvedTheme={display.resolvedTheme}
              tasmeeOverlay={activeTasmeeOverlay}
              silentPeek={silentPeekOverlay}
              onInspectTasmeeFlag={tasmee.setInspectedFlagKey}
              audioOverlay={
                radioPlayer.isActive
                  ? radioPlayer.mushafHighlight
                  : audioPlayer.mushafHighlight
              }
              onPlaySingleAyah={(ayah) =>
                requestAudioAction({
                  range: {
                    startSurah: ayah.surah,
                    startAyah: ayah.ayah,
                    endSurah: ayah.surah,
                    endAyah: ayah.ayah,
                  },
                })
              }
              onPlayFromAyah={(ayah) => {
                const endAyah =
                  SURAHS.find((s) => s.number === ayah.surah)?.ayahCount ??
                  ayah.ayah;
                requestAudioAction({
                  range: {
                    startSurah: ayah.surah,
                    startAyah: ayah.ayah,
                    endSurah: ayah.surah,
                    endAyah,
                  },
                });
              }}
              onPlaySelectedRange={handlePlaySelectedRange}
              onTasmeeFromAyah={(ayah) => {
                const endAyah =
                  SURAHS.find((s) => s.number === ayah.surah)?.ayahCount ??
                  ayah.ayah;
                void tasmee.startSession({
                  mode: "strict_hide",
                  maskStyle: "hide",
                  rangeType: "ayah_range",
                  startSurah: ayah.surah,
                  startAyah: ayah.ayah,
                  endSurah: ayah.surah,
                  endAyah,
                  startPage: ayah.page,
                  endPage: null,
                  sensitivity: "strict",
                  holdOnMistake: true,
                  detectTajweed: false,
                  includeUnverifiedChecks: false,
                  soundEnabled: true,
                });
              }}
              onTasmeeSelectedRange={(ayahs) => {
                const sorted = [...ayahs].sort((a, b) =>
                  a.surah !== b.surah ? a.surah - b.surah : a.ayah - b.ayah,
                );
                const first = sorted[0];
                const last = sorted[sorted.length - 1];
                if (!first || !last) {
                  return;
                }
                void tasmee.startSession({
                  mode: "strict_hide",
                  maskStyle: "hide",
                  rangeType: "ayah_range",
                  startSurah: first.surah,
                  startAyah: first.ayah,
                  endSurah: last.surah,
                  endAyah: last.ayah,
                  startPage: first.page,
                  endPage: last.page,
                  sensitivity: "strict",
                  holdOnMistake: true,
                  detectTajweed: false,
                  includeUnverifiedChecks: false,
                  soundEnabled: true,
                });
              }}
              bookmarks={bookmarks}
              selectedAyahs={selectedAyahs}
              selectedAyahKeySet={selectedAyahKeySet}
              onPageJump={handlePageJump}
              onSelectSingleAyah={handleSelectSingleAyah}
              onSelectRangeToAyah={handleSelectRangeToAyah}
              forceRangeSelection={isMobileRangeSelecting}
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
              onToggleChrome={() => setIsMobileChromeVisible((prev) => !prev)}
              onMobileLongPressAyah={(ayah) => setMobileVerseSheetAyah(ayah)}
            />
          ) : (
            <MushafSinglePageView
              key={activeMushafId}
              currentPage={currentPage}
              jumpToken={jumpToken}
              pageWidth={singlePageWidth}
              pageHeight={singlePageHeight}
              highlightedAyah={highlightedAyah}
              onHighlightComplete={handleHighlightComplete}
              isTajweedEnabled={effectiveTajweedEnabled}
              tajweedColorOverrides={tajweedSettings.settings.colorOverrides}
              tajweedNonColorCues={tajweedSettings.settings.nonColorCues}
              disabledTajweedFamilies={disabledTajweedFamilies}
              onToggleTajweedFamily={handleToggleTajweedFamily}
              isSegmentsEnabled={isSegmentsEnabled}
              disabledSegmentCategories={disabledSegmentCategories}
              resolvedTheme={display.resolvedTheme}
              tasmeeOverlay={activeTasmeeOverlay}
              silentPeek={silentPeekOverlay}
              onInspectTasmeeFlag={tasmee.setInspectedFlagKey}
              audioOverlay={
                radioPlayer.isActive
                  ? radioPlayer.mushafHighlight
                  : audioPlayer.mushafHighlight
              }
              onPlaySingleAyah={(ayah) =>
                requestAudioAction({
                  range: {
                    startSurah: ayah.surah,
                    startAyah: ayah.ayah,
                    endSurah: ayah.surah,
                    endAyah: ayah.ayah,
                  },
                })
              }
              onPlayFromAyah={(ayah) => {
                const endAyah =
                  SURAHS.find((s) => s.number === ayah.surah)?.ayahCount ??
                  ayah.ayah;
                requestAudioAction({
                  range: {
                    startSurah: ayah.surah,
                    startAyah: ayah.ayah,
                    endSurah: ayah.surah,
                    endAyah,
                  },
                });
              }}
              onPlaySelectedRange={handlePlaySelectedRange}
              onTasmeeFromAyah={(ayah) => {
                const endAyah =
                  SURAHS.find((s) => s.number === ayah.surah)?.ayahCount ??
                  ayah.ayah;
                void tasmee.startSession({
                  mode: "strict_hide",
                  maskStyle: "hide",
                  rangeType: "ayah_range",
                  startSurah: ayah.surah,
                  startAyah: ayah.ayah,
                  endSurah: ayah.surah,
                  endAyah,
                  startPage: ayah.page,
                  endPage: null,
                  sensitivity: "strict",
                  holdOnMistake: true,
                  detectTajweed: false,
                  includeUnverifiedChecks: false,
                  soundEnabled: true,
                });
              }}
              onTasmeeSelectedRange={(ayahs) => {
                const sorted = [...ayahs].sort((a, b) =>
                  a.surah !== b.surah ? a.surah - b.surah : a.ayah - b.ayah,
                );
                const first = sorted[0];
                const last = sorted[sorted.length - 1];
                if (!first || !last) {
                  return;
                }
                void tasmee.startSession({
                  mode: "strict_hide",
                  maskStyle: "hide",
                  rangeType: "ayah_range",
                  startSurah: first.surah,
                  startAyah: first.ayah,
                  endSurah: last.surah,
                  endAyah: last.ayah,
                  startPage: first.page,
                  endPage: last.page,
                  sensitivity: "strict",
                  holdOnMistake: true,
                  detectTajweed: false,
                  includeUnverifiedChecks: false,
                  soundEnabled: true,
                });
              }}
              bookmarks={bookmarks}
              selectedAyahs={selectedAyahs}
              selectedAyahKeySet={selectedAyahKeySet}
              onVisiblePageChange={handleVisiblePageChange}
              onPageJump={handlePageJump}
              onSelectSingleAyah={handleSelectSingleAyah}
              onSelectRangeToAyah={handleSelectRangeToAyah}
              forceRangeSelection={isMobileRangeSelecting}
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

          {!isAndroid && isSegmentsEnabled && !tasmee.isActive && (
            <SegmentsLegendBar
              disabledCategories={disabledSegmentCategories}
              onToggleCategory={handleToggleSegmentCategory}
              onClose={handleToggleSegments}
            />
          )}

          {tasmee.isActive && isAndroid ? (
            <MobileTasmeeBar
              chromeVisible={isMobileChromeVisible}
              isStarting={tasmee.isStarting}
              isListening={tasmee.isListening}
              isCalibratingNoise={tasmee.isCalibrating}
              isProcessing={tasmee.isProcessing}
              isDetectingAyah={tasmee.isDetectingAyah}
              isPaused={tasmee.isPaused}
              speechDetected={tasmee.speechDetected}
              micStalled={tasmee.micStalled}
              wordsRecited={tasmee.cursorSnapshot?.cursorWordIndex ?? 0}
              totalWords={tasmee.slice?.words.length ?? 0}
              mistakesCount={tasmee.flags.length}
              pauseReason={tasmee.pauseReason}
              error={tasmee.sessionError}
              onPause={() => void tasmee.pauseSession()}
              onResume={() => void tasmee.resumeSession()}
              onStopAndSave={() => void tasmee.stopSession()}
              onCancel={() => void tasmee.cancelSession()}
              onDismissError={tasmee.clearSessionError}
            />
          ) : tasmee.isActive ? (
            <TasmeeHudBar
              isStarting={tasmee.isStarting}
              isListening={tasmee.isListening}
              isCalibratingNoise={tasmee.isCalibrating}
              sheikhQuizProgress={tasmee.sheikhQuizProgress}
              isDetectingAyah={tasmee.isDetectingAyah}
              isBacktracking={tasmee.isBacktracking}
              isLowSnr={tasmee.isLowSnr}
              currentAyah={
                tasmee.cursorSnapshot?.activeWordKey
                  ? Number(tasmee.cursorSnapshot.activeWordKey.split(":")[1]) ||
                    null
                  : null
              }
              activeDurationMs={tasmee.activeDurationMs}
              soundEnabled={tasmee.activeConfig?.soundEnabled ?? true}
              isPaused={tasmee.isPaused}
              speechDetected={tasmee.speechDetected}
              micStalled={tasmee.micStalled}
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
              pauseReason={tasmee.pauseReason}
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
              onCancel={() => void tasmee.cancelSession()}
              onPeekWord={tasmee.peekNextWord}
              onPeekNextAyah={tasmee.peekNextAyahFirstWord}
              onToggleSound={tasmee.toggleSoundEnabled}
              onDismissFlag={(key, ruleClass) => void tasmee.dismissFlag(key, ruleClass)}
              onCloseFlagInspector={() => tasmee.setInspectedFlagKey(null)}
              onDismissError={tasmee.clearSessionError}
            />
          ) : null}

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

          {radioPlayer.errorMessage && (
            <div
              dir="rtl"
              role="alert"
              className="pointer-events-none fixed inset-x-0 top-14 z-30 flex justify-center px-4"
            >
              <div className="pointer-events-auto flex max-w-md items-center gap-3 rounded-lg border border-destructive/40 bg-card px-4 py-2.5 text-sm shadow-lg">
                <p className="flex-1 text-xs text-destructive">
                  {radioPlayer.errorMessage}
                </p>
                <button
                  type="button"
                  onClick={radioPlayer.clearError}
                  className="rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  إغلاق
                </button>
              </div>
            </div>
          )}
          </div>

          <TasmeeReviewSidebar
            summary={tasmee.summary}
            width={reviewSidebarWidth}
            onWidthChange={setReviewSidebarWidth}
            onClose={tasmee.dismissSummary}
            onDismissFlag={(key, ruleClass) => void tasmee.dismissFlag(key, ruleClass)}
            onJumpToAyah={handleJumpToAyah}
            onActiveVerseChange={handleReviewVerseChange}
            onActivePlaybackPosition={handleActivePlaybackPosition}
            onRetestMistakes={(payload) => void tasmee.startFocusedRetest(payload)}
          />
        </main>

        {isAndroid ? (
          <MobileAudioHud
            chromeVisible={isMobileChromeVisible}
            status={audioPlayer.status}
            isBuffering={audioPlayer.isBuffering}
            recitation={audioPlayer.recitation}
            range={audioPlayer.range}
            errorMessage={audioPlayer.errorMessage}
            onOpenSettings={() => setIsMobileAudioSheetOpen(true)}
            onPause={audioPlayer.pause}
            onResume={() => void audioPlayer.resume()}
            onStop={audioPlayer.stop}
            onDismissError={audioPlayer.clearError}
            isRadioActive={radioPlayer.isActive}
            isRadioLoading={radioPlayer.isLoading}
            radioReciterName={radioPlayer.currentReciterName}
            onStopRadio={radioPlayer.stop}
          />
        ) : !(isFocusMode && !isFocusChromeVisible) ? (
          <AudioPlayerHud
            placement="top"
            status={audioPlayer.status}
          isBuffering={audioPlayer.isBuffering}
          activeMushafId={activeMushafId}
          recitation={audioPlayer.recitation}
          range={audioPlayer.range}
          hifzRepeat={audioPlayer.hifzRepeat}
          getPlayheadSnapshot={audioPlayer.getPlayheadSnapshot}
          effectiveTimingLevel={audioPlayer.effectiveTimingLevel}
          availableTimingLevels={audioPlayer.availableTimingLevels}
          currentSurah={audioPlayer.currentSurah}
          currentAyah={audioPlayer.currentAyah}
          errorMessage={audioPlayer.errorMessage}
          isCurrentSurahLocal={audioPlayer.isCurrentSurahLocal}
          isDownloadingSurah={audioPlayer.isDownloadingSurah}
          hasOfflineDownloadTarget={audioPlayer.offlineDownloadTarget !== null}
          onDownloadCurrentSurah={() => void audioPlayer.downloadCurrentSurah()}
          onStartPlayback={(nextRange) =>
            void audioPlayer.startPlayback(nextRange)
          }
          onPause={audioPlayer.pause}
          onResume={() => void audioPlayer.resume()}
          onStop={audioPlayer.stop}
          onNextAyah={() => void audioPlayer.nextAyah()}
          onPrevAyah={() => void audioPlayer.prevAyah()}
          onSetRange={audioPlayer.setRange}
          onSetHifzRepeat={audioPlayer.setHifzRepeat}
          sleepTimer={audioPlayer.sleepTimer}
          onSetSleepTimer={audioPlayer.setSleepTimer}
          onSetTimingLevel={(level) => void audioPlayer.setPreferredTimingLevel(level)}
          onOpenReciterPicker={() => setIsReciterPickerOpen(true)}
            onDismissError={audioPlayer.clearError}
          />
        ) : null}

        <TasmeeSetupDialog
          open={isTasmeeSetupOpen}
          isSpreadMode={mode === "spread"}
          currentPage={currentPage}
          modelStatus={tasmee.modelStatus}
          calibrationSummary={tasmee.calibrationSummary}
          recentSessions={tasmee.recentSessions}
          weakSpots={tasmee.weakSpots}
          onOpenChange={setIsTasmeeSetupOpen}
          onOpenModelDialog={() => {
            setIsTasmeeModelOpen(true);
            void tasmee.checkModelStatus();
          }}
          onStartSession={(config) => void tasmee.startSession(config)}
          onStartSilentPeek={handleStartSilentPeek}
          onOpenSessionReview={(id) => void tasmee.openSavedSessionReview(id)}
          onDeleteAllSessions={tasmee.clearAllSavedSessions}
        />

        {isAndroid && (
          <MobileTasmeeStartSheet
            open={isMobileTasmeeStartOpen}
            onOpenChange={setIsMobileTasmeeStartOpen}
            currentPage={currentPage}
            isModelReady={tasmee.modelStatus === "ready"}
            onOpenModelDialog={() => {
              setIsTasmeeModelOpen(true);
              void tasmee.checkModelStatus();
            }}
            onStartSession={(config) => {
              if (radioPlayer.isActive) {
                radioPlayer.stop();
              }
              if (audioPlayer.status !== "closed") {
                audioPlayer.stop();
              }
              void tasmee.startSession(config);
            }}
            onStartSilentPeek={handleStartSilentPeek}
          />
        )}

        {isAndroid && (
          <MobileBookmarksDialog
            open={isMobileBookmarksOpen}
            onOpenChange={setIsMobileBookmarksOpen}
            bookmarks={bookmarks}
            isLoading={isLoadingBookmarks}
            error={bookmarksError}
            onJumpToAyah={handleJumpToAyah}
            onCreateBookmark={createBookmark}
            onUpdateBookmark={updateBookmark}
            onDeleteBookmark={deleteBookmark}
          />
        )}

        {isAndroid && (
          <MobileVerseSheet
            ayah={mobileVerseSheetAyah}
            onClose={() => setMobileVerseSheetAyah(null)}
            onCopy={(ayah) => void handleCopyAyahs([ayah])}
            onOpenTafsir={(ayah) => handleOpenTafsirForAyahs([ayah])}
            onPlay={(ayah) =>
              requestAudioAction({
                range: {
                  startSurah: ayah.surah,
                  startAyah: ayah.ayah,
                  endSurah: ayah.surah,
                  endAyah: ayah.ayah,
                },
              })
            }
          />
        )}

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

        <CopyAsImageDialog
          ayahs={imageExportAyahs}
          activeMushafId={activeMushafId}
          mushafDisabledTajweedFamilies={disabledTajweedFamilies}
          onClose={() => setImageExportAyahs(null)}
        />

        {isAndroid && (
          <MobileAudioSheet
            open={isMobileAudioSheetOpen}
            onOpenChange={setIsMobileAudioSheetOpen}
            currentPage={currentPage}
            isPlayingOrPaused={
              audioPlayer.status === "playing" || audioPlayer.status === "paused"
            }
            recitation={audioPlayer.recitation}
            range={audioPlayer.range}
            hifzRepeat={audioPlayer.hifzRepeat}
            effectiveTimingLevel={audioPlayer.effectiveTimingLevel}
            availableTimingLevels={audioPlayer.availableTimingLevels}
            isRadioActive={radioPlayer.isActive}
            isRadioLoading={radioPlayer.isLoading}
            onToggleRadio={radioPlayer.toggle}
            onOpenReciterPicker={() => setIsReciterPickerOpen(true)}
            onSetHifzRepeat={audioPlayer.setHifzRepeat}
            sleepTimer={audioPlayer.sleepTimer}
            onSetSleepTimer={audioPlayer.setSleepTimer}
            onSetTimingLevel={(level) =>
              void audioPlayer.setPreferredTimingLevel(level)
            }
            onStartOrApply={(nextRange) => {
              if (radioPlayer.isActive) {
                radioPlayer.toggle();
              }
              void audioPlayer.startPlayback(nextRange);
            }}
          />
        )}

        <ReciterPickerDialog
          currentSurah={activePageSurah}
          open={isReciterPickerOpen}
          recitations={audioPlayer.recitations}
          selectedCode={audioPlayer.recitation?.code ?? null}
          activeMushafId={activeMushafId}
          installedMushafIds={installedMushafs.map((mushaf) => mushaf.id)}
          availableManifestMushafIds={[
            "hafs",
            "warsh_madani",
            "qalon_madani",
            "shubah_madani",
            "douri_madani",
          ]}
          onOpenChange={setIsReciterPickerOpen}
          onSelectRecitation={(item) => void audioPlayer.selectRecitation(item)}
          onToggleFavorite={(code) => {
            void audioToggleFavoriteRecitation(code).then(() =>
              audioPlayer.loadCatalogueAndPrefs(),
            );
          }}
          onSwitchMushaf={handleActivateMushaf}
          onOpenMushafDownloads={() => {
            setResourcesInitialTab("mushaf");
            setIsResourcesOpen(true);
          }}
        />

        <AlertDialog
          open={mutualExclusionPrompt !== null}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) {
              setMutualExclusionPrompt(null);
            }
          }}
        >
          <AlertDialogContent dir="rtl">
            <AlertDialogHeader>
              <AlertDialogTitle>
                {mutualExclusionPrompt?.kind === "stop_audio_for_tasmee"
                  ? "إيقاف مشغل التلاوة لبدء التسميع؟"
                  : "إيقاف التسميع لبدء التلاوة؟"}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {mutualExclusionPrompt?.kind === "stop_audio_for_tasmee"
                  ? "التسميع والتلاوة لا يعملان معاً. سيتم إيقاف مشغل التلاوة ثم فتح إعداد التسميع."
                  : "التسميع والتلاوة لا يعملان معاً. سيتم إيقاف جلسة التسميع الحالية ثم تشغيل التلاوة."}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>إلغاء</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => void handleMutualExclusionConfirm()}
              >
                متابعة
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <ResourcesDialog
          open={isResourcesOpen}
          initialTab={resourcesInitialTab}
          currentSurah={activePageSurah}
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
          onOpenBackupRestore={() => {
            setIsAboutOpen(false);
            setIsBackupDialogOpen(true);
          }}
        />

        <BackupRestoreDialog
          open={isBackupDialogOpen}
          onOpenChange={setIsBackupDialogOpen}
        />

        <TajweedSettingsDialog
          open={isTajweedSettingsOpen}
          onOpenChange={setIsTajweedSettingsOpen}
          settings={tajweedSettings.settings}
          onChange={tajweedSettings.setSettings}
        />

        {playingAyahLocation &&
          playingSurah !== null &&
          playingAyah !== null &&
          playingAyahLocation.surah === playingSurah &&
          playingAyahLocation.ayah === playingAyah &&
          playingAyahLocation.isRadio === playingIsRadio &&
          playingAyahLocation.page !== currentPage &&
          !tasmee.isActive && (
            <NowPlayingPill
              surah={playingAyahLocation.surah}
              ayah={playingAyahLocation.ayah}
              reciterName={playingAyahLocation.reciterName}
              isRadio={playingAyahLocation.isRadio}
              onJump={handleJumpToPlayingAyah}
            />
          )}

        {isSilentPeekActive && (
          <SilentPeekBar
            onHideAll={() =>
              setSilentPeekRevealed({ page: currentPage, words: new Set<string>() })
            }
            onExit={() => {
              setIsSilentPeekActive(false);
              setSilentPeekRevealed({ page: 0, words: new Set<string>() });
            }}
          />
        )}
      </div>
    </TooltipProvider>
  );
}

export default App;
