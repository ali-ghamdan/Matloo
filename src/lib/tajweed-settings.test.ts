import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clearAllColorOverrides,
  clearColorOverride,
  DEFAULT_TAJWEED_SETTINGS,
  isHexColor,
  LEGACY_TAJWEED_SETTINGS_STORAGE_KEY,
  loadTajweedSettings,
  migrateLegacyTajweedSettings,
  parseTajweedSettings,
  resolveFamilyColor,
  setColorOverride,
  setTajweedScheme,
  TAJWEED_SETTINGS_STORAGE_KEY,
} from "./tajweed-settings.ts";

function createStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
}

const DEFAULT_WITH_OVERRIDES = (
  colorOverrides: Record<string, string> = {},
) => ({
  colorOverrides,
  scheme: "dar-al-maarifa" as const,
  schemeSource: "default" as const,
});

test("defaults to dar-al-maarifa when input is missing or invalid", () => {
  assert.equal(DEFAULT_TAJWEED_SETTINGS.scheme, "dar-al-maarifa");
  assert.deepEqual(parseTajweedSettings(null), DEFAULT_WITH_OVERRIDES());
  assert.deepEqual(parseTajweedSettings("{not json"), DEFAULT_WITH_OVERRIDES());
});

test("parseTajweedSettings keeps valid overrides and defaults the scheme", () => {
  const parsed = parseTajweedSettings(
    JSON.stringify({
      colorOverrides: { ghn: "#abcdef", bad: "red", qlq: "#123456" },
    }),
  );
  assert.deepEqual(
    parsed,
    DEFAULT_WITH_OVERRIDES({ ghn: "#ABCDEF", qlq: "#123456" }),
  );
});

test("isHexColor validates six-digit hex colors", () => {
  assert.equal(isHexColor("#A1B2C3"), true);
  assert.equal(isHexColor("red"), false);
  assert.equal(isHexColor("#abc"), false);
});

test("resolveFamilyColor prefers overrides", () => {
  const fam = {
    id: "ghn",
    darkColor: "#111111",
    lightColor: "#222222",
    sepiaColor: "#0E6E47",
  };
  assert.equal(resolveFamilyColor(fam, true, { ghn: "#ABCDEF" }), "#ABCDEF");
  assert.equal(resolveFamilyColor(fam, true), "#111111");
  assert.equal(resolveFamilyColor(fam, false), "#222222");
  assert.equal(resolveFamilyColor(fam, false, undefined, true), "#0E6E47");
  assert.equal(resolveFamilyColor(fam, true, undefined, true), "#111111");
  assert.equal(resolveFamilyColor(fam, false, { ghn: "#ABCDEF" }, true), "#ABCDEF");
});

test("setColorOverride validates, normalizes, and preserves scheme fields", () => {
  const initial = {
    colorOverrides: { qlq: "#123456" },
    scheme: "classic" as const,
    schemeSource: "migrated-v1" as const,
  };
  const updated = setColorOverride(initial, "ghn", "#abcdef");
  assert.deepEqual(updated, {
    colorOverrides: { qlq: "#123456", ghn: "#ABCDEF" },
    scheme: "classic",
    schemeSource: "migrated-v1",
  });
  assert.deepEqual(initial, {
    colorOverrides: { qlq: "#123456" },
    scheme: "classic",
    schemeSource: "migrated-v1",
  });
  assert.equal(setColorOverride(updated, "ghn", "red"), updated);
  assert.equal(setColorOverride(updated, "ghn", "#123"), updated);
  assert.equal(setColorOverride(updated, "ghn", ""), updated);
  assert.deepEqual(parseTajweedSettings(JSON.stringify(updated)), updated);
});

test("clearColorOverride removes one family and restores fallback", () => {
  const initial = {
    colorOverrides: { ghn: "#ABCDEF", qlq: "#123456" },
    scheme: "dar-al-maarifa" as const,
    schemeSource: "user" as const,
  };
  const next = clearColorOverride(initial, "ghn");
  assert.deepEqual(next, {
    colorOverrides: { qlq: "#123456" },
    scheme: "dar-al-maarifa",
    schemeSource: "user",
  });
  assert.deepEqual(initial, {
    colorOverrides: { ghn: "#ABCDEF", qlq: "#123456" },
    scheme: "dar-al-maarifa",
    schemeSource: "user",
  });
  const fam = { id: "ghn", darkColor: "#111111", lightColor: "#222222" };
  assert.equal(
    resolveFamilyColor(fam, true, next.colorOverrides),
    "#111111",
  );
  assert.equal(clearColorOverride(next, "missing"), next);
});

test("clearAllColorOverrides resets all overrides safely", () => {
  const populated = {
    colorOverrides: { ghn: "#ABCDEF", qlq: "#123456" },
    scheme: "classic" as const,
    schemeSource: "user" as const,
  };
  assert.deepEqual(clearAllColorOverrides(populated), {
    colorOverrides: {},
    scheme: "classic",
    schemeSource: "user",
  });
  const empty = {
    colorOverrides: {},
    scheme: "classic" as const,
    schemeSource: "user" as const,
  };
  assert.equal(clearAllColorOverrides(empty), empty);
});

test("parseTajweedSettings preserves valid v2 schemes and ignores invalid values", () => {
  assert.deepEqual(
    parseTajweedSettings(
      JSON.stringify({
        colorOverrides: {},
        scheme: "classic",
        schemeSource: "user",
      }),
    ),
    { colorOverrides: {}, scheme: "classic", schemeSource: "user" },
  );
  assert.deepEqual(
    parseTajweedSettings(
      JSON.stringify({ colorOverrides: {}, scheme: "unknown" }),
    ),
    DEFAULT_WITH_OVERRIDES(),
  );
});

test("setTajweedScheme updates immutably and marks the source as user", () => {
  const initial = {
    colorOverrides: { ghn: "#ABCDEF" },
    scheme: "dar-al-maarifa" as const,
    schemeSource: "default" as const,
  };
  const next = setTajweedScheme(initial, "classic");
  assert.deepEqual(next, {
    colorOverrides: { ghn: "#ABCDEF" },
    scheme: "classic",
    schemeSource: "user",
  });
  assert.deepEqual(initial, {
    colorOverrides: { ghn: "#ABCDEF" },
    scheme: "dar-al-maarifa",
    schemeSource: "default",
  });
  assert.equal(setTajweedScheme(next, "classic"), next);
});

test("migrateLegacyTajweedSettings preserves classic and validates unknown schemes", () => {
  assert.deepEqual(
    migrateLegacyTajweedSettings(
      JSON.stringify({ scheme: "classic", colorOverrides: { ghn: "#abcdef" } }),
    ),
    {
      colorOverrides: { ghn: "#ABCDEF" },
      scheme: "classic",
      schemeSource: "migrated-v1",
    },
  );
  assert.deepEqual(
    migrateLegacyTajweedSettings(
      JSON.stringify({ scheme: "unknown", colorOverrides: {} }),
    ),
    {
      colorOverrides: {},
      scheme: "dar-al-maarifa",
      schemeSource: "migrated-v1",
    },
  );
  assert.equal(migrateLegacyTajweedSettings("{not json"), null);
  assert.equal(migrateLegacyTajweedSettings(null), null);
});

test("loadTajweedSettings seeds v2 on a fresh install", () => {
  const storage = createStorage();
  const loaded = loadTajweedSettings(storage);
  assert.deepEqual(loaded, DEFAULT_WITH_OVERRIDES());
  assert.deepEqual(
    JSON.parse(storage.getItem(TAJWEED_SETTINGS_STORAGE_KEY) ?? "null"),
    loaded,
  );
  assert.equal(storage.getItem(LEGACY_TAJWEED_SETTINGS_STORAGE_KEY), null);
});

test("loadTajweedSettings preserves v1 classic and writes v2 before leaving v1 intact", () => {
  const legacy = { colorOverrides: { ghn: "#abcdef" }, scheme: "classic" };
  const storage = createStorage({
    [LEGACY_TAJWEED_SETTINGS_STORAGE_KEY]: JSON.stringify(legacy),
  });
  const loaded = loadTajweedSettings(storage);
  assert.deepEqual(loaded, {
    colorOverrides: { ghn: "#ABCDEF" },
    scheme: "classic",
    schemeSource: "migrated-v1",
  });
  assert.deepEqual(
    JSON.parse(storage.getItem(TAJWEED_SETTINGS_STORAGE_KEY) ?? "null"),
    loaded,
  );
  assert.equal(
    storage.getItem(LEGACY_TAJWEED_SETTINGS_STORAGE_KEY),
    JSON.stringify(legacy),
  );
});

test("loadTajweedSettings falls back to dar-al-maarifa for missing/unknown v1 scheme and corrupt v1", () => {
  for (const legacy of [{ colorOverrides: {} }, { colorOverrides: {}, scheme: "unknown" }]) {
    const storage = createStorage({
      [LEGACY_TAJWEED_SETTINGS_STORAGE_KEY]: JSON.stringify(legacy),
    });
    assert.deepEqual(loadTajweedSettings(storage), {
      colorOverrides: {},
      scheme: "dar-al-maarifa",
      schemeSource: "migrated-v1",
    });
  }
  const corrupt = createStorage({
    [LEGACY_TAJWEED_SETTINGS_STORAGE_KEY]: "{not json",
  });
  assert.deepEqual(loadTajweedSettings(corrupt), DEFAULT_WITH_OVERRIDES());
});

test("loadTajweedSettings prefers valid v2 and repairs corrupt v2 from v1", () => {
  const v2 = { colorOverrides: {}, scheme: "classic", schemeSource: "user" };
  const existing = createStorage({
    [TAJWEED_SETTINGS_STORAGE_KEY]: JSON.stringify(v2),
    [LEGACY_TAJWEED_SETTINGS_STORAGE_KEY]: JSON.stringify({
      scheme: "dar-al-maarifa",
    }),
  });
  assert.deepEqual(loadTajweedSettings(existing), v2);

  const corruptV2 = createStorage({
    [TAJWEED_SETTINGS_STORAGE_KEY]: "{not json",
    [LEGACY_TAJWEED_SETTINGS_STORAGE_KEY]: JSON.stringify({
      scheme: "classic",
    }),
  });
  const repaired = loadTajweedSettings(corruptV2);
  assert.deepEqual(repaired, {
    colorOverrides: {},
    scheme: "classic",
    schemeSource: "migrated-v1",
  });
  assert.deepEqual(
    JSON.parse(corruptV2.getItem(TAJWEED_SETTINGS_STORAGE_KEY) ?? "null"),
    repaired,
  );
});
