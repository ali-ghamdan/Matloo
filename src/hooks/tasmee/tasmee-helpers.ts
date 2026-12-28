import { isTauri } from "@tauri-apps/api/core";
import type {
  TajweedCalibration,
  TajweedHeads,
} from "@quran-lab/tajweedformer";
import { SURAHS } from "@/data/quran-metadata";
import {
  recordTasmeeEvent,
  type TasmeeEventType,
} from "@/lib/ipc";
import {
  buildWordCutWindow,
  evaluateTakeWithCalibration,
  type CalibratedFlag,
  type EvaluateTakeOptions,
  type LiveWordStatus,
  type TakeEvaluationResult,
  type WordPhonemeSpan,
  type WordTimingSpan,
} from "@/lib/tasmee-feedback";
import type { WordStatus } from "@/lib/tasmee-state-machine";
import type { NativeTasmeeSessionEndedPayload } from "@/lib/tajweedformer";
import type { TasmeeReferenceSlice } from "@/lib/tasmee-reference";
import {
  TasmeeVadGate,
  type WindowSnrSummary,
} from "@/lib/tasmee-vad";
import type {
  SerializedHeadBuffer,
  TasmeeEvalWorkerResponse,
} from "@/workers/tasmee-eval.worker";
import type {
  TasmeeFlagItem,
  TasmeeSummaryAyah,
} from "./tasmee-types";

export const EMPTY_SLICE: TasmeeReferenceSlice = {
  range: { startSurah: 1, startAyah: 1, endSurah: 1, endAyah: 1 },
  ayahs: [],
  units: [],
  words: [],
};

const NATIVE_ENDED_NOTICE_AR: Readonly<Record<string, string>> = {
  silence: "توقف الاستماع تلقائياً بسبب السكوت. اضغط استئناف لمتابعة التسميع.",
  background: "توقف الاستماع لأن التطبيق انتقل إلى الخلفية.",
  hidden: "توقف الاستماع لأن التطبيق أصبح مخفياً.",
  interrupted: "انقطع الاستماع بسبب مقاطعة من النظام أو تغيّر مسار الصوت.",
  source_end: "انتهى مصدر الصوت.",
  limit: "بلغ التسجيل الحد الأقصى للمدة.",
};

export function nativeEndedNoticeAr(payload: NativeTasmeeSessionEndedPayload): string {
  return (
    NATIVE_ENDED_NOTICE_AR[payload.reason] ??
    (payload.message
      ? `انقطع الاستماع: ${payload.message}`
      : "انقطع الاستماع بسبب خطأ.")
  );
}

export function evaluateWindowSnrFromGate(
  gate: TasmeeVadGate | null,
  startMs: number,
  endMs: number,
): WindowSnrSummary {
  return gate
    ? gate.evaluateWindowSnr(startMs, endMs)
    : {
        startMs,
        endMs,
        sampleCount: 0,
        speechFrameRatio: 0,
        meanSnrDb: 0,
        minSnrDb: 0,
        uncertain: false,
      };
}

export function tasmeeEventTypeForFlag(flag: CalibratedFlag): TasmeeEventType {
  return flag.kind === "qalqalah" ||
    flag.kind === "madd" ||
    flag.kind === "gemination"
    ? "tajweed"
    : flag.ruleClass === "vowel_sub" ||
        flag.ruleClass === "vowel_del" ||
        flag.ruleClass === "vowel_ins" ||
        flag.ruleClass === "short_to_long" ||
        flag.ruleClass === "long_to_short"
      ? "tashkeel"
      : "wrong_word";
}

export async function persistCalibratedFlag(
  sessionId: number | null,
  flag: CalibratedFlag,
  pageNumber: number | null,
  extras?: {
    readonly isUncertain?: boolean;
    readonly snrDb?: number;
    readonly eventType?: string;
    readonly expectedText?: string | null;
    readonly predictedText?: string | null;
  },
): Promise<TasmeeFlagItem> {
  let eventId: number | null = null;
  const eventType = (extras?.eventType ??
    tasmeeEventTypeForFlag(flag)) as TasmeeEventType;
  if (isTauri() && sessionId !== null) {
    try {
      const recorded = await recordTasmeeEvent({
        sessionId,
        wordKey: flag.wordKey,
        surah: flag.surah,
        ayah: flag.ayah,
        wordIndex: flag.wordNumber,
        pageNumber,
        eventType,
        severity: flag.severity,
        tajweedRule: flag.ruleClass,
        expectedText: extras?.expectedText ?? null,
        predictedText: extras?.predictedText ?? null,
        confidence: flag.score,
        isUncertain: extras?.isUncertain ?? false,
        snrDb: extras?.snrDb ?? null,
      });
      eventId = recorded.id;
    } catch {
      eventId = null;
    }
  }

  return buildTasmeeFlagItem(flag, eventId, { ...extras, eventType });
}

export function buildTasmeeFlagItem(
  flag: CalibratedFlag,
  eventId: number | null,
  extras?: {
    readonly isUncertain?: boolean;
    readonly snrDb?: number | null;
    readonly eventType?: string;
    readonly expectedText?: string | null;
    readonly predictedText?: string | null;
  },
): TasmeeFlagItem {
  return {
    eventId,
    wordKey: flag.wordKey,
    surah: flag.surah,
    ayah: flag.ayah,
    wordNumber: flag.wordNumber,
    ruleClass: flag.ruleClass,
    severity: flag.severity,
    status: flag.status,
    score: flag.score,
    threshold: flag.threshold,
    expectedUnits: flag.expectedUnits,
    predictedUnits: flag.predictedUnits,
    eventType: extras?.eventType,
    ruleDetails: flag.ruleDetails,
    expectedText: extras?.expectedText ?? null,
    predictedText: extras?.predictedText ?? null,
    siteConsonantOffset: flag.siteConsonantOffset,
    startMs: flag.startMs,
    endMs: flag.endMs,
    ...(flag.startMs !== undefined && flag.endMs !== undefined
      ? buildWordCutWindow(flag.startMs, flag.endMs)
      : {}),
    isUncertain: extras?.isUncertain,
    snrDb: extras?.snrDb ?? undefined,
  };
}

export function trimSummaryAyahsToRecited(
  ayahs: readonly TasmeeSummaryAyah[],
): TasmeeSummaryAyah[] {
  let lastRecitedAyahIndex = -1;
  for (let i = ayahs.length - 1; i >= 0; i -= 1) {
    const hasRecitedWord = ayahs[i].words.some((word) =>
      word.fullStatus !== undefined
        ? word.fullStatus !== "hidden"
        : word.status !== "unrecited",
    );
    if (hasRecitedWord) {
      lastRecitedAyahIndex = i;
      break;
    }
  }
  return lastRecitedAyahIndex >= 0
    ? ayahs.slice(0, lastRecitedAyahIndex + 1)
    : [];
}

export function buildSummaryAyahs(
  slice: TasmeeReferenceSlice | null,
  uthmanicWords: ReadonlyMap<string, string>,
  ayahPages: ReadonlyMap<string, number>,
  wordStatuses: Readonly<Record<string, LiveWordStatus>>,
  wordTimings: Readonly<Record<string, WordTimingSpan>>,
  wordFullStatuses?: Readonly<Record<string, WordStatus>>,
  wordPhonemeSpans?: Readonly<Record<string, readonly WordPhonemeSpan[]>>,
): TasmeeSummaryAyah[] {
  if (!slice) {
    return [];
  }
  const byAyah = new Map<string, TasmeeSummaryAyah>();
  for (const word of slice.words) {
    const ayahKey = `${word.surah}:${word.ayah}`;
    let entry = byAyah.get(ayahKey);
    if (!entry) {
      const surahMeta = SURAHS[word.surah - 1];
      entry = {
        surah: word.surah,
        ayah: word.ayah,
        page: ayahPages.get(ayahKey) ?? surahMeta?.startPage ?? 1,
        words: [],
      };
      byAyah.set(ayahKey, entry);
    }
    const timing = wordTimings[word.wordKey];
    const phonemes = wordPhonemeSpans?.[word.wordKey];
    const fullStatus = wordFullStatuses?.[word.wordKey];
    (entry.words as TasmeeSummaryAyah["words"][number][]).push({
      wordKey: word.wordKey,
      wordNumber: word.wordNumber,
      textUthmani: uthmanicWords.get(word.wordKey) ?? "",
      expectedTokenIds: word.tokenIds,
      status: fullStatus
        ? fullStatus === "hidden"
          ? "unrecited"
          : fullStatus === "located"
            ? "located"
            : fullStatus === "peeked"
              ? "peeked"
              : fullStatus === "skipped"
                ? "skipped"
                : fullStatus === "error"
                  ? "error"
                  : fullStatus === "warning"
                    ? "warning"
                    : "correct"
        : (wordStatuses[word.wordKey] ?? "unrecited"),
      fullStatus,
      startMs: timing?.startMs,
      endMs: timing?.endMs,
      cutStartMs: timing?.cutStartMs,
      cutEndMs: timing?.cutEndMs,
      ...(phonemes && phonemes.length > 0
        ? { phonemes: phonemes.map((s) => ({ tokenId: s.tokenId, startMs: s.startMs, endMs: s.endMs })) }
        : {}),
    });
  }
  for (const entry of byAyah.values()) {
    let minStart: number | undefined;
    let maxEnd: number | undefined;
    const consider = (s?: number, e?: number) => {
      if (s !== undefined) minStart = minStart === undefined ? s : Math.min(minStart, s);
      if (e !== undefined) maxEnd = maxEnd === undefined ? e : Math.max(maxEnd, e);
    };
    for (const w of entry.words) {
      consider(w.startMs, w.endMs);
      for (const p of w.phonemes ?? []) consider(p.startMs, p.endMs);
    }
    if (minStart !== undefined && maxEnd !== undefined) {
      (entry as { startMs?: number }).startMs = minStart;
      (entry as { endMs?: number }).endMs = maxEnd;
    }
  }
  return Array.from(byAyah.values());
}

let nextEvalWorkerReqId = 1;

export async function evaluateTakeOffThread(
  heads: TajweedHeads,
  calibration: TajweedCalibration | null,
  evalSlice: TasmeeReferenceSlice,
  options: EvaluateTakeOptions,
): Promise<TakeEvaluationResult> {
  if (typeof Worker === "undefined") {
    return evaluateTakeWithCalibration(heads, calibration, evalSlice, options);
  }

  const serializedHeads: SerializedHeadBuffer[] = [];
  const transferables: ArrayBuffer[] = [];
  for (const name of heads.names) {
    const h = heads.get(name);
    if (!h || !(h.values instanceof Float32Array)) {
      continue;
    }
    const copy = new Float32Array(h.values);
    serializedHeads.push({
      name,
      frames: h.frames,
      classes: h.classes,
      frameMs: h.frameMs,
      values: copy,
    });
    transferables.push(copy.buffer);
  }

  return new Promise<TakeEvaluationResult>((resolve) => {
    const reqId = nextEvalWorkerReqId;
    nextEvalWorkerReqId += 1;
    const worker = new Worker(
      new URL("../../workers/tasmee-eval.worker.ts", import.meta.url),
      { type: "module" },
    );
    const cleanup = () => {
      worker.terminate();
    };
    worker.onmessage = (event: MessageEvent<TasmeeEvalWorkerResponse>) => {
      if (event.data.id !== reqId) {
        return;
      }
      cleanup();
      if (event.data.result) {
        resolve(event.data.result);
      } else {
        resolve(
          evaluateTakeWithCalibration(heads, calibration, evalSlice, options),
        );
      }
    };
    worker.onerror = () => {
      cleanup();
      resolve(
        evaluateTakeWithCalibration(heads, calibration, evalSlice, options),
      );
    };
    worker.postMessage(
      {
        id: reqId,
        heads: serializedHeads,
        calibrationJson: (calibration?.json as Record<string, unknown>) ?? null,
        slice: evalSlice,
        options,
      },
      transferables,
    );
  });
}

export async function bytesToBase64Async(
  bytes: Uint8Array,
  mimeType: string,
): Promise<string> {
  if (typeof FileReader !== "undefined") {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === "string" ? reader.result : "";
        const commaIdx = result.indexOf(",");
        resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
      };
      reader.onerror = () =>
        reject(reader.error ?? new Error("FileReader encoding failed"));
      reader.readAsDataURL(
        new Blob([new Uint8Array(bytes)], { type: mimeType }),
      );
    });
  }

  const CHUNK_SIZE = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const chunk = bytes.subarray(i, i + CHUNK_SIZE);
    binary += String.fromCharCode(...chunk);
    if (i > 0 && (i / CHUNK_SIZE) % 8 === 0) {
      await new Promise<void>((r) => setTimeout(r, 0));
    }
  }
  return btoa(binary);
}
