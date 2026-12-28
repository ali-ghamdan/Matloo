import type { ReferenceWord, TasmeeReferenceSlice } from "./tasmee-reference.ts";

export type SessionLifecycleState =
  | "idle"
  | "initializing_mic"
  | "calibrating_noise"
  | "listening"
  | "paused"
  | "finalizing"
  | "summary"
  | "cancelled";

export type WordStatus =
  | "hidden"
  | "located"
  | "correct"
  | "self_corrected"
  | "peeked"
  | "skipped"
  | "warning"
  | "error";

export interface WordEvaluationRecord {
  readonly wordKey: string;
  readonly surah: number;
  readonly ayah: number;
  readonly wordNumber: number;
  readonly rangeWordIndex: number;
  readonly expectedTokenIds: readonly number[];
  readonly status: WordStatus;
  readonly attempts: number;
  readonly hadPriorError: boolean;
  readonly wasPeeked: boolean;
  readonly ruleClass?: string;
  readonly isUncertain?: boolean;
  readonly heardTokenIds?: readonly number[];
  readonly startMs?: number;
  readonly endMs?: number;
  readonly snrDb?: number;
}

export interface AccuracyWeights {
  readonly correct: number;
  readonly self_corrected: number;
  readonly warning: number;
  readonly peeked: number;
  readonly skipped: number;
  readonly error: number;
}

export const DEFAULT_ACCURACY_WEIGHTS: AccuracyWeights = {
  correct: 1.0,
  self_corrected: 1.0,
  warning: 0.75,
  peeked: 0.5,
  skipped: 0.0,
  error: 0.0,
};

export const TESTING_SHEIKH_ACCURACY_WEIGHTS: AccuracyWeights = {
  ...DEFAULT_ACCURACY_WEIGHTS,
  self_corrected: 0.85,
};

export function getAccuracyWeightsForMode(mode?: string): AccuracyWeights {
  if (mode === "testing_sheikh") {
    return TESTING_SHEIKH_ACCURACY_WEIGHTS;
  }
  return DEFAULT_ACCURACY_WEIGHTS;
}

export interface AccuracySummary {
  readonly accuracyPercent: number | null;
  readonly totalWords: number;
  readonly evaluatedWords: number;
  readonly correctCount: number;
  readonly selfCorrectedCount: number;
  readonly peekedCount: number;
  readonly skippedCount: number;
  readonly warningCount: number;
  readonly errorCount: number;
  readonly hiddenCount: number;
  readonly locatedCount: number;
  readonly uncertainCount: number;
}

export interface TasmeeStateMachineSnapshot {
  readonly lifecycle: SessionLifecycleState;
  readonly cursorWordIndex: number;
  readonly activeWordKey: string | null;
  readonly isComplete: boolean;
  readonly isBacktracking: boolean;
  readonly tempUnmaskedAyahKey: string | null;
  readonly words: readonly WordEvaluationRecord[];
  readonly wordStatuses: Readonly<Record<string, WordStatus>>;
  readonly accuracy: AccuracySummary;
  readonly activeDurationMs: number;
}

export interface WordUpdateMetadata {
  readonly ruleClass?: string;
  readonly isUncertain?: boolean;
  readonly heardTokenIds?: readonly number[];
  readonly startMs?: number;
  readonly endMs?: number;
  readonly snrDb?: number;
}

export interface TasmeeStateMachineOptions {
  readonly preRevealedWordKeys?: ReadonlySet<string>;
  readonly accuracyWeights?: Partial<AccuracyWeights>;
}

const VALID_LIFECYCLE_TRANSITIONS: Readonly<
  Record<SessionLifecycleState, readonly SessionLifecycleState[]>
> = {
  idle: ["initializing_mic"],
  initializing_mic: ["calibrating_noise", "listening", "cancelled"],
  calibrating_noise: ["listening", "paused", "cancelled"],
  listening: ["paused", "finalizing", "cancelled"],
  paused: ["listening", "finalizing", "cancelled"],
  finalizing: ["summary", "cancelled"],
  summary: ["idle"],
  cancelled: ["idle"],
};

export function canTransitionLifecycle(
  from: SessionLifecycleState,
  to: SessionLifecycleState,
): boolean {
  return VALID_LIFECYCLE_TRANSITIONS[from].includes(to);
}

export function computeFairAccuracy(
  records: readonly WordEvaluationRecord[],
  weights: AccuracyWeights = DEFAULT_ACCURACY_WEIGHTS,
): AccuracySummary {
  let correctCount = 0;
  let selfCorrectedCount = 0;
  let peekedCount = 0;
  let skippedCount = 0;
  let warningCount = 0;
  let errorCount = 0;
  let hiddenCount = 0;
  let locatedCount = 0;
  let uncertainCount = 0;
  let weightedSum = 0;
  let evaluatedWords = 0;

  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    if (rec.isUncertain) {
      uncertainCount += 1;
      continue;
    }
    switch (rec.status) {
      case "hidden":
        hiddenCount += 1;
        break;
      case "located":
        locatedCount += 1;
        break;
      case "correct":
        correctCount += 1;
        evaluatedWords += 1;
        weightedSum += weights.correct;
        break;
      case "self_corrected":
        selfCorrectedCount += 1;
        evaluatedWords += 1;
        weightedSum += weights.self_corrected;
        break;
      case "warning":
        warningCount += 1;
        evaluatedWords += 1;
        weightedSum += weights.warning;
        break;
      case "peeked":
        peekedCount += 1;
        evaluatedWords += 1;
        weightedSum += weights.peeked;
        break;
      case "skipped":
        skippedCount += 1;
        evaluatedWords += 1;
        weightedSum += weights.skipped;
        break;
      case "error":
        errorCount += 1;
        evaluatedWords += 1;
        weightedSum += weights.error;
        break;
    }
  }

  const rawPercent = evaluatedWords > 0 ? (weightedSum / evaluatedWords) * 100 : null;
  const accuracyPercent =
    rawPercent === null ? null : Math.round(Math.min(100, Math.max(0, rawPercent)));

  return {
    accuracyPercent,
    totalWords: records.length,
    evaluatedWords,
    correctCount,
    selfCorrectedCount,
    peekedCount,
    skippedCount,
    warningCount,
    errorCount,
    hiddenCount,
    locatedCount,
    uncertainCount,
  };
}

export class TasmeeStateMachine {
  private readonly weights: AccuracyWeights;
  private readonly wordIndexByKey: Map<string, number>;

  private lifecycle: SessionLifecycleState = "idle";
  private cursorWordIndex = 0;
  private isBacktracking = false;
  private tempUnmaskedAyahKey: string | null = null;
  private words: ReferenceWord[];
  private records: WordEvaluationRecord[];
  private activeDurationMs = 0;
  private listeningStartedAtMs: number | null = null;

  constructor(
    slice: TasmeeReferenceSlice,
    options: TasmeeStateMachineOptions = {},
  ) {
    this.words = slice.words.slice();
    this.weights = {
      ...DEFAULT_ACCURACY_WEIGHTS,
      ...(options.accuracyWeights ?? {}),
    };

    const indexMap = new Map<string, number>();
    const preRevealed = options.preRevealedWordKeys;
    this.records = slice.words.map((word, index) => {
      indexMap.set(word.wordKey, index);
      const initialStatus: WordStatus =
        preRevealed && preRevealed.has(word.wordKey) ? "located" : "hidden";
      return {
        wordKey: word.wordKey,
        surah: word.surah,
        ayah: word.ayah,
        wordNumber: word.wordNumber,
        rangeWordIndex: word.rangeWordIndex,
        expectedTokenIds: word.tokenIds,
        status: initialStatus,
        attempts: 0,
        hadPriorError: false,
        wasPeeked: false,
      };
    });
    this.wordIndexByKey = indexMap;
  }

  getLifecycle(): SessionLifecycleState {
    return this.lifecycle;
  }

  getCursorWordIndex(): number {
    return this.cursorWordIndex;
  }

  appendWords(words: readonly ReferenceWord[]): void {
    for (const word of words) {
      const idx = this.records.length;
      this.words.push(word);
      this.wordIndexByKey.set(word.wordKey, idx);
      this.records.push({
        wordKey: word.wordKey,
        surah: word.surah,
        ayah: word.ayah,
        wordNumber: word.wordNumber,
        rangeWordIndex: word.rangeWordIndex,
        expectedTokenIds: word.tokenIds,
        status: "hidden",
        attempts: 0,
        hadPriorError: false,
        wasPeeked: false,
      });
    }
  }

  getWordRecord(wordKey: string): WordEvaluationRecord | null {
    const idx = this.wordIndexByKey.get(wordKey);
    return idx === undefined ? null : this.records[idx];
  }

  transitionTo(next: SessionLifecycleState, nowMs = Date.now()): void {
    if (!canTransitionLifecycle(this.lifecycle, next)) {
      throw new Error(
        `Invalid Tasmee lifecycle transition: ${this.lifecycle} -> ${next}`,
      );
    }

    if (this.lifecycle === "listening" && this.listeningStartedAtMs !== null) {
      this.activeDurationMs += Math.max(0, nowMs - this.listeningStartedAtMs);
      this.listeningStartedAtMs = null;
    }

    if (next === "listening") {
      this.listeningStartedAtMs = nowMs;
    }

    if (next === "cancelled") {
      this.isBacktracking = false;
      this.tempUnmaskedAyahKey = null;
    }

    this.lifecycle = next;
  }

  startInitializing(nowMs = Date.now()): void {
    this.transitionTo("initializing_mic", nowMs);
  }

  onMicReady(nowMs = Date.now()): void {
    this.transitionTo("calibrating_noise", nowMs);
  }

  onCalibrationComplete(nowMs = Date.now()): void {
    this.transitionTo("listening", nowMs);
  }

  pause(nowMs = Date.now()): void {
    this.transitionTo("paused", nowMs);
  }

  resume(nowMs = Date.now()): void {
    this.transitionTo("listening", nowMs);
  }

  beginFinalizing(nowMs = Date.now()): void {
    this.transitionTo("finalizing", nowMs);
  }

  completeSummary(nowMs = Date.now()): void {
    this.transitionTo("summary", nowMs);
  }

  cancel(nowMs = Date.now()): void {
    this.transitionTo("cancelled", nowMs);
  }

  reset(preRevealedWordKeys?: ReadonlySet<string>): void {
    if (this.lifecycle !== "summary" && this.lifecycle !== "cancelled" && this.lifecycle !== "idle") {
      throw new Error(
        `Cannot reset TasmeeStateMachine from active state: ${this.lifecycle}`,
      );
    }
    this.lifecycle = "idle";
    this.cursorWordIndex = 0;
    this.isBacktracking = false;
    this.tempUnmaskedAyahKey = null;
    this.activeDurationMs = 0;
    this.listeningStartedAtMs = null;
    this.records = this.words.map((word) => ({
      wordKey: word.wordKey,
      surah: word.surah,
      ayah: word.ayah,
      wordNumber: word.wordNumber,
      rangeWordIndex: word.rangeWordIndex,
      expectedTokenIds: word.tokenIds,
      status:
        preRevealedWordKeys && preRevealedWordKeys.has(word.wordKey)
          ? "located"
          : "hidden",
      attempts: 0,
      hadPriorError: false,
      wasPeeked: false,
    }));
  }

  setCursorWordIndex(index: number): void {
    const clamped = Math.max(0, Math.min(this.records.length, index));
    this.cursorWordIndex = clamped;
  }

  setBacktracking(active: boolean): void {
    this.isBacktracking = active;
  }

  setTempUnmaskedAyahKey(ayahKey: string | null): void {
    this.tempUnmaskedAyahKey = ayahKey;
  }

  recordAttempt(wordKey: string): number {
    const idx = this.wordIndexByKey.get(wordKey);
    if (idx === undefined) {
      return 0;
    }
    const existing = this.records[idx];
    const nextAttempts = existing.attempts + 1;
    this.records[idx] = {
      ...existing,
      attempts: nextAttempts,
    };
    return nextAttempts;
  }

  resetAttempts(wordKey: string): void {
    const idx = this.wordIndexByKey.get(wordKey);
    if (idx === undefined) {
      return;
    }
    const existing = this.records[idx];
    if (existing.attempts === 0) {
      return;
    }
    this.records[idx] = {
      ...existing,
      attempts: 0,
    };
  }

  markWord(
    wordKey: string,
    status: WordStatus,
    metadata: WordUpdateMetadata = {},
  ): WordEvaluationRecord | null {
    const idx = this.wordIndexByKey.get(wordKey);
    if (idx === undefined) {
      return null;
    }
    const existing = this.records[idx];
    const GRADED: ReadonlySet<WordStatus> =
      new Set(["correct", "self_corrected", "warning", "error"]);

    const isGrade = GRADED.has(status);
    const uncertain = metadata.isUncertain ?? false;
    const wasPeeked = existing.wasPeeked || status === "peeked";

    const hadPriorError =
      existing.hadPriorError ||
      (!uncertain &&
        (status === "error" || status === "warning" || status === "skipped"));

    // الحالات المؤقتة لا تمحو حكمًا سابقًا
    const keepExisting =
      (status === "located" &&
        (GRADED.has(existing.status) || existing.status === "peeked")) ||
      (status === "peeked" && GRADED.has(existing.status));

    let resolved: WordStatus = keepExisting ? existing.status : status;
    if (status === "correct") {
      resolved = wasPeeked ? "peeked" : hadPriorError ? "self_corrected" : "correct";
    }

    const updated: WordEvaluationRecord = {
      ...existing,
      status: resolved,
      hadPriorError,
      wasPeeked,
      ruleClass: isGrade
        ? metadata.ruleClass
        : (metadata.ruleClass ?? existing.ruleClass),
      isUncertain: isGrade ? uncertain : (metadata.isUncertain ?? existing.isUncertain),
      heardTokenIds: isGrade
        ? metadata.heardTokenIds
        : (metadata.heardTokenIds ?? existing.heardTokenIds),
      startMs: metadata.startMs ?? existing.startMs,
      endMs: metadata.endMs ?? existing.endMs,
      snrDb: metadata.snrDb ?? existing.snrDb,
    };
    this.records[idx] = updated;
    return updated;
  }

  dismissMistake(wordKey: string): WordEvaluationRecord | null {
    const idx = this.wordIndexByKey.get(wordKey);
    if (idx === undefined) {
      return null;
    }
    const existing = this.records[idx];
    if (
      existing.status !== "error" &&
      existing.status !== "warning" &&
      existing.status !== "skipped"
    ) {
      return existing;
    }
    const updated: WordEvaluationRecord = {
      ...existing,
      status: "correct",
      hadPriorError: false,
      isUncertain: false,
    };
    this.records[idx] = updated;
    return updated;
  }

  getNextAyahFirstWord(fromWordIndex = this.cursorWordIndex): ReferenceWord | null {
    if (this.words.length === 0) {
      return null;
    }
    const safeIndex = Math.max(
      0,
      Math.min(this.words.length - 1, fromWordIndex),
    );
    const currentWord = this.words[safeIndex];
    for (let i = safeIndex + 1; i < this.words.length; i += 1) {
      const candidate = this.words[i];
      if (
        candidate.surah !== currentWord.surah ||
        candidate.ayah !== currentWord.ayah
      ) {
        return candidate;
      }
    }
    return null;
  }

  getActiveDurationMs(nowMs = Date.now()): number {
    if (this.lifecycle === "listening" && this.listeningStartedAtMs !== null) {
      return this.activeDurationMs + Math.max(0, nowMs - this.listeningStartedAtMs);
    }
    return this.activeDurationMs;
  }

  getAccuracySummary(): AccuracySummary {
    return computeFairAccuracy(this.records, this.weights);
  }

  getSnapshot(nowMs = Date.now()): TasmeeStateMachineSnapshot {
    const wordStatuses: Record<string, WordStatus> = {};
    for (let i = 0; i < this.records.length; i += 1) {
      const rec = this.records[i];
      wordStatuses[rec.wordKey] = rec.status;
    }
    const isComplete = this.cursorWordIndex >= this.records.length;
    const activeWordKey = isComplete
      ? null
      : this.records[this.cursorWordIndex].wordKey;

    return {
      lifecycle: this.lifecycle,
      cursorWordIndex: this.cursorWordIndex,
      activeWordKey,
      isComplete,
      isBacktracking: this.isBacktracking,
      tempUnmaskedAyahKey: this.tempUnmaskedAyahKey,
      words: this.records.slice(),
      wordStatuses,
      accuracy: this.getAccuracySummary(),
      activeDurationMs: this.getActiveDurationMs(nowMs),
    };
  }
}
