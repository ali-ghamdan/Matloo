import assert from "node:assert/strict";
import test from "node:test";
import { diffExpectedHeardUnits } from "./tasmee-phoneme-arabic.ts";

test("haraka substitution pairs the expected and heard vowel", () => {
  assert.deepEqual(diffExpectedHeardUnits([11, 31], [11, 33]), [
    { expected: "رَ", heard: "رُ" },
  ]);
});

test("consonant substitution keeps the vowel in the pair", () => {
  assert.deepEqual(diffExpectedHeardUnits([11, 31], [12, 31]), [
    { expected: "رَ", heard: "زَ" },
  ]);
});

test("short to long madd is shown on the same letter", () => {
  assert.deepEqual(diffExpectedHeardUnits([11, 34], [11, 31]), [
    { expected: "رَا", heard: "رَ" },
  ]);
});

test("deleted vowel shows the bare letter", () => {
  assert.deepEqual(diffExpectedHeardUnits([11, 31], [11]), [
    { expected: "رَ", heard: "ر" },
  ]);
});

test("skipped word is one expected pair with an em dash", () => {
  assert.deepEqual(diffExpectedHeardUnits([11, 31, 12, 31], []), [
    { expected: "رَزَ", heard: "—" },
  ]);
});

test("blank and word-bar tokens are ignored", () => {
  assert.deepEqual(diffExpectedHeardUnits([1, 11, 31, 0, 37], [11, 33]), [
    { expected: "رَ", heard: "رُ" },
  ]);
});

test("identical units return no pairs", () => {
  assert.deepEqual(diffExpectedHeardUnits([11, 31], [11, 31]), []);
});

test("many differences fall back to the whole window", () => {
  const pairs = diffExpectedHeardUnits(
    [3, 31, 11, 31, 12, 31, 5, 31],
    [4, 32, 13, 32, 14, 32, 6, 32],
  );
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].expected, "بَرَزَثَ");
  assert.equal(pairs[0].heard, "تِسِشِجِ");
});
