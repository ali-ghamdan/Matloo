import { useMemo } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SURAHS } from "@/data/quran-metadata";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import {
  describeQiraatRule,
  getQiraatLegend,
  getQiraatWordRules,
  hasQiraatKhilaf,
  type QiraatLegendItem,
} from "@/lib/qiraat-tajweed";

export interface QiraatInspectorAyahTarget {
  readonly surah: number;
  readonly ayah: number;
  readonly page: number;
}

export interface QiraatInspectorDialogProps {
  open: boolean;
  activeMushafId: string;
  mushafNameAr: string;
  targetAyahs: readonly QiraatInspectorAyahTarget[];
  onOpenChange: (open: boolean) => void;
}

function formatLetterSpanAr(firstLetter: number, lastLetter: number): string {
  if (firstLetter === -1 || lastLetter === -1) {
    return "الكلمة كاملة";
  }
  if (firstLetter === lastLetter) {
    return `الحرف ${toArabicNumbers(firstLetter)}`;
  }
  return `الأحرف ${toArabicNumbers(firstLetter)}–${toArabicNumbers(lastLetter)}`;
}

export function QiraatInspectorDialog({
  open,
  activeMushafId,
  mushafNameAr,
  targetAyahs,
  onOpenChange,
}: QiraatInspectorDialogProps) {
  const legend = useMemo(
    () => getQiraatLegend(activeMushafId),
    [activeMushafId],
  );

  const legendByRule = useMemo(() => {
    const map = new Map<string, QiraatLegendItem>();
    for (const item of legend) {
      map.set(item.rule, item);
    }
    return map;
  }, [legend]);

  const ayahEntries = useMemo(
    () =>
      targetAyahs.map((target) => {
        const surahMeta = SURAHS[target.surah - 1];
        const surahName = surahMeta?.nameAr ?? `سورة ${toArabicNumbers(target.surah)}`;
        const isKhilafMarked = hasQiraatKhilaf(
          activeMushafId,
          target.surah,
          target.ayah,
        );
        const rules = getQiraatWordRules(
          activeMushafId,
          target.surah,
          target.ayah,
        );
        return {
          ...target,
          surahName,
          isKhilafMarked,
          rules,
        };
      }),
    [activeMushafId, targetAyahs],
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        dir="rtl"
        className="flex max-h-[82vh] max-w-2xl flex-col gap-4 overflow-hidden"
      >
        <DialogHeader className="text-start">
          <DialogTitle>أحكام الرواية والخلاف — {mushafNameAr}</DialogTitle>
          <DialogDescription>
            بيان مواضع الخلاف والأحكام التجويدية الخاصة بهذه الرواية مقارنةً برواية حفص عن عاصم.
          </DialogDescription>
        </DialogHeader>

        <ScrollArea className="min-h-0 flex-1 pe-3">
          <div className="space-y-5 pb-2">
            {ayahEntries.map((entry) => (
              <section
                key={`${entry.surah}:${entry.ayah}`}
                className="space-y-2.5 rounded-lg border border-border/70 bg-card/50 p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-foreground">
                    سورة {entry.surahName} — الآية {toArabicNumbers(entry.ayah)}
                  </h3>
                  {entry.isKhilafMarked && (
                    <span className="rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-medium text-sky-400">
                      موضع خلاف عن حفص
                    </span>
                  )}
                </div>

                {entry.rules.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {entry.isKhilafMarked
                      ? "موضع اختلاف في عدّ الآيات عن حفص، ولا توجد أحكام تجويدية خاصة مسجلة في هذه الآية."
                      : "لا توجد أحكام خلاف مسجلة في هذه الآية."}
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {entry.rules.map((item, idx) => {
                      const leg = legendByRule.get(item.rule);
                      const desc = describeQiraatRule(item.rule);
                      const dotColor = leg?.darkColor ?? "#38BDF8";
                      const titleAr = leg?.arabic ?? item.rule;
                      const letterSpan = formatLetterSpanAr(
                        item.firstLetter,
                        item.lastLetter,
                      );

                      return (
                        <li
                          key={`${item.word}:${item.code}:${idx}`}
                          className="rounded-md border border-border/50 bg-background/60 p-2.5 text-xs"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              aria-hidden="true"
                              className="size-2.5 shrink-0 rounded-full"
                              style={{ backgroundColor: dotColor }}
                            />
                            <span className="font-semibold text-foreground">
                              {titleAr}
                            </span>
                            <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                              الكلمة {toArabicNumbers(item.word)} · {letterSpan}
                            </span>
                          </div>
                          {desc && (
                            <p
                              dir="ltr"
                              className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground [unicode-bidi:isolate]"
                            >
                              {desc.long}
                            </p>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            ))}

            {legend.length > 0 && (
              <section className="space-y-2.5 border-t border-border/70 pt-4">
                <h3 className="text-sm font-semibold text-foreground">
                  دليل ألوان {mushafNameAr}
                </h3>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {legend.map((item) => (
                    <div
                      key={item.code}
                      className="flex items-start gap-2 rounded-md border border-border/50 bg-card/40 p-2.5 text-xs"
                    >
                      <span
                        aria-hidden="true"
                        className="mt-1 size-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: item.darkColor }}
                      />
                      <div className="min-w-0 space-y-0.5">
                        <div className="font-medium text-foreground">
                          {item.arabic}
                        </div>
                        <div
                          dir="ltr"
                          className="text-[11px] text-muted-foreground [unicode-bidi:isolate]"
                        >
                          {item.short}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
