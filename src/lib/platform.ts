import { invoke, isTauri } from "@tauri-apps/api/core";

let cachedPlatform: string | null = null;
let inFlight: Promise<string> | null = null;

export function initRuntimePlatform(): Promise<string> {
  if (cachedPlatform !== null) {
    return Promise.resolve(cachedPlatform);
  }
  if (inFlight) {
    return inFlight;
  }
  if (!isTauri()) {
    cachedPlatform = "unknown";
    return Promise.resolve(cachedPlatform);
  }
  inFlight = invoke<string>("get_runtime_platform")
    .then((platform) => {
      cachedPlatform = platform;
      return platform;
    })
    .catch(() => {
      cachedPlatform = "unknown";
      return cachedPlatform;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

export function isAndroidRuntime(): boolean {
  return cachedPlatform === "android";
}

export function supportsNativeAudioStream(): boolean {
  return isTauri() && !isAndroidRuntime();
}
