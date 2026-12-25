import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  LAST_LISTENED_STORAGE_KEY,
  parseLastListenedAyah,
  saveLastListenedAyah,
} from "./last-listened.ts";

describe("last-listened", () => {
  it("parses valid entries and rejects malformed input", () => {
    assert.equal(parseLastListenedAyah(null), null);
    assert.equal(parseLastListenedAyah("{broken"), null);
    assert.equal(
      parseLastListenedAyah(JSON.stringify({ surah: 0, ayah: 1, page: 1 })),
      null,
    );
    assert.equal(
      parseLastListenedAyah(JSON.stringify({ surah: 1, ayah: 1, page: 999 })),
      null,
    );
    assert.deepEqual(
      parseLastListenedAyah(
        JSON.stringify({
          surah: 2,
          ayah: 255,
          page: 42,
          reciterName: "القارئ",
          updatedAt: 1700000000000,
        }),
      ),
      {
        surah: 2,
        ayah: 255,
        page: 42,
        reciterName: "القارئ",
        updatedAt: 1700000000000,
      },
    );
  });

  it("writes serialized JSON to the provided storage key", () => {
    const writes: Array<[string, string]> = [];
    const mockStorage = {
      setItem(key: string, value: string) {
        writes.push([key, value]);
      },
    };
    const entry = {
      surah: 18,
      ayah: 10,
      page: 294,
      reciterName: null,
      updatedAt: 12345,
    };
    saveLastListenedAyah(entry, mockStorage);
    assert.equal(writes.length, 1);
    assert.equal(writes[0][0], LAST_LISTENED_STORAGE_KEY);
    assert.deepEqual(parseLastListenedAyah(writes[0][1]), entry);
  });
});
