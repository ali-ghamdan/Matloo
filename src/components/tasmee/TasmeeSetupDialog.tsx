import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangleIcon,
  ChevronDownIcon,
  DownloadIcon,
  EyeIcon,
  HistoryIcon,
  MicIcon,
  SparklesIcon,
  Trash2Icon,
  Volume2Icon,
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
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { JUZ_LIST, SURAHS } from "@/data/quran-metadata";
import {
  loadTasmeeAudioSettings,
  saveTasmeeNoiseSuppression,
} from "@/lib/tasmee-audio-settings";
import { partitionDueAyahs } from "@/lib/tasmee-review-schedule";
import type { ModelStatus, TasmeeStartConfig } from "@/hooks/useTasmeeSession";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import type {
  TasmeeMaskStyle,
  TasmeeMode,
  TasmeeRangeType,
  TasmeeSensitivity,
  TasmeeSessionRecord,
  WeakSpotRecord,
} from "@/lib/ipc";
import { getSpreadPages } from "@/hooks/useReadingMode";
import {
  getAdjacentAyah,
  getFirstAyahOnPage,
  getSurahsOnPage,
} from "@/lib/quran-search";
import type { CalibrationContextSummary } from "@/lib/tasmee-feedback";

export interface TasmeeSetupDialogProps {
  open: boolean;
  initialTab?: "setup" | "history";
  readonly isSpreadMode?: boolean;
  currentPage: number;
  modelStatus: ModelStatus;
  calibrationSummary?: CalibrationContextSummary | null;
  recentSessions: readonly TasmeeSessionRecord[];
  weakSpots?: readonly WeakSpotRecord[];
  onOpenChange: (open: boolean) => void;
  onOpenModelDialog: () => void;
  onStartSession: (config: TasmeeStartConfig) => void;
  onStartSilentPeek?: () => void;
  onOpenSessionReview: (sessionId: number) => void;
  onDeleteAllSessions: () => Promise<void>;
}

type RangePickerKind = "surah_ayah" | "page_range" | "juz" | "weak_spots";
type ScopeMode = "auto" | "manual";

const LISP_CANDIDATE_LETTERS = [
  "ر",
  "س",
  "ث",
  "ذ",
  "ز",
  "ص",
  "ض",
  "ط",
  "ظ",
  "ل",
  "ق",
  "غ",
] as const;

const SESSION_MODE_LABELS_AR: Record<string, string> = {
  strict_hide: "تسميع محفوظ",
  testing_sheikh: "اختبار الشيخ",
  follow_along: "ضبط التلاوة",
};

const SESSION_SENSITIVITY_LABELS_AR: Record<string, string> = {
  strict: "متساهل",
  balanced: "متوسط",
  sensitive: "حساس",
  very_sensitive: "حساس جداً",
};

function formatSessionDurationMmSs(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return toArabicNumbers(`${mins}:${secs < 10 ? "0" : ""}${secs}`);
}

function formatSessionDateAr(unixSecs: number): string {
  try {
    const formatted = new Intl.DateTimeFormat("ar", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(unixSecs * 1000));
    return toArabicNumbers(formatted);
  } catch {
    return toArabicNumbers(unixSecs);
  }
}

export function TasmeeSetupDialog({
  open,
  initialTab = "setup",
  isSpreadMode = false,
  currentPage,
  modelStatus,
  recentSessions,
  weakSpots = [],
  onOpenChange,
  onOpenModelDialog,
  onStartSession,
  onStartSilentPeek,
  onOpenSessionReview,
  onDeleteAllSessions,
}: TasmeeSetupDialogProps) {
  const [confirmDeleteAllOpen, setConfirmDeleteAllOpen] = useState(false);
  const [isDeletingAll, setIsDeletingAll] = useState(false);
  const [isResolvingRange, setIsResolvingRange] = useState(false);
  const [activeTab, setActiveTab] = useState<"setup" | "history">(initialTab);
  const [rangeError, setRangeError] = useState<string | null>(null);

  const [mode, setMode] = useState<TasmeeMode>("strict_hide");
  const derivedMaskStyle: TasmeeMaskStyle =
    mode === "strict_hide" ? "hide" : "none";
  const [sensitivity, setSensitivity] = useState<TasmeeSensitivity>("strict");

  const [scopeMode, setScopeMode] = useState<ScopeMode>("manual");
  const [rangeKind, setRangeKind] = useState<RangePickerKind>("surah_ayah");
  const [startSurah, setStartSurah] = useState<number>(1);
  const [startAyah, setStartAyah] = useState<number>(1);
  const [endSurah, setEndSurah] = useState<number>(1);
  const [endAyah, setEndAyah] = useState<number>(7);
  const [startPageInput, setStartPageInput] = useState<number>(currentPage);
  const [endPageInput, setEndPageInput] = useState<number>(currentPage);
  const [selectedJuz, setSelectedJuz] = useState<number>(30);
  const [selectedWeakIndex, setSelectedWeakIndex] = useState<number>(0);

  const [holdOnMistake, setHoldOnMistake] = useState<boolean>(true);

  const [autoHintOnSilence, setAutoHintOnSilence] = useState<boolean>(true);
  const [sheikhRevealFirstWords, setSheikhRevealFirstWords] =
    useState<boolean>(true);
  const [sheikhQuizEnabled, setSheikhQuizEnabled] = useState<boolean>(true);
  const [sheikhQuestionCount, setSheikhQuestionCount] = useState<number>(5);
  const [detectTajweed, setDetectTajweed] = useState<boolean>(false);
  const [checkMadd, setCheckMadd] = useState<boolean>(false);
  const [noiseSuppression, setNoiseSuppression] = useState<boolean>(
    () => loadTasmeeAudioSettings().noiseSuppression,
  );
  const [advancedOpen, setAdvancedOpen] = useState<boolean>(false);
  const [exemptLetters, setExemptLetters] = useState<string[]>([]);

  const startSurahMeta = SURAHS[startSurah - 1] ?? SURAHS[0];
  const endSurahMeta = SURAHS[endSurah - 1] ?? startSurahMeta;

  const dueSchedule = useMemo(
    () => partitionDueAyahs(weakSpots),
    [weakSpots],
  );
  const overdueAyahKeys = useMemo(
    () => new Set(dueSchedule.overdue.map((g) => g.ayahKey)),
    [dueSchedule],
  );

  const sortedWeakSpots = useMemo(
    () =>
      [...weakSpots].sort((a, b) => {
        const dueA = overdueAyahKeys.has(`${a.surah}:${a.ayah}`) ? 0 : 1;
        const dueB = overdueAyahKeys.has(`${b.surah}:${b.ayah}`) ? 0 : 1;
        if (dueA !== dueB) {
          return dueA - dueB;
        }
        const pageOf = (spot: WeakSpotRecord) =>
          spot.pageNumber ?? SURAHS[spot.surah - 1]?.startPage ?? 1;
        const distA = Math.abs(pageOf(a) - currentPage);
        const distB = Math.abs(pageOf(b) - currentPage);
        if (distA !== distB) {
          return distA - distB;
        }
        if (a.surah !== b.surah) {
          return a.surah - b.surah;
        }
        return a.ayah - b.ayah;
      }),
    [weakSpots, currentPage, overdueAyahKeys],
  );

  const [prevOpen, setPrevOpen] = useState(open);
  if (open && !prevOpen) {
    setPrevOpen(true);
    setActiveTab(initialTab);
    const { rightPage, leftPage } = isSpreadMode
      ? getSpreadPages(currentPage)
      : { rightPage: currentPage, leftPage: currentPage };
    setStartPageInput(rightPage);
    setEndPageInput(leftPage);

    const fallbackSurahForPage = (page: number): number => {
      let found = SURAHS[0]?.number ?? 1;
      for (const meta of SURAHS) {
        if (meta.startPage !== undefined && meta.startPage <= page) {
          found = meta.number;
        }
      }
      return found;
    };
    const firstSurah = fallbackSurahForPage(rightPage);
    const lastSurah = fallbackSurahForPage(leftPage);
    setStartSurah(firstSurah);
    setStartAyah(1);
    setEndSurah(lastSurah);
    setEndAyah(SURAHS[lastSurah - 1]?.ayahCount ?? 7);

    let currentJuz = JUZ_LIST[0];
    for (const juz of JUZ_LIST) {
      if (juz.startPage <= currentPage) {
        currentJuz = juz;
      }
    }
    if (currentJuz) {
      setSelectedJuz(currentJuz.number);
    }
    setSelectedWeakIndex(0);
  } else if (!open && prevOpen) {
    setPrevOpen(false);
  }

  useEffect(() => {
    if (!open) {
      return;
    }
    const visiblePages = isSpreadMode
      ? (() => {
          const { rightPage, leftPage } = getSpreadPages(currentPage);
          return [rightPage, leftPage];
        })()
      : [currentPage];
    let cancelled = false;
    void (async () => {
      try {
        const lists = await Promise.all(
          visiblePages.map((pg) => getSurahsOnPage(pg).catch(() => [] as number[])),
        );
        const all = lists.flat();
        if (!cancelled && all.length > 0) {
          setStartSurah(all[0]);
          setStartAyah(1);
          setEndSurah(all[all.length - 1]);
          setEndAyah(SURAHS[all[all.length - 1] - 1]?.ayahCount ?? 7);
        }
      } catch {
        // Keep the synchronous fallback range.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, currentPage, isSpreadMode]);

  const handleNoiseSuppressionChange = (checked: boolean) => {
    setNoiseSuppression(checked);
    saveTasmeeNoiseSuppression(checked);
  };

  const handleModeChange = (nextMode: TasmeeMode) => {
    setMode(nextMode);
    if (nextMode === "testing_sheikh") {
      setHoldOnMistake(true);
      setAutoHintOnSilence(false);
      setDetectTajweed(true);
    } else if (nextMode === "strict_hide") {
      setHoldOnMistake(true);
      setDetectTajweed(false);
    } else if (nextMode === "follow_along") {
      setHoldOnMistake(false);
      setDetectTajweed(true);
    }
  };

  const handleStartSurahChange = (nextSurah: number) => {
    const safe = Math.min(114, Math.max(1, nextSurah));
    const meta = SURAHS[safe - 1] ?? SURAHS[0];
    setStartSurah(safe);
    setStartAyah(1);
    if (endSurah < safe) {
      setEndSurah(safe);
      setEndAyah(meta.ayahCount);
    } else if (endSurah === safe) {
      setEndAyah(meta.ayahCount);
    }
  };

  const handleEndSurahChange = (nextSurah: number) => {
    const safe = Math.min(114, Math.max(startSurah, nextSurah));
    const meta = SURAHS[safe - 1] ?? SURAHS[0];
    setEndSurah(safe);
    setEndAyah(meta.ayahCount);
  };

  const toggleExemptLetter = (letter: string) => {
    setExemptLetters((prev) =>
      prev.includes(letter)
        ? prev.filter((item) => item !== letter)
        : prev.length >= 3
          ? prev
          : [...prev, letter],
    );
  };

  const resolvePageBoundsToAyahs = async (
    pFrom: number,
    pTo: number,
  ): Promise<{
    startSurah: number;
    startAyah: number;
    endSurah: number;
    endAyah: number;
  }> => {
    const safeFrom = Math.min(604, Math.max(1, pFrom));
    const safeTo = Math.min(604, Math.max(safeFrom, pTo));
    const first = await getFirstAyahOnPage(safeFrom);
    if (!first) {
      throw new Error("تعذر تحديد بداية الصفحة المطلوبة.");
    }
    if (safeTo >= 604) {
      return {
        startSurah: first.surah,
        startAyah: first.ayah,
        endSurah: 114,
        endAyah: 6,
      };
    }
    const nextPageFirst = await getFirstAyahOnPage(safeTo + 1);
    if (!nextPageFirst) {
      return {
        startSurah: first.surah,
        startAyah: first.ayah,
        endSurah: 114,
        endAyah: 6,
      };
    }
    const prevAyah = await getAdjacentAyah(
      nextPageFirst.surah,
      nextPageFirst.ayah,
      "prev",
    );
    return {
      startSurah: first.surah,
      startAyah: first.ayah,
      endSurah: prevAyah?.surah ?? nextPageFirst.surah,
      endAyah: prevAyah?.ayah ?? nextPageFirst.ayah,
    };
  };

  const handleSubmit = async () => {
    setRangeError(null);
    setIsResolvingRange(true);
    try {
      let resolvedRangeType: TasmeeRangeType = "ayah_range";
      let resolvedStartPage: number | null = null;
      let resolvedEndPage: number | null = null;
      let sSurah = startSurah;
      let sAyah = startAyah;
      let eSurah = endSurah;
      let eAyah = endAyah;

      if (scopeMode === "auto") {
        const endPage = Math.min(604, currentPage + 4);
        const bounds = await resolvePageBoundsToAyahs(currentPage, endPage);
        sSurah = bounds.startSurah;
        sAyah = bounds.startAyah;
        eSurah = bounds.endSurah;
        eAyah = bounds.endAyah;
        resolvedRangeType = "page";
        resolvedStartPage = currentPage;
        resolvedEndPage = endPage;
      } else if (rangeKind === "surah_ayah") {
        sAyah = Math.min(startSurahMeta.ayahCount, Math.max(1, startAyah));
        eSurah = Math.max(sSurah, endSurah);
        const eMeta = SURAHS[eSurah - 1] ?? startSurahMeta;
        eAyah = Math.min(
          eMeta.ayahCount,
          Math.max(sSurah === eSurah ? sAyah : 1, endAyah),
        );
        resolvedRangeType =
          sSurah === eSurah && sAyah === 1 && eAyah === eMeta.ayahCount
            ? "surah"
            : "ayah_range";
        resolvedStartPage =
          sAyah === 1 ? (startSurahMeta.startPage ?? currentPage) : null;
      } else if (rangeKind === "page_range") {
        const safeFrom = Math.min(604, Math.max(1, startPageInput));
        const safeTo = Math.min(604, Math.max(safeFrom, endPageInput));
        const bounds = await resolvePageBoundsToAyahs(safeFrom, safeTo);
        sSurah = bounds.startSurah;
        sAyah = bounds.startAyah;
        eSurah = bounds.endSurah;
        eAyah = bounds.endAyah;
        resolvedRangeType = safeFrom === safeTo ? "page" : "page_range";
        resolvedStartPage = safeFrom;
        resolvedEndPage = safeTo;
      } else if (rangeKind === "juz") {
        const juzMeta = JUZ_LIST[selectedJuz - 1] ?? JUZ_LIST[0];
        const nextJuz = JUZ_LIST[selectedJuz];
        const pFrom = juzMeta.startPage;
        const pTo = nextJuz ? Math.max(pFrom, nextJuz.startPage - 1) : 604;
        const bounds = await resolvePageBoundsToAyahs(pFrom, pTo);
        sSurah = bounds.startSurah;
        sAyah = bounds.startAyah;
        eSurah = bounds.endSurah;
        eAyah = bounds.endAyah;
        resolvedRangeType = "juz";
        resolvedStartPage = pFrom;
        resolvedEndPage = pTo;
      } else if (rangeKind === "weak_spots") {
        const spot = sortedWeakSpots[selectedWeakIndex];
        if (!spot) {
          setRangeError("لا توجد أخطاء مسجلة للمراجعة بعد.");
          return;
        }
        const meta = SURAHS[spot.surah - 1] ?? SURAHS[0];
        sSurah = spot.surah;
        sAyah = Math.max(1, spot.ayah);
        eSurah = spot.surah;
        eAyah = Math.min(meta.ayahCount, spot.ayah + 2);
        resolvedRangeType = "ayah_range";
        resolvedStartPage = spot.pageNumber ?? null;
      }

      onStartSession({
        mode,
        rangeType: resolvedRangeType,
        startPage: resolvedStartPage,
        endPage: resolvedEndPage,
        startSurah: sSurah,
        startAyah: sAyah,
        endSurah: eSurah,
        endAyah: eAyah,
        maskStyle: derivedMaskStyle,
        sensitivity,
        holdOnMistake: mode === "follow_along" ? false : holdOnMistake,
        detectTajweed: mode === "follow_along" ? true : detectTajweed,
        checkMadd,
        freeRecitation: scopeMode === "auto",
        includeUnverifiedChecks: mode === "follow_along" || detectTajweed,
        soundEnabled: true,
        noiseSuppression,
        autoHintOnSilence: mode === "strict_hide" ? autoHintOnSilence : false,
        exemptLetters,
        sheikhTestRevealFirstWords:
          mode === "testing_sheikh" ? sheikhRevealFirstWords : false,
        sheikhQuizEnabled:
          mode === "testing_sheikh" ? sheikhQuizEnabled : false,
        sheikhQuestionCount:
          mode === "testing_sheikh" && sheikhQuizEnabled ? sheikhQuestionCount : undefined,
      });
      onOpenChange(false);
    } catch (err) {
      setRangeError(
        err instanceof Error ? err.message : "تعذر تجهيز نطاق التسميع.",
      );
    } finally {
      setIsResolvingRange(false);
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden sm:max-w-xl" dir="rtl">
          <DialogHeader className="shrink-0">
            <DialogTitle>التسميع الذكي المحلي (حفص — العدّ الكوفي)</DialogTitle>
            <DialogDescription>
              حدّد النطاق ووضع التسميع لبدء جلسة تلاوة محلية عبر TajweedFormer V4.
            </DialogDescription>
          </DialogHeader>

          <Tabs
          value={activeTab}
          onValueChange={(value) => setActiveTab(value as "setup" | "history")}
          className="flex min-h-0 flex-1 flex-col"
        >
            <TabsList className="grid w-full shrink-0 grid-cols-2">
              <TabsTrigger value="setup">إعداد الجلسة</TabsTrigger>
              <TabsTrigger value="history">
                <HistoryIcon className="me-1.5 size-3.5" />
                سجل الجلسات
              </TabsTrigger>
            </TabsList>

            <TabsContent value="setup" className="min-h-0 flex-1 space-y-4 overflow-y-auto pe-1">
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label>وضع التسميع</Label>
                    <RadioGroup
                      value={mode}
                      onValueChange={(v) => handleModeChange(v as TasmeeMode)}
                      className="grid grid-cols-1 gap-2 sm:grid-cols-3"
                    >
                      <label className="flex cursor-pointer flex-col gap-0.5 rounded-md border border-border bg-secondary/30 px-3 py-2 text-[0.8125rem]">
                        <div className="flex items-center gap-2 font-medium">
                          <RadioGroupItem value="strict_hide" />
                          <span>تسميع محفوظ</span>
                        </div>
                        <span className="ps-6 text-[0.75rem] text-muted-foreground">
                          تدريبي مع تراجع وتلميح
                        </span>
                      </label>
                      <label className="flex cursor-pointer flex-col gap-0.5 rounded-md border border-border bg-secondary/30 px-3 py-2 text-[0.8125rem]">
                        <div className="flex items-center gap-2 font-medium">
                          <RadioGroupItem value="testing_sheikh" />
                          <span>اختبار الشيخ</span>
                        </div>
                        <span className="ps-6 text-[0.75rem] text-muted-foreground">
                          تقييمي دون إيقاف المؤشر
                        </span>
                      </label>
                      <label className="flex cursor-pointer flex-col gap-0.5 rounded-md border border-border bg-secondary/30 px-3 py-2 text-[0.8125rem]">
                        <div className="flex items-center gap-2 font-medium">
                          <RadioGroupItem value="follow_along" />
                          <span>ضبط التلاوة</span>
                        </div>
                        <span className="ps-6 text-[0.75rem] text-muted-foreground">
                          النص ظاهر + فحص التجويد
                        </span>
                      </label>
                    </RadioGroup>
                  </div>

                  <div className="space-y-2.5 rounded-md border border-border p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Label>نطاق التسميع</Label>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <div className="grid grid-cols-2 gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant={scopeMode === "auto" ? "default" : "secondary"}
                            className="h-7 px-2.5 text-[0.75rem]"
                            onClick={() => {
                              setRangeError(null);
                              setScopeMode("auto");
                            }}
                          >
                            تلقائي
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant={scopeMode === "manual" ? "default" : "secondary"}
                            className="h-7 px-2.5 text-[0.75rem]"
                            onClick={() => {
                              setRangeError(null);
                              setScopeMode("manual");
                            }}
                          >
                            محدد
                          </Button>
                        </div>
                      </div>
                    </div>

                    {scopeMode === "auto" ? (
                      <p className="rounded-md border border-border bg-secondary/20 px-3 py-2 text-[0.8125rem] leading-relaxed text-muted-foreground">
                        يسمع منك أول الكلمات حتى يجد الآية التي ستبدأ منها (بدءاً من
                        الصفحة الحالية {toArabicNumbers(currentPage)}).
                      </p>
                    ) : (
                      <>

                    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                      {(
                        [
                          { id: "surah_ayah", label: "بالآيات والسور" },
                          { id: "page_range", label: "بالصفحات" },
                          { id: "juz", label: "بالأجزاء" },
                          { id: "weak_spots", label: "بأخطاء الجلسات السابقة" },
                        ] as const
                      ).map((tab) => (
                        <Button
                          key={tab.id}
                          type="button"
                          size="sm"
                          variant={rangeKind === tab.id ? "default" : "secondary"}
                          onClick={() => {
                            setRangeError(null);
                            setRangeKind(tab.id);
                          }}
                          className="h-8 text-[0.75rem]"
                        >
                          {tab.label}
                        </Button>
                      ))}
                    </div>

                    {rangeKind === "surah_ayah" && (
                      <div className="grid grid-cols-2 gap-2.5 pt-1 sm:grid-cols-4">
                        <div className="space-y-1">
                          <Label htmlFor="tasmee-start-surah" className="text-[0.75rem]">
                            من سورة
                          </Label>
                          <select
                            id="tasmee-start-surah"
                            value={startSurah}
                            onChange={(e) =>
                              handleStartSurahChange(Number(e.target.value))
                            }
                            className="h-9 w-full rounded-md border border-input bg-background px-2 text-[0.8125rem] text-foreground"
                          >
                            {SURAHS.map((s) => (
                              <option key={s.number} value={s.number}>
                                {toArabicNumbers(s.number)}. {s.nameAr}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="tasmee-start-ayah" className="text-[0.75rem]">
                            من الآية
                          </Label>
                          <Input
                            id="tasmee-start-ayah"
                            type="number"
                            min={1}
                            max={startSurahMeta.ayahCount}
                            value={startAyah}
                            onChange={(e) =>
                              setStartAyah(Number(e.target.value) || 1)
                            }
                            className="h-9 tabular-nums"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="tasmee-end-surah" className="text-[0.75rem]">
                            إلى سورة
                          </Label>
                          <select
                            id="tasmee-end-surah"
                            value={endSurah}
                            onChange={(e) =>
                              handleEndSurahChange(Number(e.target.value))
                            }
                            className="h-9 w-full rounded-md border border-input bg-background px-2 text-[0.8125rem] text-foreground"
                          >
                            {SURAHS.filter((s) => s.number >= startSurah).map((s) => (
                              <option key={s.number} value={s.number}>
                                {toArabicNumbers(s.number)}. {s.nameAr}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="tasmee-end-ayah" className="text-[0.75rem]">
                            إلى الآية
                          </Label>
                          <Input
                            id="tasmee-end-ayah"
                            type="number"
                            min={1}
                            max={endSurahMeta.ayahCount}
                            value={endAyah}
                            onChange={(e) =>
                              setEndAyah(
                                Number(e.target.value) || endSurahMeta.ayahCount,
                              )
                            }
                            className="h-9 tabular-nums"
                          />
                        </div>
                      </div>
                    )}

                    {rangeKind === "page_range" && (
                      <div className="grid grid-cols-2 gap-3 pt-1">
                        <div className="space-y-1">
                          <Label htmlFor="tasmee-start-page" className="text-[0.75rem]">
                            من صفحة
                          </Label>
                          <Input
                            id="tasmee-start-page"
                            type="number"
                            min={1}
                            max={604}
                            value={startPageInput}
                            onChange={(e) =>
                              setStartPageInput(Number(e.target.value) || 1)
                            }
                            className="h-9 tabular-nums"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="tasmee-end-page" className="text-[0.75rem]">
                            إلى صفحة
                          </Label>
                          <Input
                            id="tasmee-end-page"
                            type="number"
                            min={1}
                            max={604}
                            value={endPageInput}
                            onChange={(e) =>
                              setEndPageInput(
                                Number(e.target.value) || startPageInput,
                              )
                            }
                            className="h-9 tabular-nums"
                          />
                        </div>
                      </div>
                    )}

                    {rangeKind === "juz" && (
                      <div className="space-y-1 pt-1">
                        <Label htmlFor="tasmee-juz" className="text-[0.75rem]">
                          اختر الجزء
                        </Label>
                        <select
                          id="tasmee-juz"
                          value={selectedJuz}
                          onChange={(e) => setSelectedJuz(Number(e.target.value))}
                          className="h-9 w-full rounded-md border border-input bg-background px-2 text-[0.8125rem] text-foreground"
                        >
                          {JUZ_LIST.map((j) => (
                            <option key={j.number} value={j.number}>
                              {toArabicNumbers(j.number)}. {j.nameAr} (من صفحة{" "}
                              {toArabicNumbers(j.startPage)})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {rangeKind === "weak_spots" && (
                      <div className="space-y-1.5 pt-1">
                        {sortedWeakSpots.length === 0 ? (
                          <p className="text-[0.8125rem] text-muted-foreground">
                            لا توجد مواضع أخطاء مسجلة للمراجعة بعد.
                          </p>
                        ) : (
                          <>
                            {dueSchedule.totalOverdueAyahs > 0 && (
                              <p className="text-[0.75rem] font-medium text-amber-400">
                                آيات مستحقة للمراجعة:{" "}
                                {toArabicNumbers(dueSchedule.totalOverdueAyahs)}
                              </p>
                            )}
                            <select
                              aria-label="اختر موضع خطأ سابق للمراجعة"
                              value={selectedWeakIndex}
                              onChange={(e) =>
                                setSelectedWeakIndex(Number(e.target.value))
                              }
                              className="h-9 w-full rounded-md border border-input bg-background px-2 text-[0.8125rem] text-foreground"
                            >
                              {sortedWeakSpots.map((spot, idx) => {
                                const surahName =
                                  SURAHS[spot.surah - 1]?.nameAr ??
                                  `سورة ${toArabicNumbers(spot.surah)}`;
                                const isDue = overdueAyahKeys.has(
                                  `${spot.surah}:${spot.ayah}`,
                                );
                                return (
                                  <option key={spot.wordKey} value={idx}>
                                    {surahName} — آية {toArabicNumbers(spot.ayah)}{" "}
                                    (أخطاء: {toArabicNumbers(spot.mistakeCount)})
                                    {isDue ? " · مستحق للمراجعة" : ""}
                                  </option>
                                );
                              })}
                            </select>
                          </>
                        )}
                      </div>
                    )}

                      </>
                    )}

                    {rangeError && (
                      <p className="text-[0.75rem] text-destructive" role="alert">
                        {rangeError}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <Label>مستوى الصرامة (التتبع الحي والتدقيق اللاحق)</Label>
                    <RadioGroup
                      value={sensitivity}
                      onValueChange={(v) =>
                        setSensitivity(v as TasmeeSensitivity)
                      }
                      className="grid grid-cols-2 gap-2 sm:grid-cols-4"
                    >
                      {(
                        [
                          {
                            value: "strict",
                            label: "متساهل",
                            description:
                              "يتسامح مع التردد البسيط وتفاوت الحركات القصيرة — أقل تنبيهات خاطئة (موصى به)",
                          },
                          {
                            value: "balanced",
                            label: "متوسط",
                            description:
                              "توازن بين دقة الحفظ والتجويد مع تسامح محدود في الإبدالات الخفيفة",
                          },
                          {
                            value: "sensitive",
                            label: "حساس",
                            description:
                              "يرصد فروق الحركات والمدود وإبدالات الحروف بدقة أعلى",
                          },
                          {
                            value: "very_sensitive",
                            label: "حساس جداً",
                            description:
                              "أقصى صرامة — يحاسب على أدق الفروق الصوتية والتشكيل والمدود",
                          },
                        ] as const
                      ).map((opt) => (
                        <label
                          key={opt.value}
                          htmlFor={`tasmee-sensitivity-${opt.value}`}
                          className="flex cursor-pointer items-start gap-2 rounded-md border border-border bg-secondary/30 px-3 py-2 text-[0.8125rem]"
                        >
                          <RadioGroupItem
                            value={opt.value}
                            id={`tasmee-sensitivity-${opt.value}`}
                            className="mt-0.5"
                          />
                          <span className="flex flex-col gap-0.5">
                            <span>{opt.label}</span>
                            <span className="text-[0.7rem] leading-snug text-muted-foreground">
                              {opt.description}
                            </span>
                          </span>
                        </label>
                      ))}
                    </RadioGroup>
                  </div>

                  {(mode === "follow_along" || detectTajweed) && (
                    <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-[0.8125rem] leading-[1.5] text-amber-700 dark:text-amber-300">
                      <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" />
                      <p>
                        حدود النموذج (TajweedFormer V4): تتبّع موضع التلاوة مباشر،
                        أما أحكام النطق فتُقيّم بعد إنهاء التسميع فقط، وبعض الفحوص الحالية تجريبية
                        وتحتاج إلى مراجعة معلّم. لا يوفّر المحرك تقييماً معايراً للتفخيم والغنّة،
                        لذلك تبقيان ضمن قواعد التجويد في المصحف دون تنبيه آلي.
                      </p>
                    </div>
                  )}

                  <div className="rounded-md border border-border">
                    <button
                      type="button"
                      onClick={() => setAdvancedOpen((v) => !v)}
                      className="flex w-full items-center justify-between px-3 py-2 text-[0.8125rem] font-medium text-foreground hover:bg-secondary/30"
                    >
                      <span className="flex items-center gap-1.5">
                        <SparklesIcon className="size-3.5 text-primary" />
                        استثناء اللثغة (أعذار النطق)
                        {exemptLetters.length > 0 && (
                          <span className="text-[0.75rem] text-primary">
                            ({exemptLetters.join("، ")})
                          </span>
                        )}
                      </span>
                      <ChevronDownIcon
                        className={`size-4 transition-transform ${
                          advancedOpen ? "rotate-180" : ""
                        }`}
                      />
                    </button>
                    {advancedOpen && (
                      <div className="space-y-2 border-t border-border px-3 py-2.5">
                        <p className="text-[0.75rem] text-muted-foreground">
                          اختر حتى ٣ حروف لتخفيف عقوبة الإبدال عنها في طبقة المقارنة:
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {LISP_CANDIDATE_LETTERS.map((letter) => {
                            const selected = exemptLetters.includes(letter);
                            return (
                              <Button
                                key={letter}
                                type="button"
                                size="sm"
                                variant={selected ? "default" : "outline"}
                                onClick={() => toggleExemptLetter(letter)}
                                className="h-7 min-w-8 px-2 text-[0.8125rem]"
                              >
                                {letter}
                              </Button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>


                  <div className="space-y-2 text-[0.8125rem]">
                    <Label>إعدادات خاصة لكل وضع تسميع</Label>
                    {mode === "strict_hide" && (
                      <>
                        <label className="flex cursor-pointer items-center justify-between rounded-md border border-border bg-secondary/20 px-3 py-2">
                          <span className="flex flex-col gap-0.5">
                            <span>تفعيل التجويد</span>
                            <span className="text-[0.75rem] text-muted-foreground">
                              يفعّل الفحوص الصوتية التجريبية (فروق الحروف والحركات والمدّ والقلقلة)؛ وتحتاج نتائجها إلى مراجعة معلّم ولا تُعد أحكاماً معتمدة. فحص الشدة (gem) مُعطّل لارتفاع الإنذارات الكاذبة، والتفخيم والغنّة غير معايرين ولا يُنبّه عليهما آلياً.
                            </span>
                          </span>
                          <input
                            type="checkbox"
                            checked={detectTajweed}
                            onChange={(e) => setDetectTajweed(e.target.checked)}
                            className="size-4 accent-primary"
                          />
                        </label>
                        <label className="flex cursor-pointer items-center justify-between rounded-md border border-border bg-secondary/20 px-3 py-2">
                          <span className="flex flex-col gap-0.5">
                            <span>فحص المد (تجريبي)</span>
                            <span className="text-[0.75rem] text-muted-foreground">
                              مفتاح مستقل لفحص مقدار المد دون تفعيل بقية فحوص التجويد.
                            </span>
                          </span>
                          <input
                            type="checkbox"
                            checked={checkMadd}
                            onChange={(e) => setCheckMadd(e.target.checked)}
                            className="size-4 accent-primary"
                          />
                        </label>
                        <label className="flex cursor-pointer items-center justify-between rounded-md border-purple-500/40 bg-purple-500/10 px-3 py-2 text-purple-700 dark:text-purple-300">
                          <span>المساعدة التلقائية عند الصمت (٣–٥ ثوانٍ)</span>
                          <input
                            type="checkbox"
                            checked={autoHintOnSilence}
                            onChange={(e) => setAutoHintOnSilence(e.target.checked)}
                            className="size-4 accent-purple-600"
                          />
                        </label>
                      </>
                    )}
                    {mode === "testing_sheikh" && (
                      <>
                        <label className="flex cursor-pointer items-center justify-between rounded-md border border-border bg-secondary/20 px-3 py-2">
                          <span>تفعيل التجويد</span>
                          <input
                            type="checkbox"
                            checked={detectTajweed}
                            onChange={(e) => setDetectTajweed(e.target.checked)}
                            className="size-4 accent-primary"
                          />
                        </label>
                        <label className="flex cursor-pointer items-center justify-between rounded-md border border-border bg-secondary/20 px-3 py-2">
                          <span>فحص المد (تجريبي)</span>
                          <input
                            type="checkbox"
                            checked={checkMadd}
                            onChange={(e) => setCheckMadd(e.target.checked)}
                            className="size-4 accent-primary"
                          />
                        </label>
                    {mode === "testing_sheikh" && (
                      <>
                        <label className="flex cursor-pointer items-center justify-between rounded-md border border-border bg-secondary/20 px-3 py-2">
                          <span>اختبار المقاطع المتفرقة (آيتان لكل موضع)</span>
                          <input
                            type="checkbox"
                            checked={sheikhQuizEnabled}
                            onChange={(e) =>
                              setSheikhQuizEnabled(e.target.checked)
                            }
                            className="size-4 accent-primary"
                          />
                        </label>
                        {sheikhQuizEnabled && (
                          <label className="flex items-center justify-between rounded-md border border-border bg-secondary/20 px-3 py-2">
                            <span>عدد الأسئلة (٤–١٠)</span>
                            <Input
                              type="number"
                              min={4}
                              max={10}
                              value={sheikhQuestionCount}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                if (Number.isFinite(val)) {
                                  setSheikhQuestionCount(
                                    Math.min(10, Math.max(4, Math.round(val))),
                                  );
                                }
                              }}
                              className="h-7 w-16 text-center tabular-nums"
                            />
                          </label>
                        )}
                        <label className="flex cursor-pointer items-center justify-between rounded-md border border-border bg-secondary/20 px-3 py-2">
                          <span>كشف أول كلمتين من كل {sheikhQuizEnabled ? "سؤال" : "آية"}</span>
                          <input
                            type="checkbox"
                            checked={sheikhRevealFirstWords}
                            onChange={(e) =>
                              setSheikhRevealFirstWords(e.target.checked)
                            }
                            className="size-4 accent-primary"
                          />
                        </label>
                      </>
                    )}
                      </>
                    )}
                    {mode === "follow_along" && (
                      <p className="rounded-md border border-border bg-secondary/20 px-3 py-2 text-muted-foreground">
                        تفعيل التجويد مفعّل دائماً في وضع ضبط التلاوة.
                      </p>
                    )}
                    <label className="flex cursor-pointer items-center justify-between gap-3 rounded-md border border-border bg-secondary/20 px-3 py-2">
                      <span className="flex flex-col gap-0.5">
                        <span>تقليل الضجيج المحيط</span>
                        <span className="text-[0.75rem] text-muted-foreground">
                          يفعّل كتم الضجيج في المتصفح فقط عند التلاوة في بيئة صاخبة؛ قد يخفي بعض مخارج الحروف. يُترك معطلاً افتراضياً.
                        </span>
                      </span>
                      <input
                        type="checkbox"
                        checked={noiseSuppression}
                        onChange={(e) => handleNoiseSuppressionChange(e.target.checked)}
                        className="size-4 accent-primary"
                      />
                    </label>
                  </div>

                  <div className="flex items-start gap-2 rounded-md border border-border bg-muted/40 p-2.5 text-[0.8125rem] leading-[1.5] text-muted-foreground">
                    <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-bookmark-multi" />
                    <p>
                      التصحيح الآلي للتسميع أداة مساعدة للتدريب وقد يخطئ، ولا يُعدّ
                      حكماً شرعياً ولا يغني عن التلقي على شيخ متقن.
                    </p>
                  </div>
                </div>
            </TabsContent>

            <TabsContent value="history" className="min-h-0 flex-1 space-y-3 overflow-y-auto pe-1">
              {(() => {
                const sortedSessions = [...recentSessions].sort(
                  (a, b) => b.startedAt - a.startedAt || b.id - a.id,
                );
                return (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-[0.8125rem] font-semibold text-muted-foreground">
                        الجلسات المحفوظة ({toArabicNumbers(sortedSessions.length)})
                      </h3>
                      {sortedSessions.length > 0 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setConfirmDeleteAllOpen(true)}
                          className="h-7 gap-1 px-2 text-xs text-destructive hover:bg-destructive/15 hover:text-destructive"
                        >
                          <Trash2Icon className="size-3.5" />
                          <span>حذف الكل</span>
                        </Button>
                      )}
                    </div>

                    <ScrollArea className="h-64 pe-2">
                      {sortedSessions.length === 0 ? (
                        <p className="text-[0.8125rem] text-muted-foreground">
                          لم تُسجّل جلسات تسميع سابقة بعد.
                        </p>
                      ) : (
                        <div className="space-y-1.5">
                          {sortedSessions.map((sess) => {
                            const surahName =
                              SURAHS[sess.startSurah - 1]?.nameAr ??
                              `سورة ${toArabicNumbers(sess.startSurah)}`;
                            return (
                              <button
                                key={sess.id}
                                type="button"
                                onClick={() => {
                                  onOpenSessionReview(sess.id);
                                  onOpenChange(false);
                                }}
                                className="flex w-full items-center justify-between gap-3 rounded-md border border-border bg-secondary/20 px-3 py-2.5 text-start text-[0.8125rem] transition-colors hover:bg-accent"
                              >
                                <div className="flex flex-col gap-0.5">
                                  <span className="font-medium">
                                    {surahName} ({toArabicNumbers(sess.startAyah)}–
                                    {toArabicNumbers(sess.endAyah)})
                                  </span>
                                  <span className="text-[0.75rem] text-muted-foreground">
                                    {formatSessionDateAr(sess.startedAt)}
                                  </span>
                                </div>
                                <div className="flex items-center gap-2">
                                  {sess.hasAudio && (
                                    <Volume2Icon
                                      className="size-3.5 text-primary"
                                      aria-label="يوجد تسجيل صوتي"
                                    />
                                  )}
                                  <span className="text-muted-foreground tabular-nums">
                                    {sess.accuracyPercent != null
                                      ? `دقة ${toArabicNumbers(Math.round(sess.accuracyPercent))}٪ · `
                                      : ""}
                                    كلمات: {toArabicNumbers(sess.wordsRecited)} ·
                                    أخطاء: {toArabicNumbers(sess.mistakesCount)}
                                    {SESSION_MODE_LABELS_AR[sess.mode] &&
                                      ` · ${SESSION_MODE_LABELS_AR[sess.mode]}`}
                                    {SESSION_SENSITIVITY_LABELS_AR[sess.sensitivity] &&
                                      ` · ${SESSION_SENSITIVITY_LABELS_AR[sess.sensitivity]}`}
                                    {sess.endedAt !== null &&
                                      ` · المدة ${formatSessionDurationMmSs(sess.endedAt - sess.startedAt)}`}
                                  </span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </ScrollArea>
                  </>
                );
              })()}
            </TabsContent>
          </Tabs>

          <DialogFooter className="shrink-0 gap-2 sm:justify-between">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onOpenModelDialog}
            >
              <DownloadIcon className="size-4" />
              {modelStatus === "ready" ? "إدارة النموذج وفحص الصوت" : "تنزيل النموذج"}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                onOpenChange(false);
                onStartSilentPeek?.();
              }}
            >
              <EyeIcon className="size-4" />
              مراجعة صامتة
            </Button>
            <Button
              type="button"
              disabled={isResolvingRange}
              onClick={() => void handleSubmit()}
            >
              <MicIcon className="size-4" />
              {isResolvingRange ? "جارٍ تجهيز النطاق..." : "بدء التسميع"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmDeleteAllOpen} onOpenChange={setConfirmDeleteAllOpen}>
        <DialogContent dir="rtl" className="flex max-h-[85dvh] flex-col overflow-hidden sm:max-w-md">
          <DialogHeader className="shrink-0">
            <DialogTitle>حذف جميع الجلسات</DialogTitle>
            <DialogDescription>
              سيتم حذف جميع جلسات التسميع السابقة وتسجيلاتها الصوتية ومواضع الضعف
              نهائياً. لا يمكن التراجع عن هذه العملية.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="shrink-0 gap-2 sm:justify-end">
            <Button
              type="button"
              variant="outline"
              disabled={isDeletingAll}
              onClick={() => setConfirmDeleteAllOpen(false)}
            >
              إلغاء
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={isDeletingAll}
              onClick={async () => {
                setIsDeletingAll(true);
                try {
                  await onDeleteAllSessions();
                  setConfirmDeleteAllOpen(false);
                } finally {
                  setIsDeletingAll(false);
                }
              }}
            >
              {isDeletingAll ? "جارٍ الحذف..." : "حذف الكل نهائياً"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
