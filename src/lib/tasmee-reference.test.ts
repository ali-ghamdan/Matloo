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

test("loadTasmeeReferenceSlice enriches units from reference.words", async () => {
  const mockRef = {
    isDownloaded: true,
    fetch: async () => {},
    units: async () => ({
      units: [22, 34, 1, 11, 33],
      words: [0, 0, 0, 1, 1],
      wordCount: 2,
    }),
    words: async () => [
      {
        index: 0,
        offset: 0,
        units: [22, 34],
        flags: [
          {
            geminate: true,
            qalqalahSite: false,
            qalqalah: 0,
            ghunna: 0,
            tafkheem: 0,
          },
          {
            geminate: false,
            qalqalahSite: true,
            qalqalah: 1,
            ghunna: 0,
            tafkheem: 1,
          },
        ],
        madd: [
          {
            unit: 1,
            maddClass: "free",
            kind: "free",
            allowed: [4, 5],
            accepted: [4, 5],
            canonical: 4,
            maddLetter: true,
          },
        ],
        forms: [
          {
            start: "wasl",
            end: "waqf",
            mode: "sukun",
            crossAyah: false,
            wajh: null,
            units: [22, 34],
          },
        ],
        stoppableAfter: true,
      },
      {
        index: 1,
        offset: 3,
        units: [11, 33],
        flags: [],
        madd: [],
        forms: [],
        stoppableAfter: true,
      },
    ],
  } as unknown as TajweedReference;

  const slice = await loadTasmeeReferenceSlice(mockRef, {
    startSurah: 101,
    startAyah: 1,
    endSurah: 101,
    endAyah: 1,
  });

  assert.equal(slice.units.length, 4);
  assert.equal(slice.units[0].isGeminate, true);
  assert.equal(slice.units[1].isQalqalahSite, true);
  assert.equal(slice.units[1].madd?.maddClass, "free");
  assert.deepEqual(slice.units[1].madd?.scoring, [4, 5]);
});
