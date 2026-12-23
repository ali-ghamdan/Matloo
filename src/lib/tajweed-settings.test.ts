import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isHexColor,
  parseTajweedSettings,
  resolveFamilyColor,
} from "./tajweed-settings.ts";

test("parseTajweedSettings returns defaults for invalid input", () => {
  assert.deepEqual(parseTajweedSettings(null), {
    colorOverrides: {},
    nonColorCues: false,
  });
  assert.deepEqual(parseTajweedSettings("{not json"), {
    colorOverrides: {},
    nonColorCues: false,
  });
});

test("parseTajweedSettings keeps valid overrides and flags", () => {
  const parsed = parseTajweedSettings(
    JSON.stringify({
      colorOverrides: { ghn: "#abcdef", bad: "red", qlq: "#123456" },
      nonColorCues: true,
    }),
  );
  assert.deepEqual(parsed, {
    colorOverrides: { ghn: "#ABCDEF", qlq: "#123456" },
    nonColorCues: true,
  });
});

test("isHexColor validates six-digit hex colors", () => {
  assert.equal(isHexColor("#A1B2C3"), true);
  assert.equal(isHexColor("red"), false);
  assert.equal(isHexColor("#abc"), false);
});

test("resolveFamilyColor prefers overrides", () => {
  const fam = { id: "ghn", darkColor: "#111111", lightColor: "#222222" };
  assert.equal(resolveFamilyColor(fam, true, { ghn: "#ABCDEF" }), "#ABCDEF");
  assert.equal(resolveFamilyColor(fam, true), "#111111");
  assert.equal(resolveFamilyColor(fam, false), "#222222");
});
