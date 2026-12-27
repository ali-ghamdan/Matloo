export const TASMEE_AUDIO_SETTINGS_STORAGE_KEY =
  "matloo.tasmee.audioSettings.v1";

export interface TasmeeAudioSettings {
  readonly noiseSuppression: boolean;
}

export const DEFAULT_TASMEE_AUDIO_SETTINGS: TasmeeAudioSettings = {
  noiseSuppression: false,
};

interface ReadableStorage {
  getItem(key: string): string | null;
}

interface WritableStorage {
  setItem(key: string, value: string): void;
}

function resolveWindowStorage(): (ReadableStorage & WritableStorage) | null {
  return typeof window !== "undefined" ? window.localStorage : null;
}

export function parseTasmeeAudioSettings(
  raw: string | null,
): TasmeeAudioSettings {
  if (!raw) {
    return { ...DEFAULT_TASMEE_AUDIO_SETTINGS };
  }
  try {
    const parsed = JSON.parse(raw) as { noiseSuppression?: unknown } | null;
    return {
      noiseSuppression: parsed?.noiseSuppression === true,
    };
  } catch {
    return { ...DEFAULT_TASMEE_AUDIO_SETTINGS };
  }
}

export function loadTasmeeAudioSettings(
  storage?: ReadableStorage | null,
): TasmeeAudioSettings {
  const store = storage === undefined ? resolveWindowStorage() : storage;
  try {
    return parseTasmeeAudioSettings(
      store?.getItem(TASMEE_AUDIO_SETTINGS_STORAGE_KEY) ?? null,
    );
  } catch {
    return { ...DEFAULT_TASMEE_AUDIO_SETTINGS };
  }
}

export function saveTasmeeNoiseSuppression(
  noiseSuppression: boolean,
  storage?: WritableStorage | null,
): void {
  const store = storage === undefined ? resolveWindowStorage() : storage;
  try {
    store?.setItem(
      TASMEE_AUDIO_SETTINGS_STORAGE_KEY,
      JSON.stringify({ noiseSuppression: noiseSuppression === true }),
    );
  } catch {
    // Ignore storage failures (private mode/quota); setting stays session-local.
  }
}
