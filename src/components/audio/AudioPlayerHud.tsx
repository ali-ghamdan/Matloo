import { useState } from "react";
import {
  AlertCircleIcon,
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
  AudioHifzRepeat,
  AudioPlaybackRange,
  AudioPlayerStatus,
} from "@/hooks/useAudioPlayer";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import type { RecitationItem } from "@/lib/mp3quran";
import { cn } from "@/lib/utils";

export interface AudioPlayerHudProps {
  status: AudioPlayerStatus;
  isBuffering: boolean;
  recitation: RecitationItem | null;
  range: AudioPlaybackRange | null;
  hifzRepeat: AudioHifzRepeat;
  currentSurah: number;
  currentAyah: number;
  errorMessage: string | null;
  onStartPlayback: (range: AudioPlaybackRange) => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onNextAyah: () => void;
  onPrevAyah: () => void;
  onSetRange: (range: AudioPlaybackRange) => void;
  onSetHifzRepeat: (repeat: AudioHifzRepeat) => void;
  onOpenReciterPicker: () => void;
  onDismissError: () => void;
}

interface RepeatPreset {
  readonly ayahRepeat: number;
  readonly rangeRepeat: number;
  readonly badge: string;
  readonly tooltip: string;
}

const REPEAT_PRESETS: readonly RepeatPreset[] = [
  { ayahRepeat: 0, rangeRepeat: 0, badge: "١×", tooltip: "بدون تكرار" },
  { ayahRepeat: 1, rangeRepeat: 0, badge: "آية ٢×", tooltip: "تكرار الآية مرتين" },
  { ayahRepeat: 2, rangeRepeat: 0, badge: "آية ٣×", tooltip: "تكرار الآية ٣ مرات" },
  { ayahRepeat: 4, rangeRepeat: 0, badge: "آية ٥×", tooltip: "تكرار الآية ٥ مرات" },
  { ayahRepeat: -1, rangeRepeat: 0, badge: "آية ∞", tooltip: "تكرار الآية مستمر" },
  { ayahRepeat: 0, rangeRepeat: -1, badge: "نطاق ∞", tooltip: "تكرار النطاق مستمر" },
];

function getRepeatPresetIndex(repeat: AudioHifzRepeat): number {
  const idx = REPEAT_PRESETS.findIndex(
    (p) =>
      p.ayahRepeat === repeat.ayahRepeat && p.rangeRepeat === repeat.rangeRepeat,
  );
  return idx >= 0 ? idx : 0;
}

export function AudioPlayerHud({
  status,
  isBuffering,
  recitation,
  range,
  hifzRepeat,
  currentSurah,
  currentAyah,
  errorMessage,
  onStartPlayback,
  onPause,
  onResume,
  onStop,
  onNextAyah,
  onPrevAyah,
  onSetRange,
  onSetHifzRepeat,
  onOpenReciterPicker,
  onDismissError,
}: AudioPlayerHudProps) {
  const [draftStartSurah, setDraftStartSurah] = useState<number>(currentSurah);
  const [draftStartAyah, setDraftStartAyah] = useState<number>(currentAyah);
  const [draftEndSurah, setDraftEndSurah] = useState<number>(currentSurah);
  const [draftEndAyah, setDraftEndAyah] = useState<number>(
    SURAHS.find((s) => s.number === currentSurah)?.ayahCount ?? 1,
  );

  if (status === "closed") {
    return null;
  }

  const startSurah = range?.startSurah ?? draftStartSurah;
  const startAyah = range?.startAyah ?? draftStartAyah;
  const endSurah = range?.endSurah ?? draftEndSurah;
  const endAyah = range?.endAyah ?? draftEndAyah;

  const startSurahMeta = SURAHS.find((s) => s.number === startSurah);
  const endSurahMeta = SURAHS.find((s) => s.number === endSurah);
  const maxStartAyah = startSurahMeta?.ayahCount ?? 1;
  const maxEndAyah = endSurahMeta?.ayahCount ?? 1;

  const isConfiguring = status === "configuring" || range === null;
  const isPlaying = status === "playing";
  const isWaiting = status === "loading" || isBuffering;

  const commitRange = (
    nextStartSurah: number,
    nextStartAyah: number,
    nextEndSurah: number,
    nextEndAyah: number,
  ) => {
    const startMax =
      SURAHS.find((s) => s.number === nextStartSurah)?.ayahCount ?? 1;
    const clampedStartAyah = Math.min(Math.max(1, nextStartAyah), startMax);
    const normalizedEndSurah = Math.max(nextStartSurah, nextEndSurah);
    const endMax =
      SURAHS.find((s) => s.number === normalizedEndSurah)?.ayahCount ?? 1;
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

  const repeatIdx = getRepeatPresetIndex(hifzRepeat);
  const activeRepeat = REPEAT_PRESETS[repeatIdx];
  const isRepeatActive =
    hifzRepeat.ayahRepeat !== 0 || hifzRepeat.rangeRepeat !== 0;

  const handleCycleRepeat = () => {
    const next = REPEAT_PRESETS[(repeatIdx + 1) % REPEAT_PRESETS.length];
    onSetHifzRepeat({
      ayahRepeat: next.ayahRepeat,
      rangeRepeat: next.rangeRepeat,
    });
  };

  return (
    <div
      dir="rtl"
      role="region"
      aria-label="مشغل التلاوة"
      className="pointer-events-none fixed inset-x-0 top-12 z-30 flex flex-col items-center gap-2 px-4"
    >
      {errorMessage && (
        <div
          role="alert"
          className="pointer-events-auto flex items-center gap-2 rounded-lg border border-destructive/40 bg-popover/95 px-3 py-1.5 text-xs text-destructive shadow-md backdrop-blur-md"
        >
          <AlertCircleIcon className="size-3.5 shrink-0" />
          <span>{errorMessage}</span>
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

      <div className="pointer-events-auto flex max-w-full flex-wrap items-center gap-1.5 rounded-xl border border-border bg-popover/95 px-2.5 py-1.5 shadow-lg backdrop-blur-md">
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
              />
            }
          >
            <ChevronRightIcon />
          </TooltipTrigger>
          <TooltipContent side="bottom">الآية السابقة</TooltipContent>
        </Tooltip>

        {/* 3. Play / Pause (with loading indicator when waiting) */}
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="default"
                size="icon-sm"
                disabled={isWaiting}
                onClick={handlePlayPause}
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
              />
            }
          >
            <ChevronLeftIcon />
          </TooltipTrigger>
          <TooltipContent side="bottom">الآية التالية</TooltipContent>
        </Tooltip>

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
                  ? (SURAHS.find((s) => s.number === nextEndS)?.ayahCount ?? 1)
                  : endAyah;
              commitRange(sNum, 1, nextEndS, nextEndA);
            }}
          >
            <SelectTrigger className="h-7 w-28 text-xs" aria-label="سورة البداية">
              <SelectValue />
            </SelectTrigger>
            <SelectContent dir="rtl">
              <SelectGroup>
                {SURAHS.map((s) => (
                  <SelectItem key={s.number} value={String(s.number)}>
                    {toArabicNumbers(s.number)}. {s.nameAr}
                  </SelectItem>
                ))}
              </SelectGroup>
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
              <SelectValue />
            </SelectTrigger>
            <SelectContent dir="rtl">
              <SelectGroup>
                {Array.from({ length: maxStartAyah }, (_, i) => i + 1).map(
                  (a) => (
                    <SelectItem key={a} value={String(a)}>
                      {toArabicNumbers(a)}
                    </SelectItem>
                  ),
                )}
              </SelectGroup>
            </SelectContent>
          </Select>

          <ArrowLeftIcon className="size-3.5 shrink-0 text-muted-foreground" />

          <Select
            value={String(endSurah)}
            onValueChange={(val) => {
              const sNum = Number(val);
              const meta = SURAHS.find((s) => s.number === sNum);
              commitRange(startSurah, startAyah, sNum, meta?.ayahCount ?? 1);
            }}
          >
            <SelectTrigger className="h-7 w-28 text-xs" aria-label="سورة النهاية">
              <SelectValue />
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
              <SelectValue />
            </SelectTrigger>
            <SelectContent dir="rtl">
              <SelectGroup>
                {Array.from({ length: maxEndAyah }, (_, i) => i + 1)
                  .filter((a) => endSurah > startSurah || a >= startAyah)
                  .map((a) => (
                    <SelectItem key={a} value={String(a)}>
                      {toArabicNumbers(a)}
                    </SelectItem>
                  ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        <div className="h-4 w-px bg-border" />

        {/* 6. Top-level Repeat Control */}
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant={isRepeatActive ? "secondary" : "ghost"}
                size="xs"
                onClick={handleCycleRepeat}
                aria-label={`التكرار: ${activeRepeat.tooltip}`}
                className={cn(
                  "gap-1 tabular-nums",
                  isRepeatActive && "text-primary",
                )}
              />
            }
          >
            {hifzRepeat.ayahRepeat !== 0 ? (
              <Repeat1Icon className="size-3.5" />
            ) : (
              <RepeatIcon className="size-3.5" />
            )}
            <span>{activeRepeat.badge}</span>
          </TooltipTrigger>
          <TooltipContent side="bottom">{activeRepeat.tooltip}</TooltipContent>
        </Tooltip>

        {/* 7. Stop */}
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={onStop}
                aria-label="إيقاف وإغلاق المشغل"
                className="text-muted-foreground hover:text-destructive"
              />
            }
          >
            <SquareIcon />
          </TooltipTrigger>
          <TooltipContent side="bottom">إيقاف وإغلاق</TooltipContent>
        </Tooltip>
      </div>
    </div>
  );
}
