import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { TajweedChunk } from "@quran-lab/tajweedformer";
import { TasmeeDefensiveTracker } from "./tasmee-defensive-tracker.ts";
import {
  filterPostTakeFlagsWithHafsRules,
  resolveSnrUncertainty,
} from "./tasmee-hafs-rules.ts";
import type { CalibratedFlag } from "./tasmee-feedback.ts";
import type { ReferenceWord, TasmeeReferenceSlice } from "./tasmee-reference.ts";
import { computeFairAccuracy } from "./tasmee-state-machine.ts";
import { TasmeeVadGate } from "./tasmee-vad.ts";

interface WordSpec {
  readonly surah: number;
  readonly ayah: number;
  readonly tokenIds: readonly number[];
}

function buildSlice(specs: readonly WordSpec[]): TasmeeReferenceSlice {
  let unitCursor = 0;
  const wordNumberByAyah = new Map<string, number>();
  const words: ReferenceWord[] = specs.map((spec, idx) => {
    const ayahKey = `${spec.surah}:${spec.ayah}`;
    const wordNumber = (wordNumberByAyah.get(ayahKey) ?? 0) + 1;
    wordNumberByAyah.set(ayahKey, wordNumber);
    const word: ReferenceWord = {
      wordKey: `${spec.surah}:${spec.ayah}:${wordNumber}`,
      surah: spec.surah,
      ayah: spec.ayah,
      wordNumber,
      rangeWordIndex: idx,
      unitStart: unitCursor,
      unitEnd: unitCursor + spec.tokenIds.length,
      tokenIds: [...spec.tokenIds],
    };
    unitCursor += spec.tokenIds.length;
    return word;
  });
  const ayahs: { surah: number; ayah: number }[] = [];
  const seenAyahs = new Set<string>();
  for (const w of words) {
    const key = `${w.surah}:${w.ayah}`;
    if (!seenAyahs.has(key)) {
      seenAyahs.add(key);
      ayahs.push({ surah: w.surah, ayah: w.ayah });
    }
  }
  const first = words[0];
  const last = words[words.length - 1];
  return {
    range: {
      startSurah: first?.surah ?? 1,
      startAyah: first?.ayah ?? 1,
      endSurah: last?.surah ?? 1,
      endAyah: last?.ayah ?? 1,
    },
    ayahs,
    units: [],
    words,
  };
}

function singleAyahSlice(
  wordTokens: readonly (readonly number[])[],
): TasmeeReferenceSlice {
  return buildSlice(
    wordTokens.map((tokenIds) => ({ surah: 1, ayah: 1, tokenIds })),
  );
}

function mkChunk(ids: readonly number[], isFinal = true): TajweedChunk {
  return {
    heads: {},
    decoded: {
      text: "",
      tokens: ids.map((id, idx) => ({
        id,
        name: String(id),
        firstMs: idx * 60,
        peakMs: idx * 60 + 30,
        lastMs: (idx + 1) * 60,
        confidence: 0.96,
      })),
      words: [],
      frames: [],
      settled: ids.length,
      isFinal,
    },
  } as unknown as TajweedChunk;
}

function makeToneFrame(
  sampleCount: number,
  amplitude: number,
  freqHz = 180,
  sampleRate = 16_000,
): Float32Array {
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    out[i] = amplitude * Math.sin((2 * Math.PI * freqHz * i) / sampleRate);
  }
  return out;
}

describe("tasmee-integration", () => {
  it("VAD calibration detects speech, then defensive tracker resyncs after backtrack", () => {
    const vad = new TasmeeVadGate();
    const frameSize = 320; // 20ms at 16kHz; 25 frames = 500ms calibration

    let snap = vad.getSnapshot();
    for (let i = 0; i < 25; i += 1) {
      vad.processFrame(makeToneFrame(frameSize, 0.005));
      snap = vad.getSnapshot();
    }
    assert.equal(snap.phase, "active");
    assert.equal(snap.calibrationProgress, 1);
    assert.ok(snap.noiseFloorRms > 0.002 && snap.noiseFloorRms < 0.006);

    const speech = vad.processFrame(makeToneFrame(frameSize, 0.1, 220));
    assert.equal(speech.isSpeech, true);
    assert.ok(speech.snrDb > 10);
    const speechSnap = vad.getSnapshot();
    assert.equal(speechSnap.isSpeech, true);
    assert.ok(speechSnap.currentSnrDb > 10);

    const tracker = new TasmeeDefensiveTracker(
      singleAyahSlice([
        [3, 31, 4],
        [5, 32, 6],
        [7, 33, 8],
        [9, 31, 10],
      ]),
    );

    let trackerSnap = tracker.pushChunk(
      mkChunk([3, 31, 4, 1, 5, 32, 6, 1, 7, 33, 8, 1]),
    );
    assert.equal(trackerSnap.cursorWordIndex, 3);
    assert.equal(trackerSnap.accuracy.errorCount, 0);

    trackerSnap = tracker.pushChunk(
      mkChunk(
        [3, 31, 4, 1, 5, 32, 6, 1, 7, 33, 8, 1, 3, 31, 4, 1, 5, 32, 6, 1],
        false,
      ),
    );
    assert.equal(trackerSnap.isBacktracking, true);
    assert.equal(trackerSnap.cursorWordIndex, 2);
    assert.equal(trackerSnap.accuracy.errorCount, 0);

    trackerSnap = tracker.pushChunk(
      mkChunk([
        3, 31, 4, 1, 5, 32, 6, 1, 7, 33, 8, 1,
        3, 31, 4, 1, 5, 32, 6, 1, 7, 33, 8, 1, 9, 31, 10, 1,
      ]),
    );
    assert.equal(trackerSnap.isBacktracking, false);
    assert.equal(trackerSnap.cursorWordIndex, 4);
    assert.equal(trackerSnap.wordStatuses["1:1:4"], "correct");
    assert.equal(trackerSnap.accuracy.errorCount, 0);
    assert.equal(tracker.getStateMachine().getWordRecord("1:1:2")?.status, "correct");
  });

  it("lookahead smart skip marks the omitted word skipped without cascading errors", () => {
    const tracker = new TasmeeDefensiveTracker(
      singleAyahSlice([
        [3, 31, 4],
        [5, 32, 6],
        [7, 33, 8],
        [9, 31, 10],
      ]),
    );

    const snap = tracker.pushChunk(
      mkChunk([3, 31, 4, 1, 7, 33, 8, 1, 9, 31, 10, 1]),
    );

    assert.equal(snap.cursorWordIndex, 4);
    assert.equal(snap.wordStatuses["1:1:1"], "correct");
    assert.equal(snap.wordStatuses["1:1:2"], "skipped");
    assert.equal(snap.wordStatuses["1:1:3"], "correct");
    assert.equal(snap.wordStatuses["1:1:4"], "correct");
    assert.equal(snap.accuracy.errorCount, 0);
    assert.equal(snap.accuracy.skippedCount, 1);
    assert.equal(
      tracker.getStateMachine().getWordRecord("1:1:2")?.status,
      "skipped",
    );
  });

  it("holdOnMistake retries to self_corrected, then 3 wrong attempts force error advance", () => {
    const tracker = new TasmeeDefensiveTracker(
      singleAyahSlice([
        [3, 31, 4],
        [5, 32, 6],
      ]),
      { holdOnMistake: true, maxAttempts: 3 },
    );

    const wrong = [20, 32, 21, 1];
    let snap = tracker.pushChunk(mkChunk(wrong));
    assert.equal(snap.cursorWordIndex, 0);
    assert.equal(snap.attemptsOnCurrentWord, 1);
    assert.equal(snap.lastEvent?.kind, "wrong_retry");

    snap = tracker.pushChunk(mkChunk([...wrong, 3, 31, 4, 1]));
    assert.equal(snap.cursorWordIndex, 1);
    assert.equal(snap.wordStatuses["1:1:1"], "self_corrected");
    assert.equal(snap.attemptsOnCurrentWord, 0);

    const streamAfterWord1 = [...wrong, 3, 31, 4, 1];
    snap = tracker.pushChunk(mkChunk([...streamAfterWord1, ...wrong]));
    assert.equal(snap.cursorWordIndex, 1);
    assert.equal(snap.attemptsOnCurrentWord, 1);
    assert.equal(snap.lastEvent?.kind, "wrong_retry");

    snap = tracker.pushChunk(
      mkChunk([...streamAfterWord1, ...wrong, ...wrong]),
    );
    assert.equal(snap.cursorWordIndex, 1);
    assert.equal(snap.attemptsOnCurrentWord, 2);
    assert.equal(snap.lastEvent?.kind, "wrong_retry");

    snap = tracker.pushChunk(
      mkChunk([...streamAfterWord1, ...wrong, ...wrong, ...wrong]),
    );
    assert.equal(snap.cursorWordIndex, 2);
    assert.equal(snap.wordStatuses["1:1:2"], "error");
    assert.equal(snap.lastEvent?.kind, "wrong_skip");
    assert.equal(snap.accuracy.errorCount, 1);
    assert.equal(snap.accuracy.selfCorrectedCount, 1);
  });

  it("peekNextAyahFirstWord targets next ayah, peek earns 0.5 credit, dismissMistake recalculates", () => {
    const tracker = new TasmeeDefensiveTracker(
      buildSlice([
        { surah: 1, ayah: 1, tokenIds: [3, 31, 4] },
        { surah: 1, ayah: 1, tokenIds: [5, 32, 6] },
        { surah: 1, ayah: 1, tokenIds: [7, 33, 8] },
        { surah: 1, ayah: 2, tokenIds: [9, 31, 10] },
        { surah: 1, ayah: 2, tokenIds: [11, 32, 12] },
        { surah: 1, ayah: 2, tokenIds: [13, 33, 14] },
      ]),
    );
    const sm = tracker.getStateMachine();

    const peeked = tracker.peekNextAyahFirstWord();
    assert.equal(peeked.wordKey, "1:2:1");
    assert.equal(peeked.snapshot.wordStatuses["1:2:1"], "peeked");
    assert.equal(peeked.snapshot.wordStatuses["1:1:1"], "hidden");
    assert.equal(sm.getWordRecord("1:2:1")?.status, "peeked");

    sm.markWord("1:1:1", "correct");
    sm.markWord("1:1:2", "error");

    const before = computeFairAccuracy(sm.getSnapshot().words);
    assert.equal(before.peekedCount, 1);
    assert.equal(before.errorCount, 1);
    assert.equal(before.evaluatedWords, 3);
    // Weighted: 1.0 (correct) + 0.0 (error) + 0.5 (peeked) = 1.5 / 3 = 50%
    assert.equal(before.accuracyPercent, 50);

    sm.dismissMistake("1:1:2");
    assert.equal(sm.getWordRecord("1:1:2")?.status, "correct");

    const after = computeFairAccuracy(sm.getSnapshot().words);
    assert.equal(after.errorCount, 0);
    assert.equal(after.correctCount, 2);
    // Weighted: 1.0 + 1.0 + 0.5 = 2.5 / 3 = 83%
    assert.equal(after.accuracyPercent, 83);
    assert.ok(after.accuracyPercent > before.accuracyPercent);
  });

  it("Hafs lisp exemption filters flags and low-SNR downgrades red errors to uncertain warning", () => {
    const slice = buildSlice([{ surah: 2, ayah: 2, tokenIds: [11, 31, 3] }]);
    const makeFlag = (
      ruleClass: string,
      expectedUnits: readonly number[],
    ): CalibratedFlag => ({
      kind: "site",
      wordKey: "2:2:1",
      surah: 2,
      ayah: 2,
      wordNumber: 1,
      rangeWordIndex: 0,
      ruleClass,
      status: "validated",
      score: 4.5,
      threshold: 2.0,
      severity: "red",
      expectedUnits,
      predictedUnits: [20, 31],
    });

    const lispFlag = makeFlag("cons_sub", [11, 31]);
    const plainFlag = makeFlag("cons_sub", [3, 31]);
    const filtered = filterPostTakeFlagsWithHafsRules(
      [lispFlag, plainFlag],
      slice,
      { exemptLetters: ["ر"] },
    );
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].expectedUnits[0], 3);

    const unfiltered = filterPostTakeFlagsWithHafsRules(
      [lispFlag, plainFlag],
      slice,
      {},
    );
    assert.equal(unfiltered.length, 2);

    assert.deepEqual(resolveSnrUncertainty(null), { isUncertain: false });
    assert.deepEqual(
      resolveSnrUncertainty({
        startMs: 0,
        endMs: 100,
        sampleCount: 0,
        speechFrameRatio: 0,
        meanSnrDb: 0,
        minSnrDb: 0,
        uncertain: true,
      }),
      { isUncertain: false },
    );
    const uncertain = resolveSnrUncertainty({
      startMs: 0,
      endMs: 200,
      sampleCount: 10,
      speechFrameRatio: 0.8,
      meanSnrDb: 3.2,
      minSnrDb: 2.1,
      uncertain: true,
    });
    assert.equal(uncertain.isUncertain, true);
    assert.equal(uncertain.snrDb, 3.2);

    // End-to-end downgrade: defensive tracker converts the failed word to a
    // low-SNR uncertain warning instead of a red error.
    const vad = new TasmeeVadGate({ calibrationMs: 100 });
    for (let i = 0; i < 5; i += 1) {
      vad.processFrame(makeToneFrame(320, 0.08, 180));
    }
    // Post-calibration frames over the loud floor: SNR stays below the
    // uncertain threshold so evaluateWindowSnr reports uncertain=true.
    for (let i = 0; i < 10; i += 1) {
      vad.processFrame(makeToneFrame(320, 0.14, 220));
    }
    const tracker = new TasmeeDefensiveTracker(
      buildSlice([{ surah: 2, ayah: 2, tokenIds: [3, 31, 4] }]),
      {
        holdOnMistake: false,
        evaluateWindowSnr: (startMs, endMs) =>
          vad.evaluateWindowSnr(startMs, endMs),
      },
    );
    const snap = tracker.pushChunk(mkChunk([20, 32, 21, 1]));
    assert.equal(snap.wordStatuses["2:2:1"], "warning");
    const record = snap.words[0];
    assert.equal(record?.isUncertain, true);
    assert.equal(record?.ruleClass, "low_snr_uncertain");
    assert.equal(snap.accuracy.errorCount, 0);
    assert.equal(snap.accuracy.uncertainCount, 1);
    assert.equal(snap.lastEvent?.kind, "warning");
  });
});
