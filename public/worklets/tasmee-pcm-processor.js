class TasmeePcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.paused = false;
    this.stopped = false;

    this.port.onmessage = (event) => {
      const data = event.data;
      if (!data || typeof data.type !== "string") {
        return;
      }
      if (data.type === "pause") {
        this.paused = true;
      } else if (data.type === "resume") {
        this.paused = false;
      } else if (data.type === "stop") {
        this.stopped = true;
      }
    };
  }

  process(inputs) {
    if (this.stopped) {
      return false;
    }
    if (this.paused) {
      return true;
    }

    const input = inputs[0];
    if (!input || input.length === 0) {
      return true;
    }

    const firstChannel = input[0];
    if (!firstChannel || firstChannel.length === 0) {
      return true;
    }

    const frameCount = firstChannel.length;
    const channelCount = input.length;
    const mono = new Float32Array(frameCount);

    if (channelCount === 1) {
      mono.set(firstChannel);
    } else {
      for (let i = 0; i < frameCount; i += 1) {
        let sum = 0;
        for (let ch = 0; ch < channelCount; ch += 1) {
          sum += input[ch][i] ?? 0;
        }
        mono[i] = sum / channelCount;
      }
    }

    this.port.postMessage(
      {
        type: "pcm",
        samples: mono,
        sampleRate,
      },
      [mono.buffer],
    );

    return true;
  }
}

registerProcessor("tasmee-pcm-processor", TasmeePcmProcessor);
