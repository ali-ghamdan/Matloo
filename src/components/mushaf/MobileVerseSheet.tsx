import { BookOpenTextIcon, CopyIcon, PlayIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { SURAHS } from "@/data/quran-metadata";
import type { SelectedAyah } from "@/hooks/useAyahSelection";
import { toArabicNumbers } from "@/lib/arabic-numbers";

export interface MobileVerseSheetProps {
  ayah: SelectedAyah | null;
  onClose: () => void;
  onCopy: (ayah: SelectedAyah) => void;
  onOpenTafsir: (ayah: SelectedAyah) => void;
  onPlay: (ayah: SelectedAyah) => void;
}

export function MobileVerseSheet({
  ayah,
  onClose,
  onCopy,
  onOpenTafsir,
  onPlay,
}: MobileVerseSheetProps) {
  const open = ayah !== null;
  const heading = ayah
    ? `${
        SURAHS.find((s) => s.number === ayah.surah)?.nameAr ??
        `سورة ${toArabicNumbers(ayah.surah)}`
      } • آية ${toArabicNumbers(ayah.ayah)}`
    : "خيارات الآية";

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
        placement="bottom"
        className="gap-3 px-4 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))]"
      >
        <div className="flex items-center justify-between gap-2">
          <DialogTitle className="truncate text-base font-semibold">
            {heading}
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

        <div className="grid grid-cols-3 gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              if (!ayah) return;
              onCopy(ayah);
              onClose();
            }}
            className="h-14 flex-col gap-1 text-xs"
          >
            <CopyIcon aria-hidden="true" className="size-4 text-primary" />
            <span>نسخ</span>
          </Button>

          <Button
            type="button"
            variant="outline"
            onClick={() => {
              if (!ayah) return;
              onOpenTafsir(ayah);
              onClose();
            }}
            className="h-14 flex-col gap-1 text-xs"
          >
            <BookOpenTextIcon aria-hidden="true" className="size-4 text-primary" />
            <span>تفسير</span>
          </Button>

          <Button
            type="button"
            variant="outline"
            onClick={() => {
              if (!ayah) return;
              onPlay(ayah);
              onClose();
            }}
            className="h-14 flex-col gap-1 text-xs"
          >
            <PlayIcon aria-hidden="true" className="size-4 text-primary" />
            <span>تشغيل</span>
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
