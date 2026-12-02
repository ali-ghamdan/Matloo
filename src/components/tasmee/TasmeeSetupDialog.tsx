import { useState } from "react";
import {
  AlertTriangleIcon,
  DownloadIcon,
  HistoryIcon,
  MicIcon,
  Volume2Icon,
} from "lucide-react";
import type { AyahTeleportTarget } from "@/components/search/HizbRubuTab";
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
import { SURAHS } from "@/data/quran-metadata";
import type { ModelStatus, TasmeeStartConfig } from "@/hooks/useTasmeeSession";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import type { CalibrationContextSummary } from "@/lib/tasmee-feedback";
import type {
  TasmeeMaskStyle,
  TasmeeMode,
  TasmeeSensitivity,
  TasmeeSessionRecord,
  WeakSpotRecord,
} from "@/lib/ipc";

export interface TasmeeSetupDialogProps {
  open: boolean;
  currentPage: number;
  modelStatus: ModelStatus;
  calibrationSummary?: CalibrationContextSummary | null;
  recentSessions: readonly TasmeeSessionRecord[];
  weakSpots: readonly WeakSpotRecord[];
  onOpenChange: (open: boolean) => void;
  onOpenModelDialog: () => void;
  onStartSession: (config: TasmeeStartConfig) => void;
  onJumpToAyah: (target: AyahTeleportTarget) => void;
  onOpenSessionReview: (sessionId: number) => void;
}

export function TasmeeSetupDialog({
  open,
  currentPage,
  modelStatus,
  calibrationSummary = null,
  recentSessions,
  weakSpots,
  onOpenChange,
  onOpenModelDialog,
  onStartSession,
  onJumpToAyah,
  onOpenSessionReview,
}: TasmeeSetupDialogProps) {
  const [mode, setMode] = useState<TasmeeMode>("strict_hide");
  const [maskStyle, setMaskStyle] = useState<TasmeeMaskStyle>("hide");
  const [sensitivity, setSensitivity] = useState<TasmeeSensitivity>("strict");
  const [surahNumber, setSurahNumber] = useState<number>(1);
  const [startAyah, setStartAyah] = useState<number>(1);
  const [endAyah, setEndAyah] = useState<number>(7);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [detectTajweed, setDetectTajweed] = useState<boolean>(false);
  const [includeUnverifiedChecks, setIncludeUnverifiedChecks] =
    useState<boolean>(false);

  const selectedSurah = SURAHS[surahNumber - 1] ?? SURAHS[0];

  const handleSurahChange = (nextSurah: number) => {
    const safe = Math.min(114, Math.max(1, nextSurah));
    const meta = SURAHS[safe - 1] ?? SURAHS[0];
    setSurahNumber(safe);
    setStartAyah(1);
    setEndAyah(meta.ayahCount);
  };

  const handleSubmit = () => {
    const clampedStart = Math.min(
      selectedSurah.ayahCount,
      Math.max(1, startAyah),
    );
    const clampedEnd = Math.min(
      selectedSurah.ayahCount,
      Math.max(clampedStart, endAyah),
    );

    onStartSession({
      mode,
      rangeType:
        clampedStart === 1 && clampedEnd === selectedSurah.ayahCount
          ? "surah"
          : "ayah_range",
      startPage: selectedSurah.startPage ?? currentPage,
      endPage: null,
      startSurah: selectedSurah.number,
      startAyah: clampedStart,
      endSurah: selectedSurah.number,
      endAyah: clampedEnd,
      maskStyle: mode === "follow_along" ? "none" : maskStyle,
      sensitivity,
      holdOnMistake: true,
      detectTajweed,
      includeUnverifiedChecks,
      soundEnabled,
    });
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg" dir="rtl">
        <DialogHeader>
          <DialogTitle>التسميع الذكي المحلي</DialogTitle>
          <DialogDescription>
            اختر وضع التسميع والنطاق المطلوب لبدء جلسة تلاوة محلية عبر TajweedFormer v4.
          </DialogDescription>
        </DialogHeader>

        <Tabs defaultValue="setup" className="space-y-4">
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="setup">إعداد الجلسة</TabsTrigger>
            <TabsTrigger value="history">
              <HistoryIcon className="me-1.5 size-3.5" />
              السجل والمواضع الضعيفة
            </TabsTrigger>
          </TabsList>

          <TabsContent value="setup" className="space-y-4">
            <div className="space-y-2">
              <Label>وضع التسميع</Label>
              <RadioGroup
                value={mode}
                onValueChange={(v) => setMode(v as TasmeeMode)}
                className="grid grid-cols-3 gap-2"
              >
                <label className="flex cursor-pointer items-center gap-2 rounded-md border border-border bg-secondary/30 px-3 py-2 text-[0.8125rem]">
                  <RadioGroupItem value="strict_hide" />
                  <span>حفظ مخفي</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2 rounded-md border border-border bg-secondary/30 px-3 py-2 text-[0.8125rem]">
                  <RadioGroupItem value="testing_sheikh" />
                  <span>اختبار</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2 rounded-md border border-border bg-secondary/30 px-3 py-2 text-[0.8125rem]">
                  <RadioGroupItem value="follow_along" />
                  <span>متابعة</span>
                </label>
              </RadioGroup>
            </div>

            {mode !== "follow_along" && (
              <div className="space-y-2">
                <Label>نمط إخفاء الكلمات</Label>
                <RadioGroup
                  value={maskStyle}
                  onValueChange={(v) => setMaskStyle(v as TasmeeMaskStyle)}
                  className="grid grid-cols-2 gap-2"
                >
                  <label className="flex cursor-pointer items-center gap-2 rounded-md border border-border bg-secondary/30 px-3 py-2 text-[0.8125rem]">
                    <RadioGroupItem value="blur" />
                    <span>تعتيم (Blur)</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 rounded-md border border-border bg-secondary/30 px-3 py-2 text-[0.8125rem]">
                    <RadioGroupItem value="hide" />
                    <span>إخفاء كامل</span>
                  </label>
                </RadioGroup>
              </div>
            )}

            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-3 space-y-1.5 sm:col-span-1">
                <Label htmlFor="tasmee-surah">السورة</Label>
                <select
                  id="tasmee-surah"
                  value={surahNumber}
                  onChange={(e) => handleSurahChange(Number(e.target.value))}
                  className="h-9 w-full rounded-md border border-input bg-background px-2 text-[0.875rem] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {SURAHS.map((s) => (
                    <option key={s.number} value={s.number}>
                      {toArabicNumbers(s.number)}. {s.nameAr}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tasmee-start-ayah">من الآية</Label>
                <Input
                  id="tasmee-start-ayah"
                  type="number"
                  min={1}
                  max={selectedSurah.ayahCount}
                  value={startAyah}
                  onChange={(e) => setStartAyah(Number(e.target.value) || 1)}
                  className="tabular-nums"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tasmee-end-ayah">إلى الآية</Label>
                <Input
                  id="tasmee-end-ayah"
                  type="number"
                  min={1}
                  max={selectedSurah.ayahCount}
                  value={endAyah}
                  onChange={(e) =>
                    setEndAyah(Number(e.target.value) || selectedSurah.ayahCount)
                  }
                  className="tabular-nums"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="tasmee-sensitivity">حساسية التنبيه</Label>
              <select
                id="tasmee-sensitivity"
                value={sensitivity}
                onChange={(e) =>
                  setSensitivity(e.target.value as TasmeeSensitivity)
                }
                className="h-9 w-full rounded-md border border-input bg-background px-2 text-[0.875rem] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="strict">دقيق — أقل تنبيهات خاطئة (موصى به)</option>
                <option value="balanced">متوازن</option>
                <option value="sensitive">حساس</option>
                <option value="very_sensitive">حساس جداً</option>
              </select>
            </div>

            <div className="space-y-2 text-[0.8125rem]">
              <label className="flex cursor-pointer items-center justify-between rounded-md border border-border bg-secondary/20 px-3 py-2">
                <span>التنبيه الصوتي عند الخطأ أو التحذير</span>
                <input
                  type="checkbox"
                  checked={soundEnabled}
                  onChange={(e) => setSoundEnabled(e.target.checked)}
                  className="size-4 accent-primary"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between rounded-md border border-border bg-secondary/20 px-3 py-2">
                <span>تفعيل فحص القلقلة (تجريبي)</span>
                <input
                  type="checkbox"
                  checked={detectTajweed}
                  onChange={(e) => setDetectTajweed(e.target.checked)}
                  className="size-4 accent-primary"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between rounded-md border border-border bg-secondary/20 px-3 py-2">
                <span>فحص التلاوة المتقدم بعد كل آية (تجريبي)</span>
                <input
                  type="checkbox"
                  checked={includeUnverifiedChecks}
                  onChange={(e) => setIncludeUnverifiedChecks(e.target.checked)}
                  className="size-4 accent-primary"
                />
              </label>

              {calibrationSummary &&
                calibrationSummary.hasCalibration &&
                !calibrationSummary.hasValidatedSites && (
                  <p className="rounded-md border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[0.75rem] leading-relaxed text-amber-200">
                    إصدار النموذج الحالي يوفّر عتبات تجريبية غير موثّقة بعد؛
                    لتظهر تنبيهات الأخطاء يلزم تفعيل الخيار التجريبي أعلاه.
                  </p>
                )}
            </div>

            <div className="flex items-start gap-2 rounded-md border border-border bg-muted/40 p-2.5 text-[0.8125rem] leading-[1.5] text-muted-foreground">
              <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-bookmark-multi" />
              <p>
                التصحيح الآلي للتسميع أداة مساعدة للتدريب وقد يخطئ، ولا يُعدّ حكماً
                شرعياً ولا يغني عن التلقي على شيخ متقن.
              </p>
            </div>
          </TabsContent>

          <TabsContent value="history" className="space-y-3">
            <ScrollArea className="h-64 pe-2">
              <div className="space-y-4">
                <section className="space-y-2">
                  <h3 className="text-[0.8125rem] font-semibold text-muted-foreground">
                    المواضع الضعيفة ({toArabicNumbers(weakSpots.length)})
                  </h3>
                  {weakSpots.length === 0 ? (
                    <p className="text-[0.8125rem] text-muted-foreground">
                      لا توجد مواضع ضعيفة مسجلة بعد.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {weakSpots.map((spot) => {
                        const surahName =
                          SURAHS[spot.surah - 1]?.nameAr ?? `سورة ${toArabicNumbers(spot.surah)}`;
                        const page =
                          spot.pageNumber ?? SURAHS[spot.surah - 1]?.startPage ?? 1;
                        return (
                          <button
                            key={spot.wordKey}
                            type="button"
                            onClick={() => {
                              onJumpToAyah({
                                surah: spot.surah,
                                ayah: spot.ayah,
                                page,
                              });
                              onOpenChange(false);
                            }}
                            className="flex w-full items-center justify-between rounded-md border border-border bg-secondary/30 px-3 py-2 text-start text-[0.8125rem] hover:bg-accent"
                          >
                            <span>
                              {surahName} — آية {toArabicNumbers(spot.ayah)} (كلمة{" "}
                              {toArabicNumbers(spot.wordIndex)})
                            </span>
                            <span className="text-muted-foreground tabular-nums">
                              أخطاء: {toArabicNumbers(spot.mistakeCount)} · تلميحات:{" "}
                              {toArabicNumbers(spot.peekCount)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </section>

                <section className="space-y-2">
                  <h3 className="text-[0.8125rem] font-semibold text-muted-foreground">
                    أحدث الجلسات ({toArabicNumbers(recentSessions.length)})
                  </h3>
                  {recentSessions.length === 0 ? (
                    <p className="text-[0.8125rem] text-muted-foreground">
                      لم تُسجّل جلسات تسميع سابقة بعد.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {recentSessions.map((sess) => {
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
                            className="flex w-full items-center justify-between gap-2 rounded-md border border-border bg-secondary/20 px-3 py-2 text-start text-[0.8125rem] transition-colors hover:bg-secondary/40"
                          >
                            <span className="flex items-center gap-1.5">
                              <span>
                                {surahName} ({toArabicNumbers(sess.startAyah)}–
                                {toArabicNumbers(sess.endAyah)})
                              </span>
                              {sess.hasAudio && (
                                <Volume2Icon
                                  className="size-3.5 text-primary"
                                  aria-label="يوجد تسجيل صوتي"
                                />
                              )}
                            </span>
                            <span className="flex items-center gap-2">
                              <span className="text-muted-foreground tabular-nums">
                                كلمات: {toArabicNumbers(sess.wordsRecited)} ·
                                أخطاء: {toArabicNumbers(sess.mistakesCount)}
                              </span>
                              <span className="text-xs text-primary">
                                مراجعة الجلسة
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>
            </ScrollArea>
          </TabsContent>
        </Tabs>

        <DialogFooter className="gap-2 sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onOpenModelDialog}
          >
            <DownloadIcon className="size-4" />
            {modelStatus === "ready" ? "حالة النموذج (جاهز)" : "إدارة النموذج"}
          </Button>
          <Button type="button" onClick={handleSubmit}>
            <MicIcon className="size-4" />
            بدء التسميع
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
