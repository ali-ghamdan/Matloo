import { useMemo, useState } from "react";
import { SearchIcon } from "lucide-react";
import type { AyahTeleportTarget } from "@/components/search/HizbRubuTab";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { HIZB_LIST } from "@/data/hizb-metadata";
import {
  JUZ_LIST,
  normalizeArabicFilter,
  SURAHS,
} from "@/data/quran-metadata";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import { cn } from "@/lib/utils";

export interface SidebarIndexTabProps {
  currentPage: number;
  onJumpToAyah: (target: AyahTeleportTarget) => void;
}

const JUZ_START_HIZB_BY_JUZ = new Map(
  HIZB_LIST.filter((h) => h.number % 2 === 1).map((h) => [h.juz, h]),
);

const INDEXED_SURAHS = SURAHS.map((surah) => ({
  ...surah,
  normalizedName: normalizeArabicFilter(surah.nameAr),
}));

function normalizeDigits(value: string): string {
  return value
    .replace(/[٠-٩]/g, (ch) => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0));
}

export function SidebarIndexTab({
  currentPage,
  onJumpToAyah,
}: SidebarIndexTabProps) {
  const [filterQuery, setFilterQuery] = useState("");

  const filteredSurahs = useMemo(() => {
    const trimmed = filterQuery.trim();
    if (!trimmed) {
      return INDEXED_SURAHS;
    }

    const normalizedQuery = normalizeArabicFilter(trimmed);
    const numericQuery = normalizeDigits(trimmed).trim();

    return INDEXED_SURAHS.filter((surah) => {
      if (normalizedQuery && surah.normalizedName.includes(normalizedQuery)) {
        return true;
      }
      if (/^\d+$/.test(numericQuery)) {
        return String(surah.number).startsWith(numericQuery);
      }
      return false;
    });
  }, [filterQuery]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {/* Pinned compact Surah filter input */}
      <div className="relative shrink-0 px-4">
        <SearchIcon
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 start-6.5 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          value={filterQuery}
          onChange={(event) => setFilterQuery(event.target.value)}
          placeholder="تصفية السور..."
          aria-label="تصفية قائمة السور"
          className="h-8 bg-background/60 ps-8 pe-3 text-[0.8125rem] leading-[1.45]"
        />
      </div>

      {/* Scrollable Surahs list followed by 30 Juz list */}
      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-6 px-4 pb-4">
          <section aria-label="السور" className="flex flex-col gap-2">
            <div className="flex items-center justify-between px-1">
              <h2 className="text-[0.8125rem] leading-[1.45] font-semibold text-muted-foreground">
                السور
              </h2>
              <span className="text-[0.8125rem] leading-[1.45] tabular-nums text-muted-foreground">
                {toArabicNumbers(filteredSurahs.length)}
              </span>
            </div>

            {filteredSurahs.length === 0 ? (
              <p className="rounded-md bg-muted/40 px-3 py-4 text-center text-[0.8125rem] leading-[1.45] text-muted-foreground">
                لا توجد سورة مطابقة للبحث.
              </p>
            ) : (
              <div className="flex flex-col gap-1">
                {filteredSurahs.map((surah) => {
                  const isCurrentStart = surah.startPage === currentPage;
                  return (
                    <button
                      key={surah.number}
                      type="button"
                      onClick={() =>
                        onJumpToAyah({
                          surah: surah.number,
                          ayah: 1,
                          page: surah.startPage,
                        })
                      }
                      className={cn(
                        "flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-2 text-start transition-colors duration-150 motion-reduce:transition-none",
                        "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
                        isCurrentStart &&
                          "bg-sidebar-accent text-sidebar-accent-foreground",
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="flex size-6 shrink-0 items-center justify-center rounded-sm bg-muted text-[0.8125rem] leading-[1.45] font-medium tabular-nums text-muted-foreground">
                          {toArabicNumbers(surah.number)}
                        </span>
                        <div className="flex min-w-0 flex-col">
                          <span className="truncate text-[0.9375rem] leading-[1.6] font-medium text-sidebar-foreground">
                            {surah.nameAr}
                          </span>
                          <span className="text-[0.8125rem] leading-[1.45] tabular-nums text-muted-foreground">
                            {surah.revelation === "makki" ? "مكية" : "مدنية"} ·{" "}
                            {toArabicNumbers(surah.ayahCount)} آية
                          </span>
                        </div>
                      </div>

                      <span className="shrink-0 text-[0.8125rem] leading-[1.45] tabular-nums text-muted-foreground">
                        ص {toArabicNumbers(surah.startPage)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          <section aria-label="الأجزاء" className="flex flex-col gap-2">
            <div className="flex items-center justify-between px-1">
              <h2 className="text-[0.8125rem] leading-[1.45] font-semibold text-muted-foreground">
                الأجزاء
              </h2>
              <span className="text-[0.8125rem] leading-[1.45] tabular-nums text-muted-foreground">
                {toArabicNumbers(JUZ_LIST.length)}
              </span>
            </div>

            <div className="flex flex-col gap-1">
              {JUZ_LIST.map((juz) => {
                const isCurrentStart = juz.startPage === currentPage;
                const startHizb = JUZ_START_HIZB_BY_JUZ.get(juz.number);
                return (
                  <button
                    key={juz.number}
                    type="button"
                    onClick={() =>
                      onJumpToAyah({
                        surah: startHizb?.surah ?? 1,
                        ayah: startHizb?.ayah ?? 1,
                        page: juz.startPage,
                      })
                    }
                    className={cn(
                      "flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-2 text-start transition-colors duration-150 motion-reduce:transition-none",
                      "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
                      isCurrentStart &&
                        "bg-sidebar-accent text-sidebar-accent-foreground",
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="flex size-6 shrink-0 items-center justify-center rounded-sm bg-muted text-[0.8125rem] leading-[1.45] font-medium tabular-nums text-muted-foreground">
                        {toArabicNumbers(juz.number)}
                      </span>
                      <span className="truncate text-[0.9375rem] leading-[1.6] font-medium text-sidebar-foreground">
                        {juz.nameAr}
                      </span>
                    </div>

                    <span className="shrink-0 text-[0.8125rem] leading-[1.45] tabular-nums text-muted-foreground">
                      ص {toArabicNumbers(juz.startPage)}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      </ScrollArea>
    </div>
  );
}
