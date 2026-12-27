import { useEffect, useMemo, useState } from "react";
import { DownloadIcon, EyeIcon, MicIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SURAHS } from "@/data/quran-metadata";
import type { TasmeeStartConfig } from "@/hooks/useTasmeeSession";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import { loadTasmeeAudioSettings, saveTasmeeNoiseSuppression } from "@/lib/tasmee-audio-settings";
import { getRiwayahSurahAyahCount } from "@/lib/qiraat-map";
import { getFirstAyahOnPage } from "@/lib/quran-search";
import { cn } from "@/lib/utils";

export interface MobileTasmeeStartSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  activeMushafId?: string;
  currentPage: number;
  isModelReady: boolean;
  onOpenModelDialog: () => void;
  onStartSession: (config: TasmeeStartConfig) => void;
  onStartSilentPeek?: () => void;
}

type StartMode = "free" | "range";

function getSurahAyahCount(mushafId: string, surahNumber: number): number {
  return (
    getRiwayahSurahAyahCount(mushafId, surahNumber) ??
    SURAHS.find((s) => s.number === surahNumber)?.ayahCount ??
    1
  );
}

function clampInt(raw: string, min: number, max: number, fallback: number): number {
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, parsed));
}

export function MobileTasmeeStartSheet({
  open,
  onOpenChange,
  activeMushafId = "hafs",
  currentPage,
  isModelReady,
  onOpenModelDialog,
  onStartSession,
  onStartSilentPeek,
}: MobileTasmeeStartSheetProps) {
  const [startMode, setStartMode] = useState<StartMode>("free");
  const [noiseSuppression, setNoiseSuppression] = useState<boolean>(
    () => loadTasmeeAudioSettings().noiseSuppression,
  );
  const [startSurah, setStartSurah] = useState<number>(1);
  const [startAyah, setStartAyah] = useState<number>(1);
  const [endSurah, setEndSurah] = useState<number>(1);
  const [endAyah, setEndAyah] = useState<number>(7);

  useEffect(() => {
    if (!open) {
      return;
    }
    let cancelled = false;
    void getFirstAyahOnPage(currentPage)
      .then((first) => {
        if (cancelled) {
          return;
        }
        const surahMeta =
          SURAHS.find((s) => s.number === (first?.surah ?? 1)) ?? SURAHS[0];
        setStartSurah(surahMeta.number);
        setStartAyah(first?.ayah ?? 1);
        setEndSurah(surahMeta.number);
        setEndAyah(getSurahAyahCount(activeMushafId, surahMeta.number));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeMushafId, currentPage, open]);

  const startSurahMeta = useMemo(
    () => SURAHS.find((s) => s.number === startSurah) ?? SURAHS[0],
    [startSurah],
  );
  const endSurahMeta = useMemo(
    () => SURAHS.find((s) => s.number === endSurah) ?? SURAHS[0],
    [endSurah],
  );

  const handleStart = () => {
    if (!isModelReady) {
      onOpenChange(false);
      onOpenModelDialog();
      return;
    }

    if (startMode === "free") {
      onStartSession({
        mode: "strict_hide",
        maskStyle: "hide",
        rangeType: "page_range",
        startPage: currentPage,
        endPage: null,
        startSurah,
        startAyah,
        endSurah,
        endAyah: getSurahAyahCount(activeMushafId, startSurahMeta.number),
        sensitivity: "strict",
        holdOnMistake: true,
        detectTajweed: false,
        includeUnverifiedChecks: false,
        soundEnabled: true,
        noiseSuppression,
        freeRecitation: true,
      });
      onOpenChange(false);
      return;
    }

    const safeStartSurah = startSurahMeta.number;
    const safeStartAyah = Math.max(
      1,
      Math.min(startAyah, getSurahAyahCount(activeMushafId, startSurahMeta.number)),
    );
    const safeEndSurah = Math.max(safeStartSurah, endSurahMeta.number);
    const resolvedEndMeta = SURAHS.find((s) => s.number === safeEndSurah) ?? endSurahMeta;
    const minEndAyah = safeEndSurah === safeStartSurah ? safeStartAyah : 1;
    const safeEndAyah = Math.max(
      minEndAyah,
      Math.min(endAyah, getSurahAyahCount(activeMushafId, resolvedEndMeta.number)),
    );

    onStartSession({
      mode: "strict_hide",
      maskStyle: "hide",
      rangeType: "ayah_range",
      startPage: currentPage,
      endPage: null,
      startSurah: safeStartSurah,
      startAyah: safeStartAyah,
      endSurah: safeEndSurah,
      endAyah: safeEndAyah,
      sensitivity: "strict",
      holdOnMistake: true,
      detectTajweed: false,
      includeUnverifiedChecks: false,
      soundEnabled: true,
      noiseSuppression,
      freeRecitation: false,
    });
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        dir="rtl"
        showCloseButton={false}
        placement="bottom"
        className="gap-4 px-4 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))]"
      >
        <div className="flex items-center justify-between gap-2">
          <DialogTitle className="text-base font-semibold">بدء التسميع</DialogTitle>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => onOpenChange(false)}
            aria-label="إغلاق نافذة التسميع"
            className="size-10 shrink-0 text-muted-foreground"
          >
            <XIcon aria-hidden="true" className="size-5" />
          </Button>
        </div>

        <div role="group" aria-label="وضع البدء" className="grid grid-cols-2 gap-2">
          <button
            type="button"
            aria-pressed={startMode === "free"}
            onClick={() => setStartMode("free")}
            className={cn(
              "flex min-h-14 flex-col items-start justify-center gap-0.5 rounded-xl border px-3 py-2 text-start transition-colors",
              startMode === "free"
                ? "border-primary bg-primary/15 text-foreground"
                : "border-border bg-background/60 text-muted-foreground",
            )}
          >
            <span className="text-sm font-semibold">تسميع حر</span>
            <span className="text-xs opacity-80">تحديد البداية تلقائياً</span>
          </button>

          <button
            type="button"
            aria-pressed={startMode === "range"}
            onClick={() => setStartMode("range")}
            className={cn(
              "flex min-h-14 flex-col items-start justify-center gap-0.5 rounded-xl border px-3 py-2 text-start transition-colors",
              startMode === "range"
                ? "border-primary bg-primary/15 text-foreground"
                : "border-border bg-background/60 text-muted-foreground",
            )}
          >
            <span className="text-sm font-semibold">نطاق محدد</span>
            <span className="text-xs opacity-80">اختيار من سورة وآية</span>
          </button>
        </div>

        {startMode === "range" && (
          <div className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-background/40 p-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="mobile-tasmee-start-surah" className="text-xs text-muted-foreground">
                من سورة
              </Label>
              <select
                id="mobile-tasmee-start-surah"
                value={startSurah}
                onChange={(event) => {
                  const next = Number(event.target.value);
                  setStartSurah(next);
                  setStartAyah(1);
                  if (endSurah < next) {
                    setEndSurah(next);
                    setEndAyah(getSurahAyahCount(activeMushafId, next));
                  }
                }}
                className="h-10 rounded-lg border border-input bg-background px-2 text-base sm:text-sm text-foreground"
              >
                {SURAHS.map((s) => (
                  <option key={s.number} value={s.number}>
                    {toArabicNumbers(s.number)}. {s.nameAr}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="mobile-tasmee-start-ayah" className="text-xs text-muted-foreground">
                من آية
              </Label>
              <Input
                id="mobile-tasmee-start-ayah"
                type="number"
                min={1}
                max={getSurahAyahCount(activeMushafId, startSurahMeta.number)}
                value={startAyah}
                onChange={(event) =>
                  setStartAyah(
                    clampInt(
                      event.target.value,
                      1,
                      getSurahAyahCount(activeMushafId, startSurahMeta.number),
                      1,
                    ),
                  )
                }
                className="h-10 tabular-nums text-base sm:text-sm"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="mobile-tasmee-end-surah" className="text-xs text-muted-foreground">
                إلى سورة
              </Label>
              <select
                id="mobile-tasmee-end-surah"
                value={endSurah}
                onChange={(event) => {
                  const next = Number(event.target.value);
                  setEndSurah(next);
                  setEndAyah(getSurahAyahCount(activeMushafId, next));
                }}
                className="h-10 rounded-lg border border-input bg-background px-2 text-base sm:text-sm text-foreground"
              >
                {SURAHS.filter((s) => s.number >= startSurah).map((s) => (
                  <option key={s.number} value={s.number}>
                    {toArabicNumbers(s.number)}. {s.nameAr}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="mobile-tasmee-end-ayah" className="text-xs text-muted-foreground">
                إلى آية
              </Label>
              <Input
                id="mobile-tasmee-end-ayah"
                type="number"
                min={endSurah === startSurah ? startAyah : 1}
                max={getSurahAyahCount(activeMushafId, endSurahMeta.number)}
                value={endAyah}
                onChange={(event) =>
                  setEndAyah(
                    clampInt(
                      event.target.value,
                      endSurah === startSurah ? startAyah : 1,
                      getSurahAyahCount(activeMushafId, endSurahMeta.number),
                      getSurahAyahCount(activeMushafId, endSurahMeta.number),
                    ),
                  )
                }
                className="h-10 tabular-nums text-base sm:text-sm"
              />
            </div>
          </div>
        )}

        <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-border bg-background/40 px-3 py-2.5 text-start text-sm">
          <span className="flex flex-col gap-0.5">
            <span>تقليل الضجيج المحيط</span>
            <span className="text-xs text-muted-foreground">
              فعّله فقط في البيئة الصاخبة؛ قد يخفّض وضوح بعض الحروف.
            </span>
          </span>
          <input
            type="checkbox"
            checked={noiseSuppression}
            onChange={(e) => {
              const checked = e.target.checked;
              setNoiseSuppression(checked);
              saveTasmeeNoiseSuppression(checked);
            }}
            className="size-5 shrink-0 accent-primary"
          />
        </label>

        <Button
          type="button"
          variant="outline"
          onClick={() => {
            onOpenChange(false);
            onStartSilentPeek?.();
          }}
          className="h-11 w-full gap-2 text-sm"
        >
          <EyeIcon aria-hidden="true" className="size-4" />
          <span>مراجعة صامتة (بدون ميكروفون)</span>
        </Button>

        <Button
          type="button"
          onClick={handleStart}
          className="h-12 w-full gap-2 text-sm font-semibold"
        >
          {isModelReady ? (
            <>
              <MicIcon aria-hidden="true" className="size-4" />
              <span>{startMode === "free" ? "ابدأ التسميع الحر" : "ابدأ التسميع"}</span>
            </>
          ) : (
            <>
              <DownloadIcon aria-hidden="true" className="size-4" />
              <span>تحميل نموذج التسميع أولاً</span>
            </>
          )}
        </Button>

        <p className="text-center text-xs text-muted-foreground">
          تلميح: اضغط مطولاً على زر التسميع في الشريط السفلي للبدء الحر فوراً.
        </p>
      </DialogContent>
    </Dialog>
  );
}
