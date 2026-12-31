import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

type ThemeName = "dark" | "oled" | "light" | "sepia";

const css = readFileSync(new URL("../index.css", import.meta.url), "utf8");

function parseThemeTokens(source: string): Record<ThemeName, Record<string, string>> {
  const themes: Record<ThemeName, Record<string, string>> = {
    dark: {},
    oled: {},
    light: {},
    sepia: {},
  };
  const blockPattern = /:root(?:\[data-theme="(oled|light|sepia)"\])?\s*\{([^}]*)\}/g;
  let block: RegExpExecArray | null;
  while ((block = blockPattern.exec(source)) !== null) {
    const theme = (block[1] ?? "dark") as ThemeName;
    const tokens = themes[theme];
    const tokenPattern = /--([a-z0-9-]+):\s*(oklch\([^)]*\))/g;
    let token: RegExpExecArray | null;
    while ((token = tokenPattern.exec(block[2])) !== null) {
      tokens[token[1]] = token[2];
    }
  }
  return themes;
}

function parseOklch(value: string): [number, number, number] {
  const match = /^oklch\(\s*([+-]?\d*\.?\d+)\s+([+-]?\d*\.?\d+)\s+([+-]?\d*\.?\d+)\s*\)$/.exec(
    value.trim(),
  );
  assert.ok(match, `Invalid OKLCH value: ${value}`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function oklchToLinearSrgb([lightness, chroma, hue]: [number, number, number]): [
  number,
  number,
  number,
] {
  const radians = (hue * Math.PI) / 180;
  const a = chroma * Math.cos(radians);
  const b = chroma * Math.sin(radians);

  const long = lightness + 0.3963377774 * a + 0.2158037573 * b;
  const medium = lightness - 0.1055613458 * a - 0.0638541728 * b;
  const short = lightness - 0.0894841775 * a - 1.291485548 * b;

  const l = long ** 3;
  const m = medium ** 3;
  const s = short ** 3;

  const red = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const green = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const blue = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;

  return [red, green, blue].map((channel) =>
    Math.min(1, Math.max(0, channel)),
  ) as [number, number, number];
}

function relativeLuminance(value: string): number {
  const [red, green, blue] = oklchToLinearSrgb(parseOklch(value));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrastRatio(foreground: string, background: string): number {
  const first = relativeLuminance(foreground);
  const second = relativeLuminance(background);
  const lighter = Math.max(first, second);
  const darker = Math.min(first, second);
  return (lighter + 0.05) / (darker + 0.05);
}

function parseHexColor(value: string): [number, number, number] {
  const match = /^#([0-9a-fA-F]{6})$/.exec(value.trim());
  assert.ok(match, `Invalid hex color: ${value}`);
  const hex = match[1];
  return [0, 2, 4].map((offset) =>
    Number.parseInt(hex.slice(offset, offset + 2), 16),
  ) as [number, number, number];
}

function relativeLuminanceHex(value: string): number {
  const [red, green, blue] = parseHexColor(value).map((channel) => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrastRatioHex(foreground: string, background: string): number {
  const first = relativeLuminanceHex(foreground);
  const second = relativeLuminanceHex(background);
  const lighter = Math.max(first, second);
  const darker = Math.min(first, second);
  return (lighter + 0.05) / (darker + 0.05);
}

function assertContrast(
  themes: Record<ThemeName, Record<string, string>>,
  theme: ThemeName,
  foregroundToken: string,
  backgroundToken: string,
  minimumRatio: number,
): void {
  const tokens = themes[theme];
  const foreground = tokens[foregroundToken];
  const background = tokens[backgroundToken];
  assert.ok(foreground, `Missing --${foregroundToken} in ${theme} theme`);
  assert.ok(background, `Missing --${backgroundToken} in ${theme} theme`);
  const ratio = contrastRatio(foreground, background);
  assert.ok(
    ratio >= minimumRatio,
    `${theme}: --${foregroundToken} on --${backgroundToken} is ${ratio.toFixed(2)}:1, expected >= ${minimumRatio}:1`,
  );
}

const themes = parseThemeTokens(css);

describe("design token contrast", () => {
  it("parses OKLCH tokens for dark, oled, light, and sepia themes", () => {
    for (const theme of ["dark", "oled", "light", "sepia"] as const) {
      assert.ok(
        Object.keys(themes[theme]).length > 0,
        `No OKLCH tokens found for ${theme} theme`,
      );
    }
  });

  it("meets WCAG AA text contrast across every theme", () => {
    const minimumTextRatio = 4.5;
    const pairs: ReadonlyArray<readonly [string, string]> = [
      ["foreground", "background"],
      ["foreground", "mushaf-page"],
      ["foreground", "sidebar"],
      ["card-foreground", "card"],
      ["popover-foreground", "popover"],
      ["sidebar-foreground", "sidebar"],
      ["muted-foreground", "background"],
      ["muted-foreground", "sidebar"],
      ["muted-foreground", "popover"],
      ["primary-foreground", "primary"],
      ["secondary-foreground", "secondary"],
      ["accent-foreground", "accent"],
      ["destructive-foreground", "destructive"],
      ["sidebar-primary-foreground", "sidebar-primary"],
      ["sidebar-accent-foreground", "sidebar-accent"],
    ];
    for (const theme of ["dark", "oled", "light", "sepia"] as const) {
      for (const [foreground, background] of pairs) {
        assertContrast(themes, theme, foreground, background, minimumTextRatio);
      }
    }
  });

  it("preserves the documented dark-theme WCAG thresholds from DESIGN.md", () => {
    const pairs: ReadonlyArray<readonly [string, string, number]> = [
      ["foreground", "mushaf-page", 7],
      ["foreground", "sidebar", 7],
      ["muted-foreground", "sidebar", 7],
      ["bookmark-multi", "sidebar", 7],
      ["muted-foreground", "popover", 4.5],
      ["primary-foreground", "primary", 4.5],
      ["input", "popover", 3],
    ];
    for (const [foreground, background, minimum] of pairs) {
      assertContrast(themes, "dark", foreground, background, minimum);
    }
  });

  it("meets WCAG AA and UI contrast for semantic, bookmark, and input pairs across all themes", () => {
    const checks: ReadonlyArray<readonly [ThemeName, string, string, number]> = [
      ["dark", "destructive", "card", 4.5],
      ["oled", "destructive", "card", 4.5],
      ["light", "input", "background", 3],
      ["light", "bookmark-multi", "sidebar", 4.5],
      ["sepia", "input", "background", 3],
      ["sepia", "input", "mushaf-page", 3],
      ["sepia", "input", "sidebar", 3],
      ["sepia", "primary", "sidebar", 4.5],
      ["sepia", "primary", "mushaf-page", 4.5],
      ["sepia", "destructive", "background", 4.5],
      ["sepia", "destructive", "mushaf-page", 4.5],
      ["sepia", "foreground", "mushaf-page", 4.5],
      ["sepia", "muted-foreground", "mushaf-page", 4.5],
      ["sepia", "bookmark-single", "sidebar", 4.5],
      ["sepia", "bookmark-multi", "sidebar", 4.5],
    ];
    for (const [theme, foreground, background, minimum] of checks) {
      assertContrast(themes, theme, foreground, background, minimum);
    }
  });

  it("keeps OLED input above the #666666 floor on the #141414 elevated card", () => {
    const input = themes.oled.input;
    const card = themes.oled.card;
    assert.ok(input, "Missing --input in oled theme");
    assert.ok(card, "Missing --card in oled theme");
    const floorRatio = contrastRatioHex("#666666", "#141414");
    assert.ok(
      floorRatio >= 3,
      `#666666 on #141414 is ${floorRatio.toFixed(2)}:1, expected >= 3:1`,
    );
    const inputRatio = contrastRatio(input, card);
    assert.ok(
      inputRatio >= 3,
      `oled --input on --card is ${inputRatio.toFixed(2)}:1, expected >= 3:1`,
    );
    assert.ok(
      inputRatio >= floorRatio,
      `oled --input on --card (${inputRatio.toFixed(2)}:1) is below the #666666/#141414 floor (${floorRatio.toFixed(2)}:1)`,
    );
    assertContrast(themes, "oled", "input", "background", 3);
    assertContrast(themes, "oled", "input", "popover", 3);
  });

  it("keeps every Tajweed sepiaColor at WCAG AA on the sepia Mushaf leaf (#FAF1E0)", () => {
    const tajweedSource = readFileSync(
      new URL("./quran-tajweed.ts", import.meta.url),
      "utf8",
    );
    const sepiaColors = [
      ...tajweedSource.matchAll(/sepiaColor:\s*"(#[0-9a-fA-F]{6})"/g),
    ].map((match) => match[1].toUpperCase());
    assert.ok(
      sepiaColors.length >= 23,
      `Expected sepiaColor entries in TAJWEED_FAMILIES and DAR_AL_MAARIFA_FAMILIES, found ${sepiaColors.length}`,
    );
    for (const color of sepiaColors) {
      const ratio = contrastRatioHex(color, "#FAF1E0");
      assert.ok(
        ratio >= 4.5,
        `Tajweed sepiaColor ${color} on #FAF1E0 is ${ratio.toFixed(2)}:1, expected >= 4.5:1`,
      );
    }
  });
});
