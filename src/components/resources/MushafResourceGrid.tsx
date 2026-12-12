import { useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import {
  ArrowDownToLineIcon,
  BookOpenIcon,
  CheckCircle2Icon,
  Loader2Icon,
  PauseIcon,
  PlayIcon,
  RefreshCwIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import hafsPreviewImg from "@/assets/previews/hafs_preview.webp";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { ScrollArea } from "@/components/ui/scroll-area";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import {
  cacheResourcePreview,
  readCachedResourcePreview,
  type ResourceDownloadProgress,
  type ResourceStatusDto,
} from "@/lib/ipc";
import { cn } from "@/lib/utils";

export interface MushafResourceGridProps {
  items: readonly ResourceStatusDto[];
  isLoading: boolean;
  isOffline: boolean;
  activeMushafId: string;
  activeDownloads: Readonly<Record<string, ResourceDownloadProgress>>;
  pausedKeys: Readonly<Record<string, boolean>>;
  busyKey: string | null;
  onDownload: (item: ResourceStatusDto) => void;
  onPause: (item: ResourceStatusDto) => void;
  onCancel: (item: ResourceStatusDto) => void;
  onDelete: (item: ResourceStatusDto) => void;
  onActivateMushaf: (mushafId: string) => Promise<void>;
  formatBytesAr: (bytes: number) => string;
}

function resourceKey(type: string, id: string): string {
  return `${type}/${id}`;
}

function MushafPreviewImage({
  id,
  name,
  previewUrl,
  isOffline,
  isBundledHafs,
}: {
  id: string;
  name: string;
  previewUrl: string | null;
  isOffline: boolean;
  isBundledHafs: boolean;
}) {
  const previewKey = `${id}:${previewUrl ?? ""}`;
  const [loaded, setLoaded] = useState<{ key: string; url: string } | null>(
    null,
  );
  const src = isBundledHafs
    ? hafsPreviewImg
    : loaded?.key === previewKey
      ? loaded.url
      : null;

  useEffect(() => {
    if (isBundledHafs) {
      return;
    }

    let cancelled = false;

    if (!isTauri()) {
      // Outside Tauri, non-Hafs preview URLs are not cached locally; render fallback icon.
      return;
    }

    const loadPreview = async () => {
      try {
        const cached = await readCachedResourcePreview("mushaf", id);
        if (cancelled) return;
        if (cached) {
          setLoaded({ key: previewKey, url: cached });
          return;
        }
        if (previewUrl && !isOffline) {
          const downloaded = await cacheResourcePreview("mushaf", id, previewUrl);
          if (!cancelled) {
            setLoaded({ key: previewKey, url: downloaded });
          }
        }
      } catch {
        if (!cancelled && previewUrl && !isOffline) {
          setLoaded({ key: previewKey, url: previewUrl });
        }
      }
    };

    void loadPreview();
    return () => {
      cancelled = true;
    };
  }, [id, isBundledHafs, isOffline, previewKey, previewUrl]);

  if (!src) {
    return (
      <div
        aria-hidden="true"
        className="flex aspect-[16/10] w-full items-center justify-center rounded-md bg-secondary/40 text-muted-foreground outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
      >
        <BookOpenIcon className="size-8 opacity-40" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={`معاينة ${name}`}
      loading="lazy"
      className="aspect-[16/10] w-full rounded-md bg-mushaf-page object-cover outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
    />
  );
}

export function MushafResourceGrid({
  items,
  isLoading,
  isOffline,
  activeMushafId,
  activeDownloads,
  pausedKeys,
  busyKey,
  onDownload,
  onPause,
  onCancel,
  onDelete,
  onActivateMushaf,
  formatBytesAr,
}: MushafResourceGridProps) {
  const [confirmDeleteItem, setConfirmDeleteItem] =
    useState<ResourceStatusDto | null>(null);

  const nonHafsItems = items.filter((item) => item.id !== "hafs");
  const isHafsActive = activeMushafId === "hafs";

  if (isLoading && nonHafsItems.length === 0) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex flex-1 items-center justify-center gap-2 text-[0.8125rem] text-muted-foreground"
      >
        <Loader2Icon className="size-4 animate-spin" />
        <span>جارٍ تحميل قائمة المصاحف...</span>
      </div>
    );
  }

  return (
    <>
      <ScrollArea className="min-h-0 flex-1 overscroll-contain">
        <div className="grid grid-cols-1 gap-3 pb-2 pe-2 md:grid-cols-2 lg:grid-cols-3">
          {/* Bundled Hafs Card — Always First, No Delete Trash Icon */}
          <article className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-card/75 p-3 transition-[border-color,background-color] duration-150 ease-out">
            <div className="relative">
              <MushafPreviewImage
                id="hafs"
                name="حفص عن عاصم"
                previewUrl={null}
                isOffline={isOffline}
                isBundledHafs
              />
              {isHafsActive && (
                <span className="absolute start-2 top-2 inline-flex items-center gap-1 rounded-md bg-background/90 px-2 py-0.5 text-[0.75rem] font-medium text-primary backdrop-blur-xs">
                  <CheckCircle2Icon className="size-3" />
                  مفعّل
                </span>
              )}
            </div>

            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <h3 className="text-[0.9375rem] font-semibold leading-[1.35] text-foreground">
                حفص عن عاصم
              </h3>
              <p className="line-clamp-2 text-[0.8125rem] leading-[1.5] text-muted-foreground">
                المصحف الافتراضي المدمج في التطبيق بالرسم العثماني.
              </p>
              <p className="mt-auto pt-1 text-[0.75rem] tabular-nums text-muted-foreground">
                مدمج · ٢٦ م.ب
              </p>
            </div>

            <Button
              type="button"
              variant={isHafsActive ? "secondary" : "default"}
              size="sm"
              className="w-full transition-transform duration-150 ease-out active:not-disabled:scale-[0.96]"
              disabled={isHafsActive}
              onClick={() => void onActivateMushaf("hafs")}
            >
              {isHafsActive ? "مفعّل حالياً" : "تفعيل"}
            </Button>
          </article>

          {/* Downloadable / Installed Non-Hafs Mushafs */}
          {nonHafsItems.map((item) => {
            const key = resourceKey(item.type, item.id);
            const progress = activeDownloads[key];
            const isDownloading = Boolean(progress);
            const isPaused = Boolean(pausedKeys[key]);
            const isBusy = busyKey === key;
            const isActiveMushaf = activeMushafId === item.id;
            const isVerifiedOrUpdatable =
              item.status === "verified" || item.status === "update_available";

            const previewUrl =
              typeof item.metadata?.preview_url === "string" &&
              item.metadata.preview_url.trim().length > 0
                ? item.metadata.preview_url.trim()
                : null;

            const upgradeMessage =
              item.status === "update_available"
                ? item.upgradeNote ||
                  (!item.hasTajweedSidecars
                    ? "يتوفر تحديث يتضمن بيانات التجويد الملوّن"
                    : null)
                : null;

            const percent =
              progress && progress.totalBytes > 0
                ? Math.min(
                    100,
                    Math.round(
                      (progress.bytesDownloaded / progress.totalBytes) * 100,
                    ),
                  )
                : 0;

            return (
              <article
                key={key}
                className={cn(
                  "flex min-w-0 flex-col gap-3 rounded-lg border bg-card/75 p-3 transition-[border-color,background-color] duration-150 ease-out",
                  isActiveMushaf ? "border-primary/60" : "border-border",
                )}
              >
                <div className="relative">
                  <MushafPreviewImage
                    id={item.id}
                    name={item.name}
                    previewUrl={previewUrl}
                    isOffline={isOffline}
                    isBundledHafs={false}
                  />

                  {isActiveMushaf && (
                    <span className="absolute start-2 top-2 inline-flex items-center gap-1 rounded-md bg-background/90 px-2 py-0.5 text-[0.75rem] font-medium text-primary backdrop-blur-xs">
                      <CheckCircle2Icon className="size-3" />
                      مفعّل
                    </span>
                  )}

                  {/* Top-End Action Cluster (Download / Update / Pause / Cancel / Trash) */}
                  <div className="absolute end-2 top-2 flex items-center gap-1 rounded-md bg-background/85 p-1 backdrop-blur-xs">
                    {isDownloading ? (
                      <>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          onClick={() => onPause(item)}
                          aria-label={`إيقاف تنزيل ${item.name} مؤقتاً`}
                        >
                          <PauseIcon className="size-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          onClick={() => onCancel(item)}
                          aria-label={`إلغاء تنزيل ${item.name}`}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <XIcon className="size-3.5" />
                        </Button>
                      </>
                    ) : item.status === "verified" ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        disabled={isBusy}
                        onClick={() => setConfirmDeleteItem(item)}
                        aria-label={`حذف ${item.name}`}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <Trash2Icon className="size-3.5" />
                      </Button>
                    ) : item.status === "update_available" ? (
                      <>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          disabled={isBusy || isOffline}
                          onClick={() => onDownload(item)}
                          aria-label={`تحديث ${item.name}`}
                          className="text-amber-400 hover:text-amber-300"
                        >
                          <RefreshCwIcon className="size-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          disabled={isBusy}
                          onClick={() => setConfirmDeleteItem(item)}
                          aria-label={`حذف ${item.name}`}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <Trash2Icon className="size-3.5" />
                        </Button>
                      </>
                    ) : item.status === "incomplete" || isPaused ? (
                      <>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          disabled={isBusy || isOffline}
                          onClick={() => onDownload(item)}
                          aria-label={`استئناف تنزيل ${item.name}`}
                          className="text-primary hover:text-primary"
                        >
                          <PlayIcon className="size-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          disabled={isBusy}
                          onClick={() => onCancel(item)}
                          aria-label={`إلغاء وحذف الملفات الجزئية لـ ${item.name}`}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <Trash2Icon className="size-3.5" />
                        </Button>
                      </>
                    ) : (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        disabled={isBusy || isOffline}
                        onClick={() => onDownload(item)}
                        aria-label={`تنزيل ${item.name}`}
                        className="text-primary hover:text-primary"
                      >
                        <ArrowDownToLineIcon className="size-3.5" />
                      </Button>
                    )}
                  </div>
                </div>

                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <h3 className="text-[0.9375rem] font-semibold leading-[1.35] text-foreground">
                    {item.name}
                  </h3>
                  {item.description && (
                    <p className="line-clamp-2 text-[0.8125rem] leading-[1.5] text-muted-foreground">
                      {item.description}
                    </p>
                  )}
                  <p className="mt-auto pt-1 text-[0.75rem] tabular-nums text-muted-foreground">
                    الحجم: {formatBytesAr(item.totalSize)}
                    {item.bytesOnDisk > 0 &&
                      ` · على القرص: ${formatBytesAr(item.bytesOnDisk)}`}
                  </p>
                </div>

                {isDownloading && progress && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="flex flex-col gap-1"
                  >
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                      <div
                        className="h-full bg-primary transition-[width] duration-150 ease-out"
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[0.75rem] tabular-nums text-muted-foreground">
                      <span>
                        ملف {toArabicNumbers(progress.fileIndex + 1)} من{" "}
                        {toArabicNumbers(progress.totalFiles)}
                      </span>
                      <span>{toArabicNumbers(percent)}٪</span>
                    </div>
                  </div>
                )}

                {/* Full-width Layout Toggler Footer */}
                <div className="flex flex-col gap-2">
                  {isVerifiedOrUpdatable ? (
                    <Button
                      type="button"
                      variant={isActiveMushaf ? "secondary" : "default"}
                      size="sm"
                      disabled={isBusy}
                      className="w-full transition-transform duration-150 ease-out active:not-disabled:scale-[0.96]"
                      onClick={() =>
                        void onActivateMushaf(
                          isActiveMushaf ? "hafs" : item.id,
                        )
                      }
                    >
                      {isActiveMushaf ? "مفعّل حالياً" : "تفعيل"}
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="default"
                      size="sm"
                      disabled={isBusy || isOffline || isDownloading}
                      className="w-full transition-transform duration-150 ease-out active:not-disabled:scale-[0.96]"
                      onClick={() => onDownload(item)}
                    >
                      <ArrowDownToLineIcon className="size-3.5" />
                      {isDownloading
                        ? "جارٍ التنزيل..."
                        : isPaused || item.status === "incomplete"
                          ? "استئناف التنزيل"
                          : "تنزيل المصحف"}
                    </Button>
                  )}

                  {/* Optional Upgrade Note Footer */}
                  {upgradeMessage && (
                    <div className="flex items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[0.75rem] text-amber-300">
                      <span className="min-w-0 flex-1 leading-[1.4]">
                        {upgradeMessage}
                      </span>
                      {!isDownloading && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          disabled={isBusy || isOffline}
                          onClick={() => onDownload(item)}
                          className="shrink-0 text-amber-300 hover:text-amber-200"
                        >
                          تحديث
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>

        {nonHafsItems.length === 0 && !isLoading && (
          <div className="mt-4">
            <Empty className="border border-dashed border-border p-4">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <BookOpenIcon />
                </EmptyMedia>
                <EmptyTitle>لا توجد روايات إضافية متاحة حالياً</EmptyTitle>
                <EmptyDescription>
                  عند توفر روايات إضافية في قائمة الموارد ستظهر هنا للتنزيل والتفعيل.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          </div>
        )}
      </ScrollArea>

      <AlertDialog
        open={confirmDeleteItem !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmDeleteItem(null);
        }}
      >
        <AlertDialogContent dir="rtl" className="text-start">
          <AlertDialogHeader>
            <AlertDialogTitle>
              حذف «{confirmDeleteItem?.name}»؟
            </AlertDialogTitle>
            <AlertDialogDescription>
              سيتم حذف ملفات هذا المصحف من جهازك. يمكنك إعادة تنزيله لاحقاً في أي وقت.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>إلغاء</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (confirmDeleteItem) {
                  onDelete(confirmDeleteItem);
                  setConfirmDeleteItem(null);
                }
              }}
            >
              حذف المصحف
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
