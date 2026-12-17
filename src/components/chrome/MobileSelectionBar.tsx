import {
  BookOpenTextIcon,
  CopyIcon,
  ListOrderedIcon,
  PlayIcon,
  XIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import { cn } from "@/lib/utils";

export interface MobileSelectionBarProps {
  selectedCount: number;
  isRangeSelecting: boolean;
  onToggleRangeSelecting: () => void;
  onCopy: () => void;
  onOpenTafsir: () => void;
  onPlay: () => void;
  onClear: () => void;
}

export function MobileSelectionBar({
  selectedCount,
  isRangeSelecting,
  onToggleRangeSelecting,
  onCopy,
  onOpenTafsir,
  onPlay,
  onClear,
}: MobileSelectionBarProps) {
  if (selectedCount <= 0) {
    return null;
  }

  return (
    <div
      role="region"
      aria-label="شريط تحديد الآيات"
      className="fixed inset-x-0 bottom-14 z-30 flex flex-col gap-2 border-t border-border bg-card px-3 py-2 text-card-foreground shadow-lg"
    >
      <div className="flex items-center gap-2">
        <span
          className="min-w-0 flex-1 truncate text-sm font-medium"
          aria-live="polite"
        >
          الآيات المحددة: {toArabicNumbers(selectedCount)}
        </span>
        <Button
          type="button"
          variant={isRangeSelecting ? "default" : "outline"}
          onClick={onToggleRangeSelecting}
          aria-label="تحديد نطاق"
          aria-pressed={isRangeSelecting}
          className={cn(
            "h-10 shrink-0 gap-1.5 px-3",
            isRangeSelecting && "bg-primary text-primary-foreground",
          )}
        >
          <ListOrderedIcon aria-hidden="true" />
          <span>تحديد نطاق</span>
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={onClear}
          aria-label="مسح التحديد"
          className="h-10 shrink-0 gap-1.5 px-3 text-muted-foreground hover:text-foreground"
        >
          <XIcon aria-hidden="true" />
          <span>مسح</span>
        </Button>
      </div>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={onCopy}
          aria-label="نسخ الآيات المحددة"
          className="h-10 min-w-0 flex-1 gap-1.5 px-2"
        >
          <CopyIcon aria-hidden="true" />
          <span>نسخ</span>
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={onOpenTafsir}
          aria-label="تفسير الآيات المحددة"
          className="h-10 min-w-0 flex-1 gap-1.5 px-2"
        >
          <BookOpenTextIcon aria-hidden="true" />
          <span>تفسير</span>
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={onPlay}
          aria-label="تشغيل الآيات المحددة"
          className="h-10 min-w-0 flex-1 gap-1.5 px-2"
        >
          <PlayIcon aria-hidden="true" />
          <span>تشغيل</span>
        </Button>
      </div>
    </div>
  );
}
