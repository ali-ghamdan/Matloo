import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  classifyTasmeeFlag,
  formatTasmeeFlagExplanation,
} from "./tasmee-explanation.ts";

describe("tasmee-explanation classifyTasmeeFlag", () => {
  it("classifies memorization flags as hifz", () => {
    assert.equal(classifyTasmeeFlag("word"), "hifz");
    assert.equal(classifyTasmeeFlag("skipped"), "hifz");
    assert.equal(classifyTasmeeFlag("wrong_word"), "hifz");
    assert.equal(classifyTasmeeFlag("order_error"), "hifz");
    assert.equal(classifyTasmeeFlag(undefined, "wrong_word"), "hifz");
    assert.equal(classifyTasmeeFlag(undefined, "wrong_skip"), "hifz");
    assert.equal(classifyTasmeeFlag(undefined, "peek"), "hifz");
  });

  it("classifies vowel-length flags as tashkeel", () => {
    assert.equal(classifyTasmeeFlag("vowel_sub"), "tashkeel");
    assert.equal(classifyTasmeeFlag("long_to_short"), "tashkeel");
    assert.equal(classifyTasmeeFlag("short_to_long"), "tashkeel");
  });

  it("classifies tajweed rule flags as tajweed", () => {
    assert.equal(classifyTasmeeFlag("qalqalah"), "tajweed");
    assert.equal(classifyTasmeeFlag("tafkheem"), "tajweed");
    assert.equal(classifyTasmeeFlag("ghunna"), "tajweed");
    assert.equal(classifyTasmeeFlag("madd"), "tajweed");
    assert.equal(classifyTasmeeFlag("gemination"), "tajweed");
    assert.equal(classifyTasmeeFlag(undefined), "tajweed");
  });
});

describe("tasmee-explanation formatTasmeeFlagExplanation", () => {
  it("builds comparison line from expected and predicted text", () => {
    const out = formatTasmeeFlagExplanation({
      ruleClass: "word",
      expectedText: "ٱلْحَمْدُ",
      predictedText: "الْحَمْدُ",
    });
    assert.equal(out.category, "hifz");
    assert.equal(out.categoryLabelAr, "خطأ حفظ");
    assert.equal(out.comparisonLine, "توقعنا: ٱلْحَمْدُ — سُمع: الْحَمْدُ");
    assert.equal(out.noiseWarning, null);
  });

  it("derives heard text from predicted units when predictedText is empty", () => {
    const out = formatTasmeeFlagExplanation({
      ruleClass: "vowel_sub",
      expectedText: "بِسْمِ",
      predictedUnits: [3, 32, 13, 25],
    });
    assert.equal(out.category, "tashkeel");
    assert.equal(out.categoryLabelAr, "تنبيه تشكيل");
    assert.ok(out.comparisonLine?.startsWith("توقعنا: بِسْمِ — سُمع: "));
    assert.equal(out.detailLine, "تفاوت في الحركة أو مقدار المد.");
  });

  it("shows the expected and heard phoneme for a vowel substitution", () => {
    const out = formatTasmeeFlagExplanation({
      ruleClass: "vowel_sub",
      expectedText: "رَ",
      expectedUnits: [11, 31],
      predictedUnits: [11, 33],
    });
    assert.equal(out.category, "tashkeel");
    assert.equal(out.comparisonLine, "المتوقع: رَ · المسموع: رُ");
  });

  it("warns about noise when uncertain or low SNR", () => {
    const uncertain = formatTasmeeFlagExplanation({
      ruleClass: "qalqalah",
      isUncertain: true,
      snrDb: 8.4,
    });
    assert.equal(
      uncertain.noiseWarning,
      "تشويش صوتي مرتفع (٨ dB) — قد يكون التنبيه بسبب الضوضاء.",
    );

    const lowSnrOnly = formatTasmeeFlagExplanation({
      ruleClass: "qalqalah",
      snrDb: 5,
    });
    assert.ok(lowSnrOnly.noiseWarning?.includes("تشويش صوتي مرتفع"));

    const clean = formatTasmeeFlagExplanation({
      ruleClass: "qalqalah",
      snrDb: 20,
    });
    assert.equal(clean.noiseWarning, null);
  });

  it("falls back to peeked explanation when no flag exists", () => {
    const out = formatTasmeeFlagExplanation({
      fullStatus: "peeked",
      expectedText: "ٱهْدِنَا",
    });
    assert.equal(out.category, "hifz");
    assert.equal(out.detailLine, "كُشفت الكلمة كتلميح أثناء التوقف.");
    assert.equal(out.comparisonLine, null);
  });

  it("explains skipped words", () => {
    const out = formatTasmeeFlagExplanation({
      ruleClass: "skipped",
      expectedText: "ٱلصِّرَٰطَ",
    });
    assert.equal(out.category, "hifz");
    assert.equal(out.detailLine, "تم تجاوز هذه الكلمة قبل إتمامها.");
  });
});


describe("experimental tajweed explanations", () => {
  it("explains calibrated madd duration using reference counts", () => {
    const out = formatTasmeeFlagExplanation({
      ruleClass: "madd",
      ruleDetails: {
        expectedCounts: [2],
        observedCount: 4,
        durationRatio: 2.4,
      },
    });
    assert.equal(out.category, "tajweed");
    assert.match(out.detailLine, /المقدار المقاس: ٤ حركات/);
    assert.match(out.detailLine, /المقادير المرجعية المقبولة: ٢/);
    assert.equal(out.comparisonLine, null);
  });

  it("explains the measured gemination-head probability without a categorical ruling", () => {
    const out = formatTasmeeFlagExplanation({
      ruleClass: "gemination",
      ruleDetails: { heldProbability: 0.713 },
    });
    assert.equal(out.category, "tajweed");
    assert.match(out.detailLine, /مؤشر استمرار الشدة: ٧١٪/);
    assert.match(out.detailLine, /ليست حكماً قطعياً/);
    assert.equal(out.comparisonLine, null);
  });

  it("uses persisted measured text when structured details are unavailable", () => {
    const out = formatTasmeeFlagExplanation({
      ruleClass: "madd",
      predictedText: "المقدار المقاس: ٤ حركات؛ المقبول: ٢",
    });
    assert.equal(out.comparisonLine, null);
    assert.equal(out.detailLine, "المقدار المقاس: ٤ حركات؛ المقبول: ٢");
  });

  it("labels qalqalah as experimental with waqf tolerance", () => {
    const out = formatTasmeeFlagExplanation({ ruleClass: "qalqalah" });
    assert.match(out.detailLine, /تجريبية/);
    assert.match(out.detailLine, /الوقف/);
  });
});
