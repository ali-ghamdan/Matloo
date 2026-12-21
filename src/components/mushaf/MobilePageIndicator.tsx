import { toArabicNumbers } from "@/lib/arabic-numbers";
import type { MushafPageSide } from "@/lib/mobile-page-meta";
import { cn } from "@/lib/utils";

export interface MobilePageIndicatorProps {
  pageNumber: number;
  side: MushafPageSide;
  className?: string;
}

export function MobilePageIndicator({
  pageNumber,
  side,
  className,
}: MobilePageIndicatorProps) {
  const sideLabel = side === "right" ? "يمين المصحف" : "يسار المصحف";
  const isRightActive = side === "right";
  const isLeftActive = side === "left";

  return (
    <span
      role="img"
      aria-label={`الصفحة ${toArabicNumbers(pageNumber)}، ${sideLabel}`}
      title={sideLabel}
      className={cn(
        "inline-flex items-center justify-center text-muted-foreground",
        className,
      )}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 28 20"
        fill="none"
        className="h-4 w-6"
      >
        {/* Left leaf (even page in RTL spread) */}
        <path
          d="M14 4.2C11.8 2.8 8.6 2.5 5 3.1C3.9 3.3 3 4.2 3 5.3V15.5C3 16.2 3.6 16.7 4.3 16.6C7.9 16 11.4 16.2 14 17.6V4.2Z"
          className={cn(
            isLeftActive
              ? "fill-primary/30 stroke-primary"
              : "fill-transparent stroke-current",
          )}
          strokeWidth={isLeftActive ? "1.6" : "1.2"}
          strokeLinejoin="round"
        />
        {/* Right leaf (odd page in RTL spread) */}
        <path
          d="M14 4.2C16.2 2.8 19.4 2.5 23 3.1C24.1 3.3 25 4.2 25 5.3V15.5C25 16.2 24.4 16.7 23.7 16.6C20.1 16 16.6 16.2 14 17.6V4.2Z"
          className={cn(
            isRightActive
              ? "fill-primary/30 stroke-primary"
              : "fill-transparent stroke-current",
          )}
          strokeWidth={isRightActive ? "1.6" : "1.2"}
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}
