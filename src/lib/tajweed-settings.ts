export interface TajweedSettings {
  readonly colorOverrides: Readonly<Record<string, string>>;
}

export const TAJWEED_SETTINGS_STORAGE_KEY = "matloo.tajweedSettings.v1";

export const DEFAULT_TAJWEED_SETTINGS: TajweedSettings = {
  colorOverrides: {},
};

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && HEX_COLOR_RE.test(value);
}

export function parseTajweedSettings(raw: string | null): TajweedSettings {
  if (!raw) {
    return { colorOverrides: {} };
  }
  try {
    const parsed = JSON.parse(raw) as {
      colorOverrides?: unknown;
    } | null;
    if (!parsed || typeof parsed !== "object") {
      return { colorOverrides: {} };
    }
    const overrides: Record<string, string> = {};
    if (
      parsed.colorOverrides &&
      typeof parsed.colorOverrides === "object" &&
      !Array.isArray(parsed.colorOverrides)
    ) {
      for (const [familyId, value] of Object.entries(
        parsed.colorOverrides as Record<string, unknown>,
      )) {
        if (isHexColor(value)) {
          overrides[familyId] = value.toUpperCase();
        }
      }
    }
    return {
      colorOverrides: overrides,
    };
  } catch {
    return { colorOverrides: {} };
  }
}

export function resolveFamilyColor(
  family: {
    id: string;
    darkColor: string;
    lightColor: string;
    sepiaColor?: string;
  },
  isDarkTheme: boolean,
  overrides?: Readonly<Record<string, string>>,
  isSepiaTheme = false,
): string {
  return (
    overrides?.[family.id] ??
    (isDarkTheme
      ? family.darkColor
      : isSepiaTheme && family.sepiaColor
        ? family.sepiaColor
        : family.lightColor)
  );
}

export function setColorOverride(
  settings: TajweedSettings,
  familyId: string,
  color: string,
): TajweedSettings {
  if (!isHexColor(color)) {
    return settings;
  }
  const normalized = color.toUpperCase();
  if (settings.colorOverrides[familyId] === normalized) {
    return settings;
  }
  return {
    ...settings,
    colorOverrides: {
      ...settings.colorOverrides,
      [familyId]: normalized,
    },
  };
}

export function clearColorOverride(
  settings: TajweedSettings,
  familyId: string,
): TajweedSettings {
  if (!(familyId in settings.colorOverrides)) {
    return settings;
  }
  const next = { ...settings.colorOverrides };
  delete next[familyId];
  return {
    ...settings,
    colorOverrides: next,
  };
}

export function clearAllColorOverrides(
  settings: TajweedSettings,
): TajweedSettings {
  if (Object.keys(settings.colorOverrides).length === 0) {
    return settings;
  }
  return {
    ...settings,
    colorOverrides: {},
  };
}
