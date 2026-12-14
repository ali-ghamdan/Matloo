import { useEffect, useMemo, useRef, useState } from "react";
import {
  CanvasRenderer,
  LAYER,
  Sel,
  type QvpPage,
  type QvpPassage,
  type QvpPassageLayout,
} from "@quran.ws/engine";
import type {
  TasmeeFlagItem,
  TasmeeSummaryAyah,
} from "@/hooks/useTasmeeSession";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import { getQuranEngine, MUSHAF_MAX_PAGE } from "@/lib/quran-engine";
import { loadIsolatedQvpPage } from "@/lib/quran-image-export";
import { ensurePageLettersAttached } from "@/lib/quran-tajweed";
import {
  computeLetterHighlightRanges,
  tokenIndexToCharRange,
} from "@/lib/tasmee-phoneme-arabic";

export interface QvpSummaryVerseCanvasProps {
  ayah: TasmeeSummaryAyah;
  flagsByWordKey: ReadonlyMap<string, TasmeeFlagItem>;
  activePlaybackWordKey: string | null;
  readonly activePlaybackPhoneme?: {
    readonly wordKey: string;
    readonly tokenIndexInWord: number;
    readonly tokenId: number;
  } | null;
  selectedWordKey: string | null;
  onActiveWordRect?: (info: {
    wordKey: string;
    top: number;
    bottom: number;
  }) => void;
  onHoverFlagWord: (
    wordKey: string | null,
    anchor?: { x: number; y: number },
  ) => void;
  onSelectFlagWord: (
    wordKey: string,
    anchor: { x: number; y: number },
  ) => void;
  onJumpToAyah: (target: { surah: number; ayah: number; page: number }) => void;
}

interface RenderedWordRect {
  wordKey: string;
  x: number;
  y: number;
  w: number;
  h: number;
  flagged: boolean;
}

interface LoadedPassageState {
  layout: QvpPassageLayout;
  pageMap: Map<number, QvpPage>;
  styledDraws: ReturnType<QvpPassage["styledDrawList"]>;
  wordRects: RenderedWordRect[];
  wordForms: Map<string, { qpc: string }>;
}

const DEFAULT_WIDTH = 560;

export function QvpSummaryVerseCanvas({
  ayah,
  flagsByWordKey,
  activePlaybackWordKey,
  activePlaybackPhoneme,
  selectedWordKey,
  onActiveWordRect,
  onHoverFlagWord,
  onSelectFlagWord,
  onJumpToAyah,
}: QvpSummaryVerseCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const loadedRef = useRef<LoadedPassageState | null>(null);
  const wordRectsRef = useRef<RenderedWordRect[]>([]);
  const wordFormsRef = useRef<Map<string, { qpc: string }>>(new Map());

  const [containerWidth, setContainerWidth] = useState(DEFAULT_WIDTH);
  const [renderRev, setRenderRev] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);

  const ayahWordByKey = useMemo(() => {
    const map = new Map<string, TasmeeSummaryAyah["words"][number]>();
    for (const w of ayah.words) {
      map.set(w.wordKey, w);
    }
    return map;
  }, [ayah.words]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") {
      return;
    }
    const update = () => {
      const w = Math.floor(el.clientWidth);
      if (w >= 200) {
        setContainerWidth(w);
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    let passage: QvpPassage | null = null;
    const segPages: QvpPage[] = [];

    (async () => {
      try {
        const engine = await getQuranEngine();
        const firstPage = await loadIsolatedQvpPage(
          engine,
          ayah.page,
          "#EDEAE4",
          true,
          false,
        );
        segPages.push(firstPage);
        if (cancelled) {
          return;
        }

        await ensurePageLettersAttached(firstPage, ayah.page);
        if (cancelled) {
          return;
        }

        const pageMap = new Map<number, QvpPage>([[ayah.page, firstPage]]);

        if (
          !firstPage.ayahWordCount(ayah.surah, ayah.ayah).isComplete &&
          ayah.page < MUSHAF_MAX_PAGE
        ) {
          const nextPage = await loadIsolatedQvpPage(
            engine,
            ayah.page + 1,
            "#EDEAE4",
            true,
            false,
          );
          segPages.push(nextPage);
          if (cancelled) {
            return;
          }
          await ensurePageLettersAttached(nextPage, ayah.page + 1);
          if (cancelled) {
            return;
          }
          pageMap.set(ayah.page + 1, nextPage);
        }

        const wordForms = new Map<string, { qpc: string }>();
        for (const p of segPages) {
          for (const word of ayah.words) {
            const wordIndex = p.findWord(ayah.surah, ayah.ayah, word.wordNumber);
            if (wordIndex < 0) {
              continue;
            }
            const qpcForm = p.wordForm(wordIndex, "qpc");
            if (qpcForm) {
              wordForms.set(word.wordKey, { qpc: qpcForm });
            }
            if (word.status === "unrecited" || word.fullStatus === "hidden") {
              p.style(Sel.wordChars(wordIndex, 0, 999), "#EDEAE455", {
                layer: LAYER.THEME,
              });
            } else if (word.fullStatus === "peeked") {
              p.style(Sel.wordChars(wordIndex, 0, 999), "#92400E", {
                layer: LAYER.HIGHLIGHT,
              });
            } else if (word.fullStatus === "self_corrected") {
              p.style(Sel.wordChars(wordIndex, 0, 999), "#10B981", {
                layer: LAYER.HIGHLIGHT,
              });
            } else if (word.fullStatus === "skipped") {
              p.style(Sel.wordChars(wordIndex, 0, 999), "#9CA3AF", {
                layer: LAYER.HIGHLIGHT,
              });
            }
            const flag = flagsByWordKey.get(word.wordKey);
            if (flag) {
              const qpc = p.wordForm(wordIndex, "qpc");
              const ranges =
                qpc && p.hasLetters()
                  ? computeLetterHighlightRanges(
                      qpc,
                      flag.expectedUnits ??
                        ayahWordByKey.get(word.wordKey)?.expectedTokenIds ??
                        [],
                      flag.predictedUnits ?? [],
                      flag.severity,
                      flag.siteConsonantOffset,
                    )
                  : [];
              if (ranges.length > 0) {
                for (const r of ranges) {
                  p.style(
                    Sel.wordChars(wordIndex, r.from, r.to),
                    r.status === "error" ? "#EF4444" : "#F59E0B",
                    { layer: LAYER.HIGHLIGHT },
                  );
                }
              } else {
                p.style(
                  Sel.wordChars(wordIndex, 0, 999),
                  flag.severity === "red" ? "#EF4444" : "#F59E0B",
                  { layer: LAYER.HIGHLIGHT },
                );
              }
            }
          }
        }

        passage = engine.loadPassage(
          segPages,
          ayah.surah,
          ayah.ayah,
          ayah.ayah,
        );
        const targetLineSpacingPx = 44;
        const passageScale = targetLineSpacingPx / passage.lineSpacing;
        const layout = passage.layout({
          width: Math.max(260, containerWidth),
          scale: passageScale,
          lineSpacing: 1.22,
          padding: 12,
          align: "center",
        });
        if (!layout) {
          throw new Error("تعذّر تنسيق الآية للعرض.");
        }

        const wordBounds = new Map<
          string,
          { minX: number; minY: number; maxX: number; maxY: number }
        >();
        for (const dr of layout.draws) {
          const p = pageMap.get(dr.page);
          const wIdx = p ? p.pathWord(dr.path) : -1;
          if (!p || wIdx < 0) {
            continue;
          }
          const w = p.words[wIdx];
          const pl = layout.placements[dr.placement];
          if (!w || !pl) {
            continue;
          }
          const wordKey = `${w.surah}:${w.ayah}:${w.word}`;
          const x0 = layout.scale * (w.x0 * pl.kx + pl.dx);
          const y0 = layout.scale * (w.y0 * pl.ky + pl.dy);
          const x1 = layout.scale * (w.x1 * pl.kx + pl.dx);
          const y1 = layout.scale * (w.y1 * pl.ky + pl.dy);
          const loX = Math.min(x0, x1);
          const hiX = Math.max(x0, x1);
          const loY = Math.min(y0, y1);
          const hiY = Math.max(y0, y1);
          const existing = wordBounds.get(wordKey);
          if (existing) {
            existing.minX = Math.min(existing.minX, loX);
            existing.minY = Math.min(existing.minY, loY);
            existing.maxX = Math.max(existing.maxX, hiX);
            existing.maxY = Math.max(existing.maxY, hiY);
          } else {
            wordBounds.set(wordKey, {
              minX: loX,
              minY: loY,
              maxX: hiX,
              maxY: hiY,
            });
          }
        }

        const wordRects: RenderedWordRect[] = [];
        for (const [wordKey, b] of wordBounds.entries()) {
          const bw = b.maxX - b.minX;
          const bh = b.maxY - b.minY;
          if (bw <= 0 || bh <= 0) {
            continue;
          }
          const summaryWord = ayahWordByKey.get(wordKey);
          wordRects.push({
            wordKey,
            x: b.minX,
            y: b.minY,
            w: bw,
            h: bh,
            flagged:
              flagsByWordKey.has(wordKey) ||
              summaryWord?.fullStatus === "error" ||
              summaryWord?.fullStatus === "skipped" ||
              summaryWord?.fullStatus === "peeked" ||
              summaryWord?.fullStatus === "self_corrected" ||
              summaryWord?.status === "error",
          });
        }

        const styledDraws = passage.styledDrawList(pageMap);
        loadedRef.current = {
          layout,
          pageMap,
          styledDraws,
          wordRects,
          wordForms,
        };
        wordRectsRef.current = wordRects;
        wordFormsRef.current = wordForms;
        setLoadFailed(false);
        setRenderRev((r) => r + 1);
      } catch {
        if (!cancelled) {
          loadedRef.current = null;
          wordRectsRef.current = [];
          wordFormsRef.current = new Map();
          setLoadFailed(true);
        }
      }
    })();

    return () => {
      cancelled = true;
      loadedRef.current = null;
      passage?.free();
      for (const p of segPages) {
        p.free();
      }
    };
  }, [
    ayah.ayah,
    ayah.page,
    ayah.surah,
    ayah.words,
    ayahWordByKey,
    containerWidth,
    flagsByWordKey,
  ]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const loaded = loadedRef.current;
    if (!canvas || !loaded) {
      return;
    }

    const { layout, pageMap, styledDraws, wordRects } = loaded;
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    canvas.width = Math.ceil(layout.width * dpr);
    canvas.height = Math.ceil(layout.height * dpr);
    canvas.style.width = `${layout.width}px`;
    canvas.style.height = `${layout.height}px`;

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return;
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    ctx.save();
    ctx.scale(dpr, dpr);
    for (const wr of wordRects) {
      const flag = flagsByWordKey.get(wr.wordKey);
      const isPlaybackActive = wr.wordKey === activePlaybackWordKey;
      const isSelected = wr.wordKey === selectedWordKey;

      const phonemeRange =
        activePlaybackPhoneme && wr.wordKey === activePlaybackPhoneme.wordKey
          ? (() => {
              const qpc = wordFormsRef.current.get(wr.wordKey)?.qpc;
              if (!qpc) return null;
              return tokenIndexToCharRange(
                qpc,
                ayahWordByKey.get(wr.wordKey)?.expectedTokenIds ?? [],
                activePlaybackPhoneme.tokenIndexInWord,
              );
            })()
          : null;

      if (activePlaybackPhoneme && phonemeRange && wr.wordKey === activePlaybackPhoneme.wordKey) {
        const qpc = wordFormsRef.current.get(wr.wordKey)?.qpc ?? "";
        const cpLen = Array.from(qpc).length;
        ctx.fillStyle = "rgba(14,165,233,0.18)";
        ctx.strokeStyle = "#0EA5E9";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(wr.x - 2, wr.y - 2, wr.w + 4, wr.h + 4, 5);
        ctx.fill();
        ctx.stroke();
        if (cpLen > 0) {
          const subW = Math.max(3, wr.w * ((phonemeRange.to - phonemeRange.from + 1) / cpLen));
          const subX = wr.x + wr.w * (1 - (phonemeRange.to + 1) / cpLen);
          ctx.fillStyle = "rgba(14,165,233,0.55)";
          ctx.beginPath();
          ctx.roundRect(subX, wr.y + 2, subW, wr.h - 4, 3);
          ctx.fill();
        }
      } else if (isPlaybackActive) {
        ctx.fillStyle = "rgba(75, 181, 142, 0.28)";
        ctx.strokeStyle = "#4BB58E";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(wr.x - 2, wr.y - 2, wr.w + 4, wr.h + 4, 5);
        ctx.fill();
        ctx.stroke();
      } else if (flag) {
        ctx.fillStyle =
          flag.severity === "red"
            ? "rgba(239, 68, 68, 0.16)"
            : "rgba(245, 158, 11, 0.16)";
        ctx.beginPath();
        ctx.roundRect(wr.x - 2, wr.y - 2, wr.w + 4, wr.h + 4, 5);
        ctx.fill();
        if (isSelected) {
          ctx.strokeStyle = flag.severity === "red" ? "#EF4444" : "#F59E0B";
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      }
    }
    ctx.restore();

    ctx.save();
    CanvasRenderer.drawPassage(ctx, layout, pageMap, {
      x: 0,
      y: 0,
      dpr,
      ink: "page",
      draws: styledDraws,
    });
    ctx.restore();

    if (activePlaybackWordKey && onActiveWordRect) {
      const activeRect = wordRects.find(
        (wr) => wr.wordKey === activePlaybackWordKey,
      );
      if (activeRect) {
        onActiveWordRect({
          wordKey: activeRect.wordKey,
          top: activeRect.y,
          bottom: activeRect.y + activeRect.h,
        });
      }
    }
  }, [
    renderRev,
    activePlaybackWordKey,
    activePlaybackPhoneme,
    ayahWordByKey,
    selectedWordKey,
    flagsByWordKey,
    onActiveWordRect,
  ]);

  const hitTestFlaggedWord = (
    clientX: number,
    clientY: number,
  ): RenderedWordRect | null => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return null;
    }
    const rect = canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    for (const wr of wordRectsRef.current) {
      if (
        wr.flagged &&
        mx >= wr.x - 2 &&
        mx <= wr.x + wr.w + 2 &&
        my >= wr.y - 2 &&
        my <= wr.y + wr.h + 2
      ) {
        return wr;
      }
    }
    return null;
  };

  if (loadFailed || renderRev === 0) {
    return (
      <div
        ref={containerRef}
        role="button"
        tabIndex={0}
        onClick={() =>
          onJumpToAyah({
            surah: ayah.surah,
            ayah: ayah.ayah,
            page: ayah.page,
          })
        }
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onJumpToAyah({
              surah: ayah.surah,
              ayah: ayah.ayah,
              page: ayah.page,
            });
          }
        }}
        className="cursor-pointer rounded-md p-1.5 text-right font-serif text-xl leading-[2.45] transition-colors hover:bg-muted/30"
      >
        {ayah.words.map((w) => (
          <span
            key={w.wordKey}
            className={`me-1.5 ${
              w.wordKey === activePlaybackWordKey
                ? "rounded bg-primary/25 px-1 text-primary ring-1 ring-primary"
                : ""
            }`}
          >
            {w.textUthmani || "—"}
          </span>
        ))}
        <span className="ms-1 text-base text-primary">
          ﴿{toArabicNumbers(ayah.ayah)}﴾
        </span>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="relative w-full">
      <canvas
        ref={canvasRef}
        title="اضغط للانتقال إلى الآية في المصحف"
        onMouseMove={(e) => {
          const hit = hitTestFlaggedWord(e.clientX, e.clientY);
          if (hit) {
            e.currentTarget.style.cursor = "pointer";
            onHoverFlagWord(hit.wordKey, {
              x: hit.x + hit.w / 2,
              y: hit.y,
            });
          } else {
            e.currentTarget.style.cursor = "pointer";
            onHoverFlagWord(null);
          }
        }}
        onMouseLeave={() => onHoverFlagWord(null)}
        onClick={(e) => {
          const hit = hitTestFlaggedWord(e.clientX, e.clientY);
          if (hit) {
            e.stopPropagation();
            onSelectFlagWord(hit.wordKey, {
              x: hit.x + hit.w / 2,
              y: hit.y,
            });
          } else {
            onJumpToAyah({
              surah: ayah.surah,
              ayah: ayah.ayah,
              page: ayah.page,
            });
          }
        }}
        className="block w-full rounded-md transition-colors hover:bg-muted/20"
      />
    </div>
  );
}
