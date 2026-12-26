import assert from "node:assert/strict";
import test from "node:test";
import { formatCopiedAyahsText } from "./ayah-copy.ts";
import type {
  TajweedCalibration,
  TajweedChunk,
  TajweedHead,
  TajweedHeads,
} from "@quran-lab/tajweedformer";
import {
  CtcSpliceScorer,
  alignTimingViterbi,
  ctcForwardLogLikelihood,
  prepareInter1LogProbs,
  toDoubleMatrix,
} from "./tasmee-ctc.ts";
import {
  ALL_SITE_ERROR_CLASSES,
  ALL_TAJWEED_HEADS,
  CORE_TAJWEED_HEADS,
  TasmeeStreamTracker,
  buildWordCutWindow,
  evaluateSnrWindowMap,
  evaluateTakeWithCalibration,
  generateWindowAlternatives,
  inspectCalibrationContext,
  resolveAppOptInChecks,
  resolveRequestedHeads,
} from "./tasmee-feedback.ts";
import type { WindowSnrSummary } from "./tasmee-vad.ts";
import {
  buildAyahReferenceEntries,
  sliceReferenceByWordRange,
  type TasmeeReferenceSlice,
} from "./tasmee-reference.ts";
import {
  highlightUthmanicWordLetters,
  phonemeIdsToArabic,
  splitArabicGraphemes,
  computeLetterHighlightRanges,
  tokenIndexToCharRange,
} from "./tasmee-phoneme-arabic.ts";

function makeUniformLogProbs(
  frames: number,
  classes: number,
  peaks: Array<{ frame: number; tokenId: number; boost?: number }>,
): Float32Array {
  const arr = new Float32Array(frames * classes);
  for (let t = 0; t < frames; t += 1) {
    const logits = new Float64Array(classes);
    logits.fill(-4.0);
    logits[0] = -1.0;
    for (const p of peaks) {
      if (p.frame === t) {
        logits[p.tokenId] = p.boost ?? 5.0;
      }
    }
    let maxVal = -Infinity;
    for (let c = 0; c < classes; c += 1) {
      if (logits[c] > maxVal) maxVal = logits[c];
    }
    let sumExp = 0;
    for (let c = 0; c < classes; c += 1) {
      sumExp += Math.exp(logits[c] - maxVal);
    }
    const logZ = maxVal + Math.log(sumExp);
    for (let c = 0; c < classes; c += 1) {
      arr[t * classes + c] = logits[c] - logZ;
    }
  }
  return arr;
}

function makeMockHeads(map: Record<string, TajweedHead>): TajweedHeads {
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

function makeMockCalibration(
  contextJson: Record<string, unknown>,
  thresholds: Record<string, number>,
): TajweedCalibration {
  return {
    format: "4.0",
    sha256: "test-sha",
    text: JSON.stringify(contextJson),
    json: contextJson,
    contexts: ["c16_l64"],
    classes: [
      "cons_sub",
      "cons_del",
      "vowel_sub",
      "short_to_long",
      "long_to_short",
      "vowel_del",
      "vowel_ins",
    ],
    presets: ["strict", "balanced", "sensitive", "very_sensitive"],
    context(name: string) {
      return name === "c16_l64" ? contextJson : null;
    },
    threshold(context: string, cls: string, preset: string) {
      if (context !== "c16_l64") return null;
      return thresholds[`${cls}:${preset}`] ?? null;
    },
  };
}

test("prepareInter1LogProbs folds word bar (1) into blank (0) and masks word bar", () => {
  const classes = 38;
  const raw = new Float32Array(classes);
  raw.fill(-10);
  raw[0] = Math.log(0.25);
  raw[1] = Math.log(0.5);

  const prepared = prepareInter1LogProbs(raw, 1, classes);
  assert.ok(Math.abs(Math.exp(prepared.values[0]) - 0.75) < 1e-6);
  assert.equal(prepared.values[1], -Infinity);
});

test("CtcSpliceScorer matches full ctcForwardLogLikelihood across substitutions, deletions, and insertions", () => {
  const classes = 38;
  const frames = 16;
  const refSeq = [3, 31, 5, 32, 8];
  const raw = makeUniformLogProbs(frames, classes, [
    { frame: 2, tokenId: 3 },
    { frame: 4, tokenId: 31 },
    { frame: 7, tokenId: 5 },
    { frame: 10, tokenId: 32 },
    { frame: 13, tokenId: 8 },
  ]);
  const matrix = toDoubleMatrix(raw, frames, classes);
  const scorer = new CtcSpliceScorer(matrix, refSeq);

  const fullRef = ctcForwardLogLikelihood(matrix, refSeq);
  assert.ok(Math.abs(scorer.referenceLogLikelihood - fullRef) < 1e-9);

  const cases: Array<{
    start: number;
    end: number;
    replacement: number[];
  }> = [
    { start: 0, end: 2, replacement: [4, 31] },
    { start: 0, end: 2, replacement: [3] },
    { start: 2, end: 4, replacement: [5, 35] },
    { start: 2, end: 4, replacement: [] },
    { start: 4, end: 5, replacement: [8, 31] },
    { start: 4, end: 5, replacement: [] },
  ];

  for (const c of cases) {
    const spliced = scorer.scoreAlternative(c.start, c.end, c.replacement);
    const fullSeq = refSeq
      .slice(0, c.start)
      .concat(c.replacement, refSeq.slice(c.end));
    const exact = ctcForwardLogLikelihood(matrix, fullSeq);
    assert.ok(
      Math.abs(spliced - exact) < 1e-9,
      `Mismatch for [${c.start},${c.end}) -> [${c.replacement.join(",")}]: spliced=${spliced}, exact=${exact}`,
    );
  }
});

test("generateWindowAlternatives follows canonical order and error classification", () => {
  const alts = generateWindowAlternatives([3, 31]);
  assert.deepEqual(alts[0], { replacement: [2, 31], errorClass: "cons_sub" });
  const shortToLong = alts.find(
    (a) => a.replacement.length === 2 && a.replacement[0] === 3 && a.replacement[1] === 34,
  );
  assert.equal(shortToLong?.errorClass, "short_to_long");
  const noVowelAlts = generateWindowAlternatives([3]);
  const insAlts = noVowelAlts.filter((a) => a.errorClass === "vowel_ins");
  assert.equal(insAlts.length, 6);
});

test("evaluateTakeWithCalibration flags substituted consonant and respects strict > threshold", () => {
  const classes = 38;
  const frames = 12;
  const { units, words } = buildAyahReferenceEntries(
    1,
    1,
    [3, 31, 1, 5, 32],
    [0, 0, 0, 1, 1],
    0,
    0,
  );
  const slice: TasmeeReferenceSlice = {
    range: { startSurah: 1, startAyah: 1, endSurah: 1, endAyah: 1 },
    ayahs: [{ surah: 1, ayah: 1 }],
    units,
    words,
  };

  const peaks = [
    { frame: 2, tokenId: 4, boost: 7.0 },
    { frame: 4, tokenId: 31, boost: 7.0 },
    { frame: 7, tokenId: 5, boost: 7.0 },
    { frame: 9, tokenId: 32, boost: 7.0 },
  ];
  const logProbs = makeUniformLogProbs(frames, classes, peaks);
  const inter1 = makeUniformLogProbs(frames, classes, peaks);

  const heads = makeMockHeads({
    log_probs: {
      name: "log_probs",
      kind: "ctc",
      frameMs: 40,
      frames,
      classes,
      values: logProbs,
    },
    inter1_log_probs: {
      name: "inter1_log_probs",
      kind: "ctc",
      frameMs: 40,
      frames,
      classes,
      values: inter1,
    },
  });

  const calibration = makeMockCalibration(
    {
      fusion: { a: { default: 0.6 }, clip: [-30, 30] },
      sites: {
        cons_sub: { status: "validated" },
        vowel_sub: { status: "validated" },
        short_to_long: { status: "off" },
      },
    },
    { "cons_sub:strict": 1.0, "vowel_sub:strict": 1.0 },
  );

  const result = evaluateTakeWithCalibration(heads, calibration, slice, {
    contextName: "c16_l64",
    preset: "strict",
  });

  assert.equal(result.evaluated, true);
  assert.equal(result.flags.length, 1);
  assert.equal(result.flags[0].wordKey, "1:1:1");
  assert.equal(result.flags[0].ruleClass, "cons_sub");
  assert.deepEqual(result.flags[0].predictedUnits, [4, 31]);
});

test("alignTimingViterbi produces monotonic non-empty spans for reference units", () => {
  const classes = 38;
  const frames = 10;
  const raw = makeUniformLogProbs(frames, classes, [
    { frame: 1, tokenId: 3, boost: 6 },
    { frame: 2, tokenId: 3, boost: 6 },
    { frame: 4, tokenId: 31, boost: 6 },
    { frame: 7, tokenId: 6, boost: 6 },
  ]);
  const spans = alignTimingViterbi(
    toDoubleMatrix(raw, frames, classes),
    [3, 31, 6],
    [0, 0, 1],
  );
  assert.equal(spans.length, 3);
  assert.ok(spans[0].length > 0);
  assert.ok(spans[1].startFrame >= spans[0].endFrame);
  assert.ok(spans[2].startFrame >= spans[1].endFrame);
});

test("TasmeeStreamTracker advances smoothly on continuous phoneme stream without word bars", () => {
  const { units, words } = buildAyahReferenceEntries(
    1,
    1,
    [3, 31, 1, 5, 32, 1, 7, 31, 1, 9, 33],
    [0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3],
    0,
    0,
  );
  const slice: TasmeeReferenceSlice = {
    range: { startSurah: 1, startAyah: 1, endSurah: 1, endAyah: 1 },
    ayahs: [{ surah: 1, ayah: 1 }],
    units,
    words,
  };

  const tracker = new TasmeeStreamTracker(slice);
  tracker.beginTake();

  const mkTokenChunk = (
    speech: boolean,
    tokenIds: number[],
    isFinal = false,
  ): TajweedChunk =>
    ({
      index: 0,
      startMs: 0,
      endMs: 320,
      firstFrame: 0,
      backend: { kind: "cpu", name: "cpu", stage: "cpu", reason: null },
      speech,
      heads: makeMockHeads({}),
      decoded: {
        text: "",
        tokens: tokenIds.map((id) => ({
          id,
          name: String(id),
          firstMs: 0,
          peakMs: 0,
          lastMs: 0,
          confidence: 0.9,
        })),
        frames: [],
        settled: tokenIds.length,
        isFinal,
        words:
          tokenIds.length > 0
            ? [
                {
                  index: 0,
                  text: "",
                  firstMs: 0,
                  lastMs: 320,
                  confidence: 0.9,
                  tokens: tokenIds.map((id) => ({
                    id,
                    name: String(id),
                    firstMs: 0,
                    peakMs: 0,
                    lastMs: 0,
                    confidence: 0.9,
                  })),
                },
              ]
            : [],
      },
    }) as unknown as TajweedChunk;

  // Silence / empty
  let snap = tracker.pushChunk(mkTokenChunk(false, []));
  assert.equal(snap.cursorWordIndex, 0);
  assert.equal(snap.pendingWarningWordKey, null);

  // Leading noise phonemes should not advance cursor
  snap = tracker.pushChunk(mkTokenChunk(true, [22, 23]));
  assert.equal(snap.cursorWordIndex, 0);

  // First 2 words streamed continuously without any word bars
  snap = tracker.pushChunk(mkTokenChunk(true, [3, 31, 5, 32]));
  assert.equal(snap.cursorWordIndex, 2);
  assert.deepEqual(snap.revealedWordKeys, ["1:1:1", "1:1:2"]);
  assert.equal(snap.pendingWarningWordKey, null);

  // Minor vowel-length mismatch (short 31 -> long 34) on word 3 still tracks
  snap = tracker.pushChunk(mkTokenChunk(true, [3, 31, 5, 32, 7, 34, 9, 33], true));
  assert.equal(snap.cursorWordIndex, 4);
  assert.equal(snap.isComplete, true);
  assert.equal(snap.pendingWarningWordKey, null);
  assert.deepEqual(tracker.getTakeWordRange(), {
    startWordIndex: 0,
    endWordIndex: 4,
  });
});

test("TasmeeStreamTracker.beginTake resets decoded offset while preserving cursor across resumed takes", () => {
  const { units, words } = buildAyahReferenceEntries(
    1,
    1,
    [3, 31, 1, 5, 32],
    [0, 0, 0, 1, 1],
    0,
    0,
  );
  const slice: TasmeeReferenceSlice = {
    range: { startSurah: 1, startAyah: 1, endSurah: 1, endAyah: 1 },
    ayahs: [{ surah: 1, ayah: 1 }],
    units,
    words,
  };

  const tracker = new TasmeeStreamTracker(slice, { holdOnMistake: false });

  const mkFinalChunk = (wordTokenLists: number[][]): TajweedChunk =>
    ({
      index: 0,
      startMs: 0,
      endMs: 320,
      firstFrame: 0,
      backend: { kind: "cpu", name: "cpu", stage: "cpu", reason: null },
      speech: true,
      heads: makeMockHeads({}),
      decoded: {
        text: "",
        tokens: [],
        frames: [],
        settled: 0,
        isFinal: true,
        words: wordTokenLists.map((ids, idx) => ({
          index: idx,
          text: "",
          firstMs: idx * 320,
          lastMs: (idx + 1) * 320,
          confidence: 0.9,
          tokens: ids.map((id) => ({
            id,
            name: String(id),
            firstMs: 0,
            peakMs: 0,
            lastMs: 0,
            confidence: 0.9,
          })),
        })),
      },
    }) as unknown as TajweedChunk;

  let snap = tracker.pushChunk(mkFinalChunk([[3, 31]]));
  assert.equal(snap.cursorWordIndex, 1);
  assert.deepEqual(snap.revealedWordKeys, ["1:1:1"]);

  tracker.beginTake();
  snap = tracker.pushChunk(mkFinalChunk([[5, 32]]));
  assert.equal(snap.cursorWordIndex, 2);
  assert.equal(snap.isComplete, true);
  assert.deepEqual(snap.revealedWordKeys, ["1:1:1", "1:1:2"]);
});

test("sliceReferenceByWordRange re-indexes units and words while preserving canonical keys", () => {
  const { units, words } = buildAyahReferenceEntries(
    1,
    1,
    [3, 31, 1, 5, 32, 1, 7, 31],
    [0, 0, 0, 1, 1, 1, 2, 2],
    0,
    0,
  );
  const fullSlice: TasmeeReferenceSlice = {
    range: { startSurah: 1, startAyah: 1, endSurah: 1, endAyah: 1 },
    ayahs: [{ surah: 1, ayah: 1 }],
    units,
    words,
  };

  const sub = sliceReferenceByWordRange(fullSlice, 1, 3);
  assert.equal(sub.words.length, 2);
  assert.equal(sub.words[0].wordKey, "1:1:2");
  assert.equal(sub.words[0].rangeWordIndex, 0);
  assert.equal(sub.words[0].unitStart, 0);
  assert.equal(sub.words[0].unitEnd, 2);
  assert.equal(sub.words[1].wordKey, "1:1:3");
  assert.equal(sub.words[1].rangeWordIndex, 1);
  assert.equal(sub.words[1].unitStart, 2);
  assert.equal(sub.words[1].unitEnd, 4);
  assert.equal(sub.units.length, 4);
  assert.equal(sub.units[0].rangeWordIndex, 0);
  assert.equal(sub.units[2].rangeWordIndex, 1);
});

test("inspectCalibrationContext detects unverified-only calibration and opt-in enables evaluation", () => {
  const unverifiedCal = makeMockCalibration(
    {
      fusion: { a: { default: 0.6 }, clip: [-30, 30] },
      sites: {
        cons_sub: { status: "unverified" },
        vowel_sub: { status: "unverified" },
      },
      qalqalah: { status: "unverified" },
    },
    { "cons_sub:balanced": 1.0, "vowel_sub:balanced": 1.0 },
  );

  const summary = inspectCalibrationContext(unverifiedCal, "c16_l64");
  assert.equal(summary.hasCalibration, true);
  assert.equal(summary.hasValidatedSites, false);
  assert.deepEqual(summary.unverifiedSiteClasses, ["cons_sub", "vowel_sub"]);
  assert.equal(summary.qalqalahStatus, "unverified");

  const { units, words } = buildAyahReferenceEntries(
    1,
    1,
    [3, 31],
    [0, 0],
    0,
    0,
  );
  const slice: TasmeeReferenceSlice = {
    range: { startSurah: 1, startAyah: 1, endSurah: 1, endAyah: 1 },
    ayahs: [{ surah: 1, ayah: 1 }],
    units,
    words,
  };
  const classes = 38;
  const frames = 6;
  const logProbs = makeUniformLogProbs(frames, classes, [
    { frame: 1, tokenId: 4, boost: 8 },
    { frame: 4, tokenId: 31, boost: 8 },
  ]);
  const heads = makeMockHeads({
    log_probs: {
      name: "log_probs",
      kind: "ctc",
      frameMs: 40,
      frames,
      classes,
      values: logProbs,
    },
    inter1_log_probs: {
      name: "inter1_log_probs",
      kind: "ctc",
      frameMs: 40,
      frames,
      classes,
      values: logProbs,
    },
  });

  const withoutOptIn = evaluateTakeWithCalibration(heads, unverifiedCal, slice, {
    contextName: "c16_l64",
    preset: "balanced",
    enabledOptInChecks: [],
  });
  assert.equal(withoutOptIn.flags.length, 0);

  const withOptIn = evaluateTakeWithCalibration(heads, unverifiedCal, slice, {
    contextName: "c16_l64",
    preset: "balanced",
    enabledOptInChecks: ["cons_sub"],
  });
  assert.equal(withOptIn.flags.length, 1);
  assert.equal(withOptIn.flags[0].status, "unverified");
  assert.equal(withOptIn.flags[0].ruleClass, "cons_sub");
});

test("phonemeIdsToArabic converts phoneme IDs into clean Arabic script without Latin vowels", () => {
  assert.equal(phonemeIdsToArabic([2, 34, 25, 35, 26]), "آمِين");
  assert.equal(phonemeIdsToArabic([3, 32, 13, 25]), "بِسم");
});

test("tokenIndexToCharRange maps token indices to code-point ranges in the QPC word", () => {
  const qpc = "بِسْمِ";
  const tokens = [3, 32, 13, 25];
  const cpLen = Array.from(qpc).length;

  // First token maps to the first cluster.
  const first = tokenIndexToCharRange(qpc, tokens, 0);
  assert.ok(first);
  assert.equal(first.from, 0);
  assert.deepEqual(first, { from: 0, to: 1 });

  // Middle token (index 2, second consonant) maps to the second cluster, in bounds.
  const middle = tokenIndexToCharRange(qpc, tokens, 2);
  assert.ok(middle);
  assert.ok(middle.from >= 0 && middle.from <= middle.to && middle.to < cpLen);
  assert.deepEqual(middle, { from: 2, to: 3 });

  // Out-of-range indices return null.
  assert.equal(tokenIndexToCharRange(qpc, tokens, -1), null);
  assert.equal(tokenIndexToCharRange(qpc, tokens, tokens.length), null);

  // Empty QPC word returns null.
  assert.equal(tokenIndexToCharRange("", tokens, 0), null);
});

test("TasmeeStreamTracker follows position without emitting pronunciation judgements", () => {
  const { units, words } = buildAyahReferenceEntries(
    1,
    1,
    [3, 31, 1, 5, 34, 1, 7, 31, 1, 9, 33],
    [0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3],
    0,
    0,
  );
  const slice: TasmeeReferenceSlice = {
    range: { startSurah: 1, startAyah: 1, endSurah: 1, endAyah: 1 },
    ayahs: [{ surah: 1, ayah: 1 }],
    units,
    words,
  };

  const tracker = new TasmeeStreamTracker(slice);
  tracker.beginTake();

  const mkTokenChunk = (
    speech: boolean,
    tokenIds: number[],
    isFinal = false,
  ): TajweedChunk =>
    ({
      index: 0,
      startMs: 0,
      endMs: 320,
      firstFrame: 0,
      backend: { kind: "cpu", name: "cpu", stage: "cpu", reason: null },
      speech,
      heads: makeMockHeads({}),
      decoded: {
        text: "",
        tokens: tokenIds.map((id, idx) => ({
          id,
          name: String(id),
          firstMs: idx * 50,
          peakMs: idx * 50 + 20,
          lastMs: idx * 50 + 40,
          confidence: 0.9,
        })),
        frames: [],
        settled: tokenIds.length,
        isFinal,
        words: [],
      },
    }) as unknown as TajweedChunk;

  // Case 1: Correct word 1
  let snap = tracker.pushChunk(mkTokenChunk(true, [3, 31]));
  assert.equal(snap.cursorWordIndex, 1);
  assert.equal(snap.wordStatuses["1:1:1"], "located");
  assert.equal(snap.lastEvent?.kind, "position_matched");

  // Case 2: Warning on word 2 (consonant 5 matches, long vowel 34 -> short vowel 31)
  snap = tracker.pushChunk(mkTokenChunk(true, [3, 31, 5, 31, 1]));
  assert.equal(snap.cursorWordIndex, 2);
  assert.equal(snap.wordStatuses["1:1:2"], "located");
  assert.equal(snap.lastEvent?.kind, "position_matched");

  // Case 3: Wrong word 3 — 2 failed attempts stay stuck on cursor 2
  snap = tracker.pushChunk(mkTokenChunk(true, [3, 31, 5, 31, 1, 20, 32, 1]));
  assert.equal(snap.cursorWordIndex, 2);
  assert.equal(snap.attemptsOnCurrentWord, 1);
  assert.equal(snap.lastEvent?.kind, "alignment_wait");

  snap = tracker.pushChunk(
    mkTokenChunk(true, [3, 31, 5, 31, 1, 20, 32, 1, 21, 33, 1]),
  );
  assert.equal(snap.cursorWordIndex, 2);
  assert.equal(snap.attemptsOnCurrentWord, 2);
  assert.equal(snap.lastEvent?.kind, "alignment_wait");

  // After three alignment attempts, the cursor advances without a judgement
  snap = tracker.pushChunk(
    mkTokenChunk(true, [3, 31, 5, 31, 1, 20, 32, 1, 21, 33, 1, 22, 31, 1]),
  );
  assert.equal(snap.cursorWordIndex, 3);
  assert.equal(snap.attemptsOnCurrentWord, 0);
  assert.equal(snap.wordStatuses["1:1:3"], undefined);
  assert.equal(snap.lastEvent?.kind, "position_advanced");
});

function buildTestSlice(wordTokenLists: number[][]): TasmeeReferenceSlice {
  const rawUnits: number[] = [];
  const rawWords: number[] = [];
  for (let w = 0; w < wordTokenLists.length; w += 1) {
    if (w > 0) {
      rawUnits.push(1);
      rawWords.push(w - 1);
    }
    for (const id of wordTokenLists[w]) {
      rawUnits.push(id);
      rawWords.push(w);
    }
  }
  const { units, words } = buildAyahReferenceEntries(
    1,
    1,
    rawUnits,
    rawWords,
    0,
    0,
  );
  return {
    range: { startSurah: 1, startAyah: 1, endSurah: 1, endAyah: 1 },
    ayahs: [{ surah: 1, ayah: 1 }],
    units,
    words,
  };
}

test("TasmeeStreamTracker ignores unsettled tentative tokens until settled or final", () => {
  const tracker = new TasmeeStreamTracker(
    buildTestSlice([
      [3, 31],
      [4, 32],
    ]),
  );

  const chunk = {
    heads: makeMockHeads({}),
    decoded: {
      text: "",
      tokens: [
        { id: 20, name: "20", firstMs: 0, peakMs: 40, lastMs: 80, confidence: 0.95 },
        { id: 32, name: "32", firstMs: 80, peakMs: 120, lastMs: 160, confidence: 0.95 },
        { id: 1, name: "1", firstMs: 160, peakMs: 180, lastMs: 200, confidence: 0.95 },
      ],
      words: [],
      frames: [],
      settled: 0,
      isFinal: false,
    },
  } as unknown as TajweedChunk;

  const snap = tracker.pushChunk(chunk);
  assert.equal(snap.cursorWordIndex, 0);
  assert.equal(snap.attemptsOnCurrentWord, 0);
  assert.equal(snap.lastEvent, null);
  assert.deepEqual(snap.trailingHeardPhonemes, [20, 32]);
});

test("TasmeeStreamTracker resets attemptsOnCurrentWord to 0 per word after retry recovery", () => {
  const tracker = new TasmeeStreamTracker(
    buildTestSlice([
      [3, 31],
      [4, 32],
    ]),
  );

  const mkFinalChunk = (ids: number[]): TajweedChunk =>
    ({
      heads: makeMockHeads({}),
    decoded: {
      text: "",
      tokens: ids.map((id, idx) => ({
        id,
        name: String(id),
        firstMs: idx * 50,
        peakMs: idx * 50 + 25,
        lastMs: (idx + 1) * 50,
        confidence: 0.95,
      })),
      words: [],
      frames: [],
      settled: ids.length,
      isFinal: true,
    },
  }) as unknown as TajweedChunk;

  // Fail word 1 twice
  let snap = tracker.pushChunk(mkFinalChunk([20, 32, 1]));
  assert.equal(snap.attemptsOnCurrentWord, 1);
  snap = tracker.pushChunk(mkFinalChunk([20, 32, 1, 21, 33, 1]));
  assert.equal(snap.attemptsOnCurrentWord, 2);

  // Recite word 1 correctly -> resets attemptsOnCurrentWord to 0 and marks correct
  snap = tracker.pushChunk(
    mkFinalChunk([20, 32, 1, 21, 33, 1, 3, 31, 1]),
  );
  assert.equal(snap.cursorWordIndex, 1);
  assert.equal(snap.attemptsOnCurrentWord, 0);
  assert.equal(snap.wordStatuses["1:1:1"], "located");

  // Word 2 gets its own full 3 attempts
  snap = tracker.pushChunk(
    mkFinalChunk([20, 32, 1, 21, 33, 1, 3, 31, 1, 22, 33, 1]),
  );
  assert.equal(snap.cursorWordIndex, 1);
  assert.equal(snap.attemptsOnCurrentWord, 1);
});

test("TasmeeStreamTracker ignores repeated previous word without penalty", () => {
  const tracker = new TasmeeStreamTracker(
    buildTestSlice([
      [3, 31],
      [4, 32],
    ]),
  );

  const mkFinalChunk = (ids: number[]): TajweedChunk =>
    ({
      heads: makeMockHeads({}),
    decoded: {
      text: "",
      tokens: ids.map((id, idx) => ({
        id,
        name: String(id),
        firstMs: idx * 50,
        peakMs: idx * 50 + 25,
        lastMs: (idx + 1) * 50,
        confidence: 0.95,
      })),
      words: [],
      frames: [],
      settled: ids.length,
      isFinal: true,
    },
  }) as unknown as TajweedChunk;

  // Recite word 1, then repeat word 1, then recite word 2
  const snap = tracker.pushChunk(
    mkFinalChunk([3, 31, 1, 3, 31, 1, 4, 32, 1]),
  );
  assert.equal(snap.cursorWordIndex, 2);
  assert.equal(snap.attemptsOnCurrentWord, 0);
  assert.equal(snap.wordStatuses["1:1:1"], "located");
  assert.equal(snap.wordStatuses["1:1:2"], "located");
});

test("highlightUthmanicWordLetters highlights differing grapheme cluster without detaching diacritics", () => {
  const clusters = splitArabicGraphemes("بِسْمِ");
  assert.deepEqual(clusters, ["بِ", "سْ", "مِ"]);

  const segments = highlightUthmanicWordLetters(
    "بِسْمِ",
    [3, 32, 13, 25, 32],
    [3, 32, 14, 25, 32],
    "red",
  );
  assert.deepEqual(segments, [
    { text: "بِ", status: "normal" },
    { text: "سْ", status: "error" },
    { text: "مِ", status: "normal" },
  ]);
});

test("formatCopiedAyahsText formats single and multi-verse ranges with Arabic-Indic numerals", () => {
  const single = formatCopiedAyahsText([
    { surah: 1, ayah: 1, text: "بِسْمِ ٱللَّهِ ٱلرَّحْمَـٰنِ ٱلرَّحِيمِ" },
  ]);
  assert.equal(
    single,
    "﴿بِسْمِ ٱللَّهِ ٱلرَّحْمَـٰنِ ٱلرَّحِيمِ ۝١﴾ [الفَاتِحة: ١]",
  );

  const multi = formatCopiedAyahsText([
    { surah: 1, ayah: 1, text: "بِسْمِ ٱللَّهِ" },
    { surah: 1, ayah: 2, text: "ٱلْحَمْدُ لِلَّهِ" },
  ]);
  assert.equal(
    multi,
    "﴿بِسْمِ ٱللَّهِ ۝١ ٱلْحَمْدُ لِلَّهِ ۝٢﴾ [الفَاتِحة: ١-٢]",
  );
});

test("TasmeeStreamTracker records per-word startMs and endMs from TajweedToken spans", () => {
  const slice = {
    units: [3, 31, 4, 32],
    words: [
      {
        wordKey: "1:1:1",
        surah: 1,
        ayah: 1,
        wordNumber: 1,
        rangeWordIndex: 0,
        unitStart: 0,
        unitEnd: 2,
        tokenIds: [3, 31],
      },
      {
        wordKey: "1:1:2",
        surah: 1,
        ayah: 1,
        wordNumber: 2,
        rangeWordIndex: 1,
        unitStart: 2,
        unitEnd: 4,
        tokenIds: [4, 32],
      },
    ],
  } as unknown as TasmeeReferenceSlice;
  const tracker = new TasmeeStreamTracker(slice);
  tracker.beginTake(100);
  const ids = [3, 31, 1, 4, 32, 1];
  const chunk = {
    decoded: {
      text: "",
      tokens: ids.map((id, idx) => ({
        id,
        name: String(id),
        firstMs: idx * 50,
        peakMs: idx * 50 + 25,
        lastMs: (idx + 1) * 50,
        confidence: 0.95,
      })),
      words: [],
      frames: [],
      settled: ids.length,
      isFinal: true,
    },
  } as unknown as TajweedChunk;
  const snap = tracker.pushChunk(chunk);
  assert.ok(snap.wordTimings["1:1:1"]);
  assert.ok(snap.wordTimings["1:1:2"]);
  assert.equal(snap.wordTimings["1:1:1"].startMs >= 100, true);
  assert.equal(
    snap.wordTimings["1:1:1"].endMs <= snap.wordTimings["1:1:2"].startMs,
    true,
  );
  assert.equal(
    snap.wordTimings["1:1:1"].cutStartMs,
    Math.max(0, snap.wordTimings["1:1:1"].startMs - 120),
  );
  assert.equal(
    snap.wordTimings["1:1:1"].cutEndMs,
    snap.wordTimings["1:1:1"].endMs + 220,
  );
});

test("buildWordCutWindow adds replay margins and clamps to optional max", () => {
  assert.deepEqual(buildWordCutWindow(500, 1000), {
    cutStartMs: 380,
    cutEndMs: 1220,
  });
  assert.deepEqual(buildWordCutWindow(50, 1000, 1100), {
    cutStartMs: 0,
    cutEndMs: 1100,
  });
  assert.deepEqual(buildWordCutWindow(500, 1000, Number.NaN), {
    cutStartMs: 380,
    cutEndMs: 1220,
  });
});

test("computeLetterHighlightRanges returns valid non-overlapping code-point ranges", () => {
  const word = "بِسْمِ";
  const maxCp = Array.from(word).length - 1;
  const ranges = computeLetterHighlightRanges(
    word,
    [3, 32, 13, 25, 32],
    [3, 32, 14, 25, 32],
    "red",
  );
  assert.ok(ranges.length >= 1);
  for (let i = 0; i < ranges.length; i += 1) {
    const r = ranges[i];
    assert.ok(r.from >= 0 && r.to <= maxCp && r.from <= r.to);
    assert.equal(r.status, "error");
    if (i > 0) {
      assert.ok(r.from > ranges[i - 1].to);
    }
  }

  const siteRanges = computeLetterHighlightRanges(
    word,
    [3, 32, 13, 25, 32],
    [],
    "amber",
    1,
  );
  assert.ok(siteRanges.length >= 1);
  assert.equal(siteRanges[0].status, "warning");
});

test("evaluateTakeWithCalibration tags cons_sub flag with SNR uncertainty from timing alignment", () => {
  const classes = 38;
  const frames = 12;
  const { units, words } = buildAyahReferenceEntries(
    1,
    1,
    [3, 31, 1, 5, 32],
    [0, 0, 0, 1, 1],
    0,
    0,
  );
  const slice: TasmeeReferenceSlice = {
    range: { startSurah: 1, startAyah: 1, endSurah: 1, endAyah: 1 },
    ayahs: [{ surah: 1, ayah: 1 }],
    units,
    words,
  };

  const peaks = [
    { frame: 2, tokenId: 4, boost: 7.0 },
    { frame: 4, tokenId: 31, boost: 7.0 },
    { frame: 7, tokenId: 5, boost: 7.0 },
    { frame: 9, tokenId: 32, boost: 7.0 },
  ];
  const logProbs = makeUniformLogProbs(frames, classes, peaks);
  const timingProbs = makeUniformLogProbs(frames, classes, [
    { frame: 1, tokenId: 3, boost: 6 },
    { frame: 3, tokenId: 31, boost: 6 },
    { frame: 5, tokenId: 5, boost: 6 },
    { frame: 7, tokenId: 32, boost: 6 },
  ]);

  const heads = makeMockHeads({
    log_probs: {
      name: "log_probs",
      kind: "ctc",
      frameMs: 40,
      frames,
      classes,
      values: logProbs,
    },
    inter1_log_probs: {
      name: "inter1_log_probs",
      kind: "ctc",
      frameMs: 40,
      frames,
      classes,
      values: logProbs,
    },
    timing_log_probs: {
      name: "timing_log_probs",
      kind: "ctc",
      frameMs: 40,
      frames,
      classes,
      values: timingProbs,
    },
  });

  const calibration = makeMockCalibration(
    {
      fusion: { a: { default: 0.6 }, clip: [-30, 30] },
      sites: {
        cons_sub: { status: "validated" },
        vowel_sub: { status: "validated" },
        short_to_long: { status: "off" },
      },
    },
    { "cons_sub:strict": 1.0, "vowel_sub:strict": 1.0 },
  );

  const noisyWindow: WindowSnrSummary = {
    startMs: 0,
    endMs: 1000,
    sampleCount: 10,
    speechFrameRatio: 0.1,
    meanSnrDb: 3,
    minSnrDb: 1,
    uncertain: true,
  };
  const cleanWindow: WindowSnrSummary = {
    startMs: 0,
    endMs: 1000,
    sampleCount: 10,
    speechFrameRatio: 1,
    meanSnrDb: 25,
    minSnrDb: 20,
    uncertain: false,
  };

  const noisy = evaluateTakeWithCalibration(heads, calibration, slice, {
    contextName: "c16_l64",
    preset: "strict",
    snrWindows: [noisyWindow],
  });
  assert.equal(noisy.flags.length, 1);
  assert.equal(noisy.flags[0].ruleClass, "cons_sub");
  assert.equal(noisy.flags[0].isUncertain, true);
  assert.equal(noisy.flags[0].snrDb, 3);
  assert.equal(noisy.flags[0].severity, "amber");
  assert.equal(typeof noisy.flags[0].startMs, "number");
  assert.equal(typeof noisy.flags[0].endMs, "number");

  const clean = evaluateTakeWithCalibration(heads, calibration, slice, {
    contextName: "c16_l64",
    preset: "strict",
    snrWindows: [cleanWindow],
  });
  assert.equal(clean.flags.length, 1);
  assert.equal(clean.flags[0].severity, "red");
  assert.equal(clean.flags[0].isUncertain, undefined);
  assert.equal(clean.flags[0].snrDb, 25);
  assert.equal(typeof clean.flags[0].startMs, "number");
});

test("evaluateTakeWithCalibration falls back to options.wordTimings for SNR tagging without timing head", () => {
  const classes = 38;
  const frames = 12;
  const { units, words } = buildAyahReferenceEntries(
    1,
    1,
    [3, 31, 1, 5, 32],
    [0, 0, 0, 1, 1],
    0,
    0,
  );
  const slice: TasmeeReferenceSlice = {
    range: { startSurah: 1, startAyah: 1, endSurah: 1, endAyah: 1 },
    ayahs: [{ surah: 1, ayah: 1 }],
    units,
    words,
  };

  const peaks = [
    { frame: 2, tokenId: 4, boost: 7.0 },
    { frame: 4, tokenId: 31, boost: 7.0 },
    { frame: 7, tokenId: 5, boost: 7.0 },
    { frame: 9, tokenId: 32, boost: 7.0 },
  ];
  const logProbs = makeUniformLogProbs(frames, classes, peaks);
  const heads = makeMockHeads({
    log_probs: {
      name: "log_probs",
      kind: "ctc",
      frameMs: 40,
      frames,
      classes,
      values: logProbs,
    },
    inter1_log_probs: {
      name: "inter1_log_probs",
      kind: "ctc",
      frameMs: 40,
      frames,
      classes,
      values: logProbs,
    },
  });
  const calibration = makeMockCalibration(
    {
      fusion: { a: { default: 0.6 }, clip: [-30, 30] },
      sites: {
        cons_sub: { status: "validated" },
        vowel_sub: { status: "validated" },
        short_to_long: { status: "off" },
      },
    },
    { "cons_sub:strict": 1.0, "vowel_sub:strict": 1.0 },
  );

  const noisyWindow: WindowSnrSummary = {
    startMs: 0,
    endMs: 1000,
    sampleCount: 10,
    speechFrameRatio: 0.1,
    meanSnrDb: 4,
    minSnrDb: 2,
    uncertain: true,
  };

  const result = evaluateTakeWithCalibration(heads, calibration, slice, {
    contextName: "c16_l64",
    preset: "strict",
    snrWindows: [noisyWindow],
    wordTimings: { "1:1:1": { startMs: 0, endMs: 200 } },
  });
  assert.equal(result.flags.length, 1);
  assert.equal(result.flags[0].ruleClass, "cons_sub");
  assert.equal(result.flags[0].isUncertain, true);
  assert.equal(result.flags[0].snrDb, 4);
  assert.equal(result.flags[0].severity, "amber");
  assert.equal(result.flags[0].startMs, 0);
  assert.equal(result.flags[0].endMs, 200);

  // Direct helper checks: no windows / no span -> not uncertain.
  assert.equal(evaluateSnrWindowMap(undefined, { startMs: 0, endMs: 10 }).isUncertain, false);
  assert.equal(evaluateSnrWindowMap([noisyWindow], undefined).isUncertain, false);
});

test("resolveRequestedHeads requests the documented calibrated-engine heads", () => {
  const expected = [
    "log_probs",
    "inter1_log_probs",
    "timing_log_probs",
    "attr_qalqalah",
    "gem",
  ];
  assert.deepEqual([...resolveRequestedHeads(false)], expected);
  assert.deepEqual([...resolveRequestedHeads(true)], expected);
  assert.equal(resolveRequestedHeads(false), CORE_TAJWEED_HEADS);
  assert.equal(resolveRequestedHeads(true), ALL_TAJWEED_HEADS);
});

test("evaluateTakeWithCalibration never turns uncalibrated tafkheem/ghunna heads into feedback", () => {
  const classes = 38;
  const frames = 12;
  const { units, words } = buildAyahReferenceEntries(
    1,
    1,
    [22, 31, 1, 30, 31],
    [0, 0, 0, 1, 1],
    0,
    0,
  );
  const slice: TasmeeReferenceSlice = {
    range: { startSurah: 1, startAyah: 1, endSurah: 1, endAyah: 1 },
    ayahs: [{ surah: 1, ayah: 1 }],
    units,
    words,
  };

  const refPeaks = [
    { frame: 1, tokenId: 22, boost: 7.0 },
    { frame: 3, tokenId: 31, boost: 7.0 },
    { frame: 5, tokenId: 30, boost: 7.0 },
    { frame: 7, tokenId: 31, boost: 7.0 },
  ];
  const logProbs = makeUniformLogProbs(frames, classes, refPeaks);
  const timingProbs = makeUniformLogProbs(
    frames,
    classes,
    refPeaks.map((p) => ({ ...p, boost: 6 })),
  );
  const tafkheemProbs = makeUniformLogProbs(12, 3, [
    { frame: 0, tokenId: 0, boost: 6 },
    { frame: 1, tokenId: 0, boost: 6 },
    { frame: 2, tokenId: 0, boost: 6 },
    { frame: 3, tokenId: 0, boost: 6 },
  ]);
  const ghunnaProbs = makeUniformLogProbs(12, 5, [
    { frame: 4, tokenId: 0, boost: 6 },
    { frame: 5, tokenId: 0, boost: 6 },
    { frame: 6, tokenId: 0, boost: 6 },
    { frame: 7, tokenId: 0, boost: 6 },
  ]);
  const confProbs = makeUniformLogProbs(
    12,
    1,
    Array.from({ length: 12 }, (_, t) => ({ frame: t, tokenId: 0, boost: 0 })),
  );

  const heads = makeMockHeads({
    log_probs: {
      name: "log_probs",
      kind: "ctc",
      frameMs: 40,
      frames,
      classes,
      values: logProbs,
    },
    inter1_log_probs: {
      name: "inter1_log_probs",
      kind: "ctc",
      frameMs: 40,
      frames,
      classes,
      values: logProbs,
    },
    timing_log_probs: {
      name: "timing_log_probs",
      kind: "ctc",
      frameMs: 40,
      frames,
      classes,
      values: timingProbs,
    },
    attr_tafkheem: {
      name: "attr_tafkheem",
      kind: "ctc",
      frameMs: 40,
      frames: 12,
      classes: 3,
      values: tafkheemProbs,
    },
    attr_ghunna: {
      name: "attr_ghunna",
      kind: "ctc",
      frameMs: 40,
      frames: 12,
      classes: 5,
      values: ghunnaProbs,
    },
    conf: {
      name: "conf",
      kind: "ctc",
      frameMs: 40,
      frames: 12,
      classes: 1,
      values: confProbs,
    },
  });

  const calibration = makeMockCalibration(
    {
      fusion: { a: { default: 0.6 }, clip: [-30, 30] },
      sites: {
        cons_sub: { status: "validated" },
        vowel_sub: { status: "validated" },
        short_to_long: { status: "off" },
      },
    },
    { "cons_sub:strict": 1.0, "vowel_sub:strict": 1.0 },
  );

  const optedIn = evaluateTakeWithCalibration(heads, calibration, slice, {
    contextName: "c16_l64",
    preset: "strict",
    enabledOptInChecks: ["tafkheem", "ghunna"],
  });
  assert.ok(optedIn.headDiagnostics);
  assert.ok(optedIn.headDiagnostics.headsPresent.includes("conf"));
  assert.ok(optedIn.headDiagnostics.headsPresent.includes("attr_tafkheem"));
  assert.equal(typeof optedIn.headDiagnostics.meanConfidence, "number");
  assert.ok(Math.abs((optedIn.headDiagnostics.meanConfidence ?? -1) - 0.5) < 1e-9);
  assert.equal(typeof optedIn.speakingRate, "object");
  assert.equal(typeof optedIn.speakingRate.avgShortVowelMs, "number");
  assert.equal(typeof optedIn.speakingRate.sampleCount, "number");
  assert.equal(typeof optedIn.speakingRate.hasReliableEstimate, "boolean");
  const spanWordKeys = Object.keys(optedIn.wordPhonemeSpans);
  assert.ok(spanWordKeys.length > 0, "wordPhonemeSpans should be non-empty");
  const unitTokenIdsByWord = new Map<string, number[]>();
  for (const u of units) {
    const wk = words[u.rangeWordIndex]?.wordKey;
    if (wk) {
      const arr = unitTokenIdsByWord.get(wk) ?? [];
      arr.push(u.tokenId);
      unitTokenIdsByWord.set(wk, arr);
    }
  }
  for (const wk of spanWordKeys) {
    assert.ok(unitTokenIdsByWord.has(wk), `span wordKey ${wk} must be a real slice wordKey`);
    for (const s of optedIn.wordPhonemeSpans[wk]) {
      assert.ok(Number.isFinite(s.startMs) && Number.isFinite(s.endMs));
      assert.ok(s.startMs <= s.endMs);
      assert.ok(unitTokenIdsByWord.get(wk)?.includes(s.tokenId));
    }
  }

  assert.equal(optedIn.flags.some((f) => f.ruleClass === "tafkheem"), false);
  assert.equal(optedIn.flags.some((f) => f.ruleClass === "ghunna"), false);

  const notOptedIn = evaluateTakeWithCalibration(heads, calibration, slice, {
    contextName: "c16_l64",
    preset: "strict",
  });
  assert.equal(
    notOptedIn.flags.filter((f) => f.ruleClass === "tafkheem").length,
    0,
  );
  assert.equal(
    notOptedIn.flags.filter((f) => f.ruleClass === "ghunna").length,
    0,
  );
});

test("resolveAppOptInChecks excludes gemination and uncalibrated raw heads", () => {
  const both = resolveAppOptInChecks({
    includeUnverifiedChecks: true,
    detectTajweed: true,
  });
  for (const cls of ALL_SITE_ERROR_CLASSES) {
    assert.ok(both.includes(cls), `missing site class ${cls}`);
  }
  assert.ok(both.includes("qalqalah"));
  assert.ok(both.includes("madd"));
  assert.equal(both.includes("gemination"), false);
  assert.equal(both.includes("tafkheem"), false);
  assert.equal(both.includes("ghunna"), false);
  assert.deepEqual(
    resolveAppOptInChecks({ detectTajweed: true }),
    ["qalqalah", "madd"],
  );
  assert.deepEqual(resolveAppOptInChecks({}), []);
});
