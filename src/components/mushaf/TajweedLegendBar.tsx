import { Button } from "@/components/ui/button";
import { TAJWEED_FAMILIES } from "@/lib/quran-tajweed";
import { cn } from "@/lib/utils";

export interface TajweedLegendBarProps {
  disabledFamilies: ReadonlySet<string>;
  onToggleFamily: (familyId: string) => void;
  onShowAll: () => void;
  onHideAll: () => void;
  className?: string;
}

export function TajweedLegendBar({
  disabledFamilies,
  onToggleFamily,
  onShowAll,
  onHideAll,
  className,
}: TajweedLegendBarProps) {
  const allShown = disabledFamilies.size === 0;
  const allHidden = disabledFamilies.size >= TAJWEED_FAMILIES.length;

  return (
    <div
      dir="rtl"
      role="region"
      aria-label="دليل أحكام التجويد"
      onClick={(event) => event.stopPropagation()}
      className={cn(
        "flex w-full max-w-5xl flex-wrap items-center justify-center gap-1.5 rounded-lg border border-border/70 bg-sidebar/90 px-3 py-2 text-[0.75rem] backdrop-blur",
        className,
      )}
    >
      {TAJWEED_FAMILIES.map((fam) => {
        const isEnabled = !disabledFamilies.has(fam.id);
        return (
          <button
            key={fam.id}
            type="button"
            aria-pressed={isEnabled}
            onClick={() => onToggleFamily(fam.id)}
            className={cn(
              "flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
              isEnabled
                ? "border-border bg-background/80 text-foreground hover:bg-accent"
                : "border-border/40 bg-transparent text-muted-foreground/60 line-through hover:border-border hover:text-muted-foreground",
            )}
          >
            <span
              className={cn(
                "size-2.5 shrink-0 rounded-full transition-opacity",
                !isEnabled && "opacity-35",
              )}
              style={{ backgroundColor: fam.darkColor }}
              aria-hidden="true"
            />
            <span>{fam.labelAr}</span>
          </button>
        );
      })}

      <div className="ms-1 flex items-center gap-1 border-s border-border ps-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={allShown}
          onClick={onShowAll}
          className="h-6 px-2 text-[0.75rem]"
        >
          الكل
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={allHidden}
          onClick={onHideAll}
          className="h-6 px-2 text-[0.75rem]"
        >
          إخفاء الكل
        </Button>
      </div>
    </div>
  );
}
