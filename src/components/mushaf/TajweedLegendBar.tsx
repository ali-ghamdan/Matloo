import { toArabicNumbers } from "@/lib/arabic-numbers";
import { TAJWEED_FAMILIES } from "@/lib/quran-tajweed";
import { cn } from "@/lib/utils";

export interface TajweedPageLegendProps {
  pageNumber: number;
  disabledFamilies: ReadonlySet<string>;
  onToggleFamily: (familyId: string) => void;
}

const HALF_INDEX = Math.ceil(TAJWEED_FAMILIES.length / 2);

export function TajweedPageLegend({
  pageNumber,
  disabledFamilies,
  onToggleFamily,
}: TajweedPageLegendProps) {
  if (pageNumber !== 1 && pageNumber !== 2) {
    return null;
  }

  const families =
    pageNumber === 1
      ? TAJWEED_FAMILIES.slice(0, HALF_INDEX)
      : TAJWEED_FAMILIES.slice(HALF_INDEX);

  return (
    <div
      dir="rtl"
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      className="absolute inset-x-3 bottom-2.5 z-10 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-md bg-[#181715]/85 px-2 py-1.5 backdrop-blur-[2px]"
      role="group"
      aria-label={`أحكام التجويد — الصفحة ${toArabicNumbers(pageNumber)}`}
    >
      {families.map((family) => {
        const isDisabled = disabledFamilies.has(family.id);
        return (
          <button
            key={family.id}
            type="button"
            onClick={() => onToggleFamily(family.id)}
            aria-pressed={!isDisabled}
            className={cn(
              "inline-flex cursor-pointer items-center gap-1.5 rounded px-1 py-0.5 text-[11px] leading-tight text-foreground/90 transition-opacity hover:bg-muted/35",
              isDisabled && "opacity-35",
            )}
          >
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: family.darkColor }}
            />
            <span>{family.labelAr}</span>
          </button>
        );
      })}
    </div>
  );
}
