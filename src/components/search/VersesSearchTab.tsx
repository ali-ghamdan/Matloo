import { useEffect, useState } from "react";
import { BookOpenIcon, BookOpenTextIcon, SearchXIcon } from "lucide-react";
import { QvpSearchVerseCanvas } from "@/components/search/QvpSearchVerseCanvas";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SURAH_BY_NUMBER } from "@/data/quran-metadata";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import {
  getRiwayahSurahAyahCount,
  mapHafsAyahToRiwayah,
} from "@/lib/qiraat-map";
import {
  findAyahPageInActiveMushaf,
  getEngineActiveMushaf,
} from "@/lib/quran-engine";
import {
  searchQuranCombined,
  type ChapterSearchResult,
  type VerseSearchResult,
} from "@/lib/quran-search";

export interface VersesSearchTabProps {
  query: string;
  onSelectChapter: (chapter: ChapterSearchResult) => void;
  onSelectVerse: (result: VerseSearchResult) => void;
}

const SEARCH_DEBOUNCE_MS = 200;
const SEARCH_RESULT_LIMIT = 50;

interface SearchSnapshot {
  query: string;
  chapters: ChapterSearchResult[];
  verses: VerseSearchResult[];
  error: string | null;
}

export function VersesSearchTab({
  query,
  onSelectChapter,
  onSelectVerse,
}: VersesSearchTabProps) {
  const trimmedQuery = query.trim();
  const activeMushafId = getEngineActiveMushaf();
  const [snapshot, setSnapshot] = useState<SearchSnapshot>({
    query: "",
    chapters: [],
    verses: [],
    error: null,
  });

  useEffect(() => {
    if (!trimmedQuery) {
      return;
    }

    let cancelled = false;
    const timerId = window.setTimeout(() => {
      searchQuranCombined(trimmedQuery, SEARCH_RESULT_LIMIT)
        .then(({ chapters, verses }) => {
          if (!cancelled) {
            setSnapshot({
              query: trimmedQuery,
              chapters,
              verses,
              error: null,
            });
          }
        })
        .catch(() => {
          if (!cancelled) {
            setSnapshot({
              query: trimmedQuery,
              chapters: [],
              verses: [],
              error: "تعذّر البحث في القرآن. حاول مرة أخرى.",
            });
          }
        });
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
    };
  }, [trimmedQuery]);

  if (!trimmedQuery) {
    return (
      <div className="flex flex-1 items-center justify-center p-4">
        <Empty className="border-0 p-4">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <BookOpenTextIcon />
            </EmptyMedia>
            <EmptyTitle>ابحث في السور وآيات القرآن الكريم</EmptyTitle>
            <EmptyDescription>
              اكتب اسم سورة أو كلمة بدون تشكيل للانتقال مباشرة إلى السورة أو
              الآية في المصحف.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </div>
    );
  }

  const isSearching = snapshot.query !== trimmedQuery;

  if (isSearching) {
    return (
      <div
        className="flex flex-1 items-center justify-center p-6 text-[0.8125rem] leading-[1.45] text-muted-foreground"
        role="status"
        aria-live="polite"
      >
        جارٍ البحث...
      </div>
    );
  }

  if (snapshot.error) {
    return (
      <div
        role="alert"
        className="flex flex-1 items-center justify-center p-6 text-center text-[0.8125rem] leading-[1.45] text-destructive"
      >
        {snapshot.error}
      </div>
    );
  }

  const hasChapters = snapshot.chapters.length > 0;
  const hasVerses = snapshot.verses.length > 0;

  if (!hasChapters && !hasVerses) {
    return (
      <div className="flex flex-1 items-center justify-center p-4">
        <Empty className="border-0 p-4">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <SearchXIcon />
            </EmptyMedia>
            <EmptyTitle>لا توجد نتائج مطابقة</EmptyTitle>
            <EmptyDescription>
              لم يتم العثور على سور أو آيات تطابق «{trimmedQuery}». جرّب كلمة
              أخرى أو تأكد من الإملاء.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </div>
    );
  }

  return (
    <ScrollArea className="h-[360px]">
      <div className="flex flex-col gap-2 p-2">
        {hasChapters && (
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between px-2 py-1 text-[0.8125rem] leading-[1.45] text-muted-foreground">
              <span>السور</span>
              <span className="tabular-nums">
                {toArabicNumbers(snapshot.chapters.length)}
              </span>
            </div>

            {snapshot.chapters.map((chapter) => {
              const riwayahAyahCount =
                getRiwayahSurahAyahCount(activeMushafId, chapter.surah) ??
                chapter.ayahCount;
              return (
              <button
                key={`surah:${chapter.surah}`}
                type="button"
                onClick={() => {
                  if (activeMushafId === "hafs") {
                    onSelectChapter(chapter);
                    return;
                  }
                  void findAyahPageInActiveMushaf(
                    chapter.surah,
                    1,
                    chapter.startPage,
                  ).then((resolvedPage) => {
                    onSelectChapter({
                      ...chapter,
                      ayahCount: riwayahAyahCount,
                      startPage: resolvedPage,
                    });
                  });
                }}
                className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-md border border-border/70 bg-card/60 px-3 py-2 text-start transition-colors duration-150 hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
              >
                <div className="flex items-center gap-2.5">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary/15 text-[0.8125rem] font-medium tabular-nums text-primary">
                    {toArabicNumbers(chapter.surah)}
                  </span>
                  <div className="flex flex-col">
                    <span className="flex items-center gap-1.5 text-[0.9375rem] font-medium leading-[1.45] text-popover-foreground">
                      <BookOpenIcon
                        aria-hidden="true"
                        className="size-3.5 text-primary"
                      />
                      سورة {chapter.nameAr}
                    </span>
                    <span className="text-[0.8125rem] leading-[1.45] text-muted-foreground">
                      {chapter.revelation === "makki" ? "مكية" : "مدنية"} ·{" "}
                      {toArabicNumbers(riwayahAyahCount)} آية
                    </span>
                  </div>
                </div>
                <span className="shrink-0 text-[0.8125rem] leading-[1.45] tabular-nums text-muted-foreground">
                  ص {toArabicNumbers(chapter.startPage)}
                </span>
              </button>
              );
            })}
          </div>
        )}

        {hasChapters && hasVerses && (
          <div role="separator" className="my-1 border-t border-border" />
        )}

        {hasVerses && (
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between px-2 py-1 text-[0.8125rem] leading-[1.45] text-muted-foreground">
              <span>الآيات</span>
              <span className="tabular-nums">
                {toArabicNumbers(snapshot.verses.length)}
              </span>
            </div>

            {snapshot.verses.map((result) => {
              const surah = SURAH_BY_NUMBER.get(result.surah);
              const surahName = surah
                ? surah.nameAr
                : `سورة ${toArabicNumbers(result.surah)}`;
              const mappedAyah =
                activeMushafId === "hafs"
                  ? result.ayah
                  : (mapHafsAyahToRiwayah(
                      activeMushafId,
                      result.surah,
                      result.ayah,
                    ).targetAyahs[0] ?? result.ayah);

              return (
                <button
                  key={`${result.surah}:${result.ayah}`}
                  type="button"
                  onClick={() => {
                    if (activeMushafId === "hafs") {
                      onSelectVerse(result);
                      return;
                    }
                    void findAyahPageInActiveMushaf(
                      result.surah,
                      mappedAyah,
                      result.page,
                    ).then((resolvedPage) => {
                      onSelectVerse({
                        ...result,
                        ayah: mappedAyah,
                        page: resolvedPage,
                      });
                    });
                  }}
                  className="flex w-full cursor-pointer flex-col gap-1.5 rounded-md border border-border/50 bg-background/40 px-3 py-2 text-start transition-colors duration-150 hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
                >
                  <div className="flex items-center justify-between gap-2 text-[0.8125rem] leading-[1.45] tabular-nums text-muted-foreground">
                    <span className="font-medium text-primary">
                      {surahName} · آية {toArabicNumbers(mappedAyah)}
                    </span>
                    <span>ص {toArabicNumbers(result.page)}</span>
                  </div>
                  <QvpSearchVerseCanvas
                    surah={result.surah}
                    ayah={mappedAyah}
                    page={result.page}
                    fallbackText={result.textDisplay}
                    matchedWordIndices={result.matchedWordIndices}
                    matchedTokens={result.matchedTokens}
                  />
                </button>
              );
            })}
          </div>
        )}
      </div>
    </ScrollArea>
  );
}
