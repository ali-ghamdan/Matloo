import assert from "node:assert/strict";
import test from "node:test";
import type { TasmeeSessionSummary } from "../hooks/useTasmeeSession.ts";
import {
  resolveActivePlaybackPosition,
  resolveWordReplayWindow,
} from "./tasmee-review-playback.ts";

function word(
  wordKey: string,
  wordNumber: number,
  extra: Partial<TasmeeSessionSummary["ayahs"][number]["words"][number]> = {},
): TasmeeSessionSummary["ayahs"][number]["words"][number] {
  return {
    wordKey,
    wordNumber,
    textUthmani: "كلمة",
    expectedTokenIds: [3, 31],
    status: "correct",
    ...extra,
  };
}

function summaryWith(
  ayahs: TasmeeSessionSummary["ayahs"],
): TasmeeSessionSummary {
  return {
    sessionId: 1,
    wordsRecited: 2,
    totalWords: 2,
    mistakesCount: 0,
    peeksCount: 0,
    flags: [],
    ayahs,
  };
}

test("resolveActivePlaybackPosition prefers phoneme over word containment", () => {
  const summary = summaryWith([
    {
      surah: 1,
      ayah: 1,
      page: 1,
      startMs: 0,
      endMs: 1000,
      words: [
        word("1:1:1", 1, {
          startMs: 100,
          endMs: 500,
          phonemes: [
            { tokenId: 3, startMs: 100, endMs: 200 },
            { tokenId: 31, startMs: 300, endMs: 400 },
          ],
        }),
      ],
    },
  ]);
  const pos = resolveActivePlaybackPosition(summary, 350);
  assert.deepEqual(pos, {
    level: "phoneme",
    ayahKey: "1:1",
    wordKey: "1:1:1",
    tokenIndexInWord: 1,
    tokenId: 31,
  });
});

test("resolveActivePlaybackPosition falls back to word containment outside phoneme spans", () => {
  const summary = summaryWith([
    {
      surah: 1,
      ayah: 1,
      page: 1,
      words: [
        word("1:1:1", 1, {
          startMs: 100,
          endMs: 500,
          phonemes: [{ tokenId: 3, startMs: 100, endMs: 200 }],
        }),
        word("1:1:2", 2, { startMs: 600, endMs: 900 }),
      ],
    },
  ]);
  // Inside word 1 bounds but after its only phoneme span.
  assert.deepEqual(resolveActivePlaybackPosition(summary, 300), {
    level: "word",
    ayahKey: "1:1",
    wordKey: "1:1:1",
  });
  // Word without phonemes.
  assert.deepEqual(resolveActivePlaybackPosition(summary, 700), {
    level: "word",
    ayahKey: "1:1",
    wordKey: "1:1:2",
  });
});

test("resolveActivePlaybackPosition uses ayah containment before latest-started word", () => {
  const summary = summaryWith([
    {
      surah: 1,
      ayah: 1,
      page: 1,
      startMs: 0,
      endMs: 400,
      words: [word("1:1:1", 1, { startMs: 100, endMs: 200 })],
    },
    {
      surah: 1,
      ayah: 2,
      page: 1,
      startMs: 500,
      endMs: 1500,
      words: [word("1:2:1", 1, { startMs: 600, endMs: 800 })],
    },
  ]);
  // Inside ayah 2 bounds, after its last (only) word ended; latest-started
  // word overall is also in ayah 2, so construct a gap case instead below.
  assert.deepEqual(resolveActivePlaybackPosition(summary, 1200), {
    level: "ayah",
    ayahKey: "1:2",
  });
});

test("resolveActivePlaybackPosition ayah containment wins over latest-started word from previous ayah", () => {
  const summary = summaryWith([
    {
      surah: 1,
      ayah: 1,
      page: 1,
      startMs: 0,
      endMs: 200,
      words: [word("1:1:1", 1, { startMs: 100, endMs: 200 })],
    },
    {
      surah: 1,
      ayah: 2,
      page: 1,
      // Ayah bounds span a gap before its first word starts.
      startMs: 300,
      endMs: 1000,
      words: [word("1:2:1", 1, { startMs: 600, endMs: 800 })],
    },
  ]);
  // t=400: inside ayah 2 bounds; latest-started word overall is 1:1:1 (ayah 1).
  assert.deepEqual(resolveActivePlaybackPosition(summary, 400), {
    level: "ayah",
    ayahKey: "1:2",
  });
});

test("resolveActivePlaybackPosition latest-started word fallback when nothing contains t", () => {
  const summary = summaryWith([
    {
      surah: 1,
      ayah: 1,
      page: 1,
      words: [word("1:1:1", 1, { startMs: 100, endMs: 200 })],
    },
  ]);
  assert.deepEqual(resolveActivePlaybackPosition(summary, 500), {
    level: "word",
    ayahKey: "1:1",
    wordKey: "1:1:1",
  });
});

test("resolveActivePlaybackPosition guards", () => {
  const summary = summaryWith([
    {
      surah: 1,
      ayah: 1,
      page: 1,
      words: [word("1:1:1", 1, { startMs: 100 })],
    },
  ]);
  assert.equal(resolveActivePlaybackPosition(summary, 0), null);
  assert.equal(resolveActivePlaybackPosition(null, 100), null);
  // Word with startMs only (no endMs) never matches containment; t before its
  // start yields null (no ayah bounds, no latest-started word yet).
  assert.equal(resolveActivePlaybackPosition(summary, 50), null);
});

test("resolveWordReplayWindow prefers cut bounds and clamps to audio duration", () => {
  assert.deepEqual(
    resolveWordReplayWindow(
      { startMs: 500, endMs: 900, cutStartMs: 380, cutEndMs: 1120 },
      1000,
    ),
    { startMs: 380, endMs: 1000 },
  );
});

test("resolveWordReplayWindow falls back to legacy margins and requires exact bounds", () => {
  assert.equal(resolveWordReplayWindow({ startMs: 500 }), null);
  assert.deepEqual(resolveWordReplayWindow({ startMs: 500, endMs: 900 }), {
    startMs: 150,
    endMs: 1350,
  });
  assert.deepEqual(
    resolveWordReplayWindow(
      { startMs: 500, endMs: 900, cutStartMs: 700 },
    ),
    { startMs: 500, endMs: 1350 },
  );
});
