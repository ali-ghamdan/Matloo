import {
  EyeIcon,
  Loader2Icon,
  MicIcon,
  PauseIcon,
  PlayIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import {
  getRuleLabelAr,
  type TasmeeFlagItem,
} from "@/hooks/useTasmeeSession";
import type { TajweedUserError } from "@/lib/tajweedformer";

export interface TasmeeHudBarProps {
  isStarting: boolean;
  isListening: boolean;
  isPaused: boolean;
  speechDetected: boolean;
  wordsRecited: number;
  totalWords: number;
  mistakesCount: number;
  inspectedFlag: TasmeeFlagItem | null;
  error: TajweedUserError | null;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onPeekWord: () => void;
  onDismissFlag: (wordKey: string) => void;
  onCloseFlagInspector: () => void;
  onDismissError: () => void;
}

export function TasmeeHudBar({
  isStarting,
  isListening,
  isPaused,
  speechDetected,
  wordsRecited,
  totalWords,
  mistakesCount,
  inspectedFlag,
  error,
  onPause,
  onResume,
  onStop,
  onPeekWord,
  onDismissFlag,
  onCloseFlagInspector,
  onDismissError,
}: TasmeeHudBarProps) {
  const statusLabel = isStarting
    ? "جارٍ تشغيل الميكروفون..."
    : isListening
      ? speechDetected
        ? "يسمع التلاوة..."
        : "يستمع (ابدأ التلاوة)..."
      : isPaused
        ? "متوقف مؤقتاً"
        : "التسميع";

  return (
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

      {inspectedFlag && (
        <div className="pointer-events-auto flex max-w-md items-center gap-3 rounded-lg border border-border bg-popover px-3 py-2 text-[0.8125rem] text-popover-foreground shadow-lg">
          <div className="flex-1 space-y-0.5">
            <p className="font-medium text-foreground">
              {getRuleLabelAr(inspectedFlag.ruleClass)}
            </p>
            <p className="text-muted-foreground tabular-nums">
              آية {inspectedFlag.ayah} · كلمة {inspectedFlag.wordNumber}
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => onDismissFlag(inspectedFlag.wordKey)}
          >
            تجاهل (ليس خطأ)
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onCloseFlagInspector}
            aria-label="إغلاق تفاصيل الخطأ"
          >
            <XIcon className="size-3.5" />
          </Button>
        </div>
      )}

      <div
        role="region"
        aria-label="شريط التحكم بالتسميع الذكي"
        className="pointer-events-auto flex items-center gap-2 rounded-full border border-border bg-popover/95 px-3 py-1.5 text-[0.8125rem] text-popover-foreground shadow-xl backdrop-blur"
      >
        <div className="flex items-center gap-2 ps-1">
          <span
            className={`size-2 rounded-full ${
              isListening
                ? speechDetected
                  ? "animate-ping bg-primary"
                  : "animate-pulse bg-primary"
                : isStarting
                  ? "animate-pulse bg-bookmark-multi"
                  : "bg-muted-foreground"
            }`}
            aria-hidden="true"
          />
          <MicIcon className="size-4 text-primary" />
          <span className="font-medium">{statusLabel}</span>
          <span className="text-muted-foreground tabular-nums">
            {wordsRecited}/{totalWords}
          </span>
          {mistakesCount > 0 && (
            <span className="text-destructive tabular-nums">
              · {mistakesCount} تنبيه
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 border-s border-border ps-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onPeekWord}
            aria-label="كشف الكلمة التالية"
          >
            <EyeIcon className="size-4" />
            <span>تلميح</span>
            <Kbd dir="ltr" className="ms-1 [unicode-bidi:isolate]">
              Space
            </Kbd>
          </Button>

          {isStarting ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              disabled
              aria-busy="true"
              aria-label="جارٍ تشغيل الميكروفون"
            >
              <Loader2Icon className="size-4 animate-spin" />
            </Button>
          ) : isListening ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onPause}
              aria-label="إيقاف مؤقت"
            >
              <PauseIcon className="size-4" />
            </Button>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onResume}
              aria-label="متابعة التسميع"
            >
              <PlayIcon className="size-4" />
            </Button>
          )}

          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onStop}
            aria-label="إنهاء جلسة التسميع"
            className="text-destructive hover:bg-destructive/15 hover:text-destructive"
          >
            <SquareIcon className="size-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
