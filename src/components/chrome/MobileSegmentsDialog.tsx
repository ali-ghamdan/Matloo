import { CheckIcon, EyeOffIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SEGMENT_CATEGORIES } from "@/lib/quran-segments";

export interface MobileSegmentsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isSegmentsEnabled: boolean;
  disabledSegmentCategories: ReadonlySet<string>;
  onToggleSegments: () => void;
  onToggleSegmentCategory: (categoryId: string) => void;
}

export function MobileSegmentsDialog({
  open,
  onOpenChange,
  isSegmentsEnabled,
  disabledSegmentCategories,
  onToggleSegments,
  onToggleSegmentCategory,
}: MobileSegmentsDialogProps) {
  const allEnabled =
    isSegmentsEnabled && disabledSegmentCategories.size === 0;

  const handleToggleAll = () => {
    if (allEnabled) {
      onToggleSegments();
      return;
    }
    if (!isSegmentsEnabled) {
      onToggleSegments();
    }
    for (const categoryId of disabledSegmentCategories) {
      onToggleSegmentCategory(categoryId);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        dir="rtl"
        showCloseButton={false}
        placement="fullscreen"
        className="gap-0 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-sidebar px-3 py-2">
          <DialogTitle className="text-base font-semibold">
            إدارة التظليل الموضوعي
          </DialogTitle>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleToggleAll}
            >
              {allEnabled ? "إيقاف" : "تفعيل الكل"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => onOpenChange(false)}
              aria-label="إغلاق إدارة التظليل الموضوعي"
              className="size-11 shrink-0"
            >
              <XIcon aria-hidden="true" className="size-5" />
            </Button>
          </div>
        </div>

        <ScrollArea className="min-h-0 flex-1">
          <div className="flex flex-col divide-y divide-border/60 px-3 py-2">
            {SEGMENT_CATEGORIES.map((category) => {
              const enabled =
                isSegmentsEnabled &&
                !disabledSegmentCategories.has(category.id);
              return (
                <button
                  key={category.id}
                  type="button"
                  onClick={() => {
                    if (!isSegmentsEnabled) {
                      onToggleSegments();
                      if (disabledSegmentCategories.has(category.id)) {
                        onToggleSegmentCategory(category.id);
                      }
                      return;
                    }
                    onToggleSegmentCategory(category.id);
                  }}
                  aria-pressed={enabled}
                  className="flex min-h-12 w-full items-center gap-3 px-2 py-2 text-start text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <span
                    aria-hidden="true"
                    className="size-4 shrink-0 rounded-full ring-1 ring-border"
                    style={{ backgroundColor: category.swatchColor }}
                  />
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {category.nameAr}
                  </span>
                  <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                    {enabled ? (
                      <CheckIcon aria-hidden="true" className="size-3.5 text-primary" />
                    ) : (
                      <EyeOffIcon aria-hidden="true" className="size-3.5" />
                    )}
                    {enabled ? "مفعّل" : "مخفي"}
                  </span>
                </button>
              );
            })}
          </div>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
