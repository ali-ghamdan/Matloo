import { useCallback, useEffect, useMemo, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  ArrowDownToLineIcon,
  BookOpenIcon,
  CheckCircle2Icon,
  CloudOffIcon,
  HeadphonesIcon,
  LibraryBigIcon,
  Loader2Icon,
  MicIcon,
  PauseIcon,
  PlayIcon,
  RefreshCwIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import type { ModelStatus } from "@/hooks/useTasmeeSession";
import {
  cancelResourceDownload,
  deleteResource,
  downloadResource,
  fetchResourcesManifest,
  inspectLocalResources,
  pauseResourceDownload,
  type ManifestResource,
  type ResourceDownloadProgress,
  type ResourceStatusDto,
} from "@/lib/ipc";
import type {
  TajweedDownloadProgress,
  TajweedStorageSummary,
} from "@/lib/tajweedformer";

const DEFAULT_MANIFEST_URL =
  (import.meta.env.VITE_RESOURCES_MANIFEST_URL as string | undefined) ||
  "https://raw.githubusercontent.com/ali-ghamdan/matloo-resources/main/resources/manifest.json";

export interface ResourcesDialogProps {
  open: boolean;
  initialTab?: ResourceTab;
  activeMushafId: string;
  tasmeeModelStatus: ModelStatus;
  tasmeeDownloadProgress: TajweedDownloadProgress | null;
  tasmeeStorage: TajweedStorageSummary | null;
  onOpenChange: (open: boolean) => void;
  onActivateMushaf: (mushafId: string) => Promise<void>;
  onDownloadTasmeeModel: () => void;
  onRemoveTasmeeModel: () => void;
  onCheckTasmeeModel: () => void;
  onTafsirChanged?: () => void;
}

export type ResourceTab = "mushaf" | "tasmee" | "tafsir" | "recitations";

function formatBytesAr(bytes: number): string {
  if (bytes <= 0) {
    return "٠ بايت";
  }
  const units = ["بايت", "ك.ب", "م.ب", "ج.ب"];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const formatted =
    unitIndex === 0 ? String(Math.round(value)) : value.toFixed(1);
  return `${toArabicNumbers(formatted)} ${units[unitIndex]}`;
}

function toManifestResource(dto: ResourceStatusDto): ManifestResource {
  return {
    id: dto.id,
    type: dto.type,
    name_ar: dto.nameAr,
    description_ar: dto.descriptionAr,
    version: dto.version,
    archive: dto.archive,
    archive_url: dto.archiveUrl,
    archive_sha256: dto.archiveSha256,
    archive_size: dto.archiveSize,
    files: dto.files,
  };
}

function resourceKey(type: string, id: string): string {
  return `${type}/${id}`;
}

export function ResourcesDialog({
  open,
  initialTab = "mushaf",
  activeMushafId,
  tasmeeModelStatus,
  tasmeeDownloadProgress,
  tasmeeStorage,
  onOpenChange,
  onActivateMushaf,
  onDownloadTasmeeModel,
  onRemoveTasmeeModel,
  onCheckTasmeeModel,
  onTafsirChanged,
}: ResourcesDialogProps) {
  const [activeTab, setActiveTab] = useState<ResourceTab>(initialTab);
  const [resources, setResources] = useState<ResourceStatusDto[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [activeDownloads, setActiveDownloads] = useState<
    Record<string, ResourceDownloadProgress>
  >({});
  const [pausedKeys, setPausedKeys] = useState<Record<string, boolean>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const loadCatalog = useCallback(async () => {
    if (!isTauri()) {
      setResources([]);
      setIsOffline(false);
      setErrorMessage("إدارة الموارد تتطلب تشغيل التطبيق عبر سطح المكتب.");
      return;
    }

    setIsLoading(true);
    setErrorMessage(null);

    try {
      const remote = await fetchResourcesManifest(DEFAULT_MANIFEST_URL);
      setResources(remote);
      setIsOffline(false);
    } catch {
      setIsOffline(true);
      try {
        const local = await inspectLocalResources();
        setResources(local);
      } catch {
        setResources([]);
        setErrorMessage("تعذّر فحص الموارد المحلية.");
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      return;
    }
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) {
        return;
      }
      setActiveTab(initialTab);
      void loadCatalog();
      if (tasmeeModelStatus === "idle") {
        onCheckTasmeeModel();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [initialTab, loadCatalog, onCheckTasmeeModel, open, tasmeeModelStatus]);

  useEffect(() => {
    if (!open || !isTauri()) {
      return;
    }
    let unlisten: (() => void) | null = null;
    listen<ResourceDownloadProgress>("resource-download-progress", (event) => {
      const payload = event.payload;
      const key = resourceKey(payload.resourceType, payload.resourceId);
      setActiveDownloads((prev) => {
        if (payload.state === "verified") {
          const next = { ...prev };
          delete next[key];
          return next;
        }
        return { ...prev, [key]: payload };
      });
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});

    return () => {
      unlisten?.();
    };
  }, [open]);

  const byCategory = useMemo(() => {
    const mushaf: ResourceStatusDto[] = [];
    const tafsir: ResourceStatusDto[] = [];
    const recitations: ResourceStatusDto[] = [];

    for (const item of resources) {
      if (item.type === "mushaf") {
        mushaf.push(item);
      } else if (item.type === "tafsir") {
        tafsir.push(item);
      } else if (item.type === "recitations") {
        recitations.push(item);
      }
    }

    return { mushaf, tafsir, recitations };
  }, [resources]);

  const handleDownload = useCallback(
    async (dto: ResourceStatusDto) => {
      const key = resourceKey(dto.type, dto.id);
      setPausedKeys((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      setErrorMessage(null);

      try {
        const updated = await downloadResource(toManifestResource(dto));
        if (dto.type === "tafsir") {
          onTafsirChanged?.();
        }
        setResources((prev) =>
          prev.map((item) =>
            item.type === updated.type && item.id === updated.id
              ? updated
              : item,
          ),
        );
      } catch (error) {
        const message =
          error instanceof Error ? error.message : String(error ?? "");
        if (!message.toLowerCase().includes("cancelled")) {
          setErrorMessage("تعذّر إكمال التنزيل. يمكنك استئنافه لاحقاً.");
        }
        await loadCatalog();
      } finally {
        setActiveDownloads((prev) => {
          const next = { ...prev };
          delete next[key];
          return next;
        });
      }
    },
    [loadCatalog, onTafsirChanged],
  );

  const handlePause = useCallback(async (dto: ResourceStatusDto) => {
    const key = resourceKey(dto.type, dto.id);
    setPausedKeys((prev) => ({ ...prev, [key]: true }));
    try {
      await pauseResourceDownload(dto.type, dto.id);
    } catch {
      // Ignore if download already ended.
    }
  }, []);

  const handleCancel = useCallback(
    async (dto: ResourceStatusDto) => {
      const key = resourceKey(dto.type, dto.id);
      setBusyKey(key);
      try {
        await cancelResourceDownload(dto.type, dto.id);
        setPausedKeys((prev) => {
          const next = { ...prev };
          delete next[key];
          return next;
        });
        await loadCatalog();
      } finally {
        setBusyKey(null);
      }
    },
    [loadCatalog],
  );

  const handleDelete = useCallback(
    async (dto: ResourceStatusDto) => {
      const key = resourceKey(dto.type, dto.id);
      setBusyKey(key);
      try {
        await deleteResource(dto.type, dto.id);
        if (dto.type === "mushaf" && activeMushafId === dto.id) {
          await onActivateMushaf("hafs");
        }
        if (dto.type === "tafsir") {
          onTafsirChanged?.();
        }
        await loadCatalog();
      } finally {
        setBusyKey(null);
      }
    },
    [activeMushafId, loadCatalog, onActivateMushaf, onTafsirChanged],
  );

  const renderResourceList = (
    items: ResourceStatusDto[],
    emptyTitle: string,
    emptyDescription: string,
  ) => {
    if (isLoading && items.length === 0) {
      return (
        <div className="flex h-[260px] items-center justify-center gap-2 text-[0.8125rem] text-muted-foreground">
          <Loader2Icon className="size-4 animate-spin" />
          <span>جارٍ فحص الموارد...</span>
        </div>
      );
    }

    if (items.length === 0) {
      return (
        <div className="flex h-[260px] items-center justify-center p-4">
          <Empty className="border-0 p-4">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <LibraryBigIcon />
              </EmptyMedia>
              <EmptyTitle>{emptyTitle}</EmptyTitle>
              <EmptyDescription>{emptyDescription}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        </div>
      );
    }

    return (
      <ScrollArea className="h-[320px]">
        <div className="flex flex-col gap-2.5 pe-2">
          {items.map((item) => {
            const key = resourceKey(item.type, item.id);
            const progress = activeDownloads[key];
            const isDownloading = Boolean(progress);
            const isPaused = Boolean(pausedKeys[key]);
            const isBusy = busyKey === key;
            const isActiveMushaf =
              item.type === "mushaf" && activeMushafId === item.id;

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
              <div
                key={key}
                className="flex flex-col gap-2 rounded-lg border border-border bg-card/70 p-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex flex-col gap-0.5">
                    <div className="flex items-center gap-2">
                      <span className="text-[0.9375rem] font-medium text-foreground">
                        {item.nameAr}
                      </span>
                      {isActiveMushaf && (
                        <span className="flex items-center gap-1 rounded bg-primary/20 px-1.5 py-0.5 text-[0.75rem] font-medium text-primary">
                          <CheckCircle2Icon className="size-3" />
                          نشط
                        </span>
                      )}
                    </div>
                    {item.descriptionAr && (
                      <p className="text-[0.8125rem] text-muted-foreground">
                        {item.descriptionAr}
                      </p>
                    )}
                    <p className="text-[0.75rem] tabular-nums text-muted-foreground">
                      الحجم: {formatBytesAr(item.totalSize)}
                      {item.bytesOnDisk > 0 &&
                        ` · على القرص: ${formatBytesAr(item.bytesOnDisk)}`}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {isDownloading ? (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => void handlePause(item)}
                          aria-label="إيقاف التنزيل مؤقتاً"
                        >
                          <PauseIcon className="size-3.5" />
                          إيقاف مؤقت
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => void handleCancel(item)}
                          aria-label="إلغاء التنزيل"
                        >
                          <XIcon className="size-3.5" />
                        </Button>
                      </>
                    ) : item.status === "verified" ? (
                      <>
                        {item.type === "mushaf" && (
                          <Button
                            type="button"
                            variant={isActiveMushaf ? "secondary" : "default"}
                            size="sm"
                            disabled={isBusy}
                            onClick={() =>
                              void onActivateMushaf(
                                isActiveMushaf ? "hafs" : item.id,
                              )
                            }
                          >
                            {isActiveMushaf ? "إلغاء التفعيل" : "تفعيل"}
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          disabled={isBusy}
                          onClick={() => void handleDelete(item)}
                          aria-label={`حذف ${item.nameAr}`}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <Trash2Icon className="size-3.5" />
                        </Button>
                      </>
                    ) : item.status === "update_available" ? (
                      <>
                        {item.type === "mushaf" && (
                          <Button
                            type="button"
                            variant={isActiveMushaf ? "secondary" : "outline"}
                            size="sm"
                            disabled={isBusy}
                            onClick={() =>
                              void onActivateMushaf(
                                isActiveMushaf ? "hafs" : item.id,
                              )
                            }
                          >
                            {isActiveMushaf ? "إلغاء التفعيل" : "تفعيل"}
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="default"
                          size="sm"
                          disabled={isBusy || isOffline}
                          onClick={() => void handleDownload(item)}
                        >
                          <RefreshCwIcon className="size-3.5" />
                          تحديث
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          disabled={isBusy}
                          onClick={() => void handleDelete(item)}
                          aria-label={`حذف ${item.nameAr}`}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <Trash2Icon className="size-3.5" />
                        </Button>
                      </>
                    ) : item.status === "incomplete" || isPaused ? (
                      <>
                        <Button
                          type="button"
                          variant="default"
                          size="sm"
                          disabled={isBusy || isOffline}
                          onClick={() => void handleDownload(item)}
                        >
                          <PlayIcon className="size-3.5" />
                          استئناف
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          disabled={isBusy}
                          onClick={() => void handleCancel(item)}
                          aria-label={`إلغاء وحذف الملفات الجزئية لـ ${item.nameAr}`}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <Trash2Icon className="size-3.5" />
                        </Button>
                      </>
                    ) : (
                      <Button
                        type="button"
                        variant="default"
                        size="sm"
                        disabled={isBusy || isOffline}
                        onClick={() => void handleDownload(item)}
                      >
                        <ArrowDownToLineIcon className="size-3.5" />
                        تنزيل
                      </Button>
                    )}
                  </div>
                </div>

                {isDownloading && progress && (
                  <div className="flex flex-col gap-1">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                      <div
                        className="h-full bg-primary transition-[width] duration-150"
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[0.75rem] tabular-nums text-muted-foreground">
                      <span>
                        ملف {toArabicNumbers(progress.fileIndex + 1)} من{" "}
                        {toArabicNumbers(progress.totalFiles)}
                      </span>
                      <span>
                        {formatBytesAr(progress.bytesDownloaded)} /{" "}
                        {formatBytesAr(progress.totalBytes)} ({toArabicNumbers(percent)}٪)
                      </span>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </ScrollArea>
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[580px]">
        <DialogHeader>
          <div className="flex items-center justify-between gap-2 pe-6">
            <DialogTitle>إدارة الموارد</DialogTitle>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isLoading}
              onClick={() => void loadCatalog()}
              aria-label="تحديث قائمة الموارد"
            >
              <RefreshCwIcon
                className={isLoading ? "size-3.5 animate-spin" : "size-3.5"}
              />
              تحديث
            </Button>
          </div>
          <DialogDescription>
            تنزيل وإدارة الروايات، نموذج التسميع الذكي، التفاسير، والتلاوات
            محلياً على جهازك.
          </DialogDescription>
        </DialogHeader>

        {isOffline && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-md border border-border bg-secondary/50 px-3 py-2 text-[0.8125rem] text-muted-foreground"
          >
            <CloudOffIcon className="size-4 shrink-0" />
            <span>
              أنت غير متصل بالإنترنت — تُعرض الموارد المثبتة محلياً فقط.
            </span>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-[0.8125rem] text-destructive"
          >
            {errorMessage}
          </div>
        )}

        <Tabs
          value={activeTab}
          onValueChange={(value) => {
            if (
              value === "mushaf" ||
              value === "tasmee" ||
              value === "tafsir" ||
              value === "recitations"
            ) {
              setActiveTab(value);
            }
          }}
          className="flex flex-col gap-3"
        >
          <TabsList className="grid w-full grid-cols-4">
            <TabsTrigger value="mushaf" className="gap-1.5">
              <BookOpenIcon className="size-3.5" />
              المصاحف
            </TabsTrigger>
            <TabsTrigger value="tasmee" className="gap-1.5">
              <MicIcon className="size-3.5" />
              التسميع
            </TabsTrigger>
            <TabsTrigger value="tafsir" className="gap-1.5">
              <LibraryBigIcon className="size-3.5" />
              التفسير
            </TabsTrigger>
            <TabsTrigger value="recitations" className="gap-1.5">
              <HeadphonesIcon className="size-3.5" />
              التلاوات
            </TabsTrigger>
          </TabsList>

          <TabsContent value="mushaf" className="mt-0">
            {renderResourceList(
              byCategory.mushaf,
              "لا توجد روايات إضافية متاحة حالياً",
              "عند توفر روايات إضافية في قائمة الموارد ستظهر هنا للتنزيل والتفعيل.",
            )}
          </TabsContent>

          <TabsContent value="tasmee" className="mt-0">
            <div className="flex flex-col gap-3 rounded-lg border border-border bg-card/70 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <span className="text-[0.9375rem] font-medium text-foreground">
                    نموذج التسميع الذكي المحلي (TajweedFormer v4)
                  </span>
                  <p className="text-[0.8125rem] text-muted-foreground">
                    يعمل بالكامل على جهازك دون رفع الصوت إلى السحابة (~٥٥٫٥ م.ب).
                  </p>
                  {tasmeeStorage && tasmeeStorage.totalModelBytes > 0 && (
                    <p className="text-[0.75rem] tabular-nums text-muted-foreground">
                      المساحة المستخدمة: {formatBytesAr(tasmeeStorage.totalModelBytes)}
                    </p>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {tasmeeModelStatus === "ready" ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={onRemoveTasmeeModel}
                      className="text-destructive hover:text-destructive"
                    >
                      <Trash2Icon className="size-3.5" />
                      حذف النموذج
                    </Button>
                  ) : tasmeeModelStatus === "downloading" ||
                    tasmeeModelStatus === "checking" ? (
                    <Button type="button" variant="secondary" size="sm" disabled>
                      <Loader2Icon className="size-3.5 animate-spin" />
                      جارٍ التجهيز...
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="default"
                      size="sm"
                      onClick={onDownloadTasmeeModel}
                    >
                      <ArrowDownToLineIcon className="size-3.5" />
                      تنزيل النموذج
                    </Button>
                  )}
                </div>
              </div>

              {tasmeeModelStatus === "downloading" && tasmeeDownloadProgress && (
                <div className="flex flex-col gap-1">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                    <div
                      className="h-full bg-primary transition-[width] duration-150"
                      style={{
                        width: `${Math.round(tasmeeDownloadProgress.percent)}%`,
                      }}
                    />
                  </div>
                  <span className="text-[0.75rem] tabular-nums text-muted-foreground">
                    {toArabicNumbers(Math.round(tasmeeDownloadProgress.percent))}
                    ٪
                  </span>
                </div>
              )}
            </div>
          </TabsContent>

          <TabsContent value="tafsir" className="mt-0">
            {renderResourceList(
              byCategory.tafsir,
              "لا توجد كتب تفسير متاحة حالياً",
              "سيتم إضافة حزم التفاسير للتحميل والعمل دون إنترنت في التحديثات القادمة.",
            )}
          </TabsContent>

          <TabsContent value="recitations" className="mt-0">
            {renderResourceList(
              byCategory.recitations,
              "لا توجد تلاوات متاحة حالياً",
              "سيتم إضافة حزم التلاوات الصوتية للتحميل المحلي في التحديثات القادمة.",
            )}
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
