import { LayersIcon, MonitorIcon, MoonIcon, SparklesIcon, SunIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { InstalledMushafOption } from "@/components/chrome/Titlebar";
import type { ThemePreference } from "@/lib/display-settings";
import { cn } from "@/lib/utils";

export interface MobileFastSettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isTajweedEnabled: boolean;
  isTajweedDisabled: boolean;
  onToggleTajweed: () => void;
  isSegmentsEnabled: boolean;
  onToggleSegments: () => void;
  themePreference: ThemePreference;
  onSelectTheme: (theme: ThemePreference) => void;
  installedMushafs?: readonly InstalledMushafOption[];
  activeMushafId?: string;
  onSelectMushaf?: (mushafId: string) => void;
}

const THEME_OPTIONS: readonly {
  value: ThemePreference;
  label: string;
  Icon: typeof MoonIcon;
}[] = [
  { value: "dark", label: "داكن", Icon: MoonIcon },
  { value: "sepia", label: "ورقي", Icon: SparklesIcon },
  { value: "light", label: "فاتح", Icon: SunIcon },
  { value: "system", label: "النظام", Icon: MonitorIcon },
];

export function MobileFastSettingsDialog({
  open,
  onOpenChange,
  isTajweedEnabled,
  isTajweedDisabled,
  onToggleTajweed,
  isSegmentsEnabled,
  onToggleSegments,
  themePreference,
  onSelectTheme,
  installedMushafs,
  activeMushafId,
  onSelectMushaf,
}: MobileFastSettingsDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir="rtl" className="max-w-xs gap-4 sm:max-w-xs">
        <DialogHeader>
          <DialogTitle>إعدادات سريعة</DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-2">
          <Button
            type="button"
            variant={isTajweedEnabled ? "default" : "outline"}
            disabled={isTajweedDisabled}
            aria-pressed={isTajweedEnabled}
            onClick={onToggleTajweed}
            className="h-11 w-full justify-between px-3"
          >
            <span className="flex items-center gap-2">
              <SparklesIcon aria-hidden="true" className="size-4" />
              <span>أحكام التجويد</span>
            </span>
            <span className="text-xs opacity-80">
              {isTajweedDisabled
                ? "غير متاح"
                : isTajweedEnabled
                  ? "مفعّل"
                  : "متوقف"}
            </span>
          </Button>

          <Button
            type="button"
            variant={isSegmentsEnabled ? "default" : "outline"}
            aria-pressed={isSegmentsEnabled}
            onClick={onToggleSegments}
            className="h-11 w-full justify-between px-3"
          >
            <span className="flex items-center gap-2">
              <LayersIcon aria-hidden="true" className="size-4" />
              <span>التظليل الموضوعي</span>
            </span>
            <span className="text-xs opacity-80">
              {isSegmentsEnabled ? "مفعّل" : "متوقف"}
            </span>
          </Button>
        </div>

        {installedMushafs && installedMushafs.length > 1 && onSelectMushaf && (
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="mobile-fast-mushaf-select"
              className="text-xs font-medium text-muted-foreground"
            >
              المصحف / الرواية
            </label>
            <select
              id="mobile-fast-mushaf-select"
              value={activeMushafId ?? installedMushafs[0].id}
              onChange={(event) => onSelectMushaf(event.target.value)}
              className="h-10 rounded-lg border border-input bg-background px-2.5 text-base text-foreground sm:text-sm"
            >
              {installedMushafs.map((mushaf) => (
                <option key={mushaf.id} value={mushaf.id}>
                  {mushaf.nameAr}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="flex flex-col gap-2">
          <span className="text-xs font-medium text-muted-foreground">
            المظهر
          </span>
          <div
            role="group"
            aria-label="اختيار المظهر"
            className="grid grid-cols-4 gap-1.5"
          >
            {THEME_OPTIONS.map(({ value, label, Icon }) => {
              const active = themePreference === value;
              return (
                <Button
                  key={value}
                  type="button"
                  variant={active ? "default" : "outline"}
                  aria-pressed={active}
                  onClick={() => onSelectTheme(value)}
                  className={cn(
                    "h-12 flex-col gap-1 px-1 text-[0.6875rem] leading-none",
                  )}
                >
                  <Icon aria-hidden="true" className="size-4" />
                  <span>{label}</span>
                </Button>
              );
            })}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
