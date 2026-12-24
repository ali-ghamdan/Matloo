import { CheckIcon, EyeOffIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { TAJWEED_FAMILIES } from "@/lib/quran-tajweed";
import { resolveFamilyColor } from "@/lib/tajweed-settings";

export interface TajweedSettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isTajweedEnabled: boolean;
  disabledTajweedFamilies: ReadonlySet<string>;
  onToggleTajweed: () => void;
  onToggleTajweedFamily: (familyId: string) => void;
  isDarkTheme: boolean;
  colorOverrides?: Readonly<Record<string, string>>;
}

export function TajweedSettingsDialog({
  open,
  onOpenChange,
  isTajweedEnabled,
  disabledTajweedFamilies,
  onToggleTajweed,
  onToggleTajweedFamily,
  isDarkTheme,
  colorOverrides,
}: TajweedSettingsDialogProps) {
  const allEnabled =
    isTajweedEnabled && disabledTajweedFamilies.size === 0;

  const handleToggleAll = () => {
    if (allEnabled) {
      onToggleTajweed();
      return;
    }
    if (!isTajweedEnabled) {
      onToggleTajweed();
    }
    for (const familyId of disabledTajweedFamilies) {
      onToggleTajweedFamily(familyId);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        dir="rtl"
        className="flex max-h-[85dvh] flex-col overflow-hidden sm:max-w-lg"
      >
        <DialogHeader className="shrink-0">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <DialogTitle>إدارة أحكام التجويد</DialogTitle>
              <DialogDescription>
                فعّل أو أوقف تلوين التجويد كاملاً أو تحكم في إظهار كل قاعدة على
                حدة.
              </DialogDescription>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="shrink-0"
              onClick={handleToggleAll}
            >
              {allEnabled ? "إيقاف" : "تفعيل الكل"}
            </Button>
          </div>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto pe-1">
          <div className="flex flex-col divide-y divide-border/60 rounded-lg border border-border bg-card">
            {TAJWEED_FAMILIES.map((family) => {
              const enabled =
                isTajweedEnabled && !disabledTajweedFamilies.has(family.id);
              return (
                <button
                  key={family.id}
                  type="button"
                  onClick={() => onToggleTajweedFamily(family.id)}
                  aria-pressed={enabled}
                  className="flex min-h-12 w-full items-center gap-3 px-3 py-2 text-start text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <span
                    aria-hidden="true"
                    className="size-4 shrink-0 rounded-full border border-border"
                    style={{
                      backgroundColor: resolveFamilyColor(
                        family,
                        isDarkTheme,
                        colorOverrides,
                      ),
                    }}
                  />
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {family.labelAr}
                  </span>
                  <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                    {enabled ? (
                      <CheckIcon
                        aria-hidden="true"
                        className="size-3.5 text-primary"
                      />
                    ) : (
                      <EyeOffIcon aria-hidden="true" className="size-3.5" />
                    )}
                    {enabled ? "مفعّل" : "مخفي"}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <DialogFooter className="shrink-0 sm:justify-end">
          <Button type="button" onClick={() => onOpenChange(false)}>
            إغلاق
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
