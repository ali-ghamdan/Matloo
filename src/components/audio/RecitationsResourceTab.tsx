import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  ArrowDownToLineIcon,
  CheckIcon,
  ChevronDownIcon,
  HardDriveIcon,
  HeadphonesIcon,
  Loader2Icon,
  PauseIcon,
  PlayIcon,
  SearchIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { SURAHS, normalizeArabicFilter } from "@/data/quran-metadata";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import {
  audioCancelRecitationDownload,
  audioDeleteRecitation,
  audioDownloadRecitation,
  audioDownloadSurah,
  audioEstimateRecitationSize,
  audioListDownloadedSurahs,
  audioListOfflineRecitations,
  audioListRecitations,
  audioPauseRecitationDownload,
  type AudioDownloadProgress,
  type CachedRecitationDto,
  type OfflineRecitationDto,
  type OfflineSurahStatusDto,
} from "@/lib/ipc";
import { parseCoverageJson, type AudioQualityTier } from "@/lib/mp3quran";
import { cn } from "@/lib/utils";

export interface RecitationsResourceTabProps {
  active: boolean;
  searchQuery: string;
  isOffline: boolean;
  currentSurah: number;
}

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

/**
 * Lazily estimates the total surah file sizes for one recitation once its card
 * scrolls into view, so opening the tab never fetches the whole catalogue.
 */
function LazyRecitationSize({
  recitationCode,
  tier,
}: {
  recitationCode: string;
  tier: AudioQualityTier;
}) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const sizeKey = `${recitationCode}:${tier}`;
  const [size, setSize] = useState<{ key: string; bytes: number | null } | null>(
    null,
  );
  const bytes = size?.key === sizeKey ? size.bytes : undefined;

  useEffect(() => {
    const element = ref.current;
    if (!element || !isTauri()) {
      return;
    }
    let cancelled = false;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) {
          return;
        }
        observer.disconnect();
        void audioEstimateRecitationSize(recitationCode, tier)
          .then((bytes) => {
            if (!cancelled) {
              setSize({ key: sizeKey, bytes });
            }
          })
          .catch(() => {
            if (!cancelled) {
              setSize({ key: sizeKey, bytes: null });
            }
          });
      },
      { rootMargin: "120px" },
    );
    observer.observe(element);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [recitationCode, sizeKey, tier]);

  const fillPercent =
    bytes != null && bytes > 0
      ? Math.min(100, Math.max(4, (bytes / (1_500 * 1024 * 1024)) * 100))
      : 0;

  return (
    <span ref={ref} className="inline-flex items-center gap-2 tabular-nums">
      <span>
        {bytes === undefined
          ? "…"
          : bytes === null
            ? "غير معروف"
            : formatBytesAr(bytes)}
      </span>
      {bytes != null && bytes > 0 && (
        <span
          aria-hidden="true"
          className="h-1 w-24 overflow-hidden rounded-full bg-secondary"
        >
          <span
            className="block h-full bg-primary"
            style={{ width: `${fillPercent}%` }}
          />
        </span>
      )}
    </span>
  );
}

export function RecitationsResourceTab({
  active,
  searchQuery,
  isOffline,
  currentSurah,
}: RecitationsResourceTabProps) {
  const [recitations, setRecitations] = useState<CachedRecitationDto[]>([]);
  const [offline, setOffline] = useState<OfflineRecitationDto[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [tiers, setTiers] = useState<Record<string, AudioQualityTier>>({});
  const [progress, setProgress] = useState<Record<string, AudioDownloadProgress>>(
    {},
  );
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
  const [surahStatuses, setSurahStatuses] = useState<
    Record<string, Record<number, OfflineSurahStatusDto>>
  >({});
  const [loadingSurahsKey, setLoadingSurahsKey] = useState<string | null>(null);
  const loadedRef = useRef(false);

  const loadSurahStatuses = useCallback(
    async (recitationCode: string, tier: AudioQualityTier) => {
      if (!isTauri()) {
        return;
      }
      try {
        const rows = await audioListDownloadedSurahs(recitationCode, tier);
        const map: Record<number, OfflineSurahStatusDto> = {};
        for (const row of rows) {
          map[row.surah] = row;
        }
        const key = keyFor(recitationCode, tier);
        setSurahStatuses((prev) => ({ ...prev, [key]: map }));
      } catch {
        // Surah statuses are best-effort; the grid defaults to "none".
      }
    },
    [],
  );

  const refreshOffline = useCallback(async () => {
    if (!isTauri()) {
      return;
    }
    try {
      setOffline(await audioListOfflineRecitations());
    } catch {
      // Offline tracking is best-effort; the catalogue still renders.
    }
  }, []);

  useEffect(() => {
    if (!active || !isTauri()) {
      return;
    }
    audioListOfflineRecitations()
      .then((rows) => setOffline(rows))
      .catch(() => {});
    if (loadedRef.current) {
      return;
    }
    loadedRef.current = true;
    setIsLoading(true);
    audioListRecitations()
      .then((items) => setRecitations(items))
      .catch(() => setErrorMessage("تعذّر تحميل قائمة التلاوات."))
      .finally(() => setIsLoading(false));
  }, [active]);

  useEffect(() => {
    if (!active || !isTauri()) {
      return;
    }
    let unlisten: (() => void) | null = null;
    listen<AudioDownloadProgress>("audio-download-progress", (event) => {
      const payload = event.payload;
      const key = keyFor(payload.recitationCode, payload.tier);
      setProgress((prev) => ({ ...prev, [key]: payload }));
      if (payload.surah != null) {
        const surah = payload.surah;
        setSurahStatuses((prev) => {
          const existing = prev[key] ?? {};
          const status: OfflineSurahStatusDto["status"] =
            payload.state === "completed"
              ? "downloaded"
              : payload.state === "paused"
                ? (existing[surah]?.status ?? "downloading")
                : "downloading";
          return {
            ...prev,
            [key]: {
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
      if (payload.state === "completed" || payload.state === "paused") {
        void refreshOffline();
        if (expandedKeys[key]) {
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
  }, [active, expandedKeys, loadSurahStatuses, refreshOffline]);

  const offlineByKey = useMemo(() => {
    const map = new Map<string, OfflineRecitationDto>();
    for (const row of offline) {
      map.set(keyFor(row.recitationCode, row.tier), row);
    }
    return map;
  }, [offline]);

  const totalUsedBytes = offline.reduce((sum, row) => sum + row.totalBytes, 0);

  const recitationByCode = useMemo(() => {
    const map = new Map<string, CachedRecitationDto>();
    for (const item of recitations) {
      map.set(item.code, item);
    }
    return map;
  }, [recitations]);

  const filtered = useMemo(() => {
    const raw = searchQuery.trim();
    if (!raw) {
      return recitations;
    }
    const normalized = normalizeArabicFilter(raw);
    const lower = raw.toLowerCase();
    return recitations.filter((item) => {
      const text = normalizeArabicFilter(
        `${item.reciterName} ${item.riwayahName} ${item.style ?? ""}`,
      );
      return (
        (normalized.length > 0 && text.includes(normalized)) ||
        item.code.toLowerCase().includes(lower)
      );
    });
  }, [recitations, searchQuery]);

  const tierFor = (item: CachedRecitationDto): AudioQualityTier => {
    if (tiers[item.code]) return tiers[item.code];
    try {
      const parsed = JSON.parse(item.audioJson) as { files?: Record<string, string> };
      if (parsed.files?.opus_48) return "opus_48";
      if (parsed.files?.mp3_64) return "mp3_64";
    } catch {
      // fallback below
    }
    return "original";
  };

  const handleTierChange = (code: string, value: AudioQualityTier) => {
    setTiers((prev) => ({ ...prev, [code]: value }));
    const newKey = keyFor(code, value);
    if (expandedKeys[newKey]) {
      setLoadingSurahsKey(newKey);
      void loadSurahStatuses(code, value).finally(() => {
        setLoadingSurahsKey((prev) => (prev === newKey ? null : prev));
      });
    }
  };

  const handleToggleSurahs = (item: CachedRecitationDto) => {
    const tier = tierFor(item);
    const key = keyFor(item.code, tier);
    const next = !expandedKeys[key];
    setExpandedKeys((prev) => ({ ...prev, [key]: next }));
    if (next) {
      setLoadingSurahsKey(key);
      void loadSurahStatuses(item.code, tier).finally(() => {
        setLoadingSurahsKey((prev) => (prev === key ? null : prev));
      });
    }
  };

  const handleDownloadSurah = async (item: CachedRecitationDto, surah: number) => {
    const tier = tierFor(item);
    const key = keyFor(item.code, tier);
    setBusyKey(key);
    setErrorMessage(null);
    try {
      await audioDownloadSurah(item.code, surah, tier);
      await refreshOffline();
      await loadSurahStatuses(item.code, tier);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : String(error ?? "");
      if (!message.toLowerCase().includes("cancelled")) {
        setErrorMessage("تعذّر تنزيل السورة. يمكنك المحاولة لاحقاً.");
      }
      await refreshOffline();
      await loadSurahStatuses(item.code, tier);
    } finally {
      setBusyKey(null);
      setProgress((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const handleDownload = async (item: CachedRecitationDto) => {
    const tier = tierFor(item);
    const key = keyFor(item.code, tier);
    setBusyKey(key);
    setErrorMessage(null);
    try {
      await audioDownloadRecitation(item.code, tier);
      await refreshOffline();
    } catch (error) {
      const message =
        error instanceof Error ? error.message : String(error ?? "");
      if (!message.toLowerCase().includes("cancelled")) {
        setErrorMessage("تعذّر إكمال التنزيل. يمكنك استئنافه لاحقاً.");
      }
      await refreshOffline();
    } finally {
      setBusyKey(null);
      setProgress((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const handlePause = async (item: CachedRecitationDto) => {
    try {
      await audioPauseRecitationDownload(item.code, tierFor(item));
    } catch {
      // Ignore if the download already ended.
    }
  };

  const handleCancel = async (item: CachedRecitationDto) => {
    const tier = tierFor(item);
    const key = keyFor(item.code, tier);
    setBusyKey(key);
    try {
      await audioCancelRecitationDownload(item.code, tier);
      setProgress((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      await refreshOffline();
    } finally {
      setBusyKey(null);
    }
  };

  const handleDelete = async (item: CachedRecitationDto) => {
    const tier = tierFor(item);
    const key = keyFor(item.code, tier);
    setBusyKey(key);
    try {
      await audioDeleteRecitation(item.code, tier);
      setProgress((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      setSurahStatuses((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      await refreshOffline();
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteOfflineRow = async (
    recitationCode: string,
    tier: AudioQualityTier,
  ) => {
    const key = keyFor(recitationCode, tier);
    setBusyKey(key);
    try {
      await audioDeleteRecitation(recitationCode, tier);
      setProgress((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      setSurahStatuses((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      await refreshOffline();
    } catch {
      setErrorMessage("تعذّر حذف التلاوة المخزّنة.");
    } finally {
      setBusyKey(null);
    }
  };

  if (isLoading && recitations.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 text-[0.8125rem] text-muted-foreground">
        <Loader2Icon className="size-4 animate-spin" />
        <span>جارٍ تحميل التلاوات...</span>
      </div>
    );
  }

  if (filtered.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center p-4">
        <Empty className="border-0 p-4">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              {searchQuery.trim().length > 0 ? (
                <SearchIcon />
              ) : (
                <HeadphonesIcon />
              )}
            </EmptyMedia>
            <EmptyTitle>
              {searchQuery.trim().length > 0
                ? "لا توجد نتائج مطابقة"
                : "لا توجد تلاوات متاحة حالياً"}
            </EmptyTitle>
            <EmptyDescription>
              {searchQuery.trim().length > 0
                ? `لم يتم العثور على تلاوات تطابق «${searchQuery.trim()}».`
                : "سيتم إضافة حزم التلاوات الصوتية للتحميل المحلي في التحديثات القادمة."}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </div>
    );
  }

  return (
    <ScrollArea className="min-h-0 flex-1">
      <div className="flex flex-col gap-2.5 pe-2">
        {offline.length > 0 && (
          <section
            aria-label="التخزين المستخدم"
            className="flex flex-col gap-2 rounded-lg border border-border bg-card/70 p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[0.875rem] font-medium text-foreground">
                <HardDriveIcon className="size-4 text-primary" />
                التخزين المستخدم
              </span>
              <span className="rounded-full bg-secondary px-2 py-0.5 text-[0.75rem] tabular-nums text-secondary-foreground">
                {formatBytesAr(totalUsedBytes)}
              </span>
            </div>
            <ul className="flex flex-col gap-1.5">
              {offline
                .filter((row) => row.totalBytes > 0 || row.surahCount > 0)
                .map((row) => {
                  const rowKey = keyFor(row.recitationCode, row.tier);
                  const recitation = recitationByCode.get(row.recitationCode);
                  const reciterName =
                    recitation?.reciterName ?? row.recitationCode;
                  const tierLabel =
                    TIER_LABELS[row.tier as AudioQualityTier] ?? row.tier;
                  return (
                    <li
                      key={rowKey}
                      className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-background/40 px-2.5 py-1.5"
                    >
                      <div className="flex min-w-0 flex-col">
                        <span className="truncate text-[0.8125rem] text-foreground">
                          {reciterName}
                          {recitation?.riwayahName
                            ? ` · ${recitation.riwayahName}`
                            : ""}
                          {` · ${tierLabel}`}
                        </span>
                        <span className="text-[0.75rem] tabular-nums text-muted-foreground">
                          {`سورة ${toArabicNumbers(row.surahCount)} من ١١٤ · ${formatBytesAr(row.totalBytes)}`}
                        </span>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        disabled={busyKey === rowKey}
                        onClick={() =>
                          void handleDeleteOfflineRow(
                            row.recitationCode,
                            row.tier as AudioQualityTier,
                          )
                        }
                        aria-label={`حذف تلاوة ${reciterName}`}
                        className="shrink-0 text-muted-foreground hover:text-destructive"
                      >
                        <Trash2Icon className="size-3.5" />
                      </Button>
                    </li>
                  );
                })}
            </ul>
          </section>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-[0.8125rem] text-destructive"
          >
            {errorMessage}
          </div>
        )}

        {filtered.map((item) => {
          const tier = tierFor(item);
          const key = keyFor(item.code, tier);
          const offlineRow = offlineByKey.get(key);
          const itemProgress = progress[key];
          const isActiveDownload = itemProgress?.state === "downloading";
          const isPaused =
            offlineRow?.status === "paused" || itemProgress?.state === "paused";
          const isCompleted = offlineRow?.status === "completed";
          const isBusy = busyKey === key;
          const percent = itemProgress ? Math.round(itemProgress.percent) : 0;
          const isExpanded = expandedKeys[key] ?? false;
          const statusesForKey = surahStatuses[key];
          const currentSurahStatus = statusesForKey?.[currentSurah]?.status;
          const isDownloadingCurrentSurah =
            currentSurahStatus === "downloading" ||
            (itemProgress?.state === "downloading" &&
              itemProgress.surah === currentSurah);
          const coverage = parseCoverageJson(item.coverageJson);
          const isCurrentSurahAvailable =
            coverage.complete || coverage.surahs.includes(currentSurah);

          return (
            <div
              key={item.code}
              className="flex flex-col gap-2 rounded-lg border border-border bg-card/70 p-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex flex-col gap-0.5">
                  <span className="text-[0.9375rem] font-medium text-foreground">
                    {item.reciterName}
                  </span>
                  <p className="text-[0.8125rem] text-muted-foreground">
                    {item.riwayahName}
                    {item.style ? ` · ${item.style}` : ""}
                  </p>
                  <p className="text-[0.75rem] tabular-nums text-muted-foreground">
                    الحجم الإجمالي:{" "}
                    <LazyRecitationSize recitationCode={item.code} tier={tier} />
                    {offlineRow && offlineRow.totalBytes > 0
                      ? ` · على القرص: ${formatBytesAr(offlineRow.totalBytes)}`
                      : ""}
                  </p>
                </div>

                <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                  <Select
                    value={tier}
                    onValueChange={(value) => {
                      if (value) {
                        handleTierChange(item.code, value as AudioQualityTier);
                      }
                    }}
                  >
                    <SelectTrigger
                      size="sm"
                      aria-label={`جودة التلاوة لـ ${item.reciterName}`}
                      className="h-7 w-36 text-xs"
                    >
                      <SelectValue>{TIER_LABELS[tier]}</SelectValue>
                    </SelectTrigger>
                    <SelectContent dir="rtl" align="start">
                      <SelectGroup>
                        {TIER_OPTIONS.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>

                  {!isCurrentSurahAvailable ? (
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={!isCurrentSurahAvailable}
                            onClick={() =>
                              void handleDownloadSurah(item, currentSurah)
                            }
                          />
                        }
                      >
                        <ArrowDownToLineIcon className="size-3.5" />
                        تنزيل السورة الحالية
                      </TooltipTrigger>
                      <TooltipContent side="top">
                        السورة الحالية غير متوفرة في تلاوة هذا القارئ
                      </TooltipContent>
                    </Tooltip>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={
                        isBusy ||
                        isOffline ||
                        currentSurahStatus === "downloaded" ||
                        isDownloadingCurrentSurah
                      }
                      onClick={() => void handleDownloadSurah(item, currentSurah)}
                    >
                      {currentSurahStatus === "downloaded" ? (
                        <>
                          <CheckIcon className="size-3.5" />
                          السورة الحالية منزّلة
                        </>
                      ) : isDownloadingCurrentSurah ? (
                        <>
                          <Loader2Icon className="size-3.5 animate-spin" />
                          جارٍ التنزيل
                        </>
                      ) : (
                        <>
                          <ArrowDownToLineIcon className="size-3.5" />
                          تنزيل السورة الحالية
                        </>
                      )}
                    </Button>
                  )}

                  {isActiveDownload && itemProgress?.surah == null ? (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void handlePause(item)}
                        aria-label="إيقاف التنزيل مؤقتاً"
                      >
                        <PauseIcon className="size-3.5" />
                        إيقاف مؤقت
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => void handleCancel(item)}
                        aria-label="إلغاء التنزيل"
                      >
                        <XIcon className="size-3.5" />
                      </Button>
                    </>
                  ) : isCompleted ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      disabled={isBusy}
                      onClick={() => void handleDelete(item)}
                      aria-label={`حذف تلاوة ${item.reciterName}`}
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Trash2Icon className="size-3.5" />
                    </Button>
                  ) : isPaused ? (
                    <>
                      <Button
                        type="button"
                        variant="default"
                        size="sm"
                        disabled={
                          isBusy ||
                          isOffline ||
                          (itemProgress?.state === "downloading" &&
                            itemProgress.surah != null)
                        }
                        onClick={() => void handleDownload(item)}
                      >
                        <PlayIcon className="size-3.5" />
                        استئناف
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        disabled={isBusy}
                        onClick={() => void handleCancel(item)}
                        aria-label={`إلغاء وحذف الملفات الجزئية لـ ${item.reciterName}`}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <Trash2Icon className="size-3.5" />
                      </Button>
                    </>
                  ) : (
                    <Button
                      type="button"
                      variant="default"
                      size="sm"
                      disabled={
                        isBusy ||
                        isOffline ||
                        (itemProgress?.state === "downloading" &&
                          itemProgress.surah != null)
                      }
                      onClick={() => void handleDownload(item)}
                    >
                      {isBusy ? (
                        <Loader2Icon className="size-3.5 animate-spin" />
                      ) : (
                        <ArrowDownToLineIcon className="size-3.5" />
                      )}
                      تنزيل المصحف كاملاً
                    </Button>
                  )}

                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => handleToggleSurahs(item)}
                    aria-expanded={isExpanded}
                    aria-label={`عرض سور تلاوة ${item.reciterName}`}
                  >
                    السور
                    <ChevronDownIcon
                      className={cn(
                        "size-3.5 transition-transform duration-150",
                        isExpanded && "rotate-180",
                      )}
                    />
                  </Button>
                </div>
              </div>

              {itemProgress && itemProgress.state !== "completed" && (
                <div className="flex flex-col gap-1">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                    <div
                      className="h-full bg-primary transition-[width] duration-150"
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[0.75rem] tabular-nums text-muted-foreground">
                    {itemProgress.surah != null ? (
                      <span>
                        السورة الحالية:{" "}
                        {SURAHS.find((s) => s.number === itemProgress.surah)
                          ?.nameAr ?? toArabicNumbers(itemProgress.surah)}
                      </span>
                    ) : (
                      <span>
                        سورة {toArabicNumbers(itemProgress.completedSurahs)} من{" "}
                        {toArabicNumbers(itemProgress.totalSurahs)}
                      </span>
                    )}
                    <span>
                      {formatBytesAr(itemProgress.bytesDownloaded)} /{" "}
                      {formatBytesAr(itemProgress.totalBytes)} (
                      {toArabicNumbers(percent)}٪)
                    </span>
                  </div>
                </div>
              )}

              {isExpanded && (
                <div className="flex flex-col gap-2 border-t border-border pt-2.5">
                  {loadingSurahsKey === key && (
                    <p className="flex items-center gap-1.5 text-[0.75rem] text-muted-foreground">
                      <Loader2Icon className="size-3.5 animate-spin" />
                      جارٍ تحميل حالة السور...
                    </p>
                  )}
                  <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
                    {SURAHS.map((s) => {
                      const status =
                        statusesForKey?.[s.number]?.status ?? "none";
                      const isCurrent = s.number === currentSurah;
                      const isSurahCovered =
                        coverage.complete || coverage.surahs.includes(s.number);
                      return (
                        <button
                          key={s.number}
                          type="button"
                          disabled={
                            isOffline ||
                            isBusy ||
                            !isSurahCovered ||
                            status === "downloaded" ||
                            status === "downloading"
                          }
                          title={
                            !isSurahCovered
                              ? "هذه السورة غير متوفرة لدى هذا القارئ"
                              : undefined
                          }
                          onClick={() => {
                            if (status !== "downloaded") {
                              void handleDownloadSurah(item, s.number);
                            }
                          }}
                          aria-label={`سورة ${s.nameAr}`}
                          className={cn(
                            "flex items-center gap-1 rounded-md border px-1.5 py-1 text-start text-[0.75rem] tabular-nums transition-colors",
                            status === "downloaded" &&
                              "border-primary/45 bg-primary/15 text-primary",
                            status === "downloading" &&
                              "border-amber-500/45 bg-amber-500/15 text-amber-400",
                            status === "none" &&
                              "border-border bg-background/60 text-muted-foreground hover:border-input hover:text-foreground",
                            !isSurahCovered && "opacity-35 cursor-not-allowed",
                            isCurrent &&
                              "ring-2 ring-foreground/80 ring-offset-1 ring-offset-card font-semibold",
                          )}
                        >
                          {status === "downloaded" ? (
                            <CheckIcon className="size-3.5 shrink-0" />
                          ) : status === "downloading" ? (
                            <Loader2Icon className="size-3.5 shrink-0 animate-spin" />
                          ) : null}
                          <span className="shrink-0">
                            {toArabicNumbers(s.number)}
                          </span>
                          <span className="min-w-0 flex-1 truncate">
                            {s.nameAr}
                          </span>
                          {isCurrent && (
                            <span className="shrink-0 rounded-sm bg-foreground/10 px-1 text-[0.625rem]">
                              الحالية
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </ScrollArea>
  );
}
