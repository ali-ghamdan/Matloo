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
  TOKEN_CONSONANT_MAX,
  TOKEN_CONSONANT_MIN,
  TOKEN_IKHFA_NASAL,
  TOKEN_LONG_VOWEL_MAX,
  TOKEN_LONG_VOWEL_MIN,
  TOKEN_SHORT_VOWEL_MAX,
  TOKEN_SHORT_VOWEL_MIN,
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

function tokenSimilarity(
  heardIds: readonly number[],
  expectedIds: readonly number[],
): number {
  if (expectedIds.length === 0 || heardIds.length === 0) {
    return 0;
  }
  const m = heardIds.length;
  const n = expectedIds.length;
  const prev = new Int32Array(n + 1);
  const curr = new Int32Array(n + 1);

  for (let j = 0; j <= n; j += 1) {
    prev[j] = j;
  }

  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const cost = heardIds[i - 1] === expectedIds[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    prev.set(curr);
  }

  const maxLen = Math.max(m, n);
  return 1 - prev[n] / maxLen;
}

/**
 * Real-time streaming cursor tracker driven by `chunk.decoded.words` every 320 ms.
 * Holds cursor on silence/Waqf, supports bounded backward self-correction within
 * the active ayah, and supports `"holdOnMistake"` gating.
 */
export class TasmeeStreamTracker {
  private readonly slice: TasmeeReferenceSlice;
  private readonly holdOnMistake: boolean;
  private readonly lookback: number;
  private cursor = 0;
  private processedDecodedWords = 0;
  private pendingWarningWordKey: string | null = null;
  private readonly revealed = new Set<string>();
  private readonly selfCorrected = new Set<string>();

  constructor(slice: TasmeeReferenceSlice, options?: StreamTrackerOptions) {
    this.slice = slice;
    this.holdOnMistake = options?.holdOnMistake ?? false;
    this.lookback = options?.selfCorrectionLookback ?? 3;
  }

  /**
   * Resets per-take decoded word offset before starting a new `model.listen()`
   * take while preserving the reciter's cursor and revealed words across
   * pause/resume boundaries.
   */
  beginTake(): void {
    this.processedDecodedWords = 0;
  }

  pushChunk(chunk: TajweedChunk): StreamCursorSnapshot {
    const decoded = chunk.decoded;
    if (!chunk.speech && !decoded.isFinal) {
      return this.snapshot();
    }

    const committableCount = decoded.isFinal
      ? decoded.words.length
      : Math.max(0, decoded.words.length - 1);

    for (let w = this.processedDecodedWords; w < committableCount; w += 1) {
      if (this.cursor >= this.slice.words.length) {
        break;
      }

      const heardTokenIds = decoded.words[w].tokens.map((t) => t.id);
      this.consumeHeardWord(heardTokenIds);
    }

    this.processedDecodedWords = Math.max(
      this.processedDecodedWords,
      committableCount,
    );

    return this.snapshot();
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
      pendingWarningWordKey: this.pendingWarningWordKey,
      selfCorrectedWordKeys: Array.from(this.selfCorrected),
      isComplete: this.cursor >= this.slice.words.length,
    };
  }

  private consumeHeardWord(heardIds: readonly number[]): void {
    const expected = this.slice.words[this.cursor];
    if (!expected) {
      return;
    }

    const matchScore = tokenSimilarity(heardIds, expected.tokenIds);
    if (matchScore >= 0.55) {
      if (this.pendingWarningWordKey === expected.wordKey) {
        this.selfCorrected.add(expected.wordKey);
        this.pendingWarningWordKey = null;
      }
      this.revealed.add(expected.wordKey);
      this.cursor += 1;
      return;
    }

    const minLookback = Math.max(0, this.cursor - this.lookback);
    for (let back = this.cursor - 1; back >= minLookback; back -= 1) {
      const prevWord = this.slice.words[back];
      if (prevWord.surah !== expected.surah || prevWord.ayah !== expected.ayah) {
        break;
      }
      if (tokenSimilarity(heardIds, prevWord.tokenIds) >= 0.65) {
        if (this.pendingWarningWordKey) {
          this.selfCorrected.add(this.pendingWarningWordKey);
          this.pendingWarningWordKey = null;
        }
        return;
      }
    }

    if (!this.holdOnMistake && this.cursor + 1 < this.slice.words.length) {
      const nextWord = this.slice.words[this.cursor + 1];
      if (tokenSimilarity(heardIds, nextWord.tokenIds) >= 0.65) {
        this.pendingWarningWordKey = expected.wordKey;
        this.revealed.add(expected.wordKey);
        this.revealed.add(nextWord.wordKey);
        this.cursor += 2;
        return;
      }
    }

    this.pendingWarningWordKey = expected.wordKey;
    if (!this.holdOnMistake) {
      this.revealed.add(expected.wordKey);
      this.cursor += 1;
    }
  }
}
