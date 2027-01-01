import { useEffect, useMemo, useRef, useState } from "react";
import {
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  ImageIcon,
  Loader2Icon,
  Share2Icon,
  XIcon,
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
import { SURAHS } from "@/data/quran-metadata";
import { compareAyahs, type SelectedAyah } from "@/hooks/useAyahSelection";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import { isAndroidRuntime } from "@/lib/platform";
import { getQiraatRiwayahForMushaf } from "@/lib/qiraat-tajweed";
import { getAyahRange } from "@/lib/quran-search";
import {
  buildImageFilename,
  copyCanvasPngToClipboard,
  DEFAULT_QURAN_IMAGE_FORMAT,
  DEFAULT_QURAN_IMAGE_OPTIONS,
  downloadCanvasImage,
  formatAyahRangeTitle,
  getDefaultQuranImageThemePreset,
  resolveExportThemePolarity,
  resolveUsedTajweedFamilyIdsForAyahs,
  resolveTajweedFamilyColor,
  saveCanvasImageToGallery,
  shareCanvasImage,
  QURAN_IMAGE_THEME_PRESETS,
  renderAyahRangeToCanvas,
  type PageNumberMode,
  type QuranImageExportOptions,
  type QuranImageExportTheme,
  type QuranImageFormat,
} from "@/lib/quran-image-export";
import {
  getHafsTajweedFamilies,
  getTajweedFamiliesForMushaf,
} from "@/lib/quran-tajweed";
import {
  parseTajweedSettings,
  TAJWEED_SETTINGS_STORAGE_KEY,
  type TajweedSchemeId,
} from "@/lib/tajweed-settings";
import { cn } from "@/lib/utils";

export interface CopyAsImageDialogProps {
  ayahs: readonly SelectedAyah[] | null;
  activeMushafId: string;
  mushafDisabledTajweedFamilies: ReadonlySet<string>;
  onClose: () => void;
  /** Defaults to the stored scheme, then "dar-al-maarifa". */
  tajweedScheme?: TajweedSchemeId;
  onTajweedSchemeChange?: (scheme: TajweedSchemeId) => void;
  /** 4-theme polarity; defaults to the document theme, then background luminance. */
  theme?: QuranImageExportTheme;
}

interface PreviewRenderState {
  key: string | null;
  url: string | null;
  error: string | null;
}

interface EditableRange {
  surah: number;
  from: number;
  to: number;
}

type TajweedRuleMode = "default" | "all" | "none" | "custom";

function getInitialRange(ayahs: readonly SelectedAyah[] | null): EditableRange {
  if (!ayahs || ayahs.length === 0) {
    return { surah: 1, from: 1, to: 1 };
  }
  const ordered = [...ayahs].sort(compareAyahs);
  const first = ordered[0];
  const lastSameSurah =
    ordered.filter((a) => a.surah === first.surah).pop() ?? first;
  return {
    surah: first.surah,
    from: first.ayah,
    to: lastSameSurah.ayah,
  };
}

function normalizeInputDigits(raw: string): number {
  const ascii = raw
    .replace(/[٠-٩]/g, (ch) => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0));
  return Number.parseInt(ascii, 10);
}

async function resolveEditableRangeAyahs(
  range: EditableRange,
): Promise<SelectedAyah[]> {
  try {
    const rows = await getAyahRange(
      { surah: range.surah, ayah: range.from },
      { surah: range.surah, ayah: range.to },
    );
    if (rows.length > 0) {
      return rows;
    }
  } catch {
    // Fall through to metadata fallback.
  }

  const surahMeta = SURAHS[range.surah - 1];
  const nextSurahMeta = SURAHS[range.surah];
  const startPage = surahMeta?.startPage ?? 1;
  const maxPage = nextSurahMeta ? nextSurahMeta.startPage : 604;
  const out: SelectedAyah[] = [];
  for (let ayah = range.from; ayah <= range.to; ayah += 1) {
    const ratio =
      surahMeta && surahMeta.ayahCount > 1
        ? (ayah - 1) / (surahMeta.ayahCount - 1)
        : 0;
    const estPage = Math.min(
      maxPage,
      Math.max(startPage, Math.round(startPage + ratio * (maxPage - startPage))),
    );
    out.push({ surah: range.surah, ayah, page: estPage });
  }
  return out;
}

function readStoredTajweedScheme(): TajweedSchemeId {
  try {
    return parseTajweedSettings(
      window.localStorage.getItem(TAJWEED_SETTINGS_STORAGE_KEY),
    ).scheme;
  } catch {
    return "dar-al-maarifa";
  }
}

function readDocumentExportTheme(): QuranImageExportTheme | undefined {
  const theme = document.documentElement.dataset.theme;
  return theme === "light" || theme === "sepia" || theme === "dark" || theme === "oled"
    ? theme
    : undefined;
}

export function CopyAsImageDialog({
  ayahs,
  activeMushafId,
  mushafDisabledTajweedFamilies,
  onClose,
  tajweedScheme,
  onTajweedSchemeChange,
  theme,
}: CopyAsImageDialogProps) {
  const open = ayahs !== null && ayahs.length > 0;
  const isAndroid = isAndroidRuntime();
  const isTajweedSupported =
    activeMushafId === "hafs" ||
    getQiraatRiwayahForMushaf(activeMushafId) !== null;
  const [options, setOptions] = useState<QuranImageExportOptions>(() => {
    const resolvedTheme = theme ?? readDocumentExportTheme();
    const preset = getDefaultQuranImageThemePreset(resolvedTheme);
    return {
      ...DEFAULT_QURAN_IMAGE_OPTIONS,
      backgroundColor: preset.backgroundColor,
      accentColor: preset.accentColor,
      tajweedScheme: tajweedScheme ?? readStoredTajweedScheme(),
      theme: resolvedTheme,
    };
  });
  const [saveFormat, setSaveFormat] =
    useState<QuranImageFormat>(DEFAULT_QURAN_IMAGE_FORMAT);
  const [rangeOverride, setRangeOverride] = useState<{
    sourceKey: string;
    range: EditableRange;
  } | null>(null);
  const [renderState, setRenderState] = useState<PreviewRenderState>({
    key: null,
    url: null,
    error: null,
  });
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);
  const [isBusyAction, setIsBusyAction] = useState(false);
  const prevActiveMushafIdRef = useRef(activeMushafId);
  const [tajweedRuleMode, setTajweedRuleMode] =
    useState<TajweedRuleMode>("default");
  const [resolvedAllRulesKey, setResolvedAllRulesKey] = useState<string | null>(
    null,
  );
  const [allRulesRequestId, setAllRulesRequestId] = useState(0);
  const [ruleSearchQuery, setRuleSearchQuery] = useState("");
  const [ruleDropdownOpen, setRuleDropdownOpen] = useState(false);
  const rulePickerRef = useRef<HTMLDivElement | null>(null);
  const renderedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const resolvedAyahsRef = useRef<SelectedAyah[]>([]);

  useEffect(() => {
    if (!ruleDropdownOpen) {
      return;
    }
    const handlePointerDown = (event: PointerEvent) => {
      if (
        rulePickerRef.current &&
        !rulePickerRef.current.contains(event.target as Node)
      ) {
        setRuleDropdownOpen(false);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [ruleDropdownOpen]);

  // Rule IDs are per riwayah: drop a stale Ḥafṣ selection when the Mushaf changes.
  useEffect(() => {
    if (prevActiveMushafIdRef.current === activeMushafId) {
      return;
    }
    prevActiveMushafIdRef.current = activeMushafId;
    setOptions((prev) =>
      prev.tajweedCustomRules.length > 0
        ? { ...prev, tajweedCustomRules: [] }
        : prev,
    );
    setTajweedRuleMode((prev) => (prev === "none" ? "none" : "default"));
  }, [activeMushafId]);

  const activeTajweedScheme: TajweedSchemeId =
    options.tajweedScheme ?? "dar-al-maarifa";
  const exportTheme = resolveExportThemePolarity(
    options.theme,
    options.backgroundColor,
  );

  const availableTajweedFamilies = useMemo(
    () =>
      activeMushafId === "hafs"
        ? getHafsTajweedFamilies(activeTajweedScheme)
        : getTajweedFamiliesForMushaf(activeMushafId),
    [activeMushafId, activeTajweedScheme],
  );
  const tajweedFamilyById = useMemo(
    () => new Map(availableTajweedFamilies.map((fam) => [fam.id, fam])),
    [availableTajweedFamilies],
  );

  const selectedRuleSet = useMemo(
    () => new Set(options.tajweedCustomRules),
    [options.tajweedCustomRules],
  );
  const isDefaultMode = tajweedRuleMode === "default";
  const isAllMode = tajweedRuleMode === "all";
  const isNoneMode = tajweedRuleMode === "none";
  const filteredSuggestions = useMemo(() => {
    const q = ruleSearchQuery.trim();
    return availableTajweedFamilies.filter((family) => {
      if (selectedRuleSet.has(family.id)) {
        return false;
      }
      if (!q) {
        return true;
      }
      return family.labelAr.includes(q);
    });
  }, [availableTajweedFamilies, ruleSearchQuery, selectedRuleSet]);

  const sourceKey = useMemo(() => {
    if (!open || !ayahs) {
      return "";
    }
    return ayahs.map((a) => `${a.surah}:${a.ayah}:${a.page}`).join(",");
  }, [open, ayahs]);

  const initialRange = useMemo(() => getInitialRange(ayahs), [ayahs]);
  const activeRange =
    rangeOverride && rangeOverride.sourceKey === sourceKey
      ? rangeOverride.range
      : initialRange;
  const isCustomRange =
    rangeOverride !== null && rangeOverride.sourceKey === sourceKey;
  const allRulesKey = `${activeMushafId}|${activeTajweedScheme}|${
    isCustomRange
      ? `custom:${activeRange.surah}:${activeRange.from}-${activeRange.to}`
      : `sel:${sourceKey}`
  }|${options.theme ?? ""}|${allRulesRequestId}`;
  const isResolvingAllRules =
    isAllMode && resolvedAllRulesKey !== allRulesKey;

  const selectedSurahMeta = SURAHS[activeRange.surah - 1] ?? SURAHS[0];

  const rangeTitle = useMemo(() => {
    if (!open || !ayahs) {
      return "";
    }
    if (!isCustomRange) {
      return formatAyahRangeTitle(ayahs);
    }
    const startPage = selectedSurahMeta.startPage;
    return formatAyahRangeTitle([
      { surah: activeRange.surah, ayah: activeRange.from, page: startPage },
      { surah: activeRange.surah, ayah: activeRange.to, page: startPage },
    ]);
  }, [open, ayahs, isCustomRange, activeRange, selectedSurahMeta]);

  const activeRenderKey = useMemo(() => {
    if (!open || !ayahs) {
      return null;
    }
    const rangeSig = isCustomRange
      ? `custom:${activeRange.surah}:${activeRange.from}-${activeRange.to}`
      : `sel:${sourceKey}`;
    const mushafSig =
      options.tajweedColors &&
      !options.tajweedHideAll &&
      options.tajweedCustomRules.length === 0
        ? Array.from(mushafDisabledTajweedFamilies).sort().join(",")
        : "";
    return `${activeMushafId}|${rangeSig}|${JSON.stringify(options)}|${mushafSig}`;
  }, [activeMushafId, open, ayahs, isCustomRange, activeRange, sourceKey, options, mushafDisabledTajweedFamilies]);

  useEffect(() => {
    if (!open || !ayahs || !activeRenderKey) {
      renderedCanvasRef.current = null;
      resolvedAyahsRef.current = [];
      return;
    }

    let cancelled = false;

    const timerId = window.setTimeout(() => {
      const targetPromise = isCustomRange
        ? resolveEditableRangeAyahs(activeRange)
        : Promise.resolve([...ayahs]);

      targetPromise
        .then((targetAyahs) => {
          if (cancelled) return null;
          resolvedAyahsRef.current = targetAyahs;
          return renderAyahRangeToCanvas(
            targetAyahs,
            isTajweedSupported ? options : { ...options, tajweedColors: false },
            mushafDisabledTajweedFamilies,
          );
        })
        .then((canvas) => {
          if (cancelled || !canvas) return;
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
  }, [
    open,
    ayahs,
    isCustomRange,
    activeRange,
    options,
    mushafDisabledTajweedFamilies,
    activeRenderKey,
    isTajweedSupported,
  ]);

  useEffect(() => {
    if (
      !open ||
      !ayahs ||
      tajweedRuleMode !== "all" ||
      !isTajweedSupported
    ) {
      return;
    }

    let cancelled = false;
    const requestKey = allRulesKey;
    const targetPromise = isCustomRange
      ? resolveEditableRangeAyahs(activeRange)
      : Promise.resolve([...ayahs]);

    targetPromise
      .then((targetAyahs) =>
        resolveUsedTajweedFamilyIdsForAyahs(targetAyahs, {
          theme: options.theme,
          tajweedScheme: activeTajweedScheme,
        }),
      )
      .then((usedRuleIds) => {
        if (cancelled) return;
        setResolvedAllRulesKey(requestKey);
        setOptions((prev) => ({
          ...prev,
          tajweedCustomRules: usedRuleIds,
          tajweedHideAll: false,
        }));
        setActionFeedback(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setResolvedAllRulesKey(requestKey);
        setOptions((prev) => ({
          ...prev,
          tajweedCustomRules: [],
          tajweedHideAll: false,
        }));
        setTajweedRuleMode("default");
        setActionError(
          err instanceof Error
            ? err.message
            : "تعذّر تحديد أحكام التجويد المستخدمة في الآيات المحددة.",
        );
      });

    return () => {
      cancelled = true;
    };
  }, [
    open,
    ayahs,
    tajweedRuleMode,
    isTajweedSupported,
    isCustomRange,
    activeRange,
    activeTajweedScheme,
    options.theme,
    allRulesKey,
  ]);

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

  const handleTajweedSchemeChange = (scheme: TajweedSchemeId) => {
    onTajweedSchemeChange?.(scheme);
    if (activeTajweedScheme === scheme) {
      return;
    }
    setTajweedRuleMode("default");
    updateOptions((prev) => ({
      ...prev,
      tajweedScheme: scheme,
      tajweedCustomRules: [],
      tajweedHideAll: false,
    }));
  };

  const handleAllRulesClick = () => {
    setActionError(null);
    setActionFeedback(null);
    setTajweedRuleMode("all");
    setAllRulesRequestId((prev) => prev + 1);
  };

  const updateRange = (nextRange: EditableRange) => {
    const meta = SURAHS[nextRange.surah - 1] ?? SURAHS[0];
    const clampedFrom = Math.min(meta.ayahCount, Math.max(1, nextRange.from));
    const clampedTo = Math.min(
      meta.ayahCount,
      Math.max(clampedFrom, nextRange.to),
    );
    setActionError(null);
    setActionFeedback(null);
    setRangeOverride({
      sourceKey,
      range: {
        surah: meta.number,
        from: clampedFrom,
        to: clampedTo,
      },
    });
  };

  const handleDialogClose = () => {
    setActionError(null);
    setActionFeedback(null);
    setRangeOverride(null);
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
    const exportAyahs =
      resolvedAyahsRef.current.length > 0
        ? resolvedAyahsRef.current
        : (ayahs ?? []);
    if (!canvas || exportAyahs.length === 0) return;
    setIsBusyAction(true);
    setActionError(null);
    setActionFeedback(null);
    try {
      const filename = buildImageFilename(exportAyahs, saveFormat);
      const saved = await downloadCanvasImage(canvas, filename, saveFormat);
      if (saved) {
        setActionFeedback("تم حفظ الصورة بنجاح");
      }
    } catch (err: unknown) {
      setActionError(
        err instanceof Error ? err.message : "تعذّر حفظ الصورة.",
      );
    } finally {
      setIsBusyAction(false);
    }
  };

  const handleShare = async () => {
    const canvas = renderedCanvasRef.current;
    const exportAyahs =
      resolvedAyahsRef.current.length > 0
        ? resolvedAyahsRef.current
        : (ayahs ?? []);
    if (!canvas || exportAyahs.length === 0) return;
    setIsBusyAction(true);
    setActionError(null);
    setActionFeedback(null);
    try {
      const filename = buildImageFilename(exportAyahs, saveFormat);
      await shareCanvasImage(canvas, filename, saveFormat);
      setActionFeedback("تم فتح نافذة المشاركة");
    } catch (err: unknown) {
      setActionError(
        err instanceof Error ? err.message : "تعذّرت مشاركة الصورة.",
      );
    } finally {
      setIsBusyAction(false);
    }
  };

  const handleSaveToGallery = async () => {
    const canvas = renderedCanvasRef.current;
    const exportAyahs =
      resolvedAyahsRef.current.length > 0
        ? resolvedAyahsRef.current
        : (ayahs ?? []);
    if (!canvas || exportAyahs.length === 0) return;
    setIsBusyAction(true);
    setActionError(null);
    setActionFeedback(null);
    try {
      const filename = buildImageFilename(exportAyahs, saveFormat);
      await saveCanvasImageToGallery(canvas, filename, saveFormat);
      setActionFeedback("تم حفظ الصورة في المعرض");
    } catch (err: unknown) {
      setActionError(
        err instanceof Error ? err.message : "تعذّر حفظ الصورة في المعرض.",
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
      <DialogContent
        className="flex max-h-[90vh] max-w-[92vw] flex-col overflow-hidden sm:max-w-4xl"
        dir="rtl"
      >
        <DialogHeader className="shrink-0">
          <DialogTitle className="flex items-center gap-2">
            <ImageIcon className="size-4 text-primary" aria-hidden="true" />
            <span>نسخ الآيات كصورة</span>
          </DialogTitle>
          <DialogDescription>
            {rangeTitle || "تخصيص صورة الآيات المحددة وحفظها أو نسخها محلياً دون إنترنت."}
          </DialogDescription>
        </DialogHeader>

        <div className="grid min-h-0 flex-1 gap-5 overflow-hidden sm:grid-cols-[1.6fr_1fr]">
          {/* Live Preview */}
          <div className="flex min-h-0 flex-col gap-2">
            <div className="relative flex min-h-0 flex-1 items-start justify-center overflow-auto rounded-lg border border-border bg-muted/30 p-4">
              {previewUrl ? (
                <img
                  src={previewUrl}
                  alt={rangeTitle || "معاينة صورة الآيات"}
                  className="h-auto max-w-full rounded-md object-contain shadow-md"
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
          <div className="flex min-h-0 flex-col gap-3 overflow-y-auto pe-2 text-[0.8125rem]">
            {/* Editable Surah & Ayah From–To Range */}
            <div className="flex flex-col gap-2">
              <Label htmlFor="quran-img-surah">نطاق الآيات</Label>
              <select
                id="quran-img-surah"
                value={activeRange.surah}
                onChange={(e) => {
                  const nextSurah = Number(e.target.value);
                  const meta = SURAHS[nextSurah - 1] ?? SURAHS[0];
                  updateRange({
                    surah: meta.number,
                    from: 1,
                    to: Math.min(meta.ayahCount, 5),
                  });
                }}
                className="h-8 w-full rounded-md border border-input bg-background px-2 text-[0.8125rem] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {SURAHS.map((s) => (
                  <option key={s.number} value={s.number}>
                    {toArabicNumbers(s.number)}. {s.nameAr}
                  </option>
                ))}
              </select>

              <div className="grid grid-cols-2 gap-2">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="quran-img-from">من الآية</Label>
                  <Input
                    id="quran-img-from"
                    type="number"
                    min={1}
                    max={selectedSurahMeta.ayahCount}
                    value={activeRange.from}
                    onChange={(e) => {
                      const val = normalizeInputDigits(e.target.value);
                      if (Number.isFinite(val)) {
                        updateRange({
                          surah: activeRange.surah,
                          from: val,
                          to: Math.max(val, activeRange.to),
                        });
                      }
                    }}
                    className="h-8 tabular-nums"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="quran-img-to">إلى الآية</Label>
                  <Input
                    id="quran-img-to"
                    type="number"
                    min={activeRange.from}
                    max={selectedSurahMeta.ayahCount}
                    value={activeRange.to}
                    onChange={(e) => {
                      const val = normalizeInputDigits(e.target.value);
                      if (Number.isFinite(val)) {
                        updateRange({
                          surah: activeRange.surah,
                          from: activeRange.from,
                          to: val,
                        });
                      }
                    }}
                    className="h-8 tabular-nums"
                  />
                </div>
              </div>
            </div>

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

            <div className="flex flex-col gap-1.5">
              <label className="flex cursor-pointer items-center justify-between rounded-md border border-border bg-secondary/20 px-2.5 py-1.5">
                <span>إظهار اسم السورة</span>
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
                <span>إظهار الإطار</span>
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


              <label
                className={cn(
                  "flex items-center justify-between rounded-md border border-border bg-secondary/20 px-2.5 py-1.5",
                  isTajweedSupported
                    ? "cursor-pointer"
                    : "cursor-not-allowed opacity-60",
                )}
              >
                <span>تلوين التجويد</span>
                <input
                  type="checkbox"
                  checked={isTajweedSupported && options.tajweedColors}
                  disabled={!isTajweedSupported}
                  onChange={(e) =>
                    updateOptions((prev) => ({
                      ...prev,
                      tajweedColors: e.target.checked,
                    }))
                  }
                  className="size-4 accent-primary"
                />
              </label>
              {!isTajweedSupported && (
                <p className="text-[0.75rem] text-muted-foreground">
                  تلوين التجويد متاح لمصحف حفص فقط حالياً.
                </p>
              )}

              {isTajweedSupported && options.tajweedColors && (
                <div className="flex flex-col gap-2 rounded-md border border-border/70 bg-secondary/15 p-2.5">
                  {activeMushafId === "hafs" && (
                    <div
                      role="group"
                      aria-label="نمط ألوان التجويد"
                      className="flex items-center gap-1 rounded-md border border-border bg-muted/30 p-1"
                    >
                      <button
                        type="button"
                        aria-pressed={activeTajweedScheme === "classic"}
                        onClick={() => handleTajweedSchemeChange("classic")}
                        className={cn(
                          "flex-1 cursor-pointer rounded px-2 py-1 text-[0.7rem] transition-colors",
                          activeTajweedScheme === "classic"
                            ? "bg-primary text-primary-foreground"
                            : "text-secondary-foreground hover:bg-accent",
                        )}
                      >
                        كلاسيكي (١٥ حكماً)
                      </button>
                      <button
                        type="button"
                        aria-pressed={activeTajweedScheme === "dar-al-maarifa"}
                        onClick={() =>
                          handleTajweedSchemeChange("dar-al-maarifa")
                        }
                        className={cn(
                          "flex-1 cursor-pointer rounded px-2 py-1 text-[0.7rem] transition-colors",
                          activeTajweedScheme === "dar-al-maarifa"
                            ? "bg-primary text-primary-foreground"
                            : "text-secondary-foreground hover:bg-accent",
                        )}
                      >
                        دار المعرفة (مطبوع)
                      </button>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2">
                    <Label className="text-[0.75rem]">أحكام التجويد</Label>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setTajweedRuleMode("default");
                          updateOptions((prev) => ({
                            ...prev,
                            tajweedCustomRules: [],
                            tajweedHideAll: false,
                          }));
                        }}
                        className={cn(
                          "cursor-pointer rounded px-2 py-0.5 text-[0.7rem] transition-colors",
                          isDefaultMode
                            ? "bg-primary text-primary-foreground"
                            : "bg-secondary text-secondary-foreground hover:bg-accent",
                        )}
                      >
                        افتراضي
                      </button>
                      <button
                        type="button"
                        disabled={isResolvingAllRules}
                        onClick={handleAllRulesClick}
                        className={cn(
                          "inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 text-[0.7rem] transition-colors disabled:cursor-wait disabled:opacity-70",
                          isAllMode
                            ? "bg-primary text-primary-foreground"
                            : "bg-secondary text-secondary-foreground hover:bg-accent",
                        )}
                      >
                        {isResolvingAllRules && (
                          <Loader2Icon
                            className="size-3 animate-spin"
                            aria-hidden="true"
                          />
                        )}
                        الكل
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTajweedRuleMode("none");
                          updateOptions((prev) => ({
                            ...prev,
                            tajweedCustomRules: [],
                            tajweedHideAll: true,
                          }));
                        }}
                        className={cn(
                          "cursor-pointer rounded px-2 py-0.5 text-[0.7rem] transition-colors",
                          isNoneMode
                            ? "bg-primary text-primary-foreground"
                            : "bg-secondary text-secondary-foreground hover:bg-accent",
                        )}
                      >
                        إخفاء الكل
                      </button>
                    </div>
                  </div>

                  <div ref={rulePickerRef} className="relative">
                    <div className="flex min-h-9 flex-wrap items-center gap-1.5 rounded-md border border-input bg-background px-2 py-1.5 text-xs focus-within:ring-1 focus-within:ring-ring">
                      {options.tajweedCustomRules.map((familyId) => {
                        const fam = tajweedFamilyById.get(familyId);
                        if (!fam) return null;
                        return (
                          <span
                            key={familyId}
                            className="inline-flex items-center gap-1 rounded bg-secondary px-1.5 py-0.5 text-[0.7rem] text-secondary-foreground"
                          >
                            <span
                              aria-hidden="true"
                              className="size-2 shrink-0 rounded-full"
                              style={{
                                backgroundColor: resolveTajweedFamilyColor(
                                  fam,
                                  exportTheme,
                                ),
                              }}
                            />
                            <span>{fam.labelAr}</span>
                            <button
                              type="button"
                              aria-label={`إزالة ${fam.labelAr}`}
                              onClick={() => {
                                const nextRules =
                                  options.tajweedCustomRules.filter(
                                    (id) => id !== familyId,
                                  );
                                setTajweedRuleMode(
                                  nextRules.length === 0 ? "default" : "custom",
                                );
                                updateOptions((prev) => ({
                                  ...prev,
                                  tajweedCustomRules:
                                    prev.tajweedCustomRules.filter(
                                      (id) => id !== familyId,
                                    ),
                                }));
                              }}
                              className="cursor-pointer text-muted-foreground hover:text-foreground"
                            >
                              <XIcon className="size-3" />
                            </button>
                          </span>
                        );
                      })}
                      <input
                        type="text"
                        value={ruleSearchQuery}
                        onFocus={() => setRuleDropdownOpen(true)}
                        onChange={(e) => {
                          setRuleSearchQuery(e.target.value);
                          setRuleDropdownOpen(true);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") {
                            setRuleDropdownOpen(false);
                          } else if (
                            e.key === "Backspace" &&
                            ruleSearchQuery === "" &&
                            options.tajweedCustomRules.length > 0
                          ) {
                            const nextRules =
                              options.tajweedCustomRules.slice(0, -1);
                            setTajweedRuleMode(
                              nextRules.length === 0 ? "default" : "custom",
                            );
                            updateOptions((prev) => ({
                              ...prev,
                              tajweedCustomRules:
                                prev.tajweedCustomRules.slice(0, -1),
                            }));
                          }
                        }}
                        placeholder={
                          isResolvingAllRules && isAllMode
                            ? "جارٍ تحديد الأحكام المستخدمة..."
                            : options.tajweedHideAll
                              ? "تم إخفاء جميع الأحكام — ابحث لإضافة حكم..."
                              : isDefaultMode
                                ? "افتراضي (أحكام المصحف) — ابحث لتخصيص..."
                                : isAllMode &&
                                    options.tajweedCustomRules.length === 0
                                  ? "لا توجد أحكام تجويد مستخدمة في الآيات المحددة"
                                  : "أضف حكماً..."
                        }
                        className="min-w-[120px] flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
                      />
                    </div>

                    {ruleDropdownOpen && filteredSuggestions.length > 0 && (
                      <div className="absolute inset-x-0 top-full z-30 mt-1 max-h-44 overflow-y-auto rounded-md border border-border bg-popover p-1 shadow-md">
                        {filteredSuggestions.map((family) => (
                          <button
                            key={family.id}
                            type="button"
                            onClick={() => {
                              setTajweedRuleMode("custom");
                              updateOptions((prev) => ({
                                ...prev,
                                tajweedHideAll: false,
                                tajweedCustomRules: [
                                  ...prev.tajweedCustomRules,
                                  family.id,
                                ],
                              }));
                              setRuleSearchQuery("");
                            }}
                            className="flex w-full cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-start text-xs hover:bg-accent hover:text-accent-foreground"
                          >
                            <span
                              aria-hidden="true"
                              className="size-2 shrink-0 rounded-full"
                              style={{
                                backgroundColor: resolveTajweedFamilyColor(
                                  family,
                                  exportTheme,
                                ),
                              }}
                            />
                            <span>{family.labelAr}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <label className="flex cursor-pointer items-center justify-between pt-0.5 text-[0.75rem]">
                    <span>إظهار دليل أحكام التجويد في الصورة</span>
                    <input
                      type="checkbox"
                      checked={options.showTajweedLegend}
                      onChange={(e) =>
                        updateOptions((prev) => ({
                          ...prev,
                          showTajweedLegend: e.target.checked,
                        }))
                      }
                      className="size-4 accent-primary"
                    />
                  </label>
                </div>
              )}

              <label className="flex cursor-pointer items-center justify-between rounded-md border border-border bg-secondary/20 px-2.5 py-1.5">
                <span>توسيط الأسطر (إعادة توزيع)</span>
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
              <Label>موضع رقم الصفحة</Label>
              <RadioGroup
                value={options.pageNumberMode}
                onValueChange={(value) =>
                  updateOptions((prev) => ({
                    ...prev,
                    pageNumberMode: value as PageNumberMode,
                  }))
                }
                className="grid grid-cols-3 gap-1.5"
              >
                <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-secondary/20 px-2 py-1.5">
                  <RadioGroupItem value="canvas_end" />
                  <span className="truncate text-[0.75rem]">نهاية الصورة</span>
                </label>
                <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-secondary/20 px-2 py-1.5">
                  <RadioGroupItem value="after_each_page" />
                  <span className="truncate text-[0.75rem]">بعد كل صفحة</span>
                </label>
                <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-secondary/20 px-2 py-1.5">
                  <RadioGroupItem value="none" />
                  <span className="truncate text-[0.75rem]">إخفاء</span>
                </label>
              </RadioGroup>
            </div>

            <div className="flex flex-col gap-2">
              <Label>صيغة الحفظ</Label>
              <RadioGroup
                value={saveFormat}
                onValueChange={(value) =>
                  setSaveFormat(value as QuranImageFormat)
                }
                className="grid grid-cols-3 gap-1.5"
              >
                <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-secondary/20 px-2.5 py-1.5">
                  <RadioGroupItem value="image/png" />
                  <span dir="ltr" className="[unicode-bidi:isolate]">
                    PNG
                  </span>
                </label>
                <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-secondary/20 px-2.5 py-1.5">
                  <RadioGroupItem value="image/jpeg" />
                  <span dir="ltr" className="[unicode-bidi:isolate]">
                    JPEG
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

        <DialogFooter className="shrink-0 gap-2 sm:justify-between">
          <Button type="button" variant="secondary" onClick={handleDialogClose}>
            إغلاق
          </Button>
          <div className="flex items-center gap-2">
            {isAndroid ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  disabled={isRendering || isBusyAction || !previewUrl}
                  onClick={() => void handleShare()}
                >
                  <Share2Icon data-icon="inline-start" />
                  مشاركة
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={isRendering || isBusyAction || !previewUrl}
                  onClick={() => void handleSaveToGallery()}
                >
                  <DownloadIcon data-icon="inline-start" />
                  حفظ في المعرض
                </Button>
              </>
            ) : (
              <Button
                type="button"
                variant="outline"
                disabled={isRendering || isBusyAction || !previewUrl}
                onClick={() => void handleSave()}
              >
                <DownloadIcon data-icon="inline-start" />
                حفظ الصورة
              </Button>
            )}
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
