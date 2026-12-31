import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  getDesktopPageHeaderMeta,
  HEADER_BLOCK_HEIGHT,
} from "@/lib/page-header-meta";

export interface DesktopPageHeaderProps {
  pageNumber: number;
  width: number;
  activeMushafId?: string;
  hidden?: boolean;
}

export function DesktopPageHeader({
  pageNumber,
  width,
  activeMushafId = "hafs",
  hidden = false,
}: DesktopPageHeaderProps) {
  const meta = getDesktopPageHeaderMeta(pageNumber, activeMushafId);
  const hasMultipleSurahs = meta.surahNumbers.length > 1;

  return (
    <header
      dir="ltr"
      className={`flex shrink-0 items-center justify-between gap-3 pb-3 text-xs leading-5 text-muted-foreground transition-opacity duration-200 ${
        hidden ? "pointer-events-none opacity-0" : ""
      }`}
      style={{ width, height: HEADER_BLOCK_HEIGHT }}
    >
      {/* Physical left: Surahs present on this page */}
      <div className="min-w-0 flex-1 text-left">
        {hasMultipleSurahs ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <span dir="rtl" className="block max-w-full truncate">
                  {meta.surahLabel}
                </span>
              }
            />
            <TooltipContent dir="rtl">{meta.surahLabel}</TooltipContent>
          </Tooltip>
        ) : (
          <span dir="rtl" className="block max-w-full truncate">
            {meta.surahLabel}
          </span>
        )}
      </div>

      {/* Physical right: Juz label and conditional Rub'/Hizb pill */}
      <div className="flex shrink-0 items-center justify-end gap-2">
        {meta.rubuStart && meta.rubuPillLabel ? (
          <span
            data-testid="rubu-pill"
            dir="rtl"
            className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-primary/10 px-2 text-primary"
          >
            <span aria-hidden="true">۞</span>
            <span>{meta.rubuPillLabel}</span>
          </span>
        ) : null}
        {meta.juzTransition ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <span dir="rtl" className="shrink-0">
                  {meta.juzLabel}
                </span>
              }
            />
            <TooltipContent dir="rtl">
              {meta.juzTransition.tooltipLabel}
            </TooltipContent>
          </Tooltip>
        ) : (
          <span dir="rtl" className="shrink-0">
            {meta.juzLabel}
          </span>
        )}
      </div>
    </header>
  );
}
