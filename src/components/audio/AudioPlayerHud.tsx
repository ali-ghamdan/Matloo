import { useState } from "react";
import {
  AlertCircleIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronsLeftIcon,
  ChevronsRightIcon,
  LocateFixedIcon,
  PauseIcon,
  PlayIcon,
  Repeat1Icon,
  RepeatIcon,
  SlidersHorizontalIcon,
  SquareIcon,
  UserRoundIcon,
  XIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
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
  AudioMushafHighlight,
  AudioPlaybackRange,
  AudioPlayerStatus,
} from "@/hooks/useAudioPlayer";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import type { RecitationItem } from "@/lib/mp3quran";
import { cn } from "@/lib/utils";

export interface AudioPlayerHudProps {
  status: AudioPlayerStatus;
  recitation: RecitationItem | null;
  range: AudioPlaybackRange | null;
  hifzRepeat: AudioHifzRepeat;
  autoFollow: boolean;
  currentSurah: number;
  currentAyah: number;
  currentTimeMs: number;
  durationMs: number;
  mushafHighlight: AudioMushafHighlight | null;
  errorMessage: string | null;
  onStartPlayback: (range: AudioPlaybackRange) => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onNextAyah: () => void;
  onPrevAyah: () => void;
  onNextSurah: () => void;
  onPrevSurah: () => void;
  onSetRange: (range: AudioPlaybackRange) => void;
  onSetHifzRepeat: (repeat: AudioHifzRepeat) => void;
  onSetAutoFollow: (enabled: boolean) => void;
  onOpenReciterPicker: () => void;
  onDismissError: () => void;
}

function formatTimeMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${toArabicNumbers(String(mins).padStart(2, "0"))}:${toArabicNumbers(String(secs).padStart(2, "0"))}`;
}

const REPEAT_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "0", label: "مرة واحدة (١×)" },
  { value: "1", label: "تكرار مرتين (٢×)" },
  { value: "2", label: "تكرار ٣ مرات (٣×)" },
  { value: "4", label: "تكرار ٥ مرات (٥×)" },
  { value: "-1", label: "تكرار مستمر (∞)" },
];

export function AudioPlayerHud({
  status,
  recitation,
  range,
  hifzRepeat,
  autoFollow,
  currentSurah,
  currentAyah,
  currentTimeMs,
  durationMs,
  mushafHighlight,
  errorMessage,
  onStartPlayback,
  onPause,
  onResume,
  onStop,
  onNextAyah,
  onPrevAyah,
  onNextSurah,
  onPrevSurah,
  onSetRange,
  onSetHifzRepeat,
  onSetAutoFollow,
  onOpenReciterPicker,
  onDismissError,
}: AudioPlayerHudProps) {
  const [draftStartSurah, setDraftStartSurah] = useState<number>(
    range?.startSurah ?? currentSurah,
  );
  const [draftStartAyah, setDraftStartAyah] = useState<number>(
    range?.startAyah ?? currentAyah,
  );
  const [draftEndSurah, setDraftEndSurah] = useState<number>(
    range?.endSurah ?? currentSurah,
  );
  const [draftEndAyah, setDraftEndAyah] = useState<number>(
    range?.endAyah ??
      (SURAHS.find((s) => s.number === currentSurah)?.ayahCount ?? 1),
  );
  const [isRangePopoverOpen, setIsRangePopoverOpen] = useState<boolean>(false);

  if (status === "closed") {
    return null;
  }

  const currentSurahMeta = SURAHS.find((s) => s.number === currentSurah);
  const startSurahMeta = SURAHS.find((s) => s.number === draftStartSurah);
  const endSurahMeta = SURAHS.find((s) => s.number === draftEndSurah);
  const maxStartAyah = startSurahMeta?.ayahCount ?? 1;
  const maxEndAyah = endSurahMeta?.ayahCount ?? 1;

  const isConfiguring = status === "configuring" || range === null;
  const isPlaying = status === "playing";
  const isLoading = status === "loading";

  const handleApplyRange = (andPlay: boolean) => {
    const normalizedStartAyah = Math.min(Math.max(1, draftStartAyah), maxStartAyah);
    const nextEndSurah = Math.max(draftStartSurah, draftEndSurah);
    let nextEndAyah = Math.min(Math.max(1, draftEndAyah), maxEndAyah);
    if (nextEndSurah === draftStartSurah && nextEndAyah < normalizedStartAyah) {
      nextEndAyah = normalizedStartAyah;
    }
    const nextRange: AudioPlaybackRange = {
      startSurah: draftStartSurah,
      startAyah: normalizedStartAyah,
      endSurah: nextEndSurah,
      endAyah: nextEndAyah,
    };
    onSetRange(nextRange);
    setIsRangePopoverOpen(false);
    if (andPlay) {
      onStartPlayback(nextRange);
    }
  };

  const renderRangeEditor = () => (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="font-medium text-muted-foreground">من:</span>
      <Select
        value={String(draftStartSurah)}
        onValueChange={(val) => {
          const sNum = Number(val);
          setDraftStartSurah(sNum);
          setDraftStartAyah(1);
          if (draftEndSurah < sNum) {
            setDraftEndSurah(sNum);
            const meta = SURAHS.find((s) => s.number === sNum);
            setDraftEndAyah(meta?.ayahCount ?? 1);
          }
        }}
      >
        <SelectTrigger className="h-7 w-32 text-xs" aria-label="سورة البداية">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {SURAHS.map((s) => (
              <SelectItem key={s.number} value={String(s.number)}>
                {toArabicNumbers(s.number)}. {s.nameAr}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      <Select
        value={String(draftStartAyah)}
        onValueChange={(val) => setDraftStartAyah(Number(val))}
      >
        <SelectTrigger className="h-7 w-20 tabular-nums text-xs" aria-label="آية البداية">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {Array.from({ length: maxStartAyah }, (_, i) => i + 1).map((a) => (
              <SelectItem key={a} value={String(a)}>
                آية {toArabicNumbers(a)}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>

      <span className="font-medium text-muted-foreground">إلى:</span>
      <Select
        value={String(draftEndSurah)}
        onValueChange={(val) => {
          const sNum = Number(val);
          setDraftEndSurah(sNum);
          const meta = SURAHS.find((s) => s.number === sNum);
          setDraftEndAyah(meta?.ayahCount ?? 1);
        }}
      >
        <SelectTrigger className="h-7 w-32 text-xs" aria-label="سورة النهاية">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {SURAHS.filter((s) => s.number >= draftStartSurah).map((s) => (
              <SelectItem key={s.number} value={String(s.number)}>
                {toArabicNumbers(s.number)}. {s.nameAr}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      <Select
        value={String(draftEndAyah)}
        onValueChange={(val) => setDraftEndAyah(Number(val))}
      >
        <SelectTrigger className="h-7 w-20 tabular-nums text-xs" aria-label="آية النهاية">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {Array.from({ length: maxEndAyah }, (_, i) => i + 1)
              .filter(
                (a) =>
                  draftEndSurah > draftStartSurah || a >= draftStartAyah,
              )
              .map((a) => (
                <SelectItem key={a} value={String(a)}>
                  آية {toArabicNumbers(a)}
                </SelectItem>
              ))}
          </SelectGroup>
        </SelectContent>
      </Select>

      <Button
        type="button"
        size="sm"
        className="h-7 px-3 text-xs"
        onClick={() => handleApplyRange(true)}
      >
        <PlayIcon data-icon="inline-start" />
        تشغيل النطاق
      </Button>
    </div>
  );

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

      <div className="pointer-events-auto flex max-w-4xl flex-col gap-2 rounded-xl border border-border bg-popover/95 px-3 py-2 shadow-lg backdrop-blur-md">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Reciter button */}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onOpenReciterPicker}
            className="h-7 gap-2 px-2 text-xs"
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
            <span className="max-w-36 truncate font-medium text-foreground">
              {recitation?.reciterName ?? "اختر القارئ"}
            </span>
            {recitation && (
              <span className="text-[0.7rem] text-muted-foreground">
                ({recitation.riwayahName})
              </span>
            )}
            <ChevronDownIcon className="size-3 text-muted-foreground" />
          </Button>

          {/* Transport controls */}
          <div className="flex items-center gap-1">
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    disabled={isConfiguring}
                    onClick={onPrevSurah}
                    aria-label="السورة السابقة"
                  />
                }
              >
                <ChevronsRightIcon />
              </TooltipTrigger>
              <TooltipContent side="bottom">السورة السابقة</TooltipContent>
            </Tooltip>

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

            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="default"
                    size="icon-sm"
                    disabled={isLoading || isConfiguring}
                    onClick={() => {
                      if (isPlaying) {
                        onPause();
                      } else if (status === "ended" && range) {
                        onStartPlayback(range);
                      } else {
                        onResume();
                      }
                    }}
                    aria-label={isPlaying ? "إيقاف مؤقت" : "تشغيل التلاوة"}
                  />
                }
              >
                {isPlaying ? <PauseIcon /> : <PlayIcon />}
              </TooltipTrigger>
              <TooltipContent side="bottom">
                {isPlaying ? "إيقاف مؤقت" : "تشغيل"}
              </TooltipContent>
            </Tooltip>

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

            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    disabled={isConfiguring}
                    onClick={onNextSurah}
                    aria-label="السورة التالية"
                  />
                }
              >
                <ChevronsLeftIcon />
              </TooltipTrigger>
              <TooltipContent side="bottom">السورة التالية</TooltipContent>
            </Tooltip>
          </div>

          {/* Position, Range, Hifz Repeat, Auto-follow & Stop */}
          <div className="flex items-center gap-1.5">
            {!isConfiguring && (
              <span className="px-1.5 text-xs tabular-nums text-muted-foreground">
                {currentSurahMeta?.nameAr ?? `سورة ${toArabicNumbers(currentSurah)}`}{" "}
                · آية {toArabicNumbers(currentAyah)} ·{" "}
                {formatTimeMs(currentTimeMs)} / {formatTimeMs(durationMs)}
              </span>
            )}

            {!isConfiguring && (
              <Popover
                open={isRangePopoverOpen}
                onOpenChange={setIsRangePopoverOpen}
              >
                <PopoverTrigger
                  render={
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      className="gap-1 tabular-nums"
                      aria-label="تعديل نطاق التلاوة"
                    />
                  }
                >
                  <SlidersHorizontalIcon className="size-3" />
                  <span>النطاق</span>
                </PopoverTrigger>
                <PopoverContent side="bottom" className="w-auto p-3">
                  {renderRangeEditor()}
                </PopoverContent>
              </Popover>
            )}

            {/* Hifz Repeat Popover */}
            <Popover>
              <PopoverTrigger
                render={
                  <Button
                    type="button"
                    variant={
                      hifzRepeat.ayahRepeat !== 0 || hifzRepeat.rangeRepeat !== 0
                        ? "secondary"
                        : "ghost"
                    }
                    size="icon-xs"
                    aria-label="إعدادات تكرار الحفظ"
                    className={cn(
                      (hifzRepeat.ayahRepeat !== 0 ||
                        hifzRepeat.rangeRepeat !== 0) &&
                        "text-primary",
                    )}
                  />
                }
              >
                {hifzRepeat.ayahRepeat !== 0 ? <Repeat1Icon /> : <RepeatIcon />}
              </PopoverTrigger>
              <PopoverContent side="bottom" className="w-64 p-3">
                <div className="flex flex-col gap-3 text-xs">
                  <div className="flex flex-col gap-1">
                    <span className="font-medium text-foreground">
                      تكرار كل آية
                    </span>
                    <Select
                      value={String(hifzRepeat.ayahRepeat)}
                      onValueChange={(val) =>
                        onSetHifzRepeat({
                          ...hifzRepeat,
                          ayahRepeat: Number(val),
                        })
                      }
                    >
                      <SelectTrigger className="h-8 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {REPEAT_OPTIONS.map((opt) => (
                            <SelectItem key={opt.value} value={opt.value}>
                              {opt.label}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex flex-col gap-1">
                    <span className="font-medium text-foreground">
                      تكرار النطاق كاملاً
                    </span>
                    <Select
                      value={String(hifzRepeat.rangeRepeat)}
                      onValueChange={(val) =>
                        onSetHifzRepeat({
                          ...hifzRepeat,
                          rangeRepeat: Number(val),
                        })
                      }
                    >
                      <SelectTrigger className="h-8 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {REPEAT_OPTIONS.map((opt) => (
                            <SelectItem key={opt.value} value={opt.value}>
                              {opt.label}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </PopoverContent>
            </Popover>

            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-pressed={autoFollow}
                    onClick={() => onSetAutoFollow(!autoFollow)}
                    aria-label="تتبع الصفحة تلقائياً"
                    className={cn(autoFollow && "bg-primary/15 text-primary")}
                  />
                }
              >
                <LocateFixedIcon />
              </TooltipTrigger>
              <TooltipContent side="bottom">
                {autoFollow
                  ? "تتبع الصفحة تلقائياً (مفعّل)"
                  : "تتبع الصفحة تلقائياً (معطّل)"}
              </TooltipContent>
            </Tooltip>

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

        {isConfiguring && (
          <div className="border-t border-border pt-2">
            <div className="mb-1.5 text-[0.75rem] text-muted-foreground">
              اختر نقطة البداية والنهاية قبل بدء التشغيل:
            </div>
            {renderRangeEditor()}
          </div>
        )}

        {!isConfiguring && mushafHighlight?.isAutoGenerated && (
          <div className="flex items-center justify-end text-[0.6875rem] text-muted-foreground">
            <span>تم توليد توقيتات الكلمات آلياً</span>
          </div>
        )}
      </div>
    </div>
  );
}
