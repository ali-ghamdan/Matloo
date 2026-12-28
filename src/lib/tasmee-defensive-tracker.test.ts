import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { TajweedChunk } from "@quran-lab/tajweedformer";
import {
  TasmeeDefensiveTracker,
  matchUniqueStartingAyah,
} from "./tasmee-defensive-tracker.ts";
import {
  sliceReferenceByWordRange,
  type AyahStartPrefix,
  type ReferenceWord,
  type TasmeeReferenceSlice,
} from "./tasmee-reference.ts";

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
  it("records exact word bounds with padded replay cut timestamps", () => {
    const slice = buildSlice([
      [3, 31],
      [4, 32],
    ]);
    const tracker = new TasmeeDefensiveTracker(slice);
    const snap = tracker.pushChunk(mkChunk([3, 31, 1, 4, 32, 1], true));
    const span = snap.wordTimings["1:1:1"];
    assert.ok(span);
    assert.equal(span.cutStartMs, Math.max(0, span.startMs - 120));
    assert.equal(span.cutEndMs, span.endMs + 220);
  });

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
    assert.equal(snap.cursorWordIndex, 2);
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
    assert.equal(snap.wordStatuses["1:1:4"], "located");
    assert.equal(snap.accuracy.errorCount, 0);
  });

  it("uses lookahead to resynchronize position without marking omitted words as errors", () => {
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
    assert.equal(snap.wordStatuses["1:1:1"], "located");
    assert.equal(snap.wordStatuses["1:1:2"], "skipped");
    assert.equal(snap.wordStatuses["1:1:3"], "located");
    assert.equal(snap.wordStatuses["1:1:4"], "located");
  });

  it("keeps a single omitted word neutral across chunk boundaries without cascading errors", () => {
    const slice = buildSlice([
      [3, 31, 4], // w1
      [5, 32, 6], // w2 (skipped)
      [7, 33, 8], // w3
      [9, 31, 10], // w4
    ]);
    const tracker = new TasmeeDefensiveTracker(slice);

    // w2 omitted; w3 arrives alone in a non-final chunk, so skip must wait.
    let snap = tracker.pushChunk(mkChunk([3, 31, 4, 1, 7, 33, 8], false));
    assert.equal(snap.cursorWordIndex, 1);
    assert.equal(snap.accuracy.errorCount, 0);
    assert.equal(snap.attemptsOnCurrentWord, 0);

    // Next cumulative chunk confirms w3 + w4; skip w2 without errors.
    snap = tracker.pushChunk(
      mkChunk([3, 31, 4, 1, 7, 33, 8, 1, 9, 31, 10, 1], true),
    );
    assert.equal(snap.cursorWordIndex, 4);
    assert.equal(snap.wordStatuses["1:1:2"], "skipped");
    assert.equal(snap.wordStatuses["1:1:3"], "located");
    assert.equal(snap.wordStatuses["1:1:4"], "located");
    assert.equal(snap.accuracy.errorCount, 0);
    assert.equal(snap.accuracy.skippedCount, 1);
  });

  it("advances position neutrally when alignment cannot be established", () => {
    const slice = buildSlice([
      [3, 31, 4],
      [5, 32, 6],
    ]);
    const tracker = new TasmeeDefensiveTracker(slice, {
      holdOnMistake: false,
    });

    const snap = tracker.pushChunk(
      mkChunk([20, 32, 21, 1, 20, 32, 21, 1, 5, 32, 6, 1]),
    );
    assert.equal(snap.cursorWordIndex, 2);
    assert.equal(snap.wordStatuses["1:1:1"], "located");
    assert.equal(snap.words[0]?.isUncertain, true);
    assert.equal(snap.wordStatuses["1:1:2"], "located");
    assert.equal(snap.attemptsOnCurrentWord, 0);
  });

  it("holds position alignment attempts without turning them into pronunciation errors", () => {
    const slice = buildSlice([[3, 31, 4]]);
    const tracker = new TasmeeDefensiveTracker(slice, {
      holdOnMistake: true,
      maxAttempts: 3,
    });

    let snap = tracker.pushChunk(mkChunk([20, 32, 21, 1]));
    assert.equal(snap.cursorWordIndex, 0);
    assert.equal(snap.attemptsOnCurrentWord, 1);
    assert.equal(snap.lastEvent?.kind, "alignment_wait");

    snap = tracker.pushChunk(mkChunk([20, 32, 21, 1, 3, 31, 4, 1]));
    assert.equal(snap.cursorWordIndex, 1);
    assert.equal(snap.wordStatuses["1:1:1"], "located");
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

  it("silently resyncs when re-reciting from word 1 while at word 2", () => {
    const slice = buildSlice([
      [3, 31, 4, 32, 5, 33],
      [5, 32, 6],
      [7, 33, 8],
    ]);
    const tracker = new TasmeeDefensiveTracker(slice);

    let snap = tracker.pushChunk(mkChunk([3, 31, 4, 32, 5, 33, 1]));
    assert.equal(snap.cursorWordIndex, 1);
    assert.equal(snap.wordStatuses["1:1:1"], "located");

    // Partial replay of word 1 (still arriving): must wait, never error.
    snap = tracker.pushChunk(mkChunk([3, 31, 4, 32, 5, 33, 1, 3, 31], false));
    assert.equal(snap.cursorWordIndex, 1);
    assert.equal(snap.attemptsOnCurrentWord, 0);
    assert.equal(snap.accuracy.errorCount, 0);

    // Complete replay of word 1, then continue with words 2-3 cleanly.
    snap = tracker.pushChunk(
      mkChunk([3, 31, 4, 32, 5, 33, 1, 3, 31, 4, 32, 5, 33, 1, 5, 32, 6, 1, 7, 33, 8, 1]),
    );
    assert.equal(snap.cursorWordIndex, 3);
    assert.equal(snap.wordStatuses["1:1:1"], "located");
    assert.equal(snap.wordStatuses["1:1:2"], "located");
    assert.equal(snap.wordStatuses["1:1:3"], "located");
    assert.equal(snap.accuracy.errorCount, 0);
    assert.equal(snap.attemptsOnCurrentWord, 0);
  });

  it("resyncs silently on within-ayah replay in the current ayah", () => {
    const words: ReferenceWord[] = [
      [1, 1, 1, [3, 31]],
      [1, 1, 2, [4, 32]],
      [1, 2, 1, [5, 33]],
      [1, 2, 2, [6, 31]],
      [1, 2, 3, [7, 32]],
    ].map(([surah, ayah, wordNumber, tokenIds], idx) => ({
      wordKey: `${surah}:${ayah}:${wordNumber}`,
      surah: surah as number,
      ayah: ayah as number,
      wordNumber: wordNumber as number,
      rangeWordIndex: idx,
      unitStart: idx * 2,
      unitEnd: idx * 2 + 2,
      tokenIds: tokenIds as number[],
    }));
    const slice: TasmeeReferenceSlice = {
      range: { startSurah: 1, startAyah: 1, endSurah: 1, endAyah: 2 },
      ayahs: [
        { surah: 1, ayah: 1 },
        { surah: 1, ayah: 2 },
      ],
      units: [],
      words,
    };
    const tracker = new TasmeeDefensiveTracker(slice);

    // Recite ayah 1 fully + first two words of ayah 2 (cursor = index 4, on 1:2:3).
    let snap = tracker.pushChunk(
      mkChunk([3, 31, 1, 4, 32, 1, 5, 33, 1, 6, 31, 1]),
    );
    assert.equal(snap.cursorWordIndex, 4);

    // Replay the first two words of the current ayah.
    snap = tracker.pushChunk(
      mkChunk([3, 31, 1, 4, 32, 1, 5, 33, 1, 6, 31, 1, 5, 33, 1, 6, 31, 1], false),
    );
    assert.equal(snap.isBacktracking, false);
    assert.equal(snap.cursorWordIndex, 4);
    assert.equal(snap.accuracy.errorCount, 0);
    assert.equal(snap.attemptsOnCurrentWord, 0);

    // Finish ayah 2 cleanly.
    snap = tracker.pushChunk(
      mkChunk([3, 31, 1, 4, 32, 1, 5, 33, 1, 6, 31, 1, 5, 33, 1, 6, 31, 1, 7, 32, 1]),
    );
    assert.equal(snap.cursorWordIndex, 5);
    assert.equal(snap.wordStatuses["1:2:3"], "located");
    assert.equal(snap.accuracy.errorCount, 0);
  });

  it("freeRecitation locks onto the ayah recited first without penalizing earlier ayahs", () => {
    const words: ReferenceWord[] = [];
    const ayahTokens: readonly (readonly number[])[][] = [
      [
        [3, 31, 4],
        [5, 32, 6],
      ],
      [
        [7, 33, 8],
        [9, 31, 10],
      ],
      [
        [11, 32, 12],
        [13, 33, 14],
      ],
    ];
    let unitCursor = 0;
    ayahTokens.forEach((ayahWords, ayahIdx) => {
      ayahWords.forEach((tokenIds, wordIdx) => {
        words.push({
          wordKey: `1:${ayahIdx + 1}:${wordIdx + 1}`,
          surah: 1,
          ayah: ayahIdx + 1,
          wordNumber: wordIdx + 1,
          rangeWordIndex: words.length,
          unitStart: unitCursor,
          unitEnd: unitCursor + tokenIds.length,
          tokenIds: [...tokenIds],
        });
        unitCursor += tokenIds.length;
      });
    });
    const slice: TasmeeReferenceSlice = {
      range: { startSurah: 1, startAyah: 1, endSurah: 1, endAyah: 3 },
      ayahs: [
        { surah: 1, ayah: 1 },
        { surah: 1, ayah: 2 },
        { surah: 1, ayah: 3 },
      ],
      units: [],
      words,
    };

    const tracker = new TasmeeDefensiveTracker(slice, {
      freeRecitation: true,
    });

    // User starts directly at ayah 3.
    const snap = tracker.pushChunk(
      mkChunk([11, 32, 12, 1, 13, 33, 14, 1]),
    );
    assert.equal(snap.cursorWordIndex, 6);
    assert.equal(snap.wordStatuses["1:3:1"], "located");
    assert.equal(snap.wordStatuses["1:3:2"], "located");
    assert.equal(snap.wordStatuses["1:1:1"], "hidden");
    assert.equal(snap.wordStatuses["1:2:1"], "hidden");
    assert.equal(snap.accuracy.errorCount, 0);
    assert.equal(snap.accuracy.skippedCount, 0);
  });

  it("requires two consecutive words for short-word backtrack and allows a single long distinctive word at ayah start", () => {
    const slice = buildSlice([
      [3, 31, 4],
      [5, 32, 6],
      [7, 33, 8],
      [9, 31, 10],
    ]);
    const tracker = new TasmeeDefensiveTracker(slice);

    tracker.pushChunk(mkChunk([3, 31, 4, 1, 5, 32, 6, 1, 7, 33, 8, 1]));
    assert.equal(tracker.snapshot().cursorWordIndex, 3);

    // Single short word replay must NOT trigger backtrack.
    const rejectedSnap = tracker.pushChunk(
      mkChunk([3, 31, 4, 1, 5, 32, 6, 1, 7, 33, 8, 1, 3, 31, 4, 1], true),
    );
    assert.equal(rejectedSnap.isBacktracking, false);
    assert.notEqual(rejectedSnap.lastEvent?.kind, "backtrack_resync");

    // Long distinctive word at wordNumber === 1 (>= 6 tokens, >= 3 consonants)
    // triggers backtrack even as a single word.
    const longStartSlice = buildSlice([
      [3, 31, 4, 32, 5, 33],
      [7, 31, 8],
      [9, 32, 10],
      [11, 33, 12],
    ]);
    const longStartTracker = new TasmeeDefensiveTracker(longStartSlice);
    longStartTracker.pushChunk(
      mkChunk([3, 31, 4, 32, 5, 33, 1, 7, 31, 8, 1, 9, 32, 10, 1]),
    );
    const snap = longStartTracker.pushChunk(
      mkChunk(
        [3, 31, 4, 32, 5, 33, 1, 7, 31, 8, 1, 9, 32, 10, 1, 3, 31, 4, 32, 5, 33, 1],
        false,
      ),
    );
    assert.equal(snap.cursorWordIndex, 1);
    assert.equal(snap.isBacktracking, true);
    assert.equal(snap.lastEvent?.kind, "backtrack_resync");
    assert.equal(snap.lastEvent?.wordKey, "1:1:1");
    assert.equal(snap.accuracy.errorCount, 0);

    // Free recitation locked onto ayah 2: replaying a hidden ayah 1 word
    // must never be matched as a backtrack candidate.
    const freeTracker = new TasmeeDefensiveTracker(buildMultiAyahSlice(), {
      freeRecitation: true,
    });
    let freeSnap = freeTracker.pushChunk(mkChunk([5, 33, 1]));
    assert.equal(freeSnap.cursorWordIndex, 3);
    assert.equal(freeSnap.wordStatuses["1:2:1"], "located");
    assert.equal(freeSnap.wordStatuses["1:1:1"], "hidden");

    freeSnap = freeTracker.pushChunk(mkChunk([5, 33, 1, 3, 31, 1], false));
    assert.equal(freeSnap.cursorWordIndex, 3);
    assert.equal(freeSnap.wordStatuses["1:1:1"], "hidden");
    assert.equal(freeSnap.wordStatuses["1:1:2"], "hidden");
    assert.notEqual(freeSnap.lastEvent?.kind, "backtrack_resync");
  });

  it("freeRecitation never auto-completes and re-locks onto a later ayah", () => {
    const words: ReferenceWord[] = [];
    const ayahTokens: readonly (readonly number[])[][] = [
      [
        [3, 31, 4],
        [5, 32, 6],
      ],
      [
        [7, 33, 8],
        [9, 31, 10],
      ],
    ];
    let unitCursor = 0;
    ayahTokens.forEach((ayahWords, ayahIdx) => {
      ayahWords.forEach((tokenIds, wordIdx) => {
        words.push({
          wordKey: `1:${ayahIdx + 1}:${wordIdx + 1}`,
          surah: 1,
          ayah: ayahIdx + 1,
          wordNumber: wordIdx + 1,
          rangeWordIndex: words.length,
          unitStart: unitCursor,
          unitEnd: unitCursor + tokenIds.length,
          tokenIds: [...tokenIds],
        });
        unitCursor += tokenIds.length;
      });
    });
    const slice: TasmeeReferenceSlice = {
      range: { startSurah: 1, startAyah: 1, endSurah: 1, endAyah: 2 },
      ayahs: [
        { surah: 1, ayah: 1 },
        { surah: 1, ayah: 2 },
      ],
      units: [],
      words,
    };

    const tracker = new TasmeeDefensiveTracker(slice, {
      freeRecitation: true,
    });

    // Recite ayah 2 to the very end of the slice.
    let snap = tracker.pushChunk(mkChunk([7, 33, 8, 1, 9, 31, 10, 1]));
    assert.equal(snap.cursorWordIndex, 4);
    assert.equal(snap.isComplete, false);
    assert.equal(snap.wordStatuses["1:2:2"], "located");

    // Switch verses: recite ayah 1 — tracker re-locks and continues.
    snap = tracker.pushChunk(
      mkChunk([7, 33, 8, 1, 9, 31, 10, 1, 3, 31, 4, 1, 5, 32, 6, 1]),
    );
    assert.equal(snap.isComplete, false);
    assert.equal(snap.wordStatuses["1:1:1"], "located");
    assert.equal(snap.wordStatuses["1:1:2"], "located");
    assert.equal(snap.accuracy.errorCount, 0);
  });

  it("resumes from highWaterCursor without errors or skipped marks when jumping back to where the reciter stopped", () => {
    const slice = buildSlice([
      [3, 31, 4],
      [5, 32, 6],
      [7, 33, 8],
      [9, 31, 10],
      [11, 32, 12],
      [13, 33, 14],
    ]);
    const tracker = new TasmeeDefensiveTracker(slice);

    // Recite w1..w5 (cursor 5, high-water 5).
    let snap = tracker.pushChunk(
      mkChunk([3, 31, 4, 1, 5, 32, 6, 1, 7, 33, 8, 1, 9, 31, 10, 1, 11, 32, 12, 1]),
    );
    assert.equal(snap.cursorWordIndex, 5);

    // Backtrack via w1, w2 (cursor moves to 2, still backtracking).
    snap = tracker.pushChunk(
      mkChunk([
        3, 31, 4, 1, 5, 32, 6, 1, 7, 33, 8, 1, 9, 31, 10, 1, 11, 32, 12, 1,
        3, 31, 4, 1, 5, 32, 6, 1,
      ], false),
    );
    assert.equal(snap.cursorWordIndex, 2);
    assert.equal(snap.isBacktracking, true);

    // Jump straight to w6 at the high-water frontier.
    snap = tracker.pushChunk(
      mkChunk([
        3, 31, 4, 1, 5, 32, 6, 1, 7, 33, 8, 1, 9, 31, 10, 1, 11, 32, 12, 1,
        3, 31, 4, 1, 5, 32, 6, 1, 13, 33, 14, 1,
      ]),
    );
    assert.equal(snap.cursorWordIndex, 6);
    assert.equal(snap.isBacktracking, false);
    assert.equal(snap.wordStatuses["1:1:6"], "located");
    assert.equal(snap.wordStatuses["1:1:2"], "located");
    assert.equal(snap.wordStatuses["1:1:3"], "located");
    assert.equal(snap.wordStatuses["1:1:4"], "located");
    assert.equal(snap.wordStatuses["1:1:5"], "located");
    assert.equal(snap.accuracy.errorCount, 0);
    assert.equal(snap.accuracy.skippedCount, 0);
  });

  it("jumps forward to an already-recited word mid-way after backtrack", () => {
    const slice = buildSlice([
      [3, 31, 4],
      [5, 32, 6],
      [7, 33, 8],
      [9, 31, 10],
      [11, 32, 12],
    ]);
    const tracker = new TasmeeDefensiveTracker(slice);

    tracker.pushChunk(
      mkChunk([3, 31, 4, 1, 5, 32, 6, 1, 7, 33, 8, 1, 9, 31, 10, 1]),
    );
    assert.equal(tracker.snapshot().cursorWordIndex, 4);

    // Backtrack via w1, w2 (cursor moves to 2).
    let snap = tracker.pushChunk(
      mkChunk([3, 31, 4, 1, 5, 32, 6, 1, 7, 33, 8, 1, 9, 31, 10, 1, 3, 31, 4, 1, 5, 32, 6, 1], false),
    );
    assert.equal(snap.cursorWordIndex, 2);
    assert.equal(snap.isBacktracking, true);

    // Jump forward to w3 (index 2, already recited): resume there,
    // still backtracking until the frontier is reached again.
    snap = tracker.pushChunk(
      mkChunk([
        3, 31, 4, 1, 5, 32, 6, 1, 7, 33, 8, 1, 9, 31, 10, 1,
        3, 31, 4, 1, 5, 32, 6, 1, 7, 33, 8, 1,
      ], false),
    );
    assert.equal(snap.cursorWordIndex, 3);
    assert.equal(snap.isBacktracking, true);
    assert.equal(snap.lastEvent?.kind, "position_matched");
    assert.equal(snap.lastEvent?.wordKey, "1:1:3");
    assert.equal(snap.wordStatuses["1:1:2"], "located");
    assert.equal(snap.wordStatuses["1:1:3"], "located");
    assert.equal(snap.wordStatuses["1:1:4"], "located");
    assert.equal(snap.accuracy.errorCount, 0);
    assert.equal(snap.accuracy.skippedCount, 0);
  });

  it("allows backtracking into the previous ayah when two consecutive words match", () => {
    const slice = buildMultiAyahSlice();
    const tracker = new TasmeeDefensiveTracker(slice);

    // Recite all of ayah 1 and first word of ayah 2 (cursor = 3, on 1:2:2).
    let snap = tracker.pushChunk(
      mkChunk([3, 31, 1, 4, 32, 1, 5, 33, 1], false),
    );
    assert.equal(snap.cursorWordIndex, 3);

    // Repeat ayah 1 words while cursor is on 1:2:2 -> allowed to cross into previous ayah.
    snap = tracker.pushChunk(
      mkChunk([3, 31, 1, 4, 32, 1, 5, 33, 1, 3, 31, 1, 4, 32, 1], true),
    );
    assert.equal(snap.isBacktracking, true);
    assert.equal(snap.cursorWordIndex, 2);
  });

  it("consumes fluent repeat of previous word within same ayah without penalizing next word", () => {
    const slice = buildSlice([
      [3, 31],
      [4, 32],
      [5, 33],
      [6, 31],
      [7, 32],
    ]);
    const tracker = new TasmeeDefensiveTracker(slice);

    // Recite first two words (cursor = 2, on 1:1:3).
    let snap = tracker.pushChunk(mkChunk([3, 31, 1, 4, 32, 1], false));
    assert.equal(snap.cursorWordIndex, 2);

    // Fluent repeat of previous word (1:1:2), then continue into 1:1:3.
    snap = tracker.pushChunk(
      mkChunk([3, 31, 1, 4, 32, 1, 4, 32, 1, 5, 33, 1, 6, 31, 1, 7, 32]),
    );
    assert.equal(snap.cursorWordIndex, 5);
    assert.equal(snap.accuracy.errorCount, 0);
    assert.equal(snap.accuracy.skippedCount, 0);
    assert.equal(snap.attemptsOnCurrentWord, 0);
    assert.equal(snap.isBacktracking, false);
    assert.equal(snap.wordStatuses["1:1:2"], "located");
    assert.equal(snap.wordStatuses["1:1:3"], "located");
    assert.equal(snap.wordStatuses["1:1:5"], "located");
  });

  it("consumes fluent repeat of previous ayah final word before continuing into next ayah", () => {
    const slice = buildMultiAyahSlice();
    const tracker = new TasmeeDefensiveTracker(slice);

    // Recite ayah 1 fully (cursor = 2, on first word of ayah 2).
    let snap = tracker.pushChunk(mkChunk([3, 31, 1, 4, 32, 1], false));
    assert.equal(snap.cursorWordIndex, 2);

    // Repeat final word of ayah 1 (1:1:2), then continue into ayah 2.
    snap = tracker.pushChunk(
      mkChunk([3, 31, 1, 4, 32, 1, 4, 32, 1, 5, 33, 1, 6, 31]),
    );
    assert.equal(snap.cursorWordIndex, 4);
    assert.equal(snap.accuracy.errorCount, 0);
    assert.equal(snap.accuracy.skippedCount, 0);
    assert.equal(snap.attemptsOnCurrentWord, 0);
    assert.equal(snap.isBacktracking, false);
    assert.notEqual(snap.lastEvent?.kind, "backtrack_resync");
    assert.equal(snap.wordStatuses["1:1:2"], "located");
    assert.equal(snap.wordStatuses["1:2:1"], "located");
    assert.equal(snap.wordStatuses["1:2:2"], "located");
  });

  it("consumes fluent repeat of last two words before continuing", () => {
    const slice = buildSlice([
      [3, 31],
      [4, 32],
      [5, 33],
      [6, 31],
      [7, 32],
    ]);
    const tracker = new TasmeeDefensiveTracker(slice);

    // Recite first three words (cursor = 3, on 1:1:4).
    let snap = tracker.pushChunk(
      mkChunk([3, 31, 1, 4, 32, 1, 5, 33, 1], false),
    );
    assert.equal(snap.cursorWordIndex, 3);

    // Fluent repeat of last two words (1:1:2, 1:1:3), then continue.
    snap = tracker.pushChunk(
      mkChunk([
        3, 31, 1, 4, 32, 1, 5, 33, 1, 4, 32, 1, 5, 33, 1, 6, 31, 1, 7, 32,
      ]),
    );
    assert.equal(snap.cursorWordIndex, 5);
    assert.equal(snap.accuracy.errorCount, 0);
    assert.equal(snap.accuracy.skippedCount, 0);
    assert.equal(snap.attemptsOnCurrentWord, 0);
    assert.equal(snap.isBacktracking, false);
    assert.equal(snap.wordStatuses["1:1:4"], "located");
    assert.equal(snap.wordStatuses["1:1:5"], "located");
  });

  it("recovers cursor forward after repeating earlier words", () => {
    const slice = buildSlice([
      [3, 31, 4], // w1
      [5, 32, 6], // w2
      [7, 33, 8], // w3
      [9, 31, 10], // w4
      [11, 32, 12], // w5
      [13, 33, 14], // w6
      [15, 31, 16], // w7
    ]);
    const tracker = new TasmeeDefensiveTracker(slice);

    // Recite w1..w5 -> cursor on w6.
    let snap = tracker.pushChunk(
      mkChunk([3, 31, 4, 1, 5, 32, 6, 1, 7, 33, 8, 1, 9, 31, 10, 1, 11, 32, 12, 1], false),
    );
    assert.equal(snap.cursorWordIndex, 5);

    // Repeat w2, w3.
    tracker.pushChunk(
      mkChunk(
        [3, 31, 4, 1, 5, 32, 6, 1, 7, 33, 8, 1, 9, 31, 10, 1, 11, 32, 12, 1,
         5, 32, 6, 1, 7, 33, 8, 1],
        false,
      ),
    );

    // Continue w4, w5, w6, w7.
    snap = tracker.pushChunk(
      mkChunk([
        3, 31, 4, 1, 5, 32, 6, 1, 7, 33, 8, 1, 9, 31, 10, 1, 11, 32, 12, 1,
        5, 32, 6, 1, 7, 33, 8, 1,
        9, 31, 10, 1, 11, 32, 12, 1, 13, 33, 14, 1, 15, 31, 16, 1,
      ]),
    );

    assert.equal(snap.cursorWordIndex, 7);
    assert.equal(snap.wordStatuses["1:1:5"], "located");
    assert.equal(snap.wordStatuses["1:1:6"], "located");
    assert.equal(snap.wordStatuses["1:1:7"], "located");
    assert.equal(snap.accuracy.errorCount, 0);
    assert.equal(snap.accuracy.skippedCount, 0);
    assert.equal(snap.attemptsOnCurrentWord, 0);
  });

  it("caps backtrack search to backtrackLookbackWords (default 12) within a long ayah", () => {
    const words: readonly (readonly number[])[] = Array.from(
      { length: 16 },
      (_, idx) => {
        const base = 3 + (idx % 12) * 2;
        return [base, 31 + (idx % 3), base + 1];
      },
    );
    // Make w1 and w2 unique and outside the 12-word lookback when cursor is at 14.
    const customWords: (readonly number[])[] = [
      [2, 31, 3, 32, 4, 33], // w1 (index 0): long distinctive ayah start, 14 words back from 14
      [5, 32, 6],             // w2 (index 1): 13 words back from 14
      ...words.slice(2),
    ];
    const slice = buildSlice(customWords);
    const tracker = new TasmeeDefensiveTracker(slice);

    const prefixIds: number[] = [];
    for (let i = 0; i < 14; i += 1) {
      prefixIds.push(...customWords[i], 1);
    }
    let snap = tracker.pushChunk(mkChunk(prefixIds, false));
    assert.equal(snap.cursorWordIndex, 14);

    // Replaying w1, w2 when cursor is 14 (14 & 13 words back > 12) must not backtrack.
    snap = tracker.pushChunk(
      mkChunk([...prefixIds, ...customWords[0], 1, ...customWords[1], 1], true),
    );
    assert.equal(snap.isBacktracking, false);
    assert.notEqual(snap.lastEvent?.kind, "backtrack_resync");

    // Replaying w4, w5 (indices 3, 4 -> within 12 words of cursor 14) DOES backtrack.
    const tracker2 = new TasmeeDefensiveTracker(slice);
    tracker2.pushChunk(mkChunk(prefixIds, false));
    const snap2 = tracker2.pushChunk(
      mkChunk([...prefixIds, ...customWords[3], 1, ...customWords[4], 1], false),
    );
    assert.equal(snap2.isBacktracking, true);
    assert.equal(snap2.cursorWordIndex, 5);
    assert.equal(snap2.lastEvent?.kind, "position_matched");
    assert.equal(snap2.lastEvent?.wordKey, "1:1:5");
  });

  it("defers freeRecitation lock across Top-3 mutashabihat candidates until a distinguishing 3rd word arrives", () => {
    const words: ReferenceWord[] = [];
    const ayahTokens: readonly (readonly number[])[][] = [
      [[3, 31, 4], [5, 32, 6], [7, 33, 8]],
      [[3, 31, 4], [5, 32, 6], [9, 31, 10]],
      [[3, 31, 4], [5, 32, 6], [11, 32, 12]],
    ];
    let unitCursor = 0;
    ayahTokens.forEach((ayahWords, ayahIdx) => {
      ayahWords.forEach((tokenIds, wordIdx) => {
        words.push({
          wordKey: `1:${ayahIdx + 1}:${wordIdx + 1}`,
          surah: 1,
          ayah: ayahIdx + 1,
          wordNumber: wordIdx + 1,
          rangeWordIndex: words.length,
          unitStart: unitCursor,
          unitEnd: unitCursor + tokenIds.length,
          tokenIds: [...tokenIds],
        });
        unitCursor += tokenIds.length;
      });
    });
    const slice: TasmeeReferenceSlice = {
      range: { startSurah: 1, startAyah: 1, endSurah: 1, endAyah: 3 },
      ayahs: [{ surah: 1, ayah: 1 }, { surah: 1, ayah: 2 }, { surah: 1, ayah: 3 }],
      units: [],
      words,
    };

    const tracker = new TasmeeDefensiveTracker(slice, { freeRecitation: true });

    // Words 1-2 match all 3 ayahs: lock must be deferred while streaming.
    let snap = tracker.pushChunk(mkChunk([3, 31, 4, 1, 5, 32, 6, 1], false));
    assert.equal(snap.cursorWordIndex, 0);
    assert.equal(snap.wordStatuses["1:1:1"], "hidden");
    assert.equal(snap.wordStatuses["1:3:1"], "hidden");

    // Word 3 matches only ayah 3: locks onto ayah 3 cleanly.
    snap = tracker.pushChunk(
      mkChunk([3, 31, 4, 1, 5, 32, 6, 1, 11, 32, 12, 1], true),
    );
    assert.equal(snap.cursorWordIndex, 9);
    assert.equal(snap.wordStatuses["1:3:1"], "located");
    assert.equal(snap.wordStatuses["1:3:2"], "located");
    assert.equal(snap.wordStatuses["1:3:3"], "located");
    assert.equal(snap.wordStatuses["1:1:1"], "hidden");
    assert.equal(snap.wordStatuses["1:2:1"], "hidden");
    assert.equal(snap.accuracy.errorCount, 0);
  });

  it("defers freeRecitation lock until the 4th word when two ayahs share the first three words", () => {
    const words: ReferenceWord[] = [];
    const ayahTokens: readonly (readonly number[])[][] = [
      [[3, 31, 4], [5, 32, 6], [7, 33, 8], [9, 31, 10]],
      [[3, 31, 4], [5, 32, 6], [7, 33, 8], [13, 33, 14]],
    ];
    let unitCursor = 0;
    ayahTokens.forEach((ayahWords, ayahIdx) => {
      ayahWords.forEach((tokenIds, wordIdx) => {
        words.push({
          wordKey: `1:${ayahIdx + 1}:${wordIdx + 1}`,
          surah: 1,
          ayah: ayahIdx + 1,
          wordNumber: wordIdx + 1,
          rangeWordIndex: words.length,
          unitStart: unitCursor,
          unitEnd: unitCursor + tokenIds.length,
          tokenIds: [...tokenIds],
        });
        unitCursor += tokenIds.length;
      });
    });
    const slice: TasmeeReferenceSlice = {
      range: { startSurah: 1, startAyah: 1, endSurah: 1, endAyah: 2 },
      ayahs: [{ surah: 1, ayah: 1 }, { surah: 1, ayah: 2 }],
      units: [],
      words,
    };

    const tracker = new TasmeeDefensiveTracker(slice, { freeRecitation: true });

    // Words 1-3 match both ayahs -> still deferred.
    let snap = tracker.pushChunk(
      mkChunk([3, 31, 4, 1, 5, 32, 6, 1, 7, 33, 8, 1], false),
    );
    assert.equal(snap.cursorWordIndex, 0);
    assert.equal(snap.wordStatuses["1:1:1"], "hidden");

    // Word 4 resolves to ayah 2.
    snap = tracker.pushChunk(
      mkChunk([3, 31, 4, 1, 5, 32, 6, 1, 7, 33, 8, 1, 13, 33, 14, 1], true),
    );
    assert.equal(snap.cursorWordIndex, 8);
    assert.equal(snap.wordStatuses["1:2:1"], "located");
    assert.equal(snap.wordStatuses["1:2:4"], "located");
    assert.equal(snap.wordStatuses["1:1:1"], "hidden");
    assert.equal(snap.accuracy.errorCount, 0);
  });

  it("matchUniqueStartingAyah defers on ambiguous mutashabihat prefix and resolves on distinguishing word", () => {
    const makePrefix = (
      ayah: number,
      wordTokenLists: readonly (readonly number[])[],
    ): AyahStartPrefix => ({
      surah: 1,
      ayah,
      words: wordTokenLists.map((tokenIds, idx) => ({
        wordKey: `1:${ayah}:${idx + 1}`,
        surah: 1,
        ayah,
        wordNumber: idx + 1,
        rangeWordIndex: idx,
        unitStart: idx * 3,
        unitEnd: idx * 3 + tokenIds.length,
        tokenIds: [...tokenIds],
      })),
    });
    const prefixes: AyahStartPrefix[] = [
      makePrefix(1, [[3, 31, 4], [5, 32, 6], [7, 33, 8]]),
      makePrefix(2, [[3, 31, 4], [5, 32, 6], [9, 31, 10]]),
    ];
    const options = {
      sensitivity: "balanced" as const,
      detectTajweed: false,
      exemptLetters: [] as readonly string[],
    };

    // Two identical opening words while streaming: ambiguous -> wait.
    const ambiguous = matchUniqueStartingAyah(
      [3, 31, 4, 5, 32, 6],
      [false, false, true, false, false, true],
      false,
      prefixes,
      options,
    );
    assert.equal(ambiguous.status, "wait");

    // Distinguishing third word resolves uniquely to ayah 2.
    const unique = matchUniqueStartingAyah(
      [3, 31, 4, 5, 32, 6, 9, 31, 10],
      [false, false, true, false, false, true, false, false, true],
      true,
      prefixes,
      options,
    );
    assert.deepEqual(unique, { status: "unique", surah: 1, ayah: 2 });

    // No match at all.
    const none = matchUniqueStartingAyah(
      [20, 31, 21],
      [false, false, true],
      true,
      prefixes,
      options,
    );
    assert.equal(none.status, "none");
  });

  it("appendSlice extends the slice seamlessly without resetting cursor", () => {
    const base = buildSlice([
      [3, 31, 4],
      [5, 32, 6],
      [7, 33, 8],
      [9, 31, 10],
      [11, 32, 12],
    ]);
    const firstSlice = sliceReferenceByWordRange(base, 0, 3);
    const extraSlice = sliceReferenceByWordRange(base, 3, 5);
    const tracker = new TasmeeDefensiveTracker(firstSlice);

    let snap = tracker.pushChunk(mkChunk([3, 31, 4, 1, 5, 32, 6, 1]));
    assert.equal(snap.cursorWordIndex, 2);

    tracker.appendSlice(extraSlice);
    snap = tracker.snapshot();
    assert.equal(snap.cursorWordIndex, 2);
    assert.equal(snap.words.length, 5);
    assert.equal(snap.wordStatuses["1:1:4"], "hidden");
    assert.equal(snap.wordStatuses["1:1:5"], "hidden");
    assert.equal(snap.wordStatuses["1:1:1"], "located");

    snap = tracker.pushChunk(
      mkChunk([3, 31, 4, 1, 5, 32, 6, 1, 7, 33, 8, 1, 9, 31, 10, 1, 11, 32, 12, 1]),
    );
    assert.equal(snap.cursorWordIndex, 5);
    assert.equal(snap.wordStatuses["1:1:3"], "located");
    assert.equal(snap.wordStatuses["1:1:4"], "located");
    assert.equal(snap.wordStatuses["1:1:5"], "located");
    assert.equal(snap.accuracy.errorCount, 0);
  });

  it("freeRecitation skips isti'adhah and locks Al-Fatihah from its basmalah opening", () => {
    const words: ReferenceWord[] = [
      { wordKey: "1:1:1", surah: 1, ayah: 1, wordNumber: 1, rangeWordIndex: 0, unitStart: 0, unitEnd: 3, tokenIds: [3, 13, 25] },
      { wordKey: "1:1:2", surah: 1, ayah: 1, wordNumber: 2, rangeWordIndex: 1, unitStart: 3, unitEnd: 5, tokenIds: [24, 27] },
      { wordKey: "1:1:3", surah: 1, ayah: 1, wordNumber: 3, rangeWordIndex: 2, unitStart: 5, unitEnd: 9, tokenIds: [11, 7, 25, 26] },
      { wordKey: "1:1:4", surah: 1, ayah: 1, wordNumber: 4, rangeWordIndex: 3, unitStart: 9, unitEnd: 13, tokenIds: [11, 7, 29, 25] },
      { wordKey: "1:2:1", surah: 1, ayah: 2, wordNumber: 1, rangeWordIndex: 4, unitStart: 13, unitEnd: 17, tokenIds: [24, 7, 25, 9] },
    ];
    const slice: TasmeeReferenceSlice = {
      range: { startSurah: 1, startAyah: 1, endSurah: 1, endAyah: 2 },
      ayahs: [{ surah: 1, ayah: 1 }, { surah: 1, ayah: 2 }],
      units: [],
      words,
    };
    const ISTIADHAH = [2, 31, 19, 35, 10, 32, 3, 33, 24, 27, 33, 25, 33, 26, 31, 14, 29, 17, 34, 26, 33, 11, 31, 6, 36, 25];
    const BASMALAH = [3, 33, 13, 25, 33, 24, 27, 33, 11, 31, 7, 25, 34, 26, 33, 11, 31, 7, 36, 25];
    const AL_HAMD = [24, 7, 31, 25, 9, 32, 24, 33, 24, 27, 33];
    const tracker = new TasmeeDefensiveTracker(slice, { freeRecitation: true });
    const snap = tracker.pushChunk(
      mkChunk([...ISTIADHAH, ...BASMALAH, ...AL_HAMD], true),
    );
    assert.equal(snap.cursorWordIndex, 4);
    assert.equal(snap.wordStatuses["1:1:1"], "located");
    assert.equal(snap.wordStatuses["1:1:3"], "located");
    assert.equal(snap.accuracy.errorCount, 0);
  });
});
