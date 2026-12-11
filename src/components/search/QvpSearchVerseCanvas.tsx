import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  CanvasRenderer,
  LAYER,
  Sel,
  type QvpPage,
  type QvpPassage,
  type QvpPassageLayout,
} from "@quran.ws/engine";
import { getHighlightRanges } from "quran-search-engine";
import {
  findAyahPageInActiveMushaf,
  getEngineActiveMushaf,
  getCurrentMushafInkHex,
  getQuranEngine,
  MUSHAF_MAX_PAGE,
} from "@/lib/quran-engine";
import { loadIsolatedQvpPage } from "@/lib/quran-image-export";

export interface QvpSearchVerseCanvasProps {
  surah: number;
  ayah: number;
  page: number;
  fallbackText: string;
  matchedWordIndices?: readonly number[];
  matchedTokens?: readonly string[];
  maxRows?: number;
}

const DEFAULT_WIDTH = 388;
const TARGET_LINE_SPACING_PX = 34;
const MAX_CANVAS_HEIGHT_PX = 108;
const SEARCH_MATCH_INK_HEX = "#4BB58E";
const SEARCH_MATCH_FILL_RGBA = "rgba(75, 181, 142, 0.18)";

function renderHighlightedFallback(
  text: string,
  matchedTokens?: readonly string[],
): ReactNode {
  if (!matchedTokens || matchedTokens.length === 0) {
    return text;
  }
  const ranges = getHighlightRanges(text, matchedTokens);
  if (ranges.length === 0) {
    return text;
  }

  const nodes: ReactNode[] = [];
  let cursor = 0;
  for (const range of ranges) {
    const start = Math.max(cursor, range.start);
    const end = Math.min(text.length, range.end);
    if (end <= start) {
      continue;
    }
    if (start > cursor) {
      nodes.push(text.slice(cursor, start));
    }
    nodes.push(
      <mark
        key={`${start}-${end}`}
        className="rounded bg-primary/20 px-0.5 text-primary"
      >
        {text.slice(start, end)}
      </mark>,
    );
    cursor = end;
  }
  if (cursor < text.length) {
    nodes.push(text.slice(cursor));
  }
  return nodes;
}

export function QvpSearchVerseCanvas({
  surah,
  ayah,
  page,
  fallbackText,
  matchedWordIndices,
  matchedTokens,
  maxRows,
}: QvpSearchVerseCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isVisible, setIsVisible] = useState(
    () => typeof IntersectionObserver === "undefined",
  );
  const [containerWidth, setContainerWidth] = useState(DEFAULT_WIDTH);
  const [loadFailed, setLoadFailed] = useState(false);
  const [renderedHeight, setRenderedHeight] = useState<number | null>(null);

  const matchedWordKey = useMemo(
    () => (matchedWordIndices ? matchedWordIndices.join(",") : ""),
    [matchedWordIndices],
  );
  const activeMushafId = getEngineActiveMushaf();

  useEffect(() => {
    const el = containerRef.current;
    if (!el) {
      return;
    }

    const updateWidth = () => {
      const nextWidth = Math.floor(el.clientWidth);
      if (nextWidth >= 200) {
        setContainerWidth(nextWidth);
      }
    };
    updateWidth();

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(updateWidth);
      ro.observe(el);
    }

    if (typeof IntersectionObserver === "undefined") {
      return () => ro?.disconnect();
    }

    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setIsVisible(true);
          io.disconnect();
        }
      },
      { rootMargin: "120px" },
    );
    io.observe(el);

    return () => {
      io.disconnect();
      ro?.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!isVisible) {
      return;
    }

    let cancelled = false;
    let passage: QvpPassage | null = null;
    const segPages: QvpPage[] = [];
    const releaseResources = () => {
      passage?.free();
      passage = null;
      for (const p of segPages) {
        p.free();
      }
      segPages.length = 0;
    };

    (async () => {
      try {
        const engine = await getQuranEngine();
        const targetPage =
          activeMushafId === "hafs"
            ? page
            : await findAyahPageInActiveMushaf(surah, ayah, page);
        if (cancelled) {
          return;
        }
        const firstPage = await loadIsolatedQvpPage(
          engine,
          targetPage,
          getCurrentMushafInkHex(),
          true,
          false,
        );
        segPages.push(firstPage);
        if (cancelled) {
          return;
        }

        const pageMap = new Map<number, QvpPage>([[targetPage, firstPage]]);

        if (
          !firstPage.ayahWordCount(surah, ayah).isComplete &&
          targetPage < MUSHAF_MAX_PAGE
        ) {
          const nextPage = await loadIsolatedQvpPage(
            engine,
            targetPage + 1,
            getCurrentMushafInkHex(),
            true,
            false,
          );
          segPages.push(nextPage);
          if (cancelled) {
            return;
          }
          pageMap.set(targetPage + 1, nextPage);
        }

        const matchedSet = new Set<number>(
          matchedWordKey
            ? matchedWordKey
                .split(",")
                .map((n) => Number.parseInt(n, 10))
                .filter((n) => Number.isFinite(n) && n > 0)
            : [],
        );

        if (matchedSet.size > 0) {
          for (const segPage of segPages) {
            for (const wordNum of matchedSet) {
              const wordIndex = segPage.findWord(surah, ayah, wordNum);
              if (wordIndex >= 0) {
                segPage.style(
                  Sel.wordChars(wordIndex, 0, 999),
                  SEARCH_MATCH_INK_HEX,
                  { layer: LAYER.HIGHLIGHT },
                );
              }
            }
          }
        }

        passage = engine.loadPassage(segPages, surah, ayah, ayah);
        const passageScale = TARGET_LINE_SPACING_PX / passage.lineSpacing;
        const layout: QvpPassageLayout | null = passage.layout({
          width: Math.max(220, containerWidth),
          scale: passageScale,
          lineSpacing: 1.15,
          padding: 4,
          align: "right",
          ...(maxRows ? { maxRows } : {}),
        });

        if (!layout) {
          throw new Error("Failed to lay out search verse passage.");
        }

        const canvas = canvasRef.current;
        if (!canvas || cancelled) {
          return;
        }

        const dpr = Math.max(1, window.devicePixelRatio || 1);
        const clampedHeight = Math.min(
          Math.ceil(layout.height),
          MAX_CANVAS_HEIGHT_PX,
        );
        canvas.width = Math.ceil(layout.width * dpr);
        canvas.height = Math.ceil(clampedHeight * dpr);
        canvas.style.width = `${layout.width}px`;
        canvas.style.height = `${clampedHeight}px`;

        const ctx = canvas.getContext("2d");
        if (!ctx) {
          return;
        }

        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        if (matchedSet.size > 0) {
          const wordBounds = new Map<
            number,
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
            if (!w || !pl || w.surah !== surah || w.ayah !== ayah) {
              continue;
            }
            if (!matchedSet.has(w.word)) {
              continue;
            }
            const x0 = layout.scale * (w.x0 * pl.kx + pl.dx);
            const y0 = layout.scale * (w.y0 * pl.ky + pl.dy);
            const x1 = layout.scale * (w.x1 * pl.kx + pl.dx);
            const y1 = layout.scale * (w.y1 * pl.ky + pl.dy);
            const loX = Math.min(x0, x1);
            const hiX = Math.max(x0, x1);
            const loY = Math.min(y0, y1);
            const hiY = Math.max(y0, y1);
            const existing = wordBounds.get(w.word);
            if (existing) {
              existing.minX = Math.min(existing.minX, loX);
              existing.minY = Math.min(existing.minY, loY);
              existing.maxX = Math.max(existing.maxX, hiX);
              existing.maxY = Math.max(existing.maxY, hiY);
            } else {
              wordBounds.set(w.word, {
                minX: loX,
                minY: loY,
                maxX: hiX,
                maxY: hiY,
              });
            }
          }

          ctx.save();
          ctx.scale(dpr, dpr);
          ctx.fillStyle = SEARCH_MATCH_FILL_RGBA;
          for (const b of wordBounds.values()) {
            const bw = b.maxX - b.minX;
            const bh = b.maxY - b.minY;
            if (bw <= 0 || bh <= 0) {
              continue;
            }
            ctx.beginPath();
            ctx.roundRect(b.minX - 3, b.minY - 2, bw + 6, bh + 4, 4);
            ctx.fill();
          }
          ctx.restore();
        }

        const styledDraws = passage.styledDrawList(pageMap);
        CanvasRenderer.drawPassage(ctx, layout, pageMap, {
          x: 0,
          y: 0,
          dpr,
          ink: "page",
          draws: styledDraws,
        });

        setRenderedHeight(clampedHeight);
        setLoadFailed(false);
      } catch {
        if (!cancelled) {
          setLoadFailed(true);
        }
      } finally {
        releaseResources();
      }
    })();

    return () => {
      cancelled = true;
      releaseResources();
    };
  }, [activeMushafId, ayah, containerWidth, isVisible, matchedWordKey, maxRows, page, surah]);

  return (
    <div
      ref={containerRef}
      className="relative w-full overflow-hidden"
      style={{
        minHeight: renderedHeight ? `${renderedHeight}px` : "38px",
      }}
    >
      {loadFailed ? (
        <p
          className={`${
            maxRows === 1 ? "line-clamp-1" : "line-clamp-2"
          } text-[0.9375rem] leading-[1.6] text-popover-foreground`}
        >
          {renderHighlightedFallback(fallbackText, matchedTokens)}
        </p>
      ) : (
        <canvas
          ref={canvasRef}
          aria-label={fallbackText}
          className="block max-w-full"
        />
      )}
    </div>
  );
}
