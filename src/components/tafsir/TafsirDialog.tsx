import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import {
  BookOpenTextIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Loader2Icon,
  Maximize2Icon,
  PanelLeftIcon,
  XIcon,
} from "lucide-react";
import type { AyahTeleportTarget } from "@/components/search/HizbRubuTab";
import { QvpTafsirVerseCanvas } from "@/components/tafsir/QvpTafsirVerseCanvas";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { SURAHS } from "@/data/quran-metadata";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import {
  getActiveTafsir,
  getAyahTafsir,
  listInstalledTafsirs,
  setActiveTafsir,
  type AyahTafsirDto,
  type InstalledTafsirDto,
} from "@/lib/ipc";
import { getAdjacentAyah, getAyahTexts } from "@/lib/quran-search";
import {
  getRiwayahSurahAyahCount,
  mapRiwayahAyahToHafs,
} from "@/lib/qiraat-map";
import { findAyahPageInActiveMushaf } from "@/lib/quran-engine";
import { parseTafsirHtml } from "@/lib/tafsir-format";
import { cn } from "@/lib/utils";

export interface TafsirAyahTarget {
  surah: number;
  ayah: number;
  page: number;
}

export interface TafsirDialogProps {
  open: boolean;
  docked?: boolean;
  canDock?: boolean;
  onToggleDocked?: () => void;
  activeMushafId: string;
  targetAyahs: readonly TafsirAyahTarget[];
  refreshToken: number;
  onOpenChange: (open: boolean) => void;
  onSelectAyahs: (targets: TafsirAyahTarget[]) => void;
  onJumpToAyah: (target: AyahTeleportTarget) => void;
}

interface TafsirEntrySection {
  key: string;
  dto: AyahTafsirDto;
  coveredAyahs: TafsirAyahTarget[];
}

export function TafsirDialog({
  open,
  docked = false,
  canDock = false,
  onToggleDocked,
  activeMushafId,
  targetAyahs,
  refreshToken,
  onOpenChange,
  onSelectAyahs,
  onJumpToAyah,
}: TafsirDialogProps) {
  const [installedTafsirs, setInstalledTafsirs] = useState<
    InstalledTafsirDto[]
  >([]);
  const [activeTafsirId, setActiveTafsirId] = useState<string | null>(null);
  const [isLoadingBooks, setIsLoadingBooks] = useState(false);

  const [ayahTextsState, setAyahTextsState] = useState<{
    key: string;
    map: Record<string, string>;
  } | null>(null);
  const [tafsirState, setTafsirState] = useState<{
    key: string;
    items: Array<{ target: TafsirAyahTarget; dto: AyahTafsirDto }>;
    error: string | null;
  } | null>(null);
  const [loadingKey, setLoadingKey] = useState<string | null>(null);
  const [activeSectionState, setActiveSectionState] = useState<{
    signature: string;
    sectionKey: string;
  } | null>(null);

  const tafsirScrollRef = useRef<HTMLDivElement | null>(null);
  const sectionRefs = useRef(new Map());
  const verseChipRefs = useRef(new Map());

  const ayahsSignature = useMemo(
    () => targetAyahs.map((a) => `${a.surah}:${a.ayah}`).join(","),
    [targetAyahs],
  );
  const tafsirRequestKey =
    activeTafsirId && ayahsSignature
      ? `${activeMushafId}|${activeTafsirId}|${ayahsSignature}`
      : null;

  const ayahTextMap = useMemo(
    () =>
      open && ayahsSignature && ayahTextsState?.key === ayahsSignature
        ? ayahTextsState.map
        : {},
    [ayahTextsState, ayahsSignature, open],
  );

  const tafsirItems = useMemo(
    () =>
      open && tafsirRequestKey && tafsirState?.key === tafsirRequestKey
        ? tafsirState.items
        : [],
    [open, tafsirRequestKey, tafsirState],
  );

  const errorMessage =
    open && tafsirRequestKey && tafsirState?.key === tafsirRequestKey
      ? tafsirState.error
      : null;

  const isLoadingTafsir =
    open && Boolean(tafsirRequestKey) && loadingKey === tafsirRequestKey;

  const loadBooks = useCallback(async () => {
    if (!isTauri()) {
      setInstalledTafsirs([]);
      setActiveTafsirId(null);
      return;
    }

    setIsLoadingBooks(true);
    try {
      const [books, savedActive] = await Promise.all([
        listInstalledTafsirs(),
        getActiveTafsir().catch(() => null),
      ]);
      setInstalledTafsirs(books);

      if (books.length === 0) {
        setActiveTafsirId(null);
      } else if (savedActive && books.some((b) => b.id === savedActive)) {
        setActiveTafsirId(savedActive);
      } else {
        setActiveTafsirId((prev) =>
          prev && books.some((b) => b.id === prev) ? prev : books[0].id,
        );
      }
    } catch {
      setInstalledTafsirs([]);
      setActiveTafsirId(null);
    } finally {
      setIsLoadingBooks(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      return;
    }
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) {
        void loadBooks();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [loadBooks, open, refreshToken]);

  useEffect(() => {
    if (!open || targetAyahs.length === 0 || !ayahsSignature) {
      return;
    }
    let cancelled = false;
    const mappedTargets = targetAyahs.map(({ surah, ayah }) => ({
      originalKey: `${surah}:${ayah}`,
      surah,
      hafsAyah: mapRiwayahAyahToHafs(activeMushafId, surah, ayah)[0] ?? ayah,
    }));
    getAyahTexts(
      mappedTargets.map(({ surah, hafsAyah }) => ({ surah, ayah: hafsAyah })),
    )
      .then((results) => {
        if (cancelled) {
          return;
        }
        const byHafsKey = new Map(
          results.map((item) => [`${item.surah}:${item.ayah}`, item.textDisplay]),
        );
        const nextMap: Record<string, string> = {};
        for (const target of mappedTargets) {
          const text = byHafsKey.get(`${target.surah}:${target.hafsAyah}`);
          if (text) {
            nextMap[target.originalKey] = text;
          }
        }
        setAyahTextsState({ key: ayahsSignature, map: nextMap });
      })
      .catch(() => {
        if (!cancelled) {
          setAyahTextsState({ key: ayahsSignature, map: {} });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeMushafId, ayahsSignature, open, targetAyahs]);

  useEffect(() => {
    if (
      !open ||
      targetAyahs.length === 0 ||
      !activeTafsirId ||
      !tafsirRequestKey ||
      !isTauri()
    ) {
      return;
    }

    let cancelled = false;
    void Promise.resolve()
      .then(() => {
        if (!cancelled) {
          setLoadingKey(tafsirRequestKey);
        }
        const queries = targetAyahs.flatMap((target) =>
          mapRiwayahAyahToHafs(activeMushafId, target.surah, target.ayah).map(
            (hafsAyah) => ({ target, hafsAyah }),
          ),
        );
        return Promise.all(
          queries.map(async ({ target, hafsAyah }) => ({
            target,
            dto: await getAyahTafsir(activeTafsirId, target.surah, hafsAyah),
          })),
        );
      })
      .then((dtos) => {
        if (!cancelled) {
          setTafsirState({ key: tafsirRequestKey, items: dtos, error: null });
          if (tafsirScrollRef.current) {
            tafsirScrollRef.current.scrollTop = 0;
          }
        }
      })
      .catch(() => {
        if (!cancelled) {
          setTafsirState({
            key: tafsirRequestKey,
            items: [],
            error: "تعذّر قراءة التفسير للآيات المحددة.",
          });
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingKey((prev) => (prev === tafsirRequestKey ? null : prev));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeMushafId, activeTafsirId, open, tafsirRequestKey, targetAyahs]);

  const handleBookChange = useCallback(async (nextId: string) => {
    setActiveTafsirId(nextId);
    if (!isTauri()) {
      return;
    }
    try {
      await setActiveTafsir(nextId);
    } catch {
      // Ignore persistence errors; selection still updates in memory.
    }
  }, []);

  const groupedSections = useMemo<TafsirEntrySection[]>(() => {
    const sections: TafsirEntrySection[] = [];
    const seenKeys = new Map<string, TafsirEntrySection>();

    for (const { target, dto } of tafsirItems) {
      const dedupeKey = dto.found
        ? `${dto.surah}:${dto.ayahStart ?? dto.requestedAyah}`
        : `missing:${target.surah}:${target.ayah}`;

      const existing = seenKeys.get(dedupeKey);
      if (existing) {
        if (
          !existing.coveredAyahs.some(
            (a) => a.surah === target.surah && a.ayah === target.ayah,
          )
        ) {
          existing.coveredAyahs.push(target);
        }
      } else {
        const created: TafsirEntrySection = {
          key: dedupeKey,
          dto,
          coveredAyahs: [target],
        };
        seenKeys.set(dedupeKey, created);
        sections.push(created);
      }
    }

    return sections;
  }, [tafsirItems]);

  const activeSectionKey = useMemo(() => {
    if (groupedSections.length === 0) {
      return null;
    }
    if (
      activeSectionState?.signature === ayahsSignature &&
      groupedSections.some((s) => s.key === activeSectionState.sectionKey)
    ) {
      return activeSectionState.sectionKey;
    }
    return groupedSections[0].key;
  }, [activeSectionState, ayahsSignature, groupedSections]);

  const activeCoveredAyahSet = useMemo(() => {
    if (targetAyahs.length <= 1 || !activeSectionKey) {
      return new Set<string>();
    }
    const section = groupedSections.find((s) => s.key === activeSectionKey);
    if (!section) {
      return new Set<string>();
    }
    return new Set(section.coveredAyahs.map((a) => `${a.surah}:${a.ayah}`));
  }, [activeSectionKey, groupedSections, targetAyahs.length]);

  const scrollToSection = useCallback(
    (sectionKey: string) => {
      setActiveSectionState({ signature: ayahsSignature, sectionKey });
      const el = sectionRefs.current.get(sectionKey);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    },
    [ayahsSignature],
  );

  const handleTafsirScroll = useCallback(() => {
    const container = tafsirScrollRef.current;
    if (!container || groupedSections.length <= 1) {
      return;
    }
    const containerTop = container.getBoundingClientRect().top;
    let bestKey = groupedSections[0].key;
    let bestOffset = Number.POSITIVE_INFINITY;

    for (const section of groupedSections) {
      const el = sectionRefs.current.get(section.key);
      if (!el) {
        continue;
      }
      const rect = el.getBoundingClientRect();
      const relativeTop = rect.top - containerTop;
      if (rect.bottom > containerTop + 24 && Math.abs(relativeTop) < bestOffset) {
        bestOffset = Math.abs(relativeTop);
        bestKey = section.key;
      }
    }

    setActiveSectionState((prev) =>
      prev?.signature === ayahsSignature && prev.sectionKey === bestKey
        ? prev
        : { signature: ayahsSignature, sectionKey: bestKey },
    );
  }, [ayahsSignature, groupedSections]);

  // Keep the highlighted verse visible in the horizontal strip when scrolling tafsir.
  useEffect(() => {
    if (!open || targetAyahs.length <= 1 || activeCoveredAyahSet.size === 0) {
      return;
    }
    const firstActiveKey = Array.from(activeCoveredAyahSet)[0];
    const chip = verseChipRefs.current.get(firstActiveKey);
    if (chip) {
      chip.scrollIntoView({
        behavior: "smooth",
        inline: "center",
        block: "nearest",
      });
    }
  }, [activeCoveredAyahSet, open, targetAyahs.length]);

  const singleTarget = targetAyahs.length === 1 ? targetAyahs[0] : null;

  const handleStepVerse = useCallback(
    async (direction: "prev" | "next") => {
      if (singleTarget) {
        if (activeMushafId !== "hafs") {
          const { surah, ayah } = singleTarget;
          const surahAyahCount =
            getRiwayahSurahAyahCount(activeMushafId, surah) ??
            SURAHS[surah - 1]?.ayahCount ??
            0;
          let nextSurah = surah;
          let nextAyah: number;
          if (direction === "next") {
            if (ayah < surahAyahCount) {
              nextAyah = ayah + 1;
            } else if (surah < 114) {
              nextSurah = surah + 1;
              nextAyah = 1;
            } else {
              return;
            }
          } else {
            if (ayah > 1) {
              nextAyah = ayah - 1;
            } else if (surah > 1) {
              nextSurah = surah - 1;
              nextAyah =
                getRiwayahSurahAyahCount(activeMushafId, nextSurah) ??
                SURAHS[nextSurah - 1]?.ayahCount ??
                1;
            } else {
              return;
            }
          }
          const nextPage = await findAyahPageInActiveMushaf(
            nextSurah,
            nextAyah,
            singleTarget.page,
          );
          const nextTarget = { surah: nextSurah, ayah: nextAyah, page: nextPage };
          onSelectAyahs([nextTarget]);
          onJumpToAyah(nextTarget);
          return;
        }

        const adjacent = await getAdjacentAyah(
          singleTarget.surah,
          singleTarget.ayah,
          direction,
        );
        if (!adjacent) {
          return;
        }
        onSelectAyahs([adjacent]);
        onJumpToAyah(adjacent);
        return;
      }

      if (groupedSections.length > 1 && activeSectionKey) {
        const currentIdx = groupedSections.findIndex(
          (s) => s.key === activeSectionKey,
        );
        if (currentIdx === -1) {
          return;
        }
        const nextIdx =
          direction === "next"
            ? Math.min(groupedSections.length - 1, currentIdx + 1)
            : Math.max(0, currentIdx - 1);
        if (nextIdx !== currentIdx) {
          scrollToSection(groupedSections[nextIdx].key);
        }
      }
    },
    [
      activeMushafId,
      activeSectionKey,
      groupedSections,
      onJumpToAyah,
      onSelectAyahs,
      scrollToSection,
      singleTarget,
    ],
  );

  // Keyboard shortcuts while modal is open:
  // ArrowLeft / ArrowRight -> next / prev verse
  // ArrowUp / ArrowDown -> prev / next tafsir book
  useEffect(() => {
    if (!open) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }

      if (event.key === "ArrowLeft") {
        event.preventDefault();
        void handleStepVerse("next");
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        void handleStepVerse("prev");
      } else if (
        (event.key === "ArrowUp" || event.key === "ArrowDown") &&
        target?.tagName !== "SELECT" &&
        installedTafsirs.length > 1
      ) {
        event.preventDefault();
        const currentIdx = installedTafsirs.findIndex(
          (b) => b.id === activeTafsirId,
        );
        const baseIdx = currentIdx === -1 ? 0 : currentIdx;
        const delta = event.key === "ArrowDown" ? 1 : -1;
        const nextIdx =
          (baseIdx + delta + installedTafsirs.length) %
          installedTafsirs.length;
        void handleBookChange(installedTafsirs[nextIdx].id);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [
    activeTafsirId,
    handleBookChange,
    handleStepVerse,
    installedTafsirs,
    open,
  ]);

  const headerSubtitle = useMemo(() => {
    if (targetAyahs.length === 0) {
      return "اختر آية أو أكثر من المصحف لعرض التفسير.";
    }
    if (targetAyahs.length === 1) {
      const only = targetAyahs[0];
      const surah = SURAHS[only.surah - 1];
      return surah
        ? `سورة ${surah.nameAr} · الآية ${toArabicNumbers(only.ayah)}`
        : `الآية ${toArabicNumbers(only.ayah)}`;
    }
    const first = targetAyahs[0];
    const last = targetAyahs[targetAyahs.length - 1];
    const firstSurah = SURAHS[first.surah - 1];
    const lastSurah = SURAHS[last.surah - 1];
    if (first.surah === last.surah && firstSurah) {
      return `سورة ${firstSurah.nameAr} · ${toArabicNumbers(targetAyahs.length)} آيات (${toArabicNumbers(first.ayah)}–${toArabicNumbers(last.ayah)})`;
    }
    return `${toArabicNumbers(targetAyahs.length)} آيات محددة (${firstSurah?.nameAr ?? first.surah} – ${lastSurah?.nameAr ?? last.surah})`;
  }, [targetAyahs]);

  const isPrevDisabled = singleTarget
    ? singleTarget.surah === 1 && singleTarget.ayah === 1
    : groupedSections.findIndex((s) => s.key === activeSectionKey) <= 0;

  const isNextDisabled = singleTarget
    ? singleTarget.surah === 114 && singleTarget.ayah === 6
    : groupedSections.findIndex((s) => s.key === activeSectionKey) >=
      groupedSections.length - 1;

  const isDockedView = docked && canDock;

  const headerActionButtons = (
    <div className="flex items-center gap-1">
      {targetAyahs.length > 0 && (
        <>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={isPrevDisabled}
                  onClick={() => void handleStepVerse("prev")}
                  aria-label="الآية السابقة"
                  className="text-muted-foreground hover:text-foreground"
                />
              }
            >
              <ChevronRightIcon />
            </TooltipTrigger>
            <TooltipContent side="bottom">الآية السابقة</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={isNextDisabled}
                  onClick={() => void handleStepVerse("next")}
                  aria-label="الآية التالية"
                  className="text-muted-foreground hover:text-foreground"
                />
              }
            >
              <ChevronLeftIcon />
            </TooltipTrigger>
            <TooltipContent side="bottom">الآية التالية</TooltipContent>
          </Tooltip>
        </>
      )}

      {canDock && onToggleDocked && (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={onToggleDocked}
                aria-label={
                  isDockedView
                    ? "فتح التفسير في نافذة"
                    : "عرض التفسير جانبياً"
                }
                className="text-muted-foreground hover:text-foreground"
              />
            }
          >
            {isDockedView ? <Maximize2Icon /> : <PanelLeftIcon />}
          </TooltipTrigger>
          <TooltipContent side="bottom">
            {isDockedView ? "فتح في نافذة" : "عرض جانبي"}
          </TooltipContent>
        </Tooltip>
      )}
    </div>
  );

  const tafsirBody = (
    <>

        {!isTauri() ? (
          <Empty className="border-0 py-8">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <BookOpenTextIcon />
              </EmptyMedia>
              <EmptyTitle>التفسير متاح في تطبيق سطح المكتب</EmptyTitle>
              <EmptyDescription>
                تُقرأ كتب التفسير محلياً من قاعدة بيانات SQLite داخل تطبيق
                سطح المكتب.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : isLoadingBooks && installedTafsirs.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-12 text-[0.8125rem] text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" />
            <span>جارٍ فحص كتب التفسير...</span>
          </div>
        ) : installedTafsirs.length === 0 ? (
          <Empty className="border-0 py-8">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <BookOpenTextIcon />
              </EmptyMedia>
              <EmptyTitle>لا توجد كتب تفسير منزّلة</EmptyTitle>
              <EmptyDescription>
                يمكنك تنزيل كتب التفسير من إدارة الموارد في الشريط العلوي
                لقراءتها دون إنترنت.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <>
            <div className="flex shrink-0 items-center gap-3">
              <label
                htmlFor="tafsir-book-select"
                className="shrink-0 text-[0.8125rem] font-medium text-muted-foreground"
              >
                كتاب التفسير
              </label>
              <select
                id="tafsir-book-select"
                value={activeTafsirId ?? ""}
                onChange={(event) => void handleBookChange(event.target.value)}
                className="h-8 min-w-0 flex-1 rounded-md border border-input bg-card px-2.5 text-[0.875rem] text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              >
                {installedTafsirs.map((book) => (
                  <option key={book.id} value={book.id}>
                    {book.nameAr}
                  </option>
                ))}
              </select>
            </div>

            {targetAyahs.length === 0 ? (
              <Empty className="border-0 py-8">
                <EmptyHeader>
                  <EmptyTitle>لم تُحدد أي آية</EmptyTitle>
                  <EmptyDescription>
                    حدد آية أو أكثر في المصحف ثم افتح التفسير.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <>
                {/* Pinned horizontally scrollable Mushaf verse line */}
                <div className="shrink-0 overflow-x-auto rounded-lg border border-border bg-mushaf-page px-3 py-2">
                  <div className="flex w-max flex-row flex-nowrap items-center gap-1">
                    {targetAyahs.map((target) => {
                      const key = `${target.surah}:${target.ayah}`;
                      const fallback = ayahTextMap[key] ?? "";
                      const isActive = activeCoveredAyahSet.has(key);
                      const matchingSection = groupedSections.find((s) =>
                        s.coveredAyahs.some(
                          (a) =>
                            a.surah === target.surah && a.ayah === target.ayah,
                        ),
                      );

                      return (
                        <button
                          key={`${key}:${target.page}`}
                          ref={(node) => {
                            if (node) {
                              verseChipRefs.current.set(key, node);
                            } else {
                              verseChipRefs.current.delete(key);
                            }
                          }}
                          type="button"
                          onClick={() => {
                            if (matchingSection) {
                              scrollToSection(matchingSection.key);
                            }
                          }}
                          className={cn(
                            "shrink-0 rounded-md px-1.5 py-0.5 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-ring",
                            targetAyahs.length > 1 && "cursor-pointer",
                            isActive &&
                              "bg-primary/20 ring-1 ring-primary/50",
                          )}
                        >
                          <QvpTafsirVerseCanvas
                            surah={target.surah}
                            ayah={target.ayah}
                            page={target.page}
                            fallbackText={fallback}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Vertically scrollable Tafsir body */}
                <div
                  ref={tafsirScrollRef}
                  onScroll={handleTafsirScroll}
                  className="min-h-0 flex-1 overflow-y-auto pe-2"
                >
                  <div className="flex flex-col gap-4 pb-2">
                    {isLoadingTafsir ? (
                      <div className="flex items-center justify-center gap-2 py-8 text-[0.875rem] text-muted-foreground">
                        <Loader2Icon className="size-4 animate-spin" />
                        <span>جارٍ تحميل التفسير...</span>
                      </div>
                    ) : errorMessage ? (
                      <div
                        role="alert"
                        className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-[0.875rem] text-destructive"
                      >
                        {errorMessage}
                      </div>
                    ) : (
                      <>
                        {groupedSections.map((section) => {
                          const { dto, coveredAyahs } = section;
                          const surahMeta = SURAHS[dto.surah - 1] ?? null;
                          const blocks = dto.found
                            ? parseTafsirHtml(dto.textHtml)
                            : [];
                          const isCurrentSection =
                            targetAyahs.length > 1 &&
                            activeSectionKey === section.key;

                          let rangeLabel = `الآية ${toArabicNumbers(dto.requestedAyah)}`;
                          if (dto.found && dto.ayahStart != null && surahMeta) {
                            const start = dto.ayahStart;
                            const end =
                              dto.nextEntryAyah != null
                                ? dto.nextEntryAyah - 1
                                : surahMeta.ayahCount;
                            if (end > start) {
                              rangeLabel = `الآيات ${toArabicNumbers(start)}–${toArabicNumbers(end)}`;
                            }
                          } else if (coveredAyahs.length > 1) {
                            rangeLabel = `الآيات ${toArabicNumbers(coveredAyahs[0].ayah)}–${toArabicNumbers(coveredAyahs[coveredAyahs.length - 1].ayah)}`;
                          }

                          return (
                            <section
                              key={section.key}
                              ref={(node) => {
                                if (node) {
                                  sectionRefs.current.set(section.key, node);
                                } else {
                                  sectionRefs.current.delete(section.key);
                                }
                              }}
                              className={cn(
                                "flex flex-col gap-3 rounded-lg border border-border bg-card/50 p-4 transition-colors duration-150",
                                isCurrentSection && "border-primary/45",
                              )}
                            >
                              <div className="flex items-center justify-between gap-2 border-b border-border/70 pb-2">
                                <span className="text-[0.9375rem] font-semibold text-primary">
                                  {surahMeta
                                    ? `سورة ${surahMeta.nameAr} · ${rangeLabel}`
                                    : rangeLabel}
                                </span>
                              </div>

                              {!dto.found || blocks.length === 0 ? (
                                <p className="text-[1rem] text-muted-foreground">
                                  لم يتضمن هذا الكتاب تفسيراً مستقلاً لهذه
                                  الآية.
                                </p>
                              ) : (
                                <div className="flex flex-col gap-3">
                                  {blocks.map((block, blockIndex) => {
                                    if (block.kind === "heading") {
                                      return (
                                        <h3
                                          key={blockIndex}
                                          className="text-[1.0625rem] font-semibold text-primary"
                                        >
                                          {block.segments.map((seg, i) => (
                                            <span key={i}>{seg.text}</span>
                                          ))}
                                        </h3>
                                      );
                                    }

                                    if (block.kind === "theme") {
                                      return (
                                        <div
                                          key={blockIndex}
                                          className="rounded-md border border-primary/25 bg-primary/10 px-3.5 py-2.5 text-[1rem] leading-[1.85] text-foreground"
                                        >
                                          {block.segments.map((seg, i) => (
                                            <span
                                              key={i}
                                              className={
                                                seg.isAyahQuote
                                                  ? "font-medium text-primary"
                                                  : undefined
                                              }
                                            >
                                              {seg.text}
                                            </span>
                                          ))}
                                        </div>
                                      );
                                    }

                                    if (block.kind === "benefit") {
                                      return (
                                        <div
                                          key={blockIndex}
                                          className="flex items-start gap-2.5 text-[1rem] leading-[1.85] text-muted-foreground"
                                        >
                                          <span
                                            aria-hidden="true"
                                            className="mt-2.5 size-1.5 shrink-0 rounded-full bg-primary"
                                          />
                                          <p className="flex-1">
                                            {block.segments.map((seg, i) => (
                                              <span
                                                key={i}
                                                className={
                                                  seg.isAyahQuote
                                                    ? "font-medium text-primary"
                                                    : undefined
                                                }
                                              >
                                                {seg.text}
                                              </span>
                                            ))}
                                          </p>
                                        </div>
                                      );
                                    }

                                    return (
                                      <p
                                        key={blockIndex}
                                        className="text-[1.0625rem] leading-[1.95] text-foreground/95"
                                      >
                                        {block.segments.map((seg, i) => (
                                          <span
                                            key={i}
                                            className={
                                              seg.isAyahQuote
                                                ? "font-medium text-primary"
                                                : undefined
                                            }
                                          >
                                            {seg.text}
                                          </span>
                                        ))}
                                      </p>
                                    );
                                  })}
                                </div>
                              )}
                            </section>
                          );
                        })}

                        {tafsirItems[0] &&
                          (tafsirItems[0].dto.author ||
                            tafsirItems[0].dto.edition) && (
                            <p className="px-1 text-[0.8125rem] text-muted-foreground">
                              {[
                                tafsirItems[0].dto.author,
                                tafsirItems[0].dto.edition,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </p>
                          )}
                      </>
                    )}
                  </div>
                </div>
              </>
            )}
          </>
        )}
    </>
  );

  if (isDockedView) {
    if (!open) {
      return null;
    }
    return (
      <aside
        dir="rtl"
        aria-label="التفسير"
        data-testid="tafsir-docked-panel"
        className="flex h-full w-[420px] shrink-0 flex-col gap-3 overflow-hidden border-s border-border bg-card p-4 text-card-foreground"
      >
        <div className="shrink-0 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BookOpenTextIcon
                aria-hidden="true"
                className="size-4 text-primary"
              />
              <h2 className="text-base font-semibold leading-none tracking-tight">
                التفسير
              </h2>
            </div>
            <div className="flex items-center gap-1">
              {headerActionButtons}
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => onOpenChange(false)}
                aria-label="إغلاق التفسير"
                className="text-muted-foreground hover:text-foreground"
              >
                <XIcon />
              </Button>
            </div>
          </div>
          <p className="text-sm text-muted-foreground tabular-nums">
            {headerSubtitle}
          </p>
        </div>
        {tafsirBody}
      </aside>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[85vh] max-h-[85vh] flex-col gap-3 overflow-hidden sm:max-w-[1080px]">
        <DialogHeader className="shrink-0 pe-6">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <BookOpenTextIcon
                aria-hidden="true"
                className="size-4 text-primary"
              />
              <DialogTitle>التفسير</DialogTitle>
            </div>
            {headerActionButtons}
          </div>
          <DialogDescription className="tabular-nums">
            {headerSubtitle}
          </DialogDescription>
        </DialogHeader>
        {tafsirBody}
      </DialogContent>
    </Dialog>
  );
}
