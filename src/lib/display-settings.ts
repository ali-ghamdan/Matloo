export type ThemePreference = "system" | "dark" | "oled" | "light" | "sepia";
export type ResolvedTheme = "dark" | "oled" | "light" | "sepia";

export interface DisplaySettings {
  theme: ThemePreference;
  uiZoom: number;
}

export const DISPLAY_SETTINGS_STORAGE_KEY = "matloo.displaySettings.v1";

export const UI_ZOOM_MIN = 0.8;
export const UI_ZOOM_MAX = 1.4;
export const UI_ZOOM_STEP = 0.05;
export const UI_ZOOM_DEFAULT = 1.0;

export const DEFAULT_DISPLAY_SETTINGS: DisplaySettings = {
  theme: "dark",
  uiZoom: UI_ZOOM_DEFAULT,
};

export function clampUiZoom(value: number): number {
  if (!Number.isFinite(value)) return UI_ZOOM_DEFAULT;
  const rounded = Math.round(value * 100) / 100;
  return Math.min(UI_ZOOM_MAX, Math.max(UI_ZOOM_MIN, rounded));
}

export function isThemePreference(value: unknown): value is ThemePreference {
  return (
    value === "system" ||
    value === "dark" ||
    value === "oled" ||
    value === "light" ||
    value === "sepia"
  );
}

export function resolveTheme(
  preference: ThemePreference,
  prefersDark: boolean,
): ResolvedTheme {
  if (preference === "system") {
    return prefersDark ? "dark" : "light";
  }
  return preference;
}

export function isDarkResolvedTheme(theme: ResolvedTheme): boolean {
  return theme === "dark" || theme === "oled";
}

export function getThemeColorHexForTheme(theme: ResolvedTheme): string {
  switch (theme) {
    case "oled":
      return "#000000";
    case "light":
      return "#F7F7F5";
    case "sepia":
      return "#ECE1D2";
    case "dark":
    default:
      return "#121110";
  }
}

export function getMushafInkHexForTheme(theme: ResolvedTheme): string {
  switch (theme) {
    case "oled":
      return "#EDE6D9";
    case "light":
      return "#1A1917";
    case "sepia":
      return "#271B12";
    case "dark":
    default:
      return "#EDE6D9";
  }
}

export function getTasmeeMaskBlockColorForTheme(theme: ResolvedTheme): string {
  switch (theme) {
    case "oled":
      return "#141414";
    case "light":
      return "#E5E5E5";
    case "sepia":
      return "#E5DBCD";
    case "dark":
    default:
      return "#2A2622";
  }
}

export function getAudioActiveColorForTheme(theme: ResolvedTheme): string {
  return isDarkResolvedTheme(theme) ? "#00C8FF" : "#0284C7";
}

export function getSelectionHighlightBandForTheme(theme: ResolvedTheme): string {
  switch (theme) {
    case "light":
      return "#10B9814D";
    case "sepia":
      return "#0D948852";
    case "oled":
    case "dark":
    default:
      return "#3D997840";
  }
}

export function getShineBaseHexForTheme(theme: ResolvedTheme): string {
  return isDarkResolvedTheme(theme) ? "#4BB58E" : "#059669";
}

export function parseDisplaySettings(raw: string | null): DisplaySettings {
  if (!raw) return { ...DEFAULT_DISPLAY_SETTINGS };
  try {
    const parsed = JSON.parse(raw) as Partial<DisplaySettings> | null;
    if (!parsed || typeof parsed !== "object") {
      return { ...DEFAULT_DISPLAY_SETTINGS };
    }
    return {
      theme: isThemePreference(parsed.theme)
        ? parsed.theme
        : DEFAULT_DISPLAY_SETTINGS.theme,
      uiZoom:
        typeof parsed.uiZoom === "number"
          ? clampUiZoom(parsed.uiZoom)
          : UI_ZOOM_DEFAULT,
    };
  } catch {
    return { ...DEFAULT_DISPLAY_SETTINGS };
  }
}
