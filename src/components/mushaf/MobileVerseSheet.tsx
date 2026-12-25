import { useState } from "react";
import {
  BookmarkIcon,
  BookOpenTextIcon,
  CheckIcon,
  ChevronRightIcon,
  CopyIcon,
  GitCompareArrowsIcon,
  ImageIcon,
  ListVideoIcon,
  MicIcon,
  PlayIcon,
  Share2Icon,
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
  onShareText?: (ayah: SelectedAyah) => void;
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
  onShareText,
  onOpenTafsir,
  onPlay,
  onPlayFromHere,
  onTasmeeFromHere,
  onAssignBookmark,
  onOpenBookmarksSidebar,
  onOpenQiraatInspector,
}: MobileVerseSheetProps) {
  const [view, setView] = useState<"main" | "share">("main");
  const [prevAyahKey, setPrevAyahKey] = useState<string | null>(null);
  const ayahKey = ayah ? `${ayah.surah}:${ayah.ayah}` : null;

  if (ayahKey !== prevAyahKey) {
    setPrevAyahKey(ayahKey);
    if (view !== "main") {
      setView("main");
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
    setView("main");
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
            {view === "share" && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => setView("main")}
                aria-label="العودة إلى خيارات الآية"
                className="min-h-11 shrink-0 gap-1 px-2 text-xs font-medium text-muted-foreground"
              >
                <ChevronRightIcon aria-hidden="true" className="size-4" />
                <span>رجوع</span>
              </Button>
            )}
            <DialogTitle className="truncate text-base font-semibold">
              {view === "share" ? "مشاركة الآية" : heading}
            </DialogTitle>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={closeAll}
            aria-label="إغلاق نافذة الآية"
            className="size-11 shrink-0 text-muted-foreground"
          >
            <XIcon aria-hidden="true" className="size-5" />
          </Button>
        </div>

        {view === "share" ? (
          <div className="flex flex-col gap-2">
            <p className="truncate text-xs text-muted-foreground">{heading}</p>
            <button
              type="button"
              onClick={() => {
                if (!ayah) return;
                onCopy(ayah);
                closeAll();
              }}
              className="flex min-h-12 w-full items-center gap-3 rounded-xl border border-border bg-card px-3.5 py-2.5 text-start text-sm font-medium hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <CopyIcon aria-hidden="true" className="size-5 shrink-0 text-primary" />
              <span className="min-w-0 flex-1 truncate">نسخ النص</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (!ayah) return;
                const target = ayah;
                closeAll();
                if (onShareText) {
                  onShareText(target);
                  return;
                }
                if (
                  typeof navigator !== "undefined" &&
                  typeof navigator.share === "function"
                ) {
                  void navigator
                    .share({ title: heading, text: heading })
                    .catch((err: unknown) => {
                      if (err instanceof Error && err.name === "AbortError") {
                        return;
                      }
                      onCopy(target);
                    });
                  return;
                }
                onCopy(target);
              }}
              className="flex min-h-12 w-full items-center gap-3 rounded-xl border border-border bg-card px-3.5 py-2.5 text-start text-sm font-medium hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Share2Icon aria-hidden="true" className="size-5 shrink-0 text-primary" />
              <span className="min-w-0 flex-1 truncate">مشاركة النص</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (!ayah) return;
                const target = ayah;
                closeAll();
                onCopyAsImage(target);
              }}
              className="flex min-h-12 w-full items-center gap-3 rounded-xl border border-border bg-card px-3.5 py-2.5 text-start text-sm font-medium hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ImageIcon aria-hidden="true" className="size-5 shrink-0 text-primary" />
              <span className="min-w-0 flex-1 truncate">مشاركة كصورة</span>
            </button>
          </div>
        ) : (
        <div className="flex flex-col gap-3">
          {/* Primary thumb-reachable actions */}
          <div className="grid grid-cols-4 gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                if (!ayah) return;
                onPlay(ayah);
                closeAll();
              }}
              className="min-h-16 flex-col gap-1.5 px-1 text-xs font-medium"
            >
              <PlayIcon aria-hidden="true" className="size-5 text-primary" />
              <span>استماع</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              onClick={() => {
                if (!ayah) return;
                onOpenTafsir(ayah);
                closeAll();
              }}
              className="min-h-16 flex-col gap-1.5 px-1 text-xs font-medium"
            >
              <BookOpenTextIcon
                aria-hidden="true"
                className="size-5 text-primary"
              />
              <span>تفسير</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              onClick={() => {
                if (!ayah) return;
                onCopy(ayah);
                closeAll();
              }}
              className="min-h-16 flex-col gap-1.5 px-1 text-xs font-medium"
            >
              <CopyIcon aria-hidden="true" className="size-5 text-primary" />
              <span>نسخ</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              onClick={() => setView("share")}
              className="min-h-16 flex-col gap-1.5 px-1 text-xs font-medium"
            >
              <Share2Icon aria-hidden="true" className="size-5 text-primary" />
              <span>مشاركة</span>
            </Button>
          </div>

          {/* 2-tap inline bookmark / highlight strip */}
          <div className="flex flex-col gap-1.5 rounded-xl border border-border bg-muted/40 p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <BookmarkIcon aria-hidden="true" className="size-3.5" />
                <span>فاصلة سريعة</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  closeAll();
                  onOpenBookmarksSidebar();
                }}
                className="min-h-11 rounded-md px-2 text-xs font-medium text-primary hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                إدارة الفواصل
              </button>
            </div>
            {bookmarks.length === 0 ? (
              <p className="py-1.5 text-center text-xs text-muted-foreground">
                لا توجد فواصل محفوظة بعد.
              </p>
            ) : (
              <div className="flex gap-1.5 overflow-x-auto overscroll-x-contain pb-0.5">
                {bookmarks.map((bm) => {
                  const isAssigned =
                    ayah !== null &&
                    bm.items.some(
                      (item) =>
                        item.surah === ayah.surah && item.ayah === ayah.ayah,
                    );
                  return (
                    <button
                      key={bm.id}
                      type="button"
                      aria-pressed={isAssigned}
                      onClick={() => {
                        if (!ayah) return;
                        onAssignBookmark(bm.id, ayah);
                        closeAll();
                      }}
                      className="flex min-h-11 shrink-0 items-center gap-2 rounded-full border border-border bg-card ps-3 pe-3.5 text-start text-xs font-medium hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span
                        aria-hidden="true"
                        className="size-3 shrink-0 rounded-full border border-foreground/15"
                        style={{ backgroundColor: bm.color }}
                      />
                      <span className="max-w-32 truncate">{bm.name}</span>
                      {isAssigned && (
                        <CheckIcon
                          aria-hidden="true"
                          className="size-3.5 shrink-0 text-primary"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Secondary study actions */}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                if (!ayah) return;
                onPlayFromHere(ayah);
                closeAll();
              }}
              className="min-h-11 flex-1 gap-1.5 text-xs font-medium"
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
              className="min-h-11 flex-1 gap-1.5 text-xs font-medium"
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
                className="min-h-11 flex-1 gap-1.5 text-xs font-medium"
              >
                <GitCompareArrowsIcon
                  aria-hidden="true"
                  className="size-4 text-primary"
                />
                <span>القراءات</span>
              </Button>
            )}
          </div>
        </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
