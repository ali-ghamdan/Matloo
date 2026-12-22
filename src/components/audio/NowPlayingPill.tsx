import { PlayIcon, RadioIcon } from "lucide-react";
import { SURAHS } from "@/data/quran-metadata";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import { cn } from "@/lib/utils";

export interface NowPlayingPillProps {
  surah: number;
  ayah: number;
  reciterName: string | null;
  isRadio: boolean;
  onJump: () => void;
  className?: string;
}

export function NowPlayingPill({
  surah,
  ayah,
  reciterName,
  isRadio,
  onJump,
  className,
}: NowPlayingPillProps) {
  const surahName =
    SURAHS.find((s) => s.number === surah)?.nameAr ??
    `سورة ${toArabicNumbers(surah)}`;

  return (
    <div
      dir="rtl"
      className={cn(
        "pointer-events-none fixed inset-x-0 top-[calc(3.25rem+env(safe-area-inset-top))] z-30 flex justify-center px-3",
        className,
      )}
    >
      <button
        type="button"
        onClick={onJump}
        className="pointer-events-auto flex max-w-full items-center gap-2 rounded-full border border-primary/40 bg-card/95 px-3 py-1.5 text-xs font-medium text-card-foreground shadow-lg backdrop-blur transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`العودة إلى الآية قيد التشغيل: ${surahName} ${toArabicNumbers(ayah)}`}
      >
        {isRadio ? (
          <RadioIcon aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
        ) : (
          <PlayIcon aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
        )}
        <span className="truncate">
          {isRadio ? "الإذاعة الآن" : "قيد التشغيل"}: {surahName} — الآية{" "}
          {toArabicNumbers(ayah)}
        </span>
        {reciterName && (
          <span className="hidden max-w-40 truncate text-muted-foreground sm:inline">
            • {reciterName}
          </span>
        )}
      </button>
    </div>
  );
}
