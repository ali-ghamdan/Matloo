import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  buildSurahSegmentsIndex,
  getDarkCategoryPalette,
  listDarkSegmentCategories,
  resolveSegmentForHafsAyah,
  resolveSegmentForMushafAyah,
  type RawQuranSegmentsDataset,
} from "./quran-segments-core.ts";

function loadSegmentsDataset(): RawQuranSegmentsDataset {
  const url = new URL("../data/quran-segments.json", import.meta.url);
  return JSON.parse(readFileSync(url, "utf8")) as RawQuranSegmentsDataset;
}

const dataset = loadSegmentsDataset();
const index = buildSurahSegmentsIndex(dataset);

test("dataset covers all 114 surahs and 8 distinct dark-theme category swatches", () => {
  assert.equal(dataset.total_surahs, 114);
  assert.equal(dataset.total_segments, 745);
  assert.equal(index.size, 114);

  const categories = listDarkSegmentCategories(dataset);
  assert.equal(categories.length, 8);

  const uniqueSwatches = new Set(categories.map((c) => c.swatchColor));
  assert.equal(uniqueSwatches.size, 8);
});

test("resolves Al-Fatihah and Al-Baqarah segments accurately in Hafs", () => {
  const fatihah1 = resolveSegmentForHafsAyah(index, 1, 1);
  const fatihah5 = resolveSegmentForHafsAyah(index, 1, 5);
  assert.ok(fatihah1);
  assert.ok(fatihah5);
  assert.equal(fatihah1.start, 1);
  assert.equal(fatihah1.end, 4);
  assert.equal(fatihah5.start, 5);
  assert.equal(fatihah5.end, 7);
  assert.equal(fatihah1.category, fatihah5.category);
  assert.notEqual(fatihah1.bandColor, fatihah5.bandColor);
  assert.ok(fatihah1.theme.length > 0);
  assert.ok(fatihah1.bandColor.endsWith("26") || fatihah1.bandColor.endsWith("33"));

  const baqarah1 = resolveSegmentForHafsAyah(index, 2, 1);
  const baqarah6 = resolveSegmentForHafsAyah(index, 2, 6);
  assert.ok(baqarah1);
  assert.ok(baqarah6);
  assert.notEqual(baqarah1.category, baqarah6.category);
});

test("differentiates adjacent segments that share the same category", () => {
  const synthetic: RawQuranSegmentsDataset = {
    version: 1,
    total_surahs: 1,
    total_segments: 3,
    categories: [
      { id: "prophets_stories", name_ar: "قصص الأنبياء", color: "#E3F2FD" },
    ],
    surahs: [
      {
        surah_name: "Test",
        surah_number: 1,
        total_ayahs: 15,
        segments: [
          {
            start: 1,
            end: 5,
            theme: "Story 1",
            category: "prophets_stories",
            color: "#E3F2FD",
            description: "Desc 1",
          },
          {
            start: 6,
            end: 10,
            theme: "Story 2",
            category: "prophets_stories",
            color: "#E3F2FD",
            description: "Desc 2",
          },
          {
            start: 11,
            end: 15,
            theme: "Story 3",
            category: "prophets_stories",
            color: "#E3F2FD",
            description: "Desc 3",
          },
        ],
      },
    ],
  };

  const syntheticIndex = buildSurahSegmentsIndex(synthetic);
  const s1 = resolveSegmentForHafsAyah(syntheticIndex, 1, 2);
  const s2 = resolveSegmentForHafsAyah(syntheticIndex, 1, 7);
  const s3 = resolveSegmentForHafsAyah(syntheticIndex, 1, 12);

  assert.ok(s1 && s2 && s3);
  assert.notEqual(s1.bandColor, s2.bandColor);
  assert.equal(s1.bandColor, s3.bandColor);
});

test("resolves segments using riwayah-to-Hafs ayah mapping", () => {
  const resolved = resolveSegmentForMushafAyah(
    index,
    "warsh_madani",
    2,
    2,
    (_mushafId, _surah, ayah) => [ayah - 1],
  );
  const hafsDirect = resolveSegmentForHafsAyah(index, 2, 1);
  assert.deepEqual(resolved, hafsDirect);
});

test("getDarkCategoryPalette provides safe fallback for unknown category", () => {
  const palette = getDarkCategoryPalette("unknown_cat", "فئة مخصصة");
  assert.equal(palette.nameAr, "فئة مخصصة");
  assert.equal(palette.swatchColor, "#7E7A72");
  assert.equal(palette.bandHexEven, "#7E7A7226");
  assert.equal(palette.bandHexOdd, "#7E7A7233");
});
