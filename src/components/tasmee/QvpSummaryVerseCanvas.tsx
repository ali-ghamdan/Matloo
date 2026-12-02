import { useEffect, useMemo, useRef, useState } from "react";
import { LAYER, Sel, type QvpPage } from "@quran.ws/engine";
import type {
  TasmeeFlagItem,
  TasmeeSummaryAyah,
} from "@/hooks/useTasmeeSession";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import { getQuranEngine } from "@/lib/quran-engine";
import { loadIsolatedQvpPage } from "@/lib/quran-image-export";
import { ensurePageLettersAttached } from "@/lib/quran-tajweed";
import { computeLetterHighlightRanges } from "@/lib/tasmee-phoneme-arabic";

export interface QvpSummaryVerseCanvasProps {
  ayah: TasmeeSummaryAyah;
  flagsByWordKey: ReadonlyMap<string, TasmeeFlagItem>;
  activePlaybackWordKey: string | null;
  selectedWordKey: string | null;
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

interface LoadedVerseState {
  page: QvpPage;
  totalH: number;
  selectedWordIndices: Set<number>;
  wordIndexToKey: Map<number, string>;
  selectedDecoPathSet: Set<number>;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const DEFAULT_WIDTH = 560;
const PAD_X = 10;
const PAD_Y = 10;

function argbToCss(argb: number): string {
  const a = ((argb >>> 24) & 0xff) / 255;
  const r = (argb >>> 16) & 0xff;
  const g = (argb >>> 8) & 0xff;
  const b = argb & 0xff;
  return a >= 0.999
    ? `rgb(${r}, ${g}, ${b})`
    : `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
}

export function QvpSummaryVerseCanvas({
  ayah,
  flagsByWordKey,
  activePlaybackWordKey,
  selectedWordKey,
  onHoverFlagWord,
  onSelectFlagWord,
  onJumpToAyah,
}: QvpSummaryVerseCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wordRectsRef = useRef<RenderedWordRect[]>([]);

  const [containerWidth, setContainerWidth] = useState(DEFAULT_WIDTH);
  const [loaded, setLoaded] = useState<LoadedVerseState | null>(null);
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

    (async () => {
      try {
        const engine = await getQuranEngine();
        const page = await loadIsolatedQvpPage(
          engine,
          ayah.page,
          "#EDEAE4",
          true,
          false,
        );
        if (cancelled) {
          return;
        }

        await ensurePageLettersAttached(page, ayah.page);
        if (cancelled) {
          return;
        }

        page.layout({
          viewportW: containerWidth,
          viewportH: Math.round(containerWidth * 1.62),
          padTop: 8,
          padBottom: 8,
          padLeft: 12,
          padRight: 12,
          lineSpacing: 1.0,
          fillHeight: false,
          gridLines: 0,
        });

        const selectedWordIndices = new Set<number>();
        const wordIndexToKey = new Map<number, string>();
        for (const m of page.words) {
          if (m.surah === ayah.surah && m.ayah === ayah.ayah) {
            const idx = m.index;
            selectedWordIndices.add(idx);
            const wordKey = `${m.surah}:${m.ayah}:${m.word}`;
            wordIndexToKey.set(idx, wordKey);
            const wordObj = ayahWordByKey.get(wordKey);
            if (wordObj?.status === "unrecited") {
              page.style(Sel.wordChars(idx, 0, 999), "#EDEAE455", {
                layer: LAYER.THEME,
              });
            }
            const flag = flagsByWordKey.get(wordKey);
            if (flag) {
              const qpc = page.wordForm(idx, "qpc");
              const ranges =
                qpc && page.hasLetters()
                  ? computeLetterHighlightRanges(
                      qpc,
                      flag.expectedUnits ?? wordObj?.expectedTokenIds ?? [],
                      flag.predictedUnits ?? [],
                      flag.severity,
                      flag.siteConsonantOffset,
                    )
                  : [];
              if (ranges.length > 0) {
                for (const r of ranges) {
                  page.style(
                    Sel.wordChars(idx, r.from, r.to),
                    r.status === "error" ? "#EF4444" : "#F59E0B",
                    { layer: LAYER.HIGHLIGHT },
                  );
                }
              } else {
                page.style(
                  Sel.wordChars(idx, 0, 999),
                  flag.severity === "red" ? "#EF4444" : "#F59E0B",
                  { layer: LAYER.HIGHLIGHT },
                );
              }
            }
          }
        }

        if (selectedWordIndices.size === 0) {
          if (!cancelled) {
            setLoadFailed(true);
          }
          return;
        }

        const selectedDecoPathSet = new Set<number>();
        let minX = Number.POSITIVE_INFINITY;
        let minY = Number.POSITIVE_INFINITY;
        let maxX = Number.NEGATIVE_INFINITY;
        let maxY = Number.NEGATIVE_INFINITY;

        for (const idx of selectedWordIndices) {
          const b = page.wordBoundsView(idx);
          if (b && b.x1 > b.x0 && b.y1 > b.y0) {
            minX = Math.min(minX, b.x0);
            minY = Math.min(minY, b.y0);
            maxX = Math.max(maxX, b.x1);
            maxY = Math.max(maxY, b.y1);
          }
        }

        for (const a of page.ayahs) {
          if (
            a.surah === ayah.surah &&
            a.ayah === ayah.ayah &&
            a.ayahMarkDecoration >= 0
          ) {
            const deco = page.decorations[a.ayahMarkDecoration];
            if (deco) {
              minX = Math.min(minX, deco.x0);
              minY = Math.min(minY, deco.y0);
              maxX = Math.max(maxX, deco.x1);
              maxY = Math.max(maxY, deco.y1);
              const end = deco.firstPath + deco.nPaths;
              for (let p = deco.firstPath; p < end; p += 1) {
                selectedDecoPathSet.add(p);
              }
            }
          }
        }

        if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
          if (!cancelled) {
            setLoadFailed(true);
          }
          return;
        }

        setLoadFailed(false);
        setLoaded({
          page,
          totalH: page.height,
          selectedWordIndices,
          wordIndexToKey,
          selectedDecoPathSet,
          minX,
          minY,
          maxX,
          maxY,
        });
      } catch {
        if (!cancelled) {
          setLoadFailed(true);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    ayah.ayah,
    ayah.page,
    ayah.surah,
    ayahWordByKey,
    containerWidth,
    flagsByWordKey,
  ]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !loaded) {
      return;
    }

    const {
      page,
      totalH,
      selectedWordIndices,
      wordIndexToKey,
      selectedDecoPathSet,
      minX,
      minY,
      maxX,
      maxY,
    } = loaded;

    const cropW = Math.max(1, maxX - minX);
    const cropH = Math.max(40, maxY - minY + PAD_Y * 2);
    const offsetX =
      cropW + PAD_X * 2 <= containerWidth
        ? minX - (containerWidth - cropW) / 2
        : minX - PAD_X;

    const dpr = Math.max(1, window.devicePixelRatio || 1);
    canvas.width = Math.round(containerWidth * dpr);
    canvas.height = Math.round(cropH * dpr);
    canvas.style.width = `${containerWidth}px`;
    canvas.style.height = `${cropH}px`;

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, containerWidth, cropH);
    ctx.save();
    ctx.translate(-offsetX, -minY + PAD_Y);

    const rects: RenderedWordRect[] = [];
    for (const [idx, wordKey] of wordIndexToKey.entries()) {
      const b = page.wordBoundsView(idx);
      const bw = b ? b.x1 - b.x0 : 0;
      const bh = b ? b.y1 - b.y0 : 0;
      if (!b || bw <= 0 || bh <= 0) {
        continue;
      }
      const flag = flagsByWordKey.get(wordKey);
      const isPlaybackActive = wordKey === activePlaybackWordKey;
      const isSelected = wordKey === selectedWordKey;

      if (isPlaybackActive) {
        ctx.fillStyle = "rgba(75, 181, 142, 0.28)";
        ctx.strokeStyle = "#4BB58E";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(b.x0 - 2, b.y0 - 2, bw + 4, bh + 4, 5);
        ctx.fill();
        ctx.stroke();
      } else if (flag) {
        ctx.fillStyle =
          flag.severity === "red"
            ? "rgba(239, 68, 68, 0.14)"
            : "rgba(245, 158, 11, 0.14)";
        ctx.beginPath();
        ctx.roundRect(b.x0 - 2, b.y0 - 2, bw + 4, bh + 4, 5);
        ctx.fill();
        if (isSelected) {
          ctx.strokeStyle = flag.severity === "red" ? "#EF4444" : "#F59E0B";
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      }

      rects.push({
        wordKey,
        x: b.x0 - offsetX,
        y: b.y0 - minY + PAD_Y,
        w: bw,
        h: bh,
        flagged: Boolean(flag),
      });
    }
    wordRectsRef.current = rects;

    const paths = page.buildPaths();
    const colors = page.colors();
    const drawList = page.layoutDrawList(0, totalH);
    for (let k = 0; k < drawList.length; k += 2) {
      const pIdx = drawList[k];
      const isWord = selectedWordIndices.has(page.pathWord(pIdx));
      const isMark = selectedDecoPathSet.has(pIdx);
      if (!isWord && !isMark) {
        continue;
      }
      const p = paths[pIdx];
      if (!p) {
        continue;
      }
      const col = colors[pIdx];
      ctx.fillStyle = typeof col === "number" ? argbToCss(col) : "#EDEAE4";
      ctx.fill(p, page.pathEvenOdd(pIdx) ? "evenodd" : "nonzero");
    }

    ctx.restore();
  }, [
    activePlaybackWordKey,
    containerWidth,
    flagsByWordKey,
    loaded,
    selectedWordKey,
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

  if (loadFailed || !loaded) {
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
          <span key={w.wordKey} className="me-1.5">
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
