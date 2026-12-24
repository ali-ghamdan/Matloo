import type { AyahTimingTuple } from "./audio-timings.ts";
import type { RecitationItem } from "./mp3quran.ts";
import type { ResolvedAyahSegment } from "./quran-segments-core.ts";

export interface RadioCandidate {
  readonly recitation: RecitationItem;
  readonly surah: number;
  readonly segment: ResolvedAyahSegment;
}

/** Bounded playback history for the Radio MediaSession previous action. */
export class RadioPlaybackHistory {
  private entries: RadioCandidate[] = [];
  private cursor = -1;
  private readonly maxEntries: number;

  constructor(maxEntries = 30) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new RangeError("maxEntries must be a positive integer");
    }
    this.maxEntries = maxEntries;
  }

  push(candidate: RadioCandidate): void {
    this.entries = this.entries.slice(0, this.cursor + 1);
    this.entries.push(candidate);
    if (this.entries.length > this.maxEntries) {
      const overflow = this.entries.length - this.maxEntries;
      this.entries.splice(0, overflow);
    }
    this.cursor = this.entries.length - 1;
  }

  select(candidate: RadioCandidate): void {
    const key = getRadioCandidateKey(candidate);
    for (let index = this.entries.length - 1; index >= 0; index -= 1) {
      if (getRadioCandidateKey(this.entries[index]!) === key) {
        this.cursor = index;
        return;
      }
    }
    this.push(candidate);
  }

  getPrevious(): RadioCandidate | null {
    return this.cursor > 0 ? (this.entries[this.cursor - 1] ?? null) : null;
  }

  reset(): void {
    this.entries = [];
    this.cursor = -1;
  }

  get length(): number {
    return this.entries.length;
  }
}

function getRadioCandidateKey(candidate: RadioCandidate): string {
  return `${candidate.recitation.code}:${candidate.surah}:${candidate.segment.segmentIndex}:${candidate.segment.start}:${candidate.segment.end}`;
}

export interface SegmentTimingBounds {
  readonly startMs: number;
  readonly endMs: number;
}

const ARABIC_DIACRITICS_REGEX =
  // eslint-disable-next-line no-misleading-character-class
  /[\u0610-\u061A\u0640\u064B-\u065F\u0670\u06D6-\u06ED]/g;

export function stripArabicDiacritics(text: string): string {
  return text
    .replace(ARABIC_DIACRITICS_REGEX, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function formatRadioMprisTitle(
  firstAyahText: string,
  reciterName: string,
  fallbackSurahLabel: string,
  maxWords = 5,
): string {
  const clean = stripArabicDiacritics(firstAyahText);
  if (!clean) {
    return `${fallbackSurahLabel} - ${reciterName}`;
  }
  const words = clean.split(" ").filter((w) => w.length > 0);
  if (words.length === 0) {
    return `${fallbackSurahLabel} - ${reciterName}`;
  }
  const sliced = words.slice(0, Math.max(1, maxWords));
  const snippet =
    words.length > sliced.length ? `${sliced.join(" ")}…` : sliced.join(" ");
  return `${snippet} - ${reciterName}`;
}

export function pickRandomItem<T>(
  items: readonly T[],
  randomFn: () => number = Math.random,
): T | null {
  if (items.length === 0) {
    return null;
  }
  const raw = randomFn();
  const clamped = Number.isFinite(raw) ? Math.min(0.999999, Math.max(0, raw)) : 0;
  const idx = Math.floor(clamped * items.length);
  return items[idx] ?? items[0] ?? null;
}

function getCoveredSurahsWithSegments(
  recitation: RecitationItem,
  surahSegmentsMap: ReadonlyMap<number, readonly ResolvedAyahSegment[]>,
): number[] {
  const candidates = recitation.coverage.complete
    ? Array.from(surahSegmentsMap.keys())
    : recitation.coverage.surahs;
  return candidates.filter((surah) => {
    const segs = surahSegmentsMap.get(surah);
    return Array.isArray(segs) && segs.length > 0;
  });
}

export function pickOnlineRadioCandidate(
  recitations: readonly RecitationItem[],
  surahSegmentsMap: ReadonlyMap<number, readonly ResolvedAyahSegment[]>,
  randomFn: () => number = Math.random,
): RadioCandidate | null {
  const eligible = recitations.filter(
    (rec) =>
      rec.hasAyahTimings &&
      getCoveredSurahsWithSegments(rec, surahSegmentsMap).length > 0,
  );
  const recitation = pickRandomItem(eligible, randomFn);
  if (!recitation) {
    return null;
  }
  const surahs = getCoveredSurahsWithSegments(recitation, surahSegmentsMap);
  const surah = pickRandomItem(surahs, randomFn);
  if (surah === null) {
    return null;
  }
  const segments = surahSegmentsMap.get(surah) ?? [];
  const segment = pickRandomItem(segments, randomFn);
  if (!segment) {
    return null;
  }
  return { recitation, surah, segment };
}

export function pickOfflineRadioCandidate(
  recitations: readonly RecitationItem[],
  downloadedByRecitation: ReadonlyMap<string, readonly number[]>,
  surahSegmentsMap: ReadonlyMap<number, readonly ResolvedAyahSegment[]>,
  randomFn: () => number = Math.random,
): RadioCandidate | null {
  const eligible: Array<{ recitation: RecitationItem; surahs: number[] }> = [];

  for (const rec of recitations) {
    if (!rec.hasAyahTimings) continue;
    const downloaded = downloadedByRecitation.get(rec.code);
    if (!downloaded || downloaded.length === 0) continue;
    const validSurahs = downloaded.filter((surah) => {
      const segs = surahSegmentsMap.get(surah);
      return Array.isArray(segs) && segs.length > 0;
    });
    if (validSurahs.length > 0) {
      eligible.push({ recitation: rec, surahs: validSurahs });
    }
  }

  const picked = pickRandomItem(eligible, randomFn);
  if (!picked) {
    return null;
  }
  const surah = pickRandomItem(picked.surahs, randomFn);
  if (surah === null) {
    return null;
  }
  const segments = surahSegmentsMap.get(surah) ?? [];
  const segment = pickRandomItem(segments, randomFn);
  if (!segment) {
    return null;
  }
  return { recitation: picked.recitation, surah, segment };
}

export function resolveSegmentTimingBounds(
  ayahTimings: readonly AyahTimingTuple[],
  recStartAyah: number,
  recEndAyah: number,
): SegmentTimingBounds | null {
  if (ayahTimings.length === 0) {
    return null;
  }
  let startMs: number | null = null;
  let endMs: number | null = null;

  for (const [ayah, sMs, eMs] of ayahTimings) {
    if (ayah >= recStartAyah && ayah <= recEndAyah) {
      if (startMs === null || sMs < startMs) {
        startMs = sMs;
      }
      if (endMs === null || eMs > endMs) {
        endMs = eMs;
      }
    }
  }

  if (startMs === null || endMs === null || endMs <= startMs) {
    return null;
  }
  return { startMs, endMs };
}
