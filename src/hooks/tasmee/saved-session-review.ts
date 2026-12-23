import { getTasmeeSessionReview } from "@/lib/ipc";
import { getAyahTexts } from "@/lib/quran-search";
import { phonemeIdsToArabic } from "@/lib/tasmee-phoneme-arabic";
import { getAccuracyWeightsForMode } from "@/lib/tasmee-state-machine";
import type {
  TasmeeFlagItem,
  TasmeeSessionSummary,
} from "./tasmee-types";

export async function loadSavedTasmeeSessionSummary(
  sessionId: number,
): Promise<TasmeeSessionSummary> {
  const review = await getTasmeeSessionReview(sessionId);
  let parsed: TasmeeSessionSummary | null = null;
  if (review.summaryJson) {
    try {
      parsed = JSON.parse(review.summaryJson) as TasmeeSessionSummary;
    } catch {
      parsed = null;
    }
  }

  let audioUrl: string | null = null;
  if (review.audioBase64) {
    const binary = atob(review.audioBase64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const blob = new Blob([bytes], {
      type: review.audioMimeType ?? "audio/webm",
    });
    audioUrl = URL.createObjectURL(blob);
  }

  const fallbackSummary: TasmeeSessionSummary = {
    mode: review.session.mode,
    selfCorrectedWeight: getAccuracyWeightsForMode(review.session.mode).self_corrected,
    sessionId: review.session.id,
    wordsRecited: review.session.wordsRecited,
    totalWords: review.session.wordsRecited,
    mistakesCount: review.session.mistakesCount,
    peeksCount: review.session.peeksCount,
    selfCorrectedCount: review.session.selfCorrectedCount,
    skippedCount: review.session.skippedCount,
    accuracyPercent: review.session.accuracyPercent ?? undefined,
    flags: [],
    ayahs: [],
  };

  const baseSummary = parsed ?? fallbackSummary;
  let hydratedAyahs = baseSummary.ayahs;
  if (baseSummary.ayahs.length > 0) {
    try {
      const rows = await getAyahTexts(
        baseSummary.ayahs.map((a) => ({ surah: a.surah, ayah: a.ayah })),
      );
      const pageByAyah = new Map(
        rows.map((r) => [`${r.surah}:${r.ayah}`, r.page]),
      );
      hydratedAyahs = baseSummary.ayahs.map((a) => ({
        ...a,
        page: pageByAyah.get(`${a.surah}:${a.ayah}`) ?? a.page,
      }));
    } catch {
      // Keep stored page numbers if lookup fails.
    }
  }

  const textByWordKey = new Map<string, string>();
  for (const a of hydratedAyahs) {
    for (const w of a.words) {
      if (w.textUthmani) {
        textByWordKey.set(w.wordKey, w.textUthmani);
      }
    }
  }
  const reviewEvents = review.events ?? [];
  const dismissedEventIds = new Set(
    reviewEvents.filter((e) => e.dismissed).map((e) => e.id),
  );
  const eventById = new Map(reviewEvents.map((e) => [e.id, e]));
  const hydratedFlags: TasmeeFlagItem[] = baseSummary.flags.flatMap(
    (flag) => {
      if (flag.eventId !== null && dismissedEventIds.has(flag.eventId)) {
        return [];
      }
      const event =
        (flag.eventId !== null ? eventById.get(flag.eventId) : undefined) ??
        reviewEvents.find(
          (e) => e.wordKey === flag.wordKey && e.tajweedRule === flag.ruleClass,
        );
      const expectedText =
        flag.expectedText || event?.expectedText || textByWordKey.get(flag.wordKey) || null;
      const predictedText =
        flag.predictedText ||
        event?.predictedText ||
        (flag.predictedUnits && flag.predictedUnits.length > 0
          ? phonemeIdsToArabic(flag.predictedUnits) || null
          : null);
      const eventType =
        flag.eventType ??
        event?.eventType ??
        (flag.ruleClass === "skipped" ? "skipped_word" : undefined);
      const isUncertain = flag.isUncertain ?? (event?.isUncertain || undefined);
      const snrDb = flag.snrDb ?? event?.snrDb ?? undefined;
      if (
        expectedText === flag.expectedText &&
        predictedText === flag.predictedText &&
        eventType === flag.eventType &&
        isUncertain === flag.isUncertain &&
        snrDb === flag.snrDb
      ) {
        return [flag];
      }
      return [{ ...flag, expectedText, predictedText, eventType, isUncertain, snrDb }];
    },
  );

  const finalSummary: TasmeeSessionSummary = {
    ...baseSummary,
    flags: hydratedFlags,
    mode: baseSummary.mode ?? review.session.mode,
    selfCorrectedWeight:
      baseSummary.selfCorrectedWeight ??
      getAccuracyWeightsForMode(baseSummary.mode ?? review.session.mode).self_corrected,
    sessionId: review.session.id,
    audioUrl,
    audioMimeType: review.audioMimeType,
    ayahs: hydratedAyahs,
  };
  return finalSummary;
}
