import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_RESOURCE_PREFERENCES,
  RESOURCE_PREFERENCES_STORAGE_KEY,
  computeResourceStorageSummary,
  loadResourcePreferences,
  parseResourcePreferences,
  saveResourcePreferences,
} from "./resource-preferences.ts";

test("parseResourcePreferences falls back on invalid input", () => {
  assert.deepEqual(parseResourcePreferences(null), DEFAULT_RESOURCE_PREFERENCES);
  assert.deepEqual(
    parseResourcePreferences("{bad json"),
    DEFAULT_RESOURCE_PREFERENCES,
  );
  assert.deepEqual(
    parseResourcePreferences(JSON.stringify({ wifiOnlyDownloads: "yes" })),
    DEFAULT_RESOURCE_PREFERENCES,
  );
});

test("load/saveResourcePreferences round-trips with storage", () => {
  const map = new Map<string, string>();
  const mockStorage = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };

  saveResourcePreferences({ wifiOnlyDownloads: true }, mockStorage);
  assert.equal(
    map.get(RESOURCE_PREFERENCES_STORAGE_KEY),
    JSON.stringify({ wifiOnlyDownloads: true }),
  );
  assert.deepEqual(loadResourcePreferences(mockStorage), {
    wifiOnlyDownloads: true,
  });
});

test("computeResourceStorageSummary aggregates valid category bytes", () => {
  const summary = computeResourceStorageSummary(
    [
      { type: "mushaf", bytesOnDisk: 1024 },
      { type: "mushaf", bytesOnDisk: -50 },
      { type: "tafsir", bytesOnDisk: 2048 },
      { type: "recitations", bytesOnDisk: 4096 },
      { type: "other", bytesOnDisk: 999 },
    ],
    512,
  );
  assert.deepEqual(summary, {
    totalBytes: 7680,
    mushafBytes: 1024,
    tafsirBytes: 2048,
    recitationsBytes: 4096,
    tasmeeBytes: 512,
  });
});
