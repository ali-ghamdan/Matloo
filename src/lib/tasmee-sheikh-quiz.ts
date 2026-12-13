import {
  sliceReferenceByWordRange,
  type AyahRef,
  type TasmeeReferenceSlice,
} from "./tasmee-reference.ts";

export const SHEIKH_QUIZ_MIN_QUESTIONS = 4;
export const SHEIKH_QUIZ_MAX_QUESTIONS = 10;
export const SHEIKH_QUIZ_DEFAULT_QUESTIONS = 5;
export const SHEIKH_QUIZ_AYAHS_PER_QUESTION = 2;
export const SHEIKH_QUIZ_REVEAL_WORDS = 2;

export interface SheikhQuestion {
  readonly index: number;
  readonly startAyah: AyahRef;
  readonly endAyah: AyahRef;
  readonly ayahCount: number;
  readonly slice: TasmeeReferenceSlice;
  readonly preRevealedWordKeys: readonly string[];
}

export interface SheikhQuizOptions {
  readonly questionCount?: number;
  readonly ayahsPerQuestion?: number;
  readonly revealFirstWords?: boolean;
  readonly weakAyahKeys?: ReadonlySet<string>;
}

export interface SheikhQuizPlan {
  readonly questions: readonly SheikhQuestion[];
  readonly totalAyahsInRange: number;
}

interface AyahWordBounds {
  readonly ayah: AyahRef;
  readonly start: number;
  readonly end: number;
  readonly wordCount: number;
}

function clampQuestionCount(raw?: number): number {
  const value =
    typeof raw === "number" && Number.isFinite(raw)
      ? Math.round(raw)
      : SHEIKH_QUIZ_DEFAULT_QUESTIONS;
  return Math.min(
    SHEIKH_QUIZ_MAX_QUESTIONS,
    Math.max(SHEIKH_QUIZ_MIN_QUESTIONS, value),
  );
}

function buildAyahWordBounds(slice: TasmeeReferenceSlice): AyahWordBounds[] {
  const bounds: AyahWordBounds[] = [];
  if (slice.words.length === 0) {
    return bounds;
  }

  let runStart = 0;
  for (let i = 1; i <= slice.words.length; i += 1) {
    const prev = slice.words[i - 1];
    const curr = slice.words[i];
    if (!curr || curr.surah !== prev.surah || curr.ayah !== prev.ayah) {
      bounds.push({
        ayah: { surah: prev.surah, ayah: prev.ayah },
        start: runStart,
        end: i,
        wordCount: i - runStart,
      });
      runStart = i;
    }
  }
  return bounds;
}

function scoreCandidateStart(
  bounds: readonly AyahWordBounds[],
  idx: number,
  stratumCenter: number,
  weakAyahKeys?: ReadonlySet<string>,
): number {
  const entry = bounds[idx];
  const ayahKey = `${entry.ayah.surah}:${entry.ayah.ayah}`;
  let score = 0;

  if (weakAyahKeys?.has(ayahKey)) {
    score += 100;
  }
  if (entry.wordCount >= 3) {
    score += 20;
  }
  score += Math.min(10, entry.wordCount);
  // Slight tie-breaker favoring candidates near the stratum center for even spacing
  score -= Math.abs(idx - stratumCenter) * 0.01;
  return score;
}

/**
 * Generates stratified, non-overlapping multi-ayah questions across `fullSlice`
 * for `testing_sheikh` scattered-sections mode.
 */
export function generateSheikhQuestions(
  fullSlice: TasmeeReferenceSlice,
  options: SheikhQuizOptions = {},
): SheikhQuizPlan {
  const ayahBounds = buildAyahWordBounds(fullSlice);
  const totalAyahs = ayahBounds.length;
  if (totalAyahs === 0) {
    return { questions: [], totalAyahsInRange: 0 };
  }

  const targetCount = clampQuestionCount(options.questionCount);
  const ayahsPerQ = Math.max(
    1,
    Math.round(options.ayahsPerQuestion ?? SHEIKH_QUIZ_AYAHS_PER_QUESTION),
  );
  const revealFirstWords = options.revealFirstWords !== false;

  if (totalAyahs <= ayahsPerQ) {
    const qSlice = sliceReferenceByWordRange(fullSlice, 0, fullSlice.words.length);
    const firstAyahWords = ayahBounds[0].wordCount;
    const revealCount = revealFirstWords
      ? Math.min(SHEIKH_QUIZ_REVEAL_WORDS, Math.max(0, firstAyahWords - 1), qSlice.words.length)
      : 0;
    const preRevealedWordKeys = qSlice.words
      .slice(0, revealCount)
      .map((w) => w.wordKey);

    return {
      totalAyahsInRange: totalAyahs,
      questions: [
        {
          index: 0,
          startAyah: ayahBounds[0].ayah,
          endAyah: ayahBounds[totalAyahs - 1].ayah,
          ayahCount: totalAyahs,
          slice: qSlice,
          preRevealedWordKeys,
        },
      ],
    };
  }

  const maxNonOverlapping = Math.max(1, Math.floor(totalAyahs / ayahsPerQ));
  const actualCount = Math.min(targetCount, maxNonOverlapping);
  const usedAyahIndices = new Set<number>();
  const selectedStarts: number[] = [];

  for (let q = 0; q < actualCount; q += 1) {
    const stratumStart = Math.floor((q * totalAyahs) / actualCount);
    const stratumEndExclusive = Math.max(
      stratumStart + 1,
      Math.floor(((q + 1) * totalAyahs) / actualCount),
    );
    const maxAllowedStart = totalAyahs - ayahsPerQ;
    const searchStart = Math.min(stratumStart, maxAllowedStart);
    const searchEnd = Math.min(stratumEndExclusive - 1, maxAllowedStart);
    const stratumCenter = (searchStart + searchEnd) / 2;

    let bestIdx = -1;
    let bestScore = -Infinity;

    for (let idx = searchStart; idx <= searchEnd; idx += 1) {
      let overlaps = false;
      for (let offset = 0; offset < ayahsPerQ; offset += 1) {
        if (usedAyahIndices.has(idx + offset)) {
          overlaps = true;
          break;
        }
      }
      if (overlaps) {
        continue;
      }
      const s = scoreCandidateStart(
        ayahBounds,
        idx,
        stratumCenter,
        options.weakAyahKeys,
      );
      if (s > bestScore) {
        bestScore = s;
        bestIdx = idx;
      }
    }

    if (bestIdx < 0) {
      for (let idx = 0; idx <= maxAllowedStart; idx += 1) {
        let overlaps = false;
        for (let offset = 0; offset < ayahsPerQ; offset += 1) {
          if (usedAyahIndices.has(idx + offset)) {
            overlaps = true;
            break;
          }
        }
        if (!overlaps) {
          bestIdx = idx;
          break;
        }
      }
    }

    if (bestIdx >= 0) {
      for (let offset = 0; offset < ayahsPerQ; offset += 1) {
        usedAyahIndices.add(bestIdx + offset);
      }
      selectedStarts.push(bestIdx);
    }
  }

  selectedStarts.sort((a, b) => a - b);

  const questions: SheikhQuestion[] = selectedStarts.map((startIdx, qIndex) => {
    const endIdx = Math.min(totalAyahs - 1, startIdx + ayahsPerQ - 1);
    const wordStart = ayahBounds[startIdx].start;
    const wordEnd = ayahBounds[endIdx].end;
    const qSlice = sliceReferenceByWordRange(fullSlice, wordStart, wordEnd);
    const firstAyahWordCount = ayahBounds[startIdx].wordCount;
    const revealCount = revealFirstWords
      ? Math.min(SHEIKH_QUIZ_REVEAL_WORDS, firstAyahWordCount, qSlice.words.length)
      : 0;
    const preRevealedWordKeys = qSlice.words
      .slice(0, revealCount)
      .map((w) => w.wordKey);

    return {
      index: qIndex,
      startAyah: ayahBounds[startIdx].ayah,
      endAyah: ayahBounds[endIdx].ayah,
      ayahCount: endIdx - startIdx + 1,
      slice: qSlice,
      preRevealedWordKeys,
    };
  });

  return {
    questions,
    totalAyahsInRange: totalAyahs,
  };
}
