import {
  TOKEN_IKHFA_NASAL,
  TOKEN_LONG_VOWEL_MAX,
  TOKEN_LONG_VOWEL_MIN,
  TOKEN_SHORT_VOWEL_MAX,
  TOKEN_SHORT_VOWEL_MIN,
} from "./tasmee-reference.ts";

export type RecitationPace = "tahqiq" | "tadwir" | "hadr";

export const DEFAULT_SHORT_VOWEL_MS = 75;
export const MIN_VALID_VOWEL_MS = 25;
export const MAX_VALID_VOWEL_MS = 350;
export const SPEAKING_RATE_MIN_SAMPLES = 4;
export const SPEAKING_RATE_WINDOW_SIZE = 24;

/** Relative thresholds expressed as multiples of the reader's average short-vowel duration. */
export const RELATIVE_MADD_MIN_RATIO = 1.65;
export const RELATIVE_SHORT_VOWEL_MAX_RATIO = 1.55;
export const RELATIVE_GHUNNAH_MIN_RATIO = 1.5;

export interface SpeakingRateSnapshot {
  readonly avgShortVowelMs: number;
  readonly sampleCount: number;
  readonly pace: RecitationPace;
  readonly hasReliableEstimate: boolean;
}

export interface RelativeDurationCheck {
  readonly confident: boolean;
  readonly ratio: number;
  readonly isValidForPace: boolean;
}

export function isShortVowelToken(id: number): boolean {
  return id >= TOKEN_SHORT_VOWEL_MIN && id <= TOKEN_SHORT_VOWEL_MAX;
}

export function isLongVowelToken(id: number): boolean {
  return id >= TOKEN_LONG_VOWEL_MIN && id <= TOKEN_LONG_VOWEL_MAX;
}

export function isGhunnahToken(id: number): boolean {
  return id === TOKEN_IKHFA_NASAL;
}

export function classifyRecitationPace(avgShortVowelMs: number): RecitationPace {
  if (avgShortVowelMs >= 105) {
    return "tahqiq";
  }
  if (avgShortVowelMs <= 55) {
    return "hadr";
  }
  return "tadwir";
}

/**
 * Tracks a moving-average short-vowel duration (1 harakah in ms) across
 * settled stream tokens or aligned post-take spans so Madd and Ghunnah
 * timings are normalized to the individual reader's pace.
 */
export class SpeakingRateTracker {
  private readonly windowSize: number;
  private readonly samples: number[] = [];
  private sumMs = 0;

  constructor(windowSize = SPEAKING_RATE_WINDOW_SIZE) {
    this.windowSize = Math.max(SPEAKING_RATE_MIN_SAMPLES, Math.round(windowSize));
  }

  observeToken(tokenId: number, durationMs: number): void {
    if (!isShortVowelToken(tokenId)) {
      return;
    }
    if (
      !Number.isFinite(durationMs) ||
      durationMs < MIN_VALID_VOWEL_MS ||
      durationMs > MAX_VALID_VOWEL_MS
    ) {
      return;
    }
    this.samples.push(durationMs);
    this.sumMs += durationMs;
    if (this.samples.length > this.windowSize) {
      const removed = this.samples.shift() ?? 0;
      this.sumMs -= removed;
    }
  }

  observeTokens(
    tokenIds: readonly number[],
    spans: readonly { readonly firstMs: number; readonly lastMs: number }[],
  ): void {
    const limit = Math.min(tokenIds.length, spans.length);
    for (let i = 0; i < limit; i += 1) {
      const span = spans[i];
      if (!span) {
        continue;
      }
      this.observeToken(tokenIds[i], span.lastMs - span.firstMs);
    }
  }

  getSnapshot(): SpeakingRateSnapshot {
    const sampleCount = this.samples.length;
    const avgShortVowelMs =
      sampleCount > 0 ? this.sumMs / sampleCount : DEFAULT_SHORT_VOWEL_MS;
    return {
      avgShortVowelMs,
      sampleCount,
      pace: classifyRecitationPace(avgShortVowelMs),
      hasReliableEstimate: sampleCount >= SPEAKING_RATE_MIN_SAMPLES,
    };
  }

  reset(): void {
    this.samples.length = 0;
    this.sumMs = 0;
  }
}

/**
 * Checks whether an observed token duration is consistent with the expected
 * timing class (`short_to_long`, `long_to_short`, or `ghunnah`) relative to
 * the reader's moving-average short-vowel duration.
 */
export function evaluateRelativeDuration(
  expectedKind: "short_vowel" | "long_vowel" | "ghunnah",
  durationMs: number,
  rate: SpeakingRateSnapshot,
): RelativeDurationCheck {
  if (
    !rate.hasReliableEstimate ||
    !Number.isFinite(durationMs) ||
    durationMs <= 0 ||
    rate.avgShortVowelMs <= 0
  ) {
    return {
      confident: false,
      ratio: 0,
      isValidForPace: false,
    };
  }

  const ratio = durationMs / rate.avgShortVowelMs;
  switch (expectedKind) {
    case "short_vowel":
      return {
        confident: true,
        ratio,
        isValidForPace: ratio <= RELATIVE_SHORT_VOWEL_MAX_RATIO,
      };
    case "long_vowel":
      return {
        confident: true,
        ratio,
        isValidForPace: ratio >= RELATIVE_MADD_MIN_RATIO,
      };
    case "ghunnah":
      return {
        confident: true,
        ratio,
        isValidForPace: ratio >= RELATIVE_GHUNNAH_MIN_RATIO,
      };
  }
}
