import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getMobilePageMeta } from "./mobile-page-meta.ts";

describe("getMobilePageMeta", () => {
  it("resolves page 1 (Al-Fatihah, Juz 1, Rub' 1, right page)", () => {
    const meta = getMobilePageMeta(1);
    assert.equal(meta.page, 1);
    assert.equal(meta.juzNumber, 1);
    assert.equal(meta.rubuStart?.number, 1);
    assert.equal(meta.side, "right");
    assert.deepEqual(
      meta.surahs.map((s) => s.number),
      [1],
    );
  });

  it("marks even pages as left side and clamps out-of-range inputs", () => {
    assert.equal(getMobilePageMeta(2).side, "left");
    assert.equal(getMobilePageMeta(0).page, 1);
    assert.equal(getMobilePageMeta(999).page, 604);
  });

  it("returns null rubuStart when no Rub' begins on the page", () => {
    const meta = getMobilePageMeta(2);
    assert.equal(meta.rubuStart, null);
    assert.equal(meta.juzNumber, 1);
  });

  it("lists only Al-Baqarah on page 2 (not Al-Fatihah)", () => {
    const meta = getMobilePageMeta(2);
    assert.deepEqual(
      meta.surahs.map((s) => s.number),
      [2],
    );
  });

  it("returns multiple Surahs on shared final pages (e.g. page 604)", () => {
    const meta = getMobilePageMeta(604);
    assert.equal(meta.juzNumber, 30);
    assert.equal(meta.side, "left");
    assert.ok(meta.surahs.length >= 2);
    assert.ok(meta.surahs.some((s) => s.number === 114));
  });
});
