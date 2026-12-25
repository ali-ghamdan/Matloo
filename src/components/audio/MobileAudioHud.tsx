import { useEffect, useState } from "react";
import {
  CheckIcon,
  CornerUpLeftIcon,
  DownloadIcon,
  Loader2Icon,
  PauseIcon,
  PlayIcon,
  RadioIcon,
  SkipBackIcon,
  SkipForwardIcon,
  SlidersHorizontalIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { SURAHS } from "@/data/quran-metadata";
import type {
  AudioPlaybackRange,
  AudioPlayerStatus,
} from "@/hooks/useAudioPlayer";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import type { RecitationItem } from "@/lib/mp3quran";
import { cn } from "@/lib/utils";

export interface MobileAudioHudProps {
  chromeVisible: boolean;
  status: AudioPlayerStatus;
  isBuffering: boolean;
  recitation: RecitationItem | null;
  range: AudioPlaybackRange | null;
  errorMessage: string | null;
  getPlayheadSnapshot?: () => { currentTime: number; duration: number };
  isCurrentSurahLocal?: boolean;
  isDownloadingSurah?: boolean;
  hasOfflineDownloadTarget?: boolean;
  onDownloadCurrentSurah?: () => void;
  onOpenSettings: () => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onNextAyah?: () => void;
  onPrevAyah?: () => void;
  onDismissError: () => void;
  playingAyah?: { surah: number; ayah: number; page: number } | null;
  currentPage?: number;
  onJumpToPlayingAyah?: () => void;
  isRadioActive?: boolean;
  isRadioLoading?: boolean;
  radioReciterName?: string | null;
  onStopRadio?: () => void;
}

function formatRangeLabel(range: AudioPlaybackRange | null): string {
  if (!range) {
    return "نطاق التلاوة";
  }
  const startName =
    SURAHS.find((s) => s.number === range.startSurah)?.nameAr ??
    `سورة ${toArabicNumbers(range.startSurah)}`;
  if (range.startSurah === range.endSurah) {
    return `${startName} (${toArabicNumbers(range.startAyah)}–${toArabicNumbers(range.endAyah)})`;
  }
  const endName =
    SURAHS.find((s) => s.number === range.endSurah)?.nameAr ??
    `سورة ${toArabicNumbers(range.endSurah)}`;
  return `${startName} ${toArabicNumbers(range.startAyah)} – ${endName} ${toArabicNumbers(range.endAyah)}`;
}

export function MobileAudioHud({
  chromeVisible,
  status,
  isBuffering,
  recitation,
  range,
  errorMessage,
  getPlayheadSnapshot,
  isCurrentSurahLocal = false,
  isDownloadingSurah = false,
  hasOfflineDownloadTarget = false,
  onDownloadCurrentSurah,
  onOpenSettings,
  onPause,
  onResume,
  onStop,
  onNextAyah,
  onPrevAyah,
  onDismissError,
  playingAyah = null,
  currentPage,
  onJumpToPlayingAyah,
  isRadioActive = false,
  isRadioLoading = false,
  radioReciterName = null,
  onStopRadio,
}: MobileAudioHudProps) {
  const isRadioMode = isRadioActive || isRadioLoading;
  const [progressRatio, setProgressRatio] = useState(0);

  useEffect(() => {
    if (!getPlayheadSnapshot || status === "closed" || isRadioMode) {
      return;
    }
    const update = () => {
      const snap = getPlayheadSnapshot();
      if (snap.duration > 0 && Number.isFinite(snap.currentTime)) {
        setProgressRatio(Math.max(0, Math.min(1, snap.currentTime / snap.duration)));
      } else {
        setProgressRatio(0);
      }
    };
    update();
    if (status !== "playing") {
      return;
    }
    const id = window.setInterval(update, 400);
    return () => window.clearInterval(id);
  }, [getPlayheadSnapshot, isRadioMode, status]);

  if (status === "closed" && !isRadioMode) {
    return null;
  }

  const isPlaying = status === "playing";
  const showJumpBackPill =
    !isRadioMode &&
    playingAyah !== null &&
    currentPage !== undefined &&
    playingAyah.page !== currentPage &&
    Boolean(onJumpToPlayingAyah);
  const jumpBackSurahName =
    showJumpBackPill && playingAyah
      ? (SURAHS.find((s) => s.number === playingAyah.surah)?.nameAr ??
        `سورة ${toArabicNumbers(playingAyah.surah)}`)
      : "";

  return (
    <div
      role="region"
      aria-label="مشغل التلاوة الصوتية"
      aria-hidden={!chromeVisible}
      inert={!chromeVisible}
      className={cn(
        "fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-30 px-2 pb-2",
        "transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
        chromeVisible
          ? "translate-y-0 opacity-100"
          : "pointer-events-none translate-y-full opacity-0",
      )}
    >
      <div className="flex flex-col gap-1.5 rounded-2xl border border-border bg-card/95 px-2.5 py-2 text-card-foreground shadow-lg backdrop-blur-sm">
        {showJumpBackPill && playingAyah && onJumpToPlayingAyah && (
          <button
            type="button"
            onClick={onJumpToPlayingAyah}
            aria-label={`العودة إلى الآية قيد التشغيل: ${jumpBackSurahName} ${toArabicNumbers(playingAyah.ayah)}`}
            className="flex min-h-8 items-center justify-between gap-2 rounded-full border border-primary/40 bg-primary/10 px-3 py-1 text-xs font-medium text-primary transition-colors hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="truncate tabular-nums">
              العودة إلى {jumpBackSurahName} • آية {toArabicNumbers(playingAyah.ayah)} (ص{" "}
              {toArabicNumbers(playingAyah.page)})
            </span>
            <CornerUpLeftIcon aria-hidden="true" className="size-3.5 shrink-0" />
          </button>
        )}
        {!isRadioMode && getPlayheadSnapshot && (
          <div
            aria-hidden="true"
            className="h-1 w-full overflow-hidden rounded-full bg-muted"
          >
            <div
              className="h-full bg-primary transition-[width] duration-300 motion-reduce:transition-none"
              style={{ width: `${(progressRatio * 100).toFixed(1)}%` }}
            />
          </div>
        )}
        {errorMessage && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-lg bg-destructive/15 px-2.5 py-1 text-xs text-destructive"
          >
            <span className="min-w-0 flex-1 truncate">{errorMessage}</span>
            <button
              type="button"
              onClick={onDismissError}
              aria-label="إغلاق رسالة الخطأ"
              className="shrink-0 p-1"
            >
              <XIcon aria-hidden="true" className="size-3.5" />
            </button>
          </div>
        )}

        {/* RTL order: Settings · Play/Pause (circle) · Reciter + Range · Stop (far end/left) */}
        <div className="flex items-center gap-2">
          {isRadioMode ? (
            <>
              <span
                aria-hidden="true"
                className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"
              >
                {isRadioLoading ? (
                  <Loader2Icon className="size-5 animate-spin" />
                ) : (
                  <RadioIcon className="size-5" />
                )}
              </span>

              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-xs font-semibold">
                  {radioReciterName ?? "إذاعة ٢٤/٧"}
                </span>
                <span className="truncate text-[0.6875rem] text-muted-foreground">
                  بث مباشر متواصل
                </span>
              </div>

              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => onStopRadio?.()}
                aria-label="إيقاف الإذاعة"
                className="size-10 shrink-0 rounded-full text-muted-foreground hover:text-destructive"
              >
                <SquareIcon aria-hidden="true" className="size-4" />
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={onOpenSettings}
                aria-label="إعدادات التلاوة الصوتية"
                className="size-10 shrink-0 rounded-full text-muted-foreground hover:text-foreground"
              >
                <SlidersHorizontalIcon aria-hidden="true" className="size-4" />
              </Button>

              {onPrevAyah && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={onPrevAyah}
                  aria-label="الآية السابقة"
                  className="size-9 shrink-0 rounded-full text-muted-foreground hover:text-foreground"
                >
                  <SkipForwardIcon aria-hidden="true" className="size-4" />
                </Button>
              )}

              <Button
                type="button"
                size="icon"
                onClick={isPlaying ? onPause : onResume}
                aria-label={isPlaying ? "إيقاف مؤقت" : "تشغيل التلاوة"}
                className="size-11 shrink-0 rounded-full"
              >
                {isBuffering ? (
                  <Loader2Icon aria-hidden="true" className="size-5 animate-spin" />
                ) : isPlaying ? (
                  <PauseIcon aria-hidden="true" className="size-5" />
                ) : (
                  <PlayIcon aria-hidden="true" className="size-5" />
                )}
              </Button>

              {onNextAyah && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={onNextAyah}
                  aria-label="الآية التالية"
                  className="size-9 shrink-0 rounded-full text-muted-foreground hover:text-foreground"
                >
                  <SkipBackIcon aria-hidden="true" className="size-4" />
                </Button>
              )}

              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-xs font-semibold">
                  {recitation?.reciterName ?? "تلاوة قرآنية"}
                </span>
                <span className="truncate text-[0.6875rem] tabular-nums text-muted-foreground">
                  {formatRangeLabel(range)}
                </span>
              </div>

              {onDownloadCurrentSurah && hasOfflineDownloadTarget && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={isDownloadingSurah || isCurrentSurahLocal}
                  onClick={onDownloadCurrentSurah}
                  aria-label={
                    isCurrentSurahLocal
                      ? "السورة محمّلة للاستماع دون إنترنت"
                      : "تحميل السورة للاستماع دون إنترنت"
                  }
                  className="size-9 shrink-0 rounded-full text-muted-foreground hover:text-foreground"
                >
                  {isDownloadingSurah ? (
                    <Loader2Icon aria-hidden="true" className="size-4 animate-spin" />
                  ) : isCurrentSurahLocal ? (
                    <CheckIcon aria-hidden="true" className="size-4 text-primary" />
                  ) : (
                    <DownloadIcon aria-hidden="true" className="size-4" />
                  )}
                </Button>
              )}

              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={onStop}
                aria-label="إيقاف التلاوة"
                className="size-10 shrink-0 rounded-full text-muted-foreground hover:text-destructive"
              >
                <SquareIcon aria-hidden="true" className="size-4" />
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
