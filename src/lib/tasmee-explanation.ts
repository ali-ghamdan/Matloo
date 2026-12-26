import { toArabicNumbers } from "./arabic-numbers.ts";
import {
  diffExpectedHeardUnits,
  phonemeIdsToArabic,
} from "./tasmee-phoneme-arabic.ts";

export type TasmeeFlagCategory = "hifz" | "tashkeel" | "tajweed";

const HIFZ_RULE_CLASSES = new Set([
  "word",
  "wrong_word",
  "skipped",
  "skipped_word",
  "order_error",
  "pending",
]);

const HIFZ_EVENT_TYPES = new Set([
  "wrong_word",
  "skipped_word",
  "order_error",
  "wrong_skip",
  "peek",
]);

const TASHKEEL_RULE_CLASSES = new Set([
  "vowel_sub",
  "vowel_del",
  "vowel_ins",
  "short_to_long",
  "long_to_short",
  "tashkeel",
]);

const TAJWEED_RULE_CLASSES = new Set([
  "qalqalah",
  "tafkheem",
  "ghunna",
  "cons_sub",
  "cons_del",
  "face",
  "gem",
  "madd",
  "gemination",
  "tajweed",
]);

export function classifyTasmeeFlag(
  ruleClass?: string,
  eventType?: string,
): TasmeeFlagCategory {
  if (
    (ruleClass !== undefined && HIFZ_RULE_CLASSES.has(ruleClass)) ||
    (eventType !== undefined && HIFZ_EVENT_TYPES.has(eventType))
  ) {
    return "hifz";
  }
  if (
    (ruleClass !== undefined && TASHKEEL_RULE_CLASSES.has(ruleClass)) ||
    eventType === "tashkeel"
  ) {
    return "tashkeel";
  }
  if (
    (ruleClass !== undefined && TAJWEED_RULE_CLASSES.has(ruleClass)) ||
    eventType === "tajweed"
  ) {
    return "tajweed";
  }
  return "tajweed";
}

export interface TasmeeFlagExplanationInput {
  readonly ruleClass?: string;
  readonly eventType?: string;
  readonly expectedText?: string | null;
  readonly predictedText?: string | null;
  readonly predictedUnits?: readonly number[];
  readonly expectedUnits?: readonly number[];
  readonly isUncertain?: boolean;
  readonly snrDb?: number | null;
  readonly fullStatus?: string;
  readonly ruleDetails?: {
    readonly expectedCounts?: readonly number[];
    readonly observedCount?: number;
    readonly durationRatio?: number;
    readonly heldProbability?: number;
  };
}

export interface TasmeeFlagExplanation {
  readonly category: TasmeeFlagCategory;
  readonly categoryLabelAr: string;
  readonly titleAr: string;
  readonly comparisonLine: string | null;
  readonly detailLine: string;
  readonly noiseWarning: string | null;
}

const CATEGORY_LABELS_AR: Record<TasmeeFlagCategory, string> = {
  hifz: "خطأ حفظ",
  tashkeel: "تنبيه تشكيل",
  tajweed: "تنبيه تجويد",
};

const CATEGORY_TITLES_AR: Record<TasmeeFlagCategory, string> = {
  hifz: "اختلاف عن المحفوظ",
  tashkeel: "تفاوت في التشكيل أو المد",
  tajweed: "ملاحظة تجويدية",
};

export function formatTasmeeFlagExplanation(
  input: TasmeeFlagExplanationInput,
): TasmeeFlagExplanation {
  const category: TasmeeFlagCategory =
    input.fullStatus === "peeked" || input.fullStatus === "skipped"
      ? "hifz"
      : classifyTasmeeFlag(input.ruleClass, input.eventType);

  const expected = input.expectedText?.trim() ?? "";
  const heardFromUnits =
    input.predictedUnits && input.predictedUnits.length > 0
      ? phonemeIdsToArabic(input.predictedUnits).trim()
      : "";
  const heard = input.predictedText?.trim() || heardFromUnits;
  const unitPairs =
    input.expectedUnits && input.expectedUnits.length > 0
      ? diffExpectedHeardUnits(input.expectedUnits, input.predictedUnits ?? [])
      : [];
  const comparisonLine =
    input.ruleClass === "madd" || input.ruleClass === "gemination"
      ? null
      : unitPairs.length > 0
        ? unitPairs
            .map((pair) => `المتوقع: ${pair.expected} · المسموع: ${pair.heard}`)
            .join(" | ")
        : expected.length > 0 && heard.length > 0
          ? `توقعنا: ${expected} — سُمع: ${heard}`
          : null;

  let detailLine: string;
  if (input.ruleClass === "skipped" || input.fullStatus === "skipped") {
    detailLine = "تم تجاوز هذه الكلمة قبل إتمامها.";
  } else if (input.fullStatus === "peeked") {
    detailLine = "كُشفت الكلمة كتلميح أثناء التوقف.";
  } else if (input.ruleClass === "madd") {
    const observed = input.ruleDetails?.observedCount;
    const expectedCounts = input.ruleDetails?.expectedCounts ?? [];
    detailLine =
      observed !== undefined && expectedCounts.length > 0
        ? `المقدار المقاس: ${toArabicNumbers(observed)} حركات؛ والمقادير المرجعية المقبولة: ${expectedCounts.map((count) => toArabicNumbers(count)).join(" أو ")}. مؤشر تجريبي للمراجعة.`
        : input.predictedText ?? "مؤشر تجريبي لمقدار المد، ويحتاج إلى مراجعة.";
  } else if (input.ruleClass === "gemination") {
    const probability = input.ruleDetails?.heldProbability;
    detailLine =
      probability !== undefined
        ? `مؤشر استمرار الشدة: ${toArabicNumbers(Math.round(probability * 100))}٪. قراءة تجريبية للمراجعة وليست حكماً قطعياً.`
        : input.predictedText ?? "مؤشر تجريبي على استمرار الشدة، ويحتاج إلى مراجعة.";
  } else if (input.ruleClass === "qalqalah") {
    detailLine =
      "ملاحظة تجريبية على القلقلة، مع تسامح في مواضع الوقف؛ راجعها يدوياً.";
  } else if (category === "tashkeel") {
    detailLine = "تفاوت في الحركة أو مقدار المد.";
  } else if (category === "tajweed") {
    detailLine = "ملاحظة في نطق الحرف أو الحكم التجويدي.";
  } else {
    detailLine = "اختلاف في تلاوة الكلمة عن المحفوظ.";
  }

  const snrDb = input.snrDb ?? undefined;
  const noiseWarning =
    input.isUncertain === true || (snrDb !== undefined && snrDb < 12)
      ? `تشويش صوتي مرتفع${snrDb !== undefined ? ` (${toArabicNumbers(Math.round(snrDb))} dB)` : ""} — قد يكون التنبيه بسبب الضوضاء.`
      : null;

  return {
    category,
    categoryLabelAr: CATEGORY_LABELS_AR[category],
    titleAr: CATEGORY_TITLES_AR[category],
    comparisonLine,
    detailLine,
    noiseWarning,
  };
}
