import assert from "node:assert/strict";
import test from "node:test";
import type { TajweedReference } from "@quran-lab/tajweedformer";
import { loadTasmeeReferenceSlice } from "./tasmee-reference.ts";

test("loadTasmeeReferenceSlice succeeds when reference.words is missing (native backend)", async () => {
  const mockRef = {
    isDownloaded: true,
    fetch: async () => {},
    units: async () => ({
      units: [22, 34, 11, 33, 19, 31, 1],
      words: [0, 0, 0, 0, 0, 0, 0],
      wordCount: 1,
    }),
  } as unknown as TajweedReference;

  const slice = await loadTasmeeReferenceSlice(mockRef, {
    startSurah: 101,
    startAyah: 1,
    endSurah: 101,
    endAyah: 1,
  });

  assert.equal(slice.words.length, 1);
  assert.equal(slice.words[0].wordKey, "101:1:1");
  assert.equal(slice.units.length, 6);
});
