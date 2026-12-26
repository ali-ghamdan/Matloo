import type { TasmeeSessionSummary } from "@/hooks/useTasmeeSession";

export type ActivePlaybackLevel = "phoneme" | "word" | "ayah";

export interface ActivePlaybackPosition {
  readonly level: ActivePlaybackLevel;
  readonly ayahKey: string;
  readonly wordKey?: string;
  readonly tokenIndexInWord?: number;
  readonly tokenId?: number;
}

export interface PlaybackCue {
  readonly level: ActivePlaybackLevel;
  readonly ayahKey: string;
  readonly wordKey?: string;
  readonly tokenIndexInWord?: number;
  readonly tokenId?: number;
  readonly startMs: number;
  readonly endMs: number;
}

export interface ReplayWordTiming {
  readonly startMs?: number;
  readonly endMs?: number;
  readonly cutStartMs?: number;
  readonly cutEndMs?: number;
}

export interface ReplayClipWindow {
  readonly startMs: number;
  readonly endMs: number;
}

/**
 * Resolves a replay clip window from dual word timestamps. Prefers padded
 * cut timestamps when present, falls back to the legacy wide margins for
 * older saved sessions, and clamps the result to audio duration when known.
 */
export function resolveWordReplayWindow(
  timing: ReplayWordTiming,
  durationMs?: number,
): ReplayClipWindow | null {
  if (timing.startMs === undefined || timing.endMs === undefined) {
    return null;
  }
  const exactStart = Math.min(timing.startMs, timing.endMs);
  const exactEnd = Math.max(timing.startMs, timing.endMs);
  const rawStart = Math.min(timing.cutStartMs ?? exactStart - 350, exactStart);
  const rawEnd = Math.max(timing.cutEndMs ?? exactEnd + 450, exactEnd);
  const maxMs =
    durationMs !== undefined && Number.isFinite(durationMs) && durationMs > 0
      ? durationMs
      : undefined;
  const startMs = Math.max(
    0,
    maxMs !== undefined ? Math.min(rawStart, maxMs) : rawStart,
  );
  const boundedEnd = maxMs !== undefined ? Math.min(rawEnd, maxMs) : rawEnd;
  return { startMs, endMs: Math.max(startMs, boundedEnd) };
}

const LEVEL_PRIORITY: Record<ActivePlaybackLevel, number> = {
  phoneme: 3,
  word: 2,
  ayah: 1,
};

const LOOKBACK_LIMIT = 128;

/** Flattens a finished session into timing cues sorted by start time. */
export function createPlaybackCueIndex(
  summary: TasmeeSessionSummary | null,
): PlaybackCue[] {
  if (!summary) {
    return [];
  }
  const cues: PlaybackCue[] = [];
  for (const ayah of summary.ayahs) {
    const ayahKey = `${ayah.surah}:${ayah.ayah}`;
    if (ayah.startMs !== undefined && ayah.endMs !== undefined) {
      cues.push({
        level: "ayah",
        ayahKey,
        startMs: ayah.startMs,
        endMs: ayah.endMs,
      });
    }
    for (const word of ayah.words) {
      if (word.phonemes) {
        for (let i = 0; i < word.phonemes.length; i += 1) {
          const phoneme = word.phonemes[i];
          cues.push({
            level: "phoneme",
            ayahKey,
            wordKey: word.wordKey,
            tokenIndexInWord: i,
            tokenId: phoneme.tokenId,
            startMs: phoneme.startMs,
            endMs: phoneme.endMs,
          });
        }
      }
      if (word.startMs !== undefined && word.endMs !== undefined) {
        cues.push({
          level: "word",
          ayahKey,
          wordKey: word.wordKey,
          startMs: word.startMs,
          endMs: word.endMs,
        });
      }
    }
  }
  cues.sort((a, b) => a.startMs - b.startMs);
  return cues;
}

function toPosition(cue: PlaybackCue): ActivePlaybackPosition {
  if (cue.level === "phoneme") {
    return {
      level: "phoneme",
      ayahKey: cue.ayahKey,
      wordKey: cue.wordKey,
      tokenIndexInWord: cue.tokenIndexInWord ?? 0,
      tokenId: cue.tokenId ?? 0,
    };
  }
  if (cue.level === "word") {
    return { level: "word", ayahKey: cue.ayahKey, wordKey: cue.wordKey };
  }
  return { level: "ayah", ayahKey: cue.ayahKey };
}

/** Finds the innermost cue covering `playbackMs` with a bounded backward scan. */
export function resolveActivePlaybackPositionFromIndex(
  index: readonly PlaybackCue[],
  playbackMs: number,
): ActivePlaybackPosition | null {
  if (playbackMs <= 0 || index.length === 0) {
    return null;
  }
  let lo = 0;
  let hi = index.length - 1;
  let latestStart = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (index[mid].startMs <= playbackMs) {
      latestStart = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (latestStart < 0) {
    return null;
  }
  let best: PlaybackCue | null = null;
  const scanFrom = Math.max(0, latestStart - LOOKBACK_LIMIT);
  for (let i = latestStart; i >= scanFrom; i -= 1) {
    const cue = index[i];
    if (cue.startMs > playbackMs || cue.endMs < playbackMs) {
      continue;
    }
    if (!best || LEVEL_PRIORITY[cue.level] > LEVEL_PRIORITY[best.level]) {
      best = cue;
    }
    if (best.level === "phoneme") {
      break;
    }
  }
  if (!best) {
    for (let i = latestStart; i >= scanFrom; i -= 1) {
      if (index[i].level === "word") {
        best = index[i];
        break;
      }
    }
  }
  return best ? toPosition(best) : null;
}

export function resolveActivePlaybackPosition(
  summary: TasmeeSessionSummary | null,
  playbackMs: number,
): ActivePlaybackPosition | null {
  return resolveActivePlaybackPositionFromIndex(
    createPlaybackCueIndex(summary),
    playbackMs,
  );
}
