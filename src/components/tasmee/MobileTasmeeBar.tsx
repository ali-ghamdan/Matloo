import { useEffect, useState } from "react";
import {
  CheckIcon,
  EyeIcon,
  Loader2Icon,
  PauseIcon,
  PlayIcon,
  SkipBackIcon,
  Trash2Icon,
  Volume2Icon,
  VolumeXIcon,
  XIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { getRuleLabelAr, type TasmeeFlagItem } from "@/hooks/useTasmeeSession";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import type { TajweedUserError } from "@/lib/tajweedformer";
import { cn } from "@/lib/utils";

function formatElapsed(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mm = Math.floor(totalSec / 60);
  const ss = totalSec % 60;
  return `${toArabicNumbers(mm)}:${toArabicNumbers(String(ss).padStart(2, "0"))}`;
}

export interface MobileTasmeeBarProps {
  chromeVisible: boolean;
  isStarting: boolean;
  isListening: boolean;
  isCalibratingNoise?: boolean;
  isProcessing?: boolean;
  isDetectingAyah?: boolean;
  isPaused: boolean;
  speechDetected: boolean;
  micStalled?: boolean;
  activeDurationMs?: number;
  soundEnabled?: boolean;
  heardText?: string | null;
  wordsRecited: number;
  totalWords: number;
  mistakesCount: number;
  inspectedFlags?: readonly TasmeeFlagItem[];
  pauseReason?: string | null;
  error: TajweedUserError | null;
  onPause: () => void;
  onResume: () => void;
  onStopAndSave: () => void;
  onCancel: () => void;
  onPeekWord?: () => void;
  onPeekNextAyah?: () => void;
  onToggleSound?: () => void;
  onDismissFlag?: (wordKey: string, ruleClass: string) => void;
  onCloseFlagInspector?: () => void;
  onDismissError: () => void;
}

export function MobileTasmeeBar({
  chromeVisible,
  isStarting,
  isListening,
  isCalibratingNoise = false,
  isProcessing = false,
  isDetectingAyah = false,
  isPaused,
  speechDetected,
  micStalled = false,
  activeDurationMs = 0,
  soundEnabled = true,
  heardText = null,
  wordsRecited,
  totalWords,
  mistakesCount,
  inspectedFlags = [],
  pauseReason = null,
  error,
  onPause,
  onResume,
  onStopAndSave,
  onCancel,
  onPeekWord,
  onPeekNextAyah,
  onToggleSound,
  onDismissFlag,
  onCloseFlagInspector,
  onDismissError,
}: MobileTasmeeBarProps) {
  const [confirmCancel, setConfirmCancel] = useState(false);

  useEffect(() => {
    if (!confirmCancel) {
      return;
    }
    const timer = window.setTimeout(() => setConfirmCancel(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmCancel]);

  const statusText = isProcessing
    ? "جارٍ التحليل…"
    : isStarting
      ? "جارٍ التحضير…"
      : isCalibratingNoise
        ? "معايرة الصوت…"
        : isPaused
          ? "متوقف مؤقتاً"
          : isListening && micStalled
            ? "لا يصل صوت — تحقق من الميكروفون"
            : isDetectingAyah
              ? "تحديد موضع البداية…"
              : speechDetected
                ? "جارٍ الاستماع إليك"
                : isListening
                  ? "بانتظار التلاوة…"
                  : "التسميع نشط";

  return (
    <div
      role="region"
      aria-label="شريط حالة التسميع"
      className={cn(
        "fixed inset-x-0 z-40 px-2 pb-2",
        "transition-[bottom] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
        chromeVisible
          ? "bottom-[calc(3.5rem+env(safe-area-inset-bottom))]"
          : "bottom-[env(safe-area-inset-bottom)]",
      )}
    >
      <div className="flex flex-col gap-1.5 rounded-2xl border border-border bg-card/95 px-3 py-2 text-card-foreground shadow-lg backdrop-blur-sm">
        {error && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-lg bg-destructive/15 px-2.5 py-1.5 text-xs text-destructive"
          >
            <span className="min-w-0 flex-1 truncate">{error.titleAr}</span>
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
        {isPaused && pauseReason && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-[0.6875rem] leading-snug text-amber-200"
          >
            <span className="min-w-0 flex-1">{pauseReason}</span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={onResume}
              className="h-7 shrink-0 px-2 text-[0.6875rem]"
            >
              استئناف
            </Button>
          </div>
        )}
        {isListening && micStalled && (
          <div
            role="alert"
            className="rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-[0.6875rem] text-amber-200"
          >
            لا يصل صوت من الميكروفون منذ عدة ثوانٍ. تحقق من الإذن أو أعد تشغيل التسميع.
          </div>
        )}
        {inspectedFlags.length > 0 && (
          <div className="flex flex-col gap-1 rounded-lg border border-border/70 bg-secondary/20 px-2 py-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[0.6875rem] tabular-nums text-muted-foreground">
                آية {toArabicNumbers(inspectedFlags[0].ayah)} · كلمة{" "}
                {toArabicNumbers(inspectedFlags[0].wordNumber)}
              </span>
              {onCloseFlagInspector && (
                <button
                  type="button"
                  onClick={onCloseFlagInspector}
                  aria-label="إغلاق تفاصيل التنبيه"
                  className="shrink-0 p-1 text-muted-foreground hover:text-foreground"
                >
                  <XIcon aria-hidden="true" className="size-3.5" />
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1">
              {inspectedFlags.map((flag) => (
                <span
                  key={`${flag.wordKey}::${flag.ruleClass}`}
                  className="flex items-center gap-1 rounded-md border border-border/60 bg-card px-2 py-0.5 text-[0.6875rem]"
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "size-1.5 shrink-0 rounded-full",
                      flag.severity === "red"
                        ? "bg-destructive"
                        : "bg-bookmark-multi",
                    )}
                  />
                  <span className="max-w-32 truncate">
                    {getRuleLabelAr(flag.ruleClass)}
                  </span>
                  {onDismissFlag && (
                    <button
                      type="button"
                      onClick={() =>
                        onDismissFlag(flag.wordKey, flag.ruleClass)
                      }
                      aria-label="تجاهل الملاحظة"
                      className="shrink-0 p-0.5 text-muted-foreground hover:text-foreground"
                    >
                      <XIcon aria-hidden="true" className="size-3" />
                    </button>
                  )}
                </span>
              ))}
            </div>
          </div>
        )}
        {heardText && heardText.trim().length > 0 && (
          <p
            dir="rtl"
            className="truncate text-xs text-muted-foreground"
          >
            {heardText}
          </p>
        )}

        <div className="flex items-center gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {isStarting || isProcessing || isCalibratingNoise ? (
              <Loader2Icon
                aria-hidden="true"
                className="size-4 shrink-0 animate-spin text-primary"
              />
            ) : (
              <span
                aria-hidden="true"
                className={cn(
                  "size-2.5 shrink-0 rounded-full",
                  isPaused
                    ? "bg-muted-foreground"
                    : isListening && micStalled
                      ? "bg-amber-500"
                      : speechDetected
                        ? "bg-primary"
                        : "bg-primary/50",
                )}
              />
            )}
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-xs font-semibold">
                {statusText}
              </span>
              <span className="truncate text-[0.6875rem] tabular-nums text-muted-foreground">
                {totalWords > 0
                  ? `${toArabicNumbers(wordsRecited)} / ${toArabicNumbers(totalWords)} كلمة`
                  : "تسميع حر"}
                {mistakesCount > 0
                  ? ` • ${toArabicNumbers(mistakesCount)} ملاحظات`
                  : ""}
                {activeDurationMs > 0
                  ? ` • ${formatElapsed(activeDurationMs)}`
                  : ""}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <Button
              type="button"
              variant="outline"
              size="icon"
              disabled={isStarting || isProcessing}
              onClick={() => {
                setConfirmCancel(false);
                if (isPaused) {
                  onResume();
                } else {
                  onPause();
                }
              }}
              aria-label={isPaused ? "استئناف التسميع" : "إيقاف مؤقت"}
              className="size-10 rounded-full"
            >
              {isPaused ? (
                <PlayIcon aria-hidden="true" className="size-4" />
              ) : (
                <PauseIcon aria-hidden="true" className="size-4" />
              )}
            </Button>

            <Button
              type="button"
              size="icon"
              disabled={isStarting || isProcessing}
              onClick={onStopAndSave}
              aria-label="إنهاء وحفظ الجلسة"
              className="size-10 rounded-full"
            >
              <CheckIcon aria-hidden="true" className="size-4" />
            </Button>

            <Button
              type="button"
              variant={confirmCancel ? "destructive" : "ghost"}
              size="icon"
              disabled={isProcessing}
              onClick={() => {
                if (confirmCancel) {
                  setConfirmCancel(false);
                  onCancel();
                } else {
                  setConfirmCancel(true);
                }
              }}
              aria-label={
                confirmCancel ? "تأكيد إلغاء الجلسة وحذفها" : "إلغاء الجلسة"
              }
              className={cn(
                "size-10 rounded-full",
                !confirmCancel && "text-muted-foreground hover:text-destructive",
              )}
            >
              <Trash2Icon aria-hidden="true" className="size-4" />
            </Button>
          </div>
        </div>

        {(onPeekWord || onPeekNextAyah || onToggleSound) && (
          <div className="flex items-center gap-1.5">
            {onPeekWord && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isStarting || isProcessing}
                onClick={onPeekWord}
                aria-label="كشف الكلمة"
                className="h-8 gap-1 px-2 text-[0.6875rem]"
              >
                <EyeIcon aria-hidden="true" className="size-3.5" />
                <span>كشف الكلمة</span>
              </Button>
            )}
            {onPeekNextAyah && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isStarting || isProcessing}
                onClick={onPeekNextAyah}
                aria-label="كشف بداية الآية التالية"
                className="h-8 gap-1 px-2 text-[0.6875rem]"
              >
                <SkipBackIcon aria-hidden="true" className="size-3.5" />
                <span>الآية التالية</span>
              </Button>
            )}
            {onToggleSound && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={onToggleSound}
                aria-label={soundEnabled ? "كتم الصوت" : "تفعيل الصوت"}
                className="size-9 rounded-full text-muted-foreground hover:text-foreground"
              >
                {soundEnabled ? (
                  <Volume2Icon aria-hidden="true" className="size-4" />
                ) : (
                  <VolumeXIcon aria-hidden="true" className="size-4" />
                )}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
