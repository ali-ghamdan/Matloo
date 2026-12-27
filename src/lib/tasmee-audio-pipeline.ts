/// <reference lib="dom" />
export const TASMEE_TARGET_SAMPLE_RATE = 16_000;

export interface AudioCaptureConstraints {
  readonly echoCancellation?: boolean;
  readonly noiseSuppression?: boolean;
  readonly autoGainControl?: boolean;
}

/**
 * Builds recorder constraints with only optional background noise suppression;
 * echo cancellation and auto gain stay off to preserve hamza onsets and madd.
 */
export function buildTasmeeCaptureConstraints(
  noiseSuppression: boolean,
): Required<AudioCaptureConstraints> {
  return {
    echoCancellation: false,
    noiseSuppression: noiseSuppression === true,
    autoGainControl: false,
  };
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

/**
 * Encodes mono float samples as a 16-bit PCM RIFF/WAVE byte array.
 */
export function encodePcm16Wav(
  samples: Float32Array,
  sampleRate: number,
): Uint8Array {
  const pcm = float32ToPcm16(samples);
  const rate = Math.max(1, Math.round(sampleRate));
  const dataBytes = pcm.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };
  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, "data");
  view.setUint32(40, dataBytes, true);
  let offset = 44;
  for (let i = 0; i < pcm.length; i += 1) {
    view.setInt16(offset, pcm[i], true);
    offset += 2;
  }
  return new Uint8Array(buffer);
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
