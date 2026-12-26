import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  getQiraatRiwayahForMushaf,
  getWordRulesFromPack,
  type RawQiraatTajweedPack,
} from "./qiraat-tajweed-core.ts";
import {
  computeTajweedWordStarts,
  detectSilentJoiningSpans,
} from "./quran-tajweed-offsets.ts";

// quran-tajweed.ts pulls Vite-only specifiers (@/ alias, ?url assets, JSON
// imports). Register a tiny loader so plain `node --test` can import it.
const loaderSource = [
  'import { readFileSync, existsSync } from "node:fs";',
  'import { fileURLToPath } from "node:url";',
  "let srcRoot = '';",
  "export function initialize(data) { srcRoot = data.srcRoot; }",
  "export async function resolve(specifier, context, next) {",
  '  if (specifier.includes("?url")) {',
  '    return { url: "data:text/javascript,export default \\"\\"", shortCircuit: true };',
  "  }",
  '  if (specifier.startsWith("@/")) {',
  '    let p = srcRoot + specifier.slice(2);',
  '    if (!/\\.(ts|json|js)$/.test(p) && existsSync(p + ".ts")) p += ".ts";',
  '    return { url: "file://" + p, shortCircuit: true };',
  "  }",
  "  return next(specifier, context);",
  "}",
  "export async function load(url, context, next) {",
  '  if (url.endsWith(".json")) {',
  '    const src = readFileSync(fileURLToPath(url), "utf8");',
  '    return { format: "module", source: "export default " + src + ";", shortCircuit: true };',
  "  }",
  "  return next(url, context);",
  "}",
].join("\n");
register(`data:text/javascript,${encodeURIComponent(loaderSource)}`, import.meta.url, {
  data: { srcRoot: fileURLToPath(new URL("../", import.meta.url)) },
});

const {
  DAR_AL_MAARIFA_FAMILIES,
  TAJWEED_FAMILIES,
  applyQiraatTajweedToPage,
  findDarAlMaarifaFamilyByClassIndex,
  findTajweedFamilyAtLetter,
  getHafsTajweedFamilies,
  getActiveTajweedFamilyCues,
  getTajweedFamiliesForMushaf,
  getTajweedFamilyMapForMushaf,
  resolveExportDisabledTajweedFamilies,
} = await import("./quran-tajweed.ts");

test("computeTajweedWordStarts shifts Rub' al-Hizb ayahs (e.g. 73:20) by +2 code points", () => {
  const words = [
    { qpc: "إِنَّ" },
    { qpc: "رَبَّكَ" },
    { qpc: "يَعۡلَمُ" },
  ];
  const starts = computeTajweedWordStarts(73, 20, words, true);
  assert.equal(starts[0], 2);

  // tajweed.json span [4, 7] for noon-mushaddadah in 73:20 ("نَّ")
  const fs = 4;
  const fe = 7;
  const word0Len = [...words[0].qpc].length;
  const from0 = Math.max(fs, starts[0]) - starts[0];
  const to0 = Math.min(fe, starts[0] + word0Len) - 1 - starts[0];
  assert.equal(from0, 2);
  assert.equal(to0, 4);

  // Word 1 ("رَبَّكَ") must NOT overlap [4, 7]
  const word1Len = [...words[1].qpc].length;
  const from1 = Math.max(fs, starts[1]) - starts[1];
  const to1 = Math.min(fe, starts[1] + word1Len) - 1 - starts[1];
  assert.ok(from1 > to1);
});

test("computeTajweedWordStarts handles 27:20, 35:43, and 36:22 variant offsets", () => {
  const starts27 = computeTajweedWordStarts(
    27,
    20,
    [
      { qpc: "وَتَفَقَّدَ" },
      { qpc: "ٱلطَّيۡرَ" },
      { qpc: "فَقَالَ" },
      { qpc: "مَا" },
      { qpc: "لِيَ" },
    ],
    false,
  );
  assert.equal(starts27[4], starts27[3] + 3);

  const starts36 = computeTajweedWordStarts(
    36,
    22,
    [{ qpc: "وَمَا" }, { qpc: "لِيَ" }],
    false,
  );
  assert.equal(starts36[0], 0);
  assert.equal(starts36[1], 5);

  const words35 = Array.from({ length: 10 }, (_, idx) => ({
    qpc: idx === 8 ? "ٱلسَّيِّئُ" : "كَلِمَة",
  }));
  const starts35 = computeTajweedWordStarts(35, 43, words35, false);
  assert.equal(starts35[9], starts35[8] + 10 + 1);
});

test("detectSilentJoiningSpans finds hamzatWaslSilent (wordIdx > 0) and lamShamsiyah", () => {
  const words = [
    { qpc: "ٱلۡحَمۡدُ" }, // word 0: ٱ pronounced, لۡ is qamariyah -> 0 spans
    { qpc: "لِلنَّاسِ" },  // word 1: bare ل before نَّ -> lamShamsiyah at index 2
    { qpc: "ٱلرَّحِيمِ" }, // word 2: ٱ at 0 + bare ل at 1
  ];
  const spans = detectSilentJoiningSpans(words);
  assert.deepEqual(spans, [
    { wordIdx: 1, from: 2, to: 2 },
    { wordIdx: 2, from: 0, to: 0 },
    { wordIdx: 2, from: 1, to: 1 },
  ]);
});

function loadPack(slug: string): RawQiraatTajweedPack {
  const url = new URL(`../data/tajweed-qiraat/${slug}.json`, import.meta.url);
  return JSON.parse(readFileSync(url, "utf8")) as RawQiraatTajweedPack;
}

/** Eight base letters per word so any pack letter range maps into range. */
const FILLER_QPC = "بَتَثَجَحَخَدَ";

function mockPageForAyah(
  mushafId: string,
  surah: number,
  ayah: number,
  qpcOverrides: Readonly<Record<number, string>> = {},
) {
  const slug = getQiraatRiwayahForMushaf(mushafId);
  assert.ok(slug, `no riwayah for ${mushafId}`);
  const rules = getWordRulesFromPack(loadPack(slug), surah, ayah);
  assert.ok(rules.length > 0, `${mushafId} ${surah}:${ayah} has no word rules`);
  const wordCount = Math.max(...rules.map((r) => r.word), 1);
  const qpcs = Array.from({ length: wordCount }, (_, i) => qpcOverrides[i] ?? FILLER_QPC);
  const styles: Array<{ selector: unknown; color: string }> = [];
  let nextHandle = 0;
  const page = {
    hasLetters: () => true,
    words: qpcs.map((_, index) => ({ index, surah, ayah })),
    wordForm: (index: number) => qpcs[index],
    ayahWordCount: () => ({ count: qpcs.length, isComplete: true }),
    style: (selector: unknown, color: string) => {
      styles.push({ selector, color });
      return nextHandle++;
    },
  };
  return { page, styles, rules };
}

type MockPage = Parameters<typeof applyQiraatTajweedToPage>[0];

test("applyQiraatTajweedToPage styles Warsh (madani-last) 2:3 and respects disabledFamilies", async () => {
  const { page } = mockPageForAyah("warsh_madani", 2, 3, {
    1: "ذَٰلِكَ",
    9: "ٱلصَّلَوٰةَرَ",
  });

  const res = await applyQiraatTajweedToPage(
    page as unknown as MockPage,
    2,
    "warsh_madani",
    false,
  );
  assert.equal(res.applied, true);
  assert.ok(res.handles.length > 0);
  assert.ok(res.usedFamilyIds.includes("khilaf_harf"));
  assert.ok(res.usedFamilyIds.includes("madd_badal"));
  assert.ok(res.usedFamilyIds.includes("raa_muraqqaqah"));
  assert.ok(res.spansByWord.size > 0);

  const khilafSpan = [...res.spansByWord.entries()]
    .flatMap(([, spans]) => spans)
    .find((s) => s.familyId === "khilaf_harf");
  assert.ok(khilafSpan);
  const found = findTajweedFamilyAtLetter(
    res.spansByWord,
    khilafSpan.wordIndex,
    khilafSpan.from,
    "warsh_madani",
  );
  assert.ok(found);
  assert.equal(found.labelAr, "الحرف المخالف لحفص");
  const rulesCatalogue = JSON.parse(
    readFileSync(new URL("../data/tajweed-qiraat/rules.json", import.meta.url), "utf8"),
  ) as Record<string, { short: string }>;
  assert.equal(found.descriptionAr, rulesCatalogue["khilaf_harf"]?.short);

  const filtered = await applyQiraatTajweedToPage(
    page as unknown as MockPage,
    2,
    "warsh_madani",
    false,
    { disabledFamilies: new Set(["khilaf_harf"]) },
  );
  assert.equal(filtered.applied, true);
  assert.ok(!filtered.usedFamilyIds.includes("khilaf_harf"));
  assert.ok(filtered.handles.length < res.handles.length);
});

test("applyQiraatTajweedToPage works for Duri (madani-first) and Shubah (kufi) ayahs", async () => {
  const duri = mockPageForAyah("douri_madani", 2, 5);
  const duriRes = await applyQiraatTajweedToPage(
    duri.page as unknown as MockPage,
    2,
    "douri_madani",
    true,
  );
  assert.equal(duriRes.applied, true);
  assert.ok(duriRes.handles.length > 0);
  assert.ok(duriRes.usedFamilyIds.includes("khilaf_word"));

  const shubah = mockPageForAyah("shubah_madani", 3, 15);
  const shubahRes = await applyQiraatTajweedToPage(
    shubah.page as unknown as MockPage,
    4,
    "shubah_madani",
    false,
  );
  assert.equal(shubahRes.applied, true);
  assert.ok(shubahRes.handles.length > 0);
  assert.ok(shubahRes.usedFamilyIds.includes("khilaf_harf"));
  assert.ok(shubah.styles.length > 0);
});

test("getTajweedFamiliesForMushaf returns Hafs families or the active riwayah legend", () => {
  const hafs = getTajweedFamiliesForMushaf("hafs");
  assert.ok(hafs.some((f) => f.id === "ghn"));
  assert.ok(hafs.some((f) => f.id === "qlq"));

  const warsh = getTajweedFamiliesForMushaf("warsh_madani");
  const warshMap = getTajweedFamilyMapForMushaf("warsh_madani");
  assert.equal(warshMap.size, warsh.length);
  assert.ok(!warshMap.has("ghn"));
  for (const id of ["khilaf_harf", "taqlil", "madd_badal", "lam_mughallazah"]) {
    const fam = warshMap.get(id);
    assert.ok(fam, `missing warsh family ${id}`);
    assert.equal(fam.id, warsh.find((f) => f.id === id)?.id);
    assert.ok(fam.labelAr.length > 0);
    assert.match(fam.lightColor, /^#/);
    assert.match(fam.darkColor, /^#/);
  }
  assert.equal(warshMap.get("taqlil")?.labelAr, "التقليل");
  assert.equal(warshMap.get("khilaf_harf")?.labelAr, "الحرف المخالف لحفص");
});

test("resolveExportDisabledTajweedFamilies covers non-Hafs legend rules", () => {
  const warshAll = resolveExportDisabledTajweedFamilies([], true, undefined, "warsh_madani");
  assert.ok(warshAll.has("taqlil") && warshAll.has("khilaf_harf") && warshAll.has("madd_badal"));
  assert.ok(!warshAll.has("ghn"));

  const onlyTaqlil = resolveExportDisabledTajweedFamilies(
    ["taqlil"],
    false,
    undefined,
    "warsh_madani",
  );
  assert.ok(!onlyTaqlil.has("taqlil"));
  assert.ok(onlyTaqlil.has("khilaf_harf") && onlyTaqlil.has("idgham"));

  const inherited = resolveExportDisabledTajweedFamilies(
    [],
    false,
    new Set(["khilaf_harf"]),
    "warsh_madani",
  );
  assert.deepEqual([...inherited], ["khilaf_harf"]);

  const hafsHideAll = resolveExportDisabledTajweedFamilies([], true);
  assert.ok(hafsHideAll.has("ghn") && !hafsHideAll.has("taqlil"));
});

test("TAJWEED_FAMILIES define unique non-color cues and disabling removes them", () => {
  const seenSymbols = new Set<string>();
  for (const family of TAJWEED_FAMILIES) {
    assert.ok(family.cueSymbol.trim().length > 0, `missing cueSymbol for ${family.id}`);
    assert.ok(family.cueLabelAr.trim().length > 0, `missing cueLabelAr for ${family.id}`);
    assert.ok(
      !seenSymbols.has(family.cueSymbol),
      `duplicate cueSymbol ${family.cueSymbol} on ${family.id}`,
    );
    seenSymbols.add(family.cueSymbol);
  }

  const allActive = getActiveTajweedFamilyCues(new Set());
  assert.equal(allActive.length, TAJWEED_FAMILIES.length);

  const withoutGhn = getActiveTajweedFamilyCues(new Set(["ghn", "qlq"]));
  assert.equal(withoutGhn.length, TAJWEED_FAMILIES.length - 2);
  assert.ok(!withoutGhn.some((entry: { id: string }) => entry.id === "ghn"));
  assert.ok(!withoutGhn.some((entry: { id: string }) => entry.id === "qlq"));
});

test("DAR_AL_MAARIFA_FAMILIES covers all 21 QTD1 class indices once with unique cues", () => {
  const seenClasses = new Set<number>();
  const seenSymbols = new Set<string>();
  for (const family of DAR_AL_MAARIFA_FAMILIES) {
    assert.ok(family.labelAr.trim().length > 0, `missing labelAr for ${family.id}`);
    assert.ok(family.cueSymbol.trim().length > 0, `missing cueSymbol for ${family.id}`);
    assert.ok(!seenSymbols.has(family.cueSymbol), `duplicate cueSymbol ${family.cueSymbol}`);
    seenSymbols.add(family.cueSymbol);
    for (const idx of family.classIndices) {
      assert.ok(!seenClasses.has(idx), `duplicate class index ${idx}`);
      seenClasses.add(idx);
    }
  }
  assert.equal(seenClasses.size, 21);
  for (let i = 0; i <= 20; i += 1) {
    assert.ok(seenClasses.has(i), `missing class index ${i}`);
  }
  assert.equal(findDarAlMaarifaFamilyByClassIndex(18)?.id, "qalqalah");
  assert.equal(findDarAlMaarifaFamilyByClassIndex(999), null);
  assert.equal(getHafsTajweedFamilies("dar-al-maarifa"), DAR_AL_MAARIFA_FAMILIES);
  assert.equal(getHafsTajweedFamilies("classic"), TAJWEED_FAMILIES);
});
