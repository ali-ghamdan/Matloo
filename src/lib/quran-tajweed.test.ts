import assert from "node:assert/strict";
import test from "node:test";
import {
  computeTajweedWordStarts,
  detectSilentJoiningSpans,
} from "./quran-tajweed-offsets.ts";

test("computeTajweedWordStarts shifts Rub' al-Hizb ayahs (e.g. 73:20) by +2 code points", () => {
  const words = [
    { qpc: "إِنَّ" },
    { qpc: "رَبَّكَ" },
    { qpc: "يَعۡلَمُ" },
  ];
  const starts = computeTajweedWordStarts(73, 20, words, true);
  assert.equal(starts[0], 2);

  // tajweed.json span [4, 7] for noon-mushaddadah in 73:20 ("نَّ")
  const fs = 4;
  const fe = 7;
  const word0Len = [...words[0].qpc].length;
  const from0 = Math.max(fs, starts[0]) - starts[0];
  const to0 = Math.min(fe, starts[0] + word0Len) - 1 - starts[0];
  assert.equal(from0, 2);
  assert.equal(to0, 4);

  // Word 1 ("رَبَّكَ") must NOT overlap [4, 7]
  const word1Len = [...words[1].qpc].length;
  const from1 = Math.max(fs, starts[1]) - starts[1];
  const to1 = Math.min(fe, starts[1] + word1Len) - 1 - starts[1];
  assert.ok(from1 > to1);
});

test("computeTajweedWordStarts handles 27:20, 35:43, and 36:22 variant offsets", () => {
  const starts27 = computeTajweedWordStarts(
    27,
    20,
    [
      { qpc: "وَتَفَقَّدَ" },
      { qpc: "ٱلطَّيۡرَ" },
      { qpc: "فَقَالَ" },
      { qpc: "مَا" },
      { qpc: "لِيَ" },
    ],
    false,
  );
  assert.equal(starts27[4], starts27[3] + 3);

  const starts36 = computeTajweedWordStarts(
    36,
    22,
    [{ qpc: "وَمَا" }, { qpc: "لِيَ" }],
    false,
  );
  assert.equal(starts36[0], 0);
  assert.equal(starts36[1], 5);

  const words35 = Array.from({ length: 10 }, (_, idx) => ({
    qpc: idx === 8 ? "ٱلسَّيِّئُ" : "كَلِمَة",
  }));
  const starts35 = computeTajweedWordStarts(35, 43, words35, false);
  assert.equal(starts35[9], starts35[8] + 10 + 1);
});

test("detectSilentJoiningSpans finds hamzatWaslSilent (wordIdx > 0) and lamShamsiyah", () => {
  const words = [
    { qpc: "ٱلۡحَمۡدُ" }, // word 0: ٱ pronounced, لۡ is qamariyah -> 0 spans
    { qpc: "لِلنَّاسِ" },  // word 1: bare ل before نَّ -> lamShamsiyah at index 2
    { qpc: "ٱلرَّحِيمِ" }, // word 2: ٱ at 0 + bare ل at 1
  ];
  const spans = detectSilentJoiningSpans(words);
  assert.deepEqual(spans, [
    { wordIdx: 1, from: 2, to: 2 },
    { wordIdx: 2, from: 0, to: 0 },
    { wordIdx: 2, from: 1, to: 1 },
  ]);
});
