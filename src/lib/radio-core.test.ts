import assert from "node:assert/strict";
import test from "node:test";
import {
  formatRadioMprisTitle,
  pickOfflineRadioCandidate,
  pickOnlineRadioCandidate,
  resolveSegmentTimingBounds,
  stripArabicDiacritics,
} from "./radio-core.ts";
import type { RecitationItem } from "./mp3quran.ts";
import type { ResolvedAyahSegment } from "./quran-segments-core.ts";

function makeRecitation(
  code: string,
  opts?: { hasAyahTimings?: boolean; complete?: boolean; surahs?: number[] },
): RecitationItem {
  return {
    code,
    id: 1,
    reciterCode: code,
    reciterName: `القارئ ${code}`,
    reciterImageUrl: null,
    riwayahCode: "hafs_an_asim",
    riwayahName: "حفص عن عاصم",
    qiraahCode: "asim",
    style: "murattal",
    hasAyahTimings: opts?.hasAyahTimings ?? true,
    coverage: {
      complete: opts?.complete ?? true,
      surahs: opts?.surahs ?? [1, 2],
    },
    audio: { base: "https://cdn.mp3quran.net/test", files: { original: "{surah:03d}.mp3" } },
    updatedAt: null,
    isFavorite: false,
  };
}

function makeSegment(surah: number, start: number, end: number): ResolvedAyahSegment {
  return {
    surah,
    segmentIndex: 0,
    start,
    end,
    theme: "موضوع تجريبي",
    category: "believers_attributes",
    categoryNameAr: "صفات المؤمنين",
    description: "وصف",
    swatchColor: "#3D9978",
    bandColor: "#3D997826",
  };
}

test("stripArabicDiacritics removes tashkeel and formatRadioMprisTitle caps at 5 words", () => {
  const clean = stripArabicDiacritics("بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ");
  assert.equal(clean, "بسم الله الرحمن الرحيم الحمد لله رب العالمين");

  const title = formatRadioMprisTitle(
    "بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ الْحَمْدُ لِلَّهِ",
    "محمود الحصري",
    "سورة الفاتحة",
    5,
  );
  assert.equal(title, "بسم الله الرحمن الرحيم الحمد… - محمود الحصري");

  const fallback = formatRadioMprisTitle("", "محمود الحصري", "سورة الفاتحة", 5);
  assert.equal(fallback, "سورة الفاتحة - محمود الحصري");
});

test("pickOnlineRadioCandidate skips reciters without ayah timings and respects partial coverage", () => {
  const segments = new Map<number, ResolvedAyahSegment[]>([
    [1, [makeSegment(1, 1, 4)]],
    [114, [makeSegment(114, 1, 6)]],
  ]);
  const noTimings = makeRecitation("no-timings", { hasAyahTimings: false });
  const partial = makeRecitation("partial", { complete: false, surahs: [114] });

  const picked = pickOnlineRadioCandidate([noTimings, partial], segments, () => 0);
  assert.ok(picked);
  assert.equal(picked.recitation.code, "partial");
  assert.equal(picked.surah, 114);
});

test("pickOfflineRadioCandidate selects only from downloaded surahs and returns null when empty", () => {
  const segments = new Map<number, ResolvedAyahSegment[]>([
    [1, [makeSegment(1, 1, 4)]],
    [2, [makeSegment(2, 1, 5)]],
  ]);
  const rec = makeRecitation("husary");

  assert.equal(pickOfflineRadioCandidate([rec], new Map(), segments), null);

  const picked = pickOfflineRadioCandidate(
    [rec],
    new Map([["husary", [2]]]),
    segments,
    () => 0,
  );
  assert.ok(picked);
  assert.equal(picked.surah, 2);
});

test("resolveSegmentTimingBounds computes [startMs, endMs] across segment ayahs", () => {
  const bounds = resolveSegmentTimingBounds(
    [
      [1, 0, 4500],
      [2, 4500, 9200],
      [3, 9200, 14000],
    ],
    2,
    3,
  );
  assert.deepEqual(bounds, { startMs: 4500, endMs: 14000 });
  assert.equal(resolveSegmentTimingBounds([], 1, 2), null);
});
