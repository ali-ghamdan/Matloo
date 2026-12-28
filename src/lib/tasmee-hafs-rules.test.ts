import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { TajweedChunk } from "@quran-lab/tajweedformer";
import { TasmeeDefensiveTracker } from "./tasmee-defensive-tracker.ts";
import type { CalibratedFlag } from "./tasmee-feedback.ts";
import {
  classifyWordWithHafsRules,
  applyLispExemptionsToTokens,
  filterPostTakeFlagsWithHafsRules,
  getLiveThresholdsForSensitivity,
  normalizeHafsPauseTokens,
} from "./tasmee-hafs-rules.ts";
import type { ReferenceWord, TasmeeReferenceSlice } from "./tasmee-reference.ts";

function buildOneWordSlice(tokenIds: readonly number[]): TasmeeReferenceSlice {
  const words: ReferenceWord[] = [
    {
      wordKey: "2:2:1",
      surah: 2,
      ayah: 2,
      wordNumber: 1,
      rangeWordIndex: 0,
      unitStart: 0,
      unitEnd: tokenIds.length,
      tokenIds: [...tokenIds],
    },
  ];
  return {
    range: { startSurah: 2, startAyah: 2, endSurah: 2, endAyah: 2 },
    ayahs: [{ surah: 2, ayah: 2 }],
    units: [],
    words,
  };
}

function mkChunk(ids: readonly number[]): TajweedChunk {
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
        confidence: 0.95,
      })),
      words: [],
      frames: [],
      settled: ids.length,
      isFinal: true,
    },
  } as unknown as TajweedChunk;
}

describe("tasmee-hafs-rules", () => {
  it("couples sensitivity presets to live tracking thresholds", () => {
    const strict = getLiveThresholdsForSensitivity("strict", false);
    const sensitive = getLiveThresholdsForSensitivity("sensitive", false);
    const verySensitive = getLiveThresholdsForSensitivity("very_sensitive", false);
    const verySensitiveTajweed = getLiveThresholdsForSensitivity("very_sensitive", true);
    assert.ok(strict.consSimThreshold < verySensitive.consSimThreshold);
    assert.ok(strict.fullSimThreshold < verySensitive.fullSimThreshold);
    assert.equal(strict.enforceLongVowels, false);
    assert.equal(sensitive.enforceLongVowels, false);
    assert.equal(verySensitive.enforceLongVowels, false);
    assert.equal(verySensitiveTajweed.enforceLongVowels, true);
  });

  it("keeps long-vowel enforcement isolated to detectTajweed even at very_sensitive", () => {
    const expected = [3, 31, 4, 32, 5, 34, 6, 31, 7, 32, 8, 31, 9];
    const heard = [3, 31, 4, 32, 5, 31, 6, 31, 7, 32, 8, 31, 9];

    const memorizationVerdict = classifyWordWithHafsRules(heard, expected, {
      sensitivity: "very_sensitive",
      detectTajweed: false,
    });
    assert.equal(memorizationVerdict.verdict, "correct");

    const tajweedVerdict = classifyWordWithHafsRules(heard, expected, {
      sensitivity: "very_sensitive",
      detectTajweed: true,
    });
    assert.equal(tajweedVerdict.verdict, "warning");
    assert.equal(tajweedVerdict.ruleClass, "long_to_short");
  });

  it("accepts tanween mansoob pause (alif madd) at ayah end", () => {
    const expected = [7, 31, 22, 31, 26]; // حَقًّا
    const heard = [7, 31, 22, 34]; // حَقّا (alif madd at pause)
    assert.deepEqual(normalizeHafsPauseTokens(expected, true), [7, 31, 22, 34]);

    const verdict = classifyWordWithHafsRules(heard, expected, {
      isAyahEnd: true,
      detectTajweed: false,
    });
    assert.equal(verdict.verdict, "correct");
  });

  it("exempts configured اللثغة letters in live evaluation and post-take flags", () => {
    // Expected: رَبِّ [11, 31, 3]; Recited with غَبِّ [20, 31, 3]
    const expected = [11, 31, 3];
    const heard = [20, 31, 3];

    const withoutExemption = classifyWordWithHafsRules(heard, expected, {
      sensitivity: "balanced",
    });
    assert.equal(withoutExemption.verdict, "wrong");

    const withExemption = classifyWordWithHafsRules(heard, expected, {
      sensitivity: "balanced",
      exemptLetters: ["ر"],
    });
    assert.equal(withExemption.verdict, "correct");

    const slice = buildOneWordSlice(expected);
    const rawFlags: CalibratedFlag[] = [
      {
        kind: "site",
        wordKey: "2:2:1",
        surah: 2,
        ayah: 2,
        wordNumber: 1,
        rangeWordIndex: 0,
        ruleClass: "cons_sub",
        status: "validated",
        score: 4.5,
        threshold: 2.0,
        severity: "red",
        expectedUnits: [11, 31],
        predictedUnits: [20, 31],
      },
    ];
    const filtered = filterPostTakeFlagsWithHafsRules(rawFlags, slice, {
      exemptLetters: ["ر"],
    });
    assert.equal(filtered.length, 0);
  });

  it("does not convert low-SNR live chunks into pronunciation warnings", () => {
    const slice = buildOneWordSlice([3, 31, 4]);
    const tracker = new TasmeeDefensiveTracker(slice, {
      holdOnMistake: false,
    });

    const snap = tracker.pushChunk(mkChunk([20, 32, 21, 1, 20, 32, 21, 1]));
    assert.equal(snap.wordStatuses["2:2:1"], "located");
    assert.equal(snap.words[0].isUncertain, true);
    assert.equal(snap.words[0].ruleClass, undefined);
    assert.equal(snap.accuracy.errorCount, 0);
    assert.equal(snap.accuracy.uncertainCount, 1);
    assert.equal(snap.lastEvent?.kind, "position_advanced");
  });

  it("aligns lisp exemptions across a leading CTC insertion", () => {
    // Expected: ث (5), fatha (31), ب (3); heard has leading fatha (31) and س (13) for ث (5)
    const aligned = applyLispExemptionsToTokens([31, 13, 31, 3], [5, 31, 3], new Set([5]));
    assert.deepEqual(aligned, [31, 5, 31, 3]);
  });

  it("does not wildcard-exempt letters missing from LISP_EQUIVALENCE_GROUPS", () => {
    // Token 6 (ج) is not in LISP_EQUIVALENCE_GROUPS, so ب (3) must NOT be mapped to ج (6)
    const aligned = applyLispExemptionsToTokens([3, 31], [6, 31], new Set([6]));
    assert.deepEqual(aligned, [3, 31]);
  });

  it("gates gemination and tolerates qalqalah at ayah-end waqf positions", () => {
    const slice: TasmeeReferenceSlice = {
      range: { startSurah: 2, startAyah: 2, endSurah: 2, endAyah: 2 },
      ayahs: [{ surah: 2, ayah: 2 }],
      units: [],
      words: [
        { wordKey: "2:2:1", surah: 2, ayah: 2, wordNumber: 1, rangeWordIndex: 0, unitStart: 0, unitEnd: 1, tokenIds: [3] },
        { wordKey: "2:2:2", surah: 2, ayah: 2, wordNumber: 2, rangeWordIndex: 1, unitStart: 1, unitEnd: 2, tokenIds: [4] },
      ],
    };
    const makeFlag = (
      kind: "qalqalah" | "gemination",
      rangeWordIndex: number,
    ): CalibratedFlag => ({
      kind,
      wordKey: rangeWordIndex === 0 ? "2:2:1" : "2:2:2",
      surah: 2,
      ayah: 2,
      wordNumber: rangeWordIndex + 1,
      rangeWordIndex,
      ruleClass: kind,
      status: "unverified",
      score: 0.2,
      threshold: 0.4,
      severity: "amber",
      expectedUnits: [3],
      predictedUnits: kind === "gemination" ? [3] : [],
    });
    const filtered = filterPostTakeFlagsWithHafsRules(
      [
        makeFlag("gemination", 0),
        makeFlag("qalqalah", 0),
        makeFlag("qalqalah", 1),
      ],
      slice,
      { detectTajweed: true },
    );
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].ruleClass, "qalqalah");
    assert.equal(filtered[0].wordKey, "2:2:1");
  });
});
