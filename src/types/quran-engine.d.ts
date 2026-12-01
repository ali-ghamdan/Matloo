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

    free(): void;
    buildPaths(): Path2D[];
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
    viewToLayout(view: QvpView, vx: number, vy: number): { x: number; y: number };
    ayahKeys(): [number, number][];
    text(
      target: string | number | number[],
      options?: { form?: string; wordSep?: string },
    ): string;
  }

  export class QvpEngine {
    static init(wasmBytes: Uint8Array | ArrayBuffer): Promise<QvpEngine>;
    free(): void;
    version(): string;
    formatVersion(): number;
    loadPage(bytes: Uint8Array): QvpPage;
  }

  export class CanvasRenderer {
    constructor(canvas: HTMLCanvasElement);
    draw(page: QvpPage, view: QvpView, dpr: number): void;
  }

  export const wasmUrl: URL;
}
