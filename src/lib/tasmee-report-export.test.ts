import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildFailureReportPayload } from "./tasmee-report-export.ts";

describe("tasmee-report-export", () => {
  it("builds a privacy-safe payload with parsed coordinates and cut margins", () => {
    const payload = buildFailureReportPayload(
      {
        wordKey: "101:1:1",
        expectedText: "الْقَارِعَةُ",
        expectedUnits: [24, 22, 34, 11, 32, 19, 31],
        predictedText: "الْقَرِعَةُ",
        predictedUnits: [24, 22, 31, 11, 32, 19, 31],
        ruleClass: "long_to_short",
        severity: "yellow",
        startMs: 80,
        endMs: 920,
        isUncertain: false,
        snrDb: 18.5,
        modelVersion: "4.0.0",
      },
      "2026-12-26T15:00:00.000Z",
    );

    assert.equal(payload.schemaVersion, 1);
    assert.equal(payload.surah, 101);
    assert.equal(payload.ayah, 1);
    assert.equal(payload.wordNumber, 1);
    assert.equal(payload.cutStartMs, 0);
    assert.equal(payload.cutEndMs, 1140);
    assert.equal(payload.modelVersion, "4.0.0");
    assert.equal("userId" in payload, false);
    assert.equal("email" in payload, false);
  });
});
