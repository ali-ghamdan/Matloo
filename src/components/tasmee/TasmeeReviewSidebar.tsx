import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  PauseIcon,
  PlayIcon,
  RotateCcwIcon,
  Volume2Icon,
  XIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { AyahTeleportTarget } from "@/components/search/HizbRubuTab";
import { QvpSummaryVerseCanvas } from "@/components/tasmee/QvpSummaryVerseCanvas";
import { SURAHS } from "@/data/quran-metadata";
import {
  getRuleLabelAr,
  type TasmeeFlagItem,
  type TasmeeSessionSummary,
} from "@/hooks/useTasmeeSession";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import {
  classifyTasmeeFlag,
  formatTasmeeFlagExplanation,
} from "@/lib/tasmee-explanation";
import {
  highlightUthmanicWordLetters,
  phonemeIdsToArabic,
} from "@/lib/tasmee-phoneme-arabic";
import { resolveActivePlaybackPosition } from "@/lib/tasmee-review-playback";

const MODE_LABELS_AR: Record<string, string> = {
  strict_hide: "تسميع محفوظ",
  testing_sheikh: "اختبار الشيخ",
  follow_along: "ضبط التلاوة",
};

const SENSITIVITY_LABELS_AR: Record<string, string> = {
  strict: "متساهل",
  balanced: "متوسط",
  sensitive: "حساس",
  very_sensitive: "حساس جداً",
};

const PACE_LABELS_AR: Record<string, string> = {
  tahqiq: "تحقيق",
  tadwir: "تدوير",
  hadr: "حدر",
};

const RULE_COVERAGE_ORDER = [
  "qalqalah",
  "tafkheem",
  "ghunna",
  "word",
  "vowel_sub",
  "vowel_del",
  "vowel_ins",
  "short_to_long",
  "long_to_short",
  "cons_sub",
  "cons_del",
  "face",
  "skipped",
];

export interface TasmeeRetestMistakesPayload {
  readonly ayahs: readonly { surah: number; ayah: number; page: number }[];
  readonly wordKeys: readonly string[];
}

export interface TasmeeReviewSidebarProps {
  summary: TasmeeSessionSummary | null;
  onClose: () => void;
  onDismissFlag: (wordKey: string, ruleClass?: string) => void;
  onJumpToAyah: (target: AyahTeleportTarget) => void;
  onFocusWord?: (target: AyahTeleportTarget) => void;
  onRetestMistakes?: (payload: TasmeeRetestMistakesPayload) => void;
}

interface SummaryMetrics {
  accuracyPercent: number;
  masteredCount: number;
  selfCorrectedCount: number;
  skippedCount: number;
  actualErrorsCount: number;
  weakAyahs: { surah: number; ayah: number; page: number }[];
  weakWordKeys: string[];
}

function computeSummaryMetrics(
  summary: TasmeeSessionSummary,
  flagsByWordKey: ReadonlyMap<string, TasmeeFlagItem[]>,
): SummaryMetrics {
  const selfCorrectedWeight =
    summary.selfCorrectedWeight ??
    (summary.mode === "testing_sheikh" ? 0.85 : 1.0);
  const weakAyahMap = new Map<
    string,
    { surah: number; ayah: number; page: number }
  >();
  const weakWordKeySet = new Set<string>();

  if (summary.ayahs.length > 0) {
    const seenWords = new Set<string>();
    let recitedCount = 0;
    let masteredCount = 0;
    let selfCorrectedCount = 0;
    let skippedCount = 0;
    let errorWordsCount = 0;
    let hasAnyFullStatus = false;
    let credit = 0;

    for (const ayah of summary.ayahs) {
      const ayahKey = `${ayah.surah}:${ayah.ayah}`;
      for (const word of ayah.words) {
        if (seenWords.has(word.wordKey)) {
          continue;
        }
        seenWords.add(word.wordKey);

        if (word.fullStatus !== undefined) {
          hasAnyFullStatus = true;
        }
        const isUnrecited =
          word.fullStatus !== undefined
            ? word.fullStatus === "hidden"
            : word.status === "unrecited";
        if (isUnrecited) {
          continue;
        }

        recitedCount += 1;
        const wordFlags = flagsByWordKey.get(word.wordKey) ?? [];
        const hasRedFlag = wordFlags.some((f) => f.severity === "red");
        const isSkipped =
          word.fullStatus === "skipped" ||
          wordFlags.some((f) => f.ruleClass === "skipped");
        const isPeeked = word.fullStatus === "peeked";
        const isSelfCorrected = word.fullStatus === "self_corrected";

        if (isSkipped) {
          skippedCount += 1;
          weakWordKeySet.add(word.wordKey);
          weakAyahMap.set(ayahKey, {
            surah: ayah.surah,
            ayah: ayah.ayah,
            page: ayah.page,
          });
        } else if (hasRedFlag || word.fullStatus === "error") {
          errorWordsCount += 1;
          weakWordKeySet.add(word.wordKey);
          weakAyahMap.set(ayahKey, {
            surah: ayah.surah,
            ayah: ayah.ayah,
            page: ayah.page,
          });
        } else if (isPeeked) {
          credit += 0.5;
          weakWordKeySet.add(word.wordKey);
          weakAyahMap.set(ayahKey, {
            surah: ayah.surah,
            ayah: ayah.ayah,
            page: ayah.page,
          });
        } else if (isSelfCorrected) {
          credit += selfCorrectedWeight;
          selfCorrectedCount += 1;
        } else {
          credit += 1;
          masteredCount += 1;
        }
      }
    }

    if (!hasAnyFullStatus && summary.peeksCount > 0 && recitedCount > 0) {
      const peekPenalty = Math.min(summary.peeksCount, masteredCount) * 0.5;
      credit = Math.max(0, credit - peekPenalty);
      masteredCount = Math.max(0, masteredCount - summary.peeksCount);
    }

    const resolvedSelfCorrected =
      summary.selfCorrectedCount !== undefined && !hasAnyFullStatus
        ? summary.selfCorrectedCount
        : selfCorrectedCount;
    const resolvedSkipped =
      summary.skippedCount !== undefined && !hasAnyFullStatus
        ? summary.skippedCount
        : skippedCount;
    const accuracyPercent =
      recitedCount > 0
        ? Math.max(0, Math.min(100, Math.round((credit / recitedCount) * 100)))
        : summary.totalWords === 0
          ? 100
          : 0;

    return {
      accuracyPercent,
      masteredCount,
      selfCorrectedCount: resolvedSelfCorrected,
      skippedCount: resolvedSkipped,
      actualErrorsCount: errorWordsCount,
      weakAyahs: Array.from(weakAyahMap.values()),
      weakWordKeys: Array.from(weakWordKeySet),
    };
  }

  const uniqueRedWords = new Set<string>();
  for (const flag of summary.flags) {
    if (flag.severity === "red") {
      uniqueRedWords.add(flag.wordKey);
      weakWordKeySet.add(flag.wordKey);
      weakAyahMap.set(`${flag.surah}:${flag.ayah}`, {
        surah: flag.surah,
        ayah: flag.ayah,
        page: 0,
      });
    }
  }

  const recited = Math.max(0, summary.wordsRecited);
  const errors = uniqueRedWords.size;
  const skipped = summary.skippedCount ?? 0;
  const selfCorrected = summary.selfCorrectedCount ?? 0;
  const peeks = Math.min(summary.peeksCount, recited);
  const selfCorrectedPenalty = selfCorrected * (1 - selfCorrectedWeight);
  const credit = Math.max(
    0,
    recited - errors - skipped - peeks * 0.5 - selfCorrectedPenalty,
  );
  const accuracyPercent =
    recited > 0
      ? Math.max(0, Math.min(100, Math.round((credit / recited) * 100)))
      : summary.accuracyPercent ?? (summary.totalWords === 0 ? 100 : 0);

  return {
    accuracyPercent,
    masteredCount: Math.max(0, recited - errors - skipped - peeks - selfCorrected),
    selfCorrectedCount: selfCorrected,
    skippedCount: skipped,
    actualErrorsCount: errors,
    weakAyahs: Array.from(weakAyahMap.values()),
    weakWordKeys: Array.from(weakWordKeySet),
  };
}

function formatArabicDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return "٠:٠٠";
  }
  const totalSec = Math.floor(seconds);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const secsPadded = secs < 10 ? `0${secs}` : `${secs}`;
  return `${toArabicNumbers(mins)}:${toArabicNumbers(secsPadded)}`;
}

export function TasmeeReviewSidebar({
  summary,
  onClose,
  onDismissFlag,
  onJumpToAyah,
  onFocusWord,
  onRetestMistakes,
}: TasmeeReviewSidebarProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const clipEndMsRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const listScrollRef = useRef<HTMLDivElement | null>(null);
  const ayahCardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const lastSyncedWordKeyRef = useRef<string | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [durationSec, setDurationSec] = useState(0);
  const [playbackMs, setPlaybackMs] = useState(0);
  const [hoveredWord, setHoveredWord] = useState<{
    wordKey: string;
    x: number;
    y: number;
  } | null>(null);
  const [selectedWord, setSelectedWord] = useState<{
    wordKey: string;
    x: number;
    y: number;
  } | null>(null);
  const [ayahFilter, setAyahFilter] = useState<"all" | "flagged">("all");

  const flagsByWordKey = useMemo(() => {
    const map = new Map<string, TasmeeFlagItem[]>();
    if (!summary) {
      return map;
    }
    for (const flag of summary.flags) {
      const list = map.get(flag.wordKey);
      if (list) {
        list.push(flag);
      } else {
        map.set(flag.wordKey, [flag]);
      }
    }
    return map;
  }, [summary]);

  const primaryFlagByWordKey = useMemo(() => {
    const map = new Map<string, TasmeeFlagItem>();
    for (const [k, list] of flagsByWordKey.entries()) {
      if (list[0]) {
        map.set(k, list[0]);
      }
    }
    return map;
  }, [flagsByWordKey]);

  const flagCategoryCounts = useMemo(() => {
    let hifz = 0;
    let tajweedTashkeel = 0;
    if (summary) {
      for (const flag of summary.flags) {
        if (classifyTasmeeFlag(flag.ruleClass, flag.eventType) === "hifz") {
          hifz += 1;
        } else {
          tajweedTashkeel += 1;
        }
      }
    }
    return { hifz, tajweedTashkeel };
  }, [summary]);

  const activePosition = useMemo(
    () => resolveActivePlaybackPosition(summary, playbackMs),
    [summary, playbackMs],
  );

  const activePlaybackWordKey =
    activePosition && (activePosition.level === "word" || activePosition.level === "phoneme")
      ? (activePosition.wordKey ?? null)
      : null;
  const activePlaybackPhoneme =
    activePosition?.level === "phoneme" && activePosition.wordKey
      ? {
          wordKey: activePosition.wordKey,
          tokenIndexInWord: activePosition.tokenIndexInWord ?? 0,
          tokenId: activePosition.tokenId ?? 0,
        }
      : null;

  const scrollTimelineToWord = useCallback(
    (ayahKey: string, wordOffset?: { top: number; bottom: number }) => {
      const container = listScrollRef.current;
      const card = ayahCardRefs.current.get(ayahKey);
      if (!container || !card) {
        return;
      }
      const containerRect = container.getBoundingClientRect();
      const cardRect = card.getBoundingClientRect();
      const cardTopInScroll =
        cardRect.top - containerRect.top + container.scrollTop;
      const targetCenter = wordOffset
        ? cardTopInScroll + (wordOffset.top + wordOffset.bottom) / 2 + 28
        : cardTopInScroll + cardRect.height / 2;
      const desiredTop = Math.max(
        0,
        targetCenter - container.clientHeight / 2,
      );
      const currentTop = container.scrollTop;
      if (Math.abs(desiredTop - currentTop) > 24) {
        container.scrollTo({ top: desiredTop, behavior: "smooth" });
      }
    },
    [],
  );

  useEffect(() => {
    if (!activePosition?.wordKey) {
      lastSyncedWordKeyRef.current = null;
      return;
    }
    if (lastSyncedWordKeyRef.current === activePosition.wordKey) {
      return;
    }
    lastSyncedWordKeyRef.current = activePosition.wordKey;
    scrollTimelineToWord(activePosition.ayahKey);
    if (summary) {
      for (const ayah of summary.ayahs) {
        const w = ayah.words.find((x) => x.wordKey === activePosition.wordKey);
        if (w) {
          onFocusWord?.({
            surah: ayah.surah,
            ayah: ayah.ayah,
            page: ayah.page,
            wordNumber: w.wordNumber,
          });
          break;
        }
      }
    }
  }, [activePosition, onFocusWord, scrollTimelineToWord, summary]);

  // Reset playback state when dialog closes.
  const handleClose = useCallback(() => {
    setIsPlaying(false);
    setDurationSec(0);
    setPlaybackMs(0);
    setHoveredWord(null);
    setSelectedWord(null);
    clipEndMsRef.current = null;
    lastSyncedWordKeyRef.current = null;
    onClose();
  }, [onClose]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") handleClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleClose]);

  useEffect(() => {
    if (!isPlaying) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      return;
    }

    const tick = () => {
      const audio = audioRef.current;
      if (!audio) {
        return;
      }
      const currentMs = audio.currentTime * 1000;
      setPlaybackMs(currentMs);

      if (
        clipEndMsRef.current !== null &&
        currentMs >= clipEndMsRef.current
      ) {
        audio.pause();
        clipEndMsRef.current = null;
        setIsPlaying(false);
        return;
      }

      if (!audio.paused && !audio.ended) {
        rafRef.current = requestAnimationFrame(tick);
      }
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [isPlaying]);

  const togglePlayPause = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }
    clipEndMsRef.current = null;
    if (audio.paused) {
      void audio.play().then(() => setIsPlaying(true)).catch(() => {});
    } else {
      audio.pause();
      setIsPlaying(false);
    }
  }, []);

  const playWordClip = useCallback((startMs: number, endMs: number) => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }
    const startSec = Math.max(0, (startMs - 350) / 1000);
    clipEndMsRef.current = endMs + 450;
    audio.currentTime = startSec;
    setPlaybackMs(startSec * 1000);
    void audio.play().then(() => setIsPlaying(true)).catch(() => {});
  }, []);

  const handleScrub = useCallback((valueSec: number) => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }
    clipEndMsRef.current = null;
    audio.currentTime = valueSec;
    setPlaybackMs(valueSec * 1000);
  }, []);

  const metrics = useMemo(
    () => (summary ? computeSummaryMetrics(summary, flagsByWordKey) : null),
    [summary, flagsByWordKey],
  );

  if (!summary || !metrics) {
    return null;
  }

  const firstAyah = summary.ayahs[0];
  const lastAyah = summary.ayahs[summary.ayahs.length - 1];
  const headerSurahName = firstAyah
    ? (SURAHS[firstAyah.surah - 1]?.nameAr ??
      `سورة ${toArabicNumbers(firstAyah.surah)}`)
    : "ملخص جلسة التسميع";
  const snrValues = summary.flags
    .map((f) => f.snrDb)
    .filter((v): v is number => v !== undefined);
  const activeWordObj = activePosition?.wordKey
    ? summary.ayahs
        .flatMap((a) => a.words)
        .find((w) => w.wordKey === activePosition.wordKey)
    : undefined;
  const activeAyahObj = activePosition
    ? summary.ayahs.find(
        (a) => `${a.surah}:${a.ayah}` === activePosition.ayahKey,
      )
    : undefined;
  const visibleAyahs =
    ayahFilter === "flagged"
      ? summary.ayahs.filter((a) =>
          a.words.some((w) => flagsByWordKey.has(w.wordKey)),
        )
      : summary.ayahs;

  return (
    <aside
      dir="rtl"
      aria-label="مراجعة جلسة التسميع"
      className="absolute inset-y-0 end-0 z-30 flex w-[440px] max-w-[92vw] flex-col border-s border-border bg-card text-card-foreground shadow-xl"
    >
      <div className="flex shrink-0 items-start justify-between gap-2 border-b border-border px-3 py-2.5">
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold">
            {firstAyah && lastAyah
              ? `${headerSurahName} · ${toArabicNumbers(firstAyah.ayah)}–${toArabicNumbers(lastAyah.ayah)} · ص ${toArabicNumbers(firstAyah.page)}`
              : headerSurahName}
          </div>
          {summary.startedAt !== undefined && (
            <div className="text-xs text-muted-foreground">
              {toArabicNumbers(
                new Intl.DateTimeFormat("ar", {
                  dateStyle: "medium",
                  timeStyle: "short",
                }).format(new Date(summary.startedAt)),
              )}
              {summary.durationMs !== undefined &&
                ` · ${formatArabicDuration(summary.durationMs / 1000)}`}
            </div>
          )}
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {summary.mode && MODE_LABELS_AR[summary.mode] && (
              <Badge variant="secondary">{MODE_LABELS_AR[summary.mode]}</Badge>
            )}
            {summary.sensitivity && SENSITIVITY_LABELS_AR[summary.sensitivity] && (
              <Badge variant="outline">{SENSITIVITY_LABELS_AR[summary.sensitivity]}</Badge>
            )}
            {summary.detectTajweed !== undefined && (
              <Badge variant="outline">
                {summary.detectTajweed ? "التجويد مفعّل" : "التجويد معطّل"}
              </Badge>
            )}
            {summary.startedAt !== undefined && (
              <Badge variant="secondary">
                {summary.wordsRecited >= summary.totalWords ? "مكتملة" : "متوقفة"}
              </Badge>
            )}
          </div>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={handleClose}
          aria-label="إغلاق المراجعة"
        >
          <XIcon className="size-4" />
        </Button>
      </div>

      <div className="shrink-0 space-y-2 border-b border-border px-3 py-3">
        <div className="flex items-end justify-between gap-2">
          <span className="text-3xl font-bold text-primary tabular-nums">
            {toArabicNumbers(metrics.accuracyPercent)}٪
          </span>
          <span className="text-xs text-muted-foreground">الدقة</span>
        </div>
        <Progress value={metrics.accuracyPercent} aria-label="دقة الجلسة" />
        {summary.speakingRate?.hasReliableEstimate && (
          <p className="text-xs text-muted-foreground">
            السرعة: {PACE_LABELS_AR[summary.speakingRate.pace] ?? summary.speakingRate.pace} · متوسط الحركة{" "}
            {toArabicNumbers(Math.round(summary.speakingRate.avgShortVowelMs))}{" "}
            <span dir="ltr">ms</span>
          </p>
        )}
        <div className="grid grid-cols-3 gap-2 text-center sm:grid-cols-5">
          <div className="rounded-lg border border-border bg-muted/40 p-2.5">
            <div className="text-xs text-muted-foreground">المتقنة غيباً</div>
            <div className="mt-0.5 text-base font-bold text-emerald-500 tabular-nums">
              {toArabicNumbers(metrics.masteredCount)}/
              {toArabicNumbers(summary.totalWords)}
            </div>
          </div>
          <div className="rounded-lg border border-border bg-muted/40 p-2.5">
            <div className="text-xs text-muted-foreground">أخطاء صُححت ذاتياً</div>
            <div className="mt-0.5 text-lg font-bold text-emerald-400 tabular-nums">
              {toArabicNumbers(metrics.selfCorrectedCount)}
            </div>
          </div>
          <div className="rounded-lg border border-border bg-muted/40 p-2.5">
            <div className="text-xs text-muted-foreground">التلميحات</div>
            <div className="mt-0.5 text-lg font-bold text-amber-700 dark:text-amber-400 tabular-nums">
              {toArabicNumbers(summary.peeksCount)}
            </div>
          </div>
          <div className="rounded-lg border border-border bg-muted/40 p-2.5">
            <div className="text-xs text-muted-foreground">الأخطاء</div>
            <div className="mt-0.5 text-lg font-bold text-destructive tabular-nums">
              {toArabicNumbers(metrics.actualErrorsCount)}
            </div>
          </div>
          <div className="rounded-lg border border-border bg-muted/40 p-2.5">
            <div className="text-xs text-muted-foreground">الساقطة</div>
            <div className="mt-0.5 text-lg font-bold text-muted-foreground tabular-nums">
              {toArabicNumbers(metrics.skippedCount)}
            </div>
          </div>
        </div>
        {summary.flags.length > 0 && (
          <p className="text-xs text-muted-foreground">
            أخطاء الحفظ: {toArabicNumbers(flagCategoryCounts.hifz)} ·
            تنبيهات التشكيل والتجويد:{" "}
            {toArabicNumbers(flagCategoryCounts.tajweedTashkeel)}
          </p>
        )}
      </div>
                  {(summary.audioUrl || activePosition) && (
          <div className="shrink-0 space-y-1.5 border-b border-border px-3 py-2">
            {summary.audioUrl && (
              <div className="flex items-center gap-3 rounded-lg border border-border bg-muted/30 px-3 py-2">
<audio
              ref={audioRef}
              src={summary.audioUrl}
              preload="metadata"
              onLoadedMetadata={(e) => {
                const dur = e.currentTarget.duration;
                if (Number.isFinite(dur)) {
                  setDurationSec(dur);
                }
              }}
              onEnded={() => {
                setIsPlaying(false);
                clipEndMsRef.current = null;
              }}
              className="hidden"
            />
            <Button
              type="button"
              variant="secondary"
              size="icon-sm"
              onClick={togglePlayPause}
              aria-label={isPlaying ? "إيقاف الصوت مؤقتاً" : "تشغيل التسجيل"}
            >
              {isPlaying ? (
                <PauseIcon className="size-4" />
              ) : (
                <PlayIcon className="size-4" />
              )}
            </Button>
            <Volume2Icon className="size-4 shrink-0 text-muted-foreground" />
            <input
              type="range"
              min={0}
              max={durationSec > 0 ? durationSec : 1}
              step={0.05}
              value={Math.min(playbackMs / 1000, durationSec > 0 ? durationSec : 1)}
              onChange={(e) => handleScrub(Number(e.target.value))}
              aria-label="شريط تقدم التسجيل الصوتي"
              className="h-1.5 flex-1 cursor-pointer accent-primary"
            />
            <span className="shrink-0 font-mono text-xs text-muted-foreground">
              {formatArabicDuration(playbackMs / 1000)} /{" "}
              {formatArabicDuration(durationSec)}
            </span>
              </div>
            )}
            <p aria-live="polite" className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              {activePosition ? (
                <>
                  <Badge variant="secondary">
                    {activePosition.level === "phoneme" ? "فونيم" : activePosition.level === "word" ? "كلمة" : "آية"}
                  </Badge>
                  <span>
                    {activeAyahObj
                      ? `${SURAHS[activeAyahObj.surah - 1]?.nameAr ?? ""} ${toArabicNumbers(activeAyahObj.ayah)}`
                      : activePosition.ayahKey}
                    {activeWordObj && ` · ${activeWordObj.textUthmani}`}
                    {activePosition.level === "phoneme" &&
                      activePosition.tokenId !== undefined &&
                      ` · ${phonemeIdsToArabic([activePosition.tokenId])}`}
                  </span>
                </>
              ) : (
                <span>بانتظار التشغيل</span>
              )}
            </p>
          </div>
        )}

        <Tabs defaultValue="recitation" className="flex min-h-0 flex-1 flex-col">
          <TabsList className="mx-3 mt-2 shrink-0">
            <TabsTrigger value="recitation">التلاوة والآيات</TabsTrigger>
            <TabsTrigger value="analysis">التحليل والأحكام</TabsTrigger>
            <TabsTrigger value="settings">إعدادات الجلسة</TabsTrigger>
          </TabsList>
          <TabsContent value="recitation" className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="shrink-0 px-3 pt-2">
              <ToggleGroup
                value={[ayahFilter]}
                onValueChange={(vals) => {
                  const v = vals[vals.length - 1];
                  if (v === "all" || v === "flagged") setAyahFilter(v);
                }}
                aria-label="تصفية الآيات"
              >
                <ToggleGroupItem value="all">كل الآيات</ToggleGroupItem>
                <ToggleGroupItem value="flagged">مواضع الملاحظات فقط</ToggleGroupItem>
              </ToggleGroup>
            </div>
        <div
          ref={listScrollRef}
          className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 py-2 pe-1"
        >
          {summary.ayahs.length === 0 ? (
            <div className="rounded-lg border border-border bg-muted/20 p-4 text-center text-sm text-muted-foreground">
              لا توجد تفاصيل آيات محفوظة لهذه الجلسة.
            </div>
          ) : (
            visibleAyahs.map((ayah) => {
              const surahName =
                SURAHS[ayah.surah - 1]?.nameAr ??
                `سورة ${toArabicNumbers(ayah.surah)}`;
              const ayahFlags = ayah.words.flatMap(
                (w) => flagsByWordKey.get(w.wordKey) ?? [],
              );
              const hifzFlags = ayahFlags.filter(
                (f) => classifyTasmeeFlag(f.ruleClass, f.eventType) === "hifz",
              );
              const tajweedTashkeelFlags = ayahFlags.filter((f) => {
                const c = classifyTasmeeFlag(f.ruleClass, f.eventType);
                return c === "tashkeel" || c === "tajweed";
              });
              const ayahKey = `${ayah.surah}:${ayah.ayah}`;
              const isActiveAyah = activePosition?.ayahKey === ayahKey;

              const renderFlagRow = (
                flag: TasmeeFlagItem,
                idx: number,
                showSubBadge = false,
              ) => {
                const wordObj = ayah.words.find(
                  (w) => w.wordKey === flag.wordKey,
                );
                const wordText = wordObj?.textUthmani ?? "—";
                const startMs = flag.startMs ?? wordObj?.startMs;
                const endMs = flag.endMs ?? wordObj?.endMs;
                const segments = highlightUthmanicWordLetters(
                  wordText,
                  wordObj?.expectedTokenIds ?? [],
                  flag.predictedUnits ?? [],
                  flag.severity,
                );
                const flagCategory = classifyTasmeeFlag(
                  flag.ruleClass,
                  flag.eventType,
                );

                return (
                  <div
                    key={`${flag.wordKey}:${flag.ruleClass}:${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/35 px-2.5 py-1.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-serif text-base">
                        {segments.map((seg, sIdx) => (
                          <span
                            key={sIdx}
                            className={
                              seg.status === "error"
                                ? "text-destructive font-semibold"
                                : seg.status === "warning"
                                  ? "text-amber-400 font-semibold"
                                  : ""
                            }
                          >
                            {seg.text}
                          </span>
                        ))}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                          flag.severity === "red"
                            ? "bg-destructive/15 text-destructive"
                            : "bg-amber-500/15 text-amber-400"
                        }`}
                      >
                        {getRuleLabelAr(flag.ruleClass)}
                      </span>
                      {showSubBadge && (
                        <span
                          className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                            flagCategory === "tashkeel"
                              ? "bg-amber-500/15 text-amber-400"
                              : "bg-teal-500/15 text-teal-300"
                          }`}
                        >
                          {flagCategory === "tashkeel" ? "تشكيل" : "تجويد"}
                        </span>
                      )}
                      {flag.predictedUnits &&
                        flag.predictedUnits.length > 0 && (
                          <span className="text-muted-foreground">
                            المسموع:{" "}
                            <span className="font-serif text-sm text-foreground">
                              {phonemeIdsToArabic(flag.predictedUnits)}
                            </span>
                          </span>
                        )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      {summary.audioUrl &&
                        startMs !== undefined &&
                        endMs !== undefined && (
                          <Button
                            type="button"
                            size="xs"
                            variant="secondary"
                            onClick={() => playWordClip(startMs, endMs)}
                          >
                            <PlayIcon className="size-3" />
                            <span>تشغيل</span>
                          </Button>
                        )}
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        onClick={() =>
                          onDismissFlag(flag.wordKey, flag.ruleClass)
                        }
                      >
                        تجاهل / خطأ كاذب
                      </Button>
                    </div>
                  </div>
                );
              };

              return (
                <div
                  key={ayahKey}
                  ref={(node) => {
                    if (node) {
                      ayahCardRefs.current.set(ayahKey, node);
                    } else {
                      ayahCardRefs.current.delete(ayahKey);
                    }
                  }}
                  className={`rounded-lg border bg-card p-3 transition-colors ${
                    isActiveAyah ? "border-primary/60" : "border-border"
                  }`}
                >
                  <div className="mb-2 flex items-center justify-between text-xs text-muted-foreground">
                    <span>
                      {surahName} — الآية {toArabicNumbers(ayah.ayah)}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onJumpToAyah({
                          surah: ayah.surah,
                          ayah: ayah.ayah,
                          page: ayah.page,
                        });
                        handleClose();
                      }}
                      className="text-primary hover:underline"
                    >
                      الانتقال في المصحف
                    </button>
                  </div>

                  <div className="relative">
                    <QvpSummaryVerseCanvas
                      ayah={ayah}
                      flagsByWordKey={primaryFlagByWordKey}
                      activePlaybackWordKey={activePlaybackWordKey}
                      activePlaybackPhoneme={
                        activePosition?.ayahKey === ayahKey ? activePlaybackPhoneme : null
                      }
                      selectedWordKey={selectedWord?.wordKey ?? null}
                      onActiveWordRect={({ top, bottom }) =>
                        scrollTimelineToWord(ayahKey, { top, bottom })
                      }
                      onHoverFlagWord={(wordKey, anchor) => {
                        if (wordKey && anchor) {
                          setHoveredWord({ wordKey, ...anchor });
                        } else {
                          setHoveredWord(null);
                        }
                      }}
                      onSelectFlagWord={(wordKey, anchor) => {
                        setSelectedWord((prev) =>
                          prev?.wordKey === wordKey
                            ? null
                            : { wordKey, ...anchor },
                        );
                      }}
                      onJumpToAyah={(target) => {
                        onJumpToAyah(target);
                        handleClose();
                      }}
                    />

                    {(() => {
                      const activeTip = selectedWord ?? hoveredWord;
                      if (!activeTip) {
                        return null;
                      }
                      const wordObj = ayah.words.find(
                        (w) => w.wordKey === activeTip.wordKey,
                      );
                      const primaryFlag = primaryFlagByWordKey.get(
                        activeTip.wordKey,
                      );
                      if (!wordObj) {
                        return null;
                      }
                      const explanation = formatTasmeeFlagExplanation({
                        ruleClass: primaryFlag?.ruleClass,
                        eventType: primaryFlag?.eventType,
                        expectedText:
                          primaryFlag?.expectedText ?? wordObj.textUthmani,
                        predictedText: primaryFlag?.predictedText,
                        predictedUnits: primaryFlag?.predictedUnits,
                        isUncertain: primaryFlag?.isUncertain,
                        snrDb: primaryFlag?.snrDb,
                        fullStatus: wordObj.fullStatus,
                      });
                      return (
                        <div
                          role="dialog"
                          onClick={(e) => e.stopPropagation()}
                          style={{
                            left: `${Math.max(12, activeTip.x - 128)}px`,
                            top: `${activeTip.y + 28}px`,
                          }}
                          className="absolute z-30 w-64 rounded-lg border border-border bg-popover p-2.5 text-xs text-popover-foreground shadow-lg"
                        >
                          <div className="mb-1.5 flex items-center justify-between gap-2">
                            <span className="font-semibold">
                              {primaryFlag
                                ? getRuleLabelAr(primaryFlag.ruleClass)
                                : explanation.titleAr}
                            </span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                explanation.category === "hifz"
                                  ? "bg-destructive/15 text-destructive"
                                  : explanation.category === "tashkeel"
                                    ? "bg-amber-500/15 text-amber-400"
                                    : "bg-teal-500/15 text-teal-300"
                              }`}
                            >
                              {explanation.categoryLabelAr}
                            </span>
                            {primaryFlag?.status === "unverified" && (
                              <span className="rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground">
                                غير موثّق بعد
                              </span>
                            )}
                          </div>
                          <div className="space-y-1 text-muted-foreground">
                            {explanation.comparisonLine ? (
                              <p className="font-serif text-sm leading-relaxed text-foreground">
                                {explanation.comparisonLine}
                              </p>
                            ) : (
                              <div>
                                المتوقع:{" "}
                                <span className="font-serif text-sm text-foreground">
                                  {wordObj.textUthmani || "—"}
                                </span>
                              </div>
                            )}
                            <p>{explanation.detailLine}</p>
                            {explanation.noiseWarning && (
                              <p className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[0.6875rem] text-amber-300">
                                {explanation.noiseWarning}
                              </p>
                            )}
                          </div>
                          <div className="mt-2 flex items-center justify-end gap-1.5">
                            {summary.audioUrl &&
                              wordObj.startMs !== undefined &&
                              wordObj.endMs !== undefined && (
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="secondary"
                                  onClick={() =>
                                    playWordClip(
                                      wordObj.startMs!,
                                      wordObj.endMs!,
                                    )
                                  }
                                >
                                  <PlayIcon className="size-3" />
                                  <span>تشغيل</span>
                                </Button>
                              )}
                            {summary.audioUrl && wordObj.startMs !== undefined && (
                              <Button size="xs" variant="secondary" onClick={() => {
                                const audio = audioRef.current;
                                if (!audio || wordObj.startMs === undefined) return;
                                audio.currentTime = wordObj.startMs / 1000;
                                clipEndMsRef.current = null;
                                void audio.play().catch(() => {});
                                setIsPlaying(true);
                              }}>تشغيل من هنا</Button>
                            )}
                            {primaryFlag && (
                              <Button
                                type="button"
                                size="xs"
                                variant="ghost"
                                onClick={() => {
                                  onDismissFlag(
                                    primaryFlag.wordKey,
                                    primaryFlag.ruleClass,
                                  );
                                  setSelectedWord(null);
                                  setHoveredWord(null);
                                }}
                              >
                                تجاهل / خطأ كاذب
                              </Button>
                            )}
                          </div>
                        </div>
                      );
                    })()}
                  </div>

                  {ayahFlags.length > 0 && (
                    <div className="mt-2.5 space-y-2.5 border-t border-border/70 pt-2">
                      {hifzFlags.length > 0 && (
                        <div className="space-y-1.5 rounded-md border border-destructive/30 bg-destructive/5 p-1.5">
                          <p className="px-1 text-xs font-semibold text-destructive">
                            أخطاء الحفظ
                          </p>
                          {hifzFlags.map((flag, idx) =>
                            renderFlagRow(flag, idx),
                          )}
                        </div>
                      )}
                      {tajweedTashkeelFlags.length > 0 && (
                        <div className="space-y-1.5 rounded-md border border-amber-500/30 bg-amber-500/5 p-1.5">
                          <p className="px-1 text-xs font-semibold text-amber-400">
                            تنبيهات التشكيل والتجويد
                          </p>
                          {tajweedTashkeelFlags.map((flag, idx) =>
                            renderFlagRow(flag, idx, true),
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
          </TabsContent>

          <TabsContent value="analysis" className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
            <div className="space-y-3">
              <section>
                <h3 className="mb-1 text-xs font-semibold text-muted-foreground">تغطية القواعد</h3>
                {summary.ruleCoverage === undefined ? (
                  <p className="text-xs text-muted-foreground">لا توجد بيانات تغطية محفوظة لهذه الجلسة.</p>
                ) : (
                  <ul className="space-y-1">
                    {[
                      ...RULE_COVERAGE_ORDER.filter((r) => r in summary.ruleCoverage!.checkedByRule),
                      ...Object.keys(summary.ruleCoverage.checkedByRule)
                        .filter((r) => !RULE_COVERAGE_ORDER.includes(r))
                        .sort(),
                    ].map((rule) => {
                      const checked = summary.ruleCoverage!.checkedByRule[rule] ?? 0;
                      const flagged = Math.min(
                        checked,
                        Math.max(0, summary.ruleCoverage!.flaggedByRule[rule] ?? 0),
                      );
                      return (
                        <li key={rule} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/35 px-2.5 py-1.5 text-xs">
                          <span>{getRuleLabelAr(rule)}</span>
                          <span className="tabular-nums">
                            تم فحص {toArabicNumbers(checked)} موضعًا: {toArabicNumbers(checked - flagged)} متقن · {toArabicNumbers(flagged)} تنبيه
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
              <section>
                <h3 className="mb-1 text-xs font-semibold text-muted-foreground">تشخيصات النموذج</h3>
                <div className="space-y-1 text-xs">
                  {summary.headDiagnostics?.meanConfidence !== undefined && (
                    <div className="flex items-center justify-between rounded-md bg-muted/35 px-2.5 py-1.5">
                      <span>متوسط ثقة النموذج</span>
                      <span className="tabular-nums">{toArabicNumbers(Math.round(summary.headDiagnostics.meanConfidence * 100))}٪</span>
                    </div>
                  )}
                  {summary.headDiagnostics?.meanBoundaryConfidence !== undefined && (
                    <div className="flex items-center justify-between rounded-md bg-muted/35 px-2.5 py-1.5">
                      <span>متوسط ثقة الحدود</span>
                      <span className="tabular-nums">{toArabicNumbers(Math.round(summary.headDiagnostics.meanBoundaryConfidence * 100))}٪</span>
                    </div>
                  )}
                  {summary.headDiagnostics?.meanTimingConfidence !== undefined && (
                    <div className="flex items-center justify-between rounded-md bg-muted/35 px-2.5 py-1.5">
                      <span>متوسط ثقة التوقيت</span>
                      <span className="tabular-nums">{toArabicNumbers(Math.round(summary.headDiagnostics.meanTimingConfidence * 100))}٪</span>
                    </div>
                  )}
                  {summary.speakingRate?.hasReliableEstimate && (
                    <div className="flex items-center justify-between rounded-md bg-muted/35 px-2.5 py-1.5">
                      <span>سرعة التلاوة</span>
                      <span>
                        {PACE_LABELS_AR[summary.speakingRate.pace] ?? summary.speakingRate.pace} · متوسط الحركة{" "}
                        {toArabicNumbers(Math.round(summary.speakingRate.avgShortVowelMs))}{" "}
                        <span dir="ltr">ms</span>
                      </span>
                    </div>
                  )}
                  {snrValues.length > 0 && (
                    <div className="flex items-center justify-between rounded-md bg-muted/35 px-2.5 py-1.5">
                      <span>نسبة الإشارة إلى الضوضاء</span>
                      <span dir="ltr" className="tabular-nums">
                        SNR {Math.round(Math.min(...snrValues))}–{Math.round(Math.max(...snrValues))} dB
                      </span>
                    </div>
                  )}
                  {summary.headDiagnostics && summary.headDiagnostics.headsPresent.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-1">
                      {summary.headDiagnostics.headsPresent.map((h) => (
                        <Badge key={h} variant="outline" dir="ltr" className="font-mono text-[10px]">{h}</Badge>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            </div>
          </TabsContent>

          <TabsContent value="settings" className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
            <div className="space-y-1 text-xs">
              {summary.mode && MODE_LABELS_AR[summary.mode] && (
                <div className="flex items-center justify-between rounded-md bg-muted/35 px-2.5 py-1.5"><span>وضع التسميع</span><span>{MODE_LABELS_AR[summary.mode]}</span></div>
              )}
              {summary.sensitivity && SENSITIVITY_LABELS_AR[summary.sensitivity] && (
                <div className="flex items-center justify-between rounded-md bg-muted/35 px-2.5 py-1.5"><span>مستوى الصرامة</span><span>{SENSITIVITY_LABELS_AR[summary.sensitivity]}</span></div>
              )}
              {summary.detectTajweed !== undefined && (
                <div className="flex items-center justify-between rounded-md bg-muted/35 px-2.5 py-1.5"><span>تفعيل التجويد</span><span>{summary.detectTajweed ? "نعم" : "لا"}</span></div>
              )}
              {summary.holdOnMistake !== undefined && (
                <div className="flex items-center justify-between rounded-md bg-muted/35 px-2.5 py-1.5"><span>التثبيت عند الخطأ</span><span>{summary.holdOnMistake ? "نعم" : "لا"}</span></div>
              )}
              {summary.maskStyle !== undefined && (
                <div className="flex items-center justify-between rounded-md bg-muted/35 px-2.5 py-1.5"><span>نوع الإخفاء</span><span>{summary.maskStyle}</span></div>
              )}
              {summary.exemptLetters !== undefined && (
                <div className="flex items-center justify-between rounded-md bg-muted/35 px-2.5 py-1.5"><span>الحروف المستثناة</span><span>{summary.exemptLetters.length > 0 ? summary.exemptLetters.join("، ") : "لا شيء"}</span></div>
              )}
              {summary.mode !== undefined && (
                <div className="flex items-center justify-between rounded-md bg-muted/35 px-2.5 py-1.5"><span>الاحتساب في الإتقان</span><span>{summary.mode === "follow_along" ? "لا يُحتسب" : "يُحتسب"}</span></div>
              )}
            </div>
          </TabsContent>
        </Tabs>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border px-3 py-2.5">
          {onRetestMistakes && metrics.weakWordKeys.length > 0 ? (
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                onRetestMistakes({
                  ayahs: metrics.weakAyahs,
                  wordKeys: metrics.weakWordKeys,
                });
                handleClose();
              }}
            >
              <RotateCcwIcon className="size-4" />
              <span>اختبرني في مواضع أخطائي فقط</span>
            </Button>
          ) : (
            <span />
          )}
          <Button type="button" onClick={handleClose}>
            إغلاق
          </Button>
                </div>
      </aside>
  );
}
