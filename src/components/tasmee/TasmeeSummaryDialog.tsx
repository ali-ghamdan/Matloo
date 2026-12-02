import { CheckCircle2Icon } from "lucide-react";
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
  type TasmeeSessionSummary,
} from "@/hooks/useTasmeeSession";
import { toArabicNumbers } from "@/lib/arabic-numbers";

export interface TasmeeSummaryDialogProps {
  summary: TasmeeSessionSummary | null;
  onClose: () => void;
  onDismissFlag: (wordKey: string, ruleClass?: string) => void;
  onJumpToPage: (page: number) => void;
}

export function TasmeeSummaryDialog({
  summary,
  onClose,
  onDismissFlag,
  onJumpToPage,
}: TasmeeSummaryDialogProps) {
  return (
    <Dialog open={summary !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md" dir="rtl">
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
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-md border border-border bg-secondary/30 p-2.5">
                <p className="text-[0.8125rem] text-muted-foreground">الكلمات</p>
                <p className="text-[1.125rem] font-semibold tabular-nums">
                  {toArabicNumbers(summary.wordsRecited)}/{toArabicNumbers(summary.totalWords)}
                </p>
              </div>
              <div className="rounded-md border border-border bg-secondary/30 p-2.5">
                <p className="text-[0.8125rem] text-muted-foreground">التنبيهات</p>
                <p className="text-[1.125rem] font-semibold text-destructive tabular-nums">
                  {toArabicNumbers(summary.mistakesCount)}
                </p>
              </div>
              <div className="rounded-md border border-border bg-secondary/30 p-2.5">
                <p className="text-[0.8125rem] text-muted-foreground">التلميحات</p>
                <p className="text-[1.125rem] font-semibold tabular-nums">
                  {toArabicNumbers(summary.peeksCount)}
                </p>
              </div>
            </div>

            {summary.flags.length > 0 && (
              <ScrollArea className="max-h-48 pe-2">
                <div className="space-y-1.5">
                  {summary.flags.map((flag) => {
                    const surah = SURAHS[flag.surah - 1];
                    return (
                      <div
                        key={`${flag.wordKey}::${flag.ruleClass}`}
                        className="flex items-center justify-between gap-2 rounded-md border border-border bg-secondary/20 px-3 py-2 text-[0.8125rem]"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (surah) {
                              onJumpToPage(surah.startPage);
                            }
                            onClose();
                          }}
                          className="text-start hover:underline"
                        >
                          <p className="font-medium text-foreground">
                            {surah?.nameAr ?? `سورة ${toArabicNumbers(flag.surah)}`} — آية{" "}
                            {toArabicNumbers(flag.ayah)} (كلمة{" "}
                            {toArabicNumbers(flag.wordNumber)})
                          </p>
                          <p className="text-muted-foreground">
                            {getRuleLabelAr(flag.ruleClass)}
                            {(flag.status === "unverified" ||
                              flag.status === "experimental") && (
                              <span className="ms-1.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[0.6875rem] text-amber-300">
                                غير موثّق بعد
                              </span>
                            )}
                          </p>
                        </button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => onDismissFlag(flag.wordKey, flag.ruleClass)}
                        >
                          تجاهل
                        </Button>
                      </div>
                    );
                  })}
                </div>
              </ScrollArea>
            )}
          </div>
        )}

        <DialogFooter>
          <Button type="button" onClick={onClose}>
            تم
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
