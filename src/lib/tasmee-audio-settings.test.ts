import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  TASMEE_AUDIO_SETTINGS_STORAGE_KEY,
  loadTasmeeAudioSettings,
  parseTasmeeAudioSettings,
  saveTasmeeNoiseSuppression,
} from "./tasmee-audio-settings.ts";

describe("tasmee-audio-settings", () => {
  it("defaults noise suppression off and parses booleans safely", () => {
    assert.deepEqual(parseTasmeeAudioSettings(null), {
      noiseSuppression: false,
    });
    assert.deepEqual(parseTasmeeAudioSettings("{invalid"), {
      noiseSuppression: false,
    });
    assert.deepEqual(
      parseTasmeeAudioSettings(JSON.stringify({ noiseSuppression: true })),
      { noiseSuppression: true },
    );
    assert.deepEqual(
      parseTasmeeAudioSettings(JSON.stringify({ noiseSuppression: "yes" })),
      { noiseSuppression: false },
    );
  });

  it("loads and saves only noise suppression through provided storage", () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => {
        map.set(key, value);
      },
    };
    assert.deepEqual(loadTasmeeAudioSettings(storage), {
      noiseSuppression: false,
    });
    saveTasmeeNoiseSuppression(true, storage);
    assert.ok(map.has(TASMEE_AUDIO_SETTINGS_STORAGE_KEY));
    assert.deepEqual(loadTasmeeAudioSettings(storage), {
      noiseSuppression: true,
    });
    saveTasmeeNoiseSuppression(false, storage);
    assert.deepEqual(loadTasmeeAudioSettings(storage), {
      noiseSuppression: false,
    });
  });
});
