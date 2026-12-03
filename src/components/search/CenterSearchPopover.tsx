import { useRef, useState, type KeyboardEvent } from "react";
import { SearchIcon, XIcon } from "lucide-react";
import {
  HizbRubuTab,
  type AyahTeleportTarget,
} from "@/components/search/HizbRubuTab";
import { VersesSearchTab } from "@/components/search/VersesSearchTab";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent } from "@/components/ui/popover";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { VerseSearchResult } from "@/lib/quran-search";

export type SearchPanelTab = "verses" | "hizb";

export interface CenterSearchPopoverProps {
  query: string;
  onQueryChange: (value: string) => void;
  onSelectVerse: (result: VerseSearchResult) => void;
  onJumpToAyah: (target: AyahTeleportTarget) => void;
}

export function CenterSearchPopover({
  query,
  onQueryChange,
  onSelectVerse,
  onJumpToAyah,
}: CenterSearchPopoverProps) {
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<SearchPanelTab>("verses");
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleClose = () => {
    setOpen(false);
    inputRef.current?.blur();
  };

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      handleClose();
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div ref={anchorRef} className="relative w-full max-w-md">
        <SearchIcon
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 start-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(event) => {
            onQueryChange(event.target.value);
            if (!open) {
              setOpen(true);
            }
          }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onKeyDown={handleInputKeyDown}
          placeholder="ابحث في القرآن أو الأحزاب..."
          aria-label="ابحث في القرآن أو الأحزاب"
          aria-expanded={open}
          aria-haspopup="dialog"
          className="h-7 bg-background/70 ps-8 pe-8 text-[0.8125rem] leading-[1.45] placeholder:text-muted-foreground"
        />
        {query.length > 0 && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={() => {
              onQueryChange("");
              inputRef.current?.focus();
            }}
            aria-label="مسح نص البحث"
            className="absolute top-1/2 end-1 -translate-y-1/2 text-muted-foreground hover:text-foreground"
          >
            <XIcon />
          </Button>
        )}
      </div>

      <PopoverContent
        anchor={anchorRef}
        side="bottom"
        align="center"
        sideOffset={6}
        initialFocus={false}
        finalFocus={false}
        className="w-[448px] max-w-[calc(100vw-2rem)] p-0"
      >
        <Tabs
          value={activeTab}
          onValueChange={(value) => {
            if (value === "verses" || value === "hizb") {
              setActiveTab(value);
            }
          }}
          className="flex flex-col gap-0"
        >
          <div className="border-b border-border p-2">
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="verses">السور والآيات</TabsTrigger>
              <TabsTrigger value="hizb">الأحزاب والأرباع</TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="verses" className="mt-0 flex min-h-[220px] flex-col">
            <VersesSearchTab
              query={query}
              onSelectChapter={(chapter) => {
                onJumpToAyah({
                  surah: chapter.surah,
                  ayah: 1,
                  page: chapter.startPage,
                });
                handleClose();
              }}
              onSelectVerse={(result) => {
                onSelectVerse(result);
                handleClose();
              }}
            />
          </TabsContent>

          <TabsContent value="hizb" className="mt-0 flex min-h-[220px] flex-col">
            <HizbRubuTab
              query={query}
              onJumpToAyah={(target) => {
                onJumpToAyah(target);
                handleClose();
              }}
            />
          </TabsContent>
        </Tabs>
      </PopoverContent>
    </Popover>
  );
}
