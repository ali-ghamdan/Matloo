import { useEffect, useRef, useState } from "react";
import {
  CanvasRenderer,
  type QvpPage,
  type QvpPassage,
  type QvpPassageLayout,
} from "@quran.ws/engine";
import {
  getQuranEngine,
  MUSHAF_INK_HEX,
  MUSHAF_MAX_PAGE,
} from "@/lib/quran-engine";
import { loadIsolatedQvpPage } from "@/lib/quran-image-export";

export interface QvpSearchVerseCanvasProps {
  surah: number;
  ayah: number;
  page: number;
  fallbackText: string;
}

const DEFAULT_WIDTH = 388;
const TARGET_LINE_SPACING_PX = 34;
const MAX_CANVAS_HEIGHT_PX = 108;

export function QvpSearchVerseCanvas({
  surah,
  ayah,
  page,
  fallbackText,
}: QvpSearchVerseCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isVisible, setIsVisible] = useState(
    () => typeof IntersectionObserver === "undefined",
  );
  const [containerWidth, setContainerWidth] = useState(DEFAULT_WIDTH);
  const [loadFailed, setLoadFailed] = useState(false);
  const [renderedHeight, setRenderedHeight] = useState<number | null>(null);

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

    (async () => {
      try {
        const engine = await getQuranEngine();
        const firstPage = await loadIsolatedQvpPage(
          engine,
          page,
          MUSHAF_INK_HEX,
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
            MUSHAF_INK_HEX,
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
          width: Math.max(220, containerWidth),
          scale: passageScale,
          lineSpacing: 1.15,
          padding: 4,
          align: "right",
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
      }
    })();

    return () => {
      cancelled = true;
      passage?.free();
      for (const p of segPages) {
        p.free();
      }
    };
  }, [ayah, containerWidth, isVisible, page, surah]);

  return (
    <div
      ref={containerRef}
      className="relative w-full overflow-hidden"
      style={{
        minHeight: renderedHeight ? `${renderedHeight}px` : "38px",
      }}
    >
      {loadFailed ? (
        <p className="line-clamp-2 text-[0.9375rem] leading-[1.6] text-popover-foreground">
          {fallbackText}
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
