import { useEffect, useMemo, useRef, useState } from "react";
import {
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  ImageIcon,
  Loader2Icon,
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type { SelectedAyah } from "@/hooks/useAyahSelection";
import {
  buildImageFilename,
  copyCanvasPngToClipboard,
  DEFAULT_QURAN_IMAGE_OPTIONS,
  downloadCanvasImage,
  formatAyahRangeTitle,
  QURAN_IMAGE_THEME_PRESETS,
  renderAyahRangeToCanvas,
  type QuranImageExportOptions,
  type QuranImageFormat,
} from "@/lib/quran-image-export";
import { cn } from "@/lib/utils";

export interface CopyAsImageDialogProps {
  ayahs: readonly SelectedAyah[] | null;
  onClose: () => void;
}

interface PreviewRenderState {
  key: string | null;
  url: string | null;
  error: string | null;
}

export function CopyAsImageDialog({ ayahs, onClose }: CopyAsImageDialogProps) {
  const open = ayahs !== null && ayahs.length > 0;
  const [options, setOptions] = useState<QuranImageExportOptions>(
    DEFAULT_QURAN_IMAGE_OPTIONS,
  );
  const [saveFormat, setSaveFormat] = useState<QuranImageFormat>("image/png");
  const [renderState, setRenderState] = useState<PreviewRenderState>({
    key: null,
    url: null,
    error: null,
  });
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);
  const [isBusyAction, setIsBusyAction] = useState(false);
  const renderedCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const rangeTitle = useMemo(
    () => (ayahs ? formatAyahRangeTitle(ayahs) : ""),
    [ayahs],
  );

  const activeRenderKey = useMemo(() => {
    if (!open || !ayahs) {
      return null;
    }
    const ayahSignature = ayahs
      .map((a) => `${a.surah}:${a.ayah}:${a.page}`)
      .join(",");
    return `${ayahSignature}|${JSON.stringify(options)}`;
  }, [open, ayahs, options]);

  useEffect(() => {
    if (!open || !ayahs || !activeRenderKey) {
      renderedCanvasRef.current = null;
      return;
    }

    let cancelled = false;

    const timerId = window.setTimeout(() => {
      renderAyahRangeToCanvas(ayahs, options)
        .then((canvas) => {
          if (cancelled) return;
          renderedCanvasRef.current = canvas;
          setRenderState({
            key: activeRenderKey,
            url: canvas.toDataURL("image/png"),
            error: null,
          });
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          renderedCanvasRef.current = null;
          setRenderState({
            key: activeRenderKey,
            url: null,
            error:
              err instanceof Error ? err.message : "تعذّر إنشاء معاينة الصورة.",
          });
        });
    }, 120);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
    };
  }, [open, ayahs, options, activeRenderKey]);

  const isRendering =
    open && activeRenderKey !== null && renderState.key !== activeRenderKey;
  const previewUrl = open ? renderState.url : null;
  const displayedError =
    actionError ??
    (open && renderState.key === activeRenderKey ? renderState.error : null);

  const updateOptions = (
    updater: (prev: QuranImageExportOptions) => QuranImageExportOptions,
  ) => {
    setActionError(null);
    setActionFeedback(null);
    setOptions(updater);
  };

  const handleDialogClose = () => {
    setActionError(null);
    setActionFeedback(null);
    onClose();
  };

  const handleCopy = async () => {
    const canvas = renderedCanvasRef.current;
    if (!canvas) return;
    setIsBusyAction(true);
    setActionError(null);
    setActionFeedback(null);
    try {
      await copyCanvasPngToClipboard(canvas);
      setActionFeedback("تم نسخ الصورة إلى الحافظة");
    } catch (err: unknown) {
      setActionError(
        err instanceof Error ? err.message : "تعذّر نسخ الصورة إلى الحافظة.",
      );
    } finally {
      setIsBusyAction(false);
    }
  };

  const handleSave = async () => {
    const canvas = renderedCanvasRef.current;
    if (!canvas || !ayahs) return;
    setIsBusyAction(true);
    setActionError(null);
    setActionFeedback(null);
    try {
      const filename = buildImageFilename(ayahs, saveFormat);
      await downloadCanvasImage(canvas, filename, saveFormat);
      setActionFeedback("تم حفظ الصورة بنجاح");
    } catch (err: unknown) {
      setActionError(
        err instanceof Error ? err.message : "تعذّر حفظ الصورة.",
      );
    } finally {
      setIsBusyAction(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => !nextOpen && handleDialogClose()}
    >
      <DialogContent className="sm:max-w-2xl" dir="rtl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ImageIcon className="size-4 text-primary" aria-hidden="true" />
            <span>نسخ الآيات كصورة</span>
          </DialogTitle>
          <DialogDescription>
            {rangeTitle || "تخصيص صورة الآيات المحددة وحفظها أو نسخها محلياً دون إنترنت."}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 sm:grid-cols-[1.2fr_1fr]">
          {/* Live Preview */}
          <div className="flex flex-col gap-2">
            <div className="relative flex min-h-64 max-h-96 items-center justify-center overflow-auto rounded-lg border border-border bg-muted/30 p-3">
              {previewUrl ? (
                <img
                  src={previewUrl}
                  alt={rangeTitle || "معاينة صورة الآيات"}
                  className="max-h-88 w-auto max-w-full rounded-md object-contain shadow-md"
                />
              ) : (
                <span className="text-[0.8125rem] text-muted-foreground">
                  {isRendering ? "جارٍ تجهيز الصورة..." : "لا توجد معاينة"}
                </span>
              )}

              {isRendering && previewUrl && (
                <div className="absolute inset-0 flex items-center justify-center rounded-lg bg-background/50 backdrop-blur-[1px]">
                  <Loader2Icon
                    className="size-5 animate-spin text-primary"
                    aria-label="جارٍ التحديث"
                  />
                </div>
              )}
            </div>

            {displayedError && (
              <p
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-1.5 text-[0.8125rem] text-destructive"
              >
                {displayedError}
              </p>
            )}

            {actionFeedback && (
              <p
                role="status"
                aria-live="polite"
                className="flex items-center gap-1.5 rounded-md border border-primary/30 bg-primary/10 px-3 py-1.5 text-[0.8125rem] text-primary"
              >
                <CheckIcon className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{actionFeedback}</span>
              </p>
            )}
          </div>

          {/* Customization Controls */}
          <div className="flex flex-col gap-4 text-[0.8125rem]">
            <div className="flex flex-col gap-2">
              <Label>الألوان الجاهزة</Label>
              <div className="grid grid-cols-3 gap-1.5">
                {QURAN_IMAGE_THEME_PRESETS.map((preset) => {
                  const isSelected =
                    options.backgroundColor.toLowerCase() ===
                      preset.backgroundColor.toLowerCase() &&
                    options.accentColor.toLowerCase() ===
                      preset.accentColor.toLowerCase();
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() =>
                        updateOptions((prev) => ({
                          ...prev,
                          backgroundColor: preset.backgroundColor,
                          accentColor: preset.accentColor,
                        }))
                      }
                      className={cn(
                        "flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1.5 text-start transition-colors",
                        isSelected
                          ? "border-primary bg-primary/10 text-foreground"
                          : "border-border bg-secondary/20 text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                      )}
                    >
                      <span
                        className="size-3.5 shrink-0 rounded-full border border-border/70"
                        style={{
                          backgroundColor: preset.backgroundColor,
                          boxShadow: `inset 0 0 0 2px ${preset.accentColor}`,
                        }}
                        aria-hidden="true"
                      />
                      <span className="truncate text-[0.75rem]">
                        {preset.nameAr}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="quran-img-bg">لون الخلفية</Label>
                <div className="flex items-center gap-1.5">
                  <Input
                    id="quran-img-bg"
                    type="color"
                    value={options.backgroundColor}
                    onChange={(e) =>
                      updateOptions((prev) => ({
                        ...prev,
                        backgroundColor: e.target.value,
                      }))
                    }
                    className="h-8 w-10 cursor-pointer p-1"
                  />
                  <span
                    dir="ltr"
                    className="font-mono text-[0.75rem] text-muted-foreground [unicode-bidi:isolate]"
                  >
                    {options.backgroundColor.toUpperCase()}
                  </span>
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="quran-img-accent">اللون الزخرفي</Label>
                <div className="flex items-center gap-1.5">
                  <Input
                    id="quran-img-accent"
                    type="color"
                    value={options.accentColor}
                    onChange={(e) =>
                      updateOptions((prev) => ({
                        ...prev,
                        accentColor: e.target.value,
                      }))
                    }
                    className="h-8 w-10 cursor-pointer p-1"
                  />
                  <span
                    dir="ltr"
                    className="font-mono text-[0.75rem] text-muted-foreground [unicode-bidi:isolate]"
                  >
                    {options.accentColor.toUpperCase()}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <Label>عرض الصورة</Label>
              <RadioGroup
                value={String(options.width)}
                onValueChange={(value) => {
                  const parsed = Number(value) as 1080 | 1440 | 1920;
                  updateOptions((prev) => ({ ...prev, width: parsed }));
                }}
                className="grid grid-cols-3 gap-1.5"
              >
                {([1080, 1440, 1920] as const).map((w) => (
                  <label
                    key={w}
                    className="flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-secondary/20 px-2.5 py-1.5"
                  >
                    <RadioGroupItem value={String(w)} />
                    <span dir="ltr" className="tabular-nums [unicode-bidi:isolate]">
                      {w}px
                    </span>
                  </label>
                ))}
              </RadioGroup>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="flex cursor-pointer items-center justify-between rounded-md border border-border bg-secondary/20 px-2.5 py-1.5">
                <span>إظهار عنوان السورة والآيات</span>
                <input
                  type="checkbox"
                  checked={options.showHeader}
                  onChange={(e) =>
                    updateOptions((prev) => ({
                      ...prev,
                      showHeader: e.target.checked,
                    }))
                  }
                  className="size-4 accent-primary"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between rounded-md border border-border bg-secondary/20 px-2.5 py-1.5">
                <span>إظهار الإطار الزخرفي</span>
                <input
                  type="checkbox"
                  checked={options.showFrame}
                  onChange={(e) =>
                    updateOptions((prev) => ({
                      ...prev,
                      showFrame: e.target.checked,
                    }))
                  }
                  className="size-4 accent-primary"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between rounded-md border border-border bg-secondary/20 px-2.5 py-1.5">
                <span>إظهار رقم الصفحة</span>
                <input
                  type="checkbox"
                  checked={options.showPageNumber}
                  onChange={(e) =>
                    updateOptions((prev) => ({
                      ...prev,
                      showPageNumber: e.target.checked,
                    }))
                  }
                  className="size-4 accent-primary"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between rounded-md border border-border bg-secondary/20 px-2.5 py-1.5">
                <span>توسيط الأسطر</span>
                <input
                  type="checkbox"
                  checked={options.centerVerses}
                  onChange={(e) =>
                    updateOptions((prev) => ({
                      ...prev,
                      centerVerses: e.target.checked,
                    }))
                  }
                  className="size-4 accent-primary"
                />
              </label>
            </div>

            <div className="flex flex-col gap-2">
              <Label>صيغة الحفظ</Label>
              <RadioGroup
                value={saveFormat}
                onValueChange={(value) =>
                  setSaveFormat(value as QuranImageFormat)
                }
                className="grid grid-cols-2 gap-1.5"
              >
                <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-secondary/20 px-2.5 py-1.5">
                  <RadioGroupItem value="image/png" />
                  <span dir="ltr" className="[unicode-bidi:isolate]">
                    PNG
                  </span>
                </label>
                <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-secondary/20 px-2.5 py-1.5">
                  <RadioGroupItem value="image/webp" />
                  <span dir="ltr" className="[unicode-bidi:isolate]">
                    WebP
                  </span>
                </label>
              </RadioGroup>
            </div>
          </div>
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          <Button type="button" variant="secondary" onClick={handleDialogClose}>
            إغلاق
          </Button>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={isRendering || isBusyAction || !previewUrl}
              onClick={() => void handleSave()}
            >
              <DownloadIcon data-icon="inline-start" />
              حفظ الصورة
            </Button>
            <Button
              type="button"
              disabled={isRendering || isBusyAction || !previewUrl}
              onClick={() => void handleCopy()}
            >
              <CopyIcon data-icon="inline-start" />
              نسخ الصورة
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
