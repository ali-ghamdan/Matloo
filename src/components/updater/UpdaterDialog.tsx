import { useCallback, useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { isTauri } from "@tauri-apps/api/core";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { RefreshCwIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export interface UpdaterDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type UpdateState =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "up_to_date" }
  | { status: "available"; update: Update }
  | {
      status: "downloading";
      version: string;
      downloadedBytes: number;
      totalBytes: number | null;
    }
  | { status: "installing"; version: string }
  | { status: "installed"; version: string }
  | { status: "error"; message: string };

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function errorMessage(err: unknown, fallback: string): string {
  if (typeof err === "string" && err.trim().length > 0) return err;
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  return fallback;
}

export function UpdaterDialog({ open, onOpenChange }: UpdaterDialogProps) {
  const [currentVersion, setCurrentVersion] = useState<string>("");
  const [state, setState] = useState<UpdateState>({ status: "idle" });

  useEffect(() => {
    if (!open || !isTauri()) return;
    let active = true;
    getVersion()
      .then((version) => {
        if (active) setCurrentVersion(version);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [open]);

  const handleCheck = useCallback(async () => {
    if (!isTauri()) {
      setState({
        status: "error",
        message: "التحقق من التحديثات متاح في تطبيق سطح المكتب فقط.",
      });
      return;
    }

    setState({ status: "checking" });
    try {
      const update = await check();
      if (update) {
        setState({ status: "available", update });
      } else {
        setState({ status: "up_to_date" });
      }
    } catch (err) {
      const message = errorMessage(err, "تعذر التحقق من التحديثات.");
      setState({ status: "error", message });
    }
  }, []);

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen) {
        setState({ status: "idle" });
      }
      onOpenChange(nextOpen);
    },
    [onOpenChange],
  );

  useEffect(() => {
    if (!open) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (active) {
        void handleCheck();
      }
    });
    return () => {
      active = false;
    };
  }, [open, handleCheck]);

  const handleInstall = async (update: Update) => {
    let downloadedBytes = 0;
    let totalBytes: number | null = null;
    setState({
      status: "downloading",
      version: update.version,
      downloadedBytes: 0,
      totalBytes: null,
    });

    try {
      await update.downloadAndInstall((event) => {
        switch (event.event) {
          case "Started":
            totalBytes = event.data.contentLength ?? null;
            setState({
              status: "downloading",
              version: update.version,
              downloadedBytes,
              totalBytes,
            });
            break;
          case "Progress":
            downloadedBytes += event.data.chunkLength;
            setState({
              status: "downloading",
              version: update.version,
              downloadedBytes,
              totalBytes,
            });
            break;
          case "Finished":
            setState({
              status: "installing",
              version: update.version,
            });
            break;
        }
      });
      setState({ status: "installed", version: update.version });
    } catch (err) {
      const message = errorMessage(err, "تعذر تنزيل التحديث وتثبيته.");
      setState({ status: "error", message });
    }
  };

  const handleRelaunch = async () => {
    try {
      await relaunch();
    } catch (err) {
      const message = errorMessage(err, "يرجى إعادة تشغيل التطبيق يدوياً.");
      setState({ status: "error", message });
    }
  };

  const progressPercent =
    state.status === "downloading" && state.totalBytes && state.totalBytes > 0
      ? Math.min(100, Math.round((state.downloadedBytes / state.totalBytes) * 100))
      : null;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent dir="rtl" className="sm:max-w-md text-start">
        <DialogHeader className="text-start">
          <DialogTitle>تحديثات متلو</DialogTitle>
          <DialogDescription>
            {currentVersion
              ? `الإصدار الحالي: v${currentVersion}`
              : "التحقق من توفر إصدار أحدث للتطبيق."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-2 text-sm">
          {state.status === "checking" && (
            <div className="flex items-center gap-2 text-muted-foreground">
              <RefreshCwIcon className="size-4 animate-spin" />
              <span>جارٍ التحقق من التحديثات...</span>
            </div>
          )}

          {state.status === "up_to_date" && (
            <p className="text-foreground">أنت تستخدم أحدث إصدار من متلو.</p>
          )}

          {state.status === "available" && (
            <div className="space-y-2">
              <p className="font-medium text-foreground">
                يتوفر إصدار جديد: <span dir="ltr">v{state.update.version}</span>
              </p>
              {state.update.body && (
                <div className="max-h-40 overflow-y-auto rounded-md border border-border bg-muted/40 p-3 text-xs whitespace-pre-wrap text-muted-foreground">
                  {state.update.body}
                </div>
              )}
            </div>
          )}

          {state.status === "downloading" && (
            <div className="space-y-2">
              <p className="text-foreground">
                جارٍ تنزيل التحديث{" "}
                <span dir="ltr">v{state.version}</span>...
              </p>
              <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full bg-primary transition-all"
                  style={{ width: `${progressPercent ?? 100}%` }}
                />
              </div>
              <p dir="ltr" className="text-xs text-muted-foreground text-end">
                {formatBytes(state.downloadedBytes)}
                {state.totalBytes ? ` / ${formatBytes(state.totalBytes)}` : ""}
                {progressPercent !== null ? ` (${progressPercent}%)` : ""}
              </p>
            </div>
          )}

          {state.status === "installing" && (
            <div className="flex items-center gap-2 text-muted-foreground">
              <RefreshCwIcon className="size-4 animate-spin" />
              <span>
                جارٍ تثبيت التحديث <span dir="ltr">v{state.version}</span>...
              </span>
            </div>
          )}

          {state.status === "installed" && (
            <p className="text-foreground">
              تم تثبيت الإصدار <span dir="ltr">v{state.version}</span> بنجاح. أعد
              تشغيل التطبيق لتطبيق التحديث.
            </p>
          )}

          {state.status === "error" && (
            <p className="text-destructive">{state.message}</p>
          )}
        </div>

        <DialogFooter className="gap-2 sm:justify-start">
          {state.status === "available" && (
            <Button
              type="button"
              onClick={() => void handleInstall(state.update)}
            >
              تنزيل وتثبيت
            </Button>
          )}

          {state.status === "installed" && (
            <Button type="button" onClick={() => void handleRelaunch()}>
              إعادة التشغيل الآن
            </Button>
          )}

          {(state.status === "up_to_date" || state.status === "error") && (
            <Button
              type="button"
              variant="secondary"
              onClick={() => void handleCheck()}
            >
              إعادة التحقق
            </Button>
          )}

          <Button
            type="button"
            variant="ghost"
            onClick={() => handleOpenChange(false)}
            disabled={state.status === "downloading" || state.status === "installing"}
          >
            إغلاق
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
