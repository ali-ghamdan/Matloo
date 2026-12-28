import type {
  TajweedCalibration,
  TajweedChunk,
  TajweedHead,
  TajweedHeads,
} from "@quran-lab/tajweedformer";
import {
  CtcSpliceScorer,
  alignTimingViterbi,
  prepareInter1LogProbs,
  toDoubleMatrix,
} from "./tasmee-ctc.ts";
import {
  TOKEN_BLANK,
  TOKEN_CONSONANT_MAX,
  TOKEN_CONSONANT_MIN,
  TOKEN_IKHFA_NASAL,
  TOKEN_LONG_VOWEL_MAX,
  TOKEN_LONG_VOWEL_MIN,
  TOKEN_SHORT_VOWEL_MAX,
  TOKEN_SHORT_VOWEL_MIN,
  TOKEN_WORD_BAR,
  type ReferenceUnit,
  type ReferenceWord,
  type TasmeeReferenceSlice,
} from "./tasmee-reference.ts";
import {
  SpeakingRateTracker,
  evaluateRelativeDuration,
  type SpeakingRateSnapshot,
} from "./tasmee-speaking-rate.ts";
import type { WindowSnrSummary } from "./tasmee-vad.ts";

export type CalibrationPreset =
  | "strict"
  | "balanced"
  | "sensitive"
  | "very_sensitive";

export type WordReadoutPreset = "strict" | "general" | "beginner";

// The calibrated engine requires these five whole-take heads. Do not request
// unmeasured attribute heads as an alternative feedback path.
export const CORE_TAJWEED_HEADS: readonly string[] = [
  "log_probs",
  "inter1_log_probs",
  "timing_log_probs",
  "attr_qalqalah",
  "gem",
];

// Both modes use the same documented inputs; optional checks are gated by
// the loaded model calibration, not by adding unmeasured heads.
export const ALL_TAJWEED_HEADS = CORE_TAJWEED_HEADS;

export function resolveRequestedHeads(detectTajweed: boolean): readonly string[] {
  void detectTajweed;
  return CORE_TAJWEED_HEADS;
}

export type CalibrationStatus = "validated" | "experimental" | "unverified" | "off";

export type SiteErrorClass =
  | "vowel_sub"
  | "vowel_del"
  | "vowel_ins"
  | "short_to_long"
  | "long_to_short"
  | "cons_sub"
  | "cons_del";

export interface SiteAlternative {
  readonly replacement: readonly number[];
  readonly errorClass: SiteErrorClass;
}

export interface CalibratedFlagDetails {
  readonly referenceUnitIndex?: number;
  readonly expectedCounts?: readonly number[];
  readonly observedCount?: number;
  readonly durationRatio?: number;
  readonly heldProbability?: number;
}

export interface CalibratedFlag {
  readonly kind: "site" | "qalqalah" | "word" | "madd" | "gemination";
  readonly wordKey: string;
  readonly surah: number;
  readonly ayah: number;
  readonly wordNumber: number;
  readonly rangeWordIndex: number;
  readonly ruleClass: string;
  readonly status: CalibrationStatus;
  readonly score: number;
  readonly threshold: number;
  readonly severity: "red" | "amber";
  readonly expectedUnits: readonly number[];
  readonly predictedUnits: readonly number[];
  readonly siteConsonantOffset?: number;
  readonly startMs?: number;
  readonly endMs?: number;
  readonly isUncertain?: boolean;
  readonly snrDb?: number;
  readonly ruleDetails?: CalibratedFlagDetails;
}

export interface EvaluateTakeOptions {
  /** Defaults to `"strict"` per Quran Lab feedback engine spec. */
  readonly preset?: CalibrationPreset;
  /** Defaults to `"strict"` when the optional `word` block is present. */
  readonly wordPreset?: WordReadoutPreset;
  /** Context name the take ran in (e.g. `"c16_l64"`). */
  readonly contextName: string;
  /** Opt-in checks for `experimental` or `unverified` classes (e.g. `["qalqalah"]`). */
  readonly enabledOptInChecks?: readonly string[];
  /** Time-indexed SNR summaries from the take for post-take uncertainty tagging. */
  readonly snrWindows?: readonly WindowSnrSummary[];
  /** Optional live word timing spans used when `timing_log_probs` is unavailable. */
  readonly wordTimings?: Readonly<Record<string, WordTimingSpan>>;
  /** Enable detailed engine traces for conformance tests and diagnostics only. */
  readonly includeEngineTrace?: boolean;
}

export interface TakeHeadDiagnostics {
  readonly headsPresent: readonly string[];
  readonly meanConfidence?: number;
  readonly meanBoundaryConfidence?: number;
  readonly meanTimingConfidence?: number;
}

export interface WordPhonemeSpan {
  readonly tokenId: number;
  readonly startMs: number;
  readonly endMs: number;
}

export interface SiteAlternativeTrace {
  readonly alternative: readonly number[];
  readonly llrLogProbs: number;
  readonly llrInter1: number;
  readonly fused: number;
}

export interface SiteFlagTrace {
  readonly classes: readonly string[];
  readonly siteClass: string | null;
}

export interface MaddTraceItem {
  readonly i: number;
  readonly maddClass: string;
  readonly scoring: readonly number[];
  readonly aaredAtStop: boolean;
  readonly ratio: number | null;
  readonly count: Readonly<Record<"strict" | "balanced", number | null>>;
  readonly flagged: Readonly<Record<"strict" | "balanced", boolean>>;
}

export interface AttributeTraceItem {
  readonly i: number;
  readonly probability: number;
  readonly flagged: Readonly<Record<"strict" | "balanced", boolean>>;
}

export interface TakeEngineTrace {
  readonly path: readonly number[];
  readonly pathWord: readonly number[];
  readonly sites: readonly {
    readonly i: number;
    readonly window: readonly number[];
    readonly word: number;
    readonly classes: Readonly<Record<string, SiteAlternativeTrace>>;
    readonly flagged: Readonly<Record<CalibrationPreset, SiteFlagTrace>>;
  }[];
  readonly spans: readonly {
    readonly i: number;
    readonly startFrame: number;
    readonly endFrame: number;
  }[];
  readonly madd: {
    readonly shortVowelMedianFrames: number | null;
    readonly items: readonly MaddTraceItem[];
  };
  readonly qalqalah: readonly AttributeTraceItem[];
  readonly gemination: readonly AttributeTraceItem[];
}

export interface TakeEvaluationResult {
  readonly headDiagnostics?: TakeHeadDiagnostics;
  readonly engineTrace?: TakeEngineTrace;
  readonly evaluated: boolean;
  readonly preset: CalibrationPreset;
  readonly contextName: string;
  readonly flags: readonly CalibratedFlag[];
  readonly checkedCountByRule: Readonly<Record<string, number>>;
  readonly flaggedCountByRule: Readonly<Record<string, number>>;
  readonly wordPhonemeSpans: Readonly<Record<string, readonly WordPhonemeSpan[]>>;
  readonly speakingRate: SpeakingRateSnapshot;
}

export interface StreamTrackerOptions {
  /** Pause cursor advancement when a decoded word strongly mismatches expected tokens. */
  readonly holdOnMistake?: boolean;
  /** Max words to look backward within the active ayah for self-corrections (default 3). */
  readonly selfCorrectionLookback?: number;
}

export type LiveWordStatus = "located" | "peeked" | "correct" | "warning" | "error";

export interface WordTimingSpan {
  readonly startMs: number;
  readonly endMs: number;
  readonly cutStartMs?: number;
  readonly cutEndMs?: number;
}

export const WORD_REPLAY_CUT_BEFORE_MS = 120;
export const WORD_REPLAY_CUT_AFTER_MS = 220;

export interface WordCutWindow {
  readonly cutStartMs: number;
  readonly cutEndMs: number;
}

export function buildWordCutWindow(
  startMs: number,
  endMs: number,
  maxMs?: number,
): WordCutWindow {
  const normalizedStart = Math.min(startMs, endMs);
  const normalizedEnd = Math.max(startMs, endMs);
  const cutStartMs = Math.max(0, normalizedStart - WORD_REPLAY_CUT_BEFORE_MS);
  let cutEndMs = normalizedEnd + WORD_REPLAY_CUT_AFTER_MS;
  if (maxMs !== undefined && Number.isFinite(maxMs)) {
    cutEndMs = Math.max(cutStartMs, Math.min(cutEndMs, maxMs));
  }
  return { cutStartMs, cutEndMs };
}

export interface LiveRecitationEvent {
  readonly seq: number;
  readonly kind: "position_matched" | "alignment_wait" | "position_advanced" | "lookahead_skip" | "backtrack_resync" | "peek";
  readonly wordKey: string;
  readonly attempt: number;
  readonly ruleClass?: string;
  readonly heardTokenIds?: readonly number[];
  readonly startMs?: number;
  readonly endMs?: number;
}

export interface ActivePhonemePosition {
  readonly wordKey: string;
  readonly tokenIndexInWord: number;
  readonly tokenId: number;
}

export interface StreamCursorSnapshot {
  /** 0-based index into `slice.words` of the next word expected (`slice.words.length` when complete). */
  readonly cursorWordIndex: number;
  /** Canonical `"surah:ayah:word"` key of the active expected word, or `null` if complete. */
  readonly activeWordKey: string | null;
  readonly activePhoneme: ActivePhonemePosition | null;
  /** Word keys confirmed recited so far. */
  readonly revealedWordKeys: readonly string[];
  /** Word key currently showing a tentative amber mismatch while reciting. */
  readonly pendingWarningWordKey: string | null;
  /** Words cleared after the reciter repeated/self-corrected. */
  readonly selfCorrectedWordKeys: readonly string[];
  readonly isComplete: boolean;
  readonly wordStatuses: Readonly<Record<string, LiveWordStatus>>;
  readonly wordTimings: Readonly<Record<string, WordTimingSpan>>;
  readonly attemptsOnCurrentWord: number;
  readonly trailingHeardPhonemes: readonly number[];
  readonly lastEvent: LiveRecitationEvent | null;
}

/** Qalqalah letters in TajweedFormer's 38-token vocabulary (ids 3, 6, 9, 17, 22). */
const QALQALAH_TOKEN_IDS = new Set<number>([3, 6, 9, 17, 22]);

function isConsonant(id: number): boolean {
  return id >= TOKEN_CONSONANT_MIN && id <= TOKEN_CONSONANT_MAX;
}

function isConsonantOrIkhfa(id: number): boolean {
  return id >= TOKEN_CONSONANT_MIN && id <= TOKEN_IKHFA_NASAL;
}

function isShortVowel(id: number): boolean {
  return id >= TOKEN_SHORT_VOWEL_MIN && id <= TOKEN_SHORT_VOWEL_MAX;
}

function isLongVowel(id: number): boolean {
  return id >= TOKEN_LONG_VOWEL_MIN && id <= TOKEN_LONG_VOWEL_MAX;
}

function isVowel(id: number): boolean {
  return isShortVowel(id) || isLongVowel(id);
}

function classifySubstitution(orig: number, next: number): SiteErrorClass {
  if (isShortVowel(orig) && isLongVowel(next) && next - orig === 3) {
    return "short_to_long";
  }
  if (isLongVowel(orig) && isShortVowel(next) && orig - next === 3) {
    return "long_to_short";
  }
  if (isVowel(orig) && isVowel(next)) {
    return "vowel_sub";
  }
  return "cons_sub";
}

function classifyDeletion(orig: number): SiteErrorClass {
  return isVowel(orig) ? "vowel_del" : "cons_del";
}

/**
 * Step 5: Generates every single-unit alternative over `windowUnits` in the
 * exact deterministic tie-breaking order specified by Quran Lab.
 */
export function generateWindowAlternatives(
  windowUnits: readonly number[],
  allowEmpty = true,
): SiteAlternative[] {
  const alternatives: SiteAlternative[] = [];

  for (let pos = 0; pos < windowUnits.length; pos += 1) {
    const orig = windowUnits[pos];

    if (isConsonantOrIkhfa(orig)) {
      for (let id = TOKEN_CONSONANT_MIN; id <= TOKEN_IKHFA_NASAL; id += 1) {
        if (id === orig) continue;
        const next = windowUnits.slice();
        next[pos] = id;
        alternatives.push({
          replacement: next,
          errorClass: classifySubstitution(orig, id),
        });
      }
    } else if (isVowel(orig)) {
      for (let id = TOKEN_SHORT_VOWEL_MIN; id <= TOKEN_LONG_VOWEL_MAX; id += 1) {
        if (id === orig) continue;
        const next = windowUnits.slice();
        next[pos] = id;
        alternatives.push({
          replacement: next,
          errorClass: classifySubstitution(orig, id),
        });
      }
    }

    if (allowEmpty || windowUnits.length > 1) {
      const next = windowUnits.slice(0, pos).concat(windowUnits.slice(pos + 1));
      alternatives.push({
        replacement: next,
        errorClass: classifyDeletion(orig),
      });
    }

    const nextInWindow = pos + 1 < windowUnits.length ? windowUnits[pos + 1] : null;
    if (isConsonantOrIkhfa(orig) && (nextInWindow === null || !isVowel(nextInWindow))) {
      for (let v = TOKEN_SHORT_VOWEL_MIN; v <= TOKEN_LONG_VOWEL_MAX; v += 1) {
        const next = windowUnits
          .slice(0, pos + 1)
          .concat([v], windowUnits.slice(pos + 1));
        alternatives.push({
          replacement: next,
          errorClass: "vowel_ins",
        });
      }
    }
  }

  return alternatives;
}

function asRecord(val: unknown): Record<string, unknown> | null {
  return val !== null && typeof val === "object" && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null;
}

function asNumber(val: unknown): number | null {
  return typeof val === "number" && Number.isFinite(val) ? val : null;
}

function asStatus(val: unknown): CalibrationStatus {
  if (
    val === "validated" ||
    val === "experimental" ||
    val === "unverified" ||
    val === "off"
  ) {
    return val;
  }
  return "off";
}

function shouldShowCheck(
  status: CalibrationStatus,
  checkName: string,
  optInSet: ReadonlySet<string>,
): boolean {
  if (status === "validated") return true;
  if (status === "experimental" || status === "unverified") {
    return optInSet.has(checkName);
  }
  return false;
}

function fuseLlr(
  llrA: number,
  llrB: number,
  weightA: number,
  clipMin: number,
  clipMax: number,
): number {
  const raw = weightA * llrA + (1 - weightA) * llrB;
  const finite = Number.isFinite(raw) ? raw : clipMin;
  return Math.max(clipMin, Math.min(clipMax, finite));
}

function incrementCounter(map: Record<string, number>, key: string): void {
  map[key] = (map[key] ?? 0) + 1;
}

/**
 * Evaluates a finished take (`await session.finish()`) against `slice` using
 * Quran Lab's calibrated LLR check (Steps 1–9), optional Qalqalah check (Step 12),
 * and optional per-word readout (Step 14).
 *
 * Returns `evaluated: false` with zero flags when `calibration` is `null` or
 * required heads are missing (per spec: never substitute invented thresholds).
 */
function computeHeadMeanConfidence(confHead: TajweedHead | null): number | undefined {
  if (!confHead || confHead.frames <= 0 || confHead.classes <= 0) {
    return undefined;
  }
  let sum = 0;
  let count = 0;
  for (let t = 0; t < confHead.frames; t += 1) {
    const logit = confHead.values[t * confHead.classes];
    if (logit === undefined || !Number.isFinite(logit)) {
      continue;
    }
    sum += 1 / (1 + Math.exp(-logit));
    count += 1;
  }
  if (count === 0) {
    return undefined;
  }
  const mean = sum / count;
  return Number.isFinite(mean) ? Math.min(1, Math.max(0, mean)) : undefined;
}

function resolveUnitRangeMs(
  timingSpans: readonly { startFrame: number; endFrame: number; length: number }[] | null,
  startUnitIndex: number,
  endUnitIndex: number,
  frameMs: number,
  fallbackTiming?: WordTimingSpan,
): WordTimingSpan | undefined {
  if (timingSpans) {
    let minStart = Number.POSITIVE_INFINITY;
    let maxEnd = -1;
    for (let idx = startUnitIndex; idx < endUnitIndex; idx += 1) {
      const span = timingSpans[idx];
      if (!span || span.length === 0) {
        continue;
      }
      if (span.startFrame < minStart) {
        minStart = span.startFrame;
      }
      if (span.endFrame > maxEnd) {
        maxEnd = span.endFrame;
      }
    }
    if (Number.isFinite(minStart) && maxEnd >= minStart) {
      return {
        startMs: minStart * frameMs,
        endMs: (maxEnd + 1) * frameMs,
      };
    }
  }
  return fallbackTiming;
}

export function evaluateSnrWindowMap(
  snrWindows: readonly WindowSnrSummary[] | undefined,
  span?: WordTimingSpan,
): { readonly isUncertain: boolean; readonly snrDb?: number } {
  if (!snrWindows || snrWindows.length === 0 || !span) {
    return { isUncertain: false };
  }
  const normalizedStart = Math.min(span.startMs, span.endMs);
  const normalizedEnd = Math.max(span.startMs, span.endMs);

  let totalSamples = 0;
  let weightedSnrSum = 0;
  let weightedSpeechSum = 0;
  let anyUncertain = false;

  for (let i = 0; i < snrWindows.length; i += 1) {
    const w = snrWindows[i];
    if (
      w.sampleCount <= 0 ||
      w.endMs < normalizedStart ||
      w.startMs > normalizedEnd
    ) {
      continue;
    }
    totalSamples += w.sampleCount;
    weightedSnrSum += w.meanSnrDb * w.sampleCount;
    weightedSpeechSum += w.speechFrameRatio * w.sampleCount;
    if (w.uncertain) {
      anyUncertain = true;
    }
  }

  if (totalSamples === 0) {
    return { isUncertain: false };
  }

  const meanSnrDb = weightedSnrSum / totalSamples;
  const speechFrameRatio = weightedSpeechSum / totalSamples;
  return {
    isUncertain: anyUncertain || speechFrameRatio < 0.25,
    snrDb: meanSnrDb,
  };
}

export function evaluateTakeWithCalibration(
  heads: TajweedHeads,
  calibration: TajweedCalibration | null,
  slice: TasmeeReferenceSlice,
  options: EvaluateTakeOptions,
): TakeEvaluationResult {
  const preset: CalibrationPreset = options.preset ?? "strict";
  const wordPreset: WordReadoutPreset = options.wordPreset ?? "strict";
  const includeEngineTrace = options.includeEngineTrace === true;
  const checkedCountByRule: Record<string, number> = {};
  const flaggedCountByRule: Record<string, number> = {};

  if (!calibration || slice.units.length === 0) {
    return {
      evaluated: false,
      preset,
      contextName: options.contextName,
      flags: [],
      checkedCountByRule,
      flaggedCountByRule,
      wordPhonemeSpans: {},
      speakingRate: new SpeakingRateTracker().getSnapshot(),
    };
  }

  const headA = heads.get("log_probs");
  const headB = heads.get("inter1_log_probs");
  const ctx = asRecord(calibration.context(options.contextName));
  if (!headA || !headB || !ctx) {
    return {
      evaluated: false,
      preset,
      contextName: options.contextName,
      flags: [],
      checkedCountByRule,
      flaggedCountByRule,
      wordPhonemeSpans: {},
      speakingRate: new SpeakingRateTracker().getSnapshot(),
    };
  }

  const optInSet = new Set<string>(options.enabledOptInChecks ?? []);
  const fusion = asRecord(ctx.fusion);
  const fusionA = asRecord(fusion?.a);
  const defaultWeightA = asNumber(fusionA?.default) ?? 0.5;
  const clipArr = Array.isArray(fusion?.clip) ? fusion.clip : [-30, 30];
  const clipMin = asNumber(clipArr[0]) ?? -30;
  const clipMax = asNumber(clipArr[1]) ?? 30;

  const matrixA = toDoubleMatrix(headA.values, headA.frames, headA.classes);
  const matrixB = prepareInter1LogProbs(headB.values, headB.frames, headB.classes);

  const refSeq = slice.units.map((u) => u.tokenId);
  const scorerA = new CtcSpliceScorer(matrixA, refSeq);
  const scorerB = new CtcSpliceScorer(matrixB, refSeq);

  const sitesBlock = asRecord(ctx.sites);
  const classOrder = calibration.classes;
  const flags: CalibratedFlag[] = [];
  const siteTrace: NonNullable<TakeEngineTrace["sites"]>[number][] = [];
  let currentMaddTrace: TakeEngineTrace["madd"] = {
    shortVowelMedianFrames: null,
    items: [],
  };
  const qalqalahTrace: AttributeTraceItem[] = [];
  const geminationTrace: AttributeTraceItem[] = [];
  const timingHead = heads.get("timing_log_probs");
  const unitWordIndices = slice.units.map((u) => u.rangeWordIndex);
  const timingSpans = timingHead
    ? alignTimingViterbi(
        toDoubleMatrix(timingHead.values, timingHead.frames, timingHead.classes),
        refSeq,
        unitWordIndices,
      )
    : null;
  const timingFrameMs = timingHead && timingHead.frameMs > 0 ? timingHead.frameMs : 20;
  const vectorSpans = includeEngineTrace
    ? (timingSpans ?? []).map((span, i) => ({
        i,
        startFrame: span.length > 0 ? span.startFrame : 0,
        endFrame: span.length > 0 ? span.endFrame : 0,
      }))
    : [];

  const wordPhonemeSpans: Record<string, WordPhonemeSpan[]> = {};
  if (timingHead && timingSpans) {
    for (let uIdx = 0; uIdx < slice.units.length; uIdx += 1) {
      const span = timingSpans[uIdx];
      const unit = slice.units[uIdx];
      if (!span || span.length === 0 || !unit) continue;
      const word = slice.words[unit.rangeWordIndex];
      if (!word) continue;
      (wordPhonemeSpans[word.wordKey] ??= []).push({
        tokenId: unit.tokenId,
        startMs: span.startFrame * timingFrameMs,
        endMs: (span.endFrame + 1) * timingFrameMs,
      });
    }
  }

  const confHead = heads.get("conf");
  const meanConfidence = computeHeadMeanConfidence(confHead);
  const boundaryHead = heads.get("boundary");
  const meanBoundaryConfidence = boundaryHead
    ? computeHeadMeanConfidence(boundaryHead)
    : undefined;
  let meanTimingConfidence: number | undefined;
  const timingDiagHead = heads.get("timing_log_probs");
  if (timingDiagHead && timingDiagHead.frames > 0 && timingDiagHead.classes > 0) {
    let sum = 0;
    let count = 0;
    for (let t = 0; t < timingDiagHead.frames; t += 1) {
      const row = t * timingDiagHead.classes;
      let maxVal = -Infinity;
      for (let c = 0; c < timingDiagHead.classes; c += 1) {
        const v = timingDiagHead.values[row + c];
        if (v !== undefined && v > maxVal) maxVal = v;
      }
      if (!Number.isFinite(maxVal)) continue;
      let sumExp = 0;
      let maxP = 0;
      for (let c = 0; c < timingDiagHead.classes; c += 1) {
        const v = timingDiagHead.values[row + c];
        const e = v === undefined ? 0 : Math.exp(v - maxVal);
        sumExp += e;
        if (e > maxP) maxP = e;
      }
      if (sumExp <= 0) continue;
      sum += maxP / sumExp;
      count += 1;
    }
    if (count > 0) {
      const m = sum / count;
      meanTimingConfidence = Number.isFinite(m) ? Math.min(1, Math.max(0, m)) : undefined;
    }
  }
  const headDiagnostics: TakeHeadDiagnostics = {
    headsPresent: [...heads.names],
    ...(meanConfidence !== undefined ? { meanConfidence } : {}),
    ...(meanBoundaryConfidence !== undefined ? { meanBoundaryConfidence } : {}),
    ...(meanTimingConfidence !== undefined ? { meanTimingConfidence } : {}),
  };

  const rateTracker = new SpeakingRateTracker();
  if (timingHead && timingSpans) {
    for (let uIdx = 0; uIdx < slice.units.length; uIdx += 1) {
      const span = timingSpans[uIdx];
      if (span && span.length > 0) {
        rateTracker.observeToken(
          slice.units[uIdx].tokenId,
          span.length * timingHead.frameMs,
        );
      }
    }
  }
  const rateSnapshot = rateTracker.getSnapshot();

  for (let i = 0; i < slice.units.length; i += 1) {
    const unit: ReferenceUnit = slice.units[i];
    if (!isConsonant(unit.tokenId)) {
      continue;
    }

    const hasNextVowel =
      i + 1 < slice.units.length && isVowel(slice.units[i + 1].tokenId);
    const windowEnd = hasNextVowel ? i + 2 : i + 1;
    const windowUnits = refSeq.slice(i, windowEnd);
    const alternatives = generateWindowAlternatives(windowUnits, true);

    const bestByClass = new Map<
      SiteErrorClass,
      {
        fused: number;
        replacement: readonly number[];
        llrA: number;
        llrB: number;
      }
    >();

    for (const alt of alternatives) {
      const llrA =
        scorerA.scoreAlternative(i, windowEnd, alt.replacement) -
        scorerA.referenceLogLikelihood;
      const llrB =
        scorerB.scoreAlternative(i, windowEnd, alt.replacement) -
        scorerB.referenceLogLikelihood;
      const weightA = asNumber(fusionA?.[alt.errorClass]) ?? defaultWeightA;
      const fused = fuseLlr(llrA, llrB, weightA, clipMin, clipMax);

      const prev = bestByClass.get(alt.errorClass);
      if (!prev || fused > prev.fused) {
        bestByClass.set(alt.errorClass, {
          fused,
          replacement: alt.replacement,
          llrA,
          llrB,
        });
      }
    }

    if (includeEngineTrace) {
      const siteClassesTrace: Record<string, SiteAlternativeTrace> = {};
      for (const [cls, best] of bestByClass.entries()) {
        siteClassesTrace[cls] = {
          alternative: best.replacement,
          llrLogProbs: best.llrA,
          llrInter1: best.llrB,
          fused: best.fused,
        };
      }
      const siteFlaggedTrace = {} as Record<CalibrationPreset, SiteFlagTrace>;
      for (const tracePreset of [
        "strict",
        "balanced",
        "sensitive",
        "very_sensitive",
      ] as const) {
        const eligible = [...bestByClass.entries()]
          .filter(([cls, best]) => {
            const status = asStatus(asRecord(sitesBlock?.[cls])?.status);
            const threshold = calibration.threshold(options.contextName, cls, tracePreset);
            return (
              threshold !== null &&
              shouldShowCheck(status, cls, optInSet) &&
              best.fused > threshold
            );
          })
          .sort((a, b) => {
            const rankA = classOrder.indexOf(a[0]);
            const rankB = classOrder.indexOf(b[0]);
            return (
              (rankA < 0 ? Number.MAX_SAFE_INTEGER : rankA) -
              (rankB < 0 ? Number.MAX_SAFE_INTEGER : rankB)
            );
          });
        const winner = eligible.reduce<[SiteErrorClass, number] | null>(
          (best, entry) =>
            !best || entry[1].fused > best[1]
              ? [entry[0], entry[1].fused]
              : best,
          null,
        );
        siteFlaggedTrace[tracePreset] = {
          classes: eligible.map(([cls]) => cls),
          siteClass: winner?.[0] ?? null,
        };
      }
      siteTrace.push({
        i,
        window: windowUnits,
        word: unit.rangeWordIndex,
        classes: siteClassesTrace,
        flagged: siteFlaggedTrace,
      });

    }

    let winningFlag: CalibratedFlag | null = null;
    let winningClassRank = Number.MAX_SAFE_INTEGER;

    for (const [cls, best] of bestByClass.entries()) {
      const clsCfg = asRecord(sitesBlock?.[cls]);
      const status = asStatus(clsCfg?.status);
      const threshold = calibration.threshold(options.contextName, cls, preset);
      if (threshold === null) {
        continue;
      }

      if (shouldShowCheck(status, cls, optInSet)) {
        incrementCounter(checkedCountByRule, cls);
        if (best.fused > threshold) {
          const rank = classOrder.indexOf(cls);
          const effectiveRank = rank === -1 ? Number.MAX_SAFE_INTEGER : rank;
          if (
            !winningFlag ||
            best.fused > winningFlag.score ||
            (best.fused === winningFlag.score && effectiveRank < winningClassRank)
          ) {
            const word = slice.words[unit.rangeWordIndex];
    const siteConsonantOffset = computeConsonantOffsetInWord(word, i);
            winningClassRank = effectiveRank;
            winningFlag = {
              kind: "site",
              wordKey: word.wordKey,
              surah: unit.surah,
              ayah: unit.ayah,
              wordNumber: unit.ayahWordNumber,
              rangeWordIndex: unit.rangeWordIndex,
              ruleClass: cls,
              status,
              score: best.fused,
              threshold,
              severity:
                cls === "cons_sub" || cls === "cons_del" ? "red" : "amber",
              expectedUnits: windowUnits,
              predictedUnits: best.replacement,
              siteConsonantOffset,
            };
          }
        }
      }
    }

    if (
      winningFlag &&
      (winningFlag.ruleClass === "short_to_long" ||
        winningFlag.ruleClass === "long_to_short") &&
      timingHead &&
      timingSpans &&
      rateSnapshot.hasReliableEstimate &&
      hasNextVowel
    ) {
      const vowelSpan = timingSpans[i + 1];
      if (vowelSpan && vowelSpan.length > 0) {
        const vowelDurMs = vowelSpan.length * timingHead.frameMs;
        const expectedKind =
          winningFlag.ruleClass === "long_to_short" ? "long_vowel" : "short_vowel";
        const relCheck = evaluateRelativeDuration(expectedKind, vowelDurMs, rateSnapshot);
        if (relCheck.confident && relCheck.isValidForPace) {
          winningFlag = null;
        }
      }
    }

    if (winningFlag) {
      const siteWord = slice.words[unit.rangeWordIndex];
      const span = resolveUnitRangeMs(
        timingSpans,
        i,
        windowEnd,
        timingFrameMs,
        siteWord ? options.wordTimings?.[siteWord.wordKey] : undefined,
      );
      const snrCheck = evaluateSnrWindowMap(options.snrWindows, span);
      winningFlag = {
        ...winningFlag,
        severity: snrCheck.isUncertain ? "amber" : winningFlag.severity,
        startMs: span?.startMs,
        endMs: span?.endMs,
        isUncertain: snrCheck.isUncertain || undefined,
        snrDb: snrCheck.snrDb,
      };
    }

    if (winningFlag) {
      incrementCounter(flaggedCountByRule, winningFlag.ruleClass);
      flags.push(winningFlag);
    }
  }

  const qalqalahCfg = asRecord(ctx.qalqalah);
  const qalqalahStatus = asStatus(qalqalahCfg?.status);
  const qalqalahHead = heads.get("attr_qalqalah");
  if (
    qalqalahCfg &&
    timingHead &&
    qalqalahHead
  ) {
    const presetTau = asRecord(qalqalahCfg.preset_tau);
    const tau = asNumber(presetTau?.[preset]) ?? asNumber(qalqalahCfg.tau);

    if (tau !== null) {
      const spans = timingSpans!;

      for (let i = 0; i < slice.units.length; i += 1) {
        const unit = slice.units[i];
        if (
          !(unit.isQalqalahSite ?? QALQALAH_TOKEN_IDS.has(unit.tokenId))
        ) {
          continue;
        }
        const followedByVowel =
          i + 1 < slice.units.length && isVowel(slice.units[i + 1].tokenId);
        if (followedByVowel) {
          continue;
        }

        const span = spans[i];
        if (!span || span.length === 0) {
          continue;
        }

        const startBurst = span.endFrame + 2;
        if (startBurst >= qalqalahHead.frames) {
          continue;
        }
        const endBurst = Math.min(span.endFrame + 13, qalqalahHead.frames - 1);
        let sumBurst = 0;
        let countBurst = 0;
        for (let t = startBurst; t <= endBurst; t += 1) {
          const row = t * qalqalahHead.classes;
          sumBurst += qalqalahHead.values[row + 1] + qalqalahHead.values[row + 2];
          countBurst += 1;
        }

        if (countBurst === 0) {
          continue;
        }

        const pBurst = sumBurst / countBurst;
        const qalqalahEnabled = shouldShowCheck(
          qalqalahStatus,
          "qalqalah",
          optInSet,
        );
        if (includeEngineTrace) {
          const qalqalahFlags = {} as Record<"strict" | "balanced", boolean>;
          for (const tracePreset of ["strict", "balanced"] as const) {
            const thresholds = asRecord(qalqalahCfg.preset_tau);
            const traceTau =
              asNumber(thresholds?.[tracePreset]) ?? asNumber(qalqalahCfg.tau);
            qalqalahFlags[tracePreset] =
              traceTau !== null &&
              qalqalahEnabled &&
              pBurst < traceTau;
          }
          qalqalahTrace.push({
            i,
            probability: pBurst,
            flagged: qalqalahFlags,
          });
        }
        if (qalqalahEnabled) {
          incrementCounter(checkedCountByRule, "qalqalah");
        }
        if (qalqalahEnabled && pBurst < tau) {
          incrementCounter(flaggedCountByRule, "qalqalah");
          const timeSpan = {
            startMs: span.startFrame * timingFrameMs,
            endMs: (span.endFrame + 1) * timingFrameMs,
          };
          const snrCheck = evaluateSnrWindowMap(options.snrWindows, timeSpan);
          const word = slice.words[unit.rangeWordIndex];
    const siteConsonantOffset = computeConsonantOffsetInWord(word, i);
          flags.push({
            kind: "qalqalah",
            wordKey: word.wordKey,
            surah: unit.surah,
            ayah: unit.ayah,
            wordNumber: unit.ayahWordNumber,
            rangeWordIndex: unit.rangeWordIndex,
            ruleClass: "qalqalah",
            status: qalqalahStatus,
            score: pBurst,
            threshold: tau,
            severity: "amber",
            expectedUnits: [unit.tokenId],
            predictedUnits: [],
            siteConsonantOffset,
            startMs: timeSpan.startMs,
            endMs: timeSpan.endMs,
            isUncertain: snrCheck.isUncertain || undefined,
            snrDb: snrCheck.snrDb,
          });
        }
      }
    }
  }

  // Steps 11 and 13: calibrated lengthening and gemination checks.
  const maddCfg = asRecord(ctx.madd);
  const maddStatus = asStatus(maddCfg?.status);
  const maddItems: MaddTraceItem[] = [];
  if (maddCfg && timingHead && timingSpans) {
    const shortVowelLengths = slice.units.flatMap((unit, i) => {
      const span = timingSpans[i];
      return isShortVowel(unit.tokenId) && span?.length
        ? [span.length]
        : [];
    });
    const sortedShortVowelLengths = shortVowelLengths.toSorted((a, b) => a - b);
    const medianIndex = Math.floor(sortedShortVowelLengths.length / 2);
    const shortVowelMedianFrames =
      sortedShortVowelLengths.length === 0
        ? null
        : sortedShortVowelLengths.length % 2 === 1
          ? sortedShortVowelLengths[medianIndex]
          : (sortedShortVowelLengths[medianIndex - 1] +
              sortedShortVowelLengths[medianIndex]) /
            2;
    const minShortVowels = asNumber(maddCfg.min_short_vowels) ?? 3;
    const cuts = asRecord(maddCfg.cuts);
    const presetCuts = asRecord(maddCfg.preset_cuts);

    for (let i = 0; i < slice.units.length; i += 1) {
      const unit = slice.units[i];
      if (!unit.madd || !isLongVowel(unit.tokenId)) continue;
      const span = timingSpans[i];
      const canRead =
        shortVowelLengths.length >= minShortVowels &&
        shortVowelMedianFrames !== null &&
        shortVowelMedianFrames > 0 &&
        Boolean(span && span.length > 0);
      const ratio = canRead ? span!.length / shortVowelMedianFrames! : null;
      const maddClass = unit.madd.maddClass;
      const scoring = unit.madd.scoring;
      const presetCount = {} as Record<"strict" | "balanced", number | null>;
      const presetFlagged = {} as Record<"strict" | "balanced", boolean>;
      for (const tracePreset of ["strict", "balanced"] as const) {
        const selectedPreset = asRecord(asRecord(presetCuts?.[tracePreset])?.[maddClass]);
        const fallbackCuts = asRecord(cuts?.[maddClass]);
        const cut24 =
          asNumber(selectedPreset?.["2|4"]) ??
          asNumber(fallbackCuts?.["2|4"]);
        const rawCut46 =
          asNumber(selectedPreset?.["4|6"]) ??
          asNumber(fallbackCuts?.["4|6"]);
        const cut46 =
          cut24 !== null && rawCut46 !== null && rawCut46 <= cut24
            ? cut24
            : rawCut46;
        const count =
          ratio === null || cut24 === null || cut46 === null
            ? null
            : ratio < cut24
              ? 2
              : ratio < cut46
                ? 4
                : 6;
        presetCount[tracePreset] = count;
        const lazimCuts = asRecord(cuts?.lazim);
        const lazimAllowed = maddClass !== "lazim" || asStatus(lazimCuts?.status) !== "off";
        presetFlagged[tracePreset] =
          count !== null &&
          !scoring.includes(count) &&
          lazimAllowed &&
          shouldShowCheck(maddStatus, "madd", optInSet);
      }
      const aaredAtStop = unit.madd.aaredAtStop ?? false;
      if (includeEngineTrace) {
        maddItems.push({
          i,
          maddClass,
          scoring,
          aaredAtStop,
          ratio,
          count: presetCount,
          flagged: presetFlagged,
        });
      }

      const enabled = shouldShowCheck(maddStatus, "madd", optInSet);
      // The published madd calibration contains strict/balanced cuts only.
      // For app sensitivity presets without a Madd calibration, use balanced.
      const selectedPreset = preset === "strict" ? "strict" : "balanced";
      const observedCount = presetCount[selectedPreset];
      const selectedFlagged = presetFlagged[selectedPreset];
      const selectedPresetCuts = asRecord(
        asRecord(presetCuts?.[selectedPreset])?.[maddClass],
      );
      const fallbackCuts = asRecord(cuts?.[maddClass]);
      const cut24 =
        asNumber(selectedPresetCuts?.["2|4"]) ??
        asNumber(fallbackCuts?.["2|4"]);
      const rawCut46 =
        asNumber(selectedPresetCuts?.["4|6"]) ??
        asNumber(fallbackCuts?.["4|6"]);
      const cut46 =
        cut24 !== null && rawCut46 !== null && rawCut46 <= cut24
          ? cut24
          : rawCut46;
      const threshold =
        observedCount === 2 ? cut24 : observedCount === 4 || observedCount === 6
          ? cut46
          : null;
      if (enabled && ratio !== null) {
        incrementCounter(checkedCountByRule, "madd");
      }
      if (
        enabled &&
        selectedFlagged &&
        ratio !== null &&
        observedCount !== null &&
        threshold !== null &&
        span &&
        span.length > 0
      ) {
        incrementCounter(flaggedCountByRule, "madd");
        const word = slice.words[unit.rangeWordIndex];
        const timeSpan = {
          startMs: span.startFrame * timingFrameMs,
          endMs: span.endFrame * timingFrameMs,
        };
        const snrCheck = evaluateSnrWindowMap(options.snrWindows, timeSpan);
        flags.push({
          kind: "madd",
          wordKey: word.wordKey,
          surah: unit.surah,
          ayah: unit.ayah,
          wordNumber: unit.ayahWordNumber,
          rangeWordIndex: unit.rangeWordIndex,
          ruleClass: "madd",
          status: maddStatus,
          score: ratio,
          threshold,
          severity: "amber",
          expectedUnits: [unit.tokenId],
          predictedUnits: [unit.tokenId],
          startMs: timeSpan.startMs,
          endMs: timeSpan.endMs,
          isUncertain: snrCheck.isUncertain || undefined,
          snrDb: snrCheck.snrDb ?? undefined,
          ruleDetails: {
            referenceUnitIndex: i,
            expectedCounts: scoring,
            observedCount,
            durationRatio: ratio,
          },
        });
      }
    }
    const median =
      shortVowelLengths.length >= minShortVowels ? shortVowelMedianFrames : null;
    const maddTrace = { shortVowelMedianFrames: median, items: maddItems };
    currentMaddTrace = maddTrace;
  }

  const geminationCfg = asRecord(ctx.gemination);
  const geminationStatus = asStatus(geminationCfg?.status);
  const gemHead = heads.get("gem");
  if (geminationCfg && gemHead && timingSpans) {
    for (let i = 0; i < slice.units.length; i += 1) {
      const unit = slice.units[i];
      if (!unit.isGeminate) continue;
      const span = timingSpans[i];
      if (!span || span.length === 0) continue;
      let sumHeld = 0;
      for (let frame = span.startFrame; frame < span.endFrame; frame += 1) {
        sumHeld += gemHead.values[frame * gemHead.classes + 1] ?? 0;
      }
      const probability = sumHeld / span.length;
      const flagged = {} as Record<"strict" | "balanced", boolean>;
      const presetTau = asRecord(geminationCfg.preset_tau);
      for (const tracePreset of ["strict", "balanced"] as const) {
        const tau =
          asNumber(presetTau?.[tracePreset]) ?? asNumber(geminationCfg.tau);
        flagged[tracePreset] =
          tau !== null &&
          shouldShowCheck(geminationStatus, "gemination", optInSet) &&
          probability < tau;
      }
      if (includeEngineTrace) {
        geminationTrace.push({ i, probability, flagged });
      }

      const enabled = shouldShowCheck(
        geminationStatus,
        "gemination",
        optInSet,
      );
      const selectedPreset = preset === "strict" ? "strict" : "balanced";
      const selectedFlagged = flagged[selectedPreset];
      const tau =
        asNumber(presetTau?.[selectedPreset]) ??
        asNumber(geminationCfg.tau);
      if (enabled) {
        incrementCounter(checkedCountByRule, "gemination");
      }
      if (enabled && selectedFlagged && tau !== null) {
        incrementCounter(flaggedCountByRule, "gemination");
        const word = slice.words[unit.rangeWordIndex];
        const timeSpan = {
          startMs: span.startFrame * timingFrameMs,
          endMs: span.endFrame * timingFrameMs,
        };
        flags.push({
          kind: "gemination",
          wordKey: word.wordKey,
          surah: unit.surah,
          ayah: unit.ayah,
          wordNumber: unit.ayahWordNumber,
          rangeWordIndex: unit.rangeWordIndex,
          ruleClass: "gemination",
          status: geminationStatus,
          score: probability,
          threshold: tau,
          severity: "amber",
          expectedUnits: [unit.tokenId],
          predictedUnits: [unit.tokenId],
          startMs: timeSpan.startMs,
          endMs: timeSpan.endMs,
          ruleDetails: {
            referenceUnitIndex: i,
            heldProbability: probability,
          },
        });
      }
    }
  }

  // No custom tafkheem or ghunna scores: neither is part of the measured
  // calibration engine. Only calibrated classes may create feedback flags.

  const wordBlock = asRecord(ctx.word);
  if (wordBlock) {
    const wordStatus = asStatus(wordBlock.status);
    const wordPresets = asRecord(wordBlock.presets);
    const presetCfg = asRecord(wordPresets?.[wordPreset]);
    const presetTau = asNumber(presetCfg?.tau);
    const floor = asNumber(wordBlock.floor) ?? -Infinity;

    if (presetTau !== null && shouldShowCheck(wordStatus, "word", optInSet)) {
      const effectiveTau = Math.max(presetTau, floor);

      for (const word of slice.words) {
        const alternatives = generateWindowAlternatives(word.tokenIds, false);
        let bestFused = -Infinity;
        let bestReplacement: readonly number[] = word.tokenIds;

        for (const alt of alternatives) {
          const llrA =
            scorerA.scoreAlternative(word.unitStart, word.unitEnd, alt.replacement) -
            scorerA.referenceLogLikelihood;
          const llrB =
            scorerB.scoreAlternative(word.unitStart, word.unitEnd, alt.replacement) -
            scorerB.referenceLogLikelihood;
          const weightA = asNumber(fusionA?.[alt.errorClass]) ?? defaultWeightA;
          const fused = fuseLlr(llrA, llrB, weightA, clipMin, clipMax);
          if (fused > bestFused) {
            bestFused = fused;
            bestReplacement = alt.replacement;
          }
        }

        incrementCounter(checkedCountByRule, "word");
        if (bestFused >= effectiveTau) {
          incrementCounter(flaggedCountByRule, "word");
          const timeSpan = resolveUnitRangeMs(
            timingSpans,
            word.unitStart,
            word.unitEnd,
            timingFrameMs,
            options.wordTimings?.[word.wordKey],
          );
          const snrCheck = evaluateSnrWindowMap(options.snrWindows, timeSpan);
          flags.push({
            kind: "word",
            wordKey: word.wordKey,
            surah: word.surah,
            ayah: word.ayah,
            wordNumber: word.wordNumber,
            rangeWordIndex: word.rangeWordIndex,
            ruleClass: "word",
            status: wordStatus,
            score: bestFused,
            threshold: effectiveTau,
            severity: snrCheck.isUncertain ? "amber" : "red",
            expectedUnits: word.tokenIds,
            predictedUnits: bestReplacement,
            startMs: timeSpan?.startMs,
            endMs: timeSpan?.endMs,
            isUncertain: snrCheck.isUncertain || undefined,
            snrDb: snrCheck.snrDb,
          });
        }
      }
    }
  }

  return {
    evaluated: true,
    preset,
    contextName: options.contextName,
    ...(includeEngineTrace
      ? {
          engineTrace: {
            path: refSeq,
            pathWord: unitWordIndices,
            sites: siteTrace,
            spans: vectorSpans,
            madd: currentMaddTrace,
            qalqalah: qalqalahTrace,
            gemination: geminationTrace,
          },
        }
      : {}),
    flags,
    checkedCountByRule,
    flaggedCountByRule,
    headDiagnostics,
    wordPhonemeSpans,
    speakingRate: rateSnapshot,
  };
}

export const ALL_SITE_ERROR_CLASSES: readonly SiteErrorClass[] = [
  "cons_sub",
  "cons_del",
  "vowel_sub",
  "vowel_del",
  "vowel_ins",
  "short_to_long",
  "long_to_short",
];

export const APP_TAJWEED_OPT_IN_CHECKS: readonly string[] = [
  "qalqalah",
  "madd",
];

export function resolveAppOptInChecks(options: {
  readonly includeUnverifiedChecks?: boolean;
  readonly detectTajweed?: boolean;
  readonly checkMadd?: boolean;
}): string[] {
  const checks = new Set<string>();
  if (options.includeUnverifiedChecks) {
    for (const cls of ALL_SITE_ERROR_CLASSES) {
      checks.add(cls);
    }
  }
  if (options.detectTajweed) {
    for (const check of APP_TAJWEED_OPT_IN_CHECKS) {
      checks.add(check);
    }
  } else if (options.checkMadd) {
    checks.add("madd");
  }
  return [...checks];
}

export interface CalibrationContextSummary {
  readonly hasCalibration: boolean;
  readonly hasValidatedSites: boolean;
  readonly unverifiedSiteClasses: readonly SiteErrorClass[];
  readonly qalqalahStatus: CalibrationStatus;
}

export function inspectCalibrationContext(
  calibration: TajweedCalibration | null,
  contextName: string,
): CalibrationContextSummary {
  if (!calibration) {
    return {
      hasCalibration: false,
      hasValidatedSites: false,
      unverifiedSiteClasses: [],
      qalqalahStatus: "off",
    };
  }

  const ctx = asRecord(calibration.context(contextName));
  if (!ctx) {
    return {
      hasCalibration: true,
      hasValidatedSites: false,
      unverifiedSiteClasses: [],
      qalqalahStatus: "off",
    };
  }

  const sitesBlock = asRecord(ctx.sites);
  let hasValidatedSites = false;
  const unverifiedSiteClasses: SiteErrorClass[] = [];

  for (const cls of ALL_SITE_ERROR_CLASSES) {
    const clsCfg = asRecord(sitesBlock?.[cls]);
    const status = asStatus(clsCfg?.status);
    if (status === "validated") {
      hasValidatedSites = true;
    } else if (status === "unverified" || status === "experimental") {
      unverifiedSiteClasses.push(cls);
    }
  }

  const qalqalahCfg = asRecord(ctx.qalqalah);
  const qalqalahStatus = asStatus(qalqalahCfg?.status);

  return {
    hasCalibration: true,
    hasValidatedSites,
    unverifiedSiteClasses,
    qalqalahStatus,
  };
}

function computeConsonantOffsetInWord(
  word: ReferenceWord,
  globalUnitIndex: number,
): number {
  const localUnitIndex = globalUnitIndex - word.unitStart;
  let offset = 0;
  for (let k = 0; k < localUnitIndex && k < word.tokenIds.length; k += 1) {
    if (isConsonantOrIkhfa(word.tokenIds[k])) {
      offset += 1;
    }
  }
  return offset;
}

export function tokenSimilarity(a: readonly number[], b: readonly number[]): number {
  const m = a.length;
  const n = b.length;
  if (m === 0 && n === 0) return 1;
  if (m === 0 || n === 0) return 0;

  let prev = new Int32Array(n + 1);
  let curr = new Int32Array(n + 1);
  for (let j = 0; j <= n; j += 1) {
    prev[j] = j;
  }

  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  return 1 - prev[n] / Math.max(m, n);
}

/**
 * Compares a token window for the post-take Hafs feedback filter.
 * Do not call this from a streaming tracker: live recognition is position-only.
 */
export function classifyWordPronunciation(
  heardIds: readonly number[],
  expectedIds: readonly number[],
): { verdict: "correct" | "warning" | "wrong"; ruleClass?: string } {
  const heardCons = heardIds.filter(isConsonant);
  const expectedCons = expectedIds.filter(isConsonant);
  const consSim =
    expectedCons.length === 0
      ? tokenSimilarity(heardIds, expectedIds)
      : tokenSimilarity(heardCons, expectedCons);

  if (consSim < 0.75) {
    return { verdict: "wrong", ruleClass: "cons_sub" };
  }

  const fullSim = tokenSimilarity(heardIds, expectedIds);
  const heardLongCount = heardIds.filter(isLongVowel).length;
  const expectedLongCount = expectedIds.filter(isLongVowel).length;

  if (fullSim >= 0.85 && heardLongCount === expectedLongCount) {
    return { verdict: "correct" };
  }

  return {
    verdict: "warning",
    ruleClass:
      heardLongCount !== expectedLongCount ? "long_to_short" : "vowel_sub",
  };
}

interface ExtractedStreamPhonemes {
  readonly phonemes: number[];
  readonly hasBoundaryAfter: boolean[];
}

export function consonantSimilarity(
  heardIds: readonly number[],
  expectedIds: readonly number[],
): number {
  const heardCons = heardIds.filter(isConsonantOrIkhfa);
  const expectedCons = expectedIds.filter(isConsonantOrIkhfa);
  return tokenSimilarity(heardCons, expectedCons);
}

function extractPhonemesFromTokens(
  sourceTokens: readonly TajweedChunk["decoded"]["tokens"][number][],
): ExtractedStreamPhonemes & {
  tokenSpans: { firstMs: number; lastMs: number }[];
} {
  const phonemes: number[] = [];
  const hasBoundaryAfter: boolean[] = [];
  const tokenSpans: { firstMs: number; lastMs: number }[] = [];
  let prevLastMs: number | null = null;

  for (const tok of sourceTokens) {
    if (tok.id === TOKEN_BLANK) {
      continue;
    }
    if (tok.id === TOKEN_WORD_BAR) {
      if (hasBoundaryAfter.length > 0) {
        hasBoundaryAfter[hasBoundaryAfter.length - 1] = true;
      }
      continue;
    }
    if (
      prevLastMs !== null &&
      tok.firstMs - prevLastMs >= 420 &&
      hasBoundaryAfter.length > 0
    ) {
      hasBoundaryAfter[hasBoundaryAfter.length - 1] = true;
    }
    phonemes.push(tok.id);
    hasBoundaryAfter.push(false);
    tokenSpans.push({ firstMs: tok.firstMs, lastMs: tok.lastMs });
    prevLastMs = tok.lastMs;
  }

  return { phonemes, hasBoundaryAfter, tokenSpans };
}

export function extractStreamPhonemes(chunk: TajweedChunk): {
  settled: ExtractedStreamPhonemes & {
    tokenSpans: { firstMs: number; lastMs: number }[];
  };
  tentative: ExtractedStreamPhonemes;
} {
  const decoded = chunk.decoded;
  if (decoded.tokens.length === 0) {
    const fallbackTokens = decoded.words.flatMap((w) => w.tokens);
    return {
      settled: extractPhonemesFromTokens(fallbackTokens),
      tentative: { phonemes: [], hasBoundaryAfter: [] },
    };
  }

  const settledCount = decoded.isFinal
    ? decoded.tokens.length
    : Math.max(0, Math.min(decoded.settled, decoded.tokens.length));
  const settledTokens = decoded.tokens.slice(0, settledCount);
  const tentativeTokens = decoded.isFinal
    ? []
    : decoded.tokens.slice(settledCount);

  return {
    settled: extractPhonemesFromTokens(settledTokens),
    tentative: extractPhonemesFromTokens(tentativeTokens),
  };
}

/**
 * Legacy position tracker. Decoded tokens may locate words but never judge them.
 */
export class TasmeeStreamTracker {
  private readonly slice: TasmeeReferenceSlice;
  private cursor = 0;
  private takeStartWordIndex = 0;
  private consumedHeardCount = 0;
  private attemptsOnCurrentWord = 0;
  private readonly revealed = new Set<string>();
  private readonly wordStatuses: Record<string, LiveWordStatus> = {};
  private readonly wordTimings: Record<string, WordTimingSpan> = {};
  private readonly selfCorrected = new Set<string>();
  private trailingHeardPhonemes: number[] = [];
  private eventSeq = 0;
  private lastEvent: LiveRecitationEvent | null = null;
  private takeTimeOffsetMs = 0;

  constructor(slice: TasmeeReferenceSlice, _options?: StreamTrackerOptions) {
    void _options;
    this.slice = slice;
  }

  /**
   * Anchors a new `model.listen()` take at the current cursor while preserving
   * the reciter's place, revealed words, and word statuses across pause/resume.
   */
  beginTake(elapsedMs = 0): void {
    this.takeStartWordIndex = this.cursor;
    this.consumedHeardCount = 0;
    this.trailingHeardPhonemes = [];
    this.takeTimeOffsetMs = Math.max(0, elapsedMs);
  }

  private recordWordTiming(
    wordKey: string,
    tokenSpans: readonly { firstMs: number; lastMs: number }[],
    startIdx: number,
    endIdx: number,
  ): WordTimingSpan | undefined {
    const first = tokenSpans[startIdx];
    const last = tokenSpans[Math.max(startIdx, endIdx - 1)];
    if (!first || !last) {
      return undefined;
    }
    const startMs = this.takeTimeOffsetMs + first.firstMs;
    const endMs = this.takeTimeOffsetMs + last.lastMs;
    const span: WordTimingSpan = {
      startMs,
      endMs,
      ...buildWordCutWindow(startMs, endMs),
    };
    this.wordTimings[wordKey] = span;
    return span;
  }

  pushChunk(chunk: TajweedChunk): StreamCursorSnapshot {
    const { settled, tentative } = extractStreamPhonemes(chunk);
    const { phonemes, hasBoundaryAfter, tokenSpans } = settled;
    if (phonemes.length === 0 || this.cursor >= this.slice.words.length) {
      this.trailingHeardPhonemes = [
        ...phonemes.slice(this.consumedHeardCount),
        ...tentative.phonemes,
      ];
      return this.snapshot();
    }

    while (this.cursor < this.slice.words.length) {
      const expected = this.slice.words[this.cursor];
      const expectedLen = expected.tokenIds.length;
      const tail = phonemes.slice(this.consumedHeardCount);
      if (tail.length === 0) {
        break;
      }

      const minL = Math.max(1, expectedLen - 2);
      const maxL = Math.min(tail.length, expectedLen + 2);
      let bestL = Math.min(tail.length, expectedLen);
      let bestSim = -1;

      for (let L = minL; L <= maxL; L += 1) {
        const sim = tokenSimilarity(tail.slice(0, L), expected.tokenIds);
        if (
          sim > bestSim ||
          (Math.abs(sim - bestSim) < 1e-9 &&
            Math.abs(L - expectedLen) < Math.abs(bestL - expectedLen))
        ) {
          bestSim = sim;
          bestL = L;
        }
      }

      const candidate = tail.slice(0, bestL);
      const positionSimilarity = consonantSimilarity(candidate, expected.tokenIds);
      const isPositionMatch = positionSimilarity >= 0.75;
      const boundaryAfterBest =
        hasBoundaryAfter[this.consumedHeardCount + bestL - 1] ?? false;
      const fullExact =
        bestL >= expectedLen &&
        tokenSimilarity(candidate, expected.tokenIds) >= 0.95;
      const isReady =
        tail.length > bestL ||
        boundaryAfterBest ||
        chunk.decoded.isFinal ||
        fullExact;

      if (isPositionMatch && isReady) {
        const timing = this.recordWordTiming(
          expected.wordKey,
          tokenSpans,
          this.consumedHeardCount,
          this.consumedHeardCount + bestL,
        );
        this.revealed.add(expected.wordKey);
        this.wordStatuses[expected.wordKey] = "located";
        this.consumedHeardCount += bestL;
        this.attemptsOnCurrentWord = 0;
        this.cursor += 1;
        this.lastEvent = {
          seq: ++this.eventSeq,
          kind: "position_matched",
          wordKey: expected.wordKey,
          attempt: 0,
          startMs: timing?.startMs,
          endMs: timing?.endMs,
        };
        continue;
      }

      // Ignore accidental repeat of the immediately preceding word without penalty.
      if (this.cursor > 0) {
        const prevWord = this.slice.words[this.cursor - 1];
        const prevLen = prevWord.tokenIds.length;
        if (tail.length >= Math.max(2, prevLen - 1)) {
          const prevSlice = tail.slice(0, Math.min(tail.length, prevLen));
          const consSim = consonantSimilarity(prevSlice, prevWord.tokenIds);
          if (consSim >= 0.75) {
            this.consumedHeardCount += prevSlice.length;
            continue;
          }
        }
      }

      // Case 3: "wrong" — first check if user is still mid-word on a matching prefix
      if (
        !chunk.decoded.isFinal &&
        tail.length < expectedLen &&
        tokenSimilarity(tail, expected.tokenIds.slice(0, tail.length)) >= 0.65
      ) {
        break;
      }

      // Check if a full failed attempt has completed
      const minBoundaryIdx = Math.max(1, Math.floor(expectedLen * 0.5));
      let boundaryLen: number | null = null;
      for (let b = minBoundaryIdx - 1; b < tail.length; b += 1) {
        if (hasBoundaryAfter[this.consumedHeardCount + b]) {
          boundaryLen = b + 1;
          break;
        }
      }

      const attemptCompleted =
        boundaryLen !== null ||
        (chunk.decoded.isFinal && tail.length >= 2) ||
        tail.length >= Math.max(expectedLen + 3, 6);

      if (!attemptCompleted) {
        break;
      }

      const attemptLen =
        boundaryLen ?? Math.min(tail.length, Math.max(expectedLen, 3));
      this.consumedHeardCount += attemptLen;
      this.attemptsOnCurrentWord += 1;

      if (this.attemptsOnCurrentWord < 3) {
        this.lastEvent = {
          seq: ++this.eventSeq,
          kind: "alignment_wait",
          wordKey: expected.wordKey,
          attempt: this.attemptsOnCurrentWord,
        };
        continue;
      }

      // The stream could not be aligned confidently. Advance position without
      // recording a pronunciation error or emitting any feedback flag.
      this.attemptsOnCurrentWord = 0;
      this.cursor += 1;
      this.lastEvent = {
        seq: ++this.eventSeq,
        kind: "position_advanced",
        wordKey: expected.wordKey,
        attempt: 3,
      };
    }

    this.trailingHeardPhonemes = [
      ...phonemes.slice(this.consumedHeardCount),
      ...tentative.phonemes,
    ];
    return this.snapshot();
  }

  getTakeWordRange(): { startWordIndex: number; endWordIndex: number } {
    return {
      startWordIndex: this.takeStartWordIndex,
      endWordIndex: this.cursor,
    };
  }

  revealCurrentWord(): StreamCursorSnapshot {
    const current = this.slice.words[this.cursor];
    if (current) {
      this.revealed.add(current.wordKey);
    }
    return this.snapshot();
  }

  snapshot(): StreamCursorSnapshot {
    const active: ReferenceWord | undefined = this.slice.words[this.cursor];
    return {
      cursorWordIndex: this.cursor,
      activeWordKey: active ? active.wordKey : null,
      activePhoneme: null,
      revealedWordKeys: Array.from(this.revealed),
      pendingWarningWordKey: null,
      selfCorrectedWordKeys: Array.from(this.selfCorrected),
      isComplete: this.cursor >= this.slice.words.length,
      wordStatuses: { ...this.wordStatuses },
      wordTimings: { ...this.wordTimings },
      attemptsOnCurrentWord: this.attemptsOnCurrentWord,
      trailingHeardPhonemes: [...this.trailingHeardPhonemes],
      lastEvent: this.lastEvent,
    };
  }
}
