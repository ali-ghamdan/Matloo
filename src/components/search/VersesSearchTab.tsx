import { useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { BookOpenTextIcon, SearchXIcon } from "lucide-react";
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
import { searchVerses, type VerseSearchResult } from "@/lib/ipc";

export interface VersesSearchTabProps {
  query: string;
  onSelectVerse: (result: VerseSearchResult) => void;
}

const SEARCH_DEBOUNCE_MS = 200;
const SEARCH_RESULT_LIMIT = 50;

interface SearchSnapshot {
  query: string;
  results: VerseSearchResult[];
  error: string | null;
}

export function VersesSearchTab({
  query,
  onSelectVerse,
}: VersesSearchTabProps) {
  const trimmedQuery = query.trim();
  const [snapshot, setSnapshot] = useState<SearchSnapshot>({
    query: "",
    results: [],
    error: null,
  });

  useEffect(() => {
    if (!trimmedQuery) {
      return;
    }

    let cancelled = false;
    const timerId = window.setTimeout(() => {
      if (!isTauri()) {
        if (!cancelled) {
          setSnapshot({
            query: trimmedQuery,
            results: [],
            error: "البحث في الآيات يتطلب تشغيل التطبيق عبر Tauri.",
          });
        }
        return;
      }

      searchVerses(trimmedQuery, SEARCH_RESULT_LIMIT)
        .then((results) => {
          if (!cancelled) {
            setSnapshot({ query: trimmedQuery, results, error: null });
          }
        })
        .catch(() => {
          if (!cancelled) {
            setSnapshot({
              query: trimmedQuery,
              results: [],
              error: "تعذّر البحث في الآيات. حاول مرة أخرى.",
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
            <EmptyTitle>ابحث في آيات القرآن الكريم</EmptyTitle>
            <EmptyDescription>
              اكتب كلمة أو عبارة بدون تشكيل للانتقال مباشرة إلى الآية وتظليلها
              في المصحف.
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

  if (snapshot.results.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center p-4">
        <Empty className="border-0 p-4">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <SearchXIcon />
            </EmptyMedia>
            <EmptyTitle>لا توجد نتائج مطابقة</EmptyTitle>
            <EmptyDescription>
              لم يتم العثور على آيات تطابق «{trimmedQuery}». جرّب كلمة أخرى أو
              تأكد من الإملاء.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </div>
    );
  }

  return (
    <ScrollArea className="h-[340px]">
      <div className="flex flex-col gap-1 p-2">
        <div className="flex items-center justify-between px-2 py-1 text-[0.8125rem] leading-[1.45] text-muted-foreground">
          <span>نتائج البحث</span>
          <span className="tabular-nums">
            {toArabicNumbers(snapshot.results.length)}
          </span>
        </div>

        {snapshot.results.map((result) => {
          const surah = SURAH_BY_NUMBER.get(result.surah);
          const surahName = surah ? surah.nameAr : `سورة ${toArabicNumbers(result.surah)}`;

          return (
            <button
              key={`${result.surah}:${result.ayah}`}
              type="button"
              onClick={() => onSelectVerse(result)}
              className="flex w-full cursor-pointer flex-col gap-1 rounded-md px-3 py-2 text-start transition-colors duration-150 hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
            >
              <div className="flex items-center justify-between gap-2 text-[0.8125rem] leading-[1.45] tabular-nums text-muted-foreground">
                <span className="font-medium text-primary">
                  {surahName} · آية {toArabicNumbers(result.ayah)}
                </span>
                <span>ص {toArabicNumbers(result.page)}</span>
              </div>
              <p className="line-clamp-2 text-[0.9375rem] leading-[1.6] text-popover-foreground">
                {result.textDisplay}
              </p>
            </button>
          );
        })}
      </div>
    </ScrollArea>
  );
}
