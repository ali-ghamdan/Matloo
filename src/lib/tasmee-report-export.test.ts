import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildFailureReportPayload,
  extractFailureReportClip,
} from "./tasmee-report-export.ts";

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

  it("prefers explicit cut timestamps and carries the optional audio clip", () => {
    const payload = buildFailureReportPayload(
      {
        wordKey: "1:2:3",
        expectedText: "مَالِكِ",
        predictedText: "مَلِكِ",
        ruleClass: "long_to_short",
        severity: "red",
        startMs: 200,
        endMs: 500,
        cutStartMs: 50,
        cutEndMs: 900,
        audioClip: {
          mimeType: "audio/wav",
          sampleRate: 16_000,
          durationMs: 850,
          dataBase64: "UklGRg==",
        },
      },
      "2026-12-26T15:00:00.000Z",
    );

    assert.equal(payload.cutStartMs, 50);
    assert.equal(payload.cutEndMs, 900);
    assert.equal(payload.audioClip?.mimeType, "audio/wav");
    assert.equal(payload.audioClip?.sampleRate, 16_000);
  });

  it("returns no clip when audio or cut bounds are unavailable", async () => {
    assert.equal(await extractFailureReportClip(null, 0, 500), null);
    assert.equal(
      await extractFailureReportClip("blob:test", undefined, 500),
      null,
    );
  });
});
