import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  buildQiraatLegend,
  getAnnotatedAyahsInSurahFromPack,
  getKhilafAyahsFromPack,
  getQiraatRiwayahForMushaf,
  getWordRulesFromPack,
  hasAnyQiraatDataInAyah,
  hasKhilafInPack,
  mapBaseLetterRangeToCodePoints,
  type QiraatRulesCatalogue,
  type RawQiraatTajweedPack,
} from "./qiraat-tajweed-core.ts";

function loadJson<T>(relPath: string): T {
  const url = new URL(relPath, import.meta.url);
  return JSON.parse(readFileSync(url, "utf8")) as T;
}

const rulesCatalogue = loadJson<QiraatRulesCatalogue>(
  "../data/tajweed-qiraat/rules.json",
);
const warshPack = loadJson<RawQiraatTajweedPack>(
  "../data/tajweed-qiraat/warsh.json",
);
const shubahPack = loadJson<RawQiraatTajweedPack>(
  "../data/tajweed-qiraat/shubah.json",
);

test("getQiraatRiwayahForMushaf maps Matloo mushaf IDs and returns null for Hafs", () => {
  assert.equal(getQiraatRiwayahForMushaf("warsh_madani"), "warsh");
  assert.equal(getQiraatRiwayahForMushaf("qalon_madani"), "qaloon");
  assert.equal(getQiraatRiwayahForMushaf("shubah_madani"), "shubah");
  assert.equal(getQiraatRiwayahForMushaf("douri_madani"), "duri");
  assert.equal(getQiraatRiwayahForMushaf("susi_madani"), "susi");
  assert.equal(getQiraatRiwayahForMushaf("sousi_madani"), "susi");
  assert.equal(getQiraatRiwayahForMushaf("susi"), "susi");
  assert.equal(getQiraatRiwayahForMushaf("hafs"), null);
  assert.equal(getQiraatRiwayahForMushaf("unknown"), null);
});

test("buildQiraatLegend enriches edition legend entries with rules.json descriptions", () => {
  const legend = buildQiraatLegend(warshPack, rulesCatalogue);
  assert.ok(legend.length >= 8);
  const taqlil = legend.find((item) => item.rule === "taqlil");
  assert.ok(taqlil);
  assert.equal(taqlil.code, "r");
  assert.ok(taqlil.short.length > 0);
  assert.ok(taqlil.long.length > 0);
  assert.match(taqlil.darkColor, /^#[0-9A-F]{6}$/i);
});

test("khilafMarkers and wordRules work for Warsh and handle Shu'bah rules without khilafMarkers", () => {
  const warshSurah2Khilaf = getKhilafAyahsFromPack(warshPack, 2);
  assert.ok(warshSurah2Khilaf.includes(253));
  assert.equal(hasKhilafInPack(warshPack, 2, 253), true);

  const warsh23 = getWordRulesFromPack(warshPack, 2, 3);
  assert.ok(warsh23.length > 0);
  assert.equal(warsh23[0]?.word, 2);
  assert.equal(warsh23[0]?.rule, "khilaf_harf");

  // Shu'bah ships empty khilafMarkers but still carries word rules.
  const shubahSurah2Keys = Object.keys(shubahPack.rules["2"] ?? {});
  assert.ok(shubahSurah2Keys.length > 0);
  const sampleAyah = Number(shubahSurah2Keys[0]);
  assert.equal(hasAnyQiraatDataInAyah(shubahPack, 2, sampleAyah), true);
});

test("getWordRulesFromPack normalizes 0-based JSON indices to 1-based (Warsh 91/107/108)", () => {
  // Raw JSON: 91:1 {"1":[["r",2,2]]} -> word 2 (وَضُحَاهَا), letter 3.
  const s91 = getWordRulesFromPack(warshPack, 91, 1);
  assert.deepEqual(
    s91.map(({ word, firstLetter, lastLetter }) => ({ word, firstLetter, lastLetter })),
    [{ word: 2, firstLetter: 3, lastLetter: 3 }],
  );

  // Raw JSON: 107:5 {"3":[["l",1,2]]} -> word 4 (صَلَاتِهِمْ), letters 2-3 (لَ).
  const s107 = getWordRulesFromPack(warshPack, 107, 5);
  assert.deepEqual(
    s107.map(({ word, firstLetter, lastLetter }) => ({ word, firstLetter, lastLetter })),
    [{ word: 4, firstLetter: 2, lastLetter: 3 }],
  );

  // Raw JSON: 108:3 {"0":[["m",0,0]],"3":[["m",1,2]]}
  //   -> word 1 (إِنَّ) letter 1; word 4 (الْأَبْتَرُ) letters 2-3.
  const s108 = getWordRulesFromPack(warshPack, 108, 3);
  assert.deepEqual(
    s108.map(({ word, firstLetter, lastLetter }) => ({ word, firstLetter, lastLetter })),
    [
      { word: 1, firstLetter: 1, lastLetter: 1 },
      { word: 4, firstLetter: 2, lastLetter: 3 },
    ],
  );
});

test("mapBaseLetterRangeToCodePoints skips combining diacritics and handles wholeWord", () => {
  // "آمَنُوا": base letters are 1:آ, 2:م, 3:ن, 4:و, 5:ا
  const word = "آمَنُوا";
  assert.deepEqual(mapBaseLetterRangeToCodePoints(word, 1, 2), {
    from: 0,
    to: 2, // includes fatha on م
  });
  assert.deepEqual(mapBaseLetterRangeToCodePoints(word, -1, -1), {
    from: 0,
    to: [...word].length - 1,
  });
  assert.equal(mapBaseLetterRangeToCodePoints("", 1, 1), null);
});

test("getAnnotatedAyahsInSurahFromPack merges khilafMarkers and rules sorted ascending", () => {
  const warshSurah2 = getAnnotatedAyahsInSurahFromPack(warshPack, 2);
  assert.ok(warshSurah2.includes(3));
  assert.ok(warshSurah2.includes(253));
  for (let i = 1; i < warshSurah2.length; i += 1) {
    assert.ok((warshSurah2[i] ?? 0) > (warshSurah2[i - 1] ?? 0));
  }

  const shubahSurah2 = getAnnotatedAyahsInSurahFromPack(shubahPack, 2);
  assert.ok(shubahSurah2.length > 0);
});
