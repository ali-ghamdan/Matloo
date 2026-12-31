import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { QvpEngine, type QvpPage, type QvpView } from "@quran.ws/engine";
import { getAyahSegment, type ResolvedAyahSegment } from "@/lib/quran-segments";
import {
  computeSegmentHighlightBands,
  drawSegmentHighlights,
  type SegmentBandGeometryInput,
} from "./mushafCanvasDrawing";

type SegmentResolver = NonNullable<SegmentBandGeometryInput["resolveSegment"]>;

interface Placement {
  dx: number;
  dy: number;
  kx: number;
  ky: number;
}

interface SyntheticLayout {
  scale: number;
  offsetX: number;
  offsetY: number;
  lineSpacing: number;
  lineDy: number[];
  groups: Placement[];
}

interface RawWord {
  surah: number;
  ayah: number;
  line: number;
  box: { x0: number; y0: number; x1: number; y1: number };
}

interface RawMark {
  surah: number;
  ayah: number;
  line: number;
  cx: number;
  cy: number;
  r: number;
}

interface RawLine {
  y0: number;
  y1: number;
}

const FRACTIONAL_VIEW: QvpView = { scale: 0.5375, offsetX: 17.25, offsetY: 31.75 };
const DPRS = [1, 1.25, 1.5, 2] as const;

function makeSegment(
  surah: number,
  segmentIndex: number,
  category: string,
  bandColor: string,
): ResolvedAyahSegment {
  return {
    surah,
    segmentIndex,
    start: 1,
    end: 1,
    theme: "test",
    category,
    categoryNameAr: "اختبار",
    description: "test",
    swatchColor: bandColor,
    bandColor,
  };
}

const SEGMENT_A = makeSegment(1, 0, "duaa_supplication", "#3D99784D");
const SEGMENT_B = makeSegment(1, 1, "believers_attributes", "#D96B6B4D");

function resolverFor(
  segmentsByAyah: ReadonlyMap<string, ResolvedAyahSegment>,
): SegmentResolver {
  return (_mushafId, surah, ayah) => segmentsByAyah.get(`${surah}:${ayah}`) ?? null;
}

function makePlacementTable(): SyntheticLayout {
  const lineDy = [3.75, -1.5, 7.25];
  return {
    scale: 1.75,
    offsetX: 11.5,
    offsetY: -6.25,
    lineSpacing: 33.5,
    lineDy,
    groups: [
      { dx: 0, dy: lineDy[0], kx: 1, ky: 1 },
      { dx: 2.5, dy: lineDy[1], kx: 1, ky: 1 },
      { dx: -3.25, dy: lineDy[2], kx: 1, ky: 1 },
    ],
  };
}

function identityLayout(): SyntheticLayout {
  return {
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    lineSpacing: 40,
    lineDy: [0, 0],
    groups: [
      { dx: 0, dy: 0, kx: 1, ky: 1 },
      { dx: 0, dy: 0, kx: 1, ky: 1 },
    ],
  };
}

function layoutPoint(
  layout: SyntheticLayout,
  line: number,
  x: number,
  y: number,
): { x: number; y: number } {
  const placement = layout.groups[line];
  return {
    x: layout.offsetX + layout.scale * (placement.kx * x + placement.dx),
    y: layout.offsetY + layout.scale * (placement.ky * y + placement.dy),
  };
}

function toLayoutBox(
  layout: SyntheticLayout,
  line: number,
  raw: RawWord["box"],
): RawWord["box"] {
  const start = layoutPoint(layout, line, raw.x0, raw.y0);
  const end = layoutPoint(layout, line, raw.x1, raw.y1);
  return { x0: start.x, y0: start.y, x1: end.x, y1: end.y };
}

function toLayoutLineBounds(
  layout: SyntheticLayout,
  rawLines: readonly RawLine[],
): Array<[number, number]> {
  return rawLines.map((raw, line) => {
    const top = layoutPoint(layout, line, 0, raw.y0).y;
    const bottom = layoutPoint(layout, line, 0, raw.y1).y;
    return [top, bottom];
  });
}

/** The text renderer's `placementTransform(page, view, placement, dpr)` for one page point. */
function rendererDevicePoint(
  layout: SyntheticLayout,
  view: QvpView,
  dpr: number,
  line: number,
  x: number,
  y: number,
): { x: number; y: number } {
  const placement = layout.groups[line];
  const scale = dpr * view.scale * layout.scale;
  const tx =
    dpr *
    (view.offsetX +
      view.scale * (layout.offsetX + placement.dx * layout.scale));
  const ty =
    dpr *
    (view.offsetY +
      view.scale * (layout.offsetY + placement.dy * layout.scale));
  return {
    x: scale * placement.kx * x + tx,
    y: scale * placement.ky * y + ty,
  };
}

function buildInput(args: {
  layout: SyntheticLayout;
  rawWords: readonly RawWord[];
  rawMarks?: readonly RawMark[];
  rawLines: readonly RawLine[];
  view: QvpView;
  dpr: number;
  activeMushafId?: string;
  disabledSegmentCategories?: ReadonlySet<string>;
  bookmarkColorsByAyah?: ReadonlyMap<string, string>;
  resolveSegment?: SegmentResolver;
}): SegmentBandGeometryInput {
  const { layout, rawWords, rawMarks = [], rawLines, view, dpr } = args;
  return {
    words: rawWords.map((word) => ({
      surah: word.surah,
      ayah: word.ayah,
      line: word.line,
      box: toLayoutBox(layout, word.line, word.box),
    })),
    marks: rawMarks.map((mark) => {
      const center = layoutPoint(layout, mark.line, mark.cx, mark.cy);
      return {
        surah: mark.surah,
        ayah: mark.ayah,
        line: mark.line,
        cx: center.x,
        cy: center.y,
        r: layout.scale * mark.r,
      };
    }),
    lineBounds: toLayoutLineBounds(layout, rawLines),
    view,
    dpr,
    activeMushafId: args.activeMushafId ?? "hafs",
    disabledSegmentCategories: args.disabledSegmentCategories,
    bookmarkColorsByAyah: args.bookmarkColorsByAyah ?? new Map(),
    resolveSegment: args.resolveSegment,
  };
}

function expectedRow(
  layout: SyntheticLayout,
  view: QvpView,
  dpr: number,
  line: number,
  rawLine: RawLine,
): { y: number; height: number } {
  const top = view.offsetY + view.scale * layoutPoint(layout, line, 0, rawLine.y0).y;
  const bottom =
    view.offsetY + view.scale * layoutPoint(layout, line, 0, rawLine.y1).y;
  const y = Math.round(top * dpr);
  return { y, height: Math.max(1, Math.round(bottom * dpr) - y) };
}

describe("computeSegmentHighlightBands layout geometry", () => {
  it("matches renderer placements for fractional view scale and DPR 1..2", () => {
    const layout = makePlacementTable();
    const rawLines: RawLine[] = [
      { y0: 90, y1: 120 },
      { y0: 130, y1: 162 },
      { y0: 172, y1: 204 },
    ];
    const rawWords: RawWord[] = [
      { surah: 1, ayah: 1, line: 0, box: { x0: 100, y0: 96, x1: 125, y1: 112 } },
      { surah: 1, ayah: 1, line: 0, box: { x0: 70, y0: 97, x1: 94, y1: 113 } },
      { surah: 1, ayah: 2, line: 1, box: { x0: 150, y0: 136, x1: 180, y1: 154 } },
      { surah: 1, ayah: 1, line: 2, box: { x0: 80, y0: 178, x1: 110, y1: 196 } },
    ];
    const rawMarks: RawMark[] = [
      { surah: 1, ayah: 1, line: 0, cx: 135, cy: 104, r: 8 },
      { surah: 1, ayah: 2, line: 1, cx: 188, cy: 145, r: 8 },
      { surah: 1, ayah: 1, line: 2, cx: 118, cy: 187, r: 8 },
    ];
    const segments = new Map<string, ResolvedAyahSegment>([
      ["1:1", SEGMENT_A],
      ["1:2", SEGMENT_B],
    ]);
    const resolveSegment = resolverFor(segments);

    for (const dpr of DPRS) {
      const bands = computeSegmentHighlightBands(
        buildInput({
          layout,
          rawWords,
          rawMarks,
          rawLines,
          view: FRACTIONAL_VIEW,
          dpr,
          resolveSegment,
        }),
      );

      expect(bands).toHaveLength(3);
      const expectedRows = rawLines.map((rawLine, line) =>
        expectedRow(layout, FRACTIONAL_VIEW, dpr, line, rawLine),
      );
      for (const band of bands) {
        expect(
          expectedRows.some(
            (row) => row.y === band.y && row.height === band.height,
          ),
        ).toBe(true);
      }

      const expectedByLine = rawLines.map((rawLine, line) => {
        const items = [
          ...rawWords
            .filter((word) => word.line === line)
            .map((word) => {
              const a = rendererDevicePoint(
                layout,
                FRACTIONAL_VIEW,
                dpr,
                line,
                word.box.x0,
                word.box.y0,
              );
              const b = rendererDevicePoint(
                layout,
                FRACTIONAL_VIEW,
                dpr,
                line,
                word.box.x1,
                word.box.y1,
              );
              return { x0: a.x, y0: a.y, x1: b.x, y1: b.y };
            }),
          ...rawMarks
            .filter((mark) => mark.line === line)
            .map((mark) => {
              const center = rendererDevicePoint(
                layout,
                FRACTIONAL_VIEW,
                dpr,
                line,
                mark.cx,
                mark.cy,
              );
              const halfW =
                (FRACTIONAL_VIEW.scale * layout.scale * mark.r + 2) * dpr;
              const radius = FRACTIONAL_VIEW.scale * layout.scale * mark.r * dpr;
              return {
                x0: center.x - halfW,
                x1: center.x + halfW,
                y0: center.y - radius,
                y1: center.y + radius,
              };
            }),
        ];
        const minX = Math.min(...items.map((item) => item.x0));
        const maxX = Math.max(...items.map((item) => item.x1));
        const row = expectedRow(layout, FRACTIONAL_VIEW, dpr, line, rawLine);
        return {
          x: minX,
          width: maxX - minX,
          y: row.y,
          height: row.height,
          items,
        };
      });

      for (const expected of expectedByLine) {
        const band = bands.find(
          (candidate) =>
            candidate.y === expected.y && candidate.height === expected.height,
        );
        expect(band).toBeDefined();
        expect(band!.x).toBeCloseTo(expected.x, 3);
        expect(band!.width).toBeCloseTo(expected.width, 3);
        for (const item of expected.items) {
          expect(band!.x).toBeLessThanOrEqual(item.x0 + 1e-3);
          expect(band!.x + band!.width).toBeGreaterThanOrEqual(item.x1 - 1e-3);
          expect(band!.y).toBeLessThanOrEqual(item.y0 + 1);
          expect(band!.y + band!.height).toBeGreaterThanOrEqual(item.y1 - 1);
        }
      }

      const rows = Array.from(
        new Map(bands.map((band) => [`${band.y}:${band.height}`, band])).values(),
      ).sort((a, b) => a.y - b.y);
      for (let i = 1; i < rows.length; i += 1) {
        expect(rows[i - 1].y + rows[i - 1].height).toBeLessThanOrEqual(rows[i].y);
      }
    }
  });

  it("merges same-segment words, joins adjacent segments, bridges narrow gaps and splits overlaps", () => {
    const layout = identityLayout();
    const rawLines: RawLine[] = [{ y0: 0, y1: 40 }];
    const view: QvpView = { scale: 1, offsetX: 0, offsetY: 0 };
    const segments = new Map<string, ResolvedAyahSegment>([
      ["1:1", SEGMENT_A],
      ["1:2", SEGMENT_B],
    ]);
    const resolveSegment = resolverFor(segments);

    const bridged = computeSegmentHighlightBands(
      buildInput({
        layout,
        rawLines,
        view,
        dpr: 1,
        resolveSegment,
        rawWords: [
          { surah: 1, ayah: 1, line: 0, box: { x0: 10, y0: 10, x1: 30, y1: 26 } },
          { surah: 1, ayah: 1, line: 0, box: { x0: 32, y0: 10, x1: 50, y1: 26 } },
          { surah: 1, ayah: 2, line: 0, box: { x0: 58, y0: 10, x1: 90, y1: 26 } },
        ],
      }),
    );
    expect(bridged).toHaveLength(2);
    expect(bridged[0].color).toBe(SEGMENT_A.bandColor);
    expect(bridged[1].color).toBe(SEGMENT_B.bandColor);
    expect(bridged[0].x).toBeCloseTo(10, 6);
    expect(bridged[0].width).toBeCloseTo(44, 6);
    expect(bridged[1].x).toBeCloseTo(54, 6);
    expect(bridged[1].width).toBeCloseTo(36, 6);
    expect(bridged[0].x + bridged[0].width).toBeCloseTo(bridged[1].x, 6);

    const wideGap = computeSegmentHighlightBands(
      buildInput({
        layout,
        rawLines,
        view,
        dpr: 1,
        resolveSegment,
        rawWords: [
          { surah: 1, ayah: 1, line: 0, box: { x0: 10, y0: 10, x1: 50, y1: 26 } },
          { surah: 1, ayah: 2, line: 0, box: { x0: 130, y0: 10, x1: 160, y1: 26 } },
        ],
      }),
    );
    expect(wideGap).toHaveLength(2);
    expect(wideGap[0].x + wideGap[0].width).toBeCloseTo(50, 6);
    expect(wideGap[1].x).toBeCloseTo(130, 6);

    const overlap = computeSegmentHighlightBands(
      buildInput({
        layout,
        rawLines,
        view,
        dpr: 1,
        resolveSegment,
        rawWords: [
          { surah: 1, ayah: 1, line: 0, box: { x0: 10, y0: 10, x1: 60, y1: 26 } },
          { surah: 1, ayah: 2, line: 0, box: { x0: 50, y0: 10, x1: 90, y1: 26 } },
        ],
      }),
    );
    expect(overlap).toHaveLength(2);
    expect(overlap[0].x + overlap[0].width).toBeCloseTo(55, 6);
    expect(overlap[1].x).toBeCloseTo(55, 6);
  });

  it("extends a segment band over its placed verse medallion", () => {
    const layout = identityLayout();
    const rawLines: RawLine[] = [{ y0: 0, y1: 40 }];
    const segments = new Map<string, ResolvedAyahSegment>([["1:1", SEGMENT_A]]);
    const bands = computeSegmentHighlightBands(
      buildInput({
        layout,
        rawLines,
        view: { scale: 1, offsetX: 0, offsetY: 0 },
        dpr: 1,
        resolveSegment: resolverFor(segments),
        rawWords: [
          { surah: 1, ayah: 1, line: 0, box: { x0: 10, y0: 10, x1: 60, y1: 26 } },
        ],
        rawMarks: [
          { surah: 1, ayah: 1, line: 0, cx: 72, cy: 18, r: 8 },
        ],
      }),
    );

    expect(bands).toHaveLength(1);
    expect(bands[0].x).toBeCloseTo(10, 6);
    expect(bands[0].x + bands[0].width).toBeCloseTo(82, 6);
  });

  it("excludes bookmarks, disabled categories and missing segments, and attaches orphan symbols on the same viewport line", () => {
    const layout = identityLayout();
    const rawLines: RawLine[] = [
      { y0: 0, y1: 40 },
      { y0: 40, y1: 80 },
    ];
    const view: QvpView = { scale: 0.5, offsetX: 10, offsetY: 20 };
    const segments = new Map<string, ResolvedAyahSegment>([
      ["1:1", SEGMENT_A],
      ["1:2", SEGMENT_B],
    ]);
    const resolveSegment = resolverFor(segments);
    const rawWords: RawWord[] = [
      { surah: 1, ayah: 1, line: 0, box: { x0: 10, y0: 10, x1: 50, y1: 26 } },
      { surah: 1, ayah: 2, line: 0, box: { x0: 130, y0: 10, x1: 170, y1: 26 } },
    ];
    const rawMarks: RawMark[] = [
      { surah: 1, ayah: 1, line: 0, cx: 55, cy: 18, r: 6 },
    ];

    const bookmarked = computeSegmentHighlightBands(
      buildInput({
        layout,
        rawLines,
        rawWords,
        rawMarks,
        view,
        dpr: 1,
        resolveSegment,
        bookmarkColorsByAyah: new Map([["1:1", "#FF0000"]]),
      }),
    );
    expect(bookmarked).toHaveLength(1);
    expect(bookmarked[0].color).toBe(SEGMENT_B.bandColor);
    expect(bookmarked[0].x).toBeCloseTo(10 + 0.5 * 130, 6);

    const disabled = computeSegmentHighlightBands(
      buildInput({
        layout,
        rawLines,
        rawWords,
        rawMarks,
        view,
        dpr: 1,
        resolveSegment,
        disabledSegmentCategories: new Set(["duaa_supplication"]),
      }),
    );
    expect(disabled).toHaveLength(1);
    expect(disabled[0].color).toBe(SEGMENT_B.bandColor);

    const missing = computeSegmentHighlightBands(
      buildInput({
        layout,
        rawLines,
        rawWords: [
          { surah: 1, ayah: 1, line: 0, box: { x0: 10, y0: 10, x1: 50, y1: 26 } },
          { surah: 1, ayah: 99, line: 0, box: { x0: 60, y0: 10, x1: 90, y1: 26 } },
        ],
        rawMarks,
        view,
        dpr: 1,
        resolveSegment,
      }),
    );
    expect(missing).toHaveLength(1);
    expect(missing[0].color).toBe(SEGMENT_A.bandColor);

    const orphans = computeSegmentHighlightBands(
      buildInput({
        layout,
        rawLines,
        rawWords: [
          { surah: 1, ayah: 1, line: 0, box: { x0: 10, y0: 10, x1: 50, y1: 26 } },
          { surah: 0, ayah: 0, line: 0, box: { x0: 52, y0: 10, x1: 64, y1: 26 } },
          { surah: 0, ayah: 0, line: 0, box: { x0: 300, y0: 10, x1: 312, y1: 26 } },
          { surah: 0, ayah: 0, line: 1, box: { x0: 10, y0: 50, x1: 22, y1: 66 } },
        ],
        view,
        dpr: 1,
        resolveSegment,
      }),
    );
    expect(orphans).toHaveLength(1);
    expect(orphans[0].x).toBeCloseTo(10 + 0.5 * 10, 6);
    expect(orphans[0].x + orphans[0].width).toBeCloseTo(10 + 0.5 * 64, 6);
    expect(orphans[0].x + orphans[0].width).toBeLessThan(10 + 0.5 * 300);
  });
});

describe("drawSegmentHighlights painter", () => {
  it("paints only precomputed device-pixel rectangles with destination-over", () => {
    const fillRects: Array<{
      color: string;
      rect: [number, number, number, number];
    }> = [];
    const transforms: number[][] = [];
    const ctx = {
      fillStyle: "",
      globalCompositeOperation: "source-over",
      save: () => {},
      restore: () => {},
      setTransform: (...args: number[]) => {
        transforms.push(args);
      },
      fillRect: (x: number, y: number, width: number, height: number) => {
        fillRects.push({
          color: ctx.fillStyle,
          rect: [x, y, width, height],
        });
      },
    };
    const canvas = {
      getContext: () => ctx,
    } as unknown as HTMLCanvasElement;
    const page = {
      currentLayout: {
        slots: [
          [0, 40],
          [40, 80],
        ],
      },
      words: [
        {
          index: 0,
          surah: 1,
          ayah: 1,
          word: 1,
          line: 1,
          lineIndex: 0,
          ayahIndex: 0,
          x0: 0,
          y0: 0,
          x1: 0,
          y1: 0,
          text: "",
          firstPath: 0,
          nPaths: 0,
        },
      ],
      wordBoundsView: () => ({ x0: 10, y0: 10, x1: 50, y1: 26 }),
      ayahMarksView: () => [],
    } as unknown as QvpPage;

    drawSegmentHighlights(
      canvas,
      page,
      { scale: 2, offsetX: 5, offsetY: 7 },
      2,
      "hafs",
      undefined,
      new Map(),
    );

    expect(ctx.globalCompositeOperation).toBe("destination-over");
    expect(transforms).toEqual([[1, 0, 0, 1, 0, 0]]);
    const segment = getAyahSegment("hafs", 1, 1);
    expect(segment).not.toBeNull();
    expect(fillRects).toEqual([
      {
        color: segment!.bandColor,
        rect: [50, 14, 160, 160],
      },
    ]);
  });
});

describe("real QVP page geometry", () => {
  let engine: QvpEngine;

  beforeAll(async () => {
    const baseDir = process.cwd();
    const wasm = readFileSync(
      path.resolve(baseDir, "node_modules/@quran.ws/engine/web/qvp_ffi.wasm"),
    );
    engine = await QvpEngine.init(new Uint8Array(wasm));
  });

  afterAll(() => {
    engine.free();
  });

  function loadPage(pageNumber: number): QvpPage {
    const baseDir = process.cwd();
    const bytes = readFileSync(
      path.resolve(
        baseDir,
        `public/mushaf/${String(pageNumber).padStart(3, "0")}.qvp`,
      ),
    );
    return engine.loadPage(new Uint8Array(bytes));
  }

  function placementOf(layout: ReturnType<QvpPage["layout"]>, line: number) {
    const dx = layout.groups[line * 4] ?? 0;
    const dy = layout.groups[line * 4 + 1] ?? layout.lineDy[line] ?? 0;
    const kx = layout.groups[line * 4 + 2] ?? 1;
    const ky = layout.groups[line * 4 + 3] ?? 1;
    return { dx, dy, kx, ky };
  }

  it("aligns bands with renderer text placements on pages 1, 2 and 604 across DPRs", () => {
    for (const pageNumber of [1, 2, 604]) {
      const page = loadPage(pageNumber);
      try {
        const layout = page.layout({
          viewportW: 800,
          viewportH: 600,
          padTop: 12,
          padBottom: 12,
          padLeft: 16,
          padRight: 16,
          lineSpacing: 1.0,
          fillHeight: false,
          gridLines: 0,
        });
        const view: QvpView = {
          scale: layout.fitScale,
          offsetX: layout.fitX,
          offsetY: layout.fitY,
        };
        const words = page.words.map((word) => ({
          surah: word.surah,
          ayah: word.ayah,
          line: word.lineIndex,
          box: page.wordBoundsView(word.index),
        }));
        const marks = page.ayahMarksView().map((mark) => ({
          surah: mark.surah,
          ayah: mark.ayah,
          line: mark.line,
          cx: mark.cx,
          cy: mark.cy,
          r: mark.r,
        }));

        for (const dpr of DPRS) {
          const bands = computeSegmentHighlightBands({
            words,
            marks,
            lineBounds: layout.slots,
            view,
            dpr,
            activeMushafId: "hafs",
            bookmarkColorsByAyah: new Map(),
          });
          expect(bands.length).toBeGreaterThan(0);

          const expectedRows = layout.slots.map((slot) => {
            const y = Math.round((view.offsetY + view.scale * slot[0]) * dpr);
            const rowBottom = Math.round(
              (view.offsetY + view.scale * slot[1]) * dpr,
            );
            return { y, height: Math.max(1, rowBottom - y) };
          });
          const distinctRows = Array.from(
            new Map(
              bands.map((band) => [`${band.y}:${band.height}`, band]),
            ).values(),
          ).sort((a, b) => a.y - b.y);
          for (const row of distinctRows) {
            expect(
              expectedRows.some(
                (expected) =>
                  expected.y === row.y && expected.height === row.height,
              ),
            ).toBe(true);
          }
          for (let i = 1; i < distinctRows.length; i += 1) {
            expect(
              distinctRows[i - 1].y + distinctRows[i - 1].height,
            ).toBeLessThanOrEqual(distinctRows[i].y);
          }

          for (const word of page.words) {
            const segment = getAyahSegment("hafs", word.surah, word.ayah);
            if (!segment) continue;
            const placement = placementOf(layout, word.lineIndex);
            const scale = dpr * view.scale * layout.scale;
            const tx =
              dpr *
              (view.offsetX +
                view.scale *
                  (layout.offsetX + placement.dx * layout.scale));
            const ty =
              dpr *
              (view.offsetY +
                view.scale *
                  (layout.offsetY + placement.dy * layout.scale));
            const expectedBox = {
              x0: scale * placement.kx * word.x0 + tx,
              x1: scale * placement.kx * word.x1 + tx,
              y0: scale * placement.ky * word.y0 + ty,
              y1: scale * placement.ky * word.y1 + ty,
            };
            const bounds = page.wordBoundsView(word.index);
            expect(dpr * (view.offsetX + view.scale * bounds.x0)).toBeCloseTo(
              expectedBox.x0,
              2,
            );
            expect(dpr * (view.offsetY + view.scale * bounds.y0)).toBeCloseTo(
              expectedBox.y0,
              2,
            );

            const row = expectedRows[word.lineIndex];
            const covering = bands.filter(
              (band) =>
                band.color === segment.bandColor &&
                band.y === row.y &&
                band.height === row.height &&
                band.x <= expectedBox.x0 + 1e-3 &&
                band.x + band.width >= expectedBox.x1 - 1e-3 &&
                band.y <= (expectedBox.y0 + expectedBox.y1) / 2 &&
                band.y + band.height >= (expectedBox.y0 + expectedBox.y1) / 2,
            );
            expect(
              covering.length,
              `page ${pageNumber} dpr ${dpr} word ${word.index} (${word.surah}:${word.ayah}:${word.word})`,
            ).toBeGreaterThan(0);
          }

          for (const mark of page.ayahMarksView()) {
            const segment = getAyahSegment("hafs", mark.surah, mark.ayah);
            if (!segment) continue;
            const cx = dpr * (view.offsetX + view.scale * mark.cx);
            const cy = dpr * (view.offsetY + view.scale * mark.cy);
            const radius = dpr * view.scale * mark.r;
            const row = expectedRows[mark.line];
            expect(row).toBeDefined();
            const covering = bands.filter(
              (band) =>
                band.color === segment.bandColor &&
                band.y === row.y &&
                band.height === row.height &&
                band.x <= cx - radius + 1e-3 &&
                band.x + band.width >= cx + radius - 1e-3,
            );
            expect(
              covering.length,
              `page ${pageNumber} dpr ${dpr} mark ${mark.surah}:${mark.ayah}`,
            ).toBeGreaterThan(0);
            expect(row.y).toBeLessThanOrEqual(cy - radius + 1);
            expect(row.y + row.height).toBeGreaterThanOrEqual(cy + radius - 1);
          }
        }
      } finally {
        page.free();
      }
    }
  });
});
