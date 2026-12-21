import { useMemo, useState } from "react";
import { PlayIcon, SearchIcon, XIcon } from "lucide-react";
import {
  HizbRubuTab,
  type AyahTeleportTarget,
} from "@/components/search/HizbRubuTab";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { HIZB_LIST } from "@/data/hizb-metadata";
import {
  JUZ_LIST,
  normalizeArabicFilter,
  SURAHS,
} from "@/data/quran-metadata";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import { cn } from "@/lib/utils";

export interface MobileIndexDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentPage: number;
  onJumpToAyah: (target: AyahTeleportTarget) => void;
  onPlaySurah?: (surah: number, ayahCount: number) => void;
}

const JUZ_START_HIZB = new Map(
  HIZB_LIST.filter((h) => h.number % 2 === 1).map((h) => [h.juz, h]),
);

const INDEXED_SURAHS = SURAHS.map((surah) => ({
  ...surah,
  normalizedName: normalizeArabicFilter(surah.nameAr),
}));

export function MobileIndexDialog({
  open,
  onOpenChange,
  currentPage,
  onJumpToAyah,
  onPlaySurah,
}: MobileIndexDialogProps) {
  const [activeTab, setActiveTab] = useState<"surahs" | "juz" | "rub">("surahs");
  const [filterQuery, setFilterQuery] = useState("");

  const filteredSurahs = useMemo(() => {
    const trimmed = filterQuery.trim();
    if (!trimmed) {
      return INDEXED_SURAHS;
    }
    const normalized = normalizeArabicFilter(trimmed);
    const digitsOnly = trimmed.replace(/[٠-٩]/g, (ch) =>
      String(ch.charCodeAt(0) - 0x0660),
    );
    return INDEXED_SURAHS.filter(
      (surah) =>
        surah.normalizedName.includes(normalized) ||
        String(surah.number) === digitsOnly,
    );
  }, [filterQuery]);

  const handleJump = (target: AyahTeleportTarget) => {
    onJumpToAyah(target);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        dir="rtl"
        showCloseButton={false}
        className="inset-0 top-0 left-0 flex h-svh w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-0 bg-background p-0 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] sm:max-w-none"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-sidebar px-3 py-2">
          <DialogTitle className="text-base font-semibold">الفهرس</DialogTitle>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => onOpenChange(false)}
            aria-label="إغلاق الفهرس"
            className="size-11 shrink-0"
          >
            <XIcon aria-hidden="true" className="size-5" />
          </Button>
        </div>

        <Tabs
          value={activeTab}
          onValueChange={(value) => {
            if (value === "surahs" || value === "juz" || value === "rub") {
              setActiveTab(value);
            }
          }}
          className="flex min-h-0 flex-1 flex-col gap-0"
        >
          <div className="flex shrink-0 flex-col gap-2 border-b border-border bg-sidebar/60 px-3 py-2">
            <TabsList className="grid h-10 w-full grid-cols-3">
              <TabsTrigger value="surahs">السور</TabsTrigger>
              <TabsTrigger value="juz">الأجزاء</TabsTrigger>
              <TabsTrigger value="rub">الأرباع</TabsTrigger>
            </TabsList>

            {activeTab !== "juz" && (
              <div className="relative">
                <SearchIcon
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  type="search"
                  value={filterQuery}
                  onChange={(event) => setFilterQuery(event.target.value)}
                  placeholder={
                    activeTab === "surahs"
                      ? "تصفية السور بالاسم أو الرقم..."
                      : "تصفية الأرباع والأحزاب..."
                  }
                  aria-label="تصفية الفهرس"
                  className="h-10 bg-background/80 ps-9 pe-8 text-sm"
                />
                {filterQuery.length > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => setFilterQuery("")}
                    aria-label="مسح التصفية"
                    className="absolute top-1/2 end-1 -translate-y-1/2 text-muted-foreground"
                  >
                    <XIcon aria-hidden="true" className="size-4" />
                  </Button>
                )}
              </div>
            )}
          </div>

          <TabsContent
            value="surahs"
            className="min-h-0 flex-1 overflow-hidden data-[hidden]:hidden"
          >
            <ScrollArea className="h-full">
              <div className="flex flex-col divide-y divide-border/60 px-2 py-1">
                {filteredSurahs.map((surah) => {
                  const surahIndex = surah.number - 1;
                  const next = INDEXED_SURAHS[surahIndex + 1];
                  const isCurrent =
                    surah.startPage <= currentPage &&
                    (next === undefined || next.startPage > currentPage);
                  return (
                    <div
                      key={surah.number}
                      className={cn(
                        "flex items-center gap-2 rounded-md px-2 py-1.5",
                        isCurrent && "bg-primary/10",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          handleJump({
                            surah: surah.number,
                            ayah: 1,
                            page: surah.startPage,
                          })
                        }
                        className="flex min-h-11 flex-1 items-center gap-3 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-secondary text-xs font-medium tabular-nums text-secondary-foreground">
                          {toArabicNumbers(surah.number)}
                        </span>
                        <div className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate text-[0.9375rem] font-medium">
                            {surah.nameAr}
                          </span>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {surah.revelation === "makki" ? "مكية" : "مدنية"} •{" "}
                            {toArabicNumbers(surah.ayahCount)} آية
                          </span>
                        </div>
                        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                          ص {toArabicNumbers(surah.startPage)}
                        </span>
                      </button>
                      {onPlaySurah && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`تشغيل سورة ${surah.nameAr}`}
                          onClick={() => {
                            onPlaySurah(surah.number, surah.ayahCount);
                            onOpenChange(false);
                          }}
                          className="size-10 shrink-0 text-muted-foreground hover:text-primary"
                        >
                          <PlayIcon aria-hidden="true" className="size-4" />
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            </ScrollArea>
          </TabsContent>

          <TabsContent
            value="juz"
            className="min-h-0 flex-1 overflow-hidden data-[hidden]:hidden"
          >
            <ScrollArea className="h-full">
              <div className="flex flex-col divide-y divide-border/60 px-2 py-1">
                {JUZ_LIST.map((juz) => {
                  const startHizb = JUZ_START_HIZB.get(juz.number);
                  return (
                    <button
                      key={juz.number}
                      type="button"
                      onClick={() =>
                        handleJump({
                          surah: startHizb?.surah ?? 1,
                          ayah: startHizb?.ayah ?? 1,
                          page: juz.startPage,
                        })
                      }
                      className="flex min-h-12 w-full items-center gap-3 rounded-md px-2 py-2 text-start outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-secondary text-xs font-medium tabular-nums text-secondary-foreground">
                        {toArabicNumbers(juz.number)}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[0.9375rem] font-medium">
                        {juz.nameAr}
                      </span>
                      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                        ص {toArabicNumbers(juz.startPage)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </ScrollArea>
          </TabsContent>

          <TabsContent
            value="rub"
            className="min-h-0 flex-1 overflow-hidden data-[hidden]:hidden"
          >
            <HizbRubuTab query={filterQuery} onJumpToAyah={handleJump} />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
