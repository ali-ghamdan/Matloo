import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  ArrowDownToLineIcon,
  BookOpenIcon,
  CheckCircle2Icon,
  CloudOffIcon,
  HardDriveIcon,
  HeadphonesIcon,
  LibraryBigIcon,
  Loader2Icon,
  MicIcon,
  PauseIcon,
  PlayIcon,
  RefreshCwIcon,
  SearchIcon,
  Trash2Icon,
  WifiIcon,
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
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { MushafResourceGrid } from "@/components/resources/MushafResourceGrid";
import { RecitationsResourceTab } from "@/components/audio/RecitationsResourceTab";
import { normalizeArabicFilter } from "@/data/quran-metadata";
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
import {
  computeResourceStorageSummary,
  loadResourcePreferences,
  saveResourcePreferences,
} from "@/lib/resource-preferences";
import type {
  TajweedDownloadProgress,
  TajweedStorageSummary,
} from "@/lib/tajweedformer";

const DEFAULT_MANIFEST_URL =
  (import.meta.env.VITE_RESOURCES_MANIFEST_URL as string | undefined) ||
  "https://huggingface.co/datasets/ali-ghamdan/matloo-resources/resolve/main/resources/manifest.json";

export interface ResourcesDialogProps {
  open: boolean;
  initialTab?: ResourceTab;
  currentSurah?: number;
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
    name: dto.name,
    description: dto.description,
    version: dto.version,
    upgrade_note: dto.upgradeNote,
    metadata: dto.metadata,
    files: dto.files,
  };
}

function resourceKey(type: string, id: string): string {
  return `${type}/${id}`;
}

// eslint-disable-next-line react-refresh/only-export-components
export function classifyManifestError(error: unknown): {
  isOffline: boolean;
  message: string | null;
} {
  const raw = (error instanceof Error ? error.message : String(error ?? ""))
    .trim()
    .toLowerCase();

  const isConnectivityError =
    raw.includes("error sending request") ||
    raw.includes("failed to lookup") ||
    raw.includes("dns") ||
    raw.includes("timed out") ||
    raw.includes("timeout") ||
    raw.includes("connection refused") ||
    raw.includes("connection reset") ||
    raw.includes("network is unreachable") ||
    raw.includes("unreachable") ||
    raw.includes("failed to connect") ||
    raw.includes("offline") ||
    raw.includes("enotfound") ||
    raw.includes("econnrefused");

  if (isConnectivityError) {
    return { isOffline: true, message: null };
  }

  if (raw.includes("404") || raw.includes("not found")) {
    return {
      isOffline: false,
      message:
        "تعذّر العثور على قائمة الموارد أو ملف التوقيع على الخادم (٤٠٤) — تُعرض الموارد المثبتة محلياً فقط.",
    };
  }

  if (
    raw.includes("signature") ||
    raw.includes("minisig") ||
    raw.includes("validation error:")
  ) {
    return {
      isOffline: false,
      message:
        "تعذّر التحقق من توقيع قائمة الموارد من الخادم — تُعرض الموارد المثبتة محلياً فقط.",
    };
  }

  return {
    isOffline: false,
    message:
      "تعذّر تحديث قائمة الموارد من الخادم — تُعرض الموارد المثبتة محلياً فقط.",
  };
}

export function ResourcesDialog({
  open,
  initialTab = "mushaf",
  currentSurah = 1,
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
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [tafsirFilter, setTafsirFilter] = useState<"all" | "installed" | "available">("all");
  const [resources, setResources] = useState<ResourceStatusDto[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [activeDownloads, setActiveDownloads] = useState<
    Record<string, ResourceDownloadProgress>
  >({});
  const [pausedKeys, setPausedKeys] = useState<Record<string, boolean>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [wifiOnlyDownloads, setWifiOnlyDownloads] = useState<boolean>(
    () => loadResourcePreferences().wifiOnlyDownloads,
  );
  const wasOpenRef = useRef(false);
  const hasLoadedRemoteRef = useRef(false);
  const isOfflineRef = useRef(false);
  const onCheckTasmeeModelRef = useRef(onCheckTasmeeModel);
  const tasmeeModelStatusRef = useRef(tasmeeModelStatus);

  useEffect(() => {
    onCheckTasmeeModelRef.current = onCheckTasmeeModel;
    tasmeeModelStatusRef.current = tasmeeModelStatus;
  }, [onCheckTasmeeModel, tasmeeModelStatus]);

  const loadLocalCatalog = useCallback(async () => {
    if (!isTauri()) {
      setResources([]);
      setIsOffline(false);
      isOfflineRef.current = false;
      setErrorMessage("إدارة الموارد تتطلب تشغيل التطبيق عبر سطح المكتب.");
      return;
    }

    setIsLoading(true);
    setErrorMessage(null);

    try {
      const local = await inspectLocalResources();
      setResources(local);
    } catch {
      setResources([]);
      setErrorMessage("تعذّر فحص الموارد المحلية.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  const loadCatalog = useCallback(async () => {
    if (!isTauri()) {
      setResources([]);
      setIsOffline(false);
      isOfflineRef.current = false;
      setErrorMessage("إدارة الموارد تتطلب تشغيل التطبيق عبر سطح المكتب.");
      return;
    }

    setIsLoading(true);
    setErrorMessage(null);

    try {
      const remote = await fetchResourcesManifest(DEFAULT_MANIFEST_URL);
      setResources(remote);
      setIsOffline(false);
      isOfflineRef.current = false;
      hasLoadedRemoteRef.current = true;
    } catch (error) {
      const classified = classifyManifestError(error);
      setIsOffline(classified.isOffline);
      isOfflineRef.current = classified.isOffline;
      setErrorMessage(classified.message);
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

  const refreshCatalogAfterMutation = useCallback(async () => {
    if (hasLoadedRemoteRef.current && !isOfflineRef.current) {
      await loadCatalog();
      return;
    }
    await loadLocalCatalog();
  }, [loadCatalog, loadLocalCatalog]);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) {
      return;
    }
    wasOpenRef.current = true;
    setActiveTab(initialTab);
    setSearchQuery("");
    setTafsirFilter("all");
    void loadCatalog();
    if (tasmeeModelStatusRef.current === "idle") {
      onCheckTasmeeModelRef.current();
    }
  }, [initialTab, loadCatalog, open]);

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
    const rawQuery = searchQuery.trim();
    const normalizedQuery = normalizeArabicFilter(rawQuery);
    const lowerQuery = rawQuery.toLowerCase();

    const matchesQuery = (item: ResourceStatusDto): boolean => {
      if (!rawQuery) {
        return true;
      }
      const normalizedName = normalizeArabicFilter(item.name);
      const normalizedDesc = normalizeArabicFilter(item.description);
      return (
        (normalizedQuery.length > 0 &&
          (normalizedName.includes(normalizedQuery) ||
            normalizedDesc.includes(normalizedQuery))) ||
        item.id.toLowerCase().includes(lowerQuery)
      );
    };

    for (const item of resources) {
      if (item.type === "mushaf") {
        mushaf.push(item);
      } else if (item.type === "tafsir") {
        if (!matchesQuery(item)) {
          continue;
        }
        if (
          tafsirFilter === "installed" &&
          item.status !== "verified" &&
          item.status !== "update_available"
        ) {
          continue;
        }
        if (tafsirFilter === "available" && item.status === "verified") {
          continue;
        }
        tafsir.push(item);
      } else if (item.type === "recitations") {
        recitations.push(item);
      }
    }

    return { mushaf, tafsir, recitations };
  }, [resources, searchQuery, tafsirFilter]);

  const storageSummary = useMemo(
    () =>
      computeResourceStorageSummary(
        resources,
        tasmeeStorage?.totalModelBytes ?? 0,
      ),
    [resources, tasmeeStorage?.totalModelBytes],
  );

  const handleToggleWifiOnly = useCallback(() => {
    setWifiOnlyDownloads((prev) => {
      const next = !prev;
      saveResourcePreferences({ wifiOnlyDownloads: next });
      return next;
    });
  }, []);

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
        await refreshCatalogAfterMutation();
      } finally {
        setActiveDownloads((prev) => {
          const next = { ...prev };
          delete next[key];
          return next;
        });
      }
    },
    [onTafsirChanged, refreshCatalogAfterMutation],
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
        await refreshCatalogAfterMutation();
      } finally {
        setBusyKey(null);
      }
    },
    [refreshCatalogAfterMutation],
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
        await refreshCatalogAfterMutation();
      } finally {
        setBusyKey(null);
      }
    },
    [activeMushafId, onActivateMushaf, onTafsirChanged, refreshCatalogAfterMutation],
  );

  const renderResourceList = (
    items: ResourceStatusDto[],
    emptyTitle: string,
    emptyDescription: string,
  ) => {
    if (isLoading && items.length === 0) {
      return (
        <div className="flex flex-1 items-center justify-center gap-2 text-[0.8125rem] text-muted-foreground">
          <Loader2Icon className="size-4 animate-spin" />
          <span>جارٍ فحص الموارد...</span>
        </div>
      );
    }

    if (items.length === 0) {
      if (searchQuery.trim().length > 0) {
        return (
          <div className="flex flex-1 items-center justify-center p-4">
            <Empty className="border-0 p-4">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <SearchIcon />
                </EmptyMedia>
                <EmptyTitle>لا توجد نتائج مطابقة</EmptyTitle>
                <EmptyDescription>
                  لم يتم العثور على موارد تطابق «{searchQuery.trim()}».
                </EmptyDescription>
              </EmptyHeader>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-11 sm:min-h-8"
                onClick={() => setSearchQuery("")}
              >
                مسح البحث
              </Button>
            </Empty>
          </div>
        );
      }
      return (
        <div className="flex flex-1 items-center justify-center p-4">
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
      <ScrollArea className="min-h-0 flex-1">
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
                        {item.name}
                      </span>
                      {isActiveMushaf && (
                        <span className="flex items-center gap-1 rounded bg-primary/20 px-1.5 py-0.5 text-[0.75rem] font-medium text-primary">
                          <CheckCircle2Icon className="size-3" />
                          نشط
                        </span>
                      )}
                    </div>
                    {item.description && (
                      <p className="text-[0.8125rem] text-muted-foreground">
                        {item.description}
                      </p>
                    )}
                    <p className="text-[0.75rem] tabular-nums text-muted-foreground">
                      الحجم: {formatBytesAr(item.totalSize)}
                      {item.bytesOnDisk > 0 &&
                        ` · على القرص: ${formatBytesAr(item.bytesOnDisk)}`}
                    </p>
                    {typeof item.metadata?.preview_url === "string" &&
                      item.metadata.preview_url.trim().length > 0 && (
                        <img
                          src={item.metadata.preview_url}
                          alt={item.name}
                          loading="lazy"
                          className="mt-1.5 h-24 w-auto rounded border border-border object-cover"
                        />
                      )}
                    {item.status === "update_available" &&
                      (item.upgradeNote || (item.type === "mushaf" && !item.hasTajweedSidecars)) && (
                        <p className="text-xs text-amber-400/90 mt-1">
                          {item.upgradeNote || "يتوفر تحديث يتضمن بيانات التجويد الملوّن"}
                        </p>
                      )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {isDownloading ? (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="min-h-11 sm:min-h-8"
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
                          className="min-h-11 min-w-11 sm:min-h-8 sm:min-w-8"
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
                            className="min-h-11 sm:min-h-8"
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
                          aria-label={`حذف ${item.name}`}
                          className="min-h-11 min-w-11 text-muted-foreground hover:text-destructive sm:min-h-8 sm:min-w-8"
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
                            className="min-h-11 sm:min-h-8"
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
                          className="min-h-11 sm:min-h-8"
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
                          aria-label={`حذف ${item.name}`}
                          className="min-h-11 min-w-11 text-muted-foreground hover:text-destructive sm:min-h-8 sm:min-w-8"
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
                          className="min-h-11 sm:min-h-8"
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
                          aria-label={`إلغاء وحذف الملفات الجزئية لـ ${item.name}`}
                          className="min-h-11 min-w-11 text-muted-foreground hover:text-destructive sm:min-h-8 sm:min-w-8"
                        >
                          <Trash2Icon className="size-3.5" />
                        </Button>
                      </>
                    ) : (
                      <Button
                        type="button"
                        variant="default"
                        size="sm"
                        className="min-h-11 sm:min-h-8"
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
      <DialogContent
        dir="rtl"
        className="flex h-[90dvh] max-h-[90dvh] w-[96vw] flex-col gap-3 overflow-hidden p-4 text-start sm:h-[90vh] sm:max-h-[90vh] sm:w-[94vw] sm:max-w-[1240px] sm:p-6"
      >
        <DialogHeader className="shrink-0">
          <div className="flex items-center justify-between gap-2 pe-6">
            <DialogTitle>إدارة الموارد</DialogTitle>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isLoading}
              onClick={() => void loadCatalog()}
              aria-label="تحديث قائمة الموارد"
              className="min-h-11 sm:min-h-8"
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

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card/60 px-3 py-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.75rem] text-muted-foreground">
            <span className="flex items-center gap-1.5 font-medium text-foreground tabular-nums">
              <HardDriveIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />
              المساحة المستخدمة: {formatBytesAr(storageSummary.totalBytes)}
            </span>
            {storageSummary.mushafBytes > 0 && (
              <span className="tabular-nums">
                المصاحف: {formatBytesAr(storageSummary.mushafBytes)}
              </span>
            )}
            {storageSummary.tafsirBytes > 0 && (
              <span className="tabular-nums">
                التفسير: {formatBytesAr(storageSummary.tafsirBytes)}
              </span>
            )}
            {storageSummary.tasmeeBytes > 0 && (
              <span className="tabular-nums">
                التسميع: {formatBytesAr(storageSummary.tasmeeBytes)}
              </span>
            )}
            {storageSummary.recitationsBytes > 0 && (
              <span className="tabular-nums">
                التلاوات: {formatBytesAr(storageSummary.recitationsBytes)}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <div className="flex flex-col text-start">
              <span className="flex items-center gap-1 text-[0.75rem] font-medium text-foreground">
                <WifiIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />
                التنزيل عبر Wi-Fi فقط
              </span>
              <span className="text-[0.6875rem] text-muted-foreground">
                تفضيل محفوظ محلياً على هذا الجهاز
              </span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={wifiOnlyDownloads}
              aria-label="التنزيل عبر Wi-Fi فقط"
              onClick={handleToggleWifiOnly}
              className="relative inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8 sm:min-w-10"
            >
              <span
                className={`inline-flex h-5 w-9 items-center rounded-full border border-transparent p-0.5 transition-colors ${
                  wifiOnlyDownloads ? "bg-primary" : "bg-secondary"
                }`}
              >
                <span
                  className={`block size-4 rounded-full bg-background shadow-sm transition-transform ${
                    wifiOnlyDownloads ? "-translate-x-4" : "translate-x-0"
                  }`}
                />
              </span>
            </button>
          </div>
        </div>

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
              setSearchQuery("");
            }
          }}
          className="flex min-h-0 flex-1 flex-col gap-3"
        >
          <TabsList className="flex h-auto w-full max-w-full shrink-0 gap-1 overflow-x-auto sm:grid sm:grid-cols-4">
            <TabsTrigger value="mushaf" className="min-h-11 shrink-0 gap-1.5 px-3 sm:min-h-8">
              <BookOpenIcon className="size-3.5" />
              المصاحف
            </TabsTrigger>
            <TabsTrigger value="tasmee" className="min-h-11 shrink-0 gap-1.5 px-3 sm:min-h-8">
              <MicIcon className="size-3.5" />
              التسميع
            </TabsTrigger>
            <TabsTrigger value="tafsir" className="min-h-11 shrink-0 gap-1.5 px-3 sm:min-h-8">
              <LibraryBigIcon className="size-3.5" />
              التفسير
            </TabsTrigger>
            <TabsTrigger value="recitations" className="min-h-11 shrink-0 gap-1.5 px-3 sm:min-h-8">
              <HeadphonesIcon className="size-3.5" />
              التلاوات
            </TabsTrigger>
          </TabsList>

          <TabsContent value="mushaf" className="mt-0 flex min-h-0 flex-1 flex-col">
            <MushafResourceGrid
              items={byCategory.mushaf}
              isLoading={isLoading}
              isOffline={isOffline}
              activeMushafId={activeMushafId}
              activeDownloads={activeDownloads}
              pausedKeys={pausedKeys}
              busyKey={busyKey}
              onDownload={(item) => void handleDownload(item)}
              onPause={(item) => void handlePause(item)}
              onCancel={(item) => void handleCancel(item)}
              onDelete={(item) => void handleDelete(item)}
              onActivateMushaf={onActivateMushaf}
              formatBytesAr={formatBytesAr}
            />
          </TabsContent>

          <TabsContent value="tasmee" className="mt-0 flex min-h-0 flex-1 flex-col">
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
                      className="min-h-11 text-destructive hover:text-destructive sm:min-h-8"
                    >
                      <Trash2Icon className="size-3.5" />
                      حذف النموذج
                    </Button>
                  ) : tasmeeModelStatus === "downloading" ||
                    tasmeeModelStatus === "checking" ? (
                    <Button type="button" variant="secondary" size="sm" disabled className="min-h-11 sm:min-h-8">
                      <Loader2Icon className="size-3.5 animate-spin" />
                      جارٍ التجهيز...
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="default"
                      size="sm"
                      className="min-h-11 sm:min-h-8"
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

          <TabsContent value="tafsir" className="mt-0 flex min-h-0 flex-1 flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[200px] flex-1">
                <SearchIcon
                  aria-hidden="true"
                  className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground sm:size-3.5"
                />
                <Input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="ابحث في كتب التفسير..."
                  aria-label="ابحث في كتب التفسير"
                  className="h-11 ps-9 pe-11 text-base sm:h-8 sm:ps-8 sm:pe-8 sm:text-sm"
                />
                {searchQuery && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    onClick={() => setSearchQuery("")}
                    aria-label="مسح البحث"
                    className="absolute end-0 top-1/2 size-11 -translate-y-1/2 text-muted-foreground hover:text-foreground sm:end-1.5 sm:size-6"
                  >
                    <XIcon className="size-3.5" />
                  </Button>
                )}
              </div>
              <div className="flex max-w-full items-center gap-1 overflow-x-auto" role="group" aria-label="تصفية كتب التفسير">
                {(
                  [
                    { id: "all", label: "الكل" },
                    { id: "installed", label: "المثبتة" },
                    { id: "available", label: "المتاحة" },
                  ] as const
                ).map((chip) => (
                  <Button
                    key={chip.id}
                    type="button"
                    size="sm"
                    variant={tafsirFilter === chip.id ? "secondary" : "ghost"}
                    onClick={() => setTafsirFilter(chip.id)}
                    className="min-h-11 shrink-0 sm:min-h-8"
                  >
                    {chip.label}
                  </Button>
                ))}
              </div>
            </div>
            {renderResourceList(
              byCategory.tafsir,
              "لا توجد كتب تفسير متاحة حالياً",
              "سيتم إضافة حزم التفاسير للتحميل والعمل دون إنترنت في التحديثات القادمة.",
            )}
          </TabsContent>

          <TabsContent value="recitations" className="mt-0 flex min-h-0 flex-1 flex-col">
            <RecitationsResourceTab
              active={open && activeTab === "recitations"}
              isOffline={isOffline}
              currentSurah={currentSurah}
            />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
