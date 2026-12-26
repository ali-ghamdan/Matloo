declare module "@quran.ws/engine" {
  export interface QvpLayoutSpec {
    viewportW: number;
    viewportH: number;
    padTop?: number;
    padBottom?: number;
    padLeft?: number;
    padRight?: number;
    lineSpacing?: number;
    fillHeight?: boolean;
    gridLines?: number;
    cropLeft?: number;
    cropRight?: number;
    maxAspectSlack?: number;
    bannerZoom?: number;
    surahFrames?: boolean;
  }

  export interface QvpLayout {
    scale: number;
    offsetX: number;
    offsetY: number;
    contentW: number;
    contentH: number;
    lineSpacing: number;
    lineDy: Float32Array;
    slots: [number, number][];
    fitScale: number;
    fitX: number;
    fitY: number;
    reflowed: boolean;
    rows: number;
    groups: Float32Array;
    pathGroup: Uint32Array | null;
    omitted: Set<number> | null;
    repeats: Array<{
      firstPath: number;
      nPaths: number;
      dx: number;
      dy: number;
      kx: number;
      ky: number;
    }>;
  }

  export interface QvpView {
    scale: number;
    offsetX: number;
    offsetY: number;
  }

  export interface QvpHitResult {
    word: number;
    path: number;
    decoration: number;
    line: number;
    distance: number;
    isExact: boolean;
    wordKey: string;
    ayahKey: string;
  }

  export interface QvpHighlightStyle {
    mode?: "ink" | "band" | "both";
    height?: "lineSpacing" | "ink";
    ink?: string | number;
    band?: string | number;
    padX?: number;
    padY?: number;
    radius?: number;
    seam?: number;
    ms?: number;
    layer?: number;
  }

  export interface QvpThemeOptions {
    ink?: string | number;
    diacritics?: string | number;
    dots?: string | number;
    waqf?: string | number;
    sifr?: string | number;
    ayahMark?: string | number;
    numeral?: string | number;
    headers?: string | number;
    marks?: Record<string, string | number>;
    ms?: number;
  }

  export type QvpMaskMode = "hide" | "block" | "blur";

  export interface QvpMaskOptions {
    blockColor?: string | number;
    padX?: number;
    padY?: number;
    radius?: number;
    reverse?: boolean;
  }

  export interface QvpWord {
    index: number;
    surah: number;
    ayah: number;
    word: number;
    line: number;
    ayahIndex: number;
    lineIndex: number;
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    text: string;
    firstPath: number;
    nPaths: number;
  }

  export interface QvpAyahFragment {
    index: number;
    surah: number;
    ayah: number;
    fragment: number;
    fragments: number;
    flags: number;
    rubuAlHizb: number;
    firstWord: number;
    nWords: number;
    ayahMarkDecoration: number;
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  }

  export interface QvpDecoration {
    index: number;
    decoration: number;
    surah: number;
    ayah: number;
    line: number;
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    text: string;
    firstPath: number;
    nPaths: number;
  }

  export interface QvpSurahHeader {
    decoration: number;
    surah: number;
    line: number;
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    titleX0: number;
    titleY0: number;
    titleX1: number;
    titleY1: number;
  }

  export interface QvpAyahMarkView {
    decoration: number;
    surah: number;
    ayah: number;
    line: number;
    cx: number;
    cy: number;
    r: number;
    ornamentPath: number;
    numeralPath: number;
  }

  export interface QvpLetterHit {
    word: number;
    letter: number;
    path: number;
    at: number;
    line: number;
    distance: number;
    mark: number;
    markName: string;
    isExact: boolean;
    isBody: boolean;
    wordKey?: string;
  }

  export interface QvpWordBounds {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  }

  export interface QvpPassageSpec {
    width?: number;
    scale?: number;
    lineSpacing?: number;
    padding?: number;
    align?: "right" | "center" | "centre" | "justified";
    maxRows?: number;
    keepAyahMark?: boolean;
    omitAyahMarks?: boolean;
    ellipsisWidth?: number;
    maxStretch?: number;
  }

  export interface QvpPassageDraw {
    page: number;
    path: number;
    placement: number;
  }

  export interface QvpPassageLayout {
    width: number;
    height: number;
    scale: number;
    lineSpacing: number;
    isTruncated: boolean;
    rows: Array<{ x0: number; y0: number; x1: number; y1: number; baseline: number }>;
    draws: QvpPassageDraw[];
    placements: Array<{ dx: number; dy: number; kx: number; ky: number }>;
  }

  export class QvpPassage {
    readonly ayahs: Array<{ surah: number; ayah: number; text: string }>;
    readonly lineSpacing: number;
    currentLayout: QvpPassageLayout | null;

    free(): void;
    layout(spec?: QvpPassageSpec): QvpPassageLayout | null;
    styledDrawList(
      pages: QvpPage[] | Map<number, QvpPage> | Record<number, QvpPage>,
    ): QvpPassageDraw[];
  }

  export interface QvpCropBounds {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    nWords: number;
    ayahMarkDecoration: number;
  }

  export class QvpTajweed {
    readonly classCount: number;
    readonly classes: ReadonlyArray<{ index: number; rgba: number } & Record<string, unknown>>;
    classColor(index: number): number;
    free(): void;
  }

  export class QvpPage {
    readonly width: number;
    readonly height: number;
    readonly page: number;
    readonly nLines: number;
    readonly nAyahs: number;
    readonly nWords: number;
    readonly nPaths: number;
    readonly nDecorations: number;
    readonly lineSpacing: number;
    readonly defaultInk: number;
    currentLayout: QvpLayout | null;
    readonly words: QvpWord[];
    readonly ayahs: QvpAyahFragment[];
    readonly decorations: QvpDecoration[];

    free(): void;
    buildPaths(): Path2D[];
    pathEvenOdd(index: number): boolean;
    pathWord(index: number): number;
    colors(): Uint32Array;
    surahHeaders(): QvpSurahHeader[];
    ayahMarksView(): QvpAyahMarkView[];
    attachWords(json: Record<string, unknown>): number;
    attachLetters(bytes: Uint8Array): boolean;
    hasLetters(): boolean;
    wordForm(index: number, form?: string): string;
    style(
      selector: unknown,
      color: string | number,
      options?: { ms?: number; layer?: number },
    ): number;
    styleTajweed(
      tajweed: QvpTajweed,
      options?: {
        classIndex?: number | null;
        color?: string | number | null;
        ms?: number;
        layer?: number;
      },
    ): number;
    tajweedClassAt(
      tajweed: QvpTajweed,
      word: number,
      at: number,
    ): number | null;
    removeStyle(handle: number): boolean;
    layoutDrawList(top: number, bottom: number): Uint32Array;
    layout(spec: QvpLayoutSpec): QvpLayout;
    setDefaultColor(color: string | number): void;
    theme(options: QvpThemeOptions): number;
    tick(nowMs: number): boolean;
    highlight(target: string | number | number[], style?: QvpHighlightStyle): number;
    removeHighlight(handle: number): boolean;
    clearHighlights(): void;
    findWord(surah: number, ayah: number, word: number): number;
    ayahWordCount(
      surah: number,
      ayah: number,
    ): { count: number; isComplete: boolean };
    wordKey(index: number): string;
    mask(target: string | number | number[], mode?: QvpMaskMode): void;
    maskFrom(index: number, mode?: QvpMaskMode): void;
    maskOptions(options?: QvpMaskOptions): void;
    unmaskNext(count?: number): number;
    maskBack(count?: number): number;
    unmaskWord(index: number): boolean;
    maskWord(index: number): boolean;
    unmaskAll(): void;
    maskAll(): void;
    unmask(): void;
    hitTestView(
      viewX: number,
      viewY: number,
      options?: { maxDistance?: number; gapBias?: number },
    ): QvpHitResult | null;
    hitTestExactView(viewX: number, viewY: number): QvpHitResult | null;
    hitTestLetterView(
      viewX: number,
      viewY: number,
      opt?: { maxDistance?: number; gapBias?: number; preferExact?: boolean } | null,
    ): QvpLetterHit | null;
    viewToLayout(view: QvpView, vx: number, vy: number): { x: number; y: number };
    wordBoundsView(index: number): QvpWordBounds;
    ayahKeys(): [number, number][];
    text(
      target: string | number | number[],
      options?: { form?: string; wordSep?: string },
    ): string;
    cropBounds(
      target: string | number | number[],
      options?: { pad?: number; keepAyahMarks?: boolean },
    ): QvpCropBounds | null;
    cropSvg(
      target: string | number | number[],
      options?: { pad?: number; keepAyahMarks?: boolean; background?: string | null },
    ): string | null;
  }

  export class QvpEngine {
    static init(wasmBytes: Uint8Array | ArrayBuffer): Promise<QvpEngine>;
    free(): void;
    version(): string;
    formatVersion(): number;
    loadPage(bytes: Uint8Array): QvpPage;
    loadTajweed(bytes: Uint8Array): QvpTajweed;
    loadPassage(
      pages: QvpPage[],
      surah: number,
      from: number,
      to?: number,
    ): QvpPassage;
    loadBasmalah(pages: QvpPage[], surah: number): QvpPassage;
  }

  export class CanvasRenderer {
    constructor(canvas: HTMLCanvasElement);
    draw(page: QvpPage, view: QvpView, dpr: number): void;
    static drawPassage(
      ctx: CanvasRenderingContext2D,
      layout: QvpPassageLayout,
      pages: Map<number, QvpPage> | Record<number, QvpPage>,
      options?: { x?: number; y?: number; dpr?: number; ink?: string | number; draws?: QvpPassageDraw[] },
    ): void;
  }

  export const Sel: {
    wordChars(word: number, first: number, last: number): unknown;
  };

  export const LAYER: {
    BASE: number;
    THEME: number;
    HIGHLIGHT: number;
    SELECTION: number;
    TOP: number;
  };

  export const wasmUrl: URL;
}
