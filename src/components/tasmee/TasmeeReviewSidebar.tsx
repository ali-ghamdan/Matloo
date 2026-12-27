import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  PauseIcon,
  PlayIcon,
  RotateCcwIcon,
  Volume2Icon,
  XIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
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
  buildFailureReportPayload,
  downloadFailureReportJson,
  extractFailureReportClip,
} from "@/lib/tasmee-report-export";
import {
  classifyTasmeeFlag,
  formatTasmeeFlagExplanation,
} from "@/lib/tasmee-explanation";
import {
  diffExpectedHeardUnits,
  highlightUthmanicWordLetters,
  phonemeIdsToArabic,
} from "@/lib/tasmee-phoneme-arabic";
import {
  createPlaybackCueIndex,
  resolveActivePlaybackPositionFromIndex,
  resolveWordReplayWindow,
  type ActivePlaybackPosition,
  type ReplayWordTiming,
} from "@/lib/tasmee-review-playback";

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

const REVIEW_MIN_WIDTH = 340;
const REVIEW_MAX_WIDTH = 720;

export interface TasmeeRetestMistakesPayload {
  readonly ayahs: readonly { surah: number; ayah: number; page: number }[];
  readonly wordKeys: readonly string[];
}

export interface TasmeeReviewSidebarProps {
  summary: TasmeeSessionSummary | null;
  width: number;
  onWidthChange: (width: number) => void;
  onClose: () => void;
  onDismissFlag: (wordKey: string, ruleClass?: string) => void;
  onJumpToAyah: (target: AyahTeleportTarget) => void;
  onActiveVerseChange?: (target: AyahTeleportTarget) => void;
  onActivePlaybackPosition?: (position: ActivePlaybackPosition | null) => void;
  onRetestMistakes?: (payload: TasmeeRetestMistakesPayload) => void;
}

interface SummaryMetrics {
  accuracyPercent: number | null;
  locatedCount: number;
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
    let locatedCount = 0;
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

        const wordFlags = flagsByWordKey.get(word.wordKey) ?? [];
        const hasRedFlag = wordFlags.some((f) => f.severity === "red");
        if (word.fullStatus === "located" || word.status === "located") {
          locatedCount += 1;
          if (hasRedFlag) {
            errorWordsCount += 1;
            weakWordKeySet.add(word.wordKey);
            weakAyahMap.set(ayahKey, {
              surah: ayah.surah,
              ayah: ayah.ayah,
              page: ayah.page,
            });
          }
          continue;
        }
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
          recitedCount += 1;
          errorWordsCount += 1;
          weakWordKeySet.add(word.wordKey);
          weakAyahMap.set(ayahKey, {
            surah: ayah.surah,
            ayah: ayah.ayah,
            page: ayah.page,
          });
        } else if (isPeeked) {
          weakWordKeySet.add(word.wordKey);
          weakAyahMap.set(ayahKey, {
            surah: ayah.surah,
            ayah: ayah.ayah,
            page: ayah.page,
          });
        } else if (isSelfCorrected) {
          recitedCount += 1;
          credit += selfCorrectedWeight;
          selfCorrectedCount += 1;
        } else {
          recitedCount += 1;
          credit += 1;
          masteredCount += 1;
        }
      }
    }

    if (!hasAnyFullStatus && summary.peeksCount > 0 && recitedCount > 0) {
      const peekPenalty = Math.min(summary.peeksCount, masteredCount) * 0.5;
      credit = Math.max(0, credit - peekPenalty);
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
      locatedCount > 0
        ? null
        : recitedCount > 0
          ? Math.max(0, Math.min(100, Math.round((credit / recitedCount) * 100)))
          : summary.totalWords === 0
            ? 100
            : null;

    return {
      accuracyPercent,
      locatedCount,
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
  const accuracyPercent =
    summary.accuracyPercent !== undefined
      ? summary.accuracyPercent
      : summary.totalWords === 0
        ? 100
        : null;

  return {
    accuracyPercent,
    locatedCount: 0,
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
  width,
  onWidthChange,
  onClose,
  onDismissFlag,
  onJumpToAyah,
  onActiveVerseChange,
  onActivePlaybackPosition,
  onRetestMistakes,
}: TasmeeReviewSidebarProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const clipEndMsRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const listScrollRef = useRef<HTMLDivElement | null>(null);
  const ayahCardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const lastSyncedAyahKeyRef = useRef<string | null>(null);
  const lastPlaybackPublishRef = useRef<number>(0);
  const asideRef = useRef<HTMLElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    startX: number;
    startWidth: number;
    nextWidth: number;
  } | null>(null);

  const maxSidebarWidth = useCallback(() => {
    return Math.min(
      REVIEW_MAX_WIDTH,
      Math.max(REVIEW_MIN_WIDTH, window.innerWidth - 520),
    );
  }, []);

  const handleResizeStart = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) {
        return;
      }
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      dragRef.current = {
        startX: event.clientX,
        startWidth: width,
        nextWidth: width,
      };
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
    },
    [width],
  );

  const handleResizeMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current;
      if (!drag) {
        return;
      }
      const next = Math.min(
        maxSidebarWidth(),
        Math.max(
          REVIEW_MIN_WIDTH,
          drag.startWidth + (event.clientX - drag.startX),
        ),
      );
      drag.nextWidth = next;
      if (asideRef.current) {
        asideRef.current.style.width = `${next}px`;
      }
    },
    [maxSidebarWidth],
  );

  const handleResizeEnd = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current;
      dragRef.current = null;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      if (!drag) {
        return;
      }
      if (asideRef.current) {
        asideRef.current.style.width = "";
      }
      onWidthChange(drag.nextWidth);
    },
    [onWidthChange],
  );

  const handleResizeKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
        return;
      }
      event.preventDefault();
      const delta = event.key === "ArrowRight" ? 16 : -16;
      const next = Math.min(
        maxSidebarWidth(),
        Math.max(REVIEW_MIN_WIDTH, width + delta),
      );
      onWidthChange(next);
    },
    [maxSidebarWidth, onWidthChange, width],
  );

  useEffect(() => {
    return () => {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, []);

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
  const [ayahFilter, setAyahFilter] = useState<"all" | "flagged">("flagged");
  const [exportTarget, setExportTarget] = useState<{
    readonly flag: TasmeeFlagItem;
    readonly wordText: string;
    readonly startMs?: number;
    readonly endMs?: number;
    readonly cutStartMs?: number;
    readonly cutEndMs?: number;
  } | null>(null);
  const [exportAdultConfirmed, setExportAdultConfirmed] = useState(false);
  const [isExportingReport, setIsExportingReport] = useState(false);

  useEffect(() => {
    if (!selectedWord) {
      return;
    }
    const onPointerDown = (event: globalThis.PointerEvent) => {
      const tooltip = tooltipRef.current;
      if (tooltip && !tooltip.contains(event.target as Node)) {
        setSelectedWord(null);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [selectedWord]);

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

  const playbackCueIndex = useMemo(
    () => createPlaybackCueIndex(summary),
    [summary],
  );

  const activePosition = useMemo(
    () =>
      resolveActivePlaybackPositionFromIndex(playbackCueIndex, playbackMs),
    [playbackCueIndex, playbackMs],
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

  useEffect(() => {
    onActivePlaybackPosition?.(activePosition);
  }, [activePosition, onActivePlaybackPosition]);

  useEffect(() => {
    return () => onActivePlaybackPosition?.(null);
  }, [onActivePlaybackPosition]);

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
    if (!activePosition) {
      lastSyncedAyahKeyRef.current = null;
      return;
    }
    if (lastSyncedAyahKeyRef.current === activePosition.ayahKey) {
      return;
    }
    lastSyncedAyahKeyRef.current = activePosition.ayahKey;
    scrollTimelineToWord(activePosition.ayahKey);
    const ayah = summary?.ayahs.find(
      (item) => `${item.surah}:${item.ayah}` === activePosition.ayahKey,
    );
    if (ayah) {
      onActiveVerseChange?.({
        surah: ayah.surah,
        ayah: ayah.ayah,
        page: ayah.page,
      });
    }
  }, [activePosition, onActiveVerseChange, scrollTimelineToWord, summary]);

  // Reset playback state when dialog closes.
  const handleClose = useCallback(() => {
    setIsPlaying(false);
    setDurationSec(0);
    setPlaybackMs(0);
    setHoveredWord(null);
    setSelectedWord(null);
    clipEndMsRef.current = null;
    lastSyncedAyahKeyRef.current = null;
    lastPlaybackPublishRef.current = 0;
    onClose();
  }, [onClose]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") {
        return;
      }
      if (selectedWord) {
        setSelectedWord(null);
        return;
      }
      handleClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleClose, selectedWord]);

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
      const now = performance.now();
      if (now - lastPlaybackPublishRef.current >= 80) {
        lastPlaybackPublishRef.current = now;
        setPlaybackMs(currentMs);
      }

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

  const playWordClip = useCallback((timing: ReplayWordTiming) => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }
    const durationMs =
      Number.isFinite(audio.duration) && audio.duration > 0
        ? audio.duration * 1000
        : undefined;
    const clipWindow = resolveWordReplayWindow(timing, durationMs);
    if (!clipWindow) {
      return;
    }
    const startSec = clipWindow.startMs / 1000;
    clipEndMsRef.current = clipWindow.endMs;
    audio.currentTime = startSec;
    setPlaybackMs(clipWindow.startMs);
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

  const closeFailureExportDialog = () => {
    if (isExportingReport) {
      return;
    }
    setExportTarget(null);
    setExportAdultConfirmed(false);
  };

  const confirmFailureExport = async () => {
    if (!summary || !exportTarget || !exportAdultConfirmed || isExportingReport) {
      return;
    }
    setIsExportingReport(true);
    try {
      const { flag, wordText, startMs, endMs, cutStartMs, cutEndMs } = exportTarget;
      const basePayload = buildFailureReportPayload({
        wordKey: flag.wordKey,
        expectedText:
          flag.expectedText ?? (wordText.length > 0 ? wordText : undefined),
        expectedUnits: flag.expectedUnits,
        predictedText:
          flag.predictedText ??
          (flag.predictedUnits && flag.predictedUnits.length > 0
            ? phonemeIdsToArabic(flag.predictedUnits) || undefined
            : undefined),
        predictedUnits: flag.predictedUnits,
        ruleClass: flag.ruleClass,
        severity: flag.severity,
        startMs,
        endMs,
        cutStartMs,
        cutEndMs,
        isUncertain: flag.isUncertain,
        snrDb: flag.snrDb,
        modelVersion: summary.modelVersion,
      });
      const audioClip = await extractFailureReportClip(
        summary.audioUrl,
        basePayload.cutStartMs,
        basePayload.cutEndMs,
      );
      downloadFailureReportJson(
        audioClip ? { ...basePayload, audioClip } : basePayload,
      );
      setExportTarget(null);
      setExportAdultConfirmed(false);
    } finally {
      setIsExportingReport(false);
    }
  };

  if (!summary || !metrics) {
    return null;
  }

  const firstAyah = summary.ayahs[0];
  const lastAyah = summary.ayahs[summary.ayahs.length - 1];
  const headerSurahName = firstAyah
    ? (SURAHS[firstAyah.surah - 1]?.nameAr ??
      `سورة ${toArabicNumbers(firstAyah.surah)}`)
    : "ملخص جلسة التسميع";
  const visibleAyahs =
    ayahFilter === "flagged"
      ? summary.ayahs.filter((a) =>
          a.words.some((w) => flagsByWordKey.has(w.wordKey)),
        )
      : summary.ayahs;

  return (
    <aside
      ref={asideRef}
      dir="rtl"
      aria-label="مراجعة جلسة التسميع"
      style={{ width }}
      className="relative flex h-full max-w-[92vw] shrink-0 flex-col border-s border-border bg-card text-card-foreground"
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="تغيير عرض لوحة المراجعة"
        aria-valuenow={Math.round(width)}
        aria-valuemin={REVIEW_MIN_WIDTH}
        aria-valuemax={REVIEW_MAX_WIDTH}
        tabIndex={0}
        onPointerDown={handleResizeStart}
        onPointerMove={handleResizeMove}
        onPointerUp={handleResizeEnd}
        onPointerCancel={handleResizeEnd}
        onKeyDown={handleResizeKeyDown}
        className="absolute inset-y-0 start-[-8px] z-20 w-2 cursor-col-resize touch-none rounded-full transition-colors hover:bg-primary/40 focus-visible:bg-primary/40 focus-visible:outline-none"
      />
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
            {metrics.accuracyPercent === null
              ? "—"
              : `${toArabicNumbers(metrics.accuracyPercent)}٪`}
          </span>
          <span className="text-xs text-muted-foreground">الدقة</span>
        </div>
        {metrics.accuracyPercent !== null ? (
          <Progress value={metrics.accuracyPercent} aria-label="دقة الجلسة" />
        ) : (
          <p className="text-xs text-muted-foreground">
            لم تُحتسب الدقة؛ المواضع المتتبعة ليست حكماً على صحة التلاوة.
          </p>
        )}
        {summary.speakingRate?.hasReliableEstimate && (
          <p className="text-xs text-muted-foreground">
            السرعة: {PACE_LABELS_AR[summary.speakingRate.pace] ?? summary.speakingRate.pace} · متوسط الحركة{" "}
            {toArabicNumbers(Math.round(summary.speakingRate.avgShortVowelMs))}{" "}
            <span dir="ltr">ms</span>
          </p>
        )}
        <div className="grid grid-cols-3 gap-2 text-center sm:grid-cols-6">
          <div className="rounded-lg border border-border bg-muted/40 p-2.5">
            <div className="text-xs text-muted-foreground">مواضع متتبعة</div>
            <div className="mt-0.5 text-base font-bold text-muted-foreground tabular-nums">
              {toArabicNumbers(metrics.locatedCount)}
            </div>
          </div>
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
          </div>
        )}

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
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
                const cutStartMs =
                  flag.cutStartMs ??
                  (flag.startMs === undefined ? wordObj?.cutStartMs : undefined);
                const cutEndMs =
                  flag.cutEndMs ??
                  (flag.endMs === undefined ? wordObj?.cutEndMs : undefined);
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
                const unitPairs =
                  flag.expectedUnits && flag.expectedUnits.length > 0
                    ? diffExpectedHeardUnits(
                        flag.expectedUnits,
                        flag.predictedUnits ?? [],
                      )
                    : [];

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
                        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium ${
                          flag.isUncertain
                            ? "bg-muted text-muted-foreground"
                            : flag.severity === "red"
                              ? "bg-destructive/15 text-destructive"
                              : "bg-amber-500/15 text-amber-400"
                        }`}
                      >
                        <span aria-hidden="true">
                          {flag.isUncertain ? "↺" : flag.severity === "red" ? "⚑" : "●"}
                        </span>
                        {getRuleLabelAr(flag.ruleClass)}
                      </span>
                      {flag.isUncertain && (
                        <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                          غير مؤكد — أعد المحاولة
                        </span>
                      )}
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
                      {unitPairs.length === 0 &&
                        flag.predictedUnits &&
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
                            onClick={() =>
                              playWordClip({ startMs, endMs, cutStartMs, cutEndMs })
                            }
                          >
                            <PlayIcon className="size-3" />
                            <span>تشغيل</span>
                          </Button>
                        )}
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        title="تصدير بلاغ خطأ كاذب (مقطع صوتي قصير + JSON بدون بيانات شخصية)"
                        onClick={() => {
                          setExportTarget({
                            flag,
                            wordText: wordObj?.textUthmani ?? "",
                            startMs,
                            endMs,
                            cutStartMs,
                            cutEndMs,
                          });
                          setExportAdultConfirmed(false);
                        }}
                      >
                        تصدير بلاغ
                      </Button>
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
                    {unitPairs.length > 0 && (
                      <p className="w-full font-serif text-sm text-foreground">
                        {unitPairs
                          .map(
                            (pair) =>
                              `المتوقع: ${pair.expected} · المسموع: ${pair.heard}`,
                          )
                          .join(" | ")}
                      </p>
                    )}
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
                        expectedUnits: primaryFlag?.expectedUnits,
                        predictedText: primaryFlag?.predictedText,
                        predictedUnits: primaryFlag?.predictedUnits,
                        isUncertain: primaryFlag?.isUncertain,
                        snrDb: primaryFlag?.snrDb,
                        ruleDetails: primaryFlag?.ruleDetails,
                        fullStatus: wordObj.fullStatus,
                      });
                      const isPinned = selectedWord !== null;
                      const half = 144;
                      const left = Math.min(
                        Math.max(activeTip.x, half + 8),
                        Math.max(half + 8, window.innerWidth - half - 8),
                      );
                      const top = Math.min(
                        Math.max(8, activeTip.y + 28),
                        Math.max(8, window.innerHeight - 320),
                      );
                      return createPortal(
                        <div
                          ref={tooltipRef}
                          dir="rtl"
                          role={isPinned ? "dialog" : "tooltip"}
                          onClick={(e) => e.stopPropagation()}
                          style={{ left, top }}
                          className={`fixed z-[120] w-72 max-w-[calc(100vw-1.5rem)] rounded-lg border border-border bg-popover p-2.5 text-xs text-popover-foreground shadow-lg ${
                            isPinned
                              ? "pointer-events-auto"
                              : "pointer-events-none"
                          }`}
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
                            {(primaryFlag?.status === "experimental" ||
                              primaryFlag?.status === "unverified") && (
                              <span className="rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground">
                                تجريبي
                              </span>
                            )}
                          </div>
                          <div className="space-y-1 text-muted-foreground">
                            {explanation.comparisonLine ? (
                              <p className="whitespace-normal break-words font-serif text-sm leading-relaxed text-foreground">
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
                          {isPinned && (
                            <div className="mt-2 flex items-center justify-end gap-1.5">
                              {summary.audioUrl &&
                                wordObj.startMs !== undefined &&
                                wordObj.endMs !== undefined && (
                                  <Button
                                    type="button"
                                    size="xs"
                                    variant="secondary"
                                    onClick={() =>
                                      playWordClip({
                                        startMs: wordObj.startMs,
                                        endMs: wordObj.endMs,
                                        cutStartMs: wordObj.cutStartMs,
                                        cutEndMs: wordObj.cutEndMs,
                                      })
                                    }
                                  >
                                    <PlayIcon className="size-3" />
                                    <span>تشغيل</span>
                                  </Button>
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
                          )}
                        </div>,
                        document.body,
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
        </div>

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

      <Dialog
        open={exportTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            closeFailureExportDialog();
          }
        }}
      >
        <DialogContent dir="rtl" className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>تصدير بلاغ خطأ كاذب</DialogTitle>
            <DialogDescription>
              يُرسل هذا البلاغ اختيارياً إلى Quran Lab لتحسين دقة النموذج. يتضمن
              ملف JSON بيانات الآية والكلمة والنتيجة المتوقعة والمسموعة وإصدار
              النموذج، ومقطعاً صوتياً قصيراً عند توفر تسجيل الجلسة، دون بيانات
              شخصية.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2 text-[0.8125rem]">
            {exportTarget && (
              <p className="rounded-md border border-border bg-muted/30 px-3 py-2 text-muted-foreground">
                {getRuleLabelAr(exportTarget.flag.ruleClass)} —{" "}
                <span dir="ltr">{exportTarget.flag.wordKey}</span>
              </p>
            )}
            <p className="text-muted-foreground">
              لن يُرسل البلاغ تلقائياً؛ يتم تنزيل ملف JSON فقط.
            </p>
            <label className="flex cursor-pointer items-start gap-2 rounded-md border border-border bg-secondary/20 px-3 py-2">
              <input
                type="checkbox"
                checked={exportAdultConfirmed}
                onChange={(e) => setExportAdultConfirmed(e.target.checked)}
                className="mt-0.5 size-4 accent-primary"
              />
              <span>
                أؤكد أنني بالغ (١٨ عاماً أو أكثر) وأنني أختار تصدير هذا البلاغ
                بنفسي.
              </span>
            </label>
          </div>
          <DialogFooter className="gap-2 sm:justify-end">
            <Button
              type="button"
              variant="outline"
              disabled={isExportingReport}
              onClick={closeFailureExportDialog}
            >
              إلغاء
            </Button>
            <Button
              type="button"
              disabled={!exportAdultConfirmed || isExportingReport}
              onClick={() => void confirmFailureExport()}
            >
              {isExportingReport ? "جارٍ التصدير..." : "تصدير البلاغ"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      </aside>
  );
}
