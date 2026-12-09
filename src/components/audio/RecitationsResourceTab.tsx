import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  ArrowDownToLineIcon,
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
import { normalizeArabicFilter } from "@/data/quran-metadata";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import {
  audioCancelRecitationDownload,
  audioDeleteRecitation,
  audioDownloadRecitation,
  audioGetRecitationSurahs,
  audioListOfflineRecitations,
  audioListRecitations,
  audioPauseRecitationDownload,
  type AudioDownloadProgress,
  type CachedRecitationDto,
  type CachedSurahFileDto,
  type OfflineRecitationDto,
} from "@/lib/ipc";
import type { AudioQualityTier, SurahFilesMap } from "@/lib/mp3quran";

export interface RecitationsResourceTabProps {
  active: boolean;
  searchQuery: string;
  isOffline: boolean;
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

function sumSurahBytes(
  rows: CachedSurahFileDto[],
  tier: AudioQualityTier,
): number | null {
  let total = 0;
  let any = false;
  for (const row of rows) {
    try {
      const files = JSON.parse(row.filesJson) as SurahFilesMap;
      const info = files[tier] ?? files.original;
      if (info && typeof info.bytes === "number") {
        total += info.bytes;
        any = true;
      }
    } catch {
      // Ignore malformed cached rows; other surahs still contribute.
    }
  }
  return any ? total : null;
}

/**
 * Lazily sums the cached surah file sizes for one recitation once its card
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
        void audioGetRecitationSurahs(recitationCode)
          .then((rows) => {
            if (!cancelled) {
              setSize({ key: sizeKey, bytes: sumSurahBytes(rows, tier) });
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

  return (
    <span ref={ref} className="tabular-nums">
      {bytes === undefined
        ? "…"
        : bytes === null
          ? "غير معروف"
          : formatBytesAr(bytes)}
    </span>
  );
}

export function RecitationsResourceTab({
  active,
  searchQuery,
  isOffline,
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
  const loadedRef = useRef(false);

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
      if (payload.state === "completed" || payload.state === "paused") {
        void refreshOffline();
      }
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});

    return () => {
      unlisten?.();
    };
  }, [active, refreshOffline]);

  const offlineByKey = useMemo(() => {
    const map = new Map<string, OfflineRecitationDto>();
    for (const row of offline) {
      map.set(keyFor(row.recitationCode, row.tier), row);
    }
    return map;
  }, [offline]);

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
      await refreshOffline();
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

                  {isActiveDownload ? (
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
                        disabled={isBusy || isOffline}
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
                      disabled={isBusy || isOffline}
                      onClick={() => void handleDownload(item)}
                    >
                      {isBusy ? (
                        <Loader2Icon className="size-3.5 animate-spin" />
                      ) : (
                        <ArrowDownToLineIcon className="size-3.5" />
                      )}
                      تنزيل
                    </Button>
                  )}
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
                    <span>
                      سورة {toArabicNumbers(itemProgress.completedSurahs)} من{" "}
                      {toArabicNumbers(itemProgress.totalSurahs)}
                    </span>
                    <span>
                      {formatBytesAr(itemProgress.bytesDownloaded)} /{" "}
                      {formatBytesAr(itemProgress.totalBytes)} (
                      {toArabicNumbers(percent)}٪)
                    </span>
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
