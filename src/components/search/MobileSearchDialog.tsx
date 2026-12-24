import { useEffect, useRef } from "react";
import { SearchIcon, XIcon } from "lucide-react";
import type { AyahTeleportTarget } from "@/components/search/HizbRubuTab";
import { VersesSearchTab } from "@/components/search/VersesSearchTab";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type {
  ChapterSearchResult,
  VerseSearchResult,
} from "@/lib/quran-search";

export interface MobileSearchDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  query: string;
  onQueryChange: (value: string) => void;
  onSelectVerse: (result: VerseSearchResult) => void;
  onJumpToAyah: (target: AyahTeleportTarget) => void;
}

export function MobileSearchDialog({
  open,
  onOpenChange,
  query,
  onQueryChange,
  onSelectVerse,
  onJumpToAyah,
}: MobileSearchDialogProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [open]);

  const handleSelectChapter = (chapter: ChapterSearchResult) => {
    onJumpToAyah({
      surah: chapter.surah,
      ayah: 1,
      page: chapter.startPage,
    });
    onOpenChange(false);
  };

  const handleSelectVerse = (result: VerseSearchResult) => {
    onSelectVerse(result);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        dir="rtl"
        showCloseButton={false}
        placement="fullscreen"
        className="gap-0 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
      >
        <DialogTitle className="sr-only">البحث في القرآن</DialogTitle>

        <div className="flex shrink-0 items-center gap-2 border-b border-border bg-sidebar px-3 py-2">
          <div className="relative flex-1">
            <SearchIcon
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              ref={inputRef}
              type="search"
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              placeholder="ابحث في الآيات أو الأحزاب..."
              aria-label="ابحث في الآيات أو الأحزاب"
              className="h-11 bg-background/80 ps-9 pe-9 text-base sm:text-sm"
            />
            {query.length > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => {
                  onQueryChange("");
                  inputRef.current?.focus();
                }}
                aria-label="مسح نص البحث"
                className="absolute top-1/2 end-1 -translate-y-1/2 text-muted-foreground"
              >
                <XIcon aria-hidden="true" className="size-4" />
              </Button>
            )}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => onOpenChange(false)}
            aria-label="إغلاق البحث"
            className="size-11 shrink-0"
          >
            <XIcon aria-hidden="true" className="size-5" />
          </Button>
        </div>

        <div className="min-h-0 flex-1 overflow-hidden">
          <VersesSearchTab
            query={query}
            onSelectChapter={handleSelectChapter}
            onSelectVerse={handleSelectVerse}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
