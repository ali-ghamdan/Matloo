import { describe, it } from "node:test";
import assert from "node:assert/strict";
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
} from "./tasmee-reference.ts";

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
});
