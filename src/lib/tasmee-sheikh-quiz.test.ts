import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ReferenceUnit, ReferenceWord, TasmeeReferenceSlice } from "./tasmee-reference.ts";
import { generateSheikhQuestions } from "./tasmee-sheikh-quiz.ts";

function buildMultiAyahRange(
  ayahCount: number,
  wordsPerAyah = 4,
): TasmeeReferenceSlice {
  const words: ReferenceWord[] = [];
  const units: ReferenceUnit[] = [];
  const ayahs: { surah: number; ayah: number }[] = [];

  for (let a = 1; a <= ayahCount; a += 1) {
    ayahs.push({ surah: 2, ayah: a });
    for (let w = 1; w <= wordsPerAyah; w += 1) {
      const tokenIds = [2 + ((w + a) % 10), 31, 3 + ((w + a) % 10)];
      const unitStart = units.length;
      const rangeWordIndex = words.length;
      tokenIds.forEach((tokenId, idx) => {
        units.push({
          tokenId,
          rangeWordIndex,
          ayahWordNumber: w,
          surah: 2,
          ayah: a,
          isWordEnd: idx === tokenIds.length - 1,
        });
      });
      words.push({
        wordKey: `2:${a}:${w}`,
        surah: 2,
        ayah: a,
        wordNumber: w,
        rangeWordIndex,
        unitStart,
        unitEnd: units.length,
        tokenIds,
      });
    }
  }

  return {
    range: { startSurah: 2, startAyah: 1, endSurah: 2, endAyah: ayahCount },
    ayahs,
    units,
    words,
  };
}

describe("tasmee-sheikh-quiz", () => {
  it("generates the requested number of stratified, non-overlapping 2-ayah questions", () => {
    const slice = buildMultiAyahRange(30, 4);
    const plan = generateSheikhQuestions(slice, { questionCount: 6 });

    assert.equal(plan.totalAyahsInRange, 30);
    assert.equal(plan.questions.length, 6);

    const seenAyahs = new Set<number>();
    let prevStart = 0;
    for (const q of plan.questions) {
      assert.equal(q.ayahCount, 2);
      assert.equal(q.slice.ayahs.length, 2);
      assert.equal(q.slice.words.length, 8);
      assert.deepEqual(q.preRevealedWordKeys, [
        `2:${q.startAyah.ayah}:1`,
        `2:${q.startAyah.ayah}:2`,
      ]);
      assert.ok(q.startAyah.ayah > prevStart);
      prevStart = q.endAyah.ayah;
      assert.ok(!seenAyahs.has(q.startAyah.ayah));
      assert.ok(!seenAyahs.has(q.endAyah.ayah));
      seenAyahs.add(q.startAyah.ayah);
      seenAyahs.add(q.endAyah.ayah);
    }

    // Stratified spread: first question near beginning, last question near end.
    assert.ok(plan.questions[0].startAyah.ayah <= 5);
    assert.ok(plan.questions[5].startAyah.ayah >= 24);
  });

  it("clamps questionCount to [4, 10] and respects revealFirstWords: false", () => {
    const slice = buildMultiAyahRange(40, 4);
    const minPlan = generateSheikhQuestions(slice, {
      questionCount: 1,
      revealFirstWords: false,
    });
    assert.equal(minPlan.questions.length, 4);
    for (const q of minPlan.questions) {
      assert.deepEqual(q.preRevealedWordKeys, []);
    }

    const maxPlan = generateSheikhQuestions(slice, { questionCount: 20 });
    assert.equal(maxPlan.questions.length, 10);
  });

  it("prioritizes weakAyahKeys within each stratum", () => {
    const slice = buildMultiAyahRange(20, 4);
    const plan = generateSheikhQuestions(slice, {
      questionCount: 4,
      weakAyahKeys: new Set(["2:2", "2:12"]),
    });

    const starts = plan.questions.map((q) => q.startAyah.ayah);
    assert.ok(starts.includes(2));
    assert.ok(starts.includes(12));
  });

  it("handles short ranges gracefully without overlapping", () => {
    const twoAyahSlice = buildMultiAyahRange(2, 4);
    const singleQ = generateSheikhQuestions(twoAyahSlice, { questionCount: 5 });
    assert.equal(singleQ.questions.length, 1);
    assert.equal(singleQ.questions[0].ayahCount, 2);

    const fiveAyahSlice = buildMultiAyahRange(5, 4);
    const twoQ = generateSheikhQuestions(fiveAyahSlice, { questionCount: 5 });
    assert.equal(twoQ.questions.length, 2);
    assert.ok(twoQ.questions[0].endAyah.ayah < twoQ.questions[1].startAyah.ayah);
  });
});
