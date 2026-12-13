export const TASMEE_VAD_SAMPLE_RATE = 16_000;
export const DEFAULT_VAD_CALIBRATION_MS = 500;
export const DEFAULT_VAD_PRE_ROLL_MS = 160;
export const DEFAULT_VAD_HANGOVER_MS = 240;
export const DEFAULT_SPEECH_ENTER_SNR_DB = 8.5;
export const DEFAULT_SPEECH_HOLD_SNR_DB = 4.5;
export const DEFAULT_UNCERTAIN_SNR_DB = 6.0;
export const DEFAULT_MIN_SPEECH_RMS = 0.004;
export const DEFAULT_MIN_HOLD_RMS = 0.002;
export const DEFAULT_MAX_NOISE_ZCR = 0.45;
export const DEFAULT_MIN_NOISE_FLOOR_RMS = 1e-5;
export const DEFAULT_MAX_INITIAL_NOISE_FLOOR_RMS = 0.2;
export const DEFAULT_HIGH_NOISE_FLOOR_RMS = 0.035;
export const DEFAULT_NOISE_EMA_ALPHA = 0.03;
export const DEFAULT_SNR_HISTORY_LIMIT = 10_000;

export type VadPhase = "calibrating_noise" | "active";

export interface TasmeeVadOptions {
  readonly sampleRate?: number;
  readonly calibrationMs?: number;
  readonly preRollMs?: number;
  readonly hangoverMs?: number;
  readonly speechEnterSnrDb?: number;
  readonly speechHoldSnrDb?: number;
  readonly uncertainSnrDb?: number;
  readonly minSpeechRms?: number;
  readonly minHoldRms?: number;
  readonly maxNoiseZcr?: number;
  readonly minNoiseFloorRms?: number;
  readonly highNoiseFloorRms?: number;
  readonly noiseEmaAlpha?: number;
  readonly snrHistoryLimit?: number;
}

export interface VadFrameResult {
  readonly phase: VadPhase;
  readonly calibrationProgress: number;
  readonly isSpeech: boolean;
  readonly isSilence: boolean;
  readonly rms: number;
  readonly dbfs: number;
  readonly zcr: number;
  readonly noiseFloorRms: number;
  readonly noiseFloorDbfs: number;
  readonly snrDb: number;
  readonly rollingSpeechSnrDb: number;
  readonly isUncertainSignal: boolean;
  readonly startMs: number;
  readonly endMs: number;
  readonly framesToEmit: readonly Float32Array[];
}

export interface VadSnapshot {
  readonly phase: VadPhase;
  readonly calibrationProgress: number;
  readonly isSpeech: boolean;
  readonly noiseFloorRms: number;
  readonly noiseFloorDbfs: number;
  readonly currentRms: number;
  readonly currentSnrDb: number;
  readonly rollingSpeechSnrDb: number;
  readonly isUncertainSignal: boolean;
  readonly elapsedMs: number;
}

export interface WindowSnrSummary {
  readonly startMs: number;
  readonly endMs: number;
  readonly sampleCount: number;
  readonly speechFrameRatio: number;
  readonly meanSnrDb: number;
  readonly minSnrDb: number;
  readonly uncertain: boolean;
}

interface SnrHistoryEntry {
  readonly startMs: number;
  readonly endMs: number;
  readonly snrDb: number;
  readonly isSpeech: boolean;
  readonly isUncertain: boolean;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function computeFrameRms(samples: Float32Array): number {
  if (samples.length === 0) {
    return 0;
  }
  let sumSq = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i];
    sumSq += s * s;
  }
  return Math.sqrt(sumSq / samples.length);
}

export function computeZeroCrossingRate(samples: Float32Array): number {
  if (samples.length <= 1) {
    return 0;
  }
  let crossings = 0;
  let prev = samples[0];
  for (let i = 1; i < samples.length; i += 1) {
    const curr = samples[i];
    if ((prev >= 0 && curr < 0) || (prev < 0 && curr >= 0)) {
      crossings += 1;
    }
    prev = curr;
  }
  return crossings / (samples.length - 1);
}

export function rmsToDbfs(rms: number): number {
  const safe = Math.max(rms, 1e-7);
  return 20 * Math.log10(safe);
}

export function computeSnrDb(signalRms: number, noiseFloorRms: number): number {
  const safeSignal = Math.max(signalRms, 1e-7);
  const safeNoise = Math.max(noiseFloorRms, 1e-7);
  return 20 * Math.log10(safeSignal / safeNoise);
}

export class TasmeeVadGate {
  private readonly sampleRate: number;
  private readonly calibrationSamples: number;
  private readonly preRollSamples: number;
  private readonly hangoverSamples: number;
  private readonly speechEnterSnrDb: number;
  private readonly speechHoldSnrDb: number;
  private readonly uncertainSnrDb: number;
  private readonly minSpeechRms: number;
  private readonly minHoldRms: number;
  private readonly maxNoiseZcr: number;
  private readonly minNoiseFloorRms: number;
  private readonly highNoiseFloorRms: number;
  private readonly noiseEmaAlpha: number;
  private readonly snrHistoryLimit: number;

  private phase: VadPhase = "calibrating_noise";
  private totalSamples = 0;
  private calibrationEnergySqSum = 0;
  private calibrationSampleCount = 0;
  private noiseFloorRms: number;
  private inSpeech = false;
  private hangoverRemainingSamples = 0;
  private currentRms = 0;
  private currentSnrDb = 0;
  private rollingSpeechSnrDb = 0;
  private hasSpeechSnr = false;
  private isUncertainSignal = false;
  private preRollBuffer: Float32Array[] = [];
  private preRollBufferedSamples = 0;
  private snrHistory: SnrHistoryEntry[] = [];

  constructor(options: TasmeeVadOptions = {}) {
    this.sampleRate = Math.max(8_000, options.sampleRate ?? TASMEE_VAD_SAMPLE_RATE);
    const calibrationMs = Math.max(0, options.calibrationMs ?? DEFAULT_VAD_CALIBRATION_MS);
    const preRollMs = Math.max(0, options.preRollMs ?? DEFAULT_VAD_PRE_ROLL_MS);
    const hangoverMs = Math.max(0, options.hangoverMs ?? DEFAULT_VAD_HANGOVER_MS);

    this.calibrationSamples = Math.round((calibrationMs / 1000) * this.sampleRate);
    this.preRollSamples = Math.round((preRollMs / 1000) * this.sampleRate);
    this.hangoverSamples = Math.round((hangoverMs / 1000) * this.sampleRate);

    this.speechEnterSnrDb = options.speechEnterSnrDb ?? DEFAULT_SPEECH_ENTER_SNR_DB;
    this.speechHoldSnrDb = options.speechHoldSnrDb ?? DEFAULT_SPEECH_HOLD_SNR_DB;
    this.uncertainSnrDb = options.uncertainSnrDb ?? DEFAULT_UNCERTAIN_SNR_DB;
    this.minSpeechRms = options.minSpeechRms ?? DEFAULT_MIN_SPEECH_RMS;
    this.minHoldRms = options.minHoldRms ?? DEFAULT_MIN_HOLD_RMS;
    this.maxNoiseZcr = options.maxNoiseZcr ?? DEFAULT_MAX_NOISE_ZCR;
    this.minNoiseFloorRms = options.minNoiseFloorRms ?? DEFAULT_MIN_NOISE_FLOOR_RMS;
    this.highNoiseFloorRms = options.highNoiseFloorRms ?? DEFAULT_HIGH_NOISE_FLOOR_RMS;
    this.noiseEmaAlpha = clamp(options.noiseEmaAlpha ?? DEFAULT_NOISE_EMA_ALPHA, 0.001, 0.5);
    this.snrHistoryLimit = Math.max(100, options.snrHistoryLimit ?? DEFAULT_SNR_HISTORY_LIMIT);

    this.noiseFloorRms = this.minNoiseFloorRms;
    if (this.calibrationSamples === 0) {
      this.phase = "active";
    }
  }

  reset(): void {
    this.phase = this.calibrationSamples === 0 ? "active" : "calibrating_noise";
    this.totalSamples = 0;
    this.calibrationEnergySqSum = 0;
    this.calibrationSampleCount = 0;
    this.noiseFloorRms = this.minNoiseFloorRms;
    this.inSpeech = false;
    this.hangoverRemainingSamples = 0;
    this.currentRms = 0;
    this.currentSnrDb = 0;
    this.rollingSpeechSnrDb = 0;
    this.hasSpeechSnr = false;
    this.isUncertainSignal = false;
    this.preRollBuffer = [];
    this.preRollBufferedSamples = 0;
    this.snrHistory = [];
  }

  getSnapshot(): VadSnapshot {
    const calibrationProgress =
      this.calibrationSamples === 0
        ? 1
        : clamp(this.totalSamples / this.calibrationSamples, 0, 1);

    return {
      phase: this.phase,
      calibrationProgress,
      isSpeech: this.inSpeech,
      noiseFloorRms: this.noiseFloorRms,
      noiseFloorDbfs: rmsToDbfs(this.noiseFloorRms),
      currentRms: this.currentRms,
      currentSnrDb: this.currentSnrDb,
      rollingSpeechSnrDb: this.rollingSpeechSnrDb,
      isUncertainSignal: this.isUncertainSignal,
      elapsedMs: (this.totalSamples / this.sampleRate) * 1000,
    };
  }

  processFrame(frame: Float32Array): VadFrameResult {
    const startMs = (this.totalSamples / this.sampleRate) * 1000;
    this.totalSamples += frame.length;
    const endMs = (this.totalSamples / this.sampleRate) * 1000;

    const rms = computeFrameRms(frame);
    const dbfs = rmsToDbfs(rms);
    const zcr = computeZeroCrossingRate(frame);
    this.currentRms = rms;

    if (this.phase === "calibrating_noise") {
      for (let i = 0; i < frame.length; i += 1) {
        const s = frame[i];
        this.calibrationEnergySqSum += s * s;
      }
      this.calibrationSampleCount += frame.length;

      if (this.calibrationSampleCount > 0) {
        const calRms = Math.sqrt(this.calibrationEnergySqSum / this.calibrationSampleCount);
        this.noiseFloorRms = clamp(
          calRms,
          this.minNoiseFloorRms,
          DEFAULT_MAX_INITIAL_NOISE_FLOOR_RMS,
        );
      }

      this.pushPreRoll(frame);
      this.currentSnrDb = computeSnrDb(rms, this.noiseFloorRms);
      this.isUncertainSignal = false;

      if (this.totalSamples >= this.calibrationSamples) {
        this.phase = "active";
      }

      const calibrationProgress =
        this.calibrationSamples === 0
          ? 1
          : clamp(this.totalSamples / this.calibrationSamples, 0, 1);

      return {
        phase: this.phase,
        calibrationProgress,
        isSpeech: false,
        isSilence: true,
        rms,
        dbfs,
        zcr,
        noiseFloorRms: this.noiseFloorRms,
        noiseFloorDbfs: rmsToDbfs(this.noiseFloorRms),
        snrDb: this.currentSnrDb,
        rollingSpeechSnrDb: this.rollingSpeechSnrDb,
        isUncertainSignal: false,
        startMs,
        endMs,
        framesToEmit: [],
      };
    }

    const snrDb = computeSnrDb(rms, this.noiseFloorRms);
    this.currentSnrDb = snrDb;

    const passesZcr = zcr <= this.maxNoiseZcr || snrDb >= this.speechEnterSnrDb + 6;
    const enterSpeech =
      rms >= this.minSpeechRms && snrDb >= this.speechEnterSnrDb && passesZcr;
    const holdSpeech = rms >= this.minHoldRms && snrDb >= this.speechHoldSnrDb;

    let framesToEmit: Float32Array[] = [];

    if (!this.inSpeech && enterSpeech) {
      this.inSpeech = true;
      this.hangoverRemainingSamples = this.hangoverSamples;
      framesToEmit = [...this.preRollBuffer, new Float32Array(frame)];
      this.preRollBuffer = [];
      this.preRollBufferedSamples = 0;
    } else if (this.inSpeech && holdSpeech) {
      this.hangoverRemainingSamples = this.hangoverSamples;
      framesToEmit = [new Float32Array(frame)];
    } else if (this.inSpeech && this.hangoverRemainingSamples > 0) {
      this.hangoverRemainingSamples = Math.max(
        0,
        this.hangoverRemainingSamples - frame.length,
      );
      framesToEmit = [new Float32Array(frame)];
    } else {
      this.inSpeech = false;
      this.hangoverRemainingSamples = 0;
      const updatedFloor =
        (1 - this.noiseEmaAlpha) * this.noiseFloorRms + this.noiseEmaAlpha * rms;
      this.noiseFloorRms = clamp(
        updatedFloor,
        this.minNoiseFloorRms,
        DEFAULT_MAX_INITIAL_NOISE_FLOOR_RMS,
      );
      this.pushPreRoll(frame);
    }

    if (this.inSpeech) {
      this.rollingSpeechSnrDb = this.hasSpeechSnr
        ? 0.85 * this.rollingSpeechSnrDb + 0.15 * snrDb
        : snrDb;
      this.hasSpeechSnr = true;
    }

    this.isUncertainSignal =
      this.inSpeech &&
      (snrDb < this.uncertainSnrDb || this.noiseFloorRms > this.highNoiseFloorRms);

    this.recordSnrHistory({
      startMs,
      endMs,
      snrDb,
      isSpeech: this.inSpeech,
      isUncertain: this.isUncertainSignal,
    });

    return {
      phase: this.phase,
      calibrationProgress: 1,
      isSpeech: this.inSpeech,
      isSilence: !this.inSpeech,
      rms,
      dbfs,
      zcr,
      noiseFloorRms: this.noiseFloorRms,
      noiseFloorDbfs: rmsToDbfs(this.noiseFloorRms),
      snrDb,
      rollingSpeechSnrDb: this.rollingSpeechSnrDb,
      isUncertainSignal: this.isUncertainSignal,
      startMs,
      endMs,
      framesToEmit,
    };
  }

  evaluateWindowSnr(startMs: number, endMs: number): WindowSnrSummary {
    const normalizedStart = Math.min(startMs, endMs);
    const normalizedEnd = Math.max(startMs, endMs);

    let count = 0;
    let speechCount = 0;
    let snrSum = 0;
    let minSnr = Number.POSITIVE_INFINITY;

    for (let i = 0; i < this.snrHistory.length; i += 1) {
      const entry = this.snrHistory[i];
      if (entry.endMs < normalizedStart || entry.startMs > normalizedEnd) {
        continue;
      }
      count += 1;
      if (entry.isSpeech) {
        speechCount += 1;
      }
      snrSum += entry.snrDb;
      if (entry.snrDb < minSnr) {
        minSnr = entry.snrDb;
      }
    }

    if (count === 0) {
      return {
        startMs: normalizedStart,
        endMs: normalizedEnd,
        sampleCount: 0,
        speechFrameRatio: 0,
        meanSnrDb: 0,
        minSnrDb: 0,
        uncertain: true,
      };
    }

    const meanSnrDb = snrSum / count;
    const speechFrameRatio = speechCount / count;
    const uncertain =
      meanSnrDb < this.uncertainSnrDb ||
      this.noiseFloorRms > this.highNoiseFloorRms ||
      speechFrameRatio < 0.25;

    return {
      startMs: normalizedStart,
      endMs: normalizedEnd,
      sampleCount: count,
      speechFrameRatio,
      meanSnrDb,
      minSnrDb: minSnr,
      uncertain,
    };
  }

  exportSnrWindows(bucketMs = 1000): WindowSnrSummary[] {
    if (this.snrHistory.length === 0) {
      return [];
    }
    const stepMs = Math.max(100, bucketMs);
    const minStart = this.snrHistory[0].startMs;
    const maxEnd = this.snrHistory[this.snrHistory.length - 1].endMs;
    const windows: WindowSnrSummary[] = [];

    for (let t = minStart; t <= maxEnd; t += stepMs) {
      const summary = this.evaluateWindowSnr(t, Math.min(maxEnd, t + stepMs));
      if (summary.sampleCount > 0) {
        windows.push(summary);
      }
    }
    return windows;
  }

  private pushPreRoll(frame: Float32Array): void {
    if (this.preRollSamples <= 0 || frame.length === 0) {
      return;
    }
    this.preRollBuffer.push(new Float32Array(frame));
    this.preRollBufferedSamples += frame.length;
    while (
      this.preRollBuffer.length > 1 &&
      this.preRollBufferedSamples - this.preRollBuffer[0].length >= this.preRollSamples
    ) {
      const removed = this.preRollBuffer.shift();
      if (removed) {
        this.preRollBufferedSamples -= removed.length;
      }
    }
  }

  private recordSnrHistory(entry: SnrHistoryEntry): void {
    this.snrHistory.push(entry);
    if (this.snrHistory.length > this.snrHistoryLimit) {
      const overflow = this.snrHistory.length - this.snrHistoryLimit;
      this.snrHistory.splice(0, overflow);
    }
  }
}
