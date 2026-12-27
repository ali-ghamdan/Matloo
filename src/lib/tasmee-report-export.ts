import {
  TASMEE_TARGET_SAMPLE_RATE,
  downmixToMono,
  encodePcm16Wav,
  resampleLinearTo16k,
} from "./tasmee-audio-pipeline.ts";

export interface FailureReportClip {
  readonly mimeType: "audio/wav";
  readonly sampleRate: number;
  readonly durationMs: number;
  readonly dataBase64: string;
}

export const MAX_FAILURE_REPORT_CLIP_MS = 5_000;

export interface FailureReportInput {
  readonly wordKey: string;
  readonly expectedText?: string;
  readonly expectedUnits?: readonly number[];
  readonly predictedText?: string;
  readonly predictedUnits?: readonly number[];
  readonly ruleClass: string;
  readonly severity: string;
  readonly startMs?: number;
  readonly endMs?: number;
  readonly cutStartMs?: number;
  readonly cutEndMs?: number;
  readonly audioClip?: FailureReportClip;
  readonly isUncertain?: boolean;
  readonly snrDb?: number;
  readonly modelVersion?: string;
}

export interface FailureReportPayload {
  readonly schemaVersion: 1;
  readonly exportedAt: string;
  readonly modelVersion: string;
  readonly surah: number;
  readonly ayah: number;
  readonly wordNumber: number;
  readonly wordKey: string;
  readonly ruleClass: string;
  readonly severity: string;
  readonly expectedText?: string;
  readonly expectedUnits?: readonly number[];
  readonly predictedText?: string;
  readonly predictedUnits?: readonly number[];
  readonly startMs?: number;
  readonly endMs?: number;
  readonly cutStartMs?: number;
  readonly cutEndMs?: number;
  readonly audioClip?: FailureReportClip;
  readonly isUncertain?: boolean;
  readonly snrDb?: number;
}

/**
 * Builds a privacy-safe JSON payload for opt-in reporting of suspected false alarms
 * upstream to Quran Lab. Contains no user identity, email, or device identifiers.
 */
export function buildFailureReportPayload(
  input: FailureReportInput,
  exportedAt = new Date().toISOString(),
): FailureReportPayload {
  const [surahStr, ayahStr, wordStr] = input.wordKey.split(":");
  const surah = Number(surahStr) || 0;
  const ayah = Number(ayahStr) || 0;
  const wordNumber = Number(wordStr) || 0;
  const cutStartMs =
    input.cutStartMs !== undefined
      ? Math.max(0, input.cutStartMs)
      : input.startMs !== undefined
        ? Math.max(0, input.startMs - 120)
        : undefined;
  const cutEndMs =
    input.cutEndMs !== undefined
      ? input.cutEndMs
      : input.endMs !== undefined
        ? input.endMs + 220
        : undefined;

  return {
    schemaVersion: 1,
    exportedAt,
    modelVersion: input.modelVersion ?? "unknown",
    surah,
    ayah,
    wordNumber,
    wordKey: input.wordKey,
    ruleClass: input.ruleClass,
    severity: input.severity,
    expectedText: input.expectedText,
    expectedUnits: input.expectedUnits ? [...input.expectedUnits] : undefined,
    predictedText: input.predictedText,
    predictedUnits: input.predictedUnits ? [...input.predictedUnits] : undefined,
    startMs: input.startMs,
    endMs: input.endMs,
    cutStartMs,
    cutEndMs,
    audioClip: input.audioClip,
    isUncertain: input.isUncertain,
    snrDb: input.snrDb,
  };
}

function encodeBase64Bytes(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

/**
 * Decodes the session recording and returns a short mono 16 kHz PCM WAV
 * clip for the flagged window. Returns null when audio or decoding is
 * unavailable; metadata export still proceeds without a clip.
 */
export async function extractFailureReportClip(
  audioUrl: string | null | undefined,
  cutStartMs: number | undefined,
  cutEndMs: number | undefined,
): Promise<FailureReportClip | null> {
  if (
    !audioUrl ||
    cutStartMs === undefined ||
    cutEndMs === undefined ||
    typeof fetch !== "function" ||
    typeof btoa !== "function" ||
    typeof globalThis.AudioContext !== "function"
  ) {
    return null;
  }
  try {
    const response = await fetch(audioUrl);
    const original = await response.arrayBuffer();
    const ctx = new globalThis.AudioContext();
    try {
      const decoded = await ctx.decodeAudioData(original.slice(0));
      const totalMs = decoded.duration * 1000;
      const startMs = Math.max(0, Math.min(cutStartMs, totalMs));
      const endMs = Math.min(
        Math.max(startMs, cutEndMs),
        totalMs,
        startMs + MAX_FAILURE_REPORT_CLIP_MS,
      );
      if (endMs <= startMs) {
        return null;
      }
      const startSample = Math.floor(
        (startMs / 1000) * decoded.sampleRate,
      );
      const endSample = Math.min(
        decoded.length,
        Math.ceil((endMs / 1000) * decoded.sampleRate),
      );
      if (endSample <= startSample) {
        return null;
      }
      const channels: Float32Array[] = [];
      for (let c = 0; c < decoded.numberOfChannels; c += 1) {
        channels.push(
          decoded.getChannelData(c).subarray(startSample, endSample),
        );
      }
      const mono = downmixToMono(channels);
      const resampled = resampleLinearTo16k(mono, decoded.sampleRate);
      if (resampled.length === 0) {
        return null;
      }
      const wav = encodePcm16Wav(resampled, TASMEE_TARGET_SAMPLE_RATE);
      return {
        mimeType: "audio/wav",
        sampleRate: TASMEE_TARGET_SAMPLE_RATE,
        durationMs: Math.round(
          (resampled.length / TASMEE_TARGET_SAMPLE_RATE) * 1000,
        ),
        dataBase64: encodeBase64Bytes(wav),
      };
    } finally {
      await ctx.close().catch(() => {});
    }
  } catch {
    return null;
  }
}

export function downloadFailureReportJson(payload: FailureReportPayload): void {
  const filename = `matloo-tasmee-report-${payload.surah}-${payload.ayah}-${payload.wordNumber}-${payload.ruleClass}.json`;
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
