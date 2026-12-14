import type { TasmeeSessionSummary } from "@/hooks/useTasmeeSession";

export type ActivePlaybackLevel = "phoneme" | "word" | "ayah";

export interface ActivePlaybackPosition {
  readonly level: ActivePlaybackLevel;
  readonly ayahKey: string;
  readonly wordKey?: string;
  readonly tokenIndexInWord?: number;
  readonly tokenId?: number;
}

export function resolveActivePlaybackPosition(
  summary: TasmeeSessionSummary | null,
  playbackMs: number,
): ActivePlaybackPosition | null {
  if (!summary || playbackMs <= 0) {
    return null;
  }

  // 1. Phoneme containment.
  for (const ayah of summary.ayahs) {
    const ayahKey = `${ayah.surah}:${ayah.ayah}`;
    for (const word of ayah.words) {
      if (!word.phonemes) continue;
      for (let i = 0; i < word.phonemes.length; i += 1) {
        const p = word.phonemes[i];
        if (playbackMs >= p.startMs && playbackMs <= p.endMs) {
          return {
            level: "phoneme",
            ayahKey,
            wordKey: word.wordKey,
            tokenIndexInWord: i,
            tokenId: p.tokenId,
          };
        }
      }
    }
  }

  // 2. Word containment.
  for (const ayah of summary.ayahs) {
    const ayahKey = `${ayah.surah}:${ayah.ayah}`;
    for (const word of ayah.words) {
      if (word.startMs === undefined || word.endMs === undefined) continue;
      if (playbackMs >= word.startMs && playbackMs <= word.endMs) {
        return { level: "word", ayahKey, wordKey: word.wordKey };
      }
    }
  }

  // 3. Ayah containment (before latest-started fallback).
  for (const ayah of summary.ayahs) {
    if (ayah.startMs === undefined || ayah.endMs === undefined) continue;
    if (playbackMs >= ayah.startMs && playbackMs <= ayah.endMs) {
      return { level: "ayah", ayahKey: `${ayah.surah}:${ayah.ayah}` };
    }
  }

  // 4. Latest-started word fallback.
  let latest: { ayahKey: string; wordKey: string; startMs: number } | null = null;
  for (const ayah of summary.ayahs) {
    const ayahKey = `${ayah.surah}:${ayah.ayah}`;
    for (const word of ayah.words) {
      if (word.startMs === undefined) continue;
      if (word.startMs <= playbackMs && (!latest || word.startMs >= latest.startMs)) {
        latest = { ayahKey, wordKey: word.wordKey, startMs: word.startMs };
      }
    }
  }
  if (latest) {
    return { level: "word", ayahKey: latest.ayahKey, wordKey: latest.wordKey };
  }

  return null;
}
