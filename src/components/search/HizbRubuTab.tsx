import { useMemo } from "react";
import { SearchXIcon } from "lucide-react";
import { QvpSearchVerseCanvas } from "@/components/search/QvpSearchVerseCanvas";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { ScrollArea } from "@/components/ui/scroll-area";
import { RUBU_LIST, type RubuMeta } from "@/data/hizb-metadata";
import { normalizeArabicFilter, SURAH_BY_NUMBER } from "@/data/quran-metadata";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import { mapHafsAyahToRiwayah } from "@/lib/qiraat-map";
import {
  findAyahPageInActiveMushaf,
  getEngineActiveMushaf,
} from "@/lib/quran-engine";

export interface AyahTeleportTarget {
  surah: number;
  ayah: number;
  page: number;
  wordNumber?: number;
}

export interface HizbRubuTabProps {
  query: string;
  onJumpToAyah: (target: AyahTeleportTarget) => void;
  scrollClassName?: string;
}

function RubuCircleIcon({
  quarterInHizb,
}: {
  quarterInHizb: RubuMeta["quarterInHizb"];
}) {
  return (
    <svg
      viewBox="0 0 16 16"
      className="size-4 shrink-0"
      aria-hidden="true"
    >
      <circle
        cx="8"
        cy="8"
        r="6.25"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        className={quarterInHizb === 1 ? "text-primary" : "text-primary/40"}
      />
      {quarterInHizb === 2 && (
        <path d="M 8 8 L 8 2.5 A 5.5 5.5 0 0 1 13.5 8 Z" className="fill-primary" />
      )}
      {quarterInHizb === 3 && (
        <path d="M 8 8 L 8 2.5 A 5.5 5.5 0 0 1 8 13.5 Z" className="fill-primary" />
      )}
      {quarterInHizb === 4 && (
        <path d="M 8 8 L 8 2.5 A 5.5 5.5 0 1 1 2.5 8 Z" className="fill-primary" />
      )}
    </svg>
  );
}

function normalizeDigits(value: string): string {
  return value
    .replace(/[٠-٩]/g, (ch) => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0));
}

const INDEXED_RUBUS = RUBU_LIST.map((rubu) => {
  const surah = SURAH_BY_NUMBER.get(rubu.surah);
  const surahName = surah ? surah.nameAr : `سورة ${rubu.surah}`;
  const searchableText = normalizeArabicFilter(
    `الحزب ${rubu.hizb} ${rubu.quarterLabel} الجزء ${rubu.juz} ${surahName} ${rubu.snippet}`,
  );
  return {
    ...rubu,
    surahName,
    searchableText,
  };
});

export function HizbRubuTab({
  query,
  onJumpToAyah,
  scrollClassName = "h-[360px]",
}: HizbRubuTabProps) {
  const trimmedQuery = query.trim();
  const activeMushafId = getEngineActiveMushaf();

  const filteredItems = useMemo(() => {
    if (!trimmedQuery) {
      return INDEXED_RUBUS;
    }

    const normalizedQuery = normalizeArabicFilter(trimmedQuery);
    const numericQuery = normalizeDigits(trimmedQuery).trim();

    return INDEXED_RUBUS.filter((item) => {
      if (/^\d+$/.test(numericQuery)) {
        return (
          String(item.hizb) === numericQuery ||
          String(item.number) === numericQuery ||
          String(item.startPage) === numericQuery
        );
      }
      return normalizedQuery.length > 0 && item.searchableText.includes(normalizedQuery);
    });
  }, [trimmedQuery]);

  if (filteredItems.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center p-4">
        <Empty className="border-0 p-4">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <SearchXIcon />
            </EmptyMedia>
            <EmptyTitle>لا توجد أحزاب أو أرباع مطابقة</EmptyTitle>
            <EmptyDescription>
              ابحث برقم الحزب (١–٦٠) أو اسم السورة أو أول كلمات الربع.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </div>
    );
  }

  return (
    <ScrollArea className={scrollClassName}>
      <div className="flex flex-col gap-1 p-2">
        <div className="flex items-center justify-between px-2 py-1 text-[0.8125rem] leading-[1.45] text-muted-foreground">
          <span>الأحزاب والأرباع (٦٠ حزباً · ٢٤٠ ربعاً)</span>
          <span className="tabular-nums">
            {toArabicNumbers(filteredItems.length)}
          </span>
        </div>

        {filteredItems.map((item) => {
          const mappedAyah =
            activeMushafId === "hafs"
              ? item.ayah
              : (mapHafsAyahToRiwayah(activeMushafId, item.surah, item.ayah)
                  .targetAyahs[0] ?? item.ayah);

          return (
          <button
            key={item.number}
            type="button"
            onClick={() => {
              if (activeMushafId === "hafs") {
                onJumpToAyah({
                  surah: item.surah,
                  ayah: item.ayah,
                  page: item.startPage,
                });
                return;
              }
              void findAyahPageInActiveMushaf(
                item.surah,
                mappedAyah,
                item.startPage,
              ).then((resolvedPage) => {
                onJumpToAyah({
                  surah: item.surah,
                  ayah: mappedAyah,
                  page: resolvedPage,
                });
              });
            }}
            className="flex w-full cursor-pointer flex-col gap-1.5 rounded-md border border-border/50 bg-background/40 px-3 py-2 text-start transition-colors duration-150 hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
          >
            <div className="flex items-center justify-between gap-2 text-[0.8125rem] leading-[1.45] tabular-nums">
              <div className="flex min-w-0 items-center gap-2">
                <RubuCircleIcon quarterInHizb={item.quarterInHizb} />
                <span className="font-medium text-primary">
                  الحزب {toArabicNumbers(item.hizb)}
                </span>
                <span className="text-muted-foreground">·</span>
                <span className="truncate text-popover-foreground">
                  {item.quarterLabel}
                </span>
              </div>
              <span className="shrink-0 text-muted-foreground tabular-nums">
                {item.surahName} ({toArabicNumbers(mappedAyah)}) · ص{" "}
                {toArabicNumbers(item.startPage)}
              </span>
            </div>

            <QvpSearchVerseCanvas
              surah={item.surah}
              ayah={mappedAyah}
              page={item.startPage}
              fallbackText={`${item.snippet}...`}
              maxRows={1}
            />
          </button>
          );
        })}
      </div>
    </ScrollArea>
  );
}
