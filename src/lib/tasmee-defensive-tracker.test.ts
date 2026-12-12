import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { TajweedChunk } from "@quran-lab/tajweedformer";
import { TasmeeDefensiveTracker } from "./tasmee-defensive-tracker.ts";
import type { ReferenceWord, TasmeeReferenceSlice } from "./tasmee-reference.ts";

function buildSlice(wordTokens: readonly (readonly number[])[]): TasmeeReferenceSlice {
  let unitCursor = 0;
  const words: ReferenceWord[] = wordTokens.map((tokenIds, idx) => {
    const w: ReferenceWord = {
      wordKey: `1:1:${idx + 1}`,
      surah: 1,
      ayah: 1,
      wordNumber: idx + 1,
      rangeWordIndex: idx,
      unitStart: unitCursor,
      unitEnd: unitCursor + tokenIds.length,
      tokenIds: [...tokenIds],
    };
    unitCursor += tokenIds.length;
    return w;
  });
  return {
    range: { startSurah: 1, startAyah: 1, endSurah: 1, endAyah: 1 },
    ayahs: [{ surah: 1, ayah: 1 }],
    units: [],
    words,
  };
}

function buildMultiAyahSlice(): TasmeeReferenceSlice {
  const words: ReferenceWord[] = [
    {
      wordKey: "1:1:1",
      surah: 1,
      ayah: 1,
      wordNumber: 1,
      rangeWordIndex: 0,
      unitStart: 0,
      unitEnd: 2,
      tokenIds: [3, 31],
    },
    {
      wordKey: "1:1:2",
      surah: 1,
      ayah: 1,
      wordNumber: 2,
      rangeWordIndex: 1,
      unitStart: 2,
      unitEnd: 4,
      tokenIds: [4, 32],
    },
    {
      wordKey: "1:2:1",
      surah: 1,
      ayah: 2,
      wordNumber: 1,
      rangeWordIndex: 2,
      unitStart: 4,
      unitEnd: 6,
      tokenIds: [5, 33],
    },
    {
      wordKey: "1:2:2",
      surah: 1,
      ayah: 2,
      wordNumber: 2,
      rangeWordIndex: 3,
      unitStart: 6,
      unitEnd: 8,
      tokenIds: [6, 31],
    },
  ];
  return {
    range: { startSurah: 1, startAyah: 1, endSurah: 1, endAyah: 2 },
    ayahs: [
      { surah: 1, ayah: 1 },
      { surah: 1, ayah: 2 },
    ],
    units: [],
    words,
  };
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

describe("tasmee-defensive-tracker", () => {
  it("enters silent backtrack resync when restarting from the beginning of the ayah", () => {
    const slice = buildSlice([
      [3, 31, 4], // w1
      [5, 32, 6], // w2
      [7, 33, 8], // w3
      [9, 31, 10], // w4
    ]);
    const tracker = new TasmeeDefensiveTracker(slice);

    // Recite w1, w2, w3
    let snap = tracker.pushChunk(
      mkChunk([3, 31, 4, 1, 5, 32, 6, 1, 7, 33, 8, 1]),
    );
    assert.equal(snap.cursorWordIndex, 3);

    // Restart from w1, w2 while still in same ayah -> silent resync without error
    snap = tracker.pushChunk(
      mkChunk([
        3, 31, 4, 1, 5, 32, 6, 1, 7, 33, 8, 1,
        3, 31, 4, 1, 5, 32, 6, 1,
      ], false),
    );
    assert.equal(snap.isBacktracking, true);
    assert.equal(snap.cursorWordIndex, 3);
    assert.equal(snap.accuracy.errorCount, 0);

    // Finish w3, w4 -> exits backtracking and completes w4 cleanly
    snap = tracker.pushChunk(
      mkChunk([
        3, 31, 4, 1, 5, 32, 6, 1, 7, 33, 8, 1,
        3, 31, 4, 1, 5, 32, 6, 1, 7, 33, 8, 1, 9, 31, 10, 1,
      ]),
    );
    assert.equal(snap.isBacktracking, false);
    assert.equal(snap.cursorWordIndex, 4);
    assert.equal(snap.wordStatuses["1:1:4"], "correct");
    assert.equal(snap.accuracy.errorCount, 0);
  });

  it("performs lookahead smart skip when a word is accidentally omitted", () => {
    const slice = buildSlice([
      [3, 31, 4], // w1
      [5, 32, 6], // w2 (skipped)
      [7, 33, 8], // w3
      [9, 31, 10], // w4
    ]);
    const tracker = new TasmeeDefensiveTracker(slice);

    // Recite w1, skip w2, recite w3 and w4
    const snap = tracker.pushChunk(
      mkChunk([3, 31, 4, 1, 7, 33, 8, 1, 9, 31, 10, 1]),
    );
    assert.equal(snap.cursorWordIndex, 4);
    assert.equal(snap.wordStatuses["1:1:1"], "correct");
    assert.equal(snap.wordStatuses["1:1:2"], "skipped");
    assert.equal(snap.wordStatuses["1:1:3"], "correct");
    assert.equal(snap.wordStatuses["1:1:4"], "correct");
  });

  it("advances immediately on first mistake when holdOnMistake is false", () => {
    const slice = buildSlice([
      [3, 31, 4],
      [5, 32, 6],
    ]);
    const tracker = new TasmeeDefensiveTracker(slice, {
      holdOnMistake: false,
    });

    const snap = tracker.pushChunk(mkChunk([20, 32, 21, 1, 5, 32, 6, 1]));
    assert.equal(snap.cursorWordIndex, 2);
    assert.equal(snap.wordStatuses["1:1:1"], "error");
    assert.equal(snap.wordStatuses["1:1:2"], "correct");
    assert.equal(snap.attemptsOnCurrentWord, 0);
  });

  it("holds up to 3 attempts and marks self_corrected on recovery when holdOnMistake is true", () => {
    const slice = buildSlice([[3, 31, 4]]);
    const tracker = new TasmeeDefensiveTracker(slice, {
      holdOnMistake: true,
      maxAttempts: 3,
    });

    let snap = tracker.pushChunk(mkChunk([20, 32, 21, 1]));
    assert.equal(snap.cursorWordIndex, 0);
    assert.equal(snap.attemptsOnCurrentWord, 1);
    assert.equal(snap.lastEvent?.kind, "wrong_retry");

    snap = tracker.pushChunk(mkChunk([20, 32, 21, 1, 3, 31, 4, 1]));
    assert.equal(snap.cursorWordIndex, 1);
    assert.equal(snap.wordStatuses["1:1:1"], "self_corrected");
  });

  it("supports silence auto-nudge/auto-peek and peeks next ayah first word correctly", () => {
    const tracker = new TasmeeDefensiveTracker(buildMultiAyahSlice(), {
      autoNudgeOnSilenceMs: 3000,
      autoPeekOnSilenceMs: 5000,
    });

    const nudge = tracker.onSilenceElapsed(3200);
    assert.equal(nudge.action, "nudge");
    assert.equal(nudge.wordKey, "1:1:1");

    const peek = tracker.onSilenceElapsed(5100);
    assert.equal(peek.action, "peek");
    assert.equal(peek.wordKey, "1:1:1");
    assert.equal(peek.snapshot.wordStatuses["1:1:1"], "peeked");

    // Shift+Space equivalent must reveal 1:2:1 (next ayah), NOT current cursor word
    const nextAyahPeek = tracker.peekNextAyahFirstWord();
    assert.equal(nextAyahPeek.wordKey, "1:2:1");
    assert.equal(nextAyahPeek.snapshot.wordStatuses["1:2:1"], "peeked");
    assert.equal(nextAyahPeek.snapshot.wordStatuses["1:1:2"], "hidden");
  });
});
