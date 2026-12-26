import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeNextReviewIntervalSec,
  partitionDueAyahs,
} from "./tasmee-review-schedule.ts";

describe("tasmee-review-schedule", () => {
  it("expands review interval with clean streaks and resets on repeated mistakes", () => {
    const day = 86_400;
    assert.equal(computeNextReviewIntervalSec(2, 5), day);
    assert.equal(computeNextReviewIntervalSec(0, 0), day);
    assert.equal(computeNextReviewIntervalSec(0, 1), 2 * day);
    assert.equal(computeNextReviewIntervalSec(0, 2), 4 * day);
    assert.equal(computeNextReviewIntervalSec(0, 3), 7 * day);
    assert.equal(computeNextReviewIntervalSec(0, 6), 14 * day);
  });

  it("tracks overdue status per ayah without clearing sibling ayahs in the same surah", () => {
    const now = 1_700_000_000;
    const result = partitionDueAyahs(
      [
        {
          wordKey: "2:255:1",
          surah: 2,
          ayah: 255,
          mistakeCount: 2,
          peekCount: 0,
          cleanStreak: 0,
          nextReviewAt: now - 3600,
        },
        {
          wordKey: "2:256:1",
          surah: 2,
          ayah: 256,
          mistakeCount: 1,
          peekCount: 1,
          cleanStreak: 1,
          nextReviewAt: now + 86_400,
        },
        {
          wordKey: "2:257:1",
          surah: 2,
          ayah: 257,
          mistakeCount: 1,
          peekCount: 0,
          cleanStreak: 0,
          nextReviewAt: null,
        },
      ],
      now,
    );

    assert.equal(result.totalOverdueAyahs, 2);
    assert.deepEqual(
      result.overdue.map((g) => g.ayahKey),
      ["2:257", "2:255"],
    );
    assert.deepEqual(
      result.upcoming.map((g) => g.ayahKey),
      ["2:256"],
    );
  });
});
