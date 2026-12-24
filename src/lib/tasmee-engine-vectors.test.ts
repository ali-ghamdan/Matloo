import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import type {
  TajweedCalibration,
  TajweedHead,
  TajweedHeads,
} from "@quran-lab/tajweedformer";
import {
  evaluateTakeWithCalibration,
  type CalibrationPreset,
  type TakeEngineTrace,
} from "./tasmee-feedback.ts";
import {
  buildAyahReferenceEntries,
  type TasmeeReferenceSlice,
} from "./tasmee-reference.ts";

interface VectorHead {
  readonly frames: number;
  readonly classes: number;
  readonly float32le_base64: string;
}

interface VectorInput {
  readonly units: readonly number[];
  readonly words: readonly number[];
  readonly lengthening: readonly {
    readonly unit: number;
    readonly class: string;
    readonly scoring: readonly number[];
  }[];
  readonly geminate: readonly number[];
}

interface VectorCase {
  readonly id: string;
  readonly context: string;
  readonly kind: string;
  readonly ayah: readonly [number, number];
  readonly input: VectorInput;
  readonly heads?: Readonly<Record<string, VectorHead>>;
  readonly heads_from?: string | null;
  readonly calibration_changes?: Readonly<Record<string, string | number>>;
  readonly opt_in?: readonly string[];
  readonly path: readonly number[];
  readonly path_word: readonly number[];
  readonly sites: readonly {
    readonly i: number;
    readonly window: readonly number[];
    readonly word: number;
    readonly classes: Readonly<
      Record<
        string,
        {
          readonly alternative: readonly number[];
          readonly llr_log_probs: number;
          readonly llr_inter1: number;
          readonly fused: number;
        }
      >
    >;
    readonly flagged: Readonly<
      Record<
        CalibrationPreset,
        { readonly classes: readonly string[]; readonly site_class: string | null }
      >
    >;
  }[];
  readonly spans: readonly (readonly [number, number, number])[];
  readonly madd: {
    readonly short_vowel_median_frames: number | null;
    readonly items: readonly {
      readonly i: number;
      readonly class: string;
      readonly scoring: readonly number[];
      readonly aared_at_stop: boolean;
      readonly ratio: number | null;
      readonly count: Readonly<Record<"strict" | "balanced", number | null>>;
      readonly flagged: Readonly<Record<"strict" | "balanced", boolean>>;
    }[];
  };
  readonly qalqalah: readonly {
    readonly i: number;
    readonly p_burst: number;
    readonly flagged: Readonly<Record<"strict" | "balanced", boolean>>;
  }[];
  readonly gemination: readonly {
    readonly i: number;
    readonly p_held: number;
    readonly flagged: Readonly<Record<"strict" | "balanced", boolean>>;
  }[];
  readonly must_flag: Readonly<
    Record<CalibrationPreset, readonly (readonly [number, string])[]>
  >;
}

interface VectorFixture {
  readonly model: {
    readonly version: string;
    readonly calibration_sha256: string;
    readonly default_context: string;
  };
  readonly tolerance: {
    readonly llr: number;
    readonly probability: number;
    readonly ratio: number;
    readonly spans: number;
  };
  readonly calibration: string;
  readonly cases: readonly VectorCase[];
}

const fixture = JSON.parse(
  readFileSync(
    new URL("./fixtures/quranlab-engine-vectors-v4.1.5.json", import.meta.url),
    "utf8",
  ),
) as VectorFixture;

function assertNear(
  actual: number | null,
  expected: number | null,
  tolerance: number,
  message: string,
): void {
  assert.equal(actual === null, expected === null, `${message}: null mismatch`);
  if (actual !== null && expected !== null) {
    assert.ok(
      Math.abs(actual - expected) <= tolerance,
      `${message}: expected ${expected}, received ${actual} (±${tolerance})`,
    );
  }
}

function setPath(
  target: Record<string, unknown>,
  path: string,
  value: string | number,
): void {
  const parts = path.split(".");
  let current = target;
  for (const part of parts.slice(0, -1)) {
    const next = current[part];
    if (next === null || typeof next !== "object" || Array.isArray(next)) {
      throw new Error(`Invalid calibration path: ${path}`);
    }
    current = next as Record<string, unknown>;
  }
  current[parts.at(-1)!] = value;
}

function makeVectorCalibration(vectorCase: VectorCase): TajweedCalibration {
  const parsed = JSON.parse(fixture.calibration) as Record<string, unknown>;
  for (const [path, value] of Object.entries(vectorCase.calibration_changes ?? {})) {
    setPath(parsed, path, value);
  }
  const contexts = parsed.contexts as Record<string, Record<string, unknown>>;
  const classes = parsed.classes as string[];
  const presets = parsed.presets as string[];
  return {
    format: String(parsed.format ?? ""),
    sha256: fixture.model.calibration_sha256,
    text: JSON.stringify(parsed),
    json: parsed,
    contexts: Object.keys(contexts),
    classes,
    presets,
    context(name: string) {
      return contexts[name] ?? null;
    },
    threshold(context: string, cls: string, preset: string) {
      const contextData = contexts[context];
      const sites = contextData?.sites as Record<string, unknown> | undefined;
      const site = sites?.[cls] as Record<string, unknown> | undefined;
      const thresholds = site?.thresholds as Record<string, unknown> | undefined;
      const value = thresholds?.[preset];
      return typeof value === "number" ? value : null;
    },
  } as TajweedCalibration;
}

function decodeHead(name: string, head: VectorHead): TajweedHead {
  const bytes = Buffer.from(head.float32le_base64, "base64");
  assert.equal(bytes.byteLength, head.frames * head.classes * 4, `${name} byte length`);
  const values = new Float32Array(head.frames * head.classes);
  for (let i = 0; i < values.length; i += 1) {
    values[i] = bytes.readFloatLE(i * 4);
  }
  const isCtc = name === "log_probs" || name === "inter1_log_probs" || name === "timing_log_probs";
  return {
    name,
    kind: isCtc ? "ctc" : "attribute",
    frameMs: name === "log_probs" || name === "inter1_log_probs" ? 40 : 20,
    frames: head.frames,
    classes: head.classes,
    values,
  } as TajweedHead;
}

function makeHeads(vectorCase: VectorCase, byId: Map<string, VectorCase>): TajweedHeads {
  const source = vectorCase.heads
    ? vectorCase
    : vectorCase.heads_from
      ? byId.get(vectorCase.heads_from)
      : undefined;
  assert.ok(source?.heads, `${vectorCase.id}: missing source heads`);
  const map = Object.fromEntries(
    Object.entries(source.heads).map(([name, head]) => [name, decodeHead(name, head)]),
  );
  return {
    names: Object.keys(map),
    get(name: string) {
      return map[name] ?? null;
    },
    greedy() {
      return [];
    },
    decoded() {
      return {
        text: "",
        tokens: [],
        words: [],
        frames: [],
        settled: 0,
        isFinal: true,
      };
    },
  } as unknown as TajweedHeads;
}

function makeReferenceSlice(vectorCase: VectorCase): TasmeeReferenceSlice {
  const [surah, ayah] = vectorCase.ayah;
  const { units, words } = buildAyahReferenceEntries(
    surah,
    ayah,
    vectorCase.input.units,
    vectorCase.input.words,
    0,
    0,
  );
  const lengthening = new Map(
    vectorCase.input.lengthening.map((entry) => [
      entry.unit,
      { maddClass: entry.class, scoring: entry.scoring },
    ]),
  );
  const geminate = new Set(vectorCase.input.geminate);
  const vectorUnits = units.map((unit, i) => ({
    ...unit,
    isGeminate: geminate.has(i),
    madd: lengthening.get(i),
  }));
  return {
    range: {
      startSurah: surah,
      startAyah: ayah,
      endSurah: surah,
      endAyah: ayah,
    },
    ayahs: [{ surah, ayah }],
    units: vectorUnits,
    words,
  };
}

function compareVectorCase(
  vectorCase: VectorCase,
  heads: TajweedHeads,
): void {
  const result = evaluateTakeWithCalibration(
    heads,
    makeVectorCalibration(vectorCase),
    makeReferenceSlice(vectorCase),
    {
      contextName: vectorCase.context,
      preset: "strict",
      enabledOptInChecks: vectorCase.opt_in ?? [],
      includeEngineTrace: true,
    },
  );
  assert.equal(result.evaluated, true, `${vectorCase.id}: evaluator unavailable`);
  const trace: TakeEngineTrace = result.engineTrace!;
  assert.ok(trace, `${vectorCase.id}: missing engine trace`);

  assert.deepEqual(trace.path, vectorCase.path, `${vectorCase.id}: path`);
  assert.deepEqual(trace.pathWord, vectorCase.path_word, `${vectorCase.id}: path_word`);

  assert.equal(trace.sites.length, vectorCase.sites.length, `${vectorCase.id}: site count`);
  for (let i = 0; i < vectorCase.sites.length; i += 1) {
    const expected: VectorCase["sites"][number] = vectorCase.sites[i];
    const actual: TakeEngineTrace["sites"][number] = trace.sites[i];
    const label = `${vectorCase.id}: site ${expected.i}`;
    assert.equal(actual.i, expected.i, `${label}: index`);
    assert.deepEqual(actual.window, expected.window, `${label}: window`);
    assert.equal(actual.word, expected.word, `${label}: word`);
    assert.deepEqual(
      Object.keys(actual.classes).sort(),
      Object.keys(expected.classes).sort(),
      `${label}: alternative classes`,
    );
    for (const [cls, expectedClass] of Object.entries(expected.classes)) {
      const actualClass = actual.classes[cls];
      assert.ok(actualClass, `${label}: missing ${cls}`);
      assert.deepEqual(actualClass.alternative, expectedClass.alternative, `${label}: ${cls} alternative`);
      assertNear(actualClass.llrLogProbs, expectedClass.llr_log_probs, fixture.tolerance.llr, `${label}: ${cls} log_probs`);
      assertNear(actualClass.llrInter1, expectedClass.llr_inter1, fixture.tolerance.llr, `${label}: ${cls} inter1`);
      assertNear(actualClass.fused, expectedClass.fused, fixture.tolerance.llr, `${label}: ${cls} fused`);
    }
    for (const preset of [
      "strict",
      "balanced",
      "sensitive",
      "very_sensitive",
    ] as const) {
      assert.deepEqual(
        actual.flagged[preset].classes,
        expected.flagged[preset].classes,
        `${label}: ${preset} flagged classes`,
      );
      assert.equal(
        actual.flagged[preset].siteClass,
        expected.flagged[preset].site_class,
        `${label}: ${preset} site class`,
      );
    }
  }

  const actualSpans = trace.spans.map((span) => [
    span.i,
    span.startFrame,
    span.endFrame,
  ]);
  assert.deepEqual(actualSpans, vectorCase.spans, `${vectorCase.id}: spans`);

  assertNear(
    trace.madd.shortVowelMedianFrames,
    vectorCase.madd.short_vowel_median_frames,
    fixture.tolerance.ratio,
    `${vectorCase.id}: madd median`,
  );
  assert.equal(trace.madd.items.length, vectorCase.madd.items.length, `${vectorCase.id}: madd item count`);
  for (let i = 0; i < vectorCase.madd.items.length; i += 1) {
    const expected: VectorCase["madd"]["items"][number] = vectorCase.madd.items[i];
    const actual: TakeEngineTrace["madd"]["items"][number] = trace.madd.items[i];
    const label = `${vectorCase.id}: madd unit ${expected.i}`;
    assert.equal(actual.i, expected.i, `${label}: index`);
    assert.equal(actual.maddClass, expected.class, `${label}: class`);
    assert.deepEqual(actual.scoring, expected.scoring, `${label}: scoring`);
    assert.equal(actual.aaredAtStop, expected.aared_at_stop, `${label}: waqf`);
    assertNear(actual.ratio, expected.ratio, fixture.tolerance.ratio, `${label}: ratio`);
    for (const preset of ["strict", "balanced"] as const) {
      assert.equal(actual.count[preset], expected.count[preset], `${label}: ${preset} count`);
      assert.equal(actual.flagged[preset], expected.flagged[preset], `${label}: ${preset} flagged`);
    }
  }

  assert.equal(trace.qalqalah.length, vectorCase.qalqalah.length, `${vectorCase.id}: qalqalah item count`);
  for (let i = 0; i < vectorCase.qalqalah.length; i += 1) {
    const expected: VectorCase["qalqalah"][number] = vectorCase.qalqalah[i];
    const actual: TakeEngineTrace["qalqalah"][number] = trace.qalqalah[i];
    const label = `${vectorCase.id}: qalqalah unit ${expected.i}`;
    assert.equal(actual.i, expected.i, `${label}: index`);
    assertNear(actual.probability, expected.p_burst, fixture.tolerance.probability, `${label}: probability`);
    for (const preset of ["strict", "balanced"] as const) {
      assert.equal(actual.flagged[preset], expected.flagged[preset], `${label}: ${preset} flag`);
    }
  }

  const actualMaddFlags = result.flags
    .filter((flag) => flag.kind === "madd")
    .map((flag) => flag.ruleDetails?.referenceUnitIndex)
    .sort((a, b) => (a ?? -1) - (b ?? -1));
  const expectedMaddFlags = vectorCase.madd.items
    .filter((item) => item.flagged.strict)
    .map((item) => item.i)
    .sort((a, b) => a - b);
  assert.deepEqual(actualMaddFlags, expectedMaddFlags, `${vectorCase.id}: madd output flags`);

  assert.equal(trace.gemination.length, vectorCase.gemination.length, `${vectorCase.id}: gemination item count`);
  for (let i = 0; i < vectorCase.gemination.length; i += 1) {
    const expected: VectorCase["gemination"][number] = vectorCase.gemination[i];
    const actual: TakeEngineTrace["gemination"][number] = trace.gemination[i];
    const label = `${vectorCase.id}: gemination unit ${expected.i}`;
    assert.equal(actual.i, expected.i, `${label}: index`);
    assertNear(actual.probability, expected.p_held, fixture.tolerance.probability, `${label}: probability`);
    for (const preset of ["strict", "balanced"] as const) {
      assert.equal(actual.flagged[preset], expected.flagged[preset], `${label}: ${preset} flag`);
    }
  }

  const actualGeminationFlags = result.flags
    .filter((flag) => flag.kind === "gemination")
    .map((flag) => flag.ruleDetails?.referenceUnitIndex)
    .sort((a, b) => (a ?? -1) - (b ?? -1));
  const expectedGeminationFlags = vectorCase.gemination
    .filter((item) => item.flagged.strict)
    .map((item) => item.i)
    .sort((a, b) => a - b);
  assert.deepEqual(
    actualGeminationFlags,
    expectedGeminationFlags,
    `${vectorCase.id}: gemination output flags`,
  );

  for (const preset of [
    "strict",
    "balanced",
    "sensitive",
    "very_sensitive",
  ] as const) {
    const actualMustFlag: Array<readonly [number, string]> = trace.sites.flatMap(
      (site) =>
        site.flagged[preset].siteClass
          ? [[site.i, site.flagged[preset].siteClass] as const]
          : [],
    );
    assert.deepEqual(
      actualMustFlag,
      vectorCase.must_flag[preset],
      `${vectorCase.id}: ${preset} must_flag`,
    );
  }
}

test("Quran Lab official engine vectors v4.1.5 match every case with published heads", () => {
  const fixtureSha = createHash("sha256")
    .update(
      readFileSync(
        new URL("./fixtures/quranlab-engine-vectors-v4.1.5.json", import.meta.url),
      ),
    )
    .digest("hex");
  assert.equal(
    fixtureSha,
    "052ca3e1e44a06f57efeebd30c07cfb7d049cb925224223185c79714c0ab72bc",
    "official vector fixture SHA-256",
  );

  const byId = new Map(fixture.cases.map((item) => [item.id, item]));
  const casesWithHeads = fixture.cases.filter(
    (item) => item.heads !== undefined || item.heads_from != null,
  );
  assert.equal(casesWithHeads.length, 29, "published cases with heads");

  for (const vectorCase of casesWithHeads) {
    compareVectorCase(vectorCase, makeHeads(vectorCase, byId));
  }
});
