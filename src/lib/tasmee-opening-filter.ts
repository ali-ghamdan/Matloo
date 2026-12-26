import type { TajweedChunk } from "@quran-lab/tajweedformer";
import { consonantSimilarity } from "./tasmee-feedback.ts";
import {
  TOKEN_BLANK,
  TOKEN_CONSONANT_MAX,
  TOKEN_CONSONANT_MIN,
  TOKEN_WORD_BAR,
  type AyahStartPrefix,
} from "./tasmee-reference.ts";

/**
 * Consonant-only templates for the opening formulas commonly recited before
 * any surah in free recitation. Matching on consonants keeps detection robust
 * to vowel length / tajweed variation across reciters.
 */
const ISTIADHAH_WORDS: readonly (readonly number[])[] = [
  [2, 19, 28, 10], // أعوذ (ء ع و ذ)
  [3, 24, 27], // بالله (ب ل ه)
  [25, 26], // من (م ن)
  [14, 29, 17, 26], // الشيطان (ش ي ط ن)
  [11, 6, 29, 25], // الرجيم (ر ج ي م)
];

const FALLBACK_BASMALAH_WORDS: readonly (readonly number[])[] = [
  [3, 13, 25], // بسم (ب س م)
  [24, 27], // الله (ل ه)
  [11, 7, 25, 26], // الرحمن (ر ح م ن)
  [11, 7, 29, 25], // الرحيم (ر ح ي م)
];

const AL_HAMD_FIRST_WORD: readonly number[] = [24, 7, 25, 9]; // الحمد (ل ح م د)

const WORD_CONS_THRESHOLD = 0.72;
const PARTIAL_CONS_THRESHOLD = 0.68;

function extractConsonants(tokens: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const id = tokens[i];
    if (id >= TOKEN_CONSONANT_MIN && id <= TOKEN_CONSONANT_MAX) {
      out.push(id);
    }
  }
  return out;
}

function collapseRepeats(ids: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < ids.length; i += 1) {
    if (i === 0 || ids[i] !== ids[i - 1]) {
      out.push(ids[i]);
    }
  }
  return out;
}

interface PhraseMatchResult {
  readonly status: "none" | "partial" | "full";
  readonly consumedTokens: number;
}

/**
 * Matches a multi-word consonant phrase at the start of `phonemes`, returning
 * the index in `phonemes` immediately after the matched phrase.
 */
function matchOpeningPhrase(
  phonemes: readonly number[],
  phraseWords: readonly (readonly number[])[],
  isFinal: boolean,
): PhraseMatchResult {
  if (phonemes.length === 0) {
    return { status: "none", consumedTokens: 0 };
  }

  const targetCons = collapseRepeats(phraseWords.flat());
  const streamCons: number[] = [];
  const streamConsEndIdx: number[] = [];
  for (let i = 0; i < phonemes.length; i += 1) {
    const id = phonemes[i];
    if (id >= TOKEN_CONSONANT_MIN && id <= TOKEN_CONSONANT_MAX) {
      if (streamCons.length === 0 || streamCons[streamCons.length - 1] !== id) {
        streamCons.push(id);
        streamConsEndIdx.push(i + 1);
      } else {
        streamConsEndIdx[streamConsEndIdx.length - 1] = i + 1;
      }
    }
  }

  if (streamCons.length === 0) {
    return isFinal
      ? { status: "none", consumedTokens: 0 }
      : { status: "partial", consumedTokens: 0 };
  }

  // Require the first consonant of the phrase to appear near the very start
  const firstWindow = streamCons.slice(0, 3);
  if (!firstWindow.includes(targetCons[0])) {
    return { status: "none", consumedTokens: 0 };
  }

  // Still streaming inside the opening phrase?
  if (streamCons.length < targetCons.length) {
    const prefixSim = consonantSimilarity(
      streamCons,
      targetCons.slice(0, streamCons.length),
    );
    if (!isFinal && prefixSim >= PARTIAL_CONS_THRESHOLD) {
      return { status: "partial", consumedTokens: 0 };
    }
    return { status: "none", consumedTokens: 0 };
  }

  // Search a narrow length window around targetCons.length for the best cut
  const minLen = Math.max(1, targetCons.length - 2);
  const maxLen = Math.min(streamCons.length, targetCons.length + 2);
  let bestLen = -1;
  let bestSim = -1;
  for (let len = minLen; len <= maxLen; len += 1) {
    const sim = consonantSimilarity(streamCons.slice(0, len), targetCons);
    if (
      sim > bestSim ||
      (Math.abs(sim - bestSim) < 1e-9 &&
        Math.abs(len - targetCons.length) < Math.abs(bestLen - targetCons.length))
    ) {
      bestSim = sim;
      bestLen = len;
    }
  }

  if (bestLen > 0 && bestSim >= WORD_CONS_THRESHOLD) {
    let consumed = streamConsEndIdx[bestLen - 1] ?? 0;
    // Advance past any trailing vowels attached to the final consonant
    while (
      consumed < phonemes.length &&
      !(phonemes[consumed] >= TOKEN_CONSONANT_MIN &&
        phonemes[consumed] <= TOKEN_CONSONANT_MAX)
    ) {
      consumed += 1;
    }
    return { status: "full", consumedTokens: consumed };
  }

  return { status: "none", consumedTokens: 0 };
}

function getBasmalahWords(
  ayahPrefixes: readonly AyahStartPrefix[],
): readonly (readonly number[])[] {
  const fatihah1 = ayahPrefixes.find((p) => p.surah === 1 && p.ayah === 1);
  if (fatihah1 && fatihah1.words.length >= 4) {
    return fatihah1.words.map((w) => collapseRepeats(extractConsonants(w.tokenIds)));
  }
  return FALLBACK_BASMALAH_WORDS;
}

function startsWithAlHamd(
  phonemes: readonly number[],
  ayahPrefixes: readonly AyahStartPrefix[],
  isFinal: boolean,
): "none" | "wait" | "yes" {
  const fatihah2 = ayahPrefixes.find((p) => p.surah === 1 && p.ayah === 2);
  const firstWord =
    fatihah2 && fatihah2.words[0]
      ? collapseRepeats(extractConsonants(fatihah2.words[0].tokenIds))
      : AL_HAMD_FIRST_WORD;

  const cons = collapseRepeats(extractConsonants(phonemes));
  if (cons.length === 0) {
    return isFinal ? "none" : "wait";
  }
  if (cons.length < firstWord.length) {
    const partial = consonantSimilarity(cons, firstWord.slice(0, cons.length));
    return !isFinal && partial >= PARTIAL_CONS_THRESHOLD ? "wait" : "none";
  }
  const sim = consonantSimilarity(cons.slice(0, firstWord.length), firstWord);
  return sim >= WORD_CONS_THRESHOLD ? "yes" : "none";
}

export type OpeningFilterResult =
  | { readonly status: "wait"; readonly skipOffset: number }
  | { readonly status: "ready"; readonly skipOffset: number }
  | {
      readonly status: "lock_fatihah";
      readonly surah: 1;
      readonly ayah: 1;
      readonly skipOffset: number;
    };

/**
 * Strips leading isti'adhah (`أعوذ بالله من الشيطان الرجيم`) and handles
 * leading basmalah (`بسم الله الرحمن الرحيم`) in free recitation:
 * - Isti'adhah is always skipped.
 * - Basmalah waits for the next word: if it matches Al-Fatihah 1:2 (`الحمد`),
 *   locks onto `1:1`; otherwise skips the basmalah so ayah discovery runs on
 *   the actual surah opening (e.g. `القارعة` -> 101:1).
 */
export function filterFreeRecitationOpening(
  phonemes: readonly number[],
  isFinal: boolean,
  ayahPrefixes: readonly AyahStartPrefix[],
): OpeningFilterResult {
  let skipOffset = 0;

  // 1. Optional isti'adhah
  const ist = matchOpeningPhrase(phonemes, ISTIADHAH_WORDS, isFinal);
  if (ist.status === "partial") {
    return { status: "wait", skipOffset: 0 };
  }
  if (ist.status === "full") {
    skipOffset = ist.consumedTokens;
  }

  const afterIst = phonemes.slice(skipOffset);
  if (afterIst.length === 0) {
    return isFinal
      ? { status: "ready", skipOffset }
      : { status: "wait", skipOffset };
  }

  // 2. Optional basmalah
  const basmalahWords = getBasmalahWords(ayahPrefixes);
  const bas = matchOpeningPhrase(afterIst, basmalahWords, isFinal);
  if (bas.status === "partial") {
    return { status: "wait", skipOffset };
  }
  if (bas.status === "full") {
    const afterBas = afterIst.slice(bas.consumedTokens);
    const alHamd = startsWithAlHamd(afterBas, ayahPrefixes, isFinal);
    if (alHamd === "wait") {
      return { status: "wait", skipOffset };
    }
    if (alHamd === "yes") {
      return { status: "lock_fatihah", surah: 1, ayah: 1, skipOffset };
    }
    // Basmalah was an opener before another surah: skip it cleanly
    skipOffset += bas.consumedTokens;
  }

  return { status: "ready", skipOffset };
}

/**
 * Returns a view of `chunk` with the first `skipOffset` settled phonemes
 * removed so skipped isti'adhah/basmalah tokens never enter the word tracker.
 */
export function sliceSettledPhonemes(
  phonemes: readonly number[],
  hasBoundaryAfter: readonly boolean[],
  skipOffset: number,
): { phonemes: number[]; hasBoundaryAfter: boolean[] } {
  if (skipOffset <= 0) {
    return {
      phonemes: phonemes.slice(),
      hasBoundaryAfter: hasBoundaryAfter.slice(),
    };
  }
  return {
    phonemes: phonemes.slice(skipOffset),
    hasBoundaryAfter: hasBoundaryAfter.slice(skipOffset),
  };
}

/**
 * Returns a copy of `chunk` with the first `skipOffset` non-blank,
 * non-word-bar tokens removed from `decoded.tokens`. `decoded.settled`
 * is adjusted for the removed settled tokens and `decoded.words` is
 * cleared so `extractStreamPhonemes` cannot fall back to unsliced tokens.
 */
export function sliceChunkByPhonemeOffset(
  chunk: TajweedChunk,
  skipOffset: number,
): TajweedChunk {
  if (skipOffset <= 0) {
    return chunk;
  }

  const decoded = chunk.decoded;
  const isFinal = decoded.isFinal;
  const settledCount = isFinal
    ? decoded.tokens.length
    : Math.max(0, Math.min(decoded.settled, decoded.tokens.length));

  if (decoded.tokens.length === 0) {
    let remaining = skipOffset;
    const words = decoded.words
      .map((word) => {
        const tokens = word.tokens.filter((token) => {
          const isPhoneme =
            token.id !== TOKEN_BLANK && token.id !== TOKEN_WORD_BAR;
          if (isPhoneme && remaining > 0) {
            remaining -= 1;
            return false;
          }
          return true;
        });
        return { ...word, tokens };
      })
      .filter((word) => word.tokens.length > 0);
    return { ...chunk, decoded: { ...decoded, words } };
  }

  let remaining = skipOffset;
  let removedFromSettled = 0;
  const tokens: TajweedChunk["decoded"]["tokens"] = [];
  for (let i = 0; i < decoded.tokens.length; i += 1) {
    const token = decoded.tokens[i];
    const isPhoneme =
      token.id !== TOKEN_BLANK && token.id !== TOKEN_WORD_BAR;
    if (isPhoneme && remaining > 0) {
      remaining -= 1;
      if (i < settledCount) {
        removedFromSettled += 1;
      }
      continue;
    }
    tokens.push(token);
  }

  return {
    ...chunk,
    decoded: {
      ...decoded,
      tokens,
      words: [],
      settled: isFinal
        ? tokens.length
        : Math.max(0, settledCount - removedFromSettled),
    },
  };
}
