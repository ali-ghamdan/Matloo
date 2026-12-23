export interface TajweedSettings {
  readonly colorOverrides: Readonly<Record<string, string>>;
  readonly nonColorCues: boolean;
}

export const TAJWEED_SETTINGS_STORAGE_KEY = "matloo.tajweedSettings.v1";

export const DEFAULT_TAJWEED_SETTINGS: TajweedSettings = {
  colorOverrides: {},
  nonColorCues: false,
};

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && HEX_COLOR_RE.test(value);
}

export function parseTajweedSettings(raw: string | null): TajweedSettings {
  if (!raw) {
    return { colorOverrides: {}, nonColorCues: false };
  }
  try {
    const parsed = JSON.parse(raw) as {
      colorOverrides?: unknown;
      nonColorCues?: unknown;
    } | null;
    if (!parsed || typeof parsed !== "object") {
      return { colorOverrides: {}, nonColorCues: false };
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
      nonColorCues: parsed.nonColorCues === true,
    };
  } catch {
    return { colorOverrides: {}, nonColorCues: false };
  }
}

export function resolveFamilyColor(
  family: { id: string; darkColor: string; lightColor: string },
  isDarkTheme: boolean,
  overrides?: Readonly<Record<string, string>>,
): string {
  return (
    overrides?.[family.id] ?? (isDarkTheme ? family.darkColor : family.lightColor)
  );
}
