import { BookOpenTextIcon, RefreshCwIcon } from "lucide-react";
import type { Update } from "@tauri-apps/plugin-updater";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { UpdateState } from "@/hooks/useAppUpdater";

export interface AboutDialogProps {
  open: boolean;
  currentVersion: string;
  updateState: UpdateState;
  onOpenChange: (open: boolean) => void;
  onCheckUpdates: () => void;
  onInstallUpdate: (update: Update) => void;
  onRelaunch: () => void;
  onOpenBackupRestore?: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function AboutDialog({
  open,
  currentVersion,
  updateState,
  onOpenChange,
  onCheckUpdates,
  onInstallUpdate,
  onRelaunch,
  onOpenBackupRestore,
}: AboutDialogProps) {
  const isBusy =
    updateState.status === "checking" ||
    updateState.status === "downloading" ||
    updateState.status === "installing";

  const progressPercent =
    updateState.status === "downloading" &&
    updateState.totalBytes &&
    updateState.totalBytes > 0
      ? Math.min(
          100,
          Math.round(
            (updateState.downloadedBytes / updateState.totalBytes) * 100,
          ),
        )
      : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir="rtl" className="sm:max-w-md text-start">
        <DialogHeader className="text-start">
          <div className="flex items-center gap-2.5">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
              <BookOpenTextIcon className="size-4.5" aria-hidden="true" />
            </span>
            <div className="flex flex-col gap-0.5">
              <DialogTitle>حول متلو</DialogTitle>
              <DialogDescription className="tabular-nums">
                {currentVersion ? (
                  <>
                    الإصدار{" "}
                    <span dir="ltr" className="[unicode-bidi:isolate]">
                      v{currentVersion}
                    </span>
                  </>
                ) : (
                  "تطبيق مصحف رقمي لسطح المكتب"
                )}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="flex flex-col gap-3 py-1 text-sm">
          <p className="text-[0.875rem] leading-[1.6] text-muted-foreground">
            مصحف رقمي متجهي عالي الدقة يعمل دون اتصال، مع فواصل قرآنية،
            وتفاسير محلية، وتسميع ذكي على الجهاز.
          </p>

          {onOpenBackupRestore && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card/70 p-3">
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="text-[0.875rem] font-medium text-foreground">
                  النسخ الاحتياطي والاستعادة
                </span>
                <span className="text-xs text-muted-foreground">
                  الفواصل والتسميع وتقدم القراءة والتنزيلات المحلية في ملف ZIP.
                </span>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={onOpenBackupRestore}
                className="shrink-0"
              >
                إدارة
              </Button>
            </div>
          )}

          <p className="text-xs text-muted-foreground">
            وقف لله تعالى بموجب رخصة «وقف» العامة (الإصدار ٢٫٠).
          </p>

          <div className="flex flex-col gap-2.5 rounded-lg border border-border bg-card/70 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[0.875rem] font-medium text-foreground">
                تحديثات التطبيق
              </span>

              {(updateState.status === "idle" ||
                updateState.status === "up_to_date" ||
                updateState.status === "error") && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={onCheckUpdates}
                >
                  <RefreshCwIcon className="size-3.5" aria-hidden="true" />
                  التحقق من التحديثات
                </Button>
              )}
            </div>

            {updateState.status === "idle" && (
              <p className="text-xs text-muted-foreground">
                التحقق من التحديثات يدوي فقط ولا يتم تلقائياً عند تشغيل التطبيق.
              </p>
            )}

            {updateState.status === "checking" && (
              <div
                className="flex items-center gap-2 text-xs text-muted-foreground"
                role="status"
                aria-live="polite"
              >
                <RefreshCwIcon
                  className="size-3.5 animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
                <span>جارٍ التحقق من التحديثات...</span>
              </div>
            )}

            {updateState.status === "up_to_date" && (
              <p className="text-xs text-foreground">
                أنت تستخدم أحدث إصدار من متلو.
              </p>
            )}

            {updateState.status === "available" && (
              <div className="flex flex-col gap-2">
                <p className="text-xs font-medium text-primary">
                  يتوفر إصدار جديد:{" "}
                  <span dir="ltr" className="[unicode-bidi:isolate]">
                    v{updateState.update.version}
                  </span>
                </p>
                {updateState.update.body && (
                  <div className="max-h-36 overflow-y-auto overscroll-contain rounded-md border border-border bg-muted/40 p-2.5 text-xs whitespace-pre-wrap text-muted-foreground">
                    {updateState.update.body}
                  </div>
                )}
              </div>
            )}

            {updateState.status === "downloading" && (
              <div className="flex flex-col gap-1.5">
                <p className="text-xs text-foreground">
                  جارٍ تنزيل التحديث{" "}
                  <span dir="ltr" className="[unicode-bidi:isolate]">
                    v{updateState.version}
                  </span>
                  ...
                </p>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full bg-primary transition-[width] duration-150 motion-reduce:transition-none"
                    style={{ width: `${progressPercent ?? 100}%` }}
                  />
                </div>
                <p
                  dir="ltr"
                  className="text-end text-xs tabular-nums text-muted-foreground"
                >
                  {formatBytes(updateState.downloadedBytes)}
                  {updateState.totalBytes
                    ? ` / ${formatBytes(updateState.totalBytes)}`
                    : ""}
                  {progressPercent !== null ? ` (${progressPercent}%)` : ""}
                </p>
              </div>
            )}

            {updateState.status === "installing" && (
              <div
                className="flex items-center gap-2 text-xs text-muted-foreground"
                role="status"
                aria-live="polite"
              >
                <RefreshCwIcon
                  className="size-3.5 animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
                <span>
                  جارٍ تثبيت التحديث{" "}
                  <span dir="ltr" className="[unicode-bidi:isolate]">
                    v{updateState.version}
                  </span>
                  ...
                </span>
              </div>
            )}

            {updateState.status === "installed" && (
              <p className="text-xs text-foreground">
                تم تثبيت الإصدار{" "}
                <span dir="ltr" className="[unicode-bidi:isolate]">
                  v{updateState.version}
                </span>{" "}
                بنجاح. أعد تشغيل التطبيق لتطبيق التحديث.
              </p>
            )}

            {updateState.status === "error" && (
              <p role="alert" className="text-xs text-destructive">
                {updateState.message}
              </p>
            )}
          </div>
        </div>

        <DialogFooter className="gap-2 sm:justify-start">
          {updateState.status === "available" && (
            <Button
              type="button"
              onClick={() => onInstallUpdate(updateState.update)}
            >
              تنزيل وتثبيت
            </Button>
          )}

          {updateState.status === "installed" && (
            <Button type="button" onClick={onRelaunch}>
              إعادة التشغيل الآن
            </Button>
          )}

          <Button
            type="button"
            variant="ghost"
            onClick={() => onOpenChange(false)}
            disabled={isBusy}
          >
            إغلاق
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
