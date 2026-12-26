import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clearAllColorOverrides,
  clearColorOverride,
  isHexColor,
  parseTajweedSettings,
  resolveFamilyColor,
  setColorOverride,
  setTajweedScheme,
} from "./tajweed-settings.ts";

test("parseTajweedSettings returns defaults for invalid input", () => {
  assert.deepEqual(parseTajweedSettings(null), {
    colorOverrides: {},
  });
  assert.deepEqual(parseTajweedSettings("{not json"), {
    colorOverrides: {},
  });
});

test("parseTajweedSettings keeps valid overrides and flags", () => {
  const parsed = parseTajweedSettings(
    JSON.stringify({
      colorOverrides: { ghn: "#abcdef", bad: "red", qlq: "#123456" },
    }),
  );
  assert.deepEqual(parsed, {
    colorOverrides: { ghn: "#ABCDEF", qlq: "#123456" },
  });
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

test("setColorOverride validates and normalizes hex colors", () => {
  const initial = { colorOverrides: { qlq: "#123456" } };
  const updated = setColorOverride(initial, "ghn", "#abcdef");
  assert.deepEqual(updated, {
    colorOverrides: { qlq: "#123456", ghn: "#ABCDEF" },
  });
  // Does not mutate input
  assert.deepEqual(initial, { colorOverrides: { qlq: "#123456" } });

  // Invalid colors leave overrides unchanged
  assert.equal(setColorOverride(updated, "ghn", "red"), updated);
  assert.equal(setColorOverride(updated, "ghn", "#123"), updated);
  assert.equal(setColorOverride(updated, "ghn", ""), updated);

  // Round-trips through parseTajweedSettings
  assert.deepEqual(parseTajweedSettings(JSON.stringify(updated)), updated);
});

test("clearColorOverride removes one family and restores fallback", () => {
  const initial = { colorOverrides: { ghn: "#ABCDEF", qlq: "#123456" } };
  const next = clearColorOverride(initial, "ghn");
  assert.deepEqual(next, { colorOverrides: { qlq: "#123456" } });
  assert.deepEqual(initial, {
    colorOverrides: { ghn: "#ABCDEF", qlq: "#123456" },
  });
  const fam = { id: "ghn", darkColor: "#111111", lightColor: "#222222" };
  assert.equal(resolveFamilyColor(fam, true, next.colorOverrides), "#111111");
  assert.equal(clearColorOverride(next, "missing"), next);
});

test("clearAllColorOverrides resets all overrides safely", () => {
  const populated = { colorOverrides: { ghn: "#ABCDEF", qlq: "#123456" } };
  assert.deepEqual(clearAllColorOverrides(populated), { colorOverrides: {} });
  const empty = { colorOverrides: {} };
  assert.equal(clearAllColorOverrides(empty), empty);
});

test("parseTajweedSettings preserves valid scheme and ignores invalid values", () => {
  assert.deepEqual(
    parseTajweedSettings(JSON.stringify({ colorOverrides: {}, scheme: "dar-al-maarifa" })),
    { colorOverrides: {}, scheme: "dar-al-maarifa" },
  );
  assert.deepEqual(
    parseTajweedSettings(JSON.stringify({ colorOverrides: {}, scheme: "unknown" })),
    { colorOverrides: {} },
  );
});

test("setTajweedScheme updates immutably", () => {
  const initial = { colorOverrides: { ghn: "#ABCDEF" } };
  const next = setTajweedScheme(initial, "dar-al-maarifa");
  assert.deepEqual(next, {
    colorOverrides: { ghn: "#ABCDEF" },
    scheme: "dar-al-maarifa",
  });
  assert.deepEqual(initial, { colorOverrides: { ghn: "#ABCDEF" } });
  assert.equal(setTajweedScheme(next, "dar-al-maarifa"), next);
});
