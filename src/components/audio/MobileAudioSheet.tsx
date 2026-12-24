import { useEffect, useMemo, useState } from "react";
import {
  ChevronLeftIcon,
  Loader2Icon,
  PlayIcon,
  RadioIcon,
  UserRoundIcon,
  XIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SURAHS } from "@/data/quran-metadata";
import type {
  AudioHifzRepeat,
  AudioPlaybackRange,
  AudioSleepTimer,
} from "@/hooks/useAudioPlayer";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import type { RecitationItem, TimingLevel } from "@/lib/mp3quran";
import { getRiwayahSurahAyahCount } from "@/lib/qiraat-map";
import { getFirstAyahOnPage } from "@/lib/quran-search";

export interface MobileAudioSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  activeMushafId?: string;
  currentPage: number;
  isPlayingOrPaused: boolean;
  recitation: RecitationItem | null;
  range: AudioPlaybackRange | null;
  hifzRepeat: AudioHifzRepeat;
  effectiveTimingLevel: TimingLevel;
  availableTimingLevels: readonly TimingLevel[];
  isRadioActive: boolean;
  isRadioLoading: boolean;
  onToggleRadio: () => void;
  onOpenReciterPicker: () => void;
  onSetHifzRepeat: (repeat: AudioHifzRepeat) => void;
  sleepTimer: AudioSleepTimer;
  onSetSleepTimer: (timer: AudioSleepTimer) => void;
  onSetTimingLevel: (level: TimingLevel) => void;
  onStartOrApply: (range: AudioPlaybackRange) => void;
}

function getSurahAyahCount(mushafId: string, surahNumber: number): number {
  return (
    getRiwayahSurahAyahCount(mushafId, surahNumber) ??
    SURAHS.find((s) => s.number === surahNumber)?.ayahCount ??
    1
  );
}

const REPEAT_OPTIONS: readonly { value: number; label: string }[] = [
  { value: 0, label: "١×" },
  { value: 1, label: "٢×" },
  { value: 2, label: "٣×" },
  { value: 4, label: "٥×" },
  { value: -1, label: "∞" },
];

const COOLDOWN_OPTIONS: readonly { value: string; label: string }[] = [
  { value: "0", label: "بدون" },
  { value: "auto", label: "تلقائي" },
  { value: "2", label: "٢ث" },
  { value: "3", label: "٣ث" },
  { value: "5", label: "٥ث" },
  { value: "8", label: "٨ث" },
  { value: "10", label: "١٠ث" },
  { value: "15", label: "١٥ث" },
  { value: "20", label: "٢٠ث" },
  { value: "30", label: "٣٠ث" },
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

const TIMING_LABELS: Record<TimingLevel, string> = {
  phoneme: "فونيم",
  letter: "حرف",
  word: "كلمة",
  ayah: "آية",
};

function clampInt(raw: string, min: number, max: number, fallback: number): number {
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, parsed));
}

export function MobileAudioSheet({
  open,
  onOpenChange,
  activeMushafId = "hafs",
  currentPage,
  isPlayingOrPaused,
  recitation,
  range,
  hifzRepeat,
  effectiveTimingLevel,
  availableTimingLevels,
  isRadioActive,
  isRadioLoading,
  onToggleRadio,
  onOpenReciterPicker,
  onSetHifzRepeat,
  sleepTimer,
  onSetSleepTimer,
  onSetTimingLevel,
  onStartOrApply,
}: MobileAudioSheetProps) {
  const [startSurah, setStartSurah] = useState<number>(range?.startSurah ?? 1);
  const [startAyah, setStartAyah] = useState<number>(range?.startAyah ?? 1);
  const [endSurah, setEndSurah] = useState<number>(range?.endSurah ?? 1);
  const [endAyah, setEndAyah] = useState<number>(range?.endAyah ?? 7);

  useEffect(() => {
    if (!open) {
      return;
    }
    if (range) {
      let cancelled = false;
      queueMicrotask(() => {
        if (cancelled) {
          return;
        }
        setStartSurah(range.startSurah);
        setStartAyah(range.startAyah);
        setEndSurah(range.endSurah);
        setEndAyah(range.endAyah);
      });
      return () => {
        cancelled = true;
      };
    }
    let cancelled = false;
    void getFirstAyahOnPage(currentPage).then((first) => {
      if (cancelled) {
        return;
      }
      const surahMeta =
        SURAHS.find((s) => s.number === (first?.surah ?? 1)) ?? SURAHS[0];
      setStartSurah(surahMeta.number);
      setStartAyah(first?.ayah ?? 1);
      setEndSurah(surahMeta.number);
      setEndAyah(getSurahAyahCount(activeMushafId, surahMeta.number));
    });
    return () => {
      cancelled = true;
    };
  }, [activeMushafId, currentPage, open, range]);

  const startSurahMeta = useMemo(
    () => SURAHS.find((s) => s.number === startSurah) ?? SURAHS[0],
    [startSurah],
  );
  const endSurahMeta = useMemo(
    () => SURAHS.find((s) => s.number === endSurah) ?? SURAHS[0],
    [endSurah],
  );

  const handleSubmit = () => {
    const safeStartSurah = startSurahMeta.number;
    const safeStartAyah = Math.max(
      1,
      Math.min(startAyah, getSurahAyahCount(activeMushafId, startSurahMeta.number)),
    );
    const safeEndSurah = Math.max(safeStartSurah, endSurahMeta.number);
    const resolvedEndMeta =
      SURAHS.find((s) => s.number === safeEndSurah) ?? endSurahMeta;
    const minEndAyah = safeEndSurah === safeStartSurah ? safeStartAyah : 1;
    const safeEndAyah = Math.max(
      minEndAyah,
      Math.min(endAyah, getSurahAyahCount(activeMushafId, resolvedEndMeta.number)),
    );

    onStartOrApply({
      startSurah: safeStartSurah,
      startAyah: safeStartAyah,
      endSurah: safeEndSurah,
      endAyah: safeEndAyah,
    });
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        dir="rtl"
        showCloseButton={false}
        placement="bottom"
        className="max-h-[88svh] gap-4 overflow-y-auto overscroll-contain px-4 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))]"
      >
        <DialogTitle className="sr-only">إعدادات التلاوة الصوتية</DialogTitle>

        {/* Header: Reciter picker (start/right) + Radio 24/7 (end/left) + Close */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              onOpenChange(false);
              onOpenReciterPicker();
            }}
            className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-xl border border-border bg-background/70 px-3 py-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <UserRoundIcon
              aria-hidden="true"
              className="size-4 shrink-0 text-primary"
            />
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm font-semibold">
                {recitation?.reciterName ?? "اختر القارئ"}
              </span>
              {recitation?.riwayahName && (
                <span className="truncate text-[0.6875rem] text-muted-foreground">
                  {recitation.riwayahName}
                </span>
              )}
            </div>
            <ChevronLeftIcon
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground"
            />
          </button>

          <Button
            type="button"
            variant={isRadioActive ? "default" : "outline"}
            disabled={isRadioLoading}
            onClick={onToggleRadio}
            aria-label={isRadioActive ? "إيقاف إذاعة ٢٤/٧" : "تشغيل إذاعة ٢٤/٧"}
            aria-pressed={isRadioActive}
            className="h-11 shrink-0 gap-1.5 rounded-xl px-3"
          >
            {isRadioLoading ? (
              <Loader2Icon aria-hidden="true" className="size-4 animate-spin" />
            ) : (
              <RadioIcon aria-hidden="true" className="size-4" />
            )}
            <span className="text-xs font-medium">إذاعة</span>
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => onOpenChange(false)}
            aria-label="إغلاق نافذة الصوت"
            className="size-10 shrink-0 text-muted-foreground"
          >
            <XIcon aria-hidden="true" className="size-5" />
          </Button>
        </div>

        {/* Range from -> to */}
        <div className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-background/40 p-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="mobile-audio-start-surah" className="text-xs text-muted-foreground">
              من سورة
            </Label>
            <select
              id="mobile-audio-start-surah"
              value={startSurah}
              onChange={(event) => {
                const next = Number(event.target.value);
                setStartSurah(next);
                setStartAyah(1);
                if (endSurah < next) {
                  setEndSurah(next);
                  setEndAyah(getSurahAyahCount(activeMushafId, next));
                }
              }}
              className="h-10 rounded-lg border border-input bg-background px-2 text-base sm:text-sm text-foreground"
            >
              {SURAHS.map((s) => (
                <option key={s.number} value={s.number}>
                  {toArabicNumbers(s.number)}. {s.nameAr}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="mobile-audio-start-ayah" className="text-xs text-muted-foreground">
              من آية
            </Label>
            <Input
              id="mobile-audio-start-ayah"
              type="number"
              min={1}
              max={getSurahAyahCount(activeMushafId, startSurahMeta.number)}
              value={startAyah}
              onChange={(event) =>
                setStartAyah(
                  clampInt(
                    event.target.value,
                    1,
                    getSurahAyahCount(activeMushafId, startSurahMeta.number),
                    1,
                  ),
                )
              }
              className="h-10 tabular-nums text-base sm:text-sm"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="mobile-audio-end-surah" className="text-xs text-muted-foreground">
              إلى سورة
            </Label>
            <select
              id="mobile-audio-end-surah"
              value={endSurah}
              onChange={(event) => {
                const next = Number(event.target.value);
                setEndSurah(next);
                setEndAyah(getSurahAyahCount(activeMushafId, next));
              }}
              className="h-10 rounded-lg border border-input bg-background px-2 text-base sm:text-sm text-foreground"
            >
              {SURAHS.filter((s) => s.number >= startSurah).map((s) => (
                <option key={s.number} value={s.number}>
                  {toArabicNumbers(s.number)}. {s.nameAr}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="mobile-audio-end-ayah" className="text-xs text-muted-foreground">
              إلى آية
            </Label>
            <Input
              id="mobile-audio-end-ayah"
              type="number"
              min={endSurah === startSurah ? startAyah : 1}
              max={getSurahAyahCount(activeMushafId, endSurahMeta.number)}
              value={endAyah}
              onChange={(event) =>
                setEndAyah(
                  clampInt(
                    event.target.value,
                    endSurah === startSurah ? startAyah : 1,
                    getSurahAyahCount(activeMushafId, endSurahMeta.number),
                    getSurahAyahCount(activeMushafId, endSurahMeta.number),
                  ),
                )
              }
              className="h-10 tabular-nums text-base sm:text-sm"
            />
          </div>
        </div>

        {/* Highlight timing level */}
        {availableTimingLevels.length > 0 && (
          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium text-muted-foreground">
              مستوى التظليل
            </span>
            <div className="grid grid-cols-4 gap-1.5">
              {availableTimingLevels.map((level) => {
                const active = effectiveTimingLevel === level;
                return (
                  <Button
                    key={level}
                    type="button"
                    variant={active ? "default" : "outline"}
                    aria-pressed={active}
                    onClick={() => onSetTimingLevel(level)}
                    className="h-10 text-xs"
                  >
                    {TIMING_LABELS[level]}
                  </Button>
                );
              })}
            </div>
          </div>
        )}

        {/* Repeats */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">
              تكرار الآية
            </span>
            <div className="grid grid-cols-5 gap-1">
              {REPEAT_OPTIONS.map((opt) => (
                <Button
                  key={opt.value}
                  type="button"
                  variant={
                    hifzRepeat.ayahRepeat === opt.value ? "default" : "outline"
                  }
                  aria-pressed={hifzRepeat.ayahRepeat === opt.value}
                  onClick={() =>
                    onSetHifzRepeat({ ...hifzRepeat, ayahRepeat: opt.value })
                  }
                  className="h-9 px-0 text-xs tabular-nums"
                >
                  {opt.label}
                </Button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">
              تكرار النطاق
            </span>
            <div className="grid grid-cols-5 gap-1">
              {REPEAT_OPTIONS.map((opt) => (
                <Button
                  key={opt.value}
                  type="button"
                  variant={
                    hifzRepeat.rangeRepeat === opt.value ? "default" : "outline"
                  }
                  aria-pressed={hifzRepeat.rangeRepeat === opt.value}
                  onClick={() =>
                    onSetHifzRepeat({ ...hifzRepeat, rangeRepeat: opt.value })
                  }
                  className="h-9 px-0 text-xs tabular-nums"
                >
                  {opt.label}
                </Button>
              ))}
            </div>
          </div>
        </div>

        {/* Cooldown / Pause after verse */}
        <div className="flex flex-col gap-1.5">
          <Label
            htmlFor="mobile-audio-cooldown"
            className="text-xs font-medium text-muted-foreground"
          >
            السكتة بعد كل آية
          </Label>
          <select
            id="mobile-audio-cooldown"
            value={String(hifzRepeat.pauseAfterVerse ?? 0)}
            onChange={(event) => {
              const val = event.target.value;
              onSetHifzRepeat({
                ...hifzRepeat,
                pauseAfterVerse: val === "auto" ? "auto" : Number(val),
              });
            }}
            className="h-10 rounded-lg border border-input bg-background px-3 text-base sm:text-sm text-foreground"
          >
            {COOLDOWN_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label
            htmlFor="mobile-audio-sleep-timer"
            className="text-xs font-medium text-muted-foreground"
          >
            مؤقت النوم
          </Label>
          <select
            id="mobile-audio-sleep-timer"
            value={
              sleepTimer.mode === "minutes"
                ? String(sleepTimer.minutes)
                : sleepTimer.mode
            }
            onChange={(event) => {
              const val = event.target.value;
              if (
                val === "off" ||
                val === "end_of_ayah" ||
                val === "end_of_surah"
              ) {
                onSetSleepTimer({ mode: val, minutes: sleepTimer.minutes });
              } else {
                onSetSleepTimer({
                  mode: "minutes",
                  minutes: Number(val) || 15,
                });
              }
            }}
            className="h-10 rounded-lg border border-input bg-background px-3 text-base sm:text-sm text-foreground"
          >
            {SLEEP_TIMER_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <Button
          type="button"
          onClick={handleSubmit}
          className="h-12 w-full gap-2 text-sm font-semibold"
        >
          <PlayIcon aria-hidden="true" className="size-4" />
          <span>{isPlayingOrPaused ? "تطبيق وتشغيل" : "بدء التلاوة"}</span>
        </Button>
      </DialogContent>
    </Dialog>
  );
}
