/// <reference lib="dom" />
export const TASMEE_TARGET_SAMPLE_RATE = 16_000;
export const TASMEE_WORKLET_NAME = "tasmee-pcm-processor";
export const TASMEE_WORKLET_URL = "/worklets/tasmee-pcm-processor.js";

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

export interface TasmeeAudioPipelineOptions {
  readonly workletUrl?: string;
  readonly constraints?: AudioCaptureConstraints;
  readonly stream?: MediaStream;
  readonly onFrame?: (
    frame16k: Float32Array,
    meta: TasmeeAudioFrameMeta,
  ) => void;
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

interface WorkletPcmMessage {
  type?: unknown;
  samples?: unknown;
  sampleRate?: unknown;
}

export class TasmeeAudioPipeline {
  private stream: MediaStream | null = null;
  private ownsStream = false;
  private audioContext: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private muteGainNode: GainNode | null = null;
  private running = false;

  get mediaStream(): MediaStream | null {
    return this.stream;
  }

  async start(options: TasmeeAudioPipelineOptions = {}): Promise<boolean> {
    if (this.running) {
      return true;
    }
    if (
      typeof window === "undefined" ||
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof AudioContext === "undefined" ||
      typeof AudioWorkletNode === "undefined"
    ) {
      return false;
    }

    try {
      const constraints = options.constraints ?? {};
      const stream =
        options.stream ??
        (await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: { ideal: 1 },
            sampleRate: { ideal: TASMEE_TARGET_SAMPLE_RATE },
            echoCancellation: constraints.echoCancellation ?? true,
            noiseSuppression: constraints.noiseSuppression ?? true,
            autoGainControl: constraints.autoGainControl ?? true,
          },
        }));

      this.stream = stream;
      this.ownsStream = !options.stream;

      let ctx: AudioContext;
      try {
        ctx = new AudioContext({ sampleRate: TASMEE_TARGET_SAMPLE_RATE });
      } catch {
        ctx = new AudioContext();
      }
      this.audioContext = ctx;

      if (ctx.state === "suspended") {
        await ctx.resume();
      }

      const workletUrl = options.workletUrl ?? TASMEE_WORKLET_URL;
      await ctx.audioWorklet.addModule(workletUrl);

      const sourceNode = ctx.createMediaStreamSource(stream);
      const workletNode = new AudioWorkletNode(ctx, TASMEE_WORKLET_NAME, {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
      });
      const muteGainNode = ctx.createGain();
      muteGainNode.gain.value = 0;

      workletNode.port.onmessage = (event: MessageEvent<WorkletPcmMessage>) => {
        const data = event.data;
        if (!data || data.type !== "pcm" || !(data.samples instanceof Float32Array)) {
          return;
        }
        const sourceRate =
          typeof data.sampleRate === "number" && data.sampleRate > 0
            ? data.sampleRate
            : ctx.sampleRate;
        const frame16k = resampleLinearTo16k(data.samples, sourceRate);
        const rmsDb = computeRmsDb(frame16k);
        options.onFrame?.(frame16k, {
          sourceSampleRate: sourceRate,
          targetSampleRate: TASMEE_TARGET_SAMPLE_RATE,
          rmsDb,
        });
      };

      sourceNode.connect(workletNode);
      workletNode.connect(muteGainNode);
      muteGainNode.connect(ctx.destination);

      this.sourceNode = sourceNode;
      this.workletNode = workletNode;
      this.muteGainNode = muteGainNode;
      this.running = true;
      return true;
    } catch {
      await this.stop();
      return false;
    }
  }

  pause(): void {
    this.workletNode?.port.postMessage({ type: "pause" });
  }

  resume(): void {
    this.workletNode?.port.postMessage({ type: "resume" });
  }

  async stop(): Promise<void> {
    this.running = false;

    if (this.workletNode) {
      try {
        this.workletNode.port.postMessage({ type: "stop" });
      } catch {
        // Ignore closed MessagePort errors.
      }
      this.workletNode.port.onmessage = null;
      this.workletNode.disconnect();
      this.workletNode = null;
    }

    if (this.sourceNode) {
      this.sourceNode.disconnect();
      this.sourceNode = null;
    }

    if (this.muteGainNode) {
      this.muteGainNode.disconnect();
      this.muteGainNode = null;
    }

    if (this.audioContext) {
      await this.audioContext.close().catch(() => {});
      this.audioContext = null;
    }

    if (this.stream && this.ownsStream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
    }
    this.stream = null;
    this.ownsStream = false;
  }
}
