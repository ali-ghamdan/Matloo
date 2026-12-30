import { toArabicNumbers } from "@/lib/arabic-numbers";
import { getQiraatLegend } from "@/lib/qiraat-tajweed";
import { getHafsTajweedFamilies } from "@/lib/quran-tajweed";
import { resolveFamilyColor, type TajweedSchemeId } from "@/lib/tajweed-settings";
import { cn } from "@/lib/utils";

export interface TajweedPageLegendProps {
  pageNumber: number;
  activeMushafId?: string;
  tajweedScheme?: TajweedSchemeId;
  disabledFamilies: ReadonlySet<string>;
  onToggleFamily: (familyId: string) => void;
  isDarkTheme?: boolean;
  isSepiaTheme?: boolean;
  colorOverrides?: Readonly<Record<string, string>>;
}

interface LegendBarEntry {
  readonly id: string;
  readonly labelAr: string;
  readonly darkColor: string;
  readonly lightColor: string;
  readonly sepiaColor?: string;
  readonly cueSymbol?: string;
  readonly cueLabelAr?: string;
}

export function TajweedPageLegend({
  pageNumber,
  activeMushafId = "hafs",
  tajweedScheme = "dar-al-maarifa",
  disabledFamilies,
  onToggleFamily,
  isDarkTheme = true,
  isSepiaTheme = false,
  colorOverrides,
}: TajweedPageLegendProps) {
  if (pageNumber !== 1 && pageNumber !== 2) {
    return null;
  }

  const allEntries: readonly LegendBarEntry[] =
    activeMushafId === "hafs"
      ? getHafsTajweedFamilies(tajweedScheme)
      : getQiraatLegend(activeMushafId).map((item) => ({
          id: item.rule,
          labelAr: item.arabic,
          darkColor: item.darkColor,
          lightColor: item.lightColor,
        }));

  if (allEntries.length === 0) {
    return null;
  }

  const halfIndex = Math.ceil(allEntries.length / 2);
  const families =
    pageNumber === 1
      ? allEntries.slice(0, halfIndex)
      : allEntries.slice(halfIndex);

  return (
    <div
      dir="rtl"
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      className="absolute inset-x-3 bottom-2.5 z-10 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-md border border-border/60 bg-popover/85 px-2 py-1.5 text-popover-foreground backdrop-blur-[2px]"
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
              className="flex size-3.5 shrink-0 items-center justify-center rounded-sm text-[9px] font-bold leading-none"
              style={{
                backgroundColor: resolveFamilyColor(
                  family,
                  isDarkTheme,
                  colorOverrides,
                  isSepiaTheme,
                ),
                color: "#FFFFFF",
                textShadow: "0 1px 1px rgba(0,0,0,0.7)",
              }}
            >
              {family.cueSymbol ?? ""}
            </span>
            <span>
              {family.labelAr}
              {family.cueLabelAr ? (
                <span className="sr-only"> ({family.cueLabelAr})</span>
              ) : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}
