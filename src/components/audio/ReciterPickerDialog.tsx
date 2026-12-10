import { useMemo, useState } from "react";
import {
  CheckIcon,
  HeadphonesIcon,
  SearchIcon,
  StarIcon,
  UserRoundIcon,
  XIcon,
} from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { normalizeArabicFilter } from "@/data/quran-metadata";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import {
  resolveRiwayahCompatibility,
  type RiwayahCompatibilityResult,
} from "@/lib/audio-riwayah";
import type { RecitationItem } from "@/lib/mp3quran";
import { cn } from "@/lib/utils";

export interface ReciterPickerDialogProps {
  open: boolean;
  recitations: readonly RecitationItem[];
  selectedCode: string | null;
  activeMushafId: string;
  installedMushafIds: readonly string[];
  availableManifestMushafIds: readonly string[];
  onOpenChange: (open: boolean) => void;
  onSelectRecitation: (item: RecitationItem) => void;
  onToggleFavorite: (recitationCode: string) => void;
  onSwitchMushaf: (mushafId: string) => Promise<void>;
  onOpenMushafDownloads: () => void;
  currentSurah?: number;
}

type FilterMode = "all" | "favorites" | "matching_riwayah";

const STYLE_LABELS_AR: Readonly<Record<string, string>> = {
  murattal: "مرتل",
  mujawwad: "مجود",
  muallim: "معلم",
  featured: "مميز",
  archival: "تراثي",
};

export function ReciterPickerDialog({
  open,
  recitations,
  selectedCode,
  activeMushafId,
  installedMushafIds,
  availableManifestMushafIds,
  onOpenChange,
  onSelectRecitation,
  onToggleFavorite,
  onSwitchMushaf,
  onOpenMushafDownloads,
  currentSurah = 1,
}: ReciterPickerDialogProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [filterMode, setFilterMode] = useState<FilterMode>("all");
  const [pendingPrompt, setPendingPrompt] = useState<{
    item: RecitationItem;
    compat: RiwayahCompatibilityResult;
  } | null>(null);

  const filtered = useMemo(() => {
    const raw = searchQuery.trim();
    const norm = normalizeArabicFilter(raw);
    const lower = raw.toLowerCase();

    return recitations.filter((item) => {
      if (!item.hasAyahTimings) return false;
      if (filterMode === "favorites" && !item.isFavorite) return false;
      if (filterMode === "matching_riwayah") {
        const compat = resolveRiwayahCompatibility(
          item.riwayahCode,
          activeMushafId,
          installedMushafIds,
          availableManifestMushafIds,
        );
        if (compat.action !== "already_matching") return false;
      }
      if (!raw) return true;
      return (
        (norm.length > 0 &&
          (normalizeArabicFilter(item.reciterName).includes(norm) ||
            normalizeArabicFilter(item.riwayahName).includes(norm))) ||
        item.code.toLowerCase().includes(lower)
      );
    });
  }, [
    activeMushafId,
    availableManifestMushafIds,
    filterMode,
    installedMushafIds,
    recitations,
    searchQuery,
  ]);

  const handlePick = async (item: RecitationItem) => {
    const compat = resolveRiwayahCompatibility(
      item.riwayahCode,
      activeMushafId,
      installedMushafIds,
      availableManifestMushafIds,
    );

    if (compat.action === "auto_switch" && compat.targetMushafId) {
      await onSwitchMushaf(compat.targetMushafId);
      onSelectRecitation(item);
      onOpenChange(false);
      return;
    }

    if (compat.action === "prompt_download") {
      setPendingPrompt({ item, compat });
      return;
    }

    onSelectRecitation(item);
    onOpenChange(false);
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          dir="rtl"
          className="flex h-[min(78vh,600px)] max-w-2xl flex-col gap-3 p-5"
        >
          <DialogHeader className="shrink-0">
            <DialogTitle>اختيار القارئ والتلاوة</DialogTitle>
            <DialogDescription>
              تُعرض التلاوات التي تدعم مزامنة الآيات فقط. يمكنك البحث باسم القارئ أو الرواية.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-48 flex-1">
              <SearchIcon
                aria-hidden="true"
                className="pointer-events-none absolute start-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ابحث عن قارئ أو رواية..."
                aria-label="ابحث عن قارئ أو رواية"
                className="h-8 ps-8 pe-8 text-sm"
              />
              {searchQuery && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => setSearchQuery("")}
                  aria-label="مسح البحث"
                  className="absolute end-1.5 top-1/2 -translate-y-1/2"
                >
                  <XIcon />
                </Button>
              )}
            </div>

            <div className="flex items-center gap-1">
              {(
                [
                  ["all", "الكل"],
                  ["favorites", "المفضلة"],
                  ["matching_riwayah", "نفس الرواية"],
                ] as const
              ).map(([mode, label]) => (
                <Button
                  key={mode}
                  type="button"
                  size="xs"
                  variant={filterMode === mode ? "secondary" : "ghost"}
                  onClick={() => setFilterMode(mode)}
                >
                  {label}
                </Button>
              ))}
            </div>
          </div>

          <ScrollArea className="min-h-0 flex-1 pe-2">
            {filtered.length === 0 ? (
              <Empty className="py-10">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <HeadphonesIcon />
                  </EmptyMedia>
                  <EmptyTitle>لا توجد تلاوات مطابقة</EmptyTitle>
                  <EmptyDescription>
                    جرّب تغيير عبارة البحث أو التصفية.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <div className="flex flex-col gap-2">
                {filtered.map((item) => {
                  const isSelected = item.code === selectedCode;
                  const styleLabel = item.style
                    ? (STYLE_LABELS_AR[item.style] ?? item.style)
                    : null;
                  const isChapterAvailable =
                    item.coverage.complete ||
                    item.coverage.surahs.includes(currentSurah);

                  const card = (
                    <div
                      key={item.code}
                      className={cn(
                        "flex items-center justify-between gap-3 rounded-lg border border-border bg-card/60 px-3 py-2.5",
                        isSelected && "border-primary/60 bg-primary/10",
                      )}
                    >
                      <button
                        type="button"
                        disabled={!isChapterAvailable}
                        onClick={() => {
                          if (isChapterAvailable) {
                            void handlePick(item);
                          }
                        }}
                        className="flex min-w-0 flex-1 items-center gap-3 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        {item.reciterImageUrl ? (
                          <img
                            src={item.reciterImageUrl}
                            alt=""
                            className="size-9 shrink-0 rounded-full object-cover outline outline-1 -outline-offset-1 outline-white/10"
                          />
                        ) : (
                          <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-secondary text-muted-foreground">
                            <UserRoundIcon className="size-4" />
                          </div>
                        )}

                        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[0.9375rem] font-medium text-foreground">
                              {item.reciterName}
                            </span>
                            {isSelected && (
                              <CheckIcon className="size-3.5 shrink-0 text-primary" />
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[0.75rem] text-muted-foreground">
                            <span>{item.riwayahName}</span>
                            {styleLabel && (
                              <span className="rounded bg-secondary px-1.5 py-0.5 text-[0.6875rem]">
                                {styleLabel}
                              </span>
                            )}
                            {!item.coverage.complete && (
                              <span className="rounded bg-secondary px-1.5 py-0.5 text-[0.6875rem] text-muted-foreground">
                                {`تغطية جزئية (${toArabicNumbers(item.coverage.surahs.length)} سورة)`}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>

                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        onClick={() => onToggleFavorite(item.code)}
                        aria-label={
                          item.isFavorite
                            ? `إزالة ${item.reciterName} من المفضلة`
                            : `إضافة ${item.reciterName} إلى المفضلة`
                        }
                        aria-pressed={item.isFavorite}
                      >
                        <StarIcon
                          className={cn(
                            "size-3.5",
                            item.isFavorite
                              ? "fill-bookmark-multi text-bookmark-multi"
                              : "text-muted-foreground",
                          )}
                        />
                      </Button>
                    </div>
                  );

                  return !isChapterAvailable ? (
                    <Tooltip>
                      <TooltipTrigger render={card} />
                      <TooltipContent side="top">
                        السورة الحالية غير متوفرة في تلاوة هذا القارئ
                      </TooltipContent>
                    </Tooltip>
                  ) : (
                    card
                  );
                })}
              </div>
            )}
          </ScrollArea>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={pendingPrompt !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setPendingPrompt(null);
        }}
      >
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader>
            <AlertDialogTitle>تلاوة برواية مختلفة عن المصحف الحالي</AlertDialogTitle>
            <AlertDialogDescription>
              هذه التلاوة برواية {pendingPrompt?.item.riwayahName}، ومصحفها غير
              محمّل حالياً. يمكنك تنزيل المصحف المطابق أو البقاء على المصحف الحالي
              مع مطابقة أرقام الآيات تلقائياً.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              onClick={() => {
                if (pendingPrompt) {
                  onSelectRecitation(pendingPrompt.item);
                  setPendingPrompt(null);
                  onOpenChange(false);
                }
              }}
            >
              البقاء على المصحف الحالي
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (pendingPrompt) {
                  onSelectRecitation(pendingPrompt.item);
                  setPendingPrompt(null);
                  onOpenChange(false);
                  onOpenMushafDownloads();
                }
              }}
            >
              تنزيل المصحف
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
