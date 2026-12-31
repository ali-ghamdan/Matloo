import { useCallback, useEffect, useState } from "react";
import {
  clearAllColorOverrides,
  clearColorOverride,
  DEFAULT_TAJWEED_SETTINGS,
  loadTajweedSettings,
  parseTajweedSettings,
  setColorOverride,
  setTajweedScheme,
  TAJWEED_SETTINGS_STORAGE_KEY,
  type TajweedSchemeId,
  type TajweedSettings,
} from "@/lib/tajweed-settings";

function readStoredSettings(): TajweedSettings {
  if (typeof window === "undefined") {
    return { ...DEFAULT_TAJWEED_SETTINGS, colorOverrides: {} };
  }
  try {
    return loadTajweedSettings(window.localStorage);
  } catch {
    return { ...DEFAULT_TAJWEED_SETTINGS, colorOverrides: {} };
  }
}

function persistSettings(next: TajweedSettings): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(
      TAJWEED_SETTINGS_STORAGE_KEY,
      JSON.stringify(next),
    );
  } catch {
    // Ignore quota/storage failures.
  }
}

export function useTajweedSettings() {
  const [settings, setSettingsState] =
    useState<TajweedSettings>(readStoredSettings);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const handleStorage = (event: StorageEvent) => {
      if (
        event.key !== TAJWEED_SETTINGS_STORAGE_KEY ||
        event.newValue === null
      ) {
        return;
      }
      setSettingsState(parseTajweedSettings(event.newValue));
    };
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener("storage", handleStorage);
    };
  }, []);

  const setSettings = useCallback((next: TajweedSettings) => {
    setSettingsState(next);
    persistSettings(next);
  }, []);

  const setFamilyColor = useCallback((familyId: string, hex: string) => {
    setSettingsState((prev) => {
      const next = setColorOverride(prev, familyId, hex);
      if (next !== prev) {
        persistSettings(next);
      }
      return next;
    });
  }, []);

  const resetFamilyColor = useCallback((familyId: string) => {
    setSettingsState((prev) => {
      const next = clearColorOverride(prev, familyId);
      if (next !== prev) {
        persistSettings(next);
      }
      return next;
    });
  }, []);

  const resetAllColors = useCallback(() => {
    setSettingsState((prev) => {
      const next = clearAllColorOverrides(prev);
      if (next !== prev) {
        persistSettings(next);
      }
      return next;
    });
  }, []);

  const setScheme = useCallback((scheme: TajweedSchemeId) => {
    setSettingsState((prev) => {
      const next = setTajweedScheme(prev, scheme);
      if (next !== prev) {
        persistSettings(next);
      }
      return next;
    });
  }, []);

  return {
    settings,
    setSettings,
    setFamilyColor,
    resetFamilyColor,
    resetAllColors,
    setScheme,
  };
}
