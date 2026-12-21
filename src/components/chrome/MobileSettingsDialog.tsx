import type { ReactNode } from "react";
import {
  BookOpenTextIcon,
  ChevronLeftIcon,
  FolderDownIcon,
  HeadphonesIcon,
  HistoryIcon,
  InfoIcon,
  LayersIcon,
  Loader2Icon,
  MicIcon,
  RadioIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  XIcon,
} from "lucide-react";
import type { ResourceTab } from "@/components/resources/ResourcesDialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";

export interface MobileSettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isTajweedEnabled: boolean;
  isTajweedDisabled: boolean;
  onToggleTajweed: () => void;
  isSegmentsEnabled: boolean;
  onToggleSegments: () => void;
  isRadioActive: boolean;
  isRadioLoading: boolean;
  onToggleRadio: () => void;
  onOpenResourcesTab: (tab: ResourceTab) => void;
  onOpenTasmeeSetup: () => void;
  onOpenAbout: () => void;
}

function SectionHeading({ children }: { children: ReactNode }) {
  return (
    <h3 className="px-1 pb-1.5 text-xs font-semibold text-muted-foreground">
      {children}
    </h3>
  );
}

function SettingsRow({
  icon,
  label,
  trailing,
  onClick,
  disabled,
}: {
  icon: ReactNode;
  label: string;
  trailing?: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex min-h-12 w-full items-center gap-3 px-3 py-2 text-start text-sm transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-50"
    >
      <span className="shrink-0 text-primary">{icon}</span>
      <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
      {trailing ?? (
        <ChevronLeftIcon
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
      )}
    </button>
  );
}

export function MobileSettingsDialog({
  open,
  onOpenChange,
  isTajweedEnabled,
  isTajweedDisabled,
  onToggleTajweed,
  isSegmentsEnabled,
  onToggleSegments,
  isRadioActive,
  isRadioLoading,
  onToggleRadio,
  onOpenResourcesTab,
  onOpenTasmeeSetup,
  onOpenAbout,
}: MobileSettingsDialogProps) {
  const openAndClose = (action: () => void) => () => {
    onOpenChange(false);
    action();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        dir="rtl"
        showCloseButton={false}
        className="inset-0 top-0 left-0 flex h-svh w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-0 bg-background p-0 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] sm:max-w-none"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-sidebar px-3 py-2">
          <DialogTitle className="text-base font-semibold">الإعدادات</DialogTitle>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => onOpenChange(false)}
            aria-label="إغلاق الإعدادات"
            className="size-11 shrink-0"
          >
            <XIcon aria-hidden="true" className="size-5" />
          </Button>
        </div>

        <ScrollArea className="min-h-0 flex-1">
          <div className="flex flex-col gap-5 px-3 py-4">
            {/* 1. Display & Mushaf */}
            <section aria-label="العرض والمصحف">
              <SectionHeading>العرض والمصحف</SectionHeading>
              <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-card">
                <SettingsRow
                  icon={<FolderDownIcon aria-hidden="true" className="size-4" />}
                  label="إدارة المصاحف والروايات"
                  onClick={openAndClose(() => onOpenResourcesTab("mushaf"))}
                />
                <SettingsRow
                  icon={<SparklesIcon aria-hidden="true" className="size-4" />}
                  label="إدارة أحكام التجويد"
                  disabled={isTajweedDisabled}
                  trailing={
                    <span className="text-xs text-muted-foreground">
                      {isTajweedDisabled
                        ? "غير متاح"
                        : isTajweedEnabled
                          ? "مفعّل"
                          : "متوقف"}
                    </span>
                  }
                  onClick={onToggleTajweed}
                />
                <SettingsRow
                  icon={<LayersIcon aria-hidden="true" className="size-4" />}
                  label="إدارة التظليل الموضوعي"
                  trailing={
                    <span className="text-xs text-muted-foreground">
                      {isSegmentsEnabled ? "مفعّل" : "متوقف"}
                    </span>
                  }
                  onClick={onToggleSegments}
                />
              </div>
            </section>

            {/* 2. Audio & Study */}
            <section aria-label="الصوت والتفسير">
              <SectionHeading>الصوت والتفسير</SectionHeading>
              <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-card">
                <SettingsRow
                  icon={<HeadphonesIcon aria-hidden="true" className="size-4" />}
                  label="إدارة التلاوات والتحميلات"
                  onClick={openAndClose(() => onOpenResourcesTab("recitations"))}
                />
                <SettingsRow
                  icon={<BookOpenTextIcon aria-hidden="true" className="size-4" />}
                  label="إدارة كتب التفسير"
                  onClick={openAndClose(() => onOpenResourcesTab("tafsir"))}
                />
                <SettingsRow
                  icon={
                    isRadioLoading ? (
                      <Loader2Icon aria-hidden="true" className="size-4 animate-spin" />
                    ) : (
                      <RadioIcon aria-hidden="true" className="size-4" />
                    )
                  }
                  label="إذاعة ٢٤/٧"
                  disabled={isRadioLoading}
                  trailing={
                    <span className="text-xs text-muted-foreground">
                      {isRadioLoading
                        ? "جارٍ التشغيل…"
                        : isRadioActive
                          ? "تعمل الآن"
                          : "متوقفة"}
                    </span>
                  }
                  onClick={onToggleRadio}
                />
              </div>
            </section>

            {/* 3. Tasmee' */}
            <section aria-label="التسميع الذكي">
              <SectionHeading>التسميع الذكي</SectionHeading>
              <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-card">
                <SettingsRow
                  icon={<SlidersHorizontalIcon aria-hidden="true" className="size-4" />}
                  label="إعدادات التسميع"
                  onClick={openAndClose(onOpenTasmeeSetup)}
                />
                <SettingsRow
                  icon={<HistoryIcon aria-hidden="true" className="size-4" />}
                  label="سجل جلسات التسميع"
                  onClick={openAndClose(onOpenTasmeeSetup)}
                />
                <SettingsRow
                  icon={<MicIcon aria-hidden="true" className="size-4" />}
                  label="إدارة نموذج التسميع والتخزين"
                  onClick={openAndClose(() => onOpenResourcesTab("tasmee"))}
                />
              </div>
            </section>

            {/* 4. About */}
            <section aria-label="حول التطبيق">
              <SectionHeading>حول التطبيق</SectionHeading>
              <div className="overflow-hidden rounded-xl border border-border bg-card">
                <SettingsRow
                  icon={<InfoIcon aria-hidden="true" className="size-4" />}
                  label="حول متلو"
                  onClick={openAndClose(onOpenAbout)}
                />
              </div>
            </section>
          </div>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
