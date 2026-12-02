import { DownloadIcon, Trash2Icon, CheckCircle2Icon, AlertCircleIcon } from "lucide-react";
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
  onOpenChange: (open: boolean) => void;
  onDownload: () => void;
  onRemoveModels: () => void;
}

function formatMegabytes(bytes: number): string {
  return `${toArabicNumbers((bytes / (1024 * 1024)).toFixed(1))} ميجابايت`;
}

export function TasmeeModelDialog({
  open,
  status,
  progress,
  storage,
  error,
  onOpenChange,
  onDownload,
  onRemoveModels,
}: TasmeeModelDialogProps) {
  const isDownloading = status === "downloading";
  const isReady = status === "ready" || Boolean(storage?.hasCachedModel);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" dir="rtl">
        <DialogHeader>
          <DialogTitle>نموذج التسميع الذكي (TajweedFormer v4)</DialogTitle>
          <DialogDescription>
            يُنزّل النموذج مرة واحدة (~55.5 ميجابايت) ويُحفظ محلياً ليعمل التسميع
            دون إنترنت.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2 text-[0.9375rem] leading-[1.6]">
          {isReady && (
            <div className="flex items-start gap-3 rounded-md border border-border bg-secondary/40 p-3">
              <CheckCircle2Icon className="mt-0.5 size-4 shrink-0 text-primary" />
              <div className="min-w-0 space-y-1">
                <p className="font-medium text-foreground">النموذج جاهز للعمل محلياً</p>
                {storage && (
                  <p className="text-[0.8125rem] text-muted-foreground tabular-nums">
                    المساحة المستخدمة: {formatMegabytes(storage.totalModelBytes)}
                  </p>
                )}
              </div>
            </div>
          )}

          {isDownloading && progress && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[0.8125rem] text-muted-foreground tabular-nums">
                <span>جارٍ تنزيل النموذج والتحقق منه...</span>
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
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          {isReady ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onRemoveModels}
              disabled={isDownloading}
              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2Icon className="size-4" />
              حذف النموذج المحلي
            </Button>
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
            onClick={() => onOpenChange(false)}
          >
            إغلاق
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
