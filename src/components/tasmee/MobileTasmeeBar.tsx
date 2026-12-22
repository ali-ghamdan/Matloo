import { useEffect, useState } from "react";
import {
  CheckIcon,
  Loader2Icon,
  PauseIcon,
  PlayIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import type { TajweedUserError } from "@/lib/tajweedformer";
import { cn } from "@/lib/utils";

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
  wordsRecited: number;
  totalWords: number;
  mistakesCount: number;
  pauseReason?: string | null;
  error: TajweedUserError | null;
  onPause: () => void;
  onResume: () => void;
  onStopAndSave: () => void;
  onCancel: () => void;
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
  wordsRecited,
  totalWords,
  mistakesCount,
  pauseReason = null,
  error,
  onPause,
  onResume,
  onStopAndSave,
  onCancel,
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
      </div>
    </div>
  );
}
