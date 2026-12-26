import assert from "node:assert/strict";
import test from "node:test";
import type { TajweedChunk } from "@quran-lab/tajweedformer";
import { extractStreamPhonemes } from "./tasmee-feedback.ts";
import {
  filterFreeRecitationOpening,
  sliceChunkByPhonemeOffset,
  sliceSettledPhonemes,
} from "./tasmee-opening-filter.ts";
import {
  TOKEN_BLANK,
  TOKEN_WORD_BAR,
  type AyahStartPrefix,
} from "./tasmee-reference.ts";

const ISTIADHAH = [2, 31, 19, 35, 10, 32, 3, 33, 24, 27, 33, 25, 33, 26, 31, 14, 29, 17, 34, 26, 33, 11, 31, 6, 36, 25];
const BASMALAH = [3, 33, 13, 25, 33, 24, 27, 33, 11, 31, 7, 25, 34, 26, 33, 11, 31, 7, 36, 25];
const AL_QARIAH = [22, 34, 11, 33, 19, 31, 27];
const AL_HAMD = [24, 7, 31, 25, 9, 32, 24, 33, 24, 27, 33];

const MOCK_PREFIXES: readonly AyahStartPrefix[] = [
  {
    surah: 1,
    ayah: 1,
    words: [
      { wordKey: "1:1:1", surah: 1, ayah: 1, wordNumber: 1, rangeWordIndex: 0, unitStart: 0, unitEnd: 3, tokenIds: [3, 13, 25] },
      { wordKey: "1:1:2", surah: 1, ayah: 1, wordNumber: 2, rangeWordIndex: 1, unitStart: 3, unitEnd: 5, tokenIds: [24, 27] },
      { wordKey: "1:1:3", surah: 1, ayah: 1, wordNumber: 3, rangeWordIndex: 2, unitStart: 5, unitEnd: 9, tokenIds: [11, 7, 25, 26] },
      { wordKey: "1:1:4", surah: 1, ayah: 1, wordNumber: 4, rangeWordIndex: 3, unitStart: 9, unitEnd: 13, tokenIds: [11, 7, 29, 25] },
    ],
  },
  {
    surah: 1,
    ayah: 2,
    words: [
      { wordKey: "1:2:1", surah: 1, ayah: 2, wordNumber: 1, rangeWordIndex: 0, unitStart: 0, unitEnd: 4, tokenIds: [24, 7, 25, 9] },
    ],
  },
];

test("skips isti'adhah + basmalah before Al-Qari'ah", () => {
  const phonemes = [...ISTIADHAH, ...BASMALAH, ...AL_QARIAH];
  const res = filterFreeRecitationOpening(phonemes, true, MOCK_PREFIXES);
  assert.equal(res.status, "ready");
  assert.ok(res.skipOffset >= ISTIADHAH.length + BASMALAH.length);
  const sliced = sliceSettledPhonemes(phonemes, phonemes.map(() => false), res.skipOffset);
  assert.deepEqual(sliced.phonemes, AL_QARIAH);
});

test("skips basmalah alone before Al-Qari'ah", () => {
  const phonemes = [...BASMALAH, ...AL_QARIAH];
  const res = filterFreeRecitationOpening(phonemes, true, MOCK_PREFIXES);
  assert.equal(res.status, "ready");
  assert.equal(res.skipOffset, BASMALAH.length);
});

test("waits on streaming basmalah before deciding Al-Fatihah vs another surah", () => {
  const res = filterFreeRecitationOpening(BASMALAH, false, MOCK_PREFIXES);
  assert.equal(res.status, "wait");
});

test("locks Al-Fatihah 1:1 when basmalah is followed by الحمد", () => {
  const phonemes = [...ISTIADHAH, ...BASMALAH, ...AL_HAMD];
  const res = filterFreeRecitationOpening(phonemes, true, MOCK_PREFIXES);
  assert.equal(res.status, "lock_fatihah");
  assert.equal(res.surah, 1);
  assert.equal(res.ayah, 1);
  assert.equal(res.skipOffset, ISTIADHAH.length);
});

test("waits on partial streaming opening chunks", () => {
  const res = filterFreeRecitationOpening(
    ISTIADHAH.slice(0, 12),
    false,
    MOCK_PREFIXES,
  );
  assert.equal(res.status, "wait");
});

test("sliceChunkByPhonemeOffset skips phonemes and adjusts settled boundary", () => {
  const makeToken = (id: number, t: number) => ({
    id,
    name: "tok",
    firstMs: t,
    peakMs: t,
    lastMs: t + 10,
    confidence: 1,
  });
  const chunk = {
    index: 0,
    startMs: 0,
    endMs: 100,
    firstFrame: 0,
    speech: true,
    backend: { kind: "cpu", name: "test", stage: "test", reason: "test" },
    heads: {
      names: [],
      get: () => null,
      greedy: () => [],
      decoded: () => null,
    },
    decoded: {
      text: "",
      settled: 5,
      isFinal: false,
      tokens: [
        makeToken(TOKEN_BLANK, 0),
        makeToken(3, 10),
        makeToken(33, 20),
        makeToken(TOKEN_WORD_BAR, 30),
        makeToken(22, 40),
        makeToken(34, 50),
      ],
      words: [],
      frames: [],
    },
  } as unknown as TajweedChunk;

  const sliced = sliceChunkByPhonemeOffset(chunk, 2);
  assert.deepEqual(
    sliced.decoded.tokens.map((t) => t.id),
    [TOKEN_BLANK, TOKEN_WORD_BAR, 22, 34],
  );
  assert.equal(sliced.decoded.settled, 3);
  assert.equal(sliced.decoded.words.length, 0);
  const extracted = extractStreamPhonemes(sliced);
  assert.deepEqual(extracted.settled.phonemes, [22]);
  assert.deepEqual(extracted.tentative.phonemes, [34]);
  assert.equal(sliceChunkByPhonemeOffset(chunk, 0), chunk);
});

test("passes through immediately when no opening formula is present", () => {
  const res = filterFreeRecitationOpening(AL_QARIAH, true, MOCK_PREFIXES);
  assert.equal(res.status, "ready");
  assert.equal(res.skipOffset, 0);
});
