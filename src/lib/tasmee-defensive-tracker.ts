import type { TajweedChunk } from "@quran-lab/tajweedformer";
import {
  extractStreamPhonemes,
  tokenSimilarity,
  type ActivePhonemePosition,
  type WordTimingSpan,
} from "./tasmee-feedback.ts";
import {
  classifyWordWithHafsRules,
  getLiveThresholdsForSensitivity,
  isAyahEndWord,
  resolveSnrUncertainty,
  type TasmeeSensitivityPreset,
} from "./tasmee-hafs-rules.ts";
import {
  TOKEN_CONSONANT_MAX,
  TOKEN_CONSONANT_MIN,
  type AyahStartPrefix,
  type ReferenceUnit,
  type ReferenceWord,
  type TasmeeReferenceSlice,
} from "./tasmee-reference.ts";
import {
  TasmeeStateMachine,
  type TasmeeStateMachineOptions,
  type TasmeeStateMachineSnapshot,
} from "./tasmee-state-machine.ts";
import {
  SpeakingRateTracker,
  evaluateRelativeDuration,
  isLongVowelToken,
  isShortVowelToken,
  type SpeakingRateSnapshot,
} from "./tasmee-speaking-rate.ts";
import type { WindowSnrSummary } from "./tasmee-vad.ts";

export interface DefensiveTrackerOptions extends TasmeeStateMachineOptions {
  readonly sensitivity?: TasmeeSensitivityPreset;
  readonly detectTajweed?: boolean;
  readonly exemptLetters?: readonly string[];
  readonly evaluateWindowSnr?: (startMs: number, endMs: number) => WindowSnrSummary;
  readonly holdOnMistake?: boolean;
  readonly maxAttempts?: number;
  readonly backtrackLookbackWords?: number;
  readonly lookaheadWindowWords?: number;
  readonly lookaheadConsonantThreshold?: number;
  readonly backtrackConsonantThreshold?: number;
  readonly autoNudgeOnSilenceMs?: number;
  readonly autoPeekOnSilenceMs?: number;
  readonly freeRecitation?: boolean;
}

export type DefensiveRecitationEventKind =
  | "correct"
  | "self_corrected"
  | "warning"
  | "wrong_retry"
  | "wrong_skip"
  | "lookahead_skip"
  | "backtrack_resync"
  | "peek";

export interface DefensiveRecitationEvent {
  readonly seq: number;
  readonly kind: DefensiveRecitationEventKind;
  readonly wordKey: string;
  readonly attempt: number;
  readonly ruleClass?: string;
  readonly heardTokenIds?: readonly number[];
  readonly skippedWordKeys?: readonly string[];
  readonly startMs?: number;
  readonly endMs?: number;
}

export interface DefensiveTrackerSnapshot extends TasmeeStateMachineSnapshot {
  readonly attemptsOnCurrentWord: number;
  readonly trailingHeardPhonemes: readonly number[];
  readonly wordTimings: Readonly<Record<string, WordTimingSpan>>;
  readonly lastEvent: DefensiveRecitationEvent | null;
  readonly speakingRate: SpeakingRateSnapshot;
  readonly activePhoneme: ActivePhonemePosition | null;
}

export interface SilenceHintResult {
  readonly action: "none" | "nudge" | "peek";
  readonly wordKey: string | null;
  readonly snapshot: DefensiveTrackerSnapshot;
}

export interface PeekNextAyahResult {
  readonly wordKey: string | null;
  readonly snapshot: DefensiveTrackerSnapshot;
}

interface WordMatchCandidate {
  readonly bestL: number;
  readonly candidate: number[];
  readonly verdict: "correct" | "warning" | "wrong";
  readonly ruleClass?: string;
  readonly consSim: number;
  readonly isReady: boolean;
}

const DEFAULT_BACKTRACK_LOOKBACK_WORDS = 12;
const BACKTRACK_SECOND_WORD_MIN_CONS_SIM = 0.75;
const BACKTRACK_DISTINCTIVE_START_MIN_TOKENS = 6;
const BACKTRACK_DISTINCTIVE_START_MIN_CONSONANTS = 3;
const BACKTRACK_DISTINCTIVE_START_MIN_CONS_SIM = 0.85;
const FREE_LOCK_MAX_CANDIDATES = 3;
const FREE_LOCK_CONTINUATION_MIN_CONS_SIM = 0.75;

interface FreeAyahCandidate {
  readonly sIdx: number;
  readonly startSurah: number;
  readonly startAyah: number;
  matchedWords: number;
  heardPos: number;
  totalScore: number;
  eliminated: boolean;
}

function isLongDistinctiveAyahStart(word: ReferenceWord): boolean {
  if (word.wordNumber !== 1 || word.tokenIds.length < BACKTRACK_DISTINCTIVE_START_MIN_TOKENS) {
    return false;
  }
  let consonantCount = 0;
  for (let i = 0; i < word.tokenIds.length; i += 1) {
    const id = word.tokenIds[i];
    if (id >= TOKEN_CONSONANT_MIN && id <= TOKEN_CONSONANT_MAX) {
      consonantCount += 1;
    }
  }
  return consonantCount >= BACKTRACK_DISTINCTIVE_START_MIN_CONSONANTS;
}

function shouldPromoteTimingWarning(
  heardIds: readonly number[],
  expectedIds: readonly number[],
  heardSpans: readonly { readonly firstMs: number; readonly lastMs: number }[],
  ruleClass: string | undefined,
  rate: SpeakingRateSnapshot,
): boolean {
  if (
    !rate.hasReliableEstimate ||
    (ruleClass !== "long_to_short" && ruleClass !== "short_to_long")
  ) {
    return false;
  }

  const expVowels = expectedIds.filter((id) => isShortVowelToken(id) || isLongVowelToken(id));
  const heardVowelIndices: number[] = [];
  for (let i = 0; i < heardIds.length && i < heardSpans.length; i += 1) {
    if (isShortVowelToken(heardIds[i]) || isLongVowelToken(heardIds[i])) {
      heardVowelIndices.push(i);
    }
  }
  if (expVowels.length === 0 || expVowels.length !== heardVowelIndices.length) {
    return false;
  }

  for (let v = 0; v < expVowels.length; v += 1) {
    const span = heardSpans[heardVowelIndices[v]];
    const durMs = span ? span.lastMs - span.firstMs : 0;
    const kind = isLongVowelToken(expVowels[v]) ? "long_vowel" : "short_vowel";
    const check = evaluateRelativeDuration(kind, durMs, rate);
    if (!check.confident || !check.isValidForPace) {
      return false;
    }
  }
  return true;
}

function findBestWordCandidate(
  tail: readonly number[],
  expected: ReferenceWord,
  hasBoundaryAfter: readonly boolean[],
  consumedOffset: number,
  isFinal: boolean,
  hafsOptions: {
    readonly sensitivity: TasmeeSensitivityPreset;
    readonly detectTajweed: boolean;
    readonly exemptLetters: readonly string[];
    readonly isAyahEnd: boolean;
  },
): WordMatchCandidate {
  const expectedLen = expected.tokenIds.length;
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
  const boundaryAfterBest =
    hasBoundaryAfter[consumedOffset + bestL - 1] ?? false;
  const { verdict, ruleClass, consSim } = classifyWordWithHafsRules(
    candidate,
    expected.tokenIds,
    {
      ...hafsOptions,
      hasPauseAfter: boundaryAfterBest,
    },
  );
  const fullExact =
    bestL >= expectedLen &&
    tokenSimilarity(candidate, expected.tokenIds) >= 0.95;
  const isReady =
    tail.length > bestL || boundaryAfterBest || isFinal || fullExact;

  return {
    bestL,
    candidate,
    verdict,
    ruleClass,
    consSim,
    isReady,
  };
}

export type UniqueAyahMatch =
  | { status: "none" }
  | { status: "wait" }
  | { status: "unique"; surah: number; ayah: number };

/**
 * Quran-wide auto-detect: matches settled phonemes against every ayah-start
 * prefix and returns the starting ayah only when exactly one candidate
 * survives. Ambiguous mutashabihat openings defer ("wait") while streaming.
 */
export function matchUniqueStartingAyah(
  phonemes: readonly number[],
  hasBoundaryAfter: readonly boolean[],
  isFinal: boolean,
  prefixes: readonly AyahStartPrefix[],
  options: {
    sensitivity: TasmeeSensitivityPreset;
    detectTajweed: boolean;
    exemptLetters: readonly string[];
  },
): UniqueAyahMatch {
  if (phonemes.length < 3) {
    return isFinal ? { status: "none" } : { status: "wait" };
  }

  const thresholds = getLiveThresholdsForSensitivity(
    options.sensitivity,
    options.detectTajweed,
  );
  const firstWindow = new Set(phonemes.slice(0, 8));
  let hasWaitCandidate = false;
  const alive: { surah: number; ayah: number; score: number; readyAll: boolean }[] =
    [];

  for (const prefix of prefixes) {
    const firstWord = prefix.words[0];
    if (!firstWord) {
      continue;
    }
    const firstConsonant = firstWord.tokenIds.find(
      (id) => id >= TOKEN_CONSONANT_MIN && id <= TOKEN_CONSONANT_MAX,
    );
    if (firstConsonant !== undefined && !firstWindow.has(firstConsonant)) {
      continue;
    }

    let offset = 0;
    let score = 0;
    let matched = true;
    let readyAll = true;
    const wordLimit = Math.min(4, prefix.words.length);
    for (let wi = 0; wi < wordLimit; wi += 1) {
      const word = prefix.words[wi];
      const tail = phonemes.slice(offset);
      if (tail.length === 0) {
        if (!isFinal) {
          hasWaitCandidate = true;
        }
        break;
      }
      const cand = findBestWordCandidate(
        tail,
        word,
        hasBoundaryAfter,
        offset,
        isFinal,
        {
          sensitivity: options.sensitivity,
          detectTajweed: options.detectTajweed,
          exemptLetters: options.exemptLetters,
          isAyahEnd: false,
        },
      );
      if (cand.consSim < thresholds.consSimThreshold) {
        if (
          !isFinal &&
          tail.length < word.tokenIds.length &&
          tokenSimilarity(tail, word.tokenIds.slice(0, tail.length)) >= 0.65
        ) {
          hasWaitCandidate = true;
        }
        matched = false;
        break;
      }
      if (!cand.isReady) {
        readyAll = false;
        if (!isFinal) {
          hasWaitCandidate = true;
        }
      }
      score += cand.consSim;
      offset += cand.bestL;
      if (offset >= phonemes.length) {
        if (!isFinal) {
          hasWaitCandidate = true;
        }
        break;
      }
    }

    if (matched) {
      alive.push({
        surah: prefix.surah,
        ayah: prefix.ayah,
        score,
        readyAll,
      });
    }
  }

  if (alive.length === 0) {
    return hasWaitCandidate && !isFinal ? { status: "wait" } : { status: "none" };
  }
  if (alive.length === 1 && (alive[0].readyAll || isFinal)) {
    return { status: "unique", surah: alive[0].surah, ayah: alive[0].ayah };
  }
  if (!isFinal) {
    return { status: "wait" };
  }
  alive.sort((a, b) => b.score - a.score);
  return { status: "unique", surah: alive[0].surah, ayah: alive[0].ayah };
}

export class TasmeeDefensiveTracker {
  private readonly slice: TasmeeReferenceSlice;
  private readonly stateMachine: TasmeeStateMachine;
  private readonly sensitivity: TasmeeSensitivityPreset;
  private readonly detectTajweed: boolean;
  private readonly exemptLetters: readonly string[];
  private readonly evaluateWindowSnr?: (startMs: number, endMs: number) => WindowSnrSummary;
  private readonly holdOnMistake: boolean;
  private readonly maxAttempts: number;
  private readonly lookaheadWindowWords: number;
  private readonly backtrackLookbackWords: number;
  private readonly lookaheadConsonantThreshold: number;
  private readonly backtrackConsonantThreshold: number;
  private readonly autoNudgeOnSilenceMs: number;
  private readonly autoPeekOnSilenceMs: number;
  private readonly freeRecitation: boolean;
  private hasLockedFreeAyah = false;

  private takeStartWordIndex = 0;
  private consumedHeardCount = 0;
  private attemptsOnCurrentWord = 0;
  private highWaterCursor = 0;
  private takeTimeOffsetMs = 0;
  private trailingHeardPhonemes: number[] = [];
  private activePhoneme: ActivePhonemePosition | null = null;
  private readonly wordTimings: Record<string, WordTimingSpan> = {};
  private eventSeq = 0;
  private lastEvent: DefensiveRecitationEvent | null = null;
  private nudgedWordKey: string | null = null;
  private autoPeekedWordKey: string | null = null;
  private readonly speakingRateTracker = new SpeakingRateTracker();

  constructor(
    slice: TasmeeReferenceSlice,
    options: DefensiveTrackerOptions = {},
  ) {
    this.slice = slice;
    this.stateMachine = new TasmeeStateMachine(slice, {
      preRevealedWordKeys: options.preRevealedWordKeys,
      accuracyWeights: options.accuracyWeights,
    });
    this.sensitivity = options.sensitivity ?? "strict";
    this.detectTajweed = options.detectTajweed ?? false;
    this.exemptLetters = options.exemptLetters ?? [];
    this.evaluateWindowSnr = options.evaluateWindowSnr;
    this.holdOnMistake = options.holdOnMistake ?? true;
    this.maxAttempts = Math.max(1, options.maxAttempts ?? 3);
    this.lookaheadWindowWords = Math.max(
      1,
      Math.min(3, options.lookaheadWindowWords ?? 3),
    );
    this.backtrackLookbackWords = Math.max(
      1,
      options.backtrackLookbackWords ?? DEFAULT_BACKTRACK_LOOKBACK_WORDS,
    );
    this.lookaheadConsonantThreshold =
      options.lookaheadConsonantThreshold ?? 0.85;
    this.backtrackConsonantThreshold =
      options.backtrackConsonantThreshold ?? 0.78;
    this.autoNudgeOnSilenceMs = Math.max(0, options.autoNudgeOnSilenceMs ?? 0);
    this.autoPeekOnSilenceMs = Math.max(0, options.autoPeekOnSilenceMs ?? 0);
    this.freeRecitation = options.freeRecitation ?? false;
    this.hasLockedFreeAyah = !this.freeRecitation;
  }

  getStateMachine(): TasmeeStateMachine {
    return this.stateMachine;
  }

  beginTake(elapsedMs = 0): void {
    this.takeStartWordIndex = this.stateMachine.getCursorWordIndex();
    this.consumedHeardCount = 0;
    this.trailingHeardPhonemes = [];
    this.activePhoneme = null;
    this.takeTimeOffsetMs = Math.max(0, elapsedMs);
  }

  getTakeWordRange(): { startWordIndex: number; endWordIndex: number } {
    return {
      startWordIndex: this.takeStartWordIndex,
      endWordIndex: this.stateMachine.getCursorWordIndex(),
    };
  }

  pushChunk(chunk: TajweedChunk): DefensiveTrackerSnapshot {
    const { settled, tentative } = extractStreamPhonemes(chunk);
    const { phonemes, hasBoundaryAfter, tokenSpans } = settled;
    const totalWords = this.slice.words.length;

    if (this.freeRecitation && this.stateMachine.getCursorWordIndex() >= totalWords) {
      // Slice exhausted in free mode: unlock so the next recited ayah
      // start re-locks instead of reporting completion.
      this.hasLockedFreeAyah = false;
      this.stateMachine.setCursorWordIndex(0);
      this.highWaterCursor = 0;
      this.stateMachine.setBacktracking(false);
      this.attemptsOnCurrentWord = 0;
      this.activePhoneme = null;
    }

    if (
      phonemes.length === 0 ||
      this.stateMachine.getCursorWordIndex() >= totalWords
    ) {
      if (this.stateMachine.getCursorWordIndex() >= totalWords) {
        this.activePhoneme = null;
      }
      this.trailingHeardPhonemes = [
        ...phonemes.slice(this.consumedHeardCount),
        ...tentative.phonemes,
      ];
      return this.snapshot();
    }

    while (this.stateMachine.getCursorWordIndex() < totalWords) {
      const cursor = this.stateMachine.getCursorWordIndex();
      const tail = phonemes.slice(this.consumedHeardCount);
      if (tail.length === 0) {
        break;
      }
      this.activePhoneme = null;

      // 0. Free recitation: lock onto whichever ayah is recited first
      if (this.freeRecitation && !this.hasLockedFreeAyah) {
        const lockResult = this.tryLockFreeAyah(
          tail,
          hasBoundaryAfter,
          chunk.decoded.isFinal,
        );
        if (lockResult !== "locked") {
          break;
        }
        continue;
      }

      const expected = this.slice.words[cursor];
      const expectedLen = expected.tokenIds.length;
      const match = findBestWordCandidate(
        tail,
        expected,
        hasBoundaryAfter,
        this.consumedHeardCount,
        chunk.decoded.isFinal,
        {
          sensitivity: this.sensitivity,
          detectTajweed: this.detectTajweed,
          exemptLetters: this.exemptLetters,
          isAyahEnd: isAyahEndWord(this.slice, cursor),
        },
      );

      if (match.verdict === "correct" && match.isReady) {
        const hadAttempts = this.attemptsOnCurrentWord > 0;
        this.speakingRateTracker.observeTokens(
          match.candidate,
          tokenSpans.slice(this.consumedHeardCount, this.consumedHeardCount + match.bestL),
        );
        const timing = this.recordWordTiming(
          expected.wordKey,
          tokenSpans,
          this.consumedHeardCount,
          this.consumedHeardCount + match.bestL,
        );
        const updated = this.stateMachine.markWord(expected.wordKey, "correct", {
          startMs: timing?.startMs,
          endMs: timing?.endMs,
        });
        const eventKind: DefensiveRecitationEventKind =
          hadAttempts || updated?.status === "self_corrected"
            ? "self_corrected"
            : "correct";
        this.consumedHeardCount += match.bestL;
        this.attemptsOnCurrentWord = 0;
        this.stateMachine.setCursorWordIndex(cursor + 1);
        this.highWaterCursor = Math.max(this.highWaterCursor, cursor + 1);
        this.stateMachine.setBacktracking(cursor + 1 < this.highWaterCursor);
        this.lastEvent = {
          seq: ++this.eventSeq,
          kind: eventKind,
          wordKey: expected.wordKey,
          attempt: 0,
          startMs: timing?.startMs,
          endMs: timing?.endMs,
        };
        continue;
      }

      if (match.verdict === "warning" && match.isReady) {
        const matchedSpans = tokenSpans.slice(
          this.consumedHeardCount,
          this.consumedHeardCount + match.bestL,
        );
        this.speakingRateTracker.observeTokens(match.candidate, matchedSpans);
        const promotedToCorrect = shouldPromoteTimingWarning(
          match.candidate,
          expected.tokenIds,
          matchedSpans,
          match.ruleClass,
          this.speakingRateTracker.getSnapshot(),
        );
        const hadAttempts = this.attemptsOnCurrentWord > 0;
        const timing = this.recordWordTiming(
          expected.wordKey,
          tokenSpans,
          this.consumedHeardCount,
          this.consumedHeardCount + match.bestL,
        );
        const updated = this.stateMachine.markWord(
          expected.wordKey,
          promotedToCorrect ? "correct" : "warning",
          {
            ruleClass: promotedToCorrect ? undefined : match.ruleClass,
            startMs: timing?.startMs,
            endMs: timing?.endMs,
          },
        );
        const resolvedKind: DefensiveRecitationEventKind = promotedToCorrect
          ? hadAttempts || updated?.status === "self_corrected"
            ? "self_corrected"
            : "correct"
          : "warning";
        this.consumedHeardCount += match.bestL;
        this.attemptsOnCurrentWord = 0;
        this.stateMachine.setCursorWordIndex(cursor + 1);
        this.highWaterCursor = Math.max(this.highWaterCursor, cursor + 1);
        this.stateMachine.setBacktracking(cursor + 1 < this.highWaterCursor);
        this.lastEvent = {
          seq: ++this.eventSeq,
          kind: resolvedKind,
          wordKey: expected.wordKey,
          attempt: 0,
          ruleClass: promotedToCorrect ? undefined : match.ruleClass,
          startMs: timing?.startMs,
          endMs: timing?.endMs,
        };
        continue;
      }

      // 1b. Fluent trailing-word repeat: just-recited word(s) repeated
      // right before continuing into the expected word. Consume the
      // repeat in place without backtracking or penalizing cursor.
      const trailingRepeatHit = this.tryConsumeTrailingRepeat(
        cursor,
        tail,
        hasBoundaryAfter,
        chunk.decoded.isFinal,
      );
      if (trailingRepeatHit === "wait") {
        break;
      }
      if (trailingRepeatHit === "consumed") {
        continue;
      }

      // 2. Nearest-recited-word backtrack: any previously recited word,
      // nearest (largest k) wins; cursor moves back to matchedIndex + 1.
      const backtrackHit = this.tryNearestRecitedBacktrack(
        cursor,
        tail,
        hasBoundaryAfter,
        chunk.decoded.isFinal,
      );
      if (backtrackHit === "wait") {
        break;
      }
      if (backtrackHit === "resynced") {
        continue;
      }

      // 3. Resume forward jump to the high-water frontier (or any
      // already-recited word in between) after backtracking.
      const resumeHit = this.tryResumeFromHighWater(
        cursor,
        tail,
        hasBoundaryAfter,
        tokenSpans,
        chunk.decoded.isFinal,
      );
      if (resumeHit === "wait") {
        break;
      }
      if (resumeHit === "resumed") {
        continue;
      }

      // 4. Lookahead Smart Skip (1..3 words ahead with next-word confirmation)
      const lookaheadHit = this.tryLookaheadSkip(
        cursor,
        tail,
        hasBoundaryAfter,
        tokenSpans,
        chunk.decoded.isFinal,
      );
      if (lookaheadHit === "wait") {
        break;
      }
      if (lookaheadHit === "skipped") {
        continue;
      }

      // 5. Still mid-word on a matching prefix?
      if (
        !chunk.decoded.isFinal &&
        tail.length < expectedLen &&
        tokenSimilarity(tail, expected.tokenIds.slice(0, tail.length)) >= 0.65
      ) {
        const tokenIndexInWord = Math.min(match.bestL, expectedLen) - 1;
        if (tokenIndexInWord >= 0) {
          this.activePhoneme = {
            wordKey: expected.wordKey,
            tokenIndexInWord,
            tokenId:
              match.candidate[tokenIndexInWord] ??
              expected.tokenIds[tokenIndexInWord] ??
              0,
          };
        }
        break;
      }

      // 6. Check if a failed attempt completed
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
      const attemptHeard = tail.slice(0, attemptLen);
      this.consumedHeardCount += attemptLen;
      this.attemptsOnCurrentWord = this.stateMachine.recordAttempt(
        expected.wordKey,
      );

      if (this.holdOnMistake && this.attemptsOnCurrentWord < this.maxAttempts) {
        this.stateMachine.markWord(expected.wordKey, "error", {
          ruleClass: "cons_sub",
          heardTokenIds: attemptHeard,
        });
        this.lastEvent = {
          seq: ++this.eventSeq,
          kind: "wrong_retry",
          wordKey: expected.wordKey,
          attempt: this.attemptsOnCurrentWord,
          ruleClass: "cons_sub",
          heardTokenIds: attemptHeard,
        };
        continue;
      }

      const timing = this.recordWordTiming(
        expected.wordKey,
        tokenSpans,
        this.consumedHeardCount - attemptLen,
        this.consumedHeardCount,
      );
      const snrCheck =
        timing && this.evaluateWindowSnr
          ? resolveSnrUncertainty(
              this.evaluateWindowSnr(timing.startMs, timing.endMs),
            )
          : { isUncertain: false };

      if (snrCheck.isUncertain) {
        this.stateMachine.markWord(expected.wordKey, "warning", {
          ruleClass: "low_snr_uncertain",
          isUncertain: true,
          snrDb: snrCheck.snrDb,
          heardTokenIds: attemptHeard,
          startMs: timing?.startMs,
          endMs: timing?.endMs,
        });
      } else {
        this.stateMachine.markWord(expected.wordKey, "error", {
          ruleClass: "cons_sub",
          heardTokenIds: attemptHeard,
          startMs: timing?.startMs,
          endMs: timing?.endMs,
        });
      }
      const finalAttempt = this.attemptsOnCurrentWord;
      this.attemptsOnCurrentWord = 0;
      this.stateMachine.setCursorWordIndex(cursor + 1);
      this.highWaterCursor = Math.max(this.highWaterCursor, cursor + 1);
      this.stateMachine.setBacktracking(cursor + 1 < this.highWaterCursor);
      this.lastEvent = {
        seq: ++this.eventSeq,
        kind: snrCheck.isUncertain ? "warning" : "wrong_skip",
        wordKey: expected.wordKey,
        attempt: finalAttempt,
        ruleClass: snrCheck.isUncertain ? "low_snr_uncertain" : "cons_sub",
        heardTokenIds: attemptHeard,
        startMs: timing?.startMs,
        endMs: timing?.endMs,
      };
    }

    this.trailingHeardPhonemes = [
      ...phonemes.slice(this.consumedHeardCount),
      ...tentative.phonemes,
    ];
    return this.snapshot();
  }

  onSilenceElapsed(silenceMs: number): SilenceHintResult {
    const cursor = this.stateMachine.getCursorWordIndex();
    const current = this.slice.words[cursor];
    if (!current) {
      return { action: "none", wordKey: null, snapshot: this.snapshot() };
    }

    if (
      this.autoPeekOnSilenceMs > 0 &&
      silenceMs >= this.autoPeekOnSilenceMs &&
      this.autoPeekedWordKey !== current.wordKey
    ) {
      this.autoPeekedWordKey = current.wordKey;
      const snap = this.revealCurrentWord();
      return { action: "peek", wordKey: current.wordKey, snapshot: snap };
    }

    if (
      this.autoNudgeOnSilenceMs > 0 &&
      silenceMs >= this.autoNudgeOnSilenceMs &&
      this.nudgedWordKey !== current.wordKey
    ) {
      this.nudgedWordKey = current.wordKey;
      return {
        action: "nudge",
        wordKey: current.wordKey,
        snapshot: this.snapshot(),
      };
    }

    return { action: "none", wordKey: null, snapshot: this.snapshot() };
  }

  revealCurrentWord(): DefensiveTrackerSnapshot {
    const cursor = this.stateMachine.getCursorWordIndex();
    const current = this.slice.words[cursor];
    if (current) {
      this.stateMachine.markWord(current.wordKey, "peeked");
      this.lastEvent = {
        seq: ++this.eventSeq,
        kind: "peek",
        wordKey: current.wordKey,
        attempt: this.attemptsOnCurrentWord,
      };
    }
    return this.snapshot();
  }

  peekNextAyahFirstWord(): PeekNextAyahResult {
    const nextWord = this.stateMachine.getNextAyahFirstWord();
    if (!nextWord) {
      return { wordKey: null, snapshot: this.snapshot() };
    }
    this.stateMachine.markWord(nextWord.wordKey, "peeked");
    this.lastEvent = {
      seq: ++this.eventSeq,
      kind: "peek",
      wordKey: nextWord.wordKey,
      attempt: 0,
    };
    return {
      wordKey: nextWord.wordKey,
      snapshot: this.snapshot(),
    };
  }

  appendSlice(extraSlice: TasmeeReferenceSlice): void {
    if (extraSlice.words.length === 0) {
      return;
    }
    const wordsBase = this.slice.words.length;
    const reindexedWords: ReferenceWord[] = [];
    let unitCursor = this.slice.units.length;
    for (const w of extraSlice.words) {
      reindexedWords.push({
        ...w,
        rangeWordIndex: wordsBase + reindexedWords.length,
        unitStart: unitCursor,
        unitEnd: unitCursor + w.tokenIds.length,
      });
      unitCursor += w.tokenIds.length;
    }
    const reindexedUnits: ReferenceUnit[] = extraSlice.units.map((u) => ({
      ...u,
      rangeWordIndex: u.rangeWordIndex + wordsBase,
    }));

    (this.slice.words as ReferenceWord[]).push(...reindexedWords);
    (this.slice.units as ReferenceUnit[]).push(...reindexedUnits);
    const seenAyahs = new Set(
      this.slice.ayahs.map((a) => `${a.surah}:${a.ayah}`),
    );
    for (const ayah of extraSlice.ayahs) {
      const key = `${ayah.surah}:${ayah.ayah}`;
      if (!seenAyahs.has(key)) {
        seenAyahs.add(key);
        (this.slice.ayahs as TasmeeReferenceSlice["ayahs"][number][]).push(ayah);
      }
    }
    this.stateMachine.appendWords(reindexedWords);
  }

  snapshot(): DefensiveTrackerSnapshot {
    const smSnap = this.stateMachine.getSnapshot();
    const activePhoneme =
      this.activePhoneme &&
      this.activePhoneme.wordKey === smSnap.activeWordKey
        ? this.activePhoneme
        : null;
    return {
      ...smSnap,
      isComplete: this.freeRecitation ? false : smSnap.isComplete,
      attemptsOnCurrentWord: this.attemptsOnCurrentWord,
      trailingHeardPhonemes: [...this.trailingHeardPhonemes],
      wordTimings: { ...this.wordTimings },
      lastEvent: this.lastEvent,
      speakingRate: this.speakingRateTracker.getSnapshot(),
      activePhoneme,
    };
  }

  private tryLockFreeAyah(
    tail: readonly number[],
    hasBoundaryAfter: readonly boolean[],
    isFinal: boolean,
  ): "none" | "wait" | "locked" {
    const words = this.slice.words;
    const candidates: FreeAyahCandidate[] = [];
    let hasWaitCandidate = false;

    for (let sIdx = 0; sIdx < words.length; sIdx += 1) {
      const startWord = words[sIdx];
      const prev = words[sIdx - 1];
      const isAyahStart =
        sIdx === 0 ||
        !prev ||
        prev.surah !== startWord.surah ||
        prev.ayah !== startWord.ayah;
      if (!isAyahStart) {
        continue;
      }

      const m = findBestWordCandidate(
        tail,
        startWord,
        hasBoundaryAfter,
        this.consumedHeardCount,
        isFinal,
        {
          sensitivity: this.sensitivity,
          detectTajweed: this.detectTajweed,
          exemptLetters: this.exemptLetters,
          isAyahEnd: isAyahEndWord(this.slice, sIdx),
        },
      );
      if (m.consSim < this.lookaheadConsonantThreshold) {
        continue;
      }
      if (!m.isReady) {
        if (!isFinal) {
          hasWaitCandidate = true;
        }
        continue;
      }

      const nextWord = words[sIdx + 1];
      const hasSameAyahNext =
        nextWord !== undefined &&
        nextWord.surah === startWord.surah &&
        nextWord.ayah === startWord.ayah;
      let matchedWords = 1;
      let heardPos = m.bestL;
      let totalScore = m.consSim;

      if (hasSameAyahNext) {
        const after = tail.slice(m.bestL);
        if (after.length === 0) {
          if (!isFinal) {
            hasWaitCandidate = true;
            continue;
          }
          if (m.consSim < 0.9) {
            continue;
          }
        } else {
          const mNext = findBestWordCandidate(
            after,
            nextWord,
            hasBoundaryAfter,
            this.consumedHeardCount + m.bestL,
            isFinal,
            {
              sensitivity: this.sensitivity,
              detectTajweed: this.detectTajweed,
              exemptLetters: this.exemptLetters,
              isAyahEnd: isAyahEndWord(this.slice, sIdx + 1),
            },
          );
          if (mNext.consSim < FREE_LOCK_CONTINUATION_MIN_CONS_SIM) {
            if (
              !isFinal &&
              after.length < nextWord.tokenIds.length &&
              tokenSimilarity(after, nextWord.tokenIds.slice(0, after.length)) >=
                0.65
            ) {
              hasWaitCandidate = true;
            }
            continue;
          }
          if (!mNext.isReady) {
            if (!isFinal) {
              hasWaitCandidate = true;
            }
            continue;
          }
          matchedWords = 2;
          heardPos = m.bestL + mNext.bestL;
          totalScore = m.consSim + mNext.consSim;
        }
      }

      candidates.push({
        sIdx,
        startSurah: startWord.surah,
        startAyah: startWord.ayah,
        matchedWords,
        heardPos,
        totalScore,
        eliminated: false,
      });
    }

    if (candidates.length === 0) {
      return hasWaitCandidate ? "wait" : "none";
    }

    candidates.sort(
      (a, b) =>
        b.totalScore / b.matchedWords - a.totalScore / a.matchedWords ||
        a.sIdx - b.sIdx,
    );
    const topCandidates = candidates.slice(0, FREE_LOCK_MAX_CANDIDATES);

    if (topCandidates.length === 1) {
      if (hasWaitCandidate && !isFinal) {
        return "wait";
      }
      this.hasLockedFreeAyah = true;
      this.stateMachine.setCursorWordIndex(topCandidates[0].sIdx);
      return "locked";
    }

    let needsMoreAudio = hasWaitCandidate;
    for (const cand of topCandidates) {
      while (!cand.eliminated) {
        const wIdx = cand.sIdx + cand.matchedWords;
        const nextWord = words[wIdx];
        if (
          !nextWord ||
          nextWord.surah !== cand.startSurah ||
          nextWord.ayah !== cand.startAyah
        ) {
          break;
        }
        const rem = tail.slice(cand.heardPos);
        if (rem.length === 0) {
          if (!isFinal) {
            needsMoreAudio = true;
          }
          break;
        }
        const m = findBestWordCandidate(
          rem,
          nextWord,
          hasBoundaryAfter,
          this.consumedHeardCount + cand.heardPos,
          isFinal,
          {
            sensitivity: this.sensitivity,
            detectTajweed: this.detectTajweed,
            exemptLetters: this.exemptLetters,
            isAyahEnd: isAyahEndWord(this.slice, wIdx),
          },
        );
        if (m.consSim < FREE_LOCK_CONTINUATION_MIN_CONS_SIM) {
          if (
            !isFinal &&
            rem.length < nextWord.tokenIds.length &&
            tokenSimilarity(rem, nextWord.tokenIds.slice(0, rem.length)) >= 0.65
          ) {
            needsMoreAudio = true;
          } else {
            cand.eliminated = true;
          }
          break;
        }
        if (!m.isReady) {
          if (!isFinal) {
            needsMoreAudio = true;
          }
          break;
        }
        cand.matchedWords += 1;
        cand.heardPos += m.bestL;
        cand.totalScore += m.consSim;
      }
    }

    const alive = topCandidates.filter((c) => !c.eliminated);
    if (alive.length === 1) {
      this.hasLockedFreeAyah = true;
      this.stateMachine.setCursorWordIndex(alive[0].sIdx);
      return "locked";
    }
    if (alive.length > 1 && !isFinal) {
      return "wait";
    }
    if (needsMoreAudio && !isFinal) {
      return "wait";
    }

    const pool = alive.length > 0 ? alive : topCandidates;
    pool.sort(
      (a, b) =>
        b.matchedWords - a.matchedWords ||
        b.totalScore - a.totalScore ||
        a.sIdx - b.sIdx,
    );
    this.hasLockedFreeAyah = true;
    this.stateMachine.setCursorWordIndex(pool[0].sIdx);
    return "locked";
  }

  /**
   * Fluent trailing-word repeat: the reciter repeats the just-recited word
   * (or last two words) and then continues with words[cursor]. Consumes the
   * repeat tokens without moving the cursor back or penalizing the
   * upcoming word. prev1 may belong to the previous ayah (final word
   * repeated before starting the next ayah).
   */
  private tryConsumeTrailingRepeat(
    cursor: number,
    tail: readonly number[],
    hasBoundaryAfter: readonly boolean[],
    isFinal: boolean,
  ): "none" | "wait" | "consumed" {
    if (cursor <= 0 || !this.slice.words[cursor] || tail.length === 0) {
      return "none";
    }
    const prev1 = this.slice.words[cursor - 1];
    const expected = this.slice.words[cursor];
    const prev1Record = this.stateMachine.getWordRecord(prev1.wordKey);
    if (!prev1Record || prev1Record.status === "hidden") {
      return "none";
    }

    const hafsOptions = (wordIndex: number) => ({
      sensitivity: this.sensitivity,
      detectTajweed: this.detectTajweed,
      exemptLetters: this.exemptLetters,
      isAyahEnd: isAyahEndWord(this.slice, wordIndex),
    });

    // Still streaming a possible repeat of prev1: defer judgment.
    if (
      !isFinal &&
      tail.length < prev1.tokenIds.length &&
      tokenSimilarity(tail, prev1.tokenIds.slice(0, tail.length)) >= 0.65
    ) {
      return "wait";
    }

    const cand1 = findBestWordCandidate(
      tail,
      prev1,
      hasBoundaryAfter,
      this.consumedHeardCount,
      isFinal,
      hafsOptions(cursor - 1),
    );
    if (cand1.consSim >= this.backtrackConsonantThreshold) {
      if (!cand1.isReady) {
        return !isFinal ? "wait" : "none";
      }
      const after1 = tail.slice(cand1.bestL);
      if (after1.length === 0) {
        if (!isFinal) {
          return "wait";
        }
        if (cand1.consSim >= 0.85) {
          this.consumedHeardCount += cand1.bestL;
          this.attemptsOnCurrentWord = 0;
          return "consumed";
        }
        return "none";
      }
      // Streaming into expected (or into another prev1 repeat): defer.
      if (
        !isFinal &&
        after1.length < expected.tokenIds.length &&
        tokenSimilarity(after1, expected.tokenIds.slice(0, after1.length)) >=
          0.65
      ) {
        return "wait";
      }
      if (
        !isFinal &&
        after1.length < prev1.tokenIds.length &&
        tokenSimilarity(after1, prev1.tokenIds.slice(0, after1.length)) >= 0.65
      ) {
        return "wait";
      }

      const mExpected = findBestWordCandidate(
        after1,
        expected,
        hasBoundaryAfter,
        this.consumedHeardCount + cand1.bestL,
        isFinal,
        hafsOptions(cursor),
      );
      if (mExpected.consSim >= BACKTRACK_SECOND_WORD_MIN_CONS_SIM) {
        if (!mExpected.isReady) {
          return !isFinal ? "wait" : "none";
        }
        this.consumedHeardCount += cand1.bestL;
        this.attemptsOnCurrentWord = 0;
        return "consumed";
      }

      // Chained repeat of prev1 itself (word repeated twice in a row).
      const cand1Again = findBestWordCandidate(
        after1,
        prev1,
        hasBoundaryAfter,
        this.consumedHeardCount + cand1.bestL,
        isFinal,
        hafsOptions(cursor - 1),
      );
      if (cand1Again.consSim >= this.backtrackConsonantThreshold) {
        if (!cand1Again.isReady) {
          return !isFinal ? "wait" : "none";
        }
        this.consumedHeardCount += cand1.bestL + cand1Again.bestL;
        this.attemptsOnCurrentWord = 0;
        return "consumed";
      }
    }

    // Optional 2-word trailing repeat: prev2 then prev1 then expected.
    // Consume prev2 only; the next iteration handles prev1 + expected.
    if (cursor >= 2) {
      const prev2 = this.slice.words[cursor - 2];
      const prev2Record = this.stateMachine.getWordRecord(prev2.wordKey);
      if (prev2Record && prev2Record.status !== "hidden") {
        if (
          !isFinal &&
          tail.length < prev2.tokenIds.length &&
          tokenSimilarity(tail, prev2.tokenIds.slice(0, tail.length)) >= 0.65
        ) {
          return "wait";
        }

        const cand2 = findBestWordCandidate(
          tail,
          prev2,
          hasBoundaryAfter,
          this.consumedHeardCount,
          isFinal,
          hafsOptions(cursor - 2),
        );
        if (
          cand2.consSim >= this.backtrackConsonantThreshold &&
          cand2.isReady
        ) {
          const after2 = tail.slice(cand2.bestL);
          if (after2.length > 0) {
            if (
              !isFinal &&
              after2.length < prev1.tokenIds.length &&
              tokenSimilarity(
                after2,
                prev1.tokenIds.slice(0, after2.length),
              ) >= 0.65
            ) {
              return "wait";
            }
            const mPrev1 = findBestWordCandidate(
              after2,
              prev1,
              hasBoundaryAfter,
              this.consumedHeardCount + cand2.bestL,
              isFinal,
              hafsOptions(cursor - 1),
            );
            if (mPrev1.consSim >= BACKTRACK_SECOND_WORD_MIN_CONS_SIM) {
              if (!mPrev1.isReady) {
                return !isFinal ? "wait" : "none";
              }
              this.consumedHeardCount += cand2.bestL;
              this.attemptsOnCurrentWord = 0;
              return "consumed";
            }
          } else if (!isFinal) {
            return "wait";
          }
        } else if (
          cand2.consSim >= this.backtrackConsonantThreshold &&
          !cand2.isReady
        ) {
          return !isFinal ? "wait" : "none";
        }
      }
    }

    return "none";
  }

  private tryNearestRecitedBacktrack(
    cursor: number,
    tail: readonly number[],
    hasBoundaryAfter: readonly boolean[],
    isFinal: boolean,
  ): "none" | "wait" | "resynced" {
    const currentWord = this.slice.words[cursor];
    if (!currentWord) {
      return "none";
    }

    let best: {
      k: number;
      word: ReferenceWord;
      cand: WordMatchCandidate;
      sim: number;
    } | null = null;
    let hasPartialPrefix = false;
    const minLookbackIndex = Math.max(0, cursor - this.backtrackLookbackWords);

    for (let k = cursor - 1; k >= minLookbackIndex; k -= 1) {
      const w = this.slice.words[k];
      if (w.surah !== currentWord.surah || w.ayah !== currentWord.ayah) {
        break;
      }
      const record = this.stateMachine.getWordRecord(w.wordKey);
      if (!record || record.status === "hidden") {
        continue;
      }
      if (
        !isFinal &&
        tail.length > 0 &&
        tail.length < w.tokenIds.length &&
        tokenSimilarity(tail, w.tokenIds.slice(0, tail.length)) >= 0.65
      ) {
        hasPartialPrefix = true;
      }
      const cand = findBestWordCandidate(
        tail,
        w,
        hasBoundaryAfter,
        this.consumedHeardCount,
        isFinal,
        {
          sensitivity: this.sensitivity,
          detectTajweed: this.detectTajweed,
          exemptLetters: this.exemptLetters,
          isAyahEnd: isAyahEndWord(this.slice, k),
        },
      );
      if (cand.consSim < this.backtrackConsonantThreshold) {
        continue;
      }

      if (!cand.isReady) {
        if (!isFinal) {
          hasPartialPrefix = true;
        }
        continue;
      }

      let confirmed = false;
      if (k + 1 < cursor) {
        const nextWord = this.slice.words[k + 1];
        const nextRecord = this.stateMachine.getWordRecord(nextWord.wordKey);
        if (
          nextWord.surah === currentWord.surah &&
          nextWord.ayah === currentWord.ayah &&
          nextRecord &&
          nextRecord.status !== "hidden"
        ) {
          const after = tail.slice(cand.bestL);
          if (after.length === 0) {
            if (!isFinal) {
              hasPartialPrefix = true;
            }
          } else {
            const mNext = findBestWordCandidate(
              after,
              nextWord,
              hasBoundaryAfter,
              this.consumedHeardCount + cand.bestL,
              isFinal,
              {
                sensitivity: this.sensitivity,
                detectTajweed: this.detectTajweed,
                exemptLetters: this.exemptLetters,
                isAyahEnd: isAyahEndWord(this.slice, k + 1),
              },
            );
            if (mNext.consSim >= BACKTRACK_SECOND_WORD_MIN_CONS_SIM) {
              if (mNext.isReady) {
                confirmed = true;
              } else if (!isFinal) {
                hasPartialPrefix = true;
              }
            } else if (
              !isFinal &&
              after.length < nextWord.tokenIds.length &&
              tokenSimilarity(after, nextWord.tokenIds.slice(0, after.length)) >=
                0.65
            ) {
              hasPartialPrefix = true;
            }
          }
        }
      }

      if (
        !confirmed &&
        isLongDistinctiveAyahStart(w) &&
        cand.consSim >= BACKTRACK_DISTINCTIVE_START_MIN_CONS_SIM
      ) {
        confirmed = true;
      }

      if (!confirmed) {
        continue;
      }

      const sim = tokenSimilarity(cand.candidate, w.tokenIds);
      if (!best || sim > best.sim + 1e-9) {
        best = { k, word: w, cand, sim };
      }
    }

    if (!best) {
      return hasPartialPrefix ? "wait" : "none";
    }
    if (!best.cand.isReady) {
      return !isFinal ? "wait" : "none";
    }

    this.consumedHeardCount += best.cand.bestL;
    this.attemptsOnCurrentWord = 0;
    const nextCursor = best.k + 1;
    this.highWaterCursor = Math.max(this.highWaterCursor, cursor);
    this.stateMachine.setCursorWordIndex(nextCursor);
    this.stateMachine.setBacktracking(nextCursor < this.highWaterCursor);
    this.lastEvent = {
      seq: ++this.eventSeq,
      kind: "backtrack_resync",
      wordKey: best.word.wordKey,
      attempt: 0,
    };
    return "resynced";
  }

  private tryResumeFromHighWater(
    cursor: number,
    tail: readonly number[],
    hasBoundaryAfter: readonly boolean[],
    tokenSpans: readonly { firstMs: number; lastMs: number }[],
    isFinal: boolean,
  ): "none" | "wait" | "resumed" {
    if (this.highWaterCursor <= cursor) {
      return "none";
    }
    const maxTarget = Math.min(
      this.slice.words.length - 1,
      this.highWaterCursor,
    );
    for (let targetIdx = maxTarget; targetIdx > cursor; targetIdx -= 1) {
      const targetWord = this.slice.words[targetIdx];
      if (targetIdx < this.highWaterCursor) {
        const record = this.stateMachine.getWordRecord(targetWord.wordKey);
        if (!record || record.status === "hidden") {
          continue;
        }
      }
      const mTarget = findBestWordCandidate(
        tail,
        targetWord,
        hasBoundaryAfter,
        this.consumedHeardCount,
        isFinal,
        {
          sensitivity: this.sensitivity,
          detectTajweed: this.detectTajweed,
          exemptLetters: this.exemptLetters,
          isAyahEnd: isAyahEndWord(this.slice, targetIdx),
        },
      );
      if (mTarget.consSim < this.backtrackConsonantThreshold) {
        if (
          !isFinal &&
          tail.length > 0 &&
          tail.length < targetWord.tokenIds.length &&
          tokenSimilarity(tail, targetWord.tokenIds.slice(0, tail.length)) >=
            0.65
        ) {
          return "wait";
        }
        continue;
      }
      if (!mTarget.isReady) {
        return !isFinal ? "wait" : "none";
      }

      this.consumedHeardCount += mTarget.bestL;
      this.attemptsOnCurrentWord = 0;

      if (targetIdx === this.highWaterCursor) {
        const timing = this.recordWordTiming(
          targetWord.wordKey,
          tokenSpans,
          this.consumedHeardCount - mTarget.bestL,
          this.consumedHeardCount,
        );
        const verdict = mTarget.verdict === "warning" ? "warning" : "correct";
        this.stateMachine.markWord(targetWord.wordKey, verdict, {
          ruleClass: mTarget.ruleClass,
          startMs: timing?.startMs,
          endMs: timing?.endMs,
        });
        this.stateMachine.setCursorWordIndex(targetIdx + 1);
        this.highWaterCursor = targetIdx + 1;
        this.stateMachine.setBacktracking(false);
        this.lastEvent = {
          seq: ++this.eventSeq,
          kind: verdict,
          wordKey: targetWord.wordKey,
          attempt: 0,
          ruleClass: mTarget.ruleClass,
          startMs: timing?.startMs,
          endMs: timing?.endMs,
        };
      } else {
        this.stateMachine.setCursorWordIndex(targetIdx + 1);
        this.stateMachine.setBacktracking(
          targetIdx + 1 < this.highWaterCursor,
        );
        this.lastEvent = {
          seq: ++this.eventSeq,
          kind: "backtrack_resync",
          wordKey: targetWord.wordKey,
          attempt: 0,
        };
      }
      return "resumed";
    }
    return "none";
  }

  private tryLookaheadSkip(
    cursor: number,
    tail: readonly number[],
    hasBoundaryAfter: readonly boolean[],
    tokenSpans: readonly { firstMs: number; lastMs: number }[],
    isFinal: boolean,
  ): "none" | "wait" | "skipped" {
    const maxTarget = Math.min(
      this.slice.words.length - 1,
      cursor + this.lookaheadWindowWords,
    );

    for (let targetIdx = cursor + 1; targetIdx <= maxTarget; targetIdx += 1) {
      const targetWord = this.slice.words[targetIdx];
      const mTarget = findBestWordCandidate(
        tail,
        targetWord,
        hasBoundaryAfter,
        this.consumedHeardCount,
        isFinal,
        {
          sensitivity: this.sensitivity,
          detectTajweed: this.detectTajweed,
          exemptLetters: this.exemptLetters,
          isAyahEnd: isAyahEndWord(this.slice, targetIdx),
        },
      );

      if (
        mTarget.consSim < this.lookaheadConsonantThreshold ||
        !mTarget.isReady
      ) {
        continue;
      }

      const afterTarget = tail.slice(mTarget.bestL);
      const hasNextWord = targetIdx + 1 < this.slice.words.length;
      if (hasNextWord) {
        const nextWord = this.slice.words[targetIdx + 1];
        if (afterTarget.length === 0) {
          if (!isFinal) {
            return "wait";
          }
          if (targetIdx - cursor > 1 || mTarget.consSim < 0.9) {
            continue;
          }
        } else {
          const mNext = findBestWordCandidate(
            afterTarget,
            nextWord,
            hasBoundaryAfter,
            this.consumedHeardCount + mTarget.bestL,
            isFinal,
            {
              sensitivity: this.sensitivity,
              detectTajweed: this.detectTajweed,
              exemptLetters: this.exemptLetters,
              isAyahEnd: isAyahEndWord(this.slice, targetIdx + 1),
            },
          );
          if (mNext.consSim < 0.75) {
            continue;
          }
        }
      }

      const skippedWordKeys: string[] = [];
      for (let s = cursor; s < targetIdx; s += 1) {
        const skippedWord = this.slice.words[s];
        this.stateMachine.markWord(skippedWord.wordKey, "skipped");
        skippedWordKeys.push(skippedWord.wordKey);
      }

      const timing = this.recordWordTiming(
        targetWord.wordKey,
        tokenSpans,
        this.consumedHeardCount,
        this.consumedHeardCount + mTarget.bestL,
      );
      this.stateMachine.markWord(
        targetWord.wordKey,
        mTarget.verdict === "warning" ? "warning" : "correct",
        {
          ruleClass: mTarget.ruleClass,
          startMs: timing?.startMs,
          endMs: timing?.endMs,
        },
      );

      this.consumedHeardCount += mTarget.bestL;
      this.attemptsOnCurrentWord = 0;
      this.stateMachine.setCursorWordIndex(targetIdx + 1);
      this.highWaterCursor = Math.max(this.highWaterCursor, targetIdx + 1);
      this.stateMachine.setBacktracking(targetIdx + 1 < this.highWaterCursor);
      this.lastEvent = {
        seq: ++this.eventSeq,
        kind: "lookahead_skip",
        wordKey: targetWord.wordKey,
        attempt: 0,
        skippedWordKeys,
        startMs: timing?.startMs,
        endMs: timing?.endMs,
      };
      return "skipped";
    }

    return "none";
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
    const span: WordTimingSpan = {
      startMs: this.takeTimeOffsetMs + first.firstMs,
      endMs: this.takeTimeOffsetMs + last.lastMs,
    };
    this.wordTimings[wordKey] = span;
    return span;
  }
}
