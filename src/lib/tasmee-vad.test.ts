import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  TASMEE_VAD_SAMPLE_RATE,
  TasmeeVadGate,
  computeFrameRms,
  computeSnrDb,
  computeZeroCrossingRate,
} from "./tasmee-vad.ts";

function makeToneFrame(
  sampleCount: number,
  amplitude: number,
  freqHz = 220,
  sampleRate = TASMEE_VAD_SAMPLE_RATE,
): Float32Array {
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    out[i] = amplitude * Math.sin((2 * Math.PI * freqHz * i) / sampleRate);
  }
  return out;
}

function makeAlternatingNoiseFrame(sampleCount: number, amplitude: number): Float32Array {
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    out[i] = i % 2 === 0 ? amplitude : -amplitude;
  }
  return out;
}

describe("tasmee-vad", () => {
  it("computes RMS, ZCR, and SNR deterministically", () => {
    const tone = makeToneFrame(320, 0.1, 200);
    const rms = computeFrameRms(tone);
    assert.ok(Math.abs(rms - 0.1 / Math.SQRT2) < 0.005);
    assert.ok(computeZeroCrossingRate(tone) < 0.05);
    assert.ok(Math.abs(computeSnrDb(0.1, 0.01) - 20) < 0.01);
  });

  it("calibrates ambient noise floor for 500ms before activating speech detection", () => {
    const vad = new TasmeeVadGate({ calibrationMs: 500 });
    const frameSize = 320; // 20ms at 16kHz -> 25 frames = 500ms

    for (let i = 0; i < 24; i += 1) {
      const res = vad.processFrame(makeToneFrame(frameSize, 0.005, 180));
      assert.equal(res.phase, "calibrating_noise");
      assert.equal(res.isSpeech, false);
      assert.equal(res.framesToEmit.length, 0);
    }

    const finalCal = vad.processFrame(makeToneFrame(frameSize, 0.005, 180));
    assert.equal(finalCal.phase, "active");
    assert.equal(finalCal.calibrationProgress, 1);
    assert.ok(finalCal.noiseFloorRms > 0.003 && finalCal.noiseFloorRms < 0.006);
  });

  it("gates silence frames and adapts noise floor during silence gaps", () => {
    const vad = new TasmeeVadGate({ calibrationMs: 100 });
    const frameSize = 320; // 5 frames = 100ms

    for (let i = 0; i < 5; i += 1) {
      vad.processFrame(makeToneFrame(frameSize, 0.01, 180));
    }

    const initialFloor = vad.getSnapshot().noiseFloorRms;
    for (let i = 0; i < 20; i += 1) {
      const res = vad.processFrame(makeToneFrame(frameSize, 0.001, 180));
      assert.equal(res.isSpeech, false);
      assert.equal(res.framesToEmit.length, 0);
    }

    assert.ok(vad.getSnapshot().noiseFloorRms < initialFloor);
  });

  it("emits pre-roll frames on speech onset and maintains hangover tail", () => {
    const vad = new TasmeeVadGate({
      calibrationMs: 100,
      preRollMs: 80,
      hangoverMs: 60,
    });
    const frameSize = 320; // 20ms

    for (let i = 0; i < 5; i += 1) {
      vad.processFrame(makeToneFrame(frameSize, 0.002, 180));
    }
    for (let i = 0; i < 5; i += 1) {
      vad.processFrame(makeToneFrame(frameSize, 0.002, 180));
    }

    const onset = vad.processFrame(makeToneFrame(frameSize, 0.08, 220));
    assert.equal(onset.isSpeech, true);
    assert.ok(onset.framesToEmit.length >= 2);

    // Drop to silence; hangover of 60ms (3 frames) should keep speech active
    for (let i = 0; i < 3; i += 1) {
      const tail = vad.processFrame(makeToneFrame(frameSize, 0.001, 180));
      assert.equal(tail.isSpeech, true);
      assert.equal(tail.framesToEmit.length, 1);
    }

    const postHangover = vad.processFrame(makeToneFrame(frameSize, 0.001, 180));
    assert.equal(postHangover.isSpeech, false);
    assert.equal(postHangover.framesToEmit.length, 0);
  });

  it("rejects high-ZCR static hiss near threshold", () => {
    const vad = new TasmeeVadGate({ calibrationMs: 100 });
    const frameSize = 320;

    for (let i = 0; i < 5; i += 1) {
      vad.processFrame(makeToneFrame(frameSize, 0.003, 180));
    }

    const hiss = makeAlternatingNoiseFrame(frameSize, 0.008);
    assert.ok(computeZeroCrossingRate(hiss) > 0.9);
    const res = vad.processFrame(hiss);
    assert.equal(res.isSpeech, false);
    assert.equal(res.framesToEmit.length, 0);
  });

  it("flags low-SNR speech as uncertain and summarizes timing windows", () => {
    const vad = new TasmeeVadGate({
      calibrationMs: 100,
      uncertainSnrDb: 10,
      highNoiseFloorRms: 0.02,
      hangoverMs: 0,
      preRollMs: 0,
    });
    const frameSize = 320; // 20ms

    // Calibrate with loud ambient floor (0.04 RMS)
    for (let i = 0; i < 5; i += 1) {
      vad.processFrame(makeToneFrame(frameSize, 0.04, 180));
    }

    // Speech at 100..200ms with moderate SNR over high floor -> uncertain
    for (let i = 0; i < 5; i += 1) {
      const res = vad.processFrame(makeToneFrame(frameSize, 0.14, 220));
      assert.equal(res.isSpeech, true);
      assert.equal(res.isUncertainSignal, true);
    }

    const noisySummary = vad.evaluateWindowSnr(100, 200);
    assert.equal(noisySummary.sampleCount, 5);
    assert.equal(noisySummary.uncertain, true);

    vad.reset();
    assert.equal(vad.getSnapshot().phase, "calibrating_noise");
    assert.equal(vad.getSnapshot().elapsedMs, 0);
  });

  it("exports time-ordered SNR windows distinguishing clean speech from noisy frames", () => {
    const vad = new TasmeeVadGate({ calibrationMs: 100 });
    const frameSize = 320; // 20ms frames at 16kHz

    // Calibration 0..100ms at low amplitude.
    for (let i = 0; i < 5; i += 1) {
      vad.processFrame(makeToneFrame(frameSize, 0.005, 180));
    }
    // Clean loud speech 100..300ms.
    for (let i = 0; i < 10; i += 1) {
      vad.processFrame(makeToneFrame(frameSize, 0.2, 200));
    }
    // Noisy near-floor frames 300..600ms.
    for (let i = 0; i < 15; i += 1) {
      vad.processFrame(makeAlternatingNoiseFrame(frameSize, 0.006));
    }

    const windows = vad.exportSnrWindows(100);
    assert.ok(windows.length >= 4);
    for (let i = 1; i < windows.length; i += 1) {
      assert.ok(windows[i].startMs >= windows[i - 1].startMs);
    }

    const clean = windows.find((w) => w.startMs === 100);
    assert.ok(clean);
    assert.equal(clean.uncertain, false);
    assert.ok(clean.meanSnrDb > 20);
    assert.ok(clean.speechFrameRatio > 0.9);

    const noisy = windows.find((w) => w.startMs === 400);
    assert.ok(noisy);
    assert.equal(noisy.uncertain, true);
  });
});
