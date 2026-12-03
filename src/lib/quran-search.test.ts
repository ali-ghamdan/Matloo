import assert from "node:assert/strict";
import test from "node:test";
import {
  getAyahRange,
  getAyahTexts,
  searchChapters,
  searchQuranCombined,
} from "./quran-search.ts";

test("searchChapters matches فصلت to Surah 41", () => {
  const chapters = searchChapters("فصلت");
  assert.ok(chapters.some((c) => c.surah === 41 && c.startPage === 477));
});

test("searchQuranCombined returns both chapter and verse matches for فصلت", async () => {
  const res = await searchQuranCombined("فصلت", 20);
  assert.ok(res.chapters.some((c) => c.surah === 41));
  assert.ok(res.verses.length > 0);
  assert.ok(
    res.verses.some((v) => (v.matchedWordIndices?.length ?? 0) > 0),
  );
});

test("getAyahTexts returns requested ayahs in order", async () => {
  const rows = await getAyahTexts([
    { surah: 1, ayah: 1 },
    { surah: 2, ayah: 255 },
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].surah, 1);
  assert.equal(rows[1].surah, 2);
  assert.ok(rows[1].textDisplay.length > 0);
});

test("getAyahRange handles reversed and cross-surah bounds", async () => {
  const forward = await getAyahRange(
    { surah: 1, ayah: 6 },
    { surah: 2, ayah: 2 },
  );
  const reversed = await getAyahRange(
    { surah: 2, ayah: 2 },
    { surah: 1, ayah: 6 },
  );
  assert.equal(forward.length, 4);
  assert.deepEqual(forward, reversed);
});
