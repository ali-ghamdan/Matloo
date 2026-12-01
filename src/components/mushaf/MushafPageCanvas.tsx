import { useEffect, useRef, useState } from "react";
import { CanvasRenderer, type QvpPage } from "@quran.ws/engine";
import {
  acquireMushafPage,
  clampMushafPage,
  releaseMushafPage,
} from "@/lib/quran-engine";
import { cn } from "@/lib/utils";

export interface MushafPageCanvasProps {
  pageNumber: number;
  width: number;
  height: number;
  highlightedAyahKey?: string | null;
  className?: string;
}

type RenderStatus =
  | { kind: "ready"; page: number }
  | { kind: "error"; page: number };

const PAGE_PAD_TOP = 12;
const PAGE_PAD_BOTTOM = 12;
const PAGE_PAD_INLINE = 16;
const SEARCH_HIGHLIGHT_BAND = "#3D997833";

export function MushafPageCanvas({
  pageNumber,
  width,
  height,
  highlightedAyahKey = null,
  className,
}: MushafPageCanvasProps) {
  const safePage = clampMushafPage(pageNumber);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<CanvasRenderer | null>(null);
  const [status, setStatus] = useState<RenderStatus | null>(null);

  useEffect(() => {
    let cancelled = false;
    let acquired = false;

    const renderPage = (page: QvpPage) => {
      const canvas = canvasRef.current;
      if (!canvas || width <= 0 || height <= 0) {
        return;
      }

      const dpr = Math.max(1, window.devicePixelRatio || 1);
      const backingWidth = Math.max(1, Math.round(width * dpr));
      const backingHeight = Math.max(1, Math.round(height * dpr));

      if (canvas.width !== backingWidth || canvas.height !== backingHeight) {
        canvas.width = backingWidth;
        canvas.height = backingHeight;
      }

      if (!rendererRef.current) {
        rendererRef.current = new CanvasRenderer(canvas);
      }

      const layout = page.layout({
        viewportW: width,
        viewportH: height,
        padTop: PAGE_PAD_TOP,
        padBottom: PAGE_PAD_BOTTOM,
        padLeft: PAGE_PAD_INLINE,
        padRight: PAGE_PAD_INLINE,
        lineSpacing: 1.0,
        fillHeight: false,
        gridLines: 0,
      });

      page.clearHighlights();
      if (highlightedAyahKey) {
        page.highlight(highlightedAyahKey, {
          mode: "band",
          band: SEARCH_HIGHLIGHT_BAND,
        });
      }

      rendererRef.current.draw(
        page,
        {
          scale: layout.fitScale,
          offsetX: layout.fitX,
          offsetY: layout.fitY,
        },
        dpr,
      );
    };

    acquireMushafPage(safePage)
      .then((page) => {
        if (cancelled) {
          releaseMushafPage(safePage);
          return;
        }
        acquired = true;
        renderPage(page);
        setStatus({ kind: "ready", page: safePage });
      })
      .catch(() => {
        if (!cancelled) {
          setStatus({ kind: "error", page: safePage });
        }
      });

    return () => {
      cancelled = true;
      if (acquired) {
        releaseMushafPage(safePage);
      }
    };
  }, [safePage, width, height, highlightedAyahKey]);

  const isLoading = status?.page !== safePage;
  const hasError = status?.kind === "error" && status.page === safePage;

  return (
    <div
      className={cn(
        "relative shrink-0 overflow-hidden rounded-lg bg-mushaf-page shadow-sm ring-1 ring-border/70",
        className,
      )}
      style={{ width, height }}
      aria-busy={isLoading}
    >
      <canvas
        ref={canvasRef}
        className="block size-full"
        style={{ width, height }}
        aria-label={`صفحة المصحف رقم ${safePage}`}
      />

      {isLoading && (
        <div
          className="pointer-events-none absolute inset-0 flex items-center justify-center bg-mushaf-page/90 text-[0.8125rem] leading-[1.45] text-muted-foreground"
          role="status"
          aria-live="polite"
        >
          جارٍ تحميل الصفحة...
        </div>
      )}

      {hasError && (
        <div
          className="absolute inset-0 flex items-center justify-center bg-mushaf-page p-4 text-center text-[0.8125rem] leading-[1.45] text-destructive"
          role="alert"
        >
          تعذّر تحميل الصفحة رقم {safePage}
        </div>
      )}
    </div>
  );
}
