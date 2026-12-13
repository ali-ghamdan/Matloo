import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircleIcon,
  CheckCircle2Icon,
  DownloadIcon,
  MicIcon,
  MicOffIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  Trash2Icon,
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
import type { ModelStatus } from "@/hooks/useTasmeeSession";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import {
  TASMEE_VAD_SAMPLE_RATE,
  TasmeeVadGate,
  type VadSnapshot,
} from "@/lib/tasmee-vad";
import type {
  TajweedDownloadProgress,
  TajweedStorageSummary,
  TajweedUserError,
} from "@/lib/tajweedformer";

export interface TasmeeModelDialogProps {
  open: boolean;
  status: ModelStatus;
  progress: TajweedDownloadProgress | null;
  storage: TajweedStorageSummary | null;
  error: TajweedUserError | null;
  calibrationSha256?: string | null;
  onOpenChange: (open: boolean) => void;
  onDownload: () => void;
  onRemoveModels: () => void;
  onReinstall?: () => void;
}

function formatMegabytes(bytes: number): string {
  return `${toArabicNumbers((bytes / (1024 * 1024)).toFixed(1))} ميجابايت`;
}

function dbfsToMeterPercent(dbfs: number): number {
  const clamped = Math.max(-60, Math.min(0, dbfs));
  return Math.round(((clamped + 60) / 60) * 100);
}

export function TasmeeModelDialog({
  open,
  status,
  progress,
  storage,
  error,
  calibrationSha256,
  onOpenChange,
  onDownload,
  onRemoveModels,
  onReinstall,
}: TasmeeModelDialogProps) {
  const isDownloading = status === "downloading";
  const isReady = status === "ready" || Boolean(storage?.hasCachedModel);
  const primaryModel = storage?.models[0] ?? null;

  const [micTesting, setMicTesting] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [vadSnapshot, setVadSnapshot] = useState<VadSnapshot | null>(null);
  const [actualSampleRate, setActualSampleRate] = useState<number | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const vadRef = useRef<TasmeeVadGate | null>(null);

  const stopMicTest = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    vadRef.current = null;
    setMicTesting(false);
  }, []);

  useEffect(() => {
    return () => {
      stopMicTest();
    };
  }, [stopMicTest]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      stopMicTest();
      setVadSnapshot(null);
      setMicError(null);
      setActualSampleRate(null);
    }
    onOpenChange(nextOpen);
  };

  const startMicTest = useCallback(async () => {
    stopMicTest();
    setMicError(null);

    if (!navigator.mediaDevices?.getUserMedia) {
      setMicError("المتصفح أو النظام لا يدعم الوصول إلى الميكروفون.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          sampleRate: TASMEE_VAD_SAMPLE_RATE,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;

      const ctx = new AudioContext({ sampleRate: TASMEE_VAD_SAMPLE_RATE });
      audioCtxRef.current = ctx;
      setActualSampleRate(ctx.sampleRate);

      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.channelCount = 1;
      analyser.channelCountMode = "explicit";
      source.connect(analyser);

      const vad = new TasmeeVadGate({ sampleRate: ctx.sampleRate });
      vadRef.current = vad;
      const buf = new Float32Array(320);

      setMicTesting(true);
      let lastUiUpdate = 0;

      const tick = (now: number) => {
        if (!vadRef.current || !audioCtxRef.current) {
          return;
        }
        analyser.getFloatTimeDomainData(buf);
        vadRef.current.processFrame(buf);
        if (now - lastUiUpdate >= 80) {
          lastUiUpdate = now;
          setVadSnapshot(vadRef.current.getSnapshot());
        }
        rafRef.current = requestAnimationFrame(tick);
      };

      rafRef.current = requestAnimationFrame(tick);
    } catch {
      stopMicTest();
      setMicError("تعذر تشغيل الميكروفون. تحقق من أذونات الصوت ثم أعد المحاولة.");
    }
  }, [stopMicTest]);

  const handleReinstall = () => {
    if (onReinstall) {
      onReinstall();
      return;
    }
    onRemoveModels();
    onDownload();
  };

  const meterPercent = vadSnapshot
    ? dbfsToMeterPercent(
        vadSnapshot.currentRms > 0
          ? 20 * Math.log10(Math.max(vadSnapshot.currentRms, 1e-7))
          : -60,
      )
    : 0;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden sm:max-w-lg" dir="rtl">
        <DialogHeader className="shrink-0">
          <DialogTitle>مركز نموذج التسميع وفحص الصوت</DialogTitle>
          <DialogDescription>
            نموذج TajweedFormer V4 — رواية حفص عن عاصم (العدّ الكوفي). يعمل محلياً
            بالكامل بعد تنزيله لمرة واحدة.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto py-2 pe-1 text-[0.9375rem] leading-[1.6]">
          <div className="rounded-md border border-border bg-secondary/40 p-3.5 space-y-2">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                {isReady ? (
                  <CheckCircle2Icon className="mt-0.5 size-4 shrink-0 text-primary" />
                ) : (
                  <DownloadIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                )}
                <div className="min-w-0 space-y-0.5">
                  <p className="font-medium text-foreground">
                    {isReady
                      ? "النموذج مثبّت وجاهز للعمل محلياً"
                      : "النموذج غير مثبّت بعد (~55.5 ميجابايت)"}
                  </p>
                  <p className="text-[0.8125rem] text-muted-foreground tabular-nums">
                    الإصدار:{" "}
                    {primaryModel
                      ? `${primaryModel.version}${primaryModel.build ? ` (${primaryModel.build})` : ""}`
                      : "TajweedFormer V4 — حفص"}
                    {storage && storage.totalModelBytes > 0
                      ? ` · الحجم: ${formatMegabytes(storage.totalModelBytes)}`
                      : ""}
                  </p>
                </div>
              </div>
              {isReady && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[0.75rem] font-medium text-primary">
                  <ShieldCheckIcon className="size-3.5" />
                  SHA-256 موثّق
                </span>
              )}
            </div>

            {isReady && calibrationSha256 && (
              <p
                dir="ltr"
                className="truncate text-start font-mono text-[0.75rem] text-muted-foreground [unicode-bidi:isolate]"
                title={calibrationSha256}
              >
                SHA-256: {calibrationSha256.slice(0, 16)}…
              </p>
            )}
          </div>

          {isDownloading && progress && (
            <div className="space-y-2 rounded-md border border-border p-3">
              <div className="flex items-center justify-between text-[0.8125rem] text-muted-foreground tabular-nums">
                <span>جارٍ تنزيل النموذج والتحقق من بصمته...</span>
                <span>{toArabicNumbers(progress.percent)}٪</span>
              </div>
              <div
                role="progressbar"
                aria-valuenow={progress.percent}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="تقدّم تنزيل نموذج التسميع"
                className="h-2 w-full overflow-hidden rounded-full bg-secondary"
              >
                <div
                  className="h-full bg-primary transition-[width] duration-150"
                  style={{ width: `${progress.percent}%` }}
                />
              </div>
              {progress.bytesTotal > 0 && (
                <p className="text-[0.8125rem] text-muted-foreground tabular-nums">
                  {formatMegabytes(progress.bytesDone)} /{" "}
                  {formatMegabytes(progress.bytesTotal)}
                </p>
              )}
            </div>
          )}

          <div className="space-y-2.5 rounded-md border border-border p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="font-medium text-foreground">اختبار الميكروفون المباشر</p>
                <p className="text-[0.8125rem] text-muted-foreground">
                  يتحقق من التقاط ١٦ كيلوهرتز أحادي ومستوى الضجيج المحيط
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant={micTesting ? "destructive" : "outline"}
                onClick={() => {
                  if (micTesting) {
                    stopMicTest();
                  } else {
                    void startMicTest();
                  }
                }}
              >
                {micTesting ? (
                  <>
                    <MicOffIcon className="size-4" />
                    إيقاف
                  </>
                ) : (
                  <>
                    <MicIcon className="size-4" />
                    اختبار الصوت
                  </>
                )}
              </Button>
            </div>

            {micTesting && (
              <div className="space-y-2 pt-1">
                <div
                  role="meter"
                  aria-label="مؤشر مستوى صوت الميكروفون"
                  aria-valuenow={meterPercent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="h-2.5 w-full overflow-hidden rounded-full bg-secondary"
                >
                  <div
                    className={`h-full transition-[width] duration-75 ${
                      vadSnapshot?.isSpeech ? "bg-emerald-500" : "bg-primary/60"
                    }`}
                    style={{ width: `${meterPercent}%` }}
                  />
                </div>

                {vadSnapshot && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[0.75rem] text-muted-foreground tabular-nums">
                    <span>
                      {vadSnapshot.phase === "calibrating_noise"
                        ? "جارٍ معايرة ضجيج الغرفة..."
                        : vadSnapshot.isSpeech
                          ? vadSnapshot.isUncertainSignal
                            ? "صوت منخفض مقارنة بالضجيج"
                            : "تم التقاط صوتك بوضوح"
                          : "في انتظار التلاوة..."}
                    </span>
                    <span>
                      {actualSampleRate
                        ? `${toArabicNumbers(Math.round(actualSampleRate / 1000))} ك.هرتز أحادي · `
                        : ""}
                      الضجيج {toArabicNumbers(Math.round(vadSnapshot.noiseFloorDbfs))} dBFS
                      {" · "}
                      SNR {toArabicNumbers(vadSnapshot.currentSnrDb.toFixed(1))} dB
                    </span>
                  </div>
                )}
              </div>
            )}

            {micError && (
              <p className="text-[0.8125rem] text-destructive" role="alert">
                {micError}
              </p>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-3 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-[0.8125rem]"
            >
              <AlertCircleIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
              <div className="space-y-1">
                <p className="font-medium text-foreground">{error.titleAr}</p>
                <p className="text-muted-foreground">{error.messageAr}</p>
              </div>
            </div>
          )}

          <p className="text-[0.75rem] text-muted-foreground">
            ملاحظة: التقييم الآلي وسيلة مساعدة للتدريب والمراجعة، ولا يغني عن العرض
            والتلقي على شيخ متقن.
          </p>
        </div>

        <DialogFooter className="shrink-0 flex-wrap gap-2 sm:justify-between">
          {isReady ? (
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onRemoveModels}
                disabled={isDownloading}
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              >
                <Trash2Icon className="size-4" />
                حذف النموذج
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleReinstall}
                disabled={isDownloading}
              >
                <RefreshCwIcon className="size-4" />
                إعادة التنزيل
              </Button>
            </div>
          ) : (
            <Button
              type="button"
              onClick={onDownload}
              disabled={isDownloading}
            >
              <DownloadIcon className="size-4" />
              {isDownloading ? "جارٍ التنزيل..." : "تنزيل النموذج (~55.5 ميجابايت)"}
            </Button>
          )}

          <Button
            type="button"
            variant="secondary"
            onClick={() => handleOpenChange(false)}
          >
            إغلاق
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
