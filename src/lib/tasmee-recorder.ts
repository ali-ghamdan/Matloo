import {
  resampleLinearTo16k,
  type AudioCaptureConstraints,
} from "./tasmee-audio-pipeline";

export interface RecordedTasmeeAudio {
  readonly bytes: Uint8Array;
  readonly mimeType: string;
  readonly blobUrl: string;
}

export interface TasmeeRecorderStartOptions {
  readonly stream?: MediaStream;
  readonly constraints?: AudioCaptureConstraints;
  readonly onPcmFrame?: (frame16k: Float32Array) => void;
}

const VAD_FRAME_SAMPLES_16K = 320; // 20ms at 16kHz

const PREFERRED_MIME_TYPES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/mp4",
] as const;

export class TasmeeVoiceRecorder {
  private stream: MediaStream | null = null;
  private ownsStream = false;
  private recorder: MediaRecorder | null = null;
  private chunks: BlobPart[] = [];
  private mimeType = "audio/webm";
  private stopped = false;
  private paused = false;
  private vadAudioCtx: AudioContext | null = null;
  private vadSource: MediaStreamAudioSourceNode | null = null;
  private vadProcessor: ScriptProcessorNode | null = null;
  private vadRemainder = new Float32Array(0);

  async start(options: TasmeeRecorderStartOptions = {}): Promise<boolean> {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      return false;
    }

    try {
      const constraints = options.constraints ?? {};
      const stream =
        options.stream ??
        (await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: constraints.echoCancellation ?? false,
            noiseSuppression: constraints.noiseSuppression ?? false,
            autoGainControl: constraints.autoGainControl ?? false,
          },
        }));
      if (this.stopped) {
        if (!options.stream) {
          for (const track of stream.getTracks()) {
            track.stop();
          }
        }
        return false;
      }
      const supportedMime = PREFERRED_MIME_TYPES.find((mime) =>
        MediaRecorder.isTypeSupported(mime),
      );
      const recorder = supportedMime
        ? new MediaRecorder(stream, { mimeType: supportedMime })
        : new MediaRecorder(stream);

      this.stream = stream;
      this.ownsStream = !options.stream;
      this.recorder = recorder;
      this.mimeType = recorder.mimeType || supportedMime || "audio/webm";
      this.chunks = [];
      this.stopped = false;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          this.chunks.push(event.data);
        }
      };

      recorder.start(500);
      this.paused = false;
      if (options.onPcmFrame && typeof AudioContext !== "undefined") {
        this.attachVadTap(stream, options.onPcmFrame);
      }
      return true;
    } catch {
      this.cleanupStream();
      return false;
    }
  }

  pause(): void {
    this.paused = true;
    if (this.recorder && this.recorder.state === "recording") {
      try {
        this.recorder.pause();
      } catch {
        // Ignore browser-specific pause errors.
      }
    }
  }

  resume(): void {
    this.paused = false;
    if (this.recorder && this.recorder.state === "paused") {
      try {
        this.recorder.resume();
      } catch {
        // Ignore browser-specific resume errors.
      }
    }
  }

  async stop(): Promise<RecordedTasmeeAudio | null> {
    if (this.stopped) {
      return null;
    }
    this.stopped = true;

    const recorder = this.recorder;
    if (!recorder) {
      this.cleanupStream();
      return null;
    }

    if (recorder.state !== "inactive") {
      await new Promise<void>((resolve) => {
        const onStop = () => resolve();
        recorder.addEventListener("stop", onStop, { once: true });
        try {
          recorder.stop();
        } catch {
          resolve();
        }
      });
    }

    this.cleanupStream();
    this.recorder = null;

    if (this.chunks.length === 0) {
      return null;
    }

    const blob = new Blob(this.chunks, { type: this.mimeType });
    this.chunks = [];
    if (blob.size === 0) {
      return null;
    }

    const buffer = await blob.arrayBuffer();
    return {
      bytes: new Uint8Array(buffer),
      mimeType: this.mimeType,
      blobUrl: URL.createObjectURL(blob),
    };
  }

  private attachVadTap(
    stream: MediaStream,
    onPcmFrame: (frame16k: Float32Array) => void,
  ): void {
    try {
      const ctx = new AudioContext();
      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(2048, 1, 1);
      this.vadRemainder = new Float32Array(0);
      processor.onaudioprocess = (ev) => {
        if (this.stopped || this.paused) {
          return;
        }
        const channel = ev.inputBuffer.getChannelData(0);
        const resampled = resampleLinearTo16k(channel, ctx.sampleRate);
        const merged = new Float32Array(
          this.vadRemainder.length + resampled.length,
        );
        merged.set(this.vadRemainder, 0);
        merged.set(resampled, this.vadRemainder.length);
        let offset = 0;
        while (offset + VAD_FRAME_SAMPLES_16K <= merged.length) {
          onPcmFrame(merged.slice(offset, offset + VAD_FRAME_SAMPLES_16K));
          offset += VAD_FRAME_SAMPLES_16K;
        }
        this.vadRemainder = merged.slice(offset);
      };
      source.connect(processor);
      processor.connect(ctx.destination);
      this.vadAudioCtx = ctx;
      this.vadSource = source;
      this.vadProcessor = processor;
    } catch {
      this.detachVadTap();
    }
  }

  private detachVadTap(): void {
    if (this.vadProcessor) {
      this.vadProcessor.onaudioprocess = null;
      try {
        this.vadProcessor.disconnect();
      } catch {
        // Ignore disconnect errors.
      }
      this.vadProcessor = null;
    }
    if (this.vadSource) {
      try {
        this.vadSource.disconnect();
      } catch {
        // Ignore disconnect errors.
      }
      this.vadSource = null;
    }
    if (this.vadAudioCtx) {
      void this.vadAudioCtx.close().catch(() => {});
      this.vadAudioCtx = null;
    }
    this.vadRemainder = new Float32Array(0);
  }

  private cleanupStream(): void {
    this.detachVadTap();
    if (this.stream && this.ownsStream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
    }
    this.stream = null;
    this.ownsStream = false;
  }
}
