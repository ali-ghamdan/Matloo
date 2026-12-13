import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { TajweedChunk } from "@quran-lab/tajweedformer";
import { TasmeeDefensiveTracker } from "./tasmee-defensive-tracker.ts";
import {
  DEFAULT_SHORT_VOWEL_MS,
  SpeakingRateTracker,
  classifyRecitationPace,
  evaluateRelativeDuration,
} from "./tasmee-speaking-rate.ts";
import {
  TOKEN_CONSONANT_MIN,
  TOKEN_IKHFA_NASAL,
  TOKEN_LONG_VOWEL_MIN,
  TOKEN_SHORT_VOWEL_MIN,
  type ReferenceWord,
  type TasmeeReferenceSlice,
} from "./tasmee-reference.ts";

function mkTimedChunk(
  entries: readonly { id: number; durationMs: number }[],
): TajweedChunk {
  let cursorMs = 0;
  const tokens = entries.map((e) => {
    const firstMs = cursorMs;
    const lastMs = cursorMs + e.durationMs;
    cursorMs = lastMs;
    return {
      id: e.id,
      name: String(e.id),
      firstMs,
      peakMs: Math.round((firstMs + lastMs) / 2),
      lastMs,
      confidence: 0.96,
    };
  });
  return {
    heads: {},
    decoded: {
      text: "",
      tokens,
      words: [],
      frames: [],
      settled: tokens.length,
      isFinal: true,
    },
  } as unknown as TajweedChunk;
}

describe("tasmee-speaking-rate", () => {
  it("starts at default Tadwir baseline and ignores non-short-vowel or outlier durations", () => {
    const tracker = new SpeakingRateTracker(8);
    const initial = tracker.getSnapshot();
    assert.equal(initial.avgShortVowelMs, DEFAULT_SHORT_VOWEL_MS);
    assert.equal(initial.hasReliableEstimate, false);
    assert.equal(initial.pace, "tadwir");

    // Consonants, long vowels, and out-of-range durations must be ignored.
    tracker.observeToken(TOKEN_CONSONANT_MIN, 120);
    tracker.observeToken(TOKEN_LONG_VOWEL_MIN, 220);
    tracker.observeToken(TOKEN_IKHFA_NASAL, 160);
    tracker.observeToken(TOKEN_SHORT_VOWEL_MIN, 10);
    tracker.observeToken(TOKEN_SHORT_VOWEL_MIN, 500);
    assert.equal(tracker.getSnapshot().sampleCount, 0);
  });

  it("adapts moving average to Hadr (fast) and Tahqiq (slow) paces", () => {
    const hadr = new SpeakingRateTracker(6);
    for (let i = 0; i < 6; i += 1) {
      hadr.observeToken(TOKEN_SHORT_VOWEL_MIN, 45);
    }
    const hadrSnap = hadr.getSnapshot();
    assert.equal(hadrSnap.hasReliableEstimate, true);
    assert.equal(hadrSnap.avgShortVowelMs, 45);
    assert.equal(hadrSnap.pace, "hadr");

    // In Hadr (45ms harakah), an 85ms Madd is 1.89x -> valid 2-harakah Madd.
    const hadrMadd = evaluateRelativeDuration("long_vowel", 85, hadrSnap);
    assert.equal(hadrMadd.confident, true);
    assert.equal(hadrMadd.isValidForPace, true);

    // In Hadr (45ms harakah), a 75ms Ghunnah is 1.67x -> valid Ghunnah.
    const hadrGhunnah = evaluateRelativeDuration("ghunnah", 75, hadrSnap);
    assert.equal(hadrGhunnah.confident, true);
    assert.equal(hadrGhunnah.isValidForPace, true);

    const tahqiq = new SpeakingRateTracker(6);
    for (let i = 0; i < 6; i += 1) {
      tahqiq.observeToken(TOKEN_SHORT_VOWEL_MIN, 125);
    }
    const tahqiqSnap = tahqiq.getSnapshot();
    assert.equal(tahqiqSnap.pace, "tahqiq");

    // In Tahqiq (125ms harakah), a 150ms short vowel is 1.20x -> still a valid short vowel.
    const tahqiqShort = evaluateRelativeDuration("short_vowel", 150, tahqiqSnap);
    assert.equal(tahqiqShort.confident, true);
    assert.equal(tahqiqShort.isValidForPace, true);

    // Yet in Tahqiq, a 130ms Madd is only 1.04x -> too short for a Madd.
    const tahqiqShortMadd = evaluateRelativeDuration("long_vowel", 130, tahqiqSnap);
    assert.equal(tahqiqShortMadd.confident, true);
    assert.equal(tahqiqShortMadd.isValidForPace, false);
  });

  it("evicts old samples as the sliding window shifts", () => {
    const tracker = new SpeakingRateTracker(4);
    for (let i = 0; i < 4; i += 1) {
      tracker.observeToken(TOKEN_SHORT_VOWEL_MIN, 45);
    }
    assert.equal(tracker.getSnapshot().pace, "hadr");

    for (let i = 0; i < 4; i += 1) {
      tracker.observeToken(TOKEN_SHORT_VOWEL_MIN, 120);
    }
    const snap = tracker.getSnapshot();
    assert.equal(snap.sampleCount, 4);
    assert.equal(snap.avgShortVowelMs, 120);
    assert.equal(snap.pace, "tahqiq");
    assert.equal(classifyRecitationPace(80), "tadwir");
  });

  it("promotes live long_to_short warnings to correct in TasmeeDefensiveTracker when duration fits Hadr pace", () => {
    // 13-token word for w2 so consSim=1.0 and fullSim=12/13=0.923 >= 0.85
    const w1Tokens = [3, 31, 4, 32, 5, 33, 6, 31, 7]; // 4 short vowels
    const w2Tokens = [3, 31, 4, 32, 5, 34, 6, 31, 7, 32, 8, 31, 9]; // expected long vowel (34) at idx 5
    const words: ReferenceWord[] = [
      {
        wordKey: "1:1:1",
        surah: 1,
        ayah: 1,
        wordNumber: 1,
        rangeWordIndex: 0,
        unitStart: 0,
        unitEnd: w1Tokens.length,
        tokenIds: w1Tokens,
      },
      {
        wordKey: "1:1:2",
        surah: 1,
        ayah: 1,
        wordNumber: 2,
        rangeWordIndex: 1,
        unitStart: w1Tokens.length,
        unitEnd: w1Tokens.length + w2Tokens.length,
        tokenIds: w2Tokens,
      },
    ];
    const slice: TasmeeReferenceSlice = {
      range: { startSurah: 1, startAyah: 1, endSurah: 1, endAyah: 1 },
      ayahs: [{ surah: 1, ayah: 1 }],
      units: [],
      words,
    };

    const tracker = new TasmeeDefensiveTracker(slice, {
      detectTajweed: true,
      sensitivity: "balanced",
    });

    // Recite w1 in fast Hadr (45ms short vowels) + w2 where idx 5 is decoded as 31 (short)
    // but held for 85ms (1.89x relative to 45ms harakah).
    const streamEntries: { id: number; durationMs: number }[] = [
      ...w1Tokens.map((id) => ({ id, durationMs: 45 })),
      { id: 1, durationMs: 20 },
      ...w2Tokens.map((id, idx) => ({
        id: idx === 5 ? 31 : id,
        durationMs: idx === 5 ? 85 : 45,
      })),
      { id: 1, durationMs: 20 },
    ];

    const snap = tracker.pushChunk(mkTimedChunk(streamEntries));
    assert.equal(snap.speakingRate.pace, "hadr");
    // Avg includes w2's own vowels (held 85ms short vowel observed pre-promotion): (9*45+85)/10 = 49.
    assert.equal(snap.speakingRate.avgShortVowelMs, 49);
    assert.equal(snap.wordStatuses["1:1:1"], "correct");
    assert.equal(snap.wordStatuses["1:1:2"], "correct");
    assert.equal(snap.accuracy.warningCount, 0);
  });
});
