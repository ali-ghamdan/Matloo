import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  clampUiZoom,
  DEFAULT_DISPLAY_SETTINGS,
  getMushafInkHexForTheme,
  getThemeColorHexForTheme,
  parseDisplaySettings,
  resolveTheme,
} from "./display-settings.ts";

describe("display-settings", () => {
  it("resolves system theme from OS preference and preserves explicit themes", () => {
    assert.equal(resolveTheme("system", true), "dark");
    assert.equal(resolveTheme("system", false), "light");
    assert.equal(resolveTheme("sepia", true), "sepia");
    assert.equal(resolveTheme("light", true), "light");
    assert.equal(resolveTheme("dark", false), "dark");
    assert.equal(resolveTheme("oled", false), "oled");
  });

  it("clamps uiZoom within bounds", () => {
    assert.equal(clampUiZoom(0.4), 0.8);
    assert.equal(clampUiZoom(2.0), 1.4);
    assert.equal(clampUiZoom(1.15), 1.15);
  });

  it("parses persisted settings with safe fallbacks", () => {
    assert.deepEqual(parseDisplaySettings(null), DEFAULT_DISPLAY_SETTINGS);
    assert.deepEqual(parseDisplaySettings("{invalid"), DEFAULT_DISPLAY_SETTINGS);
    assert.deepEqual(
      parseDisplaySettings(
        JSON.stringify({ theme: "sepia", uiZoom: 1.2 }),
      ),
      { theme: "sepia", uiZoom: 1.2 },
    );
  });

  it("returns distinct ink hex colors per resolved theme", () => {
    assert.equal(getMushafInkHexForTheme("dark"), "#EDE6D9");
    assert.equal(getMushafInkHexForTheme("oled"), "#EDE6D9");
    assert.equal(getMushafInkHexForTheme("light"), "#1A1917");
    assert.equal(getMushafInkHexForTheme("sepia"), "#271B12");
  });

  it("returns exact desk theme-color hex values per resolved theme", () => {
    assert.equal(getThemeColorHexForTheme("dark"), "#121110");
    assert.equal(getThemeColorHexForTheme("oled"), "#000000");
    assert.equal(getThemeColorHexForTheme("light"), "#F7F7F5");
    assert.equal(getThemeColorHexForTheme("sepia"), "#ECE1D2");
  });
});
