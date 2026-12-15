/// <reference lib="dom" />
export const TASMEE_TARGET_SAMPLE_RATE = 16_000;

export interface AudioCaptureConstraints {
  readonly echoCancellation?: boolean;
  readonly noiseSuppression?: boolean;
  readonly autoGainControl?: boolean;
}

export interface TasmeeAudioFrameMeta {
  readonly sourceSampleRate: number;
  readonly targetSampleRate: number;
  readonly rmsDb: number;
}

export function downmixToMono(channels: readonly Float32Array[]): Float32Array {
  if (channels.length === 0) {
    return new Float32Array(0);
  }
  if (channels.length === 1) {
    return new Float32Array(channels[0]);
  }

  const frameCount = channels[0].length;
  const mono = new Float32Array(frameCount);
  const channelCount = channels.length;

  for (let i = 0; i < frameCount; i += 1) {
    let sum = 0;
    for (let ch = 0; ch < channelCount; ch += 1) {
      sum += channels[ch][i] ?? 0;
    }
    mono[i] = sum / channelCount;
  }

  return mono;
}

export function resampleLinearTo16k(
  input: Float32Array,
  sourceSampleRate: number,
): Float32Array {
  if (input.length === 0 || sourceSampleRate <= 0) {
    return new Float32Array(0);
  }
  if (sourceSampleRate === TASMEE_TARGET_SAMPLE_RATE) {
    return new Float32Array(input);
  }

  const ratio = sourceSampleRate / TASMEE_TARGET_SAMPLE_RATE;
  const outputLength = Math.max(1, Math.round(input.length / ratio));
  const output = new Float32Array(outputLength);
  const lastIndex = input.length - 1;

  for (let i = 0; i < outputLength; i += 1) {
    const srcPos = i * ratio;
    const idx0 = Math.min(lastIndex, Math.floor(srcPos));
    const idx1 = Math.min(lastIndex, idx0 + 1);
    const frac = srcPos - idx0;
    output[i] = input[idx0] * (1 - frac) + input[idx1] * frac;
  }

  return output;
}

export function float32ToPcm16(samples: Float32Array): Int16Array {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    out[i] = clamped < 0 ? Math.round(clamped * 32_768) : Math.round(clamped * 32_767);
  }
  return out;
}

export function computeRmsDb(samples: Float32Array): number {
  if (samples.length === 0) {
    return -100;
  }
  let sumSq = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i];
    sumSq += s * s;
  }
  const rms = Math.sqrt(sumSq / samples.length);
  if (rms <= 1e-10) {
    return -100;
  }
  return 20 * Math.log10(rms);
}
