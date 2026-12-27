import assert from "node:assert/strict";
import test from "node:test";
import {
  TASMEE_TARGET_SAMPLE_RATE,
  buildTasmeeCaptureConstraints,
  computeRmsDb,
  downmixToMono,
  encodePcm16Wav,
  float32ToPcm16,
  resampleLinearTo16k,
} from "./tasmee-audio-pipeline.ts";

test("downmixToMono averages stereo channels and copies mono", () => {
  const empty = downmixToMono([]);
  assert.equal(empty.length, 0);

  const monoIn = new Float32Array([0.25, -0.5]);
  const monoOut = downmixToMono([monoIn]);
  assert.deepEqual(Array.from(monoOut), [0.25, -0.5]);

  const left = new Float32Array([0.8, -0.4, 0.0]);
  const right = new Float32Array([0.2, 0.4, -0.6]);
  const mixed = downmixToMono([left, right]);
  assert.equal(mixed.length, 3);
  assert.ok(Math.abs(mixed[0] - 0.5) < 1e-6);
  assert.ok(Math.abs(mixed[1] - 0.0) < 1e-6);
  assert.ok(Math.abs(mixed[2] - -0.3) < 1e-6);
});

test("resampleLinearTo16k preserves 16kHz and downsamples 48kHz and 44.1kHz", () => {
  assert.equal(resampleLinearTo16k(new Float32Array(0), 48_000).length, 0);
  assert.equal(resampleLinearTo16k(new Float32Array([0.5]), 0).length, 0);

  const native16k = new Float32Array([0.1, -0.2, 0.3, -0.4]);
  const idOut = resampleLinearTo16k(native16k, TASMEE_TARGET_SAMPLE_RATE);
  assert.deepEqual(Array.from(idOut), Array.from(native16k));

  const src48k = new Float32Array(480);
  for (let i = 0; i < src48k.length; i += 1) {
    src48k[i] = i / 480;
  }
  const outFrom48k = resampleLinearTo16k(src48k, 48_000);
  assert.equal(outFrom48k.length, 160);
  assert.ok(Math.abs(outFrom48k[0] - 0.0) < 1e-5);
  assert.ok(Math.abs(outFrom48k[80] - 0.5) < 1e-3);

  const src44k = new Float32Array(441);
  const outFrom44k = resampleLinearTo16k(src44k, 44_100);
  assert.equal(outFrom44k.length, 160);
});

test("float32ToPcm16 clamps out-of-range samples and scales correctly", () => {
  const pcm = float32ToPcm16(new Float32Array([-1.5, -1.0, 0.0, 1.0, 1.5]));
  assert.deepEqual(Array.from(pcm), [-32_768, -32_768, 0, 32_767, 32_767]);
});

test("encodePcm16Wav writes a mono 16-bit RIFF/WAVE header and samples", () => {
  const wav = encodePcm16Wav(new Float32Array([0, 1, -1]), 16_000);
  assert.equal(wav.byteLength, 44 + 3 * 2);
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  assert.equal(String.fromCharCode(...wav.slice(0, 4)), "RIFF");
  assert.equal(String.fromCharCode(...wav.slice(8, 12)), "WAVE");
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint32(24, true), 16_000);
  assert.equal(view.getUint32(40, true), 6);
  assert.equal(view.getInt16(44, true), 0);
  assert.equal(view.getInt16(46, true), 32_767);
  assert.equal(view.getInt16(48, true), -32_768);
});

test("computeRmsDb returns -100 for silence and 0 dBFS for full-scale DC", () => {
  assert.equal(computeRmsDb(new Float32Array(0)), -100);
  assert.equal(computeRmsDb(new Float32Array([0, 0, 0, 0])), -100);
  const fullScale = new Float32Array([1, 1, 1, 1]);
  assert.ok(Math.abs(computeRmsDb(fullScale) - 0) < 1e-6);
});

test("buildTasmeeCaptureConstraints toggles only noise suppression", () => {
  assert.deepEqual(buildTasmeeCaptureConstraints(false), {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
  });
  assert.deepEqual(buildTasmeeCaptureConstraints(true), {
    echoCancellation: false,
    noiseSuppression: true,
    autoGainControl: false,
  });
});
