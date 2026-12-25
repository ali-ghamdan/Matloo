import { createPortal } from "react-dom";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import type { TajweedFamilyDef } from "@/lib/quran-tajweed";
import { resolveFamilyColor } from "@/lib/tajweed-settings";
import type { ResolvedAyahSegment } from "@/lib/quran-segments";

export interface TajweedHoverTooltipState {
  family: TajweedFamilyDef;
  x: number;
  y: number;
}

export interface SegmentHoverTooltipState {
  segment: ResolvedAyahSegment;
  x: number;
  y: number;
}

export interface TasmeeWordPopoverState {
  wordKey: string;
  x: number;
  y: number;
  titleAr: string;
  expectedAr: string;
  heardAr: string;
  severity: "red" | "amber";
}

export function TajweedHoverTooltip({
  tooltip,
  isDarkTheme,
  isSepiaTheme = false,
  tajweedColorOverrides,
}: {
  tooltip: TajweedHoverTooltipState;
  isDarkTheme: boolean;
  isSepiaTheme?: boolean;
  tajweedColorOverrides?: Readonly<Record<string, string>>;
}) {
  return createPortal(
    <div
      dir="rtl"
      role="tooltip"
      className="pointer-events-none fixed z-[120] max-w-60 rounded-md border border-border bg-popover/95 px-2.5 py-1.5 text-xs text-popover-foreground shadow-md"
      style={{
        left: Math.min(
          Math.max(tooltip.x, 80),
          Math.max(80, window.innerWidth - 80),
        ),
        top: Math.max(8, tooltip.y - 48),
        transform: "translateX(-50%)",
      }}
    >
      <div className="flex items-center gap-1.5 font-medium">
        <span
          aria-hidden="true"
          className="flex size-4 shrink-0 items-center justify-center rounded-sm text-[10px] font-bold leading-none"
          style={{
            backgroundColor: resolveFamilyColor(
              tooltip.family,
              isDarkTheme,
              tajweedColorOverrides,
              isSepiaTheme,
            ),
            color: "#FFFFFF",
            textShadow: "0 1px 1px rgba(0,0,0,0.7)",
          }}
        >
          {tooltip.family.cueSymbol}
        </span>
        <span>
          {tooltip.family.labelAr}
          <span className="sr-only"> ({tooltip.family.cueLabelAr})</span>
        </span>
      </div>
    </div>,
    document.body,
  );
}

export function SegmentHoverTooltip({
  tooltip,
}: {
  tooltip: SegmentHoverTooltipState;
}) {
  return createPortal(
    <div
      dir="rtl"
      role="tooltip"
      className="pointer-events-none fixed z-[120] max-w-68 rounded-md border border-border bg-popover/95 px-2.5 py-2 text-xs text-popover-foreground shadow-md"
      style={{
        left: Math.min(
          Math.max(tooltip.x, 96),
          Math.max(96, window.innerWidth - 96),
        ),
        top: Math.max(8, tooltip.y - 68),
        transform: "translateX(-50%)",
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-medium">
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full"
            style={{
              backgroundColor: tooltip.segment.swatchColor,
            }}
          />
          <span>{tooltip.segment.categoryNameAr}</span>
        </div>
        <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">
          الآيات {toArabicNumbers(tooltip.segment.start)}–
          {toArabicNumbers(tooltip.segment.end)}
        </span>
      </div>
      <p className="mt-1 font-medium text-foreground">
        {tooltip.segment.theme}
      </p>
      <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
        {tooltip.segment.description}
      </p>
    </div>,
    document.body,
  );
}

export function TasmeeWordPopover({
  popover,
  canvasWidth,
  onClose,
}: {
  popover: TasmeeWordPopoverState;
  canvasWidth: number;
  onClose: () => void;
}) {
  return (
    <div
      dir="rtl"
      role="dialog"
      aria-label="تفسير ملاحظة التسميع"
      className="absolute z-30 w-56 rounded-lg border border-border bg-popover/95 p-2.5 text-xs text-popover-foreground shadow-lg backdrop-blur"
      style={{
        left: Math.min(Math.max(popover.x, 118), canvasWidth - 118),
        top: Math.max(8, popover.y - 84),
        transform: "translateX(-50%)",
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold">
          <span
            className={`size-2 shrink-0 rounded-full ${
              popover.severity === "red"
                ? "bg-destructive"
                : "bg-bookmark-multi"
            }`}
            aria-hidden="true"
          />
          <span>{popover.titleAr}</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="إغلاق التفسير"
          className="rounded px-1 text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          ×
        </button>
      </div>
      {(popover.expectedAr || popover.heardAr) && (
        <div className="mt-1.5 space-y-0.5 text-[0.75rem] text-muted-foreground">
          {popover.expectedAr && (
            <p>المتوقع: {popover.expectedAr}</p>
          )}
          {popover.heardAr && (
            <p>المسموع: {popover.heardAr}</p>
          )}
        </div>
      )}
    </div>
  );
}
