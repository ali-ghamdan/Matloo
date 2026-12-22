import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircleIcon,
  ArrowDownToLineIcon,
  ArrowLeftIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Loader2Icon,
  PauseIcon,
  PlayIcon,
  Repeat1Icon,
  RepeatIcon,
  SquareIcon,
  UserRoundIcon,
  XIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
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
import { SURAHS } from "@/data/quran-metadata";
import type {
  AudioPlayheadSnapshot,
  AudioHifzRepeat,
  AudioPlaybackRange,
  AudioPlayerStatus,
  AudioSleepTimer,
} from "@/hooks/useAudioPlayer";
import { mapRiwayahCodeToMushafId } from "@/lib/audio-riwayah-core";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import type { RecitationItem, TimingLevel } from "@/lib/mp3quran";
import { getRiwayahSurahAyahCount } from "@/lib/qiraat-map";
import { cn } from "@/lib/utils";

export type AudioPlayerHudPlacement = "top" | "bottom";

export interface AudioPlayerHudProps {
  placement?: AudioPlayerHudPlacement;
  status: AudioPlayerStatus;
  isBuffering: boolean;
  activeMushafId: string;
  recitation: RecitationItem | null;
  range: AudioPlaybackRange | null;
  hifzRepeat: AudioHifzRepeat;
  readonly getPlayheadSnapshot: () => AudioPlayheadSnapshot;
  effectiveTimingLevel: TimingLevel;
  availableTimingLevels: readonly TimingLevel[];
  currentSurah: number;
  currentAyah: number;
  errorMessage: string | null;
  isCurrentSurahLocal?: boolean;
  isDownloadingSurah?: boolean;
  hasOfflineDownloadTarget?: boolean;
  onDownloadCurrentSurah?: () => void;
  onStartPlayback: (range: AudioPlaybackRange) => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onNextAyah: () => void;
  onPrevAyah: () => void;
  onSetRange: (range: AudioPlaybackRange) => void;
  onSetHifzRepeat: (repeat: AudioHifzRepeat) => void;
  sleepTimer: AudioSleepTimer;
  onSetSleepTimer: (timer: AudioSleepTimer) => void;
  onSetTimingLevel: (level: TimingLevel) => void;
  onOpenReciterPicker: () => void;
  onDismissError: () => void;
}

const REPEAT_COUNTS: readonly { value: number; badge: string; label: string }[] = [
  { value: 0, badge: "١×", label: "مرة واحدة" },
  { value: 1, badge: "٢×", label: "مرتين" },
  { value: 2, badge: "٣×", label: "٣ مرات" },
  { value: 4, badge: "٥×", label: "٥ مرات" },
  { value: -1, badge: "∞", label: "مستمر" },
];

const PAUSE_AFTER_VERSE_OPTIONS: readonly {
  value: string;
  label: string;
}[] = [
  { value: "0", label: "بدون سكتة" },
  { value: "auto", label: "سكتة: تلقائي" },
  { value: "2", label: "سكتة: ٢ث" },
  { value: "3", label: "سكتة: ٣ث" },
  { value: "5", label: "سكتة: ٥ث" },
  { value: "8", label: "سكتة: ٨ث" },
  { value: "10", label: "سكتة: ١٠ث" },
  { value: "15", label: "سكتة: ١٥ث" },
  { value: "20", label: "سكتة: ٢٠ث" },
  { value: "30", label: "سكتة: ٣٠ث" },
];

const SLEEP_TIMER_OPTIONS: readonly { value: string; label: string }[] = [
  { value: "off", label: "بدون مؤقت" },
  { value: "5", label: "بعد ٥ دقائق" },
  { value: "10", label: "بعد ١٠ دقائق" },
  { value: "15", label: "بعد ١٥ دقيقة" },
  { value: "30", label: "بعد ٣٠ دقيقة" },
  { value: "60", label: "بعد ٦٠ دقيقة" },
  { value: "end_of_ayah", label: "عند نهاية الآية" },
  { value: "end_of_surah", label: "عند نهاية السورة" },
];

const TIMING_LEVEL_OPTIONS: readonly { value: TimingLevel; label: string }[] = [
  { value: "phoneme", label: "فونيم" },
  { value: "letter", label: "حرف" },
  { value: "word", label: "كلمة" },
  { value: "ayah", label: "آية" },
];

function getRepeatMeta(value: number) {
  return REPEAT_COUNTS.find((c) => c.value === value) ?? REPEAT_COUNTS[0];
}

function nextRepeatValue(current: number): number {
  const idx = REPEAT_COUNTS.findIndex((c) => c.value === current);
  return REPEAT_COUNTS[(idx + 1) % REPEAT_COUNTS.length].value;
}

function surahAyahCount(mushafId: string, surah: number): number {
  return (
    getRiwayahSurahAyahCount(mushafId, surah) ??
    SURAHS.find((s) => s.number === surah)?.ayahCount ??
    1
  );
}

export function AudioPlayerHud({
  placement = "top",
  status,
  isBuffering,
  activeMushafId,
  recitation,
  range,
  hifzRepeat,
  getPlayheadSnapshot,
  effectiveTimingLevel,
  availableTimingLevels,
  currentSurah,
  currentAyah,
  errorMessage,
  isCurrentSurahLocal,
  isDownloadingSurah,
  hasOfflineDownloadTarget,
  onDownloadCurrentSurah,
  onStartPlayback,
  onPause,
  onResume,
  onStop,
  onNextAyah,
  onPrevAyah,
  onSetRange,
  onSetHifzRepeat,
  sleepTimer,
  onSetSleepTimer,
  onSetTimingLevel,
  onOpenReciterPicker,
  onDismissError,
}: AudioPlayerHudProps) {
  const [draftStartSurah, setDraftStartSurah] = useState<number>(currentSurah);
  const [draftStartAyah, setDraftStartAyah] = useState<number>(currentAyah);
  const [draftEndSurah, setDraftEndSurah] = useState<number>(currentSurah);
  const [draftEndAyah, setDraftEndAyah] = useState<number>(() =>
    surahAyahCount(activeMushafId, currentSurah),
  );
  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const progressSecondsRef = useRef<HTMLSpanElement | null>(null);
  const lastSecondsLabelRef = useRef<string>("");
  const lastCooldownRef = useRef(false);

  useEffect(() => {
    if (status !== "playing") {
      return;
    }
    let frame = 0;
    const paint = () => {
      const snapshot = getPlayheadSnapshot();
      const now = Date.now();
      let progress = 0;
      let cooldown = false;
      let remainingSec = 0;
      if (snapshot.cooldownEndsAtMs !== null && snapshot.cooldownTotalMs > 0) {
        cooldown = true;
        const remainingMs = Math.max(0, snapshot.cooldownEndsAtMs - now);
        progress = Math.min(1, remainingMs / snapshot.cooldownTotalMs);
        remainingSec = Math.ceil(remainingMs / 1000);
      } else if (snapshot.verseEndMs > snapshot.verseStartMs) {
        const total = snapshot.verseEndMs - snapshot.verseStartMs;
        const elapsed = Math.min(
          total,
          Math.max(0, snapshot.positionMs - snapshot.verseStartMs),
        );
        progress = elapsed / total;
        remainingSec = Math.max(
          0,
          Math.ceil((snapshot.verseEndMs - snapshot.positionMs) / 1000),
        );
      }
      const bar = progressBarRef.current;
      if (bar) {
        bar.style.transform = `scaleX(${progress.toFixed(4)})`;
        if (cooldown !== lastCooldownRef.current) {
          bar.classList.toggle("bg-amber-500", cooldown);
          bar.classList.toggle("bg-primary", !cooldown);
          lastCooldownRef.current = cooldown;
        }
      }
      const label = `${cooldown ? "سكتة " : ""}${toArabicNumbers(remainingSec)}ث`;
      if (progressSecondsRef.current && label !== lastSecondsLabelRef.current) {
        lastSecondsLabelRef.current = label;
        progressSecondsRef.current.textContent = label;
      }
      frame = window.requestAnimationFrame(paint);
    };
    frame = window.requestAnimationFrame(paint);
    return () => window.cancelAnimationFrame(frame);
  }, [getPlayheadSnapshot, status]);

  const startSurah = range?.startSurah ?? draftStartSurah;
  const startAyah = range?.startAyah ?? draftStartAyah;
  const endSurah = range?.endSurah ?? draftEndSurah;
  const endAyah = range?.endAyah ?? draftEndAyah;

  const startSurahMeta = SURAHS.find((s) => s.number === startSurah);
  const endSurahMeta = SURAHS.find((s) => s.number === endSurah);
  const maxStartAyah = surahAyahCount(activeMushafId, startSurah);
  const maxEndAyah = surahAyahCount(activeMushafId, endSurah);

  const surahOptions = useMemo(
    () =>
      SURAHS.map((s) => (
        <SelectItem key={s.number} value={String(s.number)}>
          {toArabicNumbers(s.number)}. {s.nameAr}
        </SelectItem>
      )),
    [],
  );

  const startAyahOptions = useMemo(
    () =>
      Array.from({ length: maxStartAyah }, (_, i) => i + 1).map((a) => (
        <SelectItem key={a} value={String(a)}>
          {toArabicNumbers(a)}
        </SelectItem>
      )),
    [maxStartAyah],
  );

  const endAyahOptions = useMemo(
    () =>
      Array.from({ length: maxEndAyah }, (_, i) => i + 1)
        .filter((a) => endSurah > startSurah || a >= startAyah)
        .map((a) => (
          <SelectItem key={a} value={String(a)}>
            {toArabicNumbers(a)}
          </SelectItem>
        )),
    [endSurah, maxEndAyah, startAyah, startSurah],
  );

  const selectableLevels = useMemo(
    () =>
      TIMING_LEVEL_OPTIONS.filter((opt) =>
        availableTimingLevels.includes(opt.value),
      ),
    [availableTimingLevels],
  );

  if (status === "closed") {
    return null;
  }

  const isConfiguring = status === "configuring" || range === null;
  const isPlaying = status === "playing";
  const isWaiting = status === "loading" || isBuffering;

  const commitRange = (
    nextStartSurah: number,
    nextStartAyah: number,
    nextEndSurah: number,
    nextEndAyah: number,
  ) => {
    const startMax = surahAyahCount(activeMushafId, nextStartSurah);
    const clampedStartAyah = Math.min(Math.max(1, nextStartAyah), startMax);
    const normalizedEndSurah = Math.max(nextStartSurah, nextEndSurah);
    const endMax = surahAyahCount(activeMushafId, normalizedEndSurah);
    let clampedEndAyah = Math.min(Math.max(1, nextEndAyah), endMax);
    if (
      normalizedEndSurah === nextStartSurah &&
      clampedEndAyah < clampedStartAyah
    ) {
      clampedEndAyah = clampedStartAyah;
    }

    setDraftStartSurah(nextStartSurah);
    setDraftStartAyah(clampedStartAyah);
    setDraftEndSurah(normalizedEndSurah);
    setDraftEndAyah(clampedEndAyah);

    onSetRange({
      startSurah: nextStartSurah,
      startAyah: clampedStartAyah,
      endSurah: normalizedEndSurah,
      endAyah: clampedEndAyah,
    });
  };

  const handlePlayPause = () => {
    if (isWaiting) return;
    if (isPlaying) {
      onPause();
      return;
    }
    if (isConfiguring) {
      const targetRange: AudioPlaybackRange = {
        startSurah,
        startAyah,
        endSurah,
        endAyah,
      };
      onSetRange(targetRange);
      onStartPlayback(targetRange);
      return;
    }
    if (status === "ended" && range) {
      onStartPlayback(range);
      return;
    }
    onResume();
  };

  const verseRepeatMeta = getRepeatMeta(hifzRepeat.ayahRepeat);
  const rangeRepeatMeta = getRepeatMeta(hifzRepeat.rangeRepeat);
  const timingExactMatch = Boolean(
    recitation &&
      mapRiwayahCodeToMushafId(recitation.riwayahCode) === activeMushafId,
  );
  const activeTimingLabel =
    TIMING_LEVEL_OPTIONS.find((opt) => opt.value === effectiveTimingLevel)
      ?.label ?? "فونيم";

  return (
    <div
      dir="rtl"
      role="region"
      aria-label="مشغل التلاوة"
      className={cn(
        "pointer-events-none fixed inset-x-0 z-30 flex flex-col items-center gap-2",
        placement === "bottom" ? "bottom-14 px-2" : "top-12 px-4",
      )}
    >
      {errorMessage && (
        <div
          role="alert"
          className="pointer-events-auto flex items-center gap-2 rounded-lg border border-destructive/40 bg-popover/95 px-3 py-1.5 text-xs text-destructive shadow-md backdrop-blur-md"
        >
          <AlertCircleIcon className="size-3.5 shrink-0" />
          <span>{errorMessage}</span>
          {hasOfflineDownloadTarget && onDownloadCurrentSurah && (
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={isDownloadingSurah}
              onClick={onDownloadCurrentSurah}
              className="shrink-0 gap-1"
            >
              {isDownloadingSurah ? (
                <Loader2Icon className="animate-spin" />
              ) : (
                <ArrowDownToLineIcon />
              )}
              تنزيل السورة
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={onDismissError}
            aria-label="إغلاق رسالة الخطأ"
          >
            <XIcon />
          </Button>
        </div>
      )}

      <div
        className={cn(
          "pointer-events-auto relative flex max-w-full flex-wrap items-center gap-1.5 overflow-hidden rounded-xl border border-border bg-popover/95 px-2.5 py-1.5 shadow-lg backdrop-blur-md",
          placement === "bottom" && "w-full",
        )}
      >
        {/* 1. Current Recitation */}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onOpenReciterPicker}
          className="h-7 gap-1.5 px-2 text-xs"
          aria-label="اختيار القارئ والرواية"
        >
          {recitation?.reciterImageUrl ? (
            <img
              src={recitation.reciterImageUrl}
              alt=""
              className="size-5 rounded-full object-cover outline outline-1 -outline-offset-1 outline-white/10"
            />
          ) : (
            <UserRoundIcon className="size-3.5 text-primary" />
          )}
          <span className="max-w-32 truncate font-medium text-foreground">
            {recitation?.reciterName ?? "اختر القارئ"}
          </span>
          {recitation && (
            <span className="text-[0.7rem] text-muted-foreground">
              ({recitation.riwayahName})
            </span>
          )}
        </Button>

        <div className="h-4 w-px bg-border" />

        {/* 2. Previous Verse */}
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                disabled={isConfiguring}
                onClick={onPrevAyah}
                aria-label="الآية السابقة"
                className={cn(placement === "bottom" && "size-10")}
              />
            }
          >
            <ChevronRightIcon />
          </TooltipTrigger>
          <TooltipContent side="bottom">الآية السابقة</TooltipContent>
        </Tooltip>

        {/* 3. Play / Pause (loading spinner when waiting) */}
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="default"
                size="icon-sm"
                disabled={isWaiting}
                onClick={handlePlayPause}
                className={cn(placement === "bottom" && "size-11")}
                aria-label={
                  isWaiting
                    ? "جارٍ تحميل التلاوة"
                    : isPlaying
                      ? "إيقاف مؤقت"
                      : "تشغيل التلاوة"
                }
              />
            }
          >
            {isWaiting ? (
              <Loader2Icon className="animate-spin" />
            ) : isPlaying ? (
              <PauseIcon />
            ) : (
              <PlayIcon />
            )}
          </TooltipTrigger>
          <TooltipContent side="bottom">
            {isWaiting
              ? "جارٍ تحميل التلاوة..."
              : isPlaying
                ? "إيقاف مؤقت"
                : "تشغيل"}
          </TooltipContent>
        </Tooltip>

        {/* 4. Next Verse */}
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                disabled={isConfiguring}
                onClick={onNextAyah}
                aria-label="الآية التالية"
                className={cn(placement === "bottom" && "size-10")}
              />
            }
          >
            <ChevronLeftIcon />
          </TooltipTrigger>
          <TooltipContent side="bottom">الآية التالية</TooltipContent>
        </Tooltip>

        {recitation && !isCurrentSurahLocal && onDownloadCurrentSurah && (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  disabled={isDownloadingSurah}
                  onClick={onDownloadCurrentSurah}
                  aria-label="تنزيل السورة الحالية للاستماع دون إنترنت"
                  className={cn(placement === "bottom" && "size-10")}
                />
              }
            >
              {isDownloadingSurah ? (
                <Loader2Icon className="animate-spin" />
              ) : (
                <ArrowDownToLineIcon />
              )}
            </TooltipTrigger>
            <TooltipContent side="bottom">
              تنزيل السورة الحالية للاستماع دون إنترنت
            </TooltipContent>
          </Tooltip>
        )}

        <div className="h-4 w-px bg-border" />

        {/* 5. Top-level inline Range: [chapter:verse] -> [chapter:verse] */}
        <div className="flex items-center gap-1 text-xs">
          <Select
            value={String(startSurah)}
            onValueChange={(val) => {
              const sNum = Number(val);
              const nextEndS = Math.max(sNum, endSurah);
              const nextEndA =
                nextEndS !== endSurah
                  ? surahAyahCount(activeMushafId, nextEndS)
                  : endAyah;
              commitRange(sNum, 1, nextEndS, nextEndA);
            }}
          >
            <SelectTrigger className="h-7 w-28 text-xs" aria-label="سورة البداية">
              <SelectValue>
                {startSurahMeta?.nameAr ?? toArabicNumbers(startSurah)}
              </SelectValue>
            </SelectTrigger>
            <SelectContent dir="rtl">
              <SelectGroup>{surahOptions}</SelectGroup>
            </SelectContent>
          </Select>

          <span className="text-muted-foreground">:</span>

          <Select
            value={String(startAyah)}
            onValueChange={(val) =>
              commitRange(startSurah, Number(val), endSurah, endAyah)
            }
          >
            <SelectTrigger
              className="h-7 w-16 tabular-nums text-xs"
              aria-label="آية البداية"
            >
              <SelectValue>{toArabicNumbers(startAyah)}</SelectValue>
            </SelectTrigger>
            <SelectContent dir="rtl">
              <SelectGroup>
                {startAyahOptions}
              </SelectGroup>
            </SelectContent>
          </Select>

          <ArrowLeftIcon className="size-3.5 shrink-0 text-muted-foreground" />

          <Select
            value={String(endSurah)}
            onValueChange={(val) => {
              const sNum = Number(val);
              commitRange(
                startSurah,
                startAyah,
                sNum,
                surahAyahCount(activeMushafId, sNum),
              );
            }}
          >
            <SelectTrigger className="h-7 w-28 text-xs" aria-label="سورة النهاية">
              <SelectValue>
                {endSurahMeta?.nameAr ?? toArabicNumbers(endSurah)}
              </SelectValue>
            </SelectTrigger>
            <SelectContent dir="rtl">
              <SelectGroup>
                {SURAHS.filter((s) => s.number >= startSurah).map((s) => (
                  <SelectItem key={s.number} value={String(s.number)}>
                    {toArabicNumbers(s.number)}. {s.nameAr}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>

          <span className="text-muted-foreground">:</span>

          <Select
            value={String(endAyah)}
            onValueChange={(val) =>
              commitRange(startSurah, startAyah, endSurah, Number(val))
            }
          >
            <SelectTrigger
              className="h-7 w-16 tabular-nums text-xs"
              aria-label="آية النهاية"
            >
              <SelectValue>{toArabicNumbers(endAyah)}</SelectValue>
            </SelectTrigger>
            <SelectContent dir="rtl">
              <SelectGroup>
                {endAyahOptions}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        <div className="h-4 w-px bg-border" />

        {/* 6. Highlighting Granularity (phoneme / letter / word / ayah) */}
        {timingExactMatch && selectableLevels.length > 0 && (
          <Select
            value={effectiveTimingLevel}
            onValueChange={(val) => {
              if (
                val === "phoneme" ||
                val === "letter" ||
                val === "word" ||
                val === "ayah"
              ) {
                onSetTimingLevel(val);
              }
            }}
          >
            <SelectTrigger
              className="h-7 w-20 text-xs"
              aria-label="مستوى التلوين"
            >
              <SelectValue>{activeTimingLabel}</SelectValue>
            </SelectTrigger>
            <SelectContent dir="rtl">
              <SelectGroup>
                {selectableLevels.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        )}

        {/* 7. Separate Repeat Controls: Loop Verse + Loop Selection */}
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant={hifzRepeat.ayahRepeat !== 0 ? "secondary" : "ghost"}
                size="xs"
                onClick={() =>
                  onSetHifzRepeat({
                    ...hifzRepeat,
                    ayahRepeat: nextRepeatValue(hifzRepeat.ayahRepeat),
                  })
                }
                aria-label={`تكرار الآية: ${verseRepeatMeta.label}`}
                className={cn(
                  "gap-1 tabular-nums",
                  hifzRepeat.ayahRepeat !== 0 && "text-primary",
                )}
              />
            }
          >
            <Repeat1Icon className="size-3.5" />
            <span>آية {verseRepeatMeta.badge}</span>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            تكرار الآية: {verseRepeatMeta.label}
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant={hifzRepeat.ayahRepeat === -1 ? "secondary" : "ghost"}
                size="xs"
                onClick={() =>
                  onSetHifzRepeat({
                    ...hifzRepeat,
                    ayahRepeat: hifzRepeat.ayahRepeat === -1 ? 0 : -1,
                  })
                }
                aria-label="تكرار الآية بلا حدود"
                aria-pressed={hifzRepeat.ayahRepeat === -1}
                className={cn(
                  "gap-1 tabular-nums",
                  hifzRepeat.ayahRepeat === -1 && "text-primary",
                )}
              />
            }
          >
            <Repeat1Icon className="size-3.5" />
            <span>آية ∞</span>
          </TooltipTrigger>
          <TooltipContent side="bottom">تكرار الآية بلا حدود</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant={hifzRepeat.rangeRepeat !== 0 ? "secondary" : "ghost"}
                size="xs"
                onClick={() =>
                  onSetHifzRepeat({
                    ...hifzRepeat,
                    rangeRepeat: nextRepeatValue(hifzRepeat.rangeRepeat),
                  })
                }
                aria-label={`تكرار النطاق: ${rangeRepeatMeta.label}`}
                className={cn(
                  "gap-1 tabular-nums",
                  hifzRepeat.rangeRepeat !== 0 && "text-primary",
                )}
              />
            }
          >
            <RepeatIcon className="size-3.5" />
            <span>نطاق {rangeRepeatMeta.badge}</span>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            تكرار النطاق: {rangeRepeatMeta.label}
          </TooltipContent>
        </Tooltip>

        <span
          ref={progressSecondsRef}
          className="tabular-nums text-xs text-muted-foreground"
        />

        <Select
          value={String(hifzRepeat.pauseAfterVerse ?? 0)}
          onValueChange={(val) => {
            onSetHifzRepeat({
              ...hifzRepeat,
              pauseAfterVerse: val === "auto" ? "auto" : Number(val),
            });
          }}
        >
          <SelectTrigger
            className="h-7 w-32 text-xs"
            aria-label="السكتة بعد الآية"
          >
            <SelectValue>
              {
                PAUSE_AFTER_VERSE_OPTIONS.find(
                  (opt) =>
                    opt.value === String(hifzRepeat.pauseAfterVerse ?? 0),
                )?.label
              }
            </SelectValue>
          </SelectTrigger>
          <SelectContent dir="rtl">
            <SelectGroup>
              {PAUSE_AFTER_VERSE_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        <Select
          value={
            sleepTimer.mode === "minutes"
              ? String(sleepTimer.minutes)
              : sleepTimer.mode
          }
          onValueChange={(value) => {
            if (
              value === "off" ||
              value === "end_of_ayah" ||
              value === "end_of_surah"
            ) {
              onSetSleepTimer({ mode: value, minutes: sleepTimer.minutes });
            } else {
              onSetSleepTimer({
                mode: "minutes",
                minutes: Number(value) || 15,
              });
            }
          }}
        >
          <SelectTrigger
            className="h-7 w-36 text-xs"
            aria-label="مؤقت النوم"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent dir="rtl">
            <SelectGroup>
              {SLEEP_TIMER_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        {/* 8. Stop */}
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={onStop}
                aria-label="إيقاف وإغلاق المشغل"
                className={cn(
                  "text-muted-foreground hover:text-destructive",
                  placement === "bottom" && "size-10",
                )}
              />
            }
          >
            <SquareIcon />
          </TooltipTrigger>
          <TooltipContent side="bottom">إيقاف وإغلاق</TooltipContent>
        </Tooltip>

        {(status === "playing" || status === "paused") && (
          <div
            dir="rtl"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] bg-muted/40"
          >
            <div
              ref={progressBarRef}
              className="absolute inset-y-0 start-0 w-full origin-right bg-primary will-change-transform"
              style={{ transform: "scaleX(0)" }}
            />
          </div>
        )}
      </div>
    </div>
  );
}
