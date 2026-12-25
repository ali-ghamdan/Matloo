import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import {
  clampUiZoom,
  DISPLAY_SETTINGS_STORAGE_KEY,
  getThemeColorHexForTheme,
  isDarkResolvedTheme,
  parseDisplaySettings,
  resolveTheme,
  UI_ZOOM_DEFAULT,
  UI_ZOOM_STEP,
  type DisplaySettings,
  type ResolvedTheme,
  type ThemePreference,
} from "@/lib/display-settings";

function readSystemPrefersDark(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) {
    return true;
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function loadInitialSettings(): DisplaySettings {
  if (typeof window === "undefined") {
    return parseDisplaySettings(null);
  }
  try {
    return parseDisplaySettings(
      window.localStorage.getItem(DISPLAY_SETTINGS_STORAGE_KEY),
    );
  } catch {
    return parseDisplaySettings(null);
  }
}

export interface DisplaySettingsController {
  themePreference: ThemePreference;
  resolvedTheme: ResolvedTheme;
  uiZoom: number;
  setThemePreference: (theme: ThemePreference) => void;
  setUiZoom: (zoom: number) => void;
  stepUiZoom: (direction: 1 | -1) => void;
  resetUiZoom: () => void;
}

export function useDisplaySettings(): DisplaySettingsController {
  const [settings, setSettings] = useState<DisplaySettings>(loadInitialSettings);
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(
    readSystemPrefersDark,
  );

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) {
      return;
    }
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const handleChange = (event: MediaQueryListEvent) => {
      setSystemPrefersDark(event.matches);
    };
    media.addEventListener("change", handleChange);
    return () => {
      media.removeEventListener("change", handleChange);
    };
  }, []);

  const resolvedTheme = resolveTheme(settings.theme, systemPrefersDark);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = resolvedTheme;
    root.classList.toggle("dark", isDarkResolvedTheme(resolvedTheme));
    root.classList.toggle("sepia", resolvedTheme === "sepia");
    const themeColor = getThemeColorHexForTheme(resolvedTheme);
    let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "theme-color";
      document.head.appendChild(meta);
    }
    meta.content = themeColor;
  }, [resolvedTheme]);

  useLayoutEffect(() => {
    document.documentElement.style.fontSize = `${Math.round(settings.uiZoom * 100)}%`;
  }, [settings.uiZoom]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        DISPLAY_SETTINGS_STORAGE_KEY,
        JSON.stringify(settings),
      );
    } catch {
      // Ignore storage quota / privacy mode errors.
    }
  }, [settings]);

  const setThemePreference = useCallback((theme: ThemePreference) => {
    setSettings((prev) => ({ ...prev, theme }));
  }, []);

  const stepUiZoom = useCallback((direction: 1 | -1) => {
    setSettings((prev) => ({
      ...prev,
      uiZoom: clampUiZoom(prev.uiZoom + direction * UI_ZOOM_STEP),
    }));
  }, []);

  const setUiZoom = useCallback((zoom: number) => {
    setSettings((prev) => ({ ...prev, uiZoom: clampUiZoom(zoom) }));
  }, []);

  const resetUiZoom = useCallback(() => {
    setSettings((prev) => ({ ...prev, uiZoom: UI_ZOOM_DEFAULT }));
  }, []);

  return {
    themePreference: settings.theme,
    resolvedTheme,
    uiZoom: settings.uiZoom,
    setThemePreference,
    setUiZoom,
    stepUiZoom,
    resetUiZoom,
  };
}
