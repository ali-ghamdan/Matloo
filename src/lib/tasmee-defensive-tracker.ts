import type { TajweedChunk } from "@quran-lab/tajweedformer";
import {
  consonantSimilarity,
  extractStreamPhonemes,
  tokenSimilarity,
  type WordTimingSpan,
} from "./tasmee-feedback.ts";
import {
  classifyWordWithHafsRules,
  isAyahEndWord,
  resolveSnrUncertainty,
  type TasmeeSensitivityPreset,
} from "./tasmee-hafs-rules.ts";
import type { ReferenceWord, TasmeeReferenceSlice } from "./tasmee-reference.ts";
import {
  TasmeeStateMachine,
  type TasmeeStateMachineOptions,
  type TasmeeStateMachineSnapshot,
} from "./tasmee-state-machine.ts";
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

export class TasmeeDefensiveTracker {
  private readonly slice: TasmeeReferenceSlice;
  private readonly stateMachine: TasmeeStateMachine;
  private readonly sensitivity: TasmeeSensitivityPreset;
  private readonly detectTajweed: boolean;
  private readonly exemptLetters: readonly string[];
  private readonly evaluateWindowSnr?: (startMs: number, endMs: number) => WindowSnrSummary;
  private readonly holdOnMistake: boolean;
  private readonly maxAttempts: number;
  private readonly backtrackLookbackWords: number;
  private readonly lookaheadWindowWords: number;
  private readonly lookaheadConsonantThreshold: number;
  private readonly backtrackConsonantThreshold: number;
  private readonly autoNudgeOnSilenceMs: number;
  private readonly autoPeekOnSilenceMs: number;
  private readonly freeRecitation: boolean;
  private hasLockedFreeAyah = false;

  private takeStartWordIndex = 0;
  private consumedHeardCount = 0;
  private attemptsOnCurrentWord = 0;
  private backtrackCursor: number | null = null;
  private takeTimeOffsetMs = 0;
  private trailingHeardPhonemes: number[] = [];
  private readonly wordTimings: Record<string, WordTimingSpan> = {};
  private eventSeq = 0;
  private lastEvent: DefensiveRecitationEvent | null = null;
  private nudgedWordKey: string | null = null;
  private autoPeekedWordKey: string | null = null;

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
    this.backtrackLookbackWords = Math.max(
      2,
      options.backtrackLookbackWords ?? 10,
    );
    this.lookaheadWindowWords = Math.max(
      1,
      Math.min(3, options.lookaheadWindowWords ?? 3),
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
      this.backtrackCursor = null;
      this.stateMachine.setBacktracking(false);
      this.attemptsOnCurrentWord = 0;
    }

    if (
      phonemes.length === 0 ||
      this.stateMachine.getCursorWordIndex() >= totalWords
    ) {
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

      // 0. Free recitation: lock onto whichever ayah is recited first
      if (this.freeRecitation && !this.hasLockedFreeAyah) {
        const lockResult = this.tryLockFreeAyah(
          tail,
          hasBoundaryAfter,
          chunk.decoded.isFinal,
        );
        if (lockResult === "wait") {
          break;
        }
        if (lockResult === "locked") {
          continue;
        }
      }

      // 1. Continue active silent backtrack resync if engaged
      if (this.backtrackCursor !== null) {
        if (this.backtrackCursor >= cursor) {
          this.backtrackCursor = null;
          this.stateMachine.setBacktracking(false);
          continue;
        }
        const btWord = this.slice.words[this.backtrackCursor];
        const btMatch = findBestWordCandidate(
          tail,
          btWord,
          hasBoundaryAfter,
          this.consumedHeardCount,
          chunk.decoded.isFinal,
          {
            sensitivity: this.sensitivity,
            detectTajweed: this.detectTajweed,
            exemptLetters: this.exemptLetters,
            isAyahEnd: isAyahEndWord(this.slice, this.backtrackCursor),
          },
        );
        if (
          (btMatch.verdict !== "wrong" ||
            btMatch.consSim >= this.backtrackConsonantThreshold) &&
          btMatch.isReady
        ) {
          this.consumedHeardCount += btMatch.bestL;
          this.backtrackCursor += 1;
          if (this.backtrackCursor >= cursor) {
            this.backtrackCursor = null;
            this.stateMachine.setBacktracking(false);
          }
          continue;
        }
        if (
          !chunk.decoded.isFinal &&
          tail.length < btWord.tokenIds.length &&
          tokenSimilarity(tail, btWord.tokenIds.slice(0, tail.length)) >= 0.65
        ) {
          break;
        }
        // Backtrack stream diverged; exit resync mode and evaluate normally at cursor
        this.backtrackCursor = null;
        this.stateMachine.setBacktracking(false);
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
        const timing = this.recordWordTiming(
          expected.wordKey,
          tokenSpans,
          this.consumedHeardCount,
          this.consumedHeardCount + match.bestL,
        );
        this.stateMachine.markWord(expected.wordKey, "warning", {
          ruleClass: match.ruleClass,
          startMs: timing?.startMs,
          endMs: timing?.endMs,
        });
        this.consumedHeardCount += match.bestL;
        this.attemptsOnCurrentWord = 0;
        this.stateMachine.setCursorWordIndex(cursor + 1);
        this.lastEvent = {
          seq: ++this.eventSeq,
          kind: "warning",
          wordKey: expected.wordKey,
          attempt: 0,
          ruleClass: match.ruleClass,
          startMs: timing?.startMs,
          endMs: timing?.endMs,
        };
        continue;
      }

      // 2. Backtrack Window: check 2 consecutive previously-recited words in current ayah
      const backtrackHit = this.tryStartBacktrack(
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

      // 3. Single-word accidental repeat of immediately preceding word
      if (cursor > 0) {
        const prevWord = this.slice.words[cursor - 1];
        const prevLen = prevWord.tokenIds.length;
        if (tail.length >= Math.max(2, prevLen - 1)) {
          const prevSlice = tail.slice(0, Math.min(tail.length, prevLen));
          if (
            consonantSimilarity(prevSlice, prevWord.tokenIds) >=
            this.backtrackConsonantThreshold
          ) {
            this.consumedHeardCount += prevSlice.length;
            continue;
          }
        }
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

  snapshot(): DefensiveTrackerSnapshot {
    const smSnap = this.stateMachine.getSnapshot();
    return {
      ...smSnap,
      isComplete: this.freeRecitation ? false : smSnap.isComplete,
      attemptsOnCurrentWord: this.attemptsOnCurrentWord,
      trailingHeardPhonemes: [...this.trailingHeardPhonemes],
      wordTimings: { ...this.wordTimings },
      lastEvent: this.lastEvent,
    };
  }

  private tryLockFreeAyah(
    tail: readonly number[],
    hasBoundaryAfter: readonly boolean[],
    isFinal: boolean,
  ): "none" | "wait" | "locked" {
    const words = this.slice.words;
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
          return "wait";
        }
        continue;
      }

      const nextWord = words[sIdx + 1];
      const hasSameAyahNext =
        nextWord !== undefined &&
        nextWord.surah === startWord.surah &&
        nextWord.ayah === startWord.ayah;
      if (hasSameAyahNext) {
        const after = tail.slice(m.bestL);
        if (after.length === 0) {
          if (!isFinal) {
            return "wait";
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
          if (mNext.consSim < 0.75) {
            continue;
          }
        }
      }

      this.hasLockedFreeAyah = true;
      this.stateMachine.setCursorWordIndex(sIdx);
      return "locked";
    }
    return "none";
  }

  private tryStartBacktrack(
    cursor: number,
    tail: readonly number[],
    hasBoundaryAfter: readonly boolean[],
    isFinal: boolean,
  ): "none" | "wait" | "resynced" {
    if (cursor < 1) {
      return "none";
    }
    const activeWord = this.slice.words[cursor];
    let ayahStart = cursor;
    while (
      ayahStart > 0 &&
      this.slice.words[ayahStart - 1].surah === activeWord.surah &&
      this.slice.words[ayahStart - 1].ayah === activeWord.ayah
    ) {
      ayahStart -= 1;
    }

    // 1-word ayah-start restart: re-reciting word 1 (even from word 2)
    // silently resyncs without counting as a failed attempt.
    if (cursor > ayahStart) {
      const startWord = this.slice.words[ayahStart];
      const mStart = findBestWordCandidate(
        tail,
        startWord,
        hasBoundaryAfter,
        this.consumedHeardCount,
        isFinal,
        {
          sensitivity: this.sensitivity,
          detectTajweed: this.detectTajweed,
          exemptLetters: this.exemptLetters,
          isAyahEnd: isAyahEndWord(this.slice, ayahStart),
        },
      );
      if (
        mStart.consSim >= this.backtrackConsonantThreshold &&
        mStart.isReady
      ) {
        this.consumedHeardCount += mStart.bestL;
        const nextBtCursor = ayahStart + 1;
        if (nextBtCursor < cursor) {
          this.backtrackCursor = nextBtCursor;
          this.stateMachine.setBacktracking(true);
        } else {
          this.backtrackCursor = null;
          this.stateMachine.setBacktracking(false);
        }
        this.lastEvent = {
          seq: ++this.eventSeq,
          kind: "backtrack_resync",
          wordKey: startWord.wordKey,
          attempt: 0,
        };
        return "resynced";
      }
      if (
        !isFinal &&
        tail.length > 0 &&
        tail.length < startWord.tokenIds.length &&
        tokenSimilarity(tail, startWord.tokenIds.slice(0, tail.length)) >= 0.65
      ) {
        return "wait";
      }
    }

    const searchStart = Math.max(
      0,
      Math.min(ayahStart - 12, cursor - this.backtrackLookbackWords),
    );

    for (let k = searchStart; k <= cursor - 2; k += 1) {
      const w1 = this.slice.words[k];
      const w2 = this.slice.words[k + 1];
      const m1 = findBestWordCandidate(
        tail,
        w1,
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
      if (m1.consSim < this.backtrackConsonantThreshold) {
        continue;
      }

      const remainingTail = tail.slice(m1.bestL);
      if (remainingTail.length === 0) {
        if (!isFinal) {
          return "wait";
        }
        continue;
      }

      const m2 = findBestWordCandidate(
        remainingTail,
        w2,
        hasBoundaryAfter,
        this.consumedHeardCount + m1.bestL,
        isFinal,
        {
          sensitivity: this.sensitivity,
          detectTajweed: this.detectTajweed,
          exemptLetters: this.exemptLetters,
          isAyahEnd: isAyahEndWord(this.slice, k + 1),
        },
      );
      if (
        m2.consSim >= this.backtrackConsonantThreshold &&
        m1.isReady &&
        m2.isReady
      ) {
        this.consumedHeardCount += m1.bestL + m2.bestL;
        const nextBtCursor = k + 2;
        if (nextBtCursor < cursor) {
          this.backtrackCursor = nextBtCursor;
          this.stateMachine.setBacktracking(true);
        } else {
          this.backtrackCursor = null;
          this.stateMachine.setBacktracking(false);
        }
        this.lastEvent = {
          seq: ++this.eventSeq,
          kind: "backtrack_resync",
          wordKey: w1.wordKey,
          attempt: 0,
        };
        return "resynced";
      }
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
