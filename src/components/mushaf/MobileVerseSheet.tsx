import { XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { SURAHS } from "@/data/quran-metadata";
import type { SelectedAyah } from "@/hooks/useAyahSelection";
import { toArabicNumbers } from "@/lib/arabic-numbers";

export interface MobileVerseSheetProps {
  ayahs: readonly SelectedAyah[] | null;
  onClose: () => void;
}

function getSheetHeading(ayahs: readonly SelectedAyah[]): string {
  if (ayahs.length === 1) {
    const only = ayahs[0];
    const surahName =
      SURAHS.find((s) => s.number === only.surah)?.nameAr ??
      `سورة ${toArabicNumbers(only.surah)}`;
    return `${surahName} • آية ${toArabicNumbers(only.ayah)}`;
  }
  return `${toArabicNumbers(ayahs.length)} آيات محددة`;
}

export function MobileVerseSheet({ ayahs, onClose }: MobileVerseSheetProps) {
  const open = ayahs !== null && ayahs.length > 0;

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          onClose();
        }
      }}
    >
      <DialogContent
        dir="rtl"
        showCloseButton={false}
        className="inset-x-0 top-auto bottom-0 left-0 flex w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-3 rounded-t-2xl rounded-b-none border-x-0 border-b-0 bg-card px-4 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:max-w-none"
      >
        <div className="flex items-center justify-between gap-2">
          <DialogTitle className="truncate text-base font-semibold">
            {open ? getSheetHeading(ayahs) : "خيارات الآية"}
          </DialogTitle>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label="إغلاق نافذة الآية"
            className="size-10 shrink-0 text-muted-foreground"
          >
            <XIcon aria-hidden="true" className="size-5" />
          </Button>
        </div>

        <p className="py-4 text-center text-sm text-muted-foreground">
          سيتم إضافة إجراءات الآية في التحديث القادم.
        </p>
      </DialogContent>
    </Dialog>
  );
}
