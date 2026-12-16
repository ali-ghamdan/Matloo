/**
 * Pure verse-boundary planning for the recitation player: every verse play
 * instance is followed by a pause (the "cooldown"), then either a replay of
 * the same verse while the ayah-repeat budget lasts, or an advance.
 */

/** Pause after every verse: "auto" = that verse's own duration, else seconds. */
export type VersePauseSetting = "auto" | number;

export interface VerseBoundaryInput {
  /** Start of the verse instance that just finished, in media ms. */
  readonly verseStartMs: number;
  /** End of the verse instance that just finished, in media ms. */
  readonly verseEndMs: number;
  /** Pause after every verse play instance; 0/undefined disables the pause. */
  readonly pauseAfterVerse?: VersePauseSetting;
  /** 0 = no repeat (1x), N > 0 = N extra replays, -1 = infinite. */
  readonly ayahRepeat: number;
  /** Replays already completed for this verse instance loop. */
  readonly ayahRepeatDone: number;
}

export interface VerseBoundaryPlan {
  /** Seek here before pausing so no audio from the next verse leaks. */
  readonly pauseAtMs: number;
  /** Pause length in ms; 0 means resume immediately. */
  readonly cooldownMs: number;
  /** What to play after the pause. */
  readonly action: "repeat" | "advance";
  /** Value to store as `ayahRepeatDone` after this boundary. */
  readonly ayahRepeatDone: number;
}

export function cooldownMsForVerse(
  verseStartMs: number,
  verseEndMs: number,
  pauseAfterVerse: VersePauseSetting | undefined,
): number {
  const setting = pauseAfterVerse ?? 0;
  if (setting === "auto") {
    return Math.max(0, Math.round(verseEndMs - verseStartMs));
  }
  if (!Number.isFinite(setting)) {
    return 0;
  }
  return Math.max(0, Math.round(setting * 1000));
}

export function planVerseBoundary(
  input: VerseBoundaryInput,
): VerseBoundaryPlan {
  const { verseStartMs, verseEndMs, pauseAfterVerse, ayahRepeat, ayahRepeatDone } =
    input;
  const canRepeat = ayahRepeat === -1 || ayahRepeatDone < ayahRepeat;
  return {
    pauseAtMs: verseEndMs,
    cooldownMs: cooldownMsForVerse(verseStartMs, verseEndMs, pauseAfterVerse),
    action: canRepeat ? "repeat" : "advance",
    ayahRepeatDone: canRepeat ? ayahRepeatDone + 1 : 0,
  };
}
