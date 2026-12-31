import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  getDesktopPageHeaderMeta,
  HEADER_BLOCK_HEIGHT,
  isMashariqahQuarterSupported,
  MASHARIQAH_QUARTER_MUSHAFS,
  MID_PAGE_JUZ_TRANSITIONS,
} from "./page-header-meta.ts";

describe("page header metadata", () => {
  it("keeps the header block at 32px", () => {
    assert.equal(HEADER_BLOCK_HEIGHT, 32);
  });

  it("shows Rub' 1 on page 1 and no Rub' pill on page 2", () => {
    const page1 = getDesktopPageHeaderMeta(1);
    assert.equal(page1.juzNumber, 1);
    assert.equal(page1.juzLabel, "الجزء الأول");
    assert.equal(page1.rubuStart?.number, 1);
    assert.equal(page1.rubuPillLabel, "بداية الحزب");
    assert.equal(page1.surahLabel, "الفَاتِحة");
    assert.deepEqual(page1.surahNumbers, [1]);

    const page2 = getDesktopPageHeaderMeta(2);
    assert.equal(page2.rubuStart, null);
    assert.equal(page2.rubuPillLabel, null);
  });

  it("joins multiple Surahs on shared pages 596, 603, and 604", () => {
    const page596 = getDesktopPageHeaderMeta(596);
    assert.deepEqual(page596.surahNumbers, [93, 94]);
    assert.equal(page596.surahLabel, "الضُّحى، الشَّرح");
    assert.equal(page596.rubuStart?.number, 239);
    assert.equal(page596.rubuPillLabel, "نصف الحزب");

    const page603 = getDesktopPageHeaderMeta(603);
    assert.deepEqual(page603.surahNumbers, [109, 110, 111]);
    assert.equal(page603.surahLabel, "الكافِرون، النَّصر، المَسَد");

    const page604 = getDesktopPageHeaderMeta(604);
    assert.deepEqual(page604.surahNumbers, [112, 113, 114]);
    assert.equal(page604.surahLabel, "الإخلَاص، الفَلَق، النَّاس");
    assert.equal(page604.rubuStart, null);
    assert.equal(page604.rubuPillLabel, null);
  });

  it("exposes mid-page Juz transitions for pages 62, 121, 201, 202, and 502", () => {
    const expected: Record<
      number,
      { from: number; to: number; tooltipLabel: string; juzNumber: number }
    > = {
      62: { from: 3, to: 4, tooltipLabel: "٣ / ٤", juzNumber: 4 },
      121: { from: 6, to: 7, tooltipLabel: "٦ / ٧", juzNumber: 7 },
      201: { from: 10, to: 11, tooltipLabel: "١٠ / ١١", juzNumber: 10 },
      202: { from: 10, to: 11, tooltipLabel: "١٠ / ١١", juzNumber: 11 },
      502: { from: 25, to: 26, tooltipLabel: "٢٥ / ٢٦", juzNumber: 26 },
    };

    for (const [rawPage, want] of Object.entries(expected)) {
      const page = Number(rawPage);
      assert.deepEqual(MID_PAGE_JUZ_TRANSITIONS[page], {
        from: want.from,
        to: want.to,
        tooltipLabel: want.tooltipLabel,
      });
      const meta = getDesktopPageHeaderMeta(page);
      assert.equal(meta.juzNumber, want.juzNumber);
      assert.deepEqual(meta.juzTransition, MID_PAGE_JUZ_TRANSITIONS[page]);
    }

    assert.equal(getDesktopPageHeaderMeta(1).juzTransition, null);
  });

  it("hides Hizb/Rub' labels on non-Hafs Magharibah riwayat", () => {
    assert.deepEqual([...MASHARIQAH_QUARTER_MUSHAFS], ["hafs"]);
    assert.equal(isMashariqahQuarterSupported(), true);
    assert.equal(isMashariqahQuarterSupported("hafs"), true);
    assert.equal(isMashariqahQuarterSupported("warsh_madani"), false);
    assert.equal(isMashariqahQuarterSupported("qalon_madani"), false);

    for (const mashafId of ["warsh_madani", "qalon_madani"]) {
      const meta = getDesktopPageHeaderMeta(1, mashafId);
      assert.equal(meta.rubuStart?.number, 1);
      assert.equal(meta.rubuPillLabel, null);
    }
  });
});
