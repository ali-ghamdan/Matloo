import { RotateCcwIcon } from "lucide-react";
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
import {
  resolveFamilyColor,
  type TajweedSettings,
} from "@/lib/tajweed-settings";

export interface TajweedSettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: TajweedSettings;
  onChange: (settings: TajweedSettings) => void;
}

export function TajweedSettingsDialog({
  open,
  onOpenChange,
  settings,
  onChange,
}: TajweedSettingsDialogProps) {
  const setOverride = (familyId: string, color: string) => {
    onChange({
      ...settings,
      colorOverrides: {
        ...settings.colorOverrides,
        [familyId]: color.toUpperCase(),
      },
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        dir="rtl"
        className="flex max-h-[85dvh] flex-col overflow-hidden sm:max-w-lg"
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>تخصيص ألوان التجويد</DialogTitle>
          <DialogDescription>
            غيّر ألوان قواعد التجويد أو أضف خطوطاً مميزة تساعد على التمييز دون
            الاعتماد على اللون فقط.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto pe-1">
          <div className="flex flex-col gap-2">
            {TAJWEED_FAMILIES.map((family) => (
              <div
                key={family.id}
                className="flex items-center gap-3 rounded-lg border border-border bg-card px-3 py-2"
              >
                <span
                  aria-hidden="true"
                  className="size-4 shrink-0 rounded-full border border-border"
                  style={{
                    backgroundColor: resolveFamilyColor(
                      family,
                      true,
                      settings.colorOverrides,
                    ),
                  }}
                />
                <span className="min-w-0 flex-1 text-sm font-medium">
                  {family.labelAr}
                </span>
                <input
                  type="color"
                  aria-label={`لون ${family.labelAr}`}
                  value={resolveFamilyColor(
                    family,
                    true,
                    settings.colorOverrides,
                  )}
                  onChange={(event) => setOverride(family.id, event.target.value)}
                  className="h-8 w-10 shrink-0 cursor-pointer rounded border border-border bg-transparent p-0.5"
                />
                {settings.colorOverrides[family.id] && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`إعادة اللون الافتراضي لقاعدة ${family.labelAr}`}
                    onClick={() => {
                      const next = { ...settings.colorOverrides };
                      delete next[family.id];
                      onChange({ ...settings, colorOverrides: next });
                    }}
                  >
                    <RotateCcwIcon className="size-3.5" />
                  </Button>
                )}
              </div>
            ))}
          </div>
        </div>

        <label className="flex shrink-0 cursor-pointer items-center justify-between gap-3 rounded-lg border border-border bg-card px-3 py-2.5 text-sm">
          <span className="font-medium">
            تمييز إضافي غير لوني (خطوط متقطعة)
          </span>
          <input
            type="checkbox"
            checked={settings.nonColorCues}
            onChange={(event) =>
              onChange({ ...settings, nonColorCues: event.target.checked })
            }
            className="size-4 accent-primary"
          />
        </label>

        <DialogFooter className="shrink-0 gap-2 sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            onClick={() =>
              onChange({
                colorOverrides: {},
                nonColorCues: settings.nonColorCues,
              })
            }
          >
            إعادة الألوان الافتراضية
          </Button>
          <Button type="button" onClick={() => onOpenChange(false)}>
            إغلاق
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
