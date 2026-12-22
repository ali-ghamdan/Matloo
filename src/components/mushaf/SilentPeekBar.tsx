import { EyeIcon } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface SilentPeekBarProps {
  onHideAll: () => void;
  onExit: () => void;
}

export function SilentPeekBar({ onHideAll, onExit }: SilentPeekBarProps) {
  return (
    <div
      dir="rtl"
      role="region"
      aria-label="المراجعة الصامتة"
      className="pointer-events-none fixed inset-x-0 top-[calc(3.25rem+env(safe-area-inset-top))] z-40 flex justify-center px-3"
    >
      <div className="pointer-events-auto flex max-w-full items-center gap-2 rounded-full border border-border bg-card/95 px-3 py-1.5 text-xs text-card-foreground shadow-lg backdrop-blur">
        <EyeIcon aria-hidden="true" className="size-4 shrink-0 text-primary" />
        <span className="truncate">
          مراجعة صامتة — اضغط أي كلمة لكشفها
        </span>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={onHideAll}
          className="shrink-0"
        >
          إخفاء الكل
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="xs"
          onClick={onExit}
          className="shrink-0"
        >
          إنهاء
        </Button>
      </div>
    </div>
  );
}
