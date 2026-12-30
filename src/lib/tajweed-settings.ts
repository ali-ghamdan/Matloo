export type TajweedSchemeId = "classic" | "dar-al-maarifa";
export type TajweedSchemeSource = "default" | "migrated-v1" | "user";

export interface TajweedSettings {
  readonly colorOverrides: Readonly<Record<string, string>>;
  readonly scheme: TajweedSchemeId;
  readonly schemeSource: TajweedSchemeSource;
}

/** Legacy key: read only during one-way migration and never deleted. */
export const LEGACY_TAJWEED_SETTINGS_STORAGE_KEY = "matloo.tajweedSettings.v1";
export const TAJWEED_SETTINGS_STORAGE_KEY = "matloo.tajweedSettings.v2";

export const DEFAULT_TAJWEED_SETTINGS: TajweedSettings = {
  colorOverrides: {},
  scheme: "dar-al-maarifa",
  schemeSource: "default",
};

export function isTajweedSchemeId(value: unknown): value is TajweedSchemeId {
  return value === "classic" || value === "dar-al-maarifa";
}

export function isTajweedSchemeSource(
  value: unknown,
): value is TajweedSchemeSource {
  return (
    value === "default" || value === "migrated-v1" || value === "user"
  );
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && HEX_COLOR_RE.test(value);
}

function defaultSettings(): TajweedSettings {
  return {
    colorOverrides: {},
    scheme: DEFAULT_TAJWEED_SETTINGS.scheme,
    schemeSource: "default",
  };
}

function parseColorOverrides(parsed: Record<string, unknown>): Record<string, string> {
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
  return overrides;
}

function isJsonObject(raw: string): boolean {
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed);
  } catch {
    return false;
  }
}

export function parseTajweedSettings(raw: string | null): TajweedSettings {
  if (!raw) {
    return defaultSettings();
  }
  try {
    const parsed = JSON.parse(raw) as {
      colorOverrides?: unknown;
      scheme?: unknown;
      schemeSource?: unknown;
    } | null;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return defaultSettings();
    }
    const colorOverrides = parseColorOverrides(parsed);
    if (!isTajweedSchemeId(parsed.scheme)) {
      return {
        colorOverrides,
        scheme: DEFAULT_TAJWEED_SETTINGS.scheme,
        schemeSource: "default",
      };
    }
    return {
      colorOverrides,
      scheme: parsed.scheme,
      schemeSource: isTajweedSchemeSource(parsed.schemeSource)
        ? parsed.schemeSource
        : "user",
    };
  } catch {
    return defaultSettings();
  }
}

/**
 * Converts a legacy v1 value. An explicit v1 scheme (including "classic") is
 * preserved; a missing/unknown scheme falls back to the new default. Returns
 * null only when the raw value is not a JSON object (corrupt).
 */
export function migrateLegacyTajweedSettings(
  raw: string | null,
): TajweedSettings | null {
  if (raw === null) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as {
      colorOverrides?: unknown;
      scheme?: unknown;
    } | null;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const colorOverrides = parseColorOverrides(parsed);
    return {
      colorOverrides,
      scheme: isTajweedSchemeId(parsed.scheme)
        ? parsed.scheme
        : DEFAULT_TAJWEED_SETTINGS.scheme,
      schemeSource: "migrated-v1",
    };
  } catch {
    return null;
  }
}

/**
 * Reads v2 first; if absent/corrupt, migrates v1 and writes v2 BEFORE any
 * cleanup. The legacy v1 key is intentionally left in place for downgrade
 * safety (no cleanup is performed). Persisting the default on a fresh
 * install also makes the v2 key authoritative going forward.
 */
export function loadTajweedSettings(
  storage: Pick<Storage, "getItem" | "setItem">,
): TajweedSettings {
  const currentRaw = storage.getItem(TAJWEED_SETTINGS_STORAGE_KEY);
  if (currentRaw !== null && isJsonObject(currentRaw)) {
    return parseTajweedSettings(currentRaw);
  }

  const legacyRaw = storage.getItem(LEGACY_TAJWEED_SETTINGS_STORAGE_KEY);
  const migrated =
    legacyRaw !== null ? migrateLegacyTajweedSettings(legacyRaw) : null;
  const next = migrated ?? defaultSettings();
  try {
    storage.setItem(TAJWEED_SETTINGS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore quota/privacy failures; settings remain usable in memory.
  }
  return next;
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

export function setTajweedScheme(
  settings: TajweedSettings,
  scheme: TajweedSchemeId,
): TajweedSettings {
  if (settings.scheme === scheme && settings.schemeSource === "user") {
    return settings;
  }
  return { ...settings, scheme, schemeSource: "user" };
}
