import { useCallback, useState } from "react";
import {
  DEFAULT_TAJWEED_SETTINGS,
  parseTajweedSettings,
  TAJWEED_SETTINGS_STORAGE_KEY,
  type TajweedSettings,
} from "@/lib/tajweed-settings";

function readStoredSettings(): TajweedSettings {
  if (typeof window === "undefined") {
    return DEFAULT_TAJWEED_SETTINGS;
  }
  return parseTajweedSettings(
    window.localStorage.getItem(TAJWEED_SETTINGS_STORAGE_KEY),
  );
}

export function useTajweedSettings() {
  const [settings, setSettingsState] =
    useState<TajweedSettings>(readStoredSettings);

  const setSettings = useCallback((next: TajweedSettings) => {
    setSettingsState(next);
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(
          TAJWEED_SETTINGS_STORAGE_KEY,
          JSON.stringify(next),
        );
      } catch {
        // Ignore quota/storage failures.
      }
    }
  }, []);

  return { settings, setSettings };
}
