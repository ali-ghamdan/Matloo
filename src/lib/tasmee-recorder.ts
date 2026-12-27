import type { AudioCaptureConstraints } from "./tasmee-audio-pipeline";

export interface RecordedTasmeeAudio {
  readonly bytes: Uint8Array;
  readonly mimeType: string;
  readonly blobUrl: string;
}

export interface TasmeeRecorderStartOptions {
  readonly stream?: MediaStream;
  readonly constraints?: AudioCaptureConstraints;
}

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
      return true;
    } catch {
      this.cleanupStream();
      return false;
    }
  }

  pause(): void {
    if (this.recorder && this.recorder.state === "recording") {
      try {
        this.recorder.pause();
      } catch {
        // Ignore browser-specific pause errors.
      }
    }
  }

  resume(): void {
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

  private cleanupStream(): void {
    if (this.stream && this.ownsStream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
    }
    this.stream = null;
    this.ownsStream = false;
  }
}
