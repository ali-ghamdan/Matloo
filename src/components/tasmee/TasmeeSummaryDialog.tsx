import { useMemo, useState } from "react";
import { CheckCircle2Icon, BookOpenIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SURAHS } from "@/data/quran-metadata";
import {
  getRuleLabelAr,
  type TasmeeFlagItem,
  type TasmeeSessionSummary,
} from "@/hooks/useTasmeeSession";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import {
  highlightUthmanicWordLetters,
  phonemeIdsToArabic,
} from "@/lib/tasmee-phoneme-arabic";
import { cn } from "@/lib/utils";

export interface TasmeeSummaryDialogProps {
  summary: TasmeeSessionSummary | null;
  onClose: () => void;
  onDismissFlag: (wordKey: string, ruleClass?: string) => void;
  onJumpToPage: (page: number) => void;
}

function findSelectedWordInfo(
  summary: TasmeeSessionSummary | null,
  selectedFlag: TasmeeFlagItem | null,
) {
  if (!summary || !selectedFlag) return null;
  for (const ayah of summary.ayahs) {
    const word = ayah.words.find((w) => w.wordKey === selectedFlag.wordKey);
    if (word) {
      return { ayah, word };
    }
  }
  return null;
}

function renderHighlightedWord(
  textUthmani: string,
  expectedTokenIds: readonly number[],
  flag: TasmeeFlagItem,
) {
  const segments = highlightUthmanicWordLetters(
    textUthmani,
    flag.expectedUnits ?? expectedTokenIds,
    flag.predictedUnits ?? [],
    flag.severity,
    flag.siteConsonantOffset,
  );
  return segments.map((seg, idx) => {
    if (seg.status === "error") {
      return (
        <span
          key={idx}
          className="rounded bg-destructive/25 px-0.5 text-destructive underline decoration-destructive/80 decoration-2 underline-offset-4"
        >
          {seg.text}
        </span>
      );
    }
    if (seg.status === "warning") {
      return (
        <span
          key={idx}
          className="rounded bg-amber-500/20 px-0.5 text-amber-300 underline decoration-amber-400/80 decoration-2 underline-offset-4"
        >
          {seg.text}
        </span>
      );
    }
    return <span key={idx}>{seg.text}</span>;
  });
}

export function TasmeeSummaryDialog({
  summary,
  onClose,
  onDismissFlag,
  onJumpToPage,
}: TasmeeSummaryDialogProps) {
  const [selectedFlagKey, setSelectedFlagKey] = useState<string | null>(null);

  const flagsByWordKey = useMemo(() => {
    const map = new Map<string, TasmeeFlagItem>();
    if (!summary) return map;
    for (const flag of summary.flags) {
      const existing = map.get(flag.wordKey);
      if (!existing || (existing.severity === "amber" && flag.severity === "red")) {
        map.set(flag.wordKey, flag);
      }
    }
    return map;
  }, [summary]);

  const selectedFlag = useMemo(() => {
    if (!summary || summary.flags.length === 0) return null;
    if (selectedFlagKey) {
      const found = summary.flags.find(
        (f) => `${f.wordKey}::${f.ruleClass}` === selectedFlagKey,
      );
      if (found) return found;
    }
    return summary.flags[0] ?? null;
  }, [selectedFlagKey, summary]);

  const masteryPct = useMemo(() => {
    if (!summary || summary.wordsRecited === 0) return 0;
    const errorWords = new Set(
      summary.flags.filter((f) => f.severity === "red").map((f) => f.wordKey),
    ).size;
    const clean = Math.max(0, summary.wordsRecited - errorWords);
    return Math.round((clean / summary.wordsRecited) * 100);
  }, [summary]);

  const selectedWordInfo = findSelectedWordInfo(summary, selectedFlag);

  return (
    <Dialog open={summary !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="flex max-h-[85vh] flex-col gap-4 sm:max-w-2xl"
        dir="rtl"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CheckCircle2Icon className="size-5 text-primary" />
            ملخص جلسة التسميع
          </DialogTitle>
          <DialogDescription>
            النتائج التالية مساعدة للتدريب فقط ولا تُعدّ حكماً شرعياً على التلاوة.
          </DialogDescription>
        </DialogHeader>

        {summary && (
          <div className="flex min-h-0 flex-1 flex-col gap-4">
            <div className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
              <div className="rounded-md border border-border bg-secondary/30 p-2.5">
                <p className="text-[0.8125rem] text-muted-foreground">
                  الكلمات المتلوة
                </p>
                <p className="text-[1.125rem] font-semibold tabular-nums">
                  {toArabicNumbers(summary.wordsRecited)}/
                  {toArabicNumbers(summary.totalWords)}
                </p>
              </div>
              <div className="rounded-md border border-border bg-secondary/30 p-2.5">
                <p className="text-[0.8125rem] text-muted-foreground">
                  نسبة الإتقان
                </p>
                <p className="text-[1.125rem] font-semibold text-primary tabular-nums">
                  {toArabicNumbers(masteryPct)}٪
                </p>
              </div>
              <div className="rounded-md border border-border bg-secondary/30 p-2.5">
                <p className="text-[0.8125rem] text-muted-foreground">
                  التنبيهات والأخطاء
                </p>
                <p className="text-[1.125rem] font-semibold text-destructive tabular-nums">
                  {toArabicNumbers(summary.mistakesCount)}
                </p>
              </div>
              <div className="rounded-md border border-border bg-secondary/30 p-2.5">
                <p className="text-[0.8125rem] text-muted-foreground">
                  التلميحات
                </p>
                <p className="text-[1.125rem] font-semibold tabular-nums">
                  {toArabicNumbers(summary.peeksCount)}
                </p>
              </div>
            </div>

            {summary.ayahs.length > 0 && (
              <ScrollArea className="min-h-0 flex-1 rounded-md border border-border bg-secondary/15 p-4 pe-3">
                <div className="flex flex-col gap-4">
                  {summary.ayahs.map((ayah, idx) => {
                    const prevSurah =
                      idx > 0 ? summary.ayahs[idx - 1].surah : null;
                    const showSurahHeader = ayah.surah !== prevSurah;
                    const surahName =
                      SURAHS[ayah.surah - 1]?.nameAr ??
                      `سورة ${toArabicNumbers(ayah.surah)}`;
                    return (
                      <div
                        key={`${ayah.surah}:${ayah.ayah}`}
                        className="flex flex-col gap-2"
                      >
                        {showSurahHeader && (
                          <div className="border-b border-border/60 pb-1 text-[0.875rem] font-semibold text-primary">
                            {surahName}
                          </div>
                        )}
                        <p className="text-lg leading-[2.4] text-foreground">
                          {ayah.words.map((word) => {
                            const flag = flagsByWordKey.get(word.wordKey);
                            const label =
                              word.textUthmani ||
                              phonemeIdsToArabic(word.expectedTokenIds);
                            if (flag) {
                              const isSelected =
                                selectedFlag &&
                                selectedFlag.wordKey === flag.wordKey &&
                                selectedFlag.ruleClass === flag.ruleClass;
                              return (
                                <button
                                  key={word.wordKey}
                                  type="button"
                                  onClick={() =>
                                    setSelectedFlagKey(
                                      `${flag.wordKey}::${flag.ruleClass}`,
                                    )
                                  }
                                  className={cn(
                                    "mx-0.5 inline-flex items-center rounded px-1 transition-colors hover:bg-secondary/60",
                                    isSelected && "ring-1 ring-primary",
                                  )}
                                >
                                  {renderHighlightedWord(
                                    label,
                                    word.expectedTokenIds,
                                    flag,
                                  )}
                                </button>
                              );
                            }
                            return (
                              <span
                                key={word.wordKey}
                                className={cn(
                                  "mx-0.5",
                                  word.status === "unrecited" &&
                                    "text-muted-foreground/50",
                                )}
                              >
                                {label}
                              </span>
                            );
                          })}
                          <span className="ms-1 text-[0.9375rem] text-muted-foreground">
                            ﴿{toArabicNumbers(ayah.ayah)}﴾
                          </span>
                        </p>
                      </div>
                    );
                  })}
                </div>
              </ScrollArea>
            )}

            {selectedFlag && (
              <div className="flex flex-col gap-3 rounded-md border border-border bg-secondary/25 p-3 text-[0.875rem]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-foreground">
                      {SURAHS[selectedFlag.surah - 1]?.nameAr ??
                        `سورة ${toArabicNumbers(selectedFlag.surah)}`}{" "}
                      — آية {toArabicNumbers(selectedFlag.ayah)} (كلمة{" "}
                      {toArabicNumbers(selectedFlag.wordNumber)})
                    </span>
                    <span className="text-muted-foreground">
                      {getRuleLabelAr(selectedFlag.ruleClass)}
                    </span>
                    {(selectedFlag.status === "unverified" ||
                      selectedFlag.status === "experimental") && (
                      <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[0.6875rem] text-amber-300">
                        غير موثّق بعد
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        const targetPage =
                          selectedWordInfo?.ayah.page ??
                          SURAHS[selectedFlag.surah - 1]?.startPage ??
                          1;
                        onJumpToPage(targetPage);
                        onClose();
                      }}
                    >
                      <BookOpenIcon className="me-1.5 size-3.5" />
                      الانتقال في المصحف
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        onDismissFlag(
                          selectedFlag.wordKey,
                          selectedFlag.ruleClass,
                        )
                      }
                    >
                      تجاهل
                    </Button>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="rounded border border-border/60 bg-background/40 px-3 py-2">
                    <p className="text-[0.75rem] text-muted-foreground">
                      الكلمة المطلوبة
                    </p>
                    <p className="text-base font-medium text-foreground">
                      {selectedWordInfo
                        ? renderHighlightedWord(
                            selectedWordInfo.word.textUthmani ||
                              phonemeIdsToArabic(
                                selectedWordInfo.word.expectedTokenIds,
                              ),
                            selectedWordInfo.word.expectedTokenIds,
                            selectedFlag,
                          )
                        : phonemeIdsToArabic(selectedFlag.expectedUnits ?? [])}
                    </p>
                  </div>
                  <div className="rounded border border-border/60 bg-background/40 px-3 py-2">
                    <p className="text-[0.75rem] text-muted-foreground">
                      ما سُمع
                    </p>
                    <p className="text-base font-medium text-foreground">
                      {selectedFlag.predictedUnits &&
                      selectedFlag.predictedUnits.length > 0
                        ? phonemeIdsToArabic(selectedFlag.predictedUnits)
                        : "—"}
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          <Button type="button" onClick={onClose}>
            إغلاق
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
