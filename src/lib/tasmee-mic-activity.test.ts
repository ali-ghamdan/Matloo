import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MIC_STALL_THRESHOLD_MS,
  isMicActivityStalled,
} from "./tasmee-mic-activity.ts";

test("isMicActivityStalled ignores missing timestamps", () => {
  assert.equal(isMicActivityStalled(0, 10_000), false);
  assert.equal(isMicActivityStalled(Number.NaN, 10_000), false);
});

test("isMicActivityStalled is false before the threshold", () => {
  assert.equal(isMicActivityStalled(1_000, 1_000 + MIC_STALL_THRESHOLD_MS - 1), false);
});

test("isMicActivityStalled is true at and after the threshold", () => {
  assert.equal(isMicActivityStalled(1_000, 1_000 + MIC_STALL_THRESHOLD_MS), true);
  assert.equal(isMicActivityStalled(1_000, 1_000 + MIC_STALL_THRESHOLD_MS + 500), true);
});

test("isMicActivityStalled ignores backward clocks", () => {
  assert.equal(isMicActivityStalled(5_000, 4_000), false);
});
