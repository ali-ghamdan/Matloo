import assert from "node:assert/strict";
import test from "node:test";
import { cooldownMsForVerse, planVerseBoundary } from "./audio-repeat.ts";

test("auto cooldown equals the verse duration", () => {
  assert.equal(cooldownMsForVerse(1000, 2500, "auto"), 1500);
});

test("fixed cooldown is seconds in milliseconds", () => {
  assert.equal(cooldownMsForVerse(0, 1000, 2), 2000);
  assert.equal(cooldownMsForVerse(0, 1000, 15), 15000);
  assert.equal(cooldownMsForVerse(0, 1000, 20), 20000);
  assert.equal(cooldownMsForVerse(0, 1000, 30), 30000);
});

test("missing or zero pause disables the cooldown", () => {
  assert.equal(cooldownMsForVerse(0, 1000, undefined), 0);
  assert.equal(cooldownMsForVerse(0, 1000, 0), 0);
});

test("invalid timings clamp to zero", () => {
  assert.equal(cooldownMsForVerse(3000, 1000, "auto"), 0);
  assert.equal(cooldownMsForVerse(0, 1000, Number.NaN), 0);
});

test("repeat budget decides the action and counter", () => {
  const plan = planVerseBoundary({
    verseStartMs: 1000,
    verseEndMs: 2500,
    pauseAfterVerse: "auto",
    ayahRepeat: 1,
    ayahRepeatDone: 0,
  });
  assert.deepEqual(plan, {
    pauseAtMs: 2500,
    cooldownMs: 1500,
    action: "repeat",
    ayahRepeatDone: 1,
  });
});

test("exhausted budget advances and resets the counter", () => {
  const plan = planVerseBoundary({
    verseStartMs: 1000,
    verseEndMs: 2500,
    pauseAfterVerse: 3,
    ayahRepeat: 1,
    ayahRepeatDone: 1,
  });
  assert.deepEqual(plan, {
    pauseAtMs: 2500,
    cooldownMs: 3000,
    action: "advance",
    ayahRepeatDone: 0,
  });
});

test("infinite repeat always repeats", () => {
  const plan = planVerseBoundary({
    verseStartMs: 0,
    verseEndMs: 1000,
    pauseAfterVerse: 0,
    ayahRepeat: -1,
    ayahRepeatDone: 42,
  });
  assert.equal(plan.action, "repeat");
  assert.equal(plan.cooldownMs, 0);
  assert.equal(plan.ayahRepeatDone, 43);
});

test("no repeat budget advances even with a cooldown", () => {
  const plan = planVerseBoundary({
    verseStartMs: 0,
    verseEndMs: 1000,
    pauseAfterVerse: "auto",
    ayahRepeat: 0,
    ayahRepeatDone: 0,
  });
  assert.equal(plan.action, "advance");
  assert.equal(plan.cooldownMs, 1000);
});
