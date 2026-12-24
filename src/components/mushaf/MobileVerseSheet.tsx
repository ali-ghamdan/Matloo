import { useState } from "react";
import {
  BookmarkIcon,
  BookOpenTextIcon,
  ChevronRightIcon,
  CopyIcon,
  GitCompareArrowsIcon,
  ImageIcon,
  ListVideoIcon,
  MicIcon,
  PlayIcon,
  XIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { SURAHS } from "@/data/quran-metadata";
import type { SelectedAyah } from "@/hooks/useAyahSelection";
import type { BookmarkWithItems } from "@/lib/ipc";
import { toArabicNumbers } from "@/lib/arabic-numbers";

export interface MobileVerseSheetProps {
  ayah: SelectedAyah | null;
  bookmarks: readonly BookmarkWithItems[];
  onClose: () => void;
  onCopy: (ayah: SelectedAyah) => void;
  onCopyAsImage: (ayah: SelectedAyah) => void;
  onOpenTafsir: (ayah: SelectedAyah) => void;
  onPlay: (ayah: SelectedAyah) => void;
  onPlayFromHere: (ayah: SelectedAyah) => void;
  onTasmeeFromHere: (ayah: SelectedAyah) => void;
  onAssignBookmark: (bookmarkId: number, ayah: SelectedAyah) => void;
  onOpenBookmarksSidebar: () => void;
  onOpenQiraatInspector?: (ayah: SelectedAyah) => void;
}

export function MobileVerseSheet({
  ayah,
  bookmarks,
  onClose,
  onCopy,
  onCopyAsImage,
  onOpenTafsir,
  onPlay,
  onPlayFromHere,
  onTasmeeFromHere,
  onAssignBookmark,
  onOpenBookmarksSidebar,
  onOpenQiraatInspector,
}: MobileVerseSheetProps) {
  const [view, setView] = useState<"actions" | "bookmarks">("actions");
  const [prevAyahKey, setPrevAyahKey] = useState<string | null>(null);
  const ayahKey = ayah ? `${ayah.surah}:${ayah.ayah}` : null;

  if (ayahKey !== prevAyahKey) {
    setPrevAyahKey(ayahKey);
    if (view !== "actions") {
      setView("actions");
    }
  }

  const open = ayah !== null;
  const heading = ayah
    ? `${
        SURAHS.find((s) => s.number === ayah.surah)?.nameAr ??
        `سورة ${toArabicNumbers(ayah.surah)}`
      } • آية ${toArabicNumbers(ayah.ayah)}`
    : "خيارات الآية";

  const closeAll = () => {
    setView("actions");
    onClose();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          closeAll();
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
          <div className="flex min-w-0 items-center gap-1.5">
            {view === "bookmarks" && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => setView("actions")}
                aria-label="العودة إلى خيارات الآية"
                className="size-9 shrink-0 text-muted-foreground"
              >
                <ChevronRightIcon aria-hidden="true" className="size-5" />
              </Button>
            )}
            <DialogTitle className="truncate text-base font-semibold">
              {view === "bookmarks" ? "إضافة إلى فاصلة" : heading}
            </DialogTitle>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={closeAll}
            aria-label="إغلاق نافذة الآية"
            className="size-10 shrink-0 text-muted-foreground"
          >
            <XIcon aria-hidden="true" className="size-5" />
          </Button>
        </div>

        {view === "bookmarks" ? (
          <div className="flex max-h-[50dvh] flex-col gap-1.5 overflow-y-auto overscroll-contain">
            {bookmarks.length === 0 ? (
              <p className="py-4 text-center text-sm text-muted-foreground">
                لا توجد فواصل محفوظة بعد.
              </p>
            ) : (
              bookmarks.map((bm) => (
                <button
                  key={bm.id}
                  type="button"
                  onClick={() => {
                    if (!ayah) return;
                    onAssignBookmark(bm.id, ayah);
                    closeAll();
                  }}
                  className="flex min-h-11 w-full items-center gap-3 rounded-lg border border-border bg-card px-3 py-2 text-start text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <BookmarkIcon
                    aria-hidden="true"
                    className="size-4 shrink-0 text-primary"
                  />
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {bm.name}
                  </span>
                </button>
              ))
            )}
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                closeAll();
                onOpenBookmarksSidebar();
              }}
              className="mt-1 h-11 w-full"
            >
              إدارة الفواصل
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-4 gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                if (!ayah) return;
                onCopy(ayah);
                closeAll();
              }}
              className="h-16 flex-col gap-1 px-1 text-[0.6875rem]"
            >
              <CopyIcon aria-hidden="true" className="size-4 text-primary" />
              <span>نسخ</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              onClick={() => {
                if (!ayah) return;
                onCopyAsImage(ayah);
                closeAll();
              }}
              className="h-16 flex-col gap-1 px-1 text-[0.6875rem]"
            >
              <ImageIcon aria-hidden="true" className="size-4 text-primary" />
              <span>كصورة</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              onClick={() => {
                if (!ayah) return;
                onOpenTafsir(ayah);
                closeAll();
              }}
              className="h-16 flex-col gap-1 px-1 text-[0.6875rem]"
            >
              <BookOpenTextIcon
                aria-hidden="true"
                className="size-4 text-primary"
              />
              <span>تفسير</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              onClick={() => setView("bookmarks")}
              className="h-16 flex-col gap-1 px-1 text-[0.6875rem]"
            >
              <BookmarkIcon aria-hidden="true" className="size-4 text-primary" />
              <span>فاصلة</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              onClick={() => {
                if (!ayah) return;
                onPlay(ayah);
                closeAll();
              }}
              className="h-16 flex-col gap-1 px-1 text-[0.6875rem]"
            >
              <PlayIcon aria-hidden="true" className="size-4 text-primary" />
              <span>تشغيل</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              onClick={() => {
                if (!ayah) return;
                onPlayFromHere(ayah);
                closeAll();
              }}
              className="h-16 flex-col gap-1 px-1 text-[0.6875rem]"
            >
              <ListVideoIcon
                aria-hidden="true"
                className="size-4 text-primary"
              />
              <span>من هنا</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              onClick={() => {
                if (!ayah) return;
                onTasmeeFromHere(ayah);
                closeAll();
              }}
              className="h-16 flex-col gap-1 px-1 text-[0.6875rem]"
            >
              <MicIcon aria-hidden="true" className="size-4 text-primary" />
              <span>تسميع</span>
            </Button>

            {onOpenQiraatInspector && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  if (!ayah) return;
                  onOpenQiraatInspector(ayah);
                  closeAll();
                }}
                className="h-16 flex-col gap-1 px-1 text-[0.6875rem]"
              >
                <GitCompareArrowsIcon
                  aria-hidden="true"
                  className="size-4 text-primary"
                />
                <span>القراءات</span>
              </Button>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
