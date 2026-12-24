import { XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SEGMENT_CATEGORIES } from "@/lib/quran-segments";
import { cn } from "@/lib/utils";

export interface SegmentsLegendBarProps {
  disabledCategories: ReadonlySet<string>;
  onToggleCategory: (categoryId: string) => void;
  onClose: () => void;
}

export function SegmentsLegendBar({
  disabledCategories,
  onToggleCategory,
  onClose,
}: SegmentsLegendBarProps) {
  return (
    <div
      dir="rtl"
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      className="pointer-events-none fixed inset-x-0 bottom-4 z-20 flex justify-center px-4"
    >
      <div
        role="group"
        aria-label="دليل ألوان التظليل الموضوعي"
        className="pointer-events-auto flex max-w-4xl flex-wrap items-center justify-center gap-x-2.5 gap-y-1 rounded-lg border border-border/80 bg-popover/92 px-3 py-1.5 text-popover-foreground shadow-lg backdrop-blur-sm"
      >
        {SEGMENT_CATEGORIES.map((category) => {
          const isDisabled = disabledCategories.has(category.id);
          return (
            <button
              key={category.id}
              type="button"
              onClick={() => onToggleCategory(category.id)}
              aria-pressed={!isDisabled}
              className={cn(
                "inline-flex cursor-pointer items-center gap-1.5 rounded px-1.5 py-0.5 text-[11px] leading-tight text-foreground/90 transition-opacity hover:bg-muted/40",
                isDisabled && "opacity-35",
              )}
            >
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: category.swatchColor }}
              />
              <span>{category.nameAr}</span>
            </button>
          );
        })}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onClose}
          aria-label="إخفاء التظليل الموضوعي"
          className="ms-1 size-6 text-muted-foreground hover:text-foreground"
        >
          <XIcon className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}
