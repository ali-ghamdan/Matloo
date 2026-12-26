import {
  classifyWordPronunciation,
  consonantSimilarity,
  tokenSimilarity,
  type CalibratedFlag,
} from "./tasmee-feedback.ts";
import {
  TOKEN_CONSONANT_MAX,
  TOKEN_CONSONANT_MIN,
  TOKEN_IKHFA_NASAL,
  TOKEN_LONG_VOWEL_MAX,
  TOKEN_LONG_VOWEL_MIN,
  type TasmeeReferenceSlice,
} from "./tasmee-reference.ts";
import type { WindowSnrSummary } from "./tasmee-vad.ts";

export type TasmeeSensitivityPreset =
  | "strict"
  | "balanced"
  | "sensitive"
  | "very_sensitive";

export interface LiveSensitivityThresholds {
  readonly consSimThreshold: number;
  readonly fullSimThreshold: number;
  readonly enforceLongVowels: boolean;
}

export interface HafsEvaluationOptions {
  readonly sensitivity?: TasmeeSensitivityPreset;
  readonly detectTajweed?: boolean;
  readonly exemptLetters?: readonly string[];
  readonly isAyahEnd?: boolean;
  readonly hasPauseAfter?: boolean;
}

export interface HafsWordVerdict {
  readonly verdict: "correct" | "warning" | "wrong";
  readonly consSim: number;
  readonly fullSim: number;
  readonly ruleClass?: string;
}

const ARABIC_LETTER_TO_TOKEN_ID: Readonly<Record<string, number>> = {
  "ء": 2,
  "ب": 3,
  "ت": 4,
  "ث": 5,
  "ج": 6,
  "ح": 7,
  "خ": 8,
  "د": 9,
  "ذ": 10,
  "ر": 11,
  "ز": 12,
  "س": 13,
  "ش": 14,
  "ص": 15,
  "ض": 16,
  "ط": 17,
  "ظ": 18,
  "ع": 19,
  "غ": 20,
  "ف": 21,
  "ق": 22,
  "ك": 23,
  "ل": 24,
  "م": 25,
  "ن": 26,
  "ه": 27,
  "و": 28,
  "ي": 29,
};

/** Common articulation-impediment (اللثغة) substitution groups by token ID. */
const LISP_EQUIVALENCE_GROUPS: Readonly<Record<number, readonly number[]>> = {
  5: [13, 15], // ث <-> س، ص
  9: [16], // د <-> ض
  10: [12, 18], // ذ <-> ز، ظ
  11: [20, 24, 29], // ر <-> غ، ل، ي
  12: [10], // ز <-> ذ
  13: [5, 14, 15], // س <-> ث، ش، ص
  14: [13], // ش <-> س
  15: [5, 13], // ص <-> ث، س
  16: [9], // ض <-> د
  18: [10], // ظ <-> ذ
  20: [11], // غ <-> ر
  22: [23], // ق <-> ك
  24: [11], // ل <-> ر
  29: [11], // ي <-> ر
};

const FATHA_TOKEN_ID = 31;
const NOON_TOKEN_ID = 26;
const ALIF_MADD_TOKEN_ID = 34;

const LONG_TO_SHORT_VOWEL_MAP: Readonly<Record<number, number>> = {
  34: 31, // alif madd -> fatha
  35: 32, // ya madd -> kasra
  36: 33, // waw madd -> damma
};

function isLongVowel(id: number): boolean {
  return id >= TOKEN_LONG_VOWEL_MIN && id <= TOKEN_LONG_VOWEL_MAX;
}

function isConsonant(id: number): boolean {
  return id >= TOKEN_CONSONANT_MIN && id <= TOKEN_CONSONANT_MAX;
}

export function getLiveThresholdsForSensitivity(
  sensitivity: TasmeeSensitivityPreset = "strict",
  detectTajweed = false,
): LiveSensitivityThresholds {
  switch (sensitivity) {
    case "strict":
      return {
        consSimThreshold: 0.68,
        fullSimThreshold: 0.78,
        enforceLongVowels: detectTajweed,
      };
    case "balanced":
      return {
        consSimThreshold: 0.75,
        fullSimThreshold: 0.85,
        enforceLongVowels: detectTajweed,
      };
    case "sensitive":
      return {
        consSimThreshold: 0.8,
        fullSimThreshold: 0.88,
        enforceLongVowels: detectTajweed,
      };
    case "very_sensitive":
      return {
        consSimThreshold: 0.85,
        fullSimThreshold: 0.92,
        enforceLongVowels: detectTajweed,
      };
  }
}

export function resolveExemptConsonantIds(
  exemptLetters: readonly string[] = [],
): ReadonlySet<number> {
  const ids = new Set<number>();
  for (let i = 0; i < exemptLetters.length; i += 1) {
    const ch = exemptLetters[i].trim();
    const mapped = ARABIC_LETTER_TO_TOKEN_ID[ch];
    if (mapped !== undefined) {
      ids.add(mapped);
    }
  }
  return ids;
}

export function isAyahEndWord(
  slice: TasmeeReferenceSlice,
  wordIndex: number,
): boolean {
  const current = slice.words[wordIndex];
  if (!current) {
    return false;
  }
  const next = slice.words[wordIndex + 1];
  if (!next) {
    return true;
  }
  return next.surah !== current.surah || next.ayah !== current.ayah;
}

/**
 * Normalizes Hafs pause-form tanween mansoob (`[fatha, noon/ikhfa]` -> `[alif_madd]`)
 * when pausing at an ayah boundary or breath stop.
 */
export function normalizeHafsPauseTokens(
  tokens: readonly number[],
  allowPauseNormalization: boolean,
): number[] {
  if (!allowPauseNormalization || tokens.length < 2) {
    return tokens.slice();
  }
  const last = tokens[tokens.length - 1];
  const prev = tokens[tokens.length - 2];
  if (
    prev === FATHA_TOKEN_ID &&
    (last === NOON_TOKEN_ID || last === TOKEN_IKHFA_NASAL)
  ) {
    return [...tokens.slice(0, tokens.length - 2), ALIF_MADD_TOKEN_ID];
  }
  return tokens.slice();
}

/**
 * Aligns `heardIds` against `expectedIds` for exempted اللثغة consonants:
 * where an expected consonant is exempted and the heard consonant is in its
 * articulation-impediment equivalence group, maps the heard token to the expected
 * token in the comparison copy.
 */
export function applyLispExemptionsToTokens(
  heardIds: readonly number[],
  expectedIds: readonly number[],
  exemptConsonantIds: ReadonlySet<number>,
): number[] {
  if (exemptConsonantIds.size === 0 || heardIds.length === 0 || expectedIds.length === 0) {
    return heardIds.slice();
  }

  const m = heardIds.length;
  const n = expectedIds.length;
  const cols = n + 1;
  const dp = new Int32Array((m + 1) * cols);

  for (let i = 1; i <= m; i += 1) dp[i * cols] = i;
  for (let j = 1; j <= n; j += 1) dp[j] = j;

  for (let i = 1; i <= m; i += 1) {
    const heard = heardIds[i - 1];
    for (let j = 1; j <= n; j += 1) {
      const exp = expectedIds[j - 1];
      const isEquivalent =
        heard === exp ||
        (exemptConsonantIds.has(exp) &&
          isConsonant(heard) &&
          Boolean(LISP_EQUIVALENCE_GROUPS[exp]?.includes(heard)));
      const subCost = dp[(i - 1) * cols + (j - 1)] + (isEquivalent ? 0 : 1);
      const delCost = dp[(i - 1) * cols + j] + 1;
      const insCost = dp[i * cols + (j - 1)] + 1;
      dp[i * cols + j] = Math.min(subCost, delCost, insCost);
    }
  }

  const out = heardIds.slice();
  let i = m;
  let j = n;
  while (i > 0 && j > 0) {
    const heard = heardIds[i - 1];
    const exp = expectedIds[j - 1];
    const equivalents = LISP_EQUIVALENCE_GROUPS[exp];
    const isExemptMatch =
      heard !== exp &&
      exemptConsonantIds.has(exp) &&
      isConsonant(heard) &&
      Boolean(equivalents?.includes(heard));
    const cur = dp[i * cols + j];
    const diagCost = dp[(i - 1) * cols + (j - 1)] + (heard === exp || isExemptMatch ? 0 : 1);

    if (cur === diagCost) {
      if (isExemptMatch) {
        out[i - 1] = exp;
      }
      i -= 1;
      j -= 1;
    } else if (cur === dp[(i - 1) * cols + j] + 1) {
      i -= 1;
    } else {
      j -= 1;
    }
  }
  return out;
}

/**
 * Measures consonant similarity solely to follow the reciter's position.
 * This is not a pronunciation verdict and must never produce a feedback flag.
 */
export function measureWordPositionSimilarity(
  heardIds: readonly number[],
  expectedIds: readonly number[],
  options: Pick<HafsEvaluationOptions, "exemptLetters" | "isAyahEnd" | "hasPauseAfter"> = {},
): number {
  const pauseAllowed = Boolean(options.isAyahEnd || options.hasPauseAfter);
  const normExpected = normalizeHafsPauseTokens(expectedIds, pauseAllowed);
  const normHeard = applyLispExemptionsToTokens(
    normalizeHafsPauseTokens(heardIds, pauseAllowed),
    normExpected,
    resolveExemptConsonantIds(options.exemptLetters),
  );
  return consonantSimilarity(normHeard, normExpected);
}

export function classifyWordWithHafsRules(
  heardIds: readonly number[],
  expectedIds: readonly number[],
  options: HafsEvaluationOptions = {},
): HafsWordVerdict {
  const sensitivity = options.sensitivity ?? "strict";
  const detectTajweed = options.detectTajweed ?? false;
  const thresholds = getLiveThresholdsForSensitivity(sensitivity, detectTajweed);
  const exemptIds = resolveExemptConsonantIds(options.exemptLetters);
  const pauseAllowed = Boolean(options.isAyahEnd || options.hasPauseAfter);

  const normExpected = normalizeHafsPauseTokens(expectedIds, pauseAllowed);
  const normHeardBase = normalizeHafsPauseTokens(heardIds, pauseAllowed);
  const normHeard = applyLispExemptionsToTokens(
    normHeardBase,
    normExpected,
    exemptIds,
  );

  const consSim = consonantSimilarity(normHeard, normExpected);
  const fullSim = tokenSimilarity(normHeard, normExpected);

  if (consSim < thresholds.consSimThreshold) {
    const fallback = classifyWordPronunciation(normHeard, normExpected);
    return {
      verdict: fallback.verdict === "wrong" ? "wrong" : "warning",
      consSim,
      fullSim,
      ruleClass: fallback.ruleClass ?? "cons_sub",
    };
  }

  const heardLongCount = normHeard.filter(isLongVowel).length;
  const expectedLongCount = normExpected.filter(isLongVowel).length;
  const longMismatch = heardLongCount !== expectedLongCount;

  // Madd Arid tolerance at ayah-end / pause in memorization mode
  const allowMaddArid = pauseAllowed && !detectTajweed;

  if (
    fullSim >= thresholds.fullSimThreshold &&
    (!thresholds.enforceLongVowels || !longMismatch || allowMaddArid)
  ) {
    return { verdict: "correct", consSim, fullSim };
  }

  if (!detectTajweed && fullSim >= thresholds.fullSimThreshold - 0.08) {
    return { verdict: "correct", consSim, fullSim };
  }

  // If the only difference is short vs long vowel at a Madd Arid pause in memorization mode
  if (allowMaddArid && longMismatch && consSim >= thresholds.consSimThreshold) {
    const normalizeVowelLen = (id: number): number =>
      isLongVowel(id) ? (LONG_TO_SHORT_VOWEL_MAP[id] ?? id) : id;
    const heardNoLongLen = normHeard.map(normalizeVowelLen);
    const expNoLongLen = normExpected.map(normalizeVowelLen);
    if (tokenSimilarity(heardNoLongLen, expNoLongLen) >= thresholds.fullSimThreshold) {
      return { verdict: "correct", consSim, fullSim };
    }
  }

  return {
    verdict: "warning",
    consSim,
    fullSim,
    ruleClass: longMismatch ? "long_to_short" : "vowel_sub",
  };
}

export function filterPostTakeFlagsWithHafsRules(
  flags: readonly CalibratedFlag[],
  slice: TasmeeReferenceSlice,
  options: {
    readonly detectTajweed?: boolean;
    readonly exemptLetters?: readonly string[];
  } = {},
): CalibratedFlag[] {
  const detectTajweed = options.detectTajweed ?? false;
  const exemptIds = resolveExemptConsonantIds(options.exemptLetters);

  return flags.filter((flag) => {
    if (flag.kind === "gemination" || flag.ruleClass === "gemination") {
      return false;
    }

    const word = slice.words[flag.rangeWordIndex];
    if (!word) {
      return true;
    }

    // Exempt اللثغة consonant substitutions/deletions
    if (
      exemptIds.size > 0 &&
      (flag.ruleClass === "cons_sub" || flag.ruleClass === "cons_del") &&
      flag.expectedUnits.some((id) => exemptIds.has(id))
    ) {
      return false;
    }

    // Exempt tanween mansoob pause & madd arid at ayah end
    if (isAyahEndWord(slice, flag.rangeWordIndex)) {
      if (flag.kind === "qalqalah" || flag.ruleClass === "qalqalah") {
        return false;
      }

      const expLen = word.tokenIds.length;
      const isTanweenMansoobEnd =
        expLen >= 2 &&
        word.tokenIds[expLen - 2] === FATHA_TOKEN_ID &&
        (word.tokenIds[expLen - 1] === NOON_TOKEN_ID ||
          word.tokenIds[expLen - 1] === TOKEN_IKHFA_NASAL);

      if (
        isTanweenMansoobEnd &&
        (flag.ruleClass === "cons_del" ||
          flag.ruleClass === "cons_sub" ||
          flag.ruleClass === "short_to_long")
      ) {
        return false;
      }

      if (
        !detectTajweed &&
        (flag.ruleClass === "short_to_long" ||
          flag.ruleClass === "long_to_short")
      ) {
        return false;
      }
    }

    return true;
  });
}

export function resolveSnrUncertainty(
  snrSummary: WindowSnrSummary | null | undefined,
): { readonly isUncertain: boolean; readonly snrDb?: number } {
  if (!snrSummary || snrSummary.sampleCount === 0) {
    return { isUncertain: false };
  }
  return {
    isUncertain: snrSummary.uncertain,
    snrDb: snrSummary.meanSnrDb,
  };
}
