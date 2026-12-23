import { useState } from "react";
import { DownloadIcon, Loader2Icon, UploadIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  exportBackupZip,
  restoreBackupZip,
  type BackupRestoreSummary,
} from "@/lib/ipc";

export interface BackupRestoreDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function BackupRestoreDialog({
  open,
  onOpenChange,
}: BackupRestoreDialogProps) {
  const [busy, setBusy] = useState<"export" | "restore" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [restored, setRestored] = useState<BackupRestoreSummary | null>(null);

  const handleExport = async () => {
    setBusy("export");
    setError(null);
    setMessage(null);
    try {
      const path = await exportBackupZip();
      if (path) {
        setMessage(`تم حفظ النسخة الاحتياطية: ${path}`);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "تعذر تصدير النسخة الاحتياطية.",
      );
    } finally {
      setBusy(null);
    }
  };

  const handleRestore = async () => {
    setBusy("restore");
    setError(null);
    setMessage(null);
    setRestored(null);
    try {
      const summary = await restoreBackupZip();
      if (summary) {
        setRestored(summary);
        setMessage(
          `تمت الاستعادة: ${summary.bookmarks} فاصل، ${summary.tasmeeSessions} جلسة تسميع، ${summary.weakSpots} موضع ضعف.`,
        );
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "تعذرت استعادة النسخة الاحتياطية.",
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir="rtl" className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>النسخ الاحتياطي والاستعادة</DialogTitle>
          <DialogDescription>
            تصدير نسخة ZIP تتضمن الفواصل وسجل التسميع والمواضع الضعيفة وتقدم
            القراءة وإعدادات التلاوة والموارد المنزلة، أو استعادتها من ملف.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-2">
          <Button
            type="button"
            variant="outline"
            className="h-11 justify-start gap-2"
            disabled={busy !== null}
            onClick={() => void handleExport()}
          >
            {busy === "export" ? (
              <Loader2Icon aria-hidden="true" className="size-4 animate-spin" />
            ) : (
              <DownloadIcon aria-hidden="true" className="size-4" />
            )}
            تصدير نسخة احتياطية (ZIP)
          </Button>
          <Button
            type="button"
            variant="outline"
            className="h-11 justify-start gap-2"
            disabled={busy !== null}
            onClick={() => void handleRestore()}
          >
            {busy === "restore" ? (
              <Loader2Icon aria-hidden="true" className="size-4 animate-spin" />
            ) : (
              <UploadIcon aria-hidden="true" className="size-4" />
            )}
            استعادة نسخة احتياطية (ZIP)
          </Button>
        </div>

        {message && (
          <p
            role="status"
            className="rounded-lg bg-primary/10 px-3 py-2 text-xs text-foreground"
          >
            {message}
          </p>
        )}
        {error && (
          <p
            role="alert"
            className="rounded-lg bg-destructive/15 px-3 py-2 text-xs text-destructive"
          >
            {error}
          </p>
        )}
        {restored && (
          <Button
            type="button"
            onClick={() => window.location.reload()}
            className="gap-2"
          >
            إعادة تحميل التطبيق لتطبيق التغييرات
          </Button>
        )}

        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            disabled={busy !== null}
            onClick={() => onOpenChange(false)}
          >
            إغلاق
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
