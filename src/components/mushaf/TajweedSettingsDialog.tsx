import { CheckIcon, EyeOffIcon, RotateCcwIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { getHafsTajweedFamilies } from "@/lib/quran-tajweed";
import { resolveFamilyColor, type TajweedSchemeId } from "@/lib/tajweed-settings";

export interface TajweedSettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isTajweedEnabled: boolean;
  disabledTajweedFamilies: ReadonlySet<string>;
  onToggleTajweed: () => void;
  onToggleTajweedFamily: (familyId: string) => void;
  isDarkTheme: boolean;
  isSepiaTheme?: boolean;
  colorOverrides?: Readonly<Record<string, string>>;
  onChangeFamilyColor?: (familyId: string, color: string) => void;
  onResetFamilyColor?: (familyId: string) => void;
  onResetAllColors?: () => void;
  tajweedScheme?: TajweedSchemeId;
  onChangeTajweedScheme?: (scheme: TajweedSchemeId) => void;
}

export function TajweedSettingsDialog({
  open,
  onOpenChange,
  isTajweedEnabled,
  disabledTajweedFamilies,
  onToggleTajweed,
  onToggleTajweedFamily,
  isDarkTheme,
  isSepiaTheme = false,
  colorOverrides,
  onChangeFamilyColor,
  onResetFamilyColor,
  onResetAllColors,
  tajweedScheme = "dar-al-maarifa",
  onChangeTajweedScheme,
}: TajweedSettingsDialogProps) {
  const families = getHafsTajweedFamilies(tajweedScheme);
  const allEnabled =
    isTajweedEnabled && disabledTajweedFamilies.size === 0;
  const hasOverrides = Object.keys(colorOverrides ?? {}).length > 0;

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
                فعّل أو أوقف تلوين التجويد كاملاً، وتحكم في إظهار كل قاعدة
                وتخصيص لونها.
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

        {onChangeTajweedScheme && (
          <div
            role="group"
            aria-label="نمط ألوان التجويد"
            className="flex shrink-0 items-center gap-1 rounded-lg border border-border bg-muted/30 p-1"
          >
            <Button
              type="button"
              size="sm"
              variant={tajweedScheme === "classic" ? "secondary" : "ghost"}
              aria-pressed={tajweedScheme === "classic"}
              className="flex-1"
              onClick={() => onChangeTajweedScheme("classic")}
            >
              كلاسيكي (١٥ حكماً)
            </Button>
            <Button
              type="button"
              size="sm"
              variant={tajweedScheme === "dar-al-maarifa" ? "secondary" : "ghost"}
              aria-pressed={tajweedScheme === "dar-al-maarifa"}
              className="flex-1"
              onClick={() => onChangeTajweedScheme("dar-al-maarifa")}
            >
              دار المعرفة (مطبوع)
            </Button>
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto pe-1">
          <div className="flex flex-col divide-y divide-border/60 rounded-lg border border-border bg-card">
            {families.map((family) => {
              const enabled =
                isTajweedEnabled && !disabledTajweedFamilies.has(family.id);
              const currentColor = resolveFamilyColor(
                family,
                isDarkTheme,
                colorOverrides,
                isSepiaTheme,
              );
              const isCustomized = Boolean(colorOverrides?.[family.id]);

              return (
                <div
                  key={family.id}
                  className="flex min-h-12 w-full items-center gap-2 px-3 py-2 text-sm"
                >
                  <button
                    type="button"
                    onClick={() => onToggleTajweedFamily(family.id)}
                    aria-pressed={enabled}
                    className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md py-1 text-start outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span
                      aria-hidden="true"
                      className="flex size-5 shrink-0 items-center justify-center rounded border border-border text-[11px] font-bold leading-none"
                      style={{
                        backgroundColor: currentColor,
                        color: "#FFFFFF",
                        textShadow: "0 1px 2px rgba(0,0,0,0.65)",
                      }}
                    >
                      {family.cueSymbol}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-medium">
                      {family.labelAr}
                      <span className="sr-only"> ({family.cueLabelAr})</span>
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

                  {onChangeFamilyColor && (
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span
                        dir="ltr"
                        className="hidden font-mono text-[11px] text-muted-foreground sm:inline"
                        style={{ unicodeBidi: "isolate" }}
                      >
                        {currentColor.toUpperCase()}
                      </span>
                      <input
                        type="color"
                        value={currentColor}
                        aria-label={`تغيير لون ${family.labelAr}`}
                        onChange={(e) =>
                          onChangeFamilyColor(family.id, e.target.value)
                        }
                        className="size-7 cursor-pointer rounded border border-border bg-transparent p-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      />
                      {onResetFamilyColor && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          disabled={!isCustomized}
                          aria-label={`إعادة اللون الافتراضي لـ ${family.labelAr}`}
                          title="إعادة اللون الافتراضي"
                          onClick={() => onResetFamilyColor(family.id)}
                        >
                          <RotateCcwIcon
                            aria-hidden="true"
                            className="size-3.5"
                          />
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <DialogFooter className="shrink-0 gap-2 sm:justify-between">
          {onResetAllColors ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!hasOverrides}
              onClick={onResetAllColors}
            >
              إعادة جميع الألوان الافتراضية
            </Button>
          ) : (
            <span />
          )}
          <Button type="button" onClick={() => onOpenChange(false)}>
            إغلاق
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
