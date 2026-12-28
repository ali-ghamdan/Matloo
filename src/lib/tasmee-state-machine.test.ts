import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ReferenceWord, TasmeeReferenceSlice } from "./tasmee-reference.ts";
import {
  DEFAULT_ACCURACY_WEIGHTS,
  TESTING_SHEIKH_ACCURACY_WEIGHTS,
  TasmeeStateMachine,
  canTransitionLifecycle,
  computeFairAccuracy,
  getAccuracyWeightsForMode,
  type WordEvaluationRecord,
  type WordStatus,
} from "./tasmee-state-machine.ts";

function makeWord(
  surah: number,
  ayah: number,
  wordNumber: number,
  rangeWordIndex: number,
): ReferenceWord {
  return {
    wordKey: `${surah}:${ayah}:${wordNumber}`,
    surah,
    ayah,
    wordNumber,
    rangeWordIndex,
    unitStart: rangeWordIndex * 2,
    unitEnd: rangeWordIndex * 2 + 2,
    tokenIds: [2, 31],
  };
}

function makeSlice(): TasmeeReferenceSlice {
  const words: ReferenceWord[] = [
    makeWord(1, 1, 1, 0),
    makeWord(1, 1, 2, 1),
    makeWord(1, 2, 1, 2),
    makeWord(1, 2, 2, 3),
    makeWord(1, 3, 1, 4),
    makeWord(1, 3, 2, 5),
  ];
  return {
    range: { startSurah: 1, startAyah: 1, endSurah: 1, endAyah: 3 },
    ayahs: [
      { surah: 1, ayah: 1 },
      { surah: 1, ayah: 2 },
      { surah: 1, ayah: 3 },
    ],
    units: [],
    words,
  };
}

describe("tasmee-state-machine", () => {
  it("enforces valid session lifecycle transitions and tracks active listening duration", () => {
    const sm = new TasmeeStateMachine(makeSlice());
    assert.equal(sm.getLifecycle(), "idle");
    assert.equal(canTransitionLifecycle("idle", "listening"), false);

    assert.throws(() => sm.transitionTo("listening"));

    sm.startInitializing(1000);
    assert.equal(sm.getLifecycle(), "initializing_mic");

    sm.onMicReady(1200);
    assert.equal(sm.getLifecycle(), "calibrating_noise");

    sm.onCalibrationComplete(1700);
    assert.equal(sm.getLifecycle(), "listening");

    sm.pause(6700);
    assert.equal(sm.getLifecycle(), "paused");
    assert.equal(sm.getActiveDurationMs(7000), 5000);

    sm.resume(10_000);
    assert.equal(sm.getLifecycle(), "listening");

    sm.beginFinalizing(15_000);
    assert.equal(sm.getLifecycle(), "finalizing");
    assert.equal(sm.getActiveDurationMs(16_000), 10_000);

    sm.completeSummary(16_000);
    assert.equal(sm.getLifecycle(), "summary");

    sm.reset();
    assert.equal(sm.getLifecycle(), "idle");
    assert.equal(sm.getActiveDurationMs(), 0);
  });

  it("supports cancellation from active states and blocks reset while listening", () => {
    const sm = new TasmeeStateMachine(makeSlice());
    sm.startInitializing(0);
    sm.onMicReady(100);
    sm.onCalibrationComplete(600);
    assert.throws(() => sm.reset());

    sm.cancel(2000);
    assert.equal(sm.getLifecycle(), "cancelled");
    sm.reset();
    assert.equal(sm.getLifecycle(), "idle");
  });

  it("models WordStatus states and promotes error->correct to self_corrected", () => {
    const sm = new TasmeeStateMachine(makeSlice());
    assert.equal(sm.getWordRecord("1:1:1")?.status, "hidden");

    sm.markWord("1:1:1", "correct", { startMs: 0, endMs: 400 });
    assert.equal(sm.getWordRecord("1:1:1")?.status, "correct");

    sm.recordAttempt("1:1:2");
    sm.markWord("1:1:2", "error", { ruleClass: "cons_sub", heardTokenIds: [5] });
    assert.equal(sm.getWordRecord("1:1:2")?.status, "error");
    assert.equal(sm.getWordRecord("1:1:2")?.attempts, 1);

    // Correcting a word that previously failed promotes it to self_corrected
    sm.markWord("1:1:2", "correct", { startMs: 450, endMs: 900 });
    assert.equal(sm.getWordRecord("1:1:2")?.status, "self_corrected");

    sm.markWord("1:2:1", "peeked");
    sm.markWord("1:2:2", "skipped");
    sm.markWord("1:3:1", "warning", { isUncertain: true, snrDb: 4.2 });
    sm.markWord("1:3:2", "error", { ruleClass: "cons_del" });

    const snap = sm.getSnapshot();
    assert.equal(snap.accuracy.correctCount, 1);
    assert.equal(snap.accuracy.selfCorrectedCount, 1);
    assert.equal(snap.accuracy.peekedCount, 1);
    assert.equal(snap.accuracy.skippedCount, 1);
    assert.equal(snap.accuracy.warningCount, 0);
    assert.equal(snap.accuracy.errorCount, 1);
    assert.equal(snap.accuracy.uncertainCount, 1);
    assert.equal(snap.accuracy.hiddenCount, 0);
    assert.equal(snap.accuracy.evaluatedWords, 5);

    // Uncertain words are excluded; peeked (0.5) and skipped (0) are included:
    // (1.0 + 1.0 + 0.5 + 0.0 + 0.0) / 5 = 50%
    assert.equal(snap.accuracy.accuracyPercent, 50);
  });

  it("recalculates accuracy when dismissing a mistake and does not double-penalize", () => {
    const sm = new TasmeeStateMachine(makeSlice());
    sm.markWord("1:1:1", "correct");
    sm.markWord("1:1:2", "error", { ruleClass: "cons_sub" });
    // Repeated error on same unique word keeps evaluatedWords = 2
    sm.markWord("1:1:2", "error", { ruleClass: "cons_sub" });

    assert.equal(sm.getAccuracySummary().evaluatedWords, 2);
    assert.equal(sm.getAccuracySummary().errorCount, 1);
    assert.equal(sm.getAccuracySummary().accuracyPercent, 50);

    sm.dismissMistake("1:1:2");
    assert.equal(sm.getWordRecord("1:1:2")?.status, "correct");
    assert.equal(sm.getAccuracySummary().errorCount, 0);
    assert.equal(sm.getAccuracySummary().accuracyPercent, 100);
  });

  it("finds the first word of the next ayah via getNextAyahFirstWord", () => {
    const sm = new TasmeeStateMachine(makeSlice());
    assert.equal(sm.getNextAyahFirstWord(0)?.wordKey, "1:2:1");
    assert.equal(sm.getNextAyahFirstWord(1)?.wordKey, "1:2:1");
    assert.equal(sm.getNextAyahFirstWord(2)?.wordKey, "1:3:1");
    assert.equal(sm.getNextAyahFirstWord(4), null);
    assert.equal(sm.getNextAyahFirstWord(5), null);
  });

  it("does not derive an accuracy score from location-only progress", () => {
    const sm = new TasmeeStateMachine(makeSlice());
    sm.markWord("1:1:1", "located");
    sm.markWord("1:1:2", "located");
    const summary = sm.getAccuracySummary();
    assert.equal(summary.accuracyPercent, null);
    assert.equal(summary.locatedCount, 2);
    assert.equal(summary.evaluatedWords, 0);
  });

  it("returns no accuracy score when there are no evaluated words", () => {
    const summary = computeFairAccuracy([]);
    assert.equal(summary.accuracyPercent, null);
    assert.equal(summary.evaluatedWords, 0);
  });

  it("weights self_corrected at 0.85 only in testing_sheikh mode", () => {
    assert.equal(getAccuracyWeightsForMode("strict_hide"), DEFAULT_ACCURACY_WEIGHTS);
    assert.equal(getAccuracyWeightsForMode("follow_along"), DEFAULT_ACCURACY_WEIGHTS);
    assert.equal(getAccuracyWeightsForMode("strict_hide").self_corrected, 1.0);
    assert.equal(getAccuracyWeightsForMode("testing_sheikh"), TESTING_SHEIKH_ACCURACY_WEIGHTS);
    assert.equal(getAccuracyWeightsForMode("testing_sheikh").self_corrected, 0.85);
    assert.equal(getAccuracyWeightsForMode(undefined), DEFAULT_ACCURACY_WEIGHTS);

    const mkRecord = (idx: number, status: WordStatus): WordEvaluationRecord => ({
      wordKey: `1:1:${idx + 1}`,
      surah: 1,
      ayah: 1,
      wordNumber: idx + 1,
      rangeWordIndex: idx,
      expectedTokenIds: [2, 31],
      status,
      attempts: status === "self_corrected" ? 2 : 1,
      hadPriorError: status === "self_corrected",
      wasPeeked: false,
    });
    const words: WordEvaluationRecord[] = [
      mkRecord(0, "correct"),
      mkRecord(1, "correct"),
      mkRecord(2, "correct"),
      mkRecord(3, "correct"),
      mkRecord(4, "correct"),
      mkRecord(5, "self_corrected"),
    ];

    const training = computeFairAccuracy(words, getAccuracyWeightsForMode("strict_hide"));
    assert.equal(training.accuracyPercent, 100);
    assert.equal(training.selfCorrectedCount, 1);

    const testing = computeFairAccuracy(words, getAccuracyWeightsForMode("testing_sheikh"));
    // 5.85 / 6 = 97.5% -> 98%
    assert.equal(testing.accuracyPercent, 98);
    assert.equal(testing.selfCorrectedCount, 1);
  });

  it("keeps internal words in sync across appendWords, getNextAyahFirstWord, and reset", () => {
    const sm = new TasmeeStateMachine(makeSlice());
    const initialTotal = sm.getSnapshot().words.length;

    sm.appendWords([makeWord(99, 99, 1, initialTotal)]);

    const nextAyahFirst = sm.getNextAyahFirstWord(initialTotal - 1);
    assert.equal(nextAyahFirst?.wordKey, "99:99:1");

    sm.reset();
    assert.equal(sm.getWordRecord("99:99:1")?.status, "hidden");
    assert.equal(sm.getSnapshot().words.length, initialTotal + 1);
  });

  it("preserves prior grades against located/peeked and clears error details on self_corrected", () => {
    const sm = new TasmeeStateMachine(makeSlice());

    sm.markWord("1:1:1", "error", { ruleClass: "cons_sub", heardTokenIds: [9] });
    sm.markWord("1:1:1", "located");
    assert.equal(sm.getWordRecord("1:1:1")?.status, "error");
    assert.equal(sm.getWordRecord("1:1:1")?.ruleClass, "cons_sub");

    sm.markWord("1:1:1", "peeked");
    assert.equal(sm.getWordRecord("1:1:1")?.status, "error");
    assert.equal(sm.getWordRecord("1:1:1")?.wasPeeked, true);

    sm.markWord("1:1:2", "error", { ruleClass: "cons_sub", heardTokenIds: [7] });
    sm.markWord("1:1:2", "correct");
    assert.equal(sm.getWordRecord("1:1:2")?.status, "self_corrected");
    assert.equal(sm.getWordRecord("1:1:2")?.ruleClass, undefined);
    assert.equal(sm.getWordRecord("1:1:2")?.heardTokenIds, undefined);

    sm.markWord("1:2:1", "peeked");
    sm.markWord("1:2:1", "located");
    assert.equal(sm.getWordRecord("1:2:1")?.status, "peeked");
    sm.markWord("1:2:1", "correct");
    assert.equal(sm.getWordRecord("1:2:1")?.status, "peeked");

    sm.recordAttempt("1:2:2");
    assert.equal(sm.getWordRecord("1:2:2")?.attempts, 1);
    sm.resetAttempts("1:2:2");
    assert.equal(sm.getWordRecord("1:2:2")?.attempts, 0);
  });
});
