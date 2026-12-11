import { useEffect, useRef, useState } from "react";
import {
  CanvasRenderer,
  type QvpPage,
  type QvpPassage,
  type QvpPassageLayout,
} from "@quran.ws/engine";
import {
  getEngineActiveMushaf,
  getCurrentMushafInkHex,
  getQuranEngine,
  MUSHAF_MAX_PAGE,
} from "@/lib/quran-engine";
import { loadIsolatedQvpPage } from "@/lib/quran-image-export";

export interface QvpTafsirVerseCanvasProps {
  surah: number;
  ayah: number;
  page: number;
  fallbackText: string;
}

const TARGET_LINE_SPACING_PX = 36;
const HORIZONTAL_LAYOUT_WIDTH = 16_000;
const HORIZONTAL_PAD_PX = 6;

export function QvpTafsirVerseCanvas({
  surah,
  ayah,
  page,
  fallbackText,
}: QvpTafsirVerseCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [renderedSize, setRenderedSize] = useState<{
    key: string;
    width: number;
    height: number;
  } | null>(null);

  const activeMushafId = getEngineActiveMushaf();
  const verseKey = `${activeMushafId}:${surah}:${ayah}:${page}`;
  const loadFailed = failedKey === verseKey;
  const renderedWidth =
    renderedSize?.key === verseKey ? renderedSize.width : null;
  const renderedHeight =
    renderedSize?.key === verseKey ? renderedSize.height : null;

  useEffect(() => {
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
        const firstPage = await loadIsolatedQvpPage(
          engine,
          page,
          getCurrentMushafInkHex(),
          true,
          false,
        );
        segPages.push(firstPage);
        if (cancelled) {
          return;
        }

        const pageMap = new Map<number, QvpPage>([[page, firstPage]]);

        if (
          !firstPage.ayahWordCount(surah, ayah).isComplete &&
          page < MUSHAF_MAX_PAGE
        ) {
          const nextPage = await loadIsolatedQvpPage(
            engine,
            page + 1,
            getCurrentMushafInkHex(),
            true,
            false,
          );
          segPages.push(nextPage);
          if (cancelled) {
            return;
          }
          pageMap.set(page + 1, nextPage);
        }

        passage = engine.loadPassage(segPages, surah, ayah, ayah);
        const passageScale = TARGET_LINE_SPACING_PX / passage.lineSpacing;
        const layout: QvpPassageLayout | null = passage.layout({
          width: HORIZONTAL_LAYOUT_WIDTH,
          scale: passageScale,
          lineSpacing: 1.2,
          padding: HORIZONTAL_PAD_PX,
          align: "right",
        });

        if (!layout) {
          throw new Error("Failed to lay out tafsir verse passage.");
        }

        const canvas = canvasRef.current;
        if (!canvas || cancelled) {
          return;
        }

        let minX = Number.POSITIVE_INFINITY;
        let maxX = Number.NEGATIVE_INFINITY;
        for (const dr of layout.draws) {
          const p = pageMap.get(dr.page);
          const pl = layout.placements[dr.placement];
          if (!p || !pl) {
            continue;
          }
          const wIdx = p.pathWord(dr.path);
          if (wIdx >= 0) {
            const w = p.words[wIdx];
            if (w) {
              const x0 = layout.scale * (w.x0 * pl.kx + pl.dx);
              const x1 = layout.scale * (w.x1 * pl.kx + pl.dx);
              minX = Math.min(minX, x0, x1);
              maxX = Math.max(maxX, x0, x1);
            }
          } else {
            const cx = layout.scale * pl.dx;
            minX = Math.min(minX, cx - 18);
            maxX = Math.max(maxX, cx + 18);
          }
        }

        const hasBounds = Number.isFinite(minX) && maxX > minX;
        const contentWidth = hasBounds
          ? Math.min(16_000, Math.max(24, Math.ceil(maxX - minX) + HORIZONTAL_PAD_PX * 2))
          : 200;
        const offsetX = hasBounds ? -minX + HORIZONTAL_PAD_PX : 0;
        const height = Math.ceil(layout.height);

        const dpr = Math.max(1, window.devicePixelRatio || 1);
        canvas.width = Math.ceil(contentWidth * dpr);
        canvas.height = Math.ceil(height * dpr);
        canvas.style.width = `${contentWidth}px`;
        canvas.style.height = `${height}px`;

        const ctx = canvas.getContext("2d");
        if (!ctx) {
          return;
        }

        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        const styledDraws = passage.styledDrawList(pageMap);
        CanvasRenderer.drawPassage(ctx, layout, pageMap, {
          x: offsetX,
          y: 0,
          dpr,
          ink: "page",
          draws: styledDraws,
        });

        if (!cancelled) {
          setRenderedSize({ key: verseKey, width: contentWidth, height });
          setFailedKey((prev) => (prev === verseKey ? null : prev));
        }
      } catch {
        if (!cancelled) {
          setFailedKey(verseKey);
        }
      } finally {
        releaseResources();
      }
    })();

    return () => {
      cancelled = true;
      releaseResources();
    };
  }, [activeMushafId, ayah, page, surah, verseKey]);

  return (
    <div className="shrink-0" dir="rtl">
      {loadFailed ? (
        <span className="whitespace-nowrap text-[1.0625rem] leading-[1.9] text-mushaf-ink">
          {fallbackText}
        </span>
      ) : (
        <div
          className="relative"
          style={
            renderedWidth && renderedHeight
              ? undefined
              : { minWidth: "64px", minHeight: `${TARGET_LINE_SPACING_PX}px` }
          }
        >
          <canvas
            ref={canvasRef}
            className="block"
            aria-label={fallbackText || `الآية ${ayah}`}
          />
        </div>
      )}
    </div>
  );
}
