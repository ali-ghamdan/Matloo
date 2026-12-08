import { useEffect, useMemo, useRef, useState } from "react";
import { SearchIcon, PlayIcon } from "lucide-react";
import type { AyahTeleportTarget } from "@/components/search/HizbRubuTab";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { HIZB_LIST } from "@/data/hizb-metadata";
import {
  JUZ_LIST,
  normalizeArabicFilter,
  SURAHS,
} from "@/data/quran-metadata";
import { getSpreadPages, type ReadingMode } from "@/hooks/useReadingMode";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import {
  getQiraatAnnotatedAyahsInSurah,
  getQiraatRiwayahForMushaf,
  getQiraatSurahAnnotationCount,
} from "@/lib/qiraat-tajweed";
import {
  getRiwayahSurahAyahCount,
  mapHafsAyahToRiwayah,
} from "@/lib/qiraat-map";
import {
  findAyahPageInActiveMushaf,
  getEngineActiveMushaf,
  getSurahsOnActiveMushafPage,
} from "@/lib/quran-engine";
import { getSurahsOnPage } from "@/lib/quran-search";
import { cn } from "@/lib/utils";

export interface SidebarIndexTabProps {
  isOpen: boolean;
  readingMode: ReadingMode;
  currentPage: number;
  onJumpToAyah: (target: AyahTeleportTarget) => void;
  onPlaySurah?: (surah: number, ayahCount: number) => void;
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

function getSurahsOnPageFallback(page: number): number[] {
  const startingHere = SURAHS.filter((s) => s.startPage === page).map(
    (s) => s.number,
  );
  if (startingHere.length > 0) {
    return startingHere;
  }

  let activeSurah = 1;
  for (const surah of SURAHS) {
    if (surah.startPage <= page) {
      activeSurah = surah.number;
    } else {
      break;
    }
  }
  return [activeSurah];
}

export function SidebarIndexTab({
  isOpen,
  readingMode,
  currentPage,
  onJumpToAyah,
  onPlaySurah,
}: SidebarIndexTabProps) {
  const [filterQuery, setFilterQuery] = useState("");
  const [onlyKhilaf, setOnlyKhilaf] = useState(false);
  const activeMushafId = getEngineActiveMushaf();
  const isQiraatSupported =
    getQiraatRiwayahForMushaf(activeMushafId) !== null;
  const [pageSurahsMap, setPageSurahsMap] = useState<
    Record<string, number[]>
  >({});
  const surahButtonRefs = useRef(new Map());
  const wasOpenRef = useRef(false);

  const spreadPages = useMemo(
    () =>
      readingMode === "spread"
        ? getSpreadPages(currentPage)
        : { rightPage: currentPage, leftPage: null },
    [currentPage, readingMode],
  );

  useEffect(() => {
    const pagesToResolve =
      spreadPages.leftPage !== null &&
      spreadPages.leftPage !== spreadPages.rightPage
        ? [spreadPages.rightPage, spreadPages.leftPage]
        : [spreadPages.rightPage];

    let cancelled = false;
    for (const page of pagesToResolve) {
      const mapKey = `${activeMushafId}:${page}`;
      const surahsPromise =
        activeMushafId === "hafs"
          ? getSurahsOnPage(page)
          : getSurahsOnActiveMushafPage(page);
      void surahsPromise
        .then((surahs) => {
          if (!cancelled && surahs.length > 0) {
            setPageSurahsMap((prev) =>
              prev[mapKey] ? prev : { ...prev, [mapKey]: surahs },
            );
          }
        })
        .catch(() => {
          // Keep metadata fallback if search index is not yet loaded.
        });
    }

    return () => {
      cancelled = true;
    };
  }, [activeMushafId, spreadPages.leftPage, spreadPages.rightPage]);

  const rightPageSurahSet = useMemo(() => {
    const list =
      pageSurahsMap[`${activeMushafId}:${spreadPages.rightPage}`] ??
      getSurahsOnPageFallback(spreadPages.rightPage);
    return new Set(list);
  }, [activeMushafId, pageSurahsMap, spreadPages.rightPage]);

  const leftPageSurahSet = useMemo(() => {
    if (
      spreadPages.leftPage === null ||
      spreadPages.leftPage === spreadPages.rightPage
    ) {
      return new Set<number>();
    }
    const list =
      pageSurahsMap[`${activeMushafId}:${spreadPages.leftPage}`] ??
      getSurahsOnPageFallback(spreadPages.leftPage);
    return new Set(list);
  }, [activeMushafId, pageSurahsMap, spreadPages.leftPage, spreadPages.rightPage]);

  const primaryFocusSurahNumber = useMemo(() => {
    const rightFirst = Array.from(rightPageSurahSet)[0];
    if (rightFirst !== undefined) {
      return rightFirst;
    }
    return Array.from(leftPageSurahSet)[0] ?? null;
  }, [leftPageSurahSet, rightPageSurahSet]);

  useEffect(() => {
    const justOpened = isOpen && !wasOpenRef.current;
    wasOpenRef.current = isOpen;

    if (!isOpen || filterQuery.trim().length > 0 || !primaryFocusSurahNumber) {
      return;
    }

    const targetButton = surahButtonRefs.current.get(primaryFocusSurahNumber);
    if (!targetButton) {
      return;
    }

    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    const timerId = window.setTimeout(
      () => {
        targetButton.scrollIntoView({
          behavior: prefersReducedMotion ? "auto" : "smooth",
          block: "center",
        });
        if (justOpened) {
          targetButton.focus({ preventScroll: true });
        }
      },
      justOpened ? 160 : 40,
    );

    return () => {
      window.clearTimeout(timerId);
    };
  }, [filterQuery, isOpen, primaryFocusSurahNumber]);

  const filteredSurahs = useMemo(() => {
    const trimmed = filterQuery.trim();
    const khilafFiltered =
      isQiraatSupported && onlyKhilaf
        ? INDEXED_SURAHS.filter(
            (surah) =>
              getQiraatSurahAnnotationCount(activeMushafId, surah.number) > 0,
          )
        : INDEXED_SURAHS;
    if (!trimmed) {
      return khilafFiltered;
    }

    const normalizedQuery = normalizeArabicFilter(trimmed);
    const numericQuery = normalizeDigits(trimmed).trim();

    return khilafFiltered.filter((surah) => {
      if (normalizedQuery && surah.normalizedName.includes(normalizedQuery)) {
        return true;
      }
      if (/^\d+$/.test(numericQuery)) {
        return String(surah.number).startsWith(numericQuery);
      }
      return false;
    });
  }, [filterQuery, isQiraatSupported, onlyKhilaf, activeMushafId]);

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

      {isQiraatSupported && (
        <div className="shrink-0 px-4">
          <button
            type="button"
            onClick={() => setOnlyKhilaf((prev) => !prev)}
            aria-pressed={onlyKhilaf}
            className={cn(
              "flex w-full cursor-pointer items-center justify-between rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors",
              onlyKhilaf
                ? "border-sky-500/50 bg-sky-500/15 text-sky-400"
                : "border-border/60 bg-background/40 text-muted-foreground hover:text-foreground",
            )}
          >
            <span>مواضع الخلاف عن حفص فقط</span>
            <span className="tabular-nums text-[11px]">
              {onlyKhilaf ? "مفعّل" : "الكل"}
            </span>
          </button>
        </div>
      )}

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
                  const onRight = rightPageSurahSet.has(surah.number);
                  const onLeft = leftPageSurahSet.has(surah.number);
                  const isHighlighted = onRight || onLeft;
                  const riwayahAyahCount =
                    getRiwayahSurahAyahCount(activeMushafId, surah.number) ??
                    surah.ayahCount;
                  const khilafCount = isQiraatSupported
                    ? getQiraatSurahAnnotationCount(
                        activeMushafId,
                        surah.number,
                      )
                    : 0;
                  const targetAyah =
                    isQiraatSupported && onlyKhilaf
                      ? (getQiraatAnnotatedAyahsInSurah(
                          activeMushafId,
                          surah.number,
                        )[0] ?? 1)
                      : 1;

                  return (
                    <div
                      key={surah.number}
                      className={cn(
                        "flex items-center gap-1 rounded-md transition-colors duration-150 motion-reduce:transition-none",
                        "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                        isHighlighted &&
                          "bg-sidebar-accent text-sidebar-accent-foreground ring-1 ring-primary/35",
                      )}
                    >
                      <button
                        ref={(node) => {
                          if (node) {
                            surahButtonRefs.current.set(surah.number, node);
                          } else {
                            surahButtonRefs.current.delete(surah.number);
                          }
                        }}
                        type="button"
                        onClick={() => {
                          if (activeMushafId === "hafs") {
                            onJumpToAyah({
                              surah: surah.number,
                              ayah: 1,
                              page: surah.startPage,
                            });
                            return;
                          }
                          void findAyahPageInActiveMushaf(
                            surah.number,
                            targetAyah,
                            surah.startPage,
                          ).then((resolvedPage) => {
                            onJumpToAyah({
                              surah: surah.number,
                              ayah: targetAyah,
                              page: resolvedPage,
                            });
                          });
                        }}
                        className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-2 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span
                            className={cn(
                              "flex size-6 shrink-0 items-center justify-center rounded-sm bg-muted text-[0.8125rem] leading-[1.45] font-medium tabular-nums text-muted-foreground",
                              isHighlighted && "bg-primary/20 text-primary",
                            )}
                          >
                            {toArabicNumbers(surah.number)}
                          </span>
                          <div className="flex min-w-0 flex-col">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-[0.9375rem] leading-[1.6] font-medium text-sidebar-foreground">
                                {surah.nameAr}
                              </span>
                              {readingMode === "spread" && isHighlighted && (
                                <span className="flex shrink-0 items-center gap-1">
                                  {onRight && (
                                    <span className="rounded bg-primary/20 px-1.5 py-0.5 text-[0.6875rem] leading-none font-medium text-primary">
                                      اليمنى
                                    </span>
                                  )}
                                  {onLeft && (
                                    <span className="rounded bg-bookmark-multi/20 px-1.5 py-0.5 text-[0.6875rem] leading-none font-medium text-bookmark-multi">
                                      اليسرى
                                    </span>
                                  )}
                                </span>
                              )}
                            </div>
                            <span className="flex items-center gap-1.5 text-[0.8125rem] leading-[1.45] tabular-nums text-muted-foreground">
                              <span>
                                {surah.revelation === "makki" ? "مكية" : "مدنية"} ·{" "}
                                {toArabicNumbers(riwayahAyahCount)} آية
                              </span>
                              {isQiraatSupported && khilafCount > 0 && (
                                <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-sky-400">
                                  {toArabicNumbers(khilafCount)} خلاف
                                </span>
                              )}
                            </span>
                          </div>
                        </div>

                        <span className="shrink-0 text-[0.8125rem] leading-[1.45] tabular-nums text-muted-foreground">
                          ص {toArabicNumbers(surah.startPage)}
                        </span>
                      </button>

                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`تشغيل سورة ${surah.nameAr}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          onPlaySurah?.(surah.number, riwayahAyahCount);
                        }}
                        className="me-1.5 shrink-0 text-muted-foreground hover:text-foreground"
                      >
                        <PlayIcon />
                      </Button>
                    </div>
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
                    onClick={() => {
                      const targetSurah = startHizb?.surah ?? 1;
                      const targetAyah = startHizb?.ayah ?? 1;
                      if (activeMushafId === "hafs") {
                        onJumpToAyah({
                          surah: targetSurah,
                          ayah: targetAyah,
                          page: juz.startPage,
                        });
                        return;
                      }
                      const mappedAyah =
                        mapHafsAyahToRiwayah(
                          activeMushafId,
                          targetSurah,
                          targetAyah,
                        ).targetAyahs[0] ?? targetAyah;
                      void findAyahPageInActiveMushaf(
                        targetSurah,
                        mappedAyah,
                        juz.startPage,
                      ).then((resolvedPage) => {
                        onJumpToAyah({
                          surah: targetSurah,
                          ayah: mappedAyah,
                          page: resolvedPage,
                        });
                      });
                    }}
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
