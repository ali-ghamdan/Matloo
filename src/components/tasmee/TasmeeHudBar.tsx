import { useEffect, useRef, useState } from "react";
import {
  CheckIcon,
  EyeIcon,
  Loader2Icon,
  MicIcon,
  PauseIcon,
  PlayIcon,
  RotateCcwIcon,
  SkipForwardIcon,
  Trash2Icon,
  Volume2Icon,
  VolumeXIcon,
  XIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import {
  getRuleLabelAr,
  type TasmeeFlagItem,
  type TasmeeProcessingStage,
} from "@/hooks/useTasmeeSession";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import { formatTasmeeFlagExplanation } from "@/lib/tasmee-explanation";
import type { TajweedUserError } from "@/lib/tajweedformer";

export interface TasmeeHudBarProps {
  isStarting: boolean;
  isListening: boolean;
  isCalibratingNoise?: boolean;
  isProcessing?: boolean;
  processingStage?: TasmeeProcessingStage | null;
  isPaused: boolean;
  speechDetected: boolean;
  micStalled?: boolean;
  isBacktracking?: boolean;
  isLowSnr?: boolean;
  currentAyah?: number | null;
  sheikhQuizProgress?: { current: number; total: number } | null;
  readonly isDetectingAyah?: boolean;
  activeDurationMs?: number;
  soundEnabled?: boolean;
  heardText: string;
  wordsRecited: number;
  totalWords: number;
  mistakesCount: number;
  attemptsOnCurrentWord?: number;
  inspectedFlags: readonly TasmeeFlagItem[];
  pauseReason?: string | null;
  error: TajweedUserError | null;
  showUnverifiedPrompt?: boolean;
  onEnableUnverifiedChecks?: () => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onCancel?: () => void;
  onPeekWord: () => void;
  onPeekNextAyah?: () => void;
  onToggleSound?: () => void;
  onDismissFlag: (wordKey: string, ruleClass?: string) => void;
  onCloseFlagInspector: () => void;
  onDismissError: () => void;
}

const CANCEL_CONFIRM_THRESHOLD_MS = 30_000;

export function TasmeeHudBar({
  isStarting,
  isListening,
  isCalibratingNoise = false,
  isProcessing = false,
  processingStage = null,
  isPaused,
  speechDetected,
  micStalled = false,
  isBacktracking = false,
  isLowSnr = false,
  currentAyah = null,
  sheikhQuizProgress = null,
  isDetectingAyah = false,
  activeDurationMs = 0,
  soundEnabled = true,
  heardText,
  wordsRecited,
  totalWords,
  mistakesCount,
  attemptsOnCurrentWord = 0,
  inspectedFlags,
  pauseReason = null,
  error,
  showUnverifiedPrompt = false,
  onEnableUnverifiedChecks,
  onPause,
  onResume,
  onStop,
  onCancel,
  onPeekWord,
  onPeekNextAyah,
  onToggleSound,
  onDismissFlag,
  onCloseFlagInspector,
  onDismissError,
}: TasmeeHudBarProps) {
  const transcriptScrollRef = useRef<HTMLDivElement | null>(null);
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    const el = transcriptScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [heardText]);

  // Local 1 Hz tick isolated to this HUD: elapsed display and the cancel
  // confirmation threshold never re-render App/Mushaf at 1 Hz.
  useEffect(() => {
    if (!isListening || isPaused) {
      return;
    }
    const timer = setInterval(() => setElapsedSec((v) => v + 1), 1000);
    return () => clearInterval(timer);
  }, [isListening, isPaused]);

  const effectiveDurationMs = Math.max(activeDurationMs, elapsedSec * 1000);
  const elapsedLabel = `${Math.floor(effectiveDurationMs / 60000)}:${String(
    Math.floor(effectiveDurationMs / 1000) % 60,
  ).padStart(2, "0")}`;

  const processingDetails: Record<
    TasmeeProcessingStage,
    { label: string; percent: number }
  > = {
    finishing_audio: {
      label: "جارٍ إنهاء التحليل الصوتي...",
      percent: 35,
    },
    evaluating_tajweed: {
      label: "جارٍ تدقيق أحكام التجويد والحركات...",
      percent: 70,
    },
    preparing_summary: {
      label: "جارٍ حفظ الجلسة وإعداد الملخص...",
      percent: 95,
    },
  };

  const activeProcessing = isProcessing
    ? processingDetails[processingStage ?? "preparing_summary"]
    : null;

  const statusLabel = activeProcessing
    ? activeProcessing.label
    : isStarting
      ? "جارٍ تشغيل الميكروفون..."
      : isCalibratingNoise
        ? "قياس ضجيج الغرفة..."
        : isListening && micStalled
          ? "لا يصل صوت — تحقق من الميكروفون"
          : isListening
            ? speechDetected
              ? "يسمع التلاوة"
              : "في انتظار الصوت"
            : isPaused
              ? "متوقف مؤقتاً"
              : "التسميع";

  const progressPercent =
    totalWords > 0 ? Math.min(100, Math.round((wordsRecited / totalWords) * 100)) : 0;

  const handleCancelClick = () => {
    if (!onCancel) {
      return;
    }
    if (effectiveDurationMs >= CANCEL_CONFIRM_THRESHOLD_MS) {
      setConfirmCancelOpen(true);
      return;
    }
    onCancel();
  };

  return (
    <>
      <div
        dir="rtl"
        className="pointer-events-none fixed inset-x-0 bottom-4 z-30 flex flex-col items-center gap-2 px-4"
      >
        {error && (
          <div
            role="alert"
            className="pointer-events-auto flex max-w-md items-center gap-3 rounded-lg border border-destructive/40 bg-popover px-3 py-2 text-[0.8125rem] text-popover-foreground shadow-lg"
          >
            <span className="flex-1">{error.messageAr}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onDismissError}
              aria-label="إغلاق التنبيه"
            >
              <XIcon className="size-3.5" />
            </Button>
          </div>
        )}
        {isPaused && pauseReason && (
          <div
            role="status"
            className="pointer-events-auto flex max-w-md items-center gap-3 rounded-lg border border-amber-500/40 bg-popover px-3 py-2 text-[0.8125rem] text-popover-foreground shadow-lg"
          >
            <span className="flex-1">{pauseReason}</span>
            <Button type="button" variant="secondary" size="sm" onClick={onResume}>
              استئناف
            </Button>
          </div>
        )}
        {isListening && micStalled && (
          <div
            role="alert"
            className="pointer-events-auto flex max-w-md items-center gap-2 rounded-lg border border-amber-500/40 bg-popover px-3 py-2 text-[0.8125rem] text-popover-foreground shadow-lg"
          >
            لا يصل صوت من الميكروفون منذ عدة ثوانٍ. تحقق من الإذن أو أعد تشغيل التسميع.
          </div>
        )}

        {inspectedFlags.length > 0 && (
          <div className="pointer-events-auto flex w-full max-w-md flex-col gap-2 rounded-lg border border-border bg-popover px-3 py-2.5 text-[0.8125rem] text-popover-foreground shadow-lg">
            <div className="flex items-center justify-between gap-2">
              <p className="text-muted-foreground tabular-nums">
                آية {toArabicNumbers(inspectedFlags[0].ayah)} · كلمة{" "}
                {toArabicNumbers(inspectedFlags[0].wordNumber)}
              </p>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={onCloseFlagInspector}
                aria-label="إغلاق تفاصيل التنبيه"
              >
                <XIcon className="size-3.5" />
              </Button>
            </div>
            <div className="flex flex-col gap-1.5">
              {inspectedFlags.map((flag) => {
                const explanation = formatTasmeeFlagExplanation({
                  ruleClass: flag.ruleClass,
                  eventType: flag.eventType,
                  expectedText: flag.expectedText,
                  expectedUnits: flag.expectedUnits,
                  predictedText: flag.predictedText,
                  predictedUnits: flag.predictedUnits,
                  isUncertain: flag.isUncertain,
                  snrDb: flag.snrDb,
                  ruleDetails: flag.ruleDetails,
                });
                return (
                  <div
                    key={`${flag.wordKey}::${flag.ruleClass}`}
                    className="rounded-md border border-border/60 bg-secondary/20 px-2.5 py-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className={`shrink-0 text-[0.7rem] leading-none ${
                            flag.isUncertain
                              ? "text-muted-foreground"
                              : flag.severity === "red"
                                ? "text-destructive"
                                : "text-bookmark-multi"
                          }`}
                          aria-hidden="true"
                        >
                          {flag.isUncertain ? "↺" : flag.severity === "red" ? "⚑" : "●"}
                        </span>
                        <span className="truncate font-medium text-foreground">
                          {getRuleLabelAr(flag.ruleClass)}
                        </span>
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 text-[0.6875rem] font-medium ${
                            explanation.category === "hifz"
                              ? "bg-destructive/15 text-destructive"
                              : explanation.category === "tashkeel"
                                ? "bg-amber-500/15 text-amber-300"
                                : "bg-teal-500/15 text-teal-300"
                          }`}
                        >
                          {explanation.categoryLabelAr}
                        </span>
                        {flag.isUncertain && (
                          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[0.6875rem] text-muted-foreground">
                            غير مؤكد — أعد المحاولة
                          </span>
                        )}
                        {flag.status === "experimental" && (
                          <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[0.6875rem] text-amber-300">
                            تجريبي
                          </span>
                        )}
                        {flag.status === "unverified" && (
                          <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[0.6875rem] text-amber-300">
                            غير موثّق بعد
                          </span>
                        )}
                      </div>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => onDismissFlag(flag.wordKey, flag.ruleClass)}
                      >
                        تجاهل
                      </Button>
                    </div>
                    {explanation.comparisonLine && (
                      <p className="mt-1 font-serif text-xs text-foreground ps-4">
                        {explanation.comparisonLine}
                      </p>
                    )}
                    <p className="mt-0.5 text-xs text-muted-foreground ps-4">
                      {explanation.detailLine}
                    </p>
                    {explanation.noiseWarning && (
                      <p className="mt-1 inline-block rounded bg-amber-500/15 px-1.5 py-0.5 text-[0.6875rem] text-amber-300">
                        {explanation.noiseWarning}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {showUnverifiedPrompt && onEnableUnverifiedChecks && (
          <div className="pointer-events-auto flex w-full max-w-xl items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-popover/95 px-3 py-1.5 text-[0.75rem] text-popover-foreground shadow-md">
            <span className="text-muted-foreground">
              إصدار النموذج الحالي لا يحتوي على فحوصات موثّقة بعد — التتبع يعمل
              بدون تنبيهات أخطاء.
            </span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={onEnableUnverifiedChecks}
              className="h-6 shrink-0 px-2 text-[0.75rem]"
            >
              تفعيل الفحص التجريبي
            </Button>
          </div>
        )}

        {activeProcessing ? (
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-auto flex w-full max-w-xl flex-col gap-2 rounded-xl border border-border bg-popover/95 px-4 py-3 text-[0.875rem] text-popover-foreground shadow-lg backdrop-blur"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-medium text-foreground">
                <Loader2Icon className="size-4 animate-spin text-primary" />
                <span>
                  {totalWords > 0 && wordsRecited >= totalWords
                    ? "اكتمل تسميع المقطع"
                    : "جارٍ إنهاء الجلسة"}
                </span>
              </div>
              <span className="text-xs text-muted-foreground tabular-nums">
                {toArabicNumbers(activeProcessing.percent)}٪
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              {activeProcessing.label}
            </p>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary transition-all duration-300"
                style={{ width: `${activeProcessing.percent}%` }}
              />
            </div>
          </div>
        ) : (
          <div
            role="region"
            aria-label="آخر ما سُمع"
            className="pointer-events-auto flex w-full max-w-2xl items-center gap-2.5 rounded-xl border border-border bg-popover/95 px-3.5 py-2 text-[0.875rem] text-popover-foreground shadow-lg backdrop-blur"
          >
            <span className="shrink-0 text-[0.75rem] text-muted-foreground">
              آخر ما سُمع:
            </span>
            <div
              ref={transcriptScrollRef}
              aria-live="polite"
              className="min-w-0 flex-1 truncate whitespace-nowrap text-start font-medium text-foreground"
            >
              {isDetectingAyah ? (
                <span className="inline-flex items-center gap-1.5 text-[0.8125rem] font-normal text-muted-foreground">
                  <Loader2Icon className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
                  <span>جارٍ الاستماع لتحديد الآية التي بدأت بها...</span>
                </span>
              ) : heardText.length > 0 ? (
                <span>{heardText}</span>
              ) : (
                <span className="text-[0.8125rem] font-normal text-muted-foreground">
                  ابدأ التلاوة...
                </span>
              )}
            </div>
            {isBacktracking && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded bg-primary/15 px-2 py-0.5 text-[0.75rem] font-medium text-primary">
                <RotateCcwIcon className="size-3" />
                إعادة مزامنة...
              </span>
            )}
            {isLowSnr && (
              <span className="shrink-0 rounded bg-amber-500/15 px-2 py-0.5 text-[0.75rem] font-medium text-amber-300">
                ضجيج مرتفع
              </span>
            )}
            {!isDetectingAyah && attemptsOnCurrentWord > 0 && (
              <span className="shrink-0 rounded bg-destructive/15 px-2 py-0.5 text-[0.75rem] font-medium text-destructive tabular-nums">
                محاولة {toArabicNumbers(attemptsOnCurrentWord)} /{" "}
                {toArabicNumbers(3)}
              </span>
            )}
          </div>
        )}

        <div
          role="region"
          aria-label="شريط التحكم بالتسميع الذكي"
          className="pointer-events-auto flex flex-wrap items-center justify-center gap-2 rounded-2xl border border-border bg-popover/95 px-3 py-1.5 text-[0.8125rem] text-popover-foreground shadow-xl backdrop-blur sm:rounded-full"
        >
          <div className="flex items-center gap-2 ps-1">
            <span
              className={`size-2 rounded-full ${
                isCalibratingNoise || isStarting
                  ? "animate-pulse bg-bookmark-multi motion-reduce:animate-none"
                  : isListening && micStalled
                    ? "bg-amber-500"
                    : isListening && speechDetected
                      ? "animate-ping bg-emerald-500 motion-reduce:animate-none"
                      : isListening
                        ? "bg-primary/60"
                        : isProcessing
                          ? "animate-pulse bg-primary motion-reduce:animate-none"
                          : "bg-muted-foreground"
              }`}
              aria-hidden="true"
            />
            <MicIcon
              className={`size-4 ${
                isListening && micStalled
                  ? "text-amber-500"
                  : isListening && speechDetected
                    ? "text-emerald-500"
                    : "text-primary"
              }`}
            />
            <span className="font-medium">{statusLabel}</span>
            {sheikhQuizProgress && (
              <span className="rounded bg-primary/15 px-2 py-0.5 text-[0.75rem] font-medium text-primary tabular-nums">
                السؤال {toArabicNumbers(sheikhQuizProgress.current)} /{" "}
                {toArabicNumbers(sheikhQuizProgress.total)}
              </span>
            )}
            {currentAyah !== null && (
              <span className="text-muted-foreground tabular-nums">
                · آية {toArabicNumbers(currentAyah)}
              </span>
            )}
            <span className="text-muted-foreground tabular-nums">
              · {toArabicNumbers(wordsRecited)}/{toArabicNumbers(totalWords)} (
              {toArabicNumbers(progressPercent)}٪)
            </span>
            {(isListening || isPaused) && (
              <span className="text-muted-foreground tabular-nums">
                · {toArabicNumbers(elapsedLabel)}
              </span>
            )}
            {mistakesCount > 0 && (
              <span className="text-destructive tabular-nums">
                · {toArabicNumbers(mistakesCount)} تنبيه
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 border-s border-border ps-2">
            {!isDetectingAyah && (
              <>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onPeekWord}
              disabled={isProcessing || isStarting}
              aria-label="تلميح الكلمة الحالية"
              className="h-7 px-2 text-[0.75rem]"
            >
              <EyeIcon className="size-3.5" />
              <span>كلمة</span>
              <Kbd dir="ltr" className="ms-1 [unicode-bidi:isolate]">
                Space
              </Kbd>
            </Button>

            {onPeekNextAyah && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onPeekNextAyah}
                disabled={isProcessing || isStarting}
                aria-label="كشف أول كلمة في الآية التالية"
                className="h-7 px-2 text-[0.75rem]"
              >
                <SkipForwardIcon className="size-3.5" />
                <span>الآية التالية</span>
                <Kbd dir="ltr" className="ms-1 [unicode-bidi:isolate]">
                  Shift+Space
                </Kbd>
              </Button>
            )}
              </>
            )}
            {onToggleSound && (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={onToggleSound}
                aria-label={
                  soundEnabled ? "كتم التنبيه الصوتي" : "تفعيل التنبيه الصوتي"
                }
                title={
                  soundEnabled ? "كتم التنبيه الصوتي" : "تفعيل التنبيه الصوتي"
                }
              >
                {soundEnabled ? (
                  <Volume2Icon className="size-4" />
                ) : (
                  <VolumeXIcon className="size-4 text-muted-foreground" />
                )}
              </Button>
            )}

            {isProcessing || isStarting ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled
                aria-busy="true"
                aria-label={
                  isProcessing
                    ? "جارٍ معالجة التسميع وإعداد الملخص"
                    : "جارٍ تشغيل الميكروفون"
                }
              >
                <Loader2Icon className="size-4 animate-spin text-primary" />
              </Button>
            ) : isListening ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={onPause}
                aria-label="إيقاف مؤقت"
                title="إيقاف مؤقت"
              >
                <PauseIcon className="size-4" />
              </Button>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={onResume}
                aria-label="استئناف التسميع"
                title="استئناف التسميع"
              >
                <PlayIcon className="size-4" />
              </Button>
            )}

            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isProcessing}
              onClick={onStop}
              aria-label="إنهاء وحفظ الجلسة"
              className="h-7 gap-1 px-2 text-[0.75rem] text-primary hover:bg-primary/15 hover:text-primary"
            >
              <CheckIcon className="size-3.5" />
              <span>إنهاء وحفظ</span>
            </Button>

            {onCancel && (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={isProcessing}
                onClick={handleCancelClick}
                aria-label="إلغاء وتجاهل الجلسة"
                title="إلغاء وتجاهل الجلسة"
                className="text-destructive hover:bg-destructive/15 hover:text-destructive"
              >
                <Trash2Icon className="size-4" />
              </Button>
            )}
          </div>
        </div>
      </div>

      <Dialog open={confirmCancelOpen} onOpenChange={setConfirmCancelOpen}>
        <DialogContent dir="rtl" className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>إلغاء جلسة التسميع؟</DialogTitle>
            <DialogDescription>
              لقد تلوت لأكثر من ٣٠ ثانية. هل تريد الخروج وحذف هذا التسجيل دون حفظه
              في سجلك؟
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmCancelOpen(false)}
            >
              متابعة التسميع
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                setConfirmCancelOpen(false);
                onCancel?.();
              }}
            >
              إلغاء وحذف التسجيل
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
