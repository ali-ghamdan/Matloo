import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  ArrowDownToLineIcon,
  CheckIcon,
  HardDriveIcon,
  HeadphonesIcon,
  Loader2Icon,
  PauseIcon,
  SearchIcon,
  StarIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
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
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SURAHS, normalizeArabicFilter } from "@/data/quran-metadata";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import {
  audioCancelRecitationDownload,
  audioDeleteRecitation,
  audioDeleteSurah,
  audioDownloadRecitation,
  audioDownloadSurah,
  audioEstimateRecitationSize,
  audioListDownloadedSurahs,
  audioListOfflineRecitations,
  audioListRecitations,
  audioPauseRecitationDownload,
  audioToggleFavoriteRecitation,
  type AudioDownloadProgress,
  type CachedRecitationDto,
  type OfflineRecitationDto,
  type OfflineSurahStatusDto,
} from "@/lib/ipc";
import {
  formatRecitationStyleAr,
  parseCoverageJson,
  type AudioQualityTier,
} from "@/lib/mp3quran";
import { cn } from "@/lib/utils";

export interface RecitationsResourceTabProps {
  active: boolean;
  isOffline: boolean;
  currentSurah: number;
}

type ReciterFilter = "all" | "favorites" | "installed";

const TIER_OPTIONS: { value: AudioQualityTier; label: string }[] = [
  { value: "original", label: "الجودة الأصلية" },
  { value: "mp3_64", label: "MP3 ٦٤ ك.ب" },
  { value: "opus_48", label: "Opus ٤٨ ك.ب" },
];

const TIER_LABELS: Record<AudioQualityTier, string> = {
  original: "الجودة الأصلية",
  mp3_64: "MP3 ٦٤ ك.ب",
  opus_48: "Opus ٤٨ ك.ب",
};

function formatBytesAr(bytes: number): string {
  if (bytes <= 0) {
    return "٠ بايت";
  }
  const units = ["بايت", "ك.ب", "م.ب", "ج.ب"];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const formatted =
    unitIndex === 0 ? String(Math.round(value)) : value.toFixed(1);
  return `${toArabicNumbers(formatted)} ${units[unitIndex]}`;
}

function keyFor(recitationCode: string, tier: string): string {
  return `${recitationCode}:${tier}`;
}

function defaultTierFor(item: CachedRecitationDto): AudioQualityTier {
  try {
    const parsed = JSON.parse(item.audioJson) as {
      files?: Record<string, string>;
    };
    if (parsed.files?.opus_48) return "opus_48";
    if (parsed.files?.mp3_64) return "mp3_64";
  } catch {
    // Fallback to original below.
  }
  return "original";
}

interface DownloadConfirmState {
  reciter: CachedRecitationDto;
  tier: AudioQualityTier;
  requestKey: string;
}

interface ReciterSidebarItemProps {
  code: string;
  reciterName: string;
  riwayahName: string;
  styleLabel: string;
  isFavorite: boolean;
  isSelected: boolean;
  downloadedBytes: number;
  downloadStatus?: string;
  downloadPercent?: number;
  onSelect: (code: string) => void;
  onToggleFavorite: (code: string) => void;
}

const ReciterSidebarItem = memo(function ReciterSidebarItem({
  code,
  reciterName,
  riwayahName,
  styleLabel,
  isFavorite,
  isSelected,
  onSelect,
  onToggleFavorite,
}: ReciterSidebarItemProps) {
  return (
    <div
      className={cn(
        "flex items-start gap-1.5 rounded-md border p-2 transition-colors duration-150 ease-out motion-reduce:transition-none [content-visibility:auto] [contain-intrinsic-size:auto_68px]",
        isSelected
          ? "border-primary/60 bg-card text-foreground"
          : "border-transparent text-muted-foreground hover:bg-card/60 hover:text-foreground",
      )}
    >
      <button
        type="button"
        role="tab"
        aria-selected={isSelected}
        onClick={() => onSelect(code)}
        className="flex min-w-0 flex-1 flex-col gap-1 text-start focus-visible:outline-2 focus-visible:outline-ring"
      >
        <span className="truncate text-[0.875rem] font-medium text-foreground">
          {reciterName}
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="truncate text-[0.75rem] text-muted-foreground">
            {riwayahName}
          </span>
          {styleLabel && (
            <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[0.6875rem] font-medium text-primary">
              {styleLabel}
            </span>
          )}
        </div>
      </button>

      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        onClick={() => void onToggleFavorite(code)}
        aria-label={
          isFavorite
            ? `إزالة ${reciterName} من المفضلة`
            : `تثبيت ${reciterName} في المفضلة`
        }
        aria-pressed={isFavorite}
        className="size-11 shrink-0 text-muted-foreground hover:text-amber-400 sm:size-6"
      >
        <StarIcon
          className={cn(
            "size-3.5",
            isFavorite && "fill-amber-400 text-amber-400",
          )}
        />
      </Button>
    </div>
  );
});

interface SurahRowItemProps {
  surahNumber: number;
  surahName: string;
  ayahCount: number;
  isCurrent: boolean;
  isDownloaded: boolean;
  fileSizeBytes: number;
  isBusy: boolean;
  isOffline: boolean;
  isRecitationDownloading: boolean;
  onDownload: (surah: number) => void;
  onDelete: (surah: number) => void;
}

const SurahRowItem = memo(function SurahRowItem({
  surahNumber,
  surahName,
  ayahCount,
  isCurrent,
  isDownloaded,
  fileSizeBytes,
  isBusy,
  isOffline,
  isRecitationDownloading,
  onDownload,
  onDelete,
}: SurahRowItemProps) {
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-2 rounded-md border px-3 py-2 transition-colors duration-150 ease-out motion-reduce:transition-none [content-visibility:auto] [contain-intrinsic-size:auto_52px]",
        isCurrent
          ? "border-primary/50 bg-primary/10"
          : "border-border bg-card/70",
      )}
    >
      <div className="flex min-w-0 flex-col">
        <span className="truncate text-[0.875rem] font-medium text-foreground">
          {toArabicNumbers(surahNumber)}. {surahName}
        </span>
        <span className="text-[0.75rem] tabular-nums text-muted-foreground">
          {isDownloaded
            ? formatBytesAr(fileSizeBytes)
            : `${toArabicNumbers(ayahCount)} آية`}
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {isRecitationDownloading ? (
          <Loader2Icon className="size-4 animate-spin text-primary" />
        ) : isDownloaded ? (
          <>
            <span
              aria-label="محمّلة"
              className="inline-flex size-6 items-center justify-center rounded-md text-primary"
            >
              <CheckIcon className="size-3.5" />
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={isBusy}
              onClick={() => void onDelete(surahNumber)}
              aria-label={`حذف سورة ${surahName}`}
              className="size-11 text-muted-foreground hover:text-destructive sm:size-6"
            >
              <Trash2Icon className="size-3.5" />
            </Button>
          </>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            disabled={isOffline || isBusy}
            onClick={() => void onDownload(surahNumber)}
            aria-label={`تنزيل سورة ${surahName}`}
            className="size-11 text-muted-foreground hover:text-primary sm:size-6"
          >
            <ArrowDownToLineIcon className="size-3.5" />
          </Button>
        )}
      </div>
    </div>
  );
});

export function RecitationsResourceTab({
  active,
  isOffline,
  currentSurah,
}: RecitationsResourceTabProps) {
  const [recitationsState, setRecitationsState] = useState<{
    loaded: boolean;
    items: CachedRecitationDto[];
    error: string | null;
  }>({ loaded: false, items: [], error: null });
  const [offline, setOffline] = useState<OfflineRecitationDto[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [reciterFilter, setReciterFilter] = useState<ReciterFilter>("all");
  const [styleFilter, setStyleFilter] = useState<string>("all");
  const [riwayahFilter, setRiwayahFilter] = useState<string>("all");
  const [selectedCode, setSelectedCode] = useState<string | null>(null);
  const [tiers, setTiers] = useState<Record<string, AudioQualityTier>>({});
  const [progress, setProgress] = useState<
    Record<string, AudioDownloadProgress>
  >({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [surahState, setSurahState] = useState<{
    key: string;
    map: Record<number, OfflineSurahStatusDto>;
  }>({ key: "", map: {} });
  const [confirmDownload, setConfirmDownload] =
    useState<DownloadConfirmState | null>(null);
  const [estimatedSize, setEstimatedSize] = useState<{
    key: string;
    status: "loading" | "ready";
    bytes: number | null;
  } | null>(null);
  const [confirmDeleteFull, setConfirmDeleteFull] = useState<{
    reciter: CachedRecitationDto;
    tier: AudioQualityTier;
  } | null>(null);

  const isLoadingRecitations =
    active && isTauri() && !recitationsState.loaded && !recitationsState.error;
  const recitationsError = recitationsState.error;

  const loadSurahStatuses = useCallback(
    async (recitationCode: string, tier: AudioQualityTier) => {
      if (!isTauri()) return;
      const key = keyFor(recitationCode, tier);
      try {
        const rows = await audioListDownloadedSurahs(recitationCode, tier);
        const map: Record<number, OfflineSurahStatusDto> = {};
        for (const row of rows) {
          map[row.surah] = row;
        }
        setSurahState({ key, map });
      } catch {
        // Surah statuses are best-effort.
        setSurahState({ key, map: {} });
      }
    },
    [],
  );

  const refreshOffline = useCallback(async () => {
    if (!isTauri()) return;
    try {
      setOffline(await audioListOfflineRecitations());
    } catch {
      // Offline tracking is best-effort.
    }
  }, []);

  const retryLoadRecitations = useCallback(async () => {
    if (!isTauri()) return;
    setRecitationsState((prev) => ({ loaded: false, items: prev.items, error: null }));
    try {
      const items = await audioListRecitations();
      setRecitationsState({ loaded: true, items, error: null });
    } catch {
      setRecitationsState((prev) => ({
        loaded: true,
        items: prev.items,
        error: "تعذّر تحميل قائمة القراء.",
      }));
    }
  }, []);

  useEffect(() => {
    if (!active || !isTauri()) {
      return;
    }
    let cancelled = false;

    audioListOfflineRecitations()
      .then((rows) => {
        if (!cancelled) {
          setOffline(rows);
        }
      })
      .catch(() => {});

    if (!recitationsState.loaded) {
      audioListRecitations()
        .then((items) => {
          if (!cancelled) {
            setRecitationsState({ loaded: true, items, error: null });
          }
        })
        .catch(() => {
          if (!cancelled) {
            setRecitationsState((prev) => ({
              loaded: true,
              items: prev.items,
              error: "تعذّر تحميل قائمة القراء.",
            }));
          }
        });
    }

    return () => {
      cancelled = true;
    };
  }, [active, recitationsState.loaded]);

  const offlineByKey = useMemo(() => {
    const map = new Map<string, OfflineRecitationDto>();
    for (const row of offline) {
      map.set(keyFor(row.recitationCode, row.tier), row);
    }
    return map;
  }, [offline]);

  const offlineByCode = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of offline) {
      map.set(
        row.recitationCode,
        (map.get(row.recitationCode) ?? 0) + row.totalBytes,
      );
    }
    return map;
  }, [offline]);

  const offlineRecitationCodes = useMemo(() => {
    const set = new Set<string>();
    for (const row of offline) {
      if (row.surahCount > 0 || row.totalBytes > 0) {
        set.add(row.recitationCode);
      }
    }
    return set;
  }, [offline]);

  const totalUsedBytes = useMemo(
    () => offline.reduce((sum, row) => sum + row.totalBytes, 0),
    [offline],
  );

  const indexedRecitations = useMemo(() => {
    return recitationsState.items.map((item) => {
      const styleLabel = formatRecitationStyleAr(item.style) ?? "";
      const normalizedSearch = normalizeArabicFilter(
        `${item.reciterName} ${item.riwayahName} ${styleLabel}`,
      );
      return { item, normalizedSearch, styleLabel };
    });
  }, [recitationsState.items]);

  const styleOptions = useMemo(() => {
    const keys = new Set<string>();
    for (const entry of indexedRecitations) {
      const key = entry.item.style?.trim().toLowerCase();
      if (key) {
        keys.add(key);
      }
    }
    return [...keys]
      .map((key) => ({
        value: key,
        label: formatRecitationStyleAr(key) ?? key,
      }))
      .sort((a, b) => a.label.localeCompare(b.label, "ar"));
  }, [indexedRecitations]);

  const riwayahOptions = useMemo(() => {
    const values = new Set<string>();
    for (const entry of indexedRecitations) {
      const value = entry.item.riwayahName.trim();
      if (value) {
        values.add(value);
      }
    }
    return [...values].sort((a, b) => a.localeCompare(b, "ar"));
  }, [indexedRecitations]);

  const sortedAndFilteredReciters = useMemo(() => {
    const raw = searchQuery.trim();
    const normalizedQuery = normalizeArabicFilter(raw);
    const lower = raw.toLowerCase();

    const filtered = indexedRecitations.filter((entry) => {
      const item = entry.item;
      if (reciterFilter === "favorites" && !item.isFavorite) {
        return false;
      }
      if (
        reciterFilter === "installed" &&
        !offlineRecitationCodes.has(item.code)
      ) {
        return false;
      }
      if (
        styleFilter !== "all" &&
        (item.style?.trim().toLowerCase() ?? "") !== styleFilter
      ) {
        return false;
      }
      if (
        riwayahFilter !== "all" &&
        item.riwayahName.trim() !== riwayahFilter
      ) {
        return false;
      }
      if (!raw) return true;
      return (
        (normalizedQuery.length > 0 &&
          entry.normalizedSearch.includes(normalizedQuery)) ||
        item.code.toLowerCase().includes(lower)
      );
    });

    return filtered
      .toSorted((a, b) => {
        if (a.item.isFavorite !== b.item.isFavorite) {
          return a.item.isFavorite ? -1 : 1;
        }
        return a.item.reciterName.localeCompare(b.item.reciterName, "ar");
      })
      .map((entry) => entry.item);
  }, [
    indexedRecitations,
    offlineRecitationCodes,
    reciterFilter,
    riwayahFilter,
    searchQuery,
    styleFilter,
  ]);

  const hasActiveFilters =
    searchQuery.trim() !== "" ||
    reciterFilter !== "all" ||
    styleFilter !== "all" ||
    riwayahFilter !== "all";

  const resetFilters = useCallback(() => {
    setSearchQuery("");
    setReciterFilter("all");
    setStyleFilter("all");
    setRiwayahFilter("all");
  }, []);

  const activeReciter = useMemo(() => {
    if (sortedAndFilteredReciters.length === 0) return null;
    if (selectedCode) {
      const found = sortedAndFilteredReciters.find(
        (r) => r.code === selectedCode,
      );
      if (found) return found;
    }
    return sortedAndFilteredReciters[0];
  }, [selectedCode, sortedAndFilteredReciters]);

  const activeTier = activeReciter
    ? (tiers[activeReciter.code] ?? defaultTierFor(activeReciter))
    : "original";

  useEffect(() => {
    if (!active || !isTauri() || !activeReciter) return;
    const code = activeReciter.code;
    const key = keyFor(code, activeTier);
    let cancelled = false;

    audioListDownloadedSurahs(code, activeTier)
      .then((rows) => {
        if (cancelled) return;
        const map: Record<number, OfflineSurahStatusDto> = {};
        for (const row of rows) {
          map[row.surah] = row;
        }
        setSurahState({ key, map });
      })
      .catch(() => {
        if (!cancelled) {
          setSurahState({ key, map: {} });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [active, activeReciter, activeTier]);

  const lastProgressFlushRef = useRef<Record<string, number>>({});

  useEffect(() => {
    if (!active || !isTauri()) return;
    let unlisten: (() => void) | null = null;
    listen<AudioDownloadProgress>("audio-download-progress", (event) => {
      const payload = event.payload;
      const key = keyFor(payload.recitationCode, payload.tier);
      const state = payload.state as string;
      const isTerminal =
        state === "completed" ||
        state === "paused" ||
        state === "cancelled" ||
        state === "failed";

      if (state === "downloading") {
        const now = performance.now();
        if (now - (lastProgressFlushRef.current[key] ?? 0) < 150) {
          return;
        }
        lastProgressFlushRef.current[key] = now;
      } else if (isTerminal) {
        delete lastProgressFlushRef.current[key];
      }

      setProgress((prev) => ({ ...prev, [key]: payload }));
      if (payload.surah != null) {
        const surah = payload.surah;
        setSurahState((prev) => {
          const existing = prev.key === key ? prev.map : {};
          const status: OfflineSurahStatusDto["status"] =
            payload.state === "completed"
              ? "downloaded"
              : payload.state === "paused"
                ? (existing[surah]?.status ?? "downloading")
                : "downloading";
          return {
            key,
            map: {
              ...existing,
              [surah]: {
                surah,
                status,
                bytes: existing[surah]?.bytes ?? 0,
              },
            },
          };
        });
      }
      if (isTerminal) {
        void refreshOffline();
        if (
          activeReciter &&
          payload.recitationCode === activeReciter.code &&
          payload.tier === activeTier
        ) {
          void loadSurahStatuses(
            payload.recitationCode,
            payload.tier as AudioQualityTier,
          );
        }
      }
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});

    return () => {
      unlisten?.();
    };
  }, [active, activeReciter, activeTier, loadSurahStatuses, refreshOffline]);

  const handleSelectReciter = useCallback((code: string) => {
    setSelectedCode(code);
  }, []);

  const handleToggleFavorite = useCallback(async (code: string) => {
    if (!isTauri()) return;
    try {
      const nextFav = await audioToggleFavoriteRecitation(code);
      setRecitationsState((prev) => ({
        ...prev,
        items: prev.items.map((item) =>
          item.code === code ? { ...item, isFavorite: nextFav } : item,
        ),
      }));
    } catch {
      // Ignore favorite toggle failures.
    }
  }, []);

  const handleOpenFullDownloadConfirm = (
    reciter: CachedRecitationDto,
    tier: AudioQualityTier,
  ) => {
    const requestKey = `${reciter.code}:${tier}:${Date.now()}`;
    setConfirmDownload({ reciter, tier, requestKey });
    setEstimatedSize({ key: requestKey, status: "loading", bytes: null });

    if (!isTauri()) return;
    void audioEstimateRecitationSize(reciter.code, tier)
      .then((bytes) => {
        setEstimatedSize((prev) =>
          prev?.key === requestKey
            ? { key: requestKey, status: "ready", bytes }
            : prev,
        );
      })
      .catch(() => {
        setEstimatedSize((prev) =>
          prev?.key === requestKey
            ? { key: requestKey, status: "ready", bytes: null }
            : prev,
        );
      });
  };

  const handleConfirmFullDownload = async () => {
    if (!confirmDownload) return;
    const { reciter, tier } = confirmDownload;
    setConfirmDownload(null);

    const key = keyFor(reciter.code, tier);
    setBusyKey(key);
    setErrorMessage(null);
    try {
      await audioDownloadRecitation(reciter.code, tier);
      await refreshOffline();
      await loadSurahStatuses(reciter.code, tier);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : String(error ?? "");
      if (!message.toLowerCase().includes("cancelled")) {
        setErrorMessage("تعذّر إكمال التنزيل. يمكنك استئنافه لاحقاً.");
      }
      await refreshOffline();
      await loadSurahStatuses(reciter.code, tier);
    } finally {
      setBusyKey(null);
      setProgress((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const handlePause = async (recitationCode: string, tier: AudioQualityTier) => {
    try {
      await audioPauseRecitationDownload(recitationCode, tier);
    } catch {
      // Ignore if already ended.
    }
  };

  const handleCancel = async (recitationCode: string, tier: AudioQualityTier) => {
    const key = keyFor(recitationCode, tier);
    setBusyKey(key);
    try {
      await audioCancelRecitationDownload(recitationCode, tier);
      await refreshOffline();
      await loadSurahStatuses(recitationCode, tier);
    } finally {
      setBusyKey(null);
      setProgress((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const handleDeleteFullRecitation = async (
    recitationCode: string,
    tier: AudioQualityTier,
  ) => {
    const key = keyFor(recitationCode, tier);
    setBusyKey(key);
    try {
      await audioDeleteRecitation(recitationCode, tier);
      await refreshOffline();
      setSurahState((prev) =>
        prev.key === key ? { key: "", map: {} } : prev,
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleDownloadSurah = useCallback(
    async (
      reciter: CachedRecitationDto,
      surah: number,
      tier: AudioQualityTier,
    ) => {
      const key = keyFor(reciter.code, tier);
      setBusyKey(`${key}:${surah}`);
      setErrorMessage(null);
      try {
        await audioDownloadSurah(reciter.code, surah, tier);
        await refreshOffline();
        await loadSurahStatuses(reciter.code, tier);
      } catch (error) {
        const message =
          error instanceof Error ? error.message : String(error ?? "");
        if (!message.toLowerCase().includes("cancelled")) {
          setErrorMessage("تعذّر تنزيل السورة. يمكنك المحاولة لاحقاً.");
        }
        await refreshOffline();
        await loadSurahStatuses(reciter.code, tier);
      } finally {
        setBusyKey(null);
        setProgress((prev) => {
          const next = { ...prev };
          delete next[key];
          return next;
        });
      }
    },
    [loadSurahStatuses, refreshOffline],
  );

  const handleDeleteSurah = useCallback(
    async (
      recitationCode: string,
      surah: number,
      tier: AudioQualityTier,
    ) => {
      const key = keyFor(recitationCode, tier);
      setBusyKey(`${key}:${surah}`);
      try {
        await audioDeleteSurah(recitationCode, surah, tier);
        await refreshOffline();
        await loadSurahStatuses(recitationCode, tier);
      } finally {
        setBusyKey(null);
      }
    },
    [loadSurahStatuses, refreshOffline],
  );

  const handleDownloadSurahForActive = useCallback(
    (surah: number) => {
      if (!activeReciter) return;
      void handleDownloadSurah(activeReciter, surah, activeTier);
    },
    [activeReciter, activeTier, handleDownloadSurah],
  );

  const handleDeleteSurahForActive = useCallback(
    (surah: number) => {
      if (!activeReciter) return;
      void handleDeleteSurah(activeReciter.code, surah, activeTier);
    },
    [activeReciter, activeTier, handleDeleteSurah],
  );

  const activeKey = activeReciter ? keyFor(activeReciter.code, activeTier) : "";
  const activeOffline = activeKey ? offlineByKey.get(activeKey) : undefined;
  const activeProgress = activeKey ? progress[activeKey] : undefined;
  const isDownloadingFull =
    Boolean(activeProgress) && activeProgress?.state === "downloading";
  const activeSurahMap =
    surahState.key === activeKey ? surahState.map : {};
  const loadingSurahs = Boolean(activeKey) && surahState.key !== activeKey;
  const activeCoverageJson = activeReciter?.coverageJson;
  const activeCoverageInfo = useMemo(() => {
    if (!activeCoverageJson) {
      return { complete: true, surahs: new Set<number>() };
    }
    const parsed = parseCoverageJson(activeCoverageJson);
    return { complete: parsed.complete, surahs: new Set(parsed.surahs) };
  }, [activeCoverageJson]);
  const coveredSurahSet = activeCoverageInfo.surahs;
  const chaptersToShow = activeCoverageInfo.complete
    ? SURAHS
    : SURAHS.filter((s) => coveredSurahSet.has(s.number));
  const activeStyleAr = activeReciter
    ? formatRecitationStyleAr(activeReciter.style)
    : null;
  const hasDownloadedSurahs = Boolean(
    activeOffline &&
      (activeOffline.surahCount > 0 || activeOffline.totalBytes > 0),
  );

  const activeConfirmEstimate =
    confirmDownload && estimatedSize?.key === confirmDownload.requestKey
      ? estimatedSize
      : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {errorMessage && (
        <div
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-[0.8125rem] text-destructive"
        >
          {errorMessage}
        </div>
      )}

      {/* Scoped Search + Filter Chips */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <SearchIcon
            aria-hidden="true"
            className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground sm:size-3.5"
          />
          <Input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ابحث عن قارئ أو رواية أو نوع تلاوة..."
            aria-label="ابحث في التلاوات"
            className="h-11 ps-9 pe-11 text-base sm:h-8 sm:ps-8 sm:pe-8 sm:text-sm"
          />
          {searchQuery && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              onClick={() => setSearchQuery("")}
              aria-label="مسح البحث"
              className="absolute end-0 top-1/2 size-11 -translate-y-1/2 text-muted-foreground hover:text-foreground sm:end-1.5 sm:size-6"
            >
              <XIcon className="size-3.5" />
            </Button>
          )}
        </div>

        <div
          className="flex max-w-full items-center gap-1 overflow-x-auto"
          role="group"
          aria-label="تصفية القراء"
        >
          {(
            [
              { id: "all", label: "الكل" },
              { id: "favorites", label: "المفضلة" },
              { id: "installed", label: "المثبتة" },
            ] as const
          ).map((chip) => (
            <Button
              key={chip.id}
              type="button"
              size="sm"
              variant={reciterFilter === chip.id ? "secondary" : "ghost"}
              onClick={() => setReciterFilter(chip.id)}
              className="min-h-11 shrink-0 sm:min-h-8"
            >
              {chip.id === "favorites" && (
                <StarIcon className="size-3.5 fill-amber-400 text-amber-400" />
              )}
              {chip.label}
            </Button>
          ))}
        </div>

        <Select
          value={styleFilter}
          onValueChange={(value) => {
            if (value) setStyleFilter(value);
          }}
        >
          <SelectTrigger
            size="sm"
            aria-label="نوع التلاوة"
            className="min-h-11 w-[150px] sm:min-h-8"
          >
            <SelectValue>
              {styleFilter === "all"
                ? "كل الأنواع"
                : (styleOptions.find((o) => o.value === styleFilter)?.label ??
                  styleFilter)}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="all">كل الأنواع</SelectItem>
              {styleOptions.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        <Select
          value={riwayahFilter}
          onValueChange={(value) => {
            if (value) setRiwayahFilter(value);
          }}
        >
          <SelectTrigger
            size="sm"
            aria-label="الرواية"
            className="w-[150px]"
          >
            <SelectValue>
              {riwayahFilter === "all" ? "كل الروايات" : riwayahFilter}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="all">كل الروايات</SelectItem>
              {riwayahOptions.map((option) => (
                <SelectItem key={option} value={option}>
                  {option}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        {hasActiveFilters && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={resetFilters}
            className="text-muted-foreground hover:text-foreground"
          >
            مسح الفلاتر
          </Button>
        )}
      </div>

      {/* Two-Pane RTL Split: Right Vertical Reciter Tabs + Left Main Chapters View */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 md:grid-cols-[280px_minmax(0,1fr)]">
        {/* Right Sidebar (Start in RTL): Vertical Reciter Tabs + Bottom Disk Usage */}
        <aside className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-border bg-sidebar">
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
            <div
              role="tablist"
              aria-orientation="vertical"
              aria-label="قائمة القراء"
              className="flex flex-col gap-1 p-2"
            >
              {isLoadingRecitations ? (
                <div
                  role="status"
                  aria-live="polite"
                  className="flex items-center justify-center gap-2 px-2 py-6 text-[0.8125rem] text-muted-foreground"
                >
                  <Loader2Icon className="size-4 animate-spin" />
                  <span>جاري تحميل قائمة القراء...</span>
                </div>
              ) : recitationsError ? (
                <div className="flex flex-col items-center gap-2 px-2 py-6 text-center">
                  <p
                    role="alert"
                    className="text-[0.8125rem] text-destructive"
                  >
                    {recitationsError}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void retryLoadRecitations()}
                  >
                    إعادة المحاولة
                  </Button>
                </div>
              ) : sortedAndFilteredReciters.length === 0 ? (
                <div className="flex flex-col items-center gap-2 px-2 py-6 text-center">
                  <p className="text-[0.8125rem] text-muted-foreground">
                    لا يوجد قراء مطابقون للبحث.
                  </p>
                  {hasActiveFilters && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={resetFilters}
                    >
                      مسح الفلاتر
                    </Button>
                  )}
                </div>
              ) : (
                sortedAndFilteredReciters.map((item) => (
                  <ReciterSidebarItem
                    key={item.code}
                    code={item.code}
                    reciterName={item.reciterName}
                    riwayahName={item.riwayahName}
                    styleLabel={formatRecitationStyleAr(item.style) ?? ""}
                    isFavorite={item.isFavorite}
                    isSelected={activeReciter?.code === item.code}
                    downloadedBytes={offlineByCode.get(item.code) ?? 0}
                    onSelect={handleSelectReciter}
                    onToggleFavorite={handleToggleFavorite}
                  />
                ))
              )}
            </div>
          </div>

          {/* Disk Usage Summary at Bottom of Right Sidebar */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border bg-background/70 px-3 py-2.5 text-[0.75rem]">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <HardDriveIcon className="size-3.5" />
              استخدام القرص
            </span>
            <span className="font-semibold tabular-nums text-foreground">
              {formatBytesAr(totalUsedBytes)}
            </span>
          </div>
        </aside>

        {/* Main View (Left / End in RTL): Top-Left Full Download + Chapters */}
        <section className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card/40">
          {!activeReciter ? (
            <div className="flex flex-1 items-center justify-center p-4">
              <Empty className="border-0 p-4">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <HeadphonesIcon />
                  </EmptyMedia>
                  <EmptyTitle>اختر قارئاً لعرض السور</EmptyTitle>
                  <EmptyDescription>
                    حدد أحد القراء من القائمة الجانبية لعرض السور وتنزيلها للاستخدام دون إنترنت.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            </div>
          ) : (
            <>
              {/* Main View Top Bar: Reciter Info + Tier Selector + Top-Left Full Download / Delete */}
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border bg-card/70 px-4 py-3">
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="truncate text-[1rem] font-semibold text-foreground">
                      {activeReciter.reciterName}
                    </h3>
                    {activeStyleAr && (
                      <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[0.75rem] font-medium text-primary">
                        {activeStyleAr}
                      </span>
                    )}
                  </div>
                  <p className="text-[0.8125rem] tabular-nums text-muted-foreground">
                    {activeReciter.riwayahName} ·{" "}
                    {toArabicNumbers(chaptersToShow.length)} سورة
                    {activeOffline &&
                      activeOffline.surahCount > 0 &&
                      ` · محمّل: ${toArabicNumbers(activeOffline.surahCount)} (${formatBytesAr(activeOffline.totalBytes)})`}
                  </p>
                </div>

                {/* Top-Left (End in RTL) Controls */}
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <Select
                    value={activeTier}
                    onValueChange={(value) => {
                      if (
                        value === "original" ||
                        value === "mp3_64" ||
                        value === "opus_48"
                      ) {
                        setTiers((prev) => ({
                          ...prev,
                          [activeReciter.code]: value,
                        }));
                      }
                    }}
                  >
                    <SelectTrigger
                      size="sm"
                      aria-label="جودة الصوت"
                      className="min-h-11 w-[145px] sm:min-h-8"
                    >
                      <SelectValue>{TIER_LABELS[activeTier]}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {TIER_OPTIONS.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>

                  {hasDownloadedSurahs && !isDownloadingFull && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={busyKey === activeKey}
                      onClick={() =>
                        setConfirmDeleteFull({
                          reciter: activeReciter,
                          tier: activeTier,
                        })
                      }
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Trash2Icon className="size-3.5" />
                      حذف التلاوة
                    </Button>
                  )}

                  {isDownloadingFull ? (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="min-h-11 sm:min-h-8"
                        onClick={() =>
                          void handlePause(activeReciter.code, activeTier)
                        }
                      >
                        <PauseIcon className="size-3.5" />
                        إيقاف مؤقت
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="size-11 sm:size-7"
                        onClick={() =>
                          void handleCancel(activeReciter.code, activeTier)
                        }
                        aria-label="إلغاء التنزيل"
                      >
                        <XIcon className="size-3.5" />
                      </Button>
                    </>
                  ) : (
                    <Button
                      type="button"
                      variant="default"
                      size="sm"
                      disabled={
                        isOffline ||
                        busyKey === activeKey ||
                        (activeOffline?.surahCount ?? 0) >=
                          chaptersToShow.length
                      }
                      onClick={() =>
                        handleOpenFullDownloadConfirm(activeReciter, activeTier)
                      }
                      className="min-h-11 transition-transform duration-150 ease-out active:not-disabled:scale-[0.96] sm:min-h-8"
                    >
                      <ArrowDownToLineIcon className="size-3.5" />
                      {(activeOffline?.surahCount ?? 0) >= chaptersToShow.length
                        ? "مكتمل التنزيل"
                        : "تنزيل المصحف كاملاً"}
                    </Button>
                  )}
                </div>
              </div>

              {isDownloadingFull && activeProgress && (
                <div
                  role="status"
                  aria-live="polite"
                  className="shrink-0 border-b border-border bg-card/40 px-4 py-2"
                >
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                    <div
                      className="h-full bg-primary transition-[width] duration-150 ease-out"
                      style={{
                        width: `${Math.min(100, Math.round(activeProgress.percent))}%`,
                      }}
                    />
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[0.75rem] tabular-nums text-muted-foreground">
                    <span>
                      سورة {toArabicNumbers(activeProgress.completedSurahs)} من{" "}
                      {toArabicNumbers(activeProgress.totalSurahs)}
                    </span>
                    <span>
                      {formatBytesAr(activeProgress.bytesDownloaded)} (
                      {toArabicNumbers(Math.round(activeProgress.percent))}٪)
                    </span>
                  </div>
                </div>
              )}

              {/* Chapters List */}
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                {loadingSurahs &&
                Object.keys(activeSurahMap).length === 0 ? (
                  <div
                    role="status"
                    aria-live="polite"
                    className="flex items-center justify-center gap-2 py-12 text-[0.8125rem] text-muted-foreground"
                  >
                    <Loader2Icon className="size-4 animate-spin" />
                    <span>جارٍ فحص السور المحمّلة...</span>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-2 lg:grid-cols-3">
                    {chaptersToShow.map((surah) => {
                      const info = activeSurahMap[surah.number];
                      return (
                        <SurahRowItem
                          key={surah.number}
                          surahNumber={surah.number}
                          surahName={surah.nameAr}
                          ayahCount={surah.ayahCount}
                          isCurrent={surah.number === currentSurah}
                          isDownloaded={info?.status === "downloaded"}
                          fileSizeBytes={info?.bytes ?? 0}
                          isBusy={busyKey !== null}
                          isOffline={isOffline}
                          isRecitationDownloading={
                            info?.status === "downloading" ||
                            busyKey === `${activeKey}:${surah.number}`
                          }
                          onDownload={handleDownloadSurahForActive}
                          onDelete={handleDeleteSurahForActive}
                        />
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </section>
      </div>

      {/* Full-Download Confirmation Dialog (Calculates Size On Demand, Never Disabled While Calculating) */}
      <Dialog
        open={confirmDownload !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmDownload(null);
        }}
      >
        <DialogContent dir="rtl" className="text-start sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>تنزيل المصحف كاملاً</DialogTitle>
            <DialogDescription>
              {confirmDownload && (
                <>
                  تنزيل تلاوة{" "}
                  <strong className="text-foreground">
                    {confirmDownload.reciter.reciterName}
                  </strong>{" "}
                  ({confirmDownload.reciter.riwayahName}) بجودة{" "}
                  {TIER_LABELS[confirmDownload.tier]}.
                </>
              )}
            </DialogDescription>
          </DialogHeader>

          <div
            role="status"
            aria-live="polite"
            className="flex items-center justify-between rounded-md border border-border bg-secondary/40 px-3 py-2.5 text-[0.8125rem]"
          >
            <span className="text-muted-foreground">الحجم التقريبي للتنزيل</span>
            <span className="flex items-center gap-1.5 font-medium tabular-nums text-foreground">
              {activeConfirmEstimate?.status === "loading" ? (
                <>
                  <Loader2Icon className="size-3.5 animate-spin text-primary" />
                  <span>جارٍ الحساب...</span>
                </>
              ) : activeConfirmEstimate?.bytes != null ? (
                formatBytesAr(activeConfirmEstimate.bytes)
              ) : (
                "غير متوفر"
              )}
            </span>
          </div>

          <DialogFooter className="gap-2 sm:justify-start">
            <Button
              type="button"
              variant="default"
              onClick={() => void handleConfirmFullDownload()}
              className="transition-transform duration-150 ease-out active:not-disabled:scale-[0.96]"
            >
              <ArrowDownToLineIcon className="size-3.5" />
              {activeConfirmEstimate?.status === "loading" ||
              activeConfirmEstimate?.bytes == null
                ? "تنزيل على أي حال"
                : `تنزيل الكل (${formatBytesAr(activeConfirmEstimate.bytes)})`}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmDownload(null)}
            >
              إلغاء
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Full Recitation Confirmation */}
      <AlertDialog
        open={confirmDeleteFull !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmDeleteFull(null);
        }}
      >
        <AlertDialogContent dir="rtl" className="text-start">
          <AlertDialogHeader>
            <AlertDialogTitle>
              حذف تلاوة «{confirmDeleteFull?.reciter.reciterName}»؟
            </AlertDialogTitle>
            <AlertDialogDescription>
              سيتم حذف جميع السور المحمّلة لهذه التلاوة بجودة{" "}
              {confirmDeleteFull ? TIER_LABELS[confirmDeleteFull.tier] : ""} من
              جهازك.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11 sm:min-h-9">إلغاء</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              className="min-h-11 sm:min-h-9"
              onClick={() => {
                if (confirmDeleteFull) {
                  void handleDeleteFullRecitation(
                    confirmDeleteFull.reciter.code,
                    confirmDeleteFull.tier,
                  );
                  setConfirmDeleteFull(null);
                }
              }}
            >
              حذف التلاوة
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
