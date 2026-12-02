import type {
  TajweedCalibration,
  TajweedChunk,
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

export type CalibrationPreset =
  | "strict"
  | "balanced"
  | "sensitive"
  | "very_sensitive";

export type WordReadoutPreset = "strict" | "general" | "beginner";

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

export interface CalibratedFlag {
  readonly kind: "site" | "qalqalah" | "word";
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
}

export interface TakeEvaluationResult {
  readonly evaluated: boolean;
  readonly preset: CalibrationPreset;
  readonly contextName: string;
  readonly flags: readonly CalibratedFlag[];
  readonly checkedCountByRule: Readonly<Record<string, number>>;
  readonly flaggedCountByRule: Readonly<Record<string, number>>;
}

export interface StreamTrackerOptions {
  /** Pause cursor advancement when a decoded word strongly mismatches expected tokens. */
  readonly holdOnMistake?: boolean;
  /** Max words to look backward within the active ayah for self-corrections (default 3). */
  readonly selfCorrectionLookback?: number;
}

export interface StreamCursorSnapshot {
  /** 0-based index into `slice.words` of the next word expected (`slice.words.length` when complete). */
  readonly cursorWordIndex: number;
  /** Canonical `"surah:ayah:word"` key of the active expected word, or `null` if complete. */
  readonly activeWordKey: string | null;
  /** Word keys confirmed recited so far. */
  readonly revealedWordKeys: readonly string[];
  /** Word key currently showing a tentative amber mismatch while reciting. */
  readonly pendingWarningWordKey: string | null;
  /** Words cleared after the reciter repeated/self-corrected. */
  readonly selfCorrectedWordKeys: readonly string[];
  readonly isComplete: boolean;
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
export function evaluateTakeWithCalibration(
  heads: TajweedHeads,
  calibration: TajweedCalibration | null,
  slice: TasmeeReferenceSlice,
  options: EvaluateTakeOptions,
): TakeEvaluationResult {
  const preset: CalibrationPreset = options.preset ?? "strict";
  const wordPreset: WordReadoutPreset = options.wordPreset ?? "strict";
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
      { fused: number; replacement: readonly number[] }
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
        });
      }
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
            };
          }
        }
      }
    }

    if (winningFlag) {
      incrementCounter(flaggedCountByRule, winningFlag.ruleClass);
      flags.push(winningFlag);
    }
  }

  const qalqalahCfg = asRecord(ctx.qalqalah);
  const qalqalahStatus = asStatus(qalqalahCfg?.status);
  const timingHead = heads.get("timing_log_probs");
  const qalqalahHead = heads.get("attr_qalqalah");
  if (
    qalqalahCfg &&
    timingHead &&
    qalqalahHead &&
    shouldShowCheck(qalqalahStatus, "qalqalah", optInSet)
  ) {
    const presetTau = asRecord(qalqalahCfg.preset_tau);
    const tau = asNumber(presetTau?.[preset]) ?? asNumber(qalqalahCfg.tau);

    if (tau !== null) {
      const timingMatrix = toDoubleMatrix(
        timingHead.values,
        timingHead.frames,
        timingHead.classes,
      );
      const unitWordIndices = slice.units.map((u) => u.rangeWordIndex);
      const spans = alignTimingViterbi(timingMatrix, refSeq, unitWordIndices);

      for (let i = 0; i < slice.units.length; i += 1) {
        const unit = slice.units[i];
        if (!QALQALAH_TOKEN_IDS.has(unit.tokenId)) {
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
        incrementCounter(checkedCountByRule, "qalqalah");
        if (pBurst < tau) {
          incrementCounter(flaggedCountByRule, "qalqalah");
          const word = slice.words[unit.rangeWordIndex];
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
          });
        }
      }
    }
  }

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
            severity: "red",
            expectedUnits: word.tokenIds,
            predictedUnits: bestReplacement,
          });
        }
      }
    }
  }

  return {
    evaluated: true,
    preset,
    contextName: options.contextName,
    flags,
    checkedCountByRule,
    flaggedCountByRule,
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

function extractHeardPhonemes(chunk: TajweedChunk): number[] {
  const decoded = chunk.decoded;
  const sourceTokens =
    decoded.tokens.length > 0
      ? decoded.tokens
      : decoded.words.flatMap((w) => w.tokens);
  const ids: number[] = [];
  for (const tok of sourceTokens) {
    if (tok.id !== TOKEN_BLANK && tok.id !== TOKEN_WORD_BAR) {
      ids.push(tok.id);
    }
  }
  return ids;
}

function phonemeMatchScore(heardId: number, refId: number): number {
  if (heardId === refId) {
    return 2;
  }
  if (
    (isShortVowel(heardId) && isLongVowel(refId) && refId - heardId === 3) ||
    (isLongVowel(heardId) && isShortVowel(refId) && heardId - refId === 3)
  ) {
    return 1;
  }
  if (isVowel(heardId) && isVowel(refId)) {
    return -0.5;
  }
  return -1.2;
}

function alignPhonemePrefix(
  heard: readonly number[],
  ref: readonly number[],
): { alignedRefCount: number; score: number } {
  if (heard.length === 0 || ref.length === 0) {
    return { alignedRefCount: 0, score: 0 };
  }

  const INSERT_PENALTY = -1.0;
  const DELETE_PENALTY = -1.5;

  let prev = new Float64Array(ref.length + 1);
  let curr = new Float64Array(ref.length + 1);

  prev[0] = 0;
  for (let j = 1; j <= ref.length; j += 1) {
    prev[j] = j * DELETE_PENALTY;
  }

  for (let i = 1; i <= heard.length; i += 1) {
    curr[0] = i * INSERT_PENALTY;
    const h = heard[i - 1];
    for (let j = 1; j <= ref.length; j += 1) {
      const diag = prev[j - 1] + phonemeMatchScore(h, ref[j - 1]);
      const up = prev[j] + INSERT_PENALTY;
      const left = curr[j - 1] + DELETE_PENALTY;
      curr[j] = Math.max(diag, up, left);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  let bestJ = 0;
  let bestScore = prev[0];
  for (let j = 1; j <= ref.length; j += 1) {
    if (prev[j] > bestScore) {
      bestScore = prev[j];
      bestJ = j;
    }
  }

  if (bestScore <= 0) {
    return { alignedRefCount: 0, score: bestScore };
  }
  return { alignedRefCount: bestJ, score: bestScore };
}

/**
 * Continuous phoneme-stream semi-global prefix aligner for live place tracking.
 */
export class TasmeeStreamTracker {
  private readonly slice: TasmeeReferenceSlice;
  private cursor = 0;
  private takeStartWordIndex = 0;
  private takeStartUnitIndex = 0;
  private maxAlignedUnitInTake = 0;
  private readonly revealed = new Set<string>();

  constructor(slice: TasmeeReferenceSlice, _options?: StreamTrackerOptions) {
    void _options;
    this.slice = slice;
  }

  /**
   * Anchors a new `model.listen()` take at the current cursor while preserving
   * the reciter's place and revealed words across pause/resume boundaries.
   */
  beginTake(): void {
    this.takeStartWordIndex = this.cursor;
    const startWord = this.slice.words[this.cursor];
    this.takeStartUnitIndex = startWord
      ? startWord.unitStart
      : this.slice.units.length;
    this.maxAlignedUnitInTake = this.takeStartUnitIndex;
  }

  pushChunk(chunk: TajweedChunk): StreamCursorSnapshot {
    const heard = extractHeardPhonemes(chunk);
    if (heard.length === 0 || this.cursor >= this.slice.words.length) {
      return this.snapshot();
    }

    const windowLen = Math.min(
      this.slice.units.length - this.takeStartUnitIndex,
      Math.max(heard.length + 24, 48),
    );
    const refWindow: number[] = [];
    for (let k = 0; k < windowLen; k += 1) {
      refWindow.push(this.slice.units[this.takeStartUnitIndex + k].tokenId);
    }

    const { alignedRefCount, score } = alignPhonemePrefix(heard, refWindow);
    if (score > 0 && alignedRefCount > 0) {
      const alignedGlobalUnit = this.takeStartUnitIndex + alignedRefCount;
      if (alignedGlobalUnit > this.maxAlignedUnitInTake) {
        this.maxAlignedUnitInTake = alignedGlobalUnit;
      }

      while (this.cursor < this.slice.words.length) {
        const word = this.slice.words[this.cursor];
        const neededEnd =
          chunk.decoded.isFinal && word.tokenIds.length >= 2
            ? word.unitEnd - 1
            : word.unitEnd;
        if (this.maxAlignedUnitInTake >= neededEnd) {
          this.revealed.add(word.wordKey);
          this.cursor += 1;
        } else {
          break;
        }
      }
    }

    return this.snapshot();
  }

  getTakeWordRange(): { startWordIndex: number; endWordIndex: number } {
    let endWordIndex = this.cursor;
    if (
      endWordIndex === this.takeStartWordIndex &&
      this.maxAlignedUnitInTake > this.takeStartUnitIndex
    ) {
      const lastUnit =
        this.slice.units[
          Math.min(this.slice.units.length - 1, this.maxAlignedUnitInTake - 1)
        ];
      if (lastUnit) {
        endWordIndex = Math.max(endWordIndex, lastUnit.rangeWordIndex + 1);
      }
    }
    return {
      startWordIndex: this.takeStartWordIndex,
      endWordIndex,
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
      revealedWordKeys: Array.from(this.revealed),
      pendingWarningWordKey: null,
      selfCorrectedWordKeys: [],
      isComplete: this.cursor >= this.slice.words.length,
    };
  }
}
