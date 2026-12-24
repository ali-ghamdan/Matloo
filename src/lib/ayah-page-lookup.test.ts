import assert from "node:assert/strict";
import test from "node:test";
import { resolveAyahPageFromCandidates } from "./ayah-page-lookup.ts";

const clamp = (page: number) => Math.max(1, Math.min(604, page));

test("resolves Surah Al-Alaq second-page ayah to 598 even when hint is 597", async () => {
  const pages: Record<number, Array<{ surah: number; ayah: number }>> = {
    597: [
      { surah: 96, ayah: 1 },
      { surah: 96, ayah: 12 },
    ],
    598: [
      { surah: 96, ayah: 13 },
      { surah: 96, ayah: 19 },
      { surah: 97, ayah: 1 },
    ],
  };

  const result = await resolveAyahPageFromCandidates({
    surah: 96,
    ayah: 19,
    hintPage: 597,
    clampPage: clamp,
    hasAyahOnPage: async (page, surah, ayah) =>
      (pages[page] ?? []).some((f) => f.surah === surah && f.ayah === ayah),
  });

  assert.deepEqual(result, { page: 598, matched: true });
});

test("skips throwing candidate pages and still finds neighboring match", async () => {
  const result = await resolveAyahPageFromCandidates({
    surah: 96,
    ayah: 15,
    hintPage: 597,
    clampPage: clamp,
    hasAyahOnPage: async (page, surah, ayah) => {
      if (page === 597) throw new Error("read failed");
      return page === 598 && surah === 96 && ayah === 15;
    },
  });

  assert.deepEqual(result, { page: 598, matched: true });
});

test("falls back to clamped hint with matched=false when no candidate matches", async () => {
  const result = await resolveAyahPageFromCandidates({
    surah: 2,
    ayah: 255,
    hintPage: 605,
    clampPage: clamp,
    hasAyahOnPage: async () => false,
  });

  assert.deepEqual(result, { page: 604, matched: false });
});
