import {
  LayersIcon,
  MinusIcon,
  PlusIcon,
  RotateCcwIcon,
  SparklesIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { InstalledMushafOption } from "@/components/chrome/Titlebar";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import {
  UI_ZOOM_DEFAULT,
  UI_ZOOM_MAX,
  UI_ZOOM_MIN,
  type ThemePreference,
} from "@/lib/display-settings";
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
  uiZoom: number;
  onStepUiZoom: (direction: 1 | -1) => void;
  onResetUiZoom: () => void;
  installedMushafs?: readonly InstalledMushafOption[];
  activeMushafId?: string;
  onSelectMushaf?: (mushafId: string) => void;
}

const THEME_OPTIONS: readonly {
  value: ThemePreference;
  label: string;
  swatchStyle: { background: string; borderColor?: string };
}[] = [
  { value: "dark", label: "داكن", swatchStyle: { background: "#121110" } },
  { value: "oled", label: "أسود", swatchStyle: { background: "#000000" } },
  { value: "sepia", label: "ورقي", swatchStyle: { background: "#E9DEC7" } },
  { value: "light", label: "فاتح", swatchStyle: { background: "#F7F7F5" } },
  {
    value: "system",
    label: "النظام",
    swatchStyle: { background: "linear-gradient(135deg, #121110 50%, #F7F7F5 50%)" },
  },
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
  uiZoom,
  onStepUiZoom,
  onResetUiZoom,
  installedMushafs,
  activeMushafId,
  onSelectMushaf,
}: MobileFastSettingsDialogProps) {
  const zoomPercent = Math.round(uiZoom * 100);
  const isDefaultZoom = Math.abs(uiZoom - UI_ZOOM_DEFAULT) < 0.001;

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
            className="grid grid-cols-5 gap-1.5"
          >
            {THEME_OPTIONS.map(({ value, label, swatchStyle }) => {
              const active = themePreference === value;
              return (
                <Button
                  key={value}
                  type="button"
                  variant={active ? "default" : "outline"}
                  aria-pressed={active}
                  onClick={() => onSelectTheme(value)}
                  className={cn(
                    "h-14 flex-col gap-1.5 px-1 text-[0.6875rem] leading-none",
                  )}
                >
                  <span
                    aria-hidden="true"
                    style={swatchStyle}
                    className={cn(
                      "size-5 shrink-0 rounded-full border",
                      active ? "border-primary-foreground/70 ring-2 ring-primary-foreground/50" : "border-border",
                    )}
                  />
                  <span>{label}</span>
                </Button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <span className="text-xs font-medium text-muted-foreground">
            حجم الواجهة والنصوص
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="icon"
              disabled={uiZoom <= UI_ZOOM_MIN + 0.001}
              onClick={() => onStepUiZoom(-1)}
              aria-label="تصغير حجم الواجهة"
              className="size-10 shrink-0"
            >
              <MinusIcon aria-hidden="true" className="size-4" />
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={isDefaultZoom}
              onClick={onResetUiZoom}
              aria-label="إعادة حجم الواجهة إلى ١٠٠٪"
              className="h-10 flex-1 gap-1.5 text-xs tabular-nums"
            >
              <RotateCcwIcon aria-hidden="true" className="size-3.5" />
              <span>{toArabicNumbers(zoomPercent)}٪</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              disabled={uiZoom >= UI_ZOOM_MAX - 0.001}
              onClick={() => onStepUiZoom(1)}
              aria-label="تكبير حجم الواجهة"
              className="size-10 shrink-0"
            >
              <PlusIcon aria-hidden="true" className="size-4" />
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
