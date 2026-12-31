import { RUBU_LIST, type RubuMeta } from "../data/hizb-metadata.ts";
import { toArabicNumbers } from "./arabic-numbers.ts";
import { getMobilePageMeta } from "./mobile-page-meta.ts";

/** 20px single-line row plus 12px bottom whitespace gap. */
export const HEADER_BLOCK_HEIGHT = 32;

export interface MidPageJuzTransition {
  readonly from: number;
  readonly to: number;
  readonly tooltipLabel: string;
}

export const MID_PAGE_JUZ_TRANSITIONS: Readonly<
  Record<number, MidPageJuzTransition>
> = {
  62: { from: 3, to: 4, tooltipLabel: `${toArabicNumbers(3)} / ${toArabicNumbers(4)}` },
  121: { from: 6, to: 7, tooltipLabel: `${toArabicNumbers(6)} / ${toArabicNumbers(7)}` },
  201: { from: 10, to: 11, tooltipLabel: `${toArabicNumbers(10)} / ${toArabicNumbers(11)}` },
  202: { from: 10, to: 11, tooltipLabel: `${toArabicNumbers(10)} / ${toArabicNumbers(11)}` },
  502: { from: 25, to: 26, tooltipLabel: `${toArabicNumbers(25)} / ${toArabicNumbers(26)}` },
};

export const MASHARIQAH_QUARTER_MUSHAFS = new Set(["hafs"]);

export function isMashariqahQuarterSupported(activeMushafId = "hafs"): boolean {
  return MASHARIQAH_QUARTER_MUSHAFS.has(activeMushafId);
}

export interface DesktopPageHeaderMeta {
  readonly page: number;
  readonly surahLabel: string;
  readonly surahNumbers: readonly number[];
  readonly juzNumber: number;
  readonly juzLabel: string;
  readonly juzTransition: MidPageJuzTransition | null;
  readonly rubuStart: RubuMeta | null;
  readonly rubuPillLabel: string | null;
}

export function getDesktopPageHeaderMeta(
  rawPage: number,
  activeMushafId = "hafs",
): DesktopPageHeaderMeta {
  const pageMeta = getMobilePageMeta(rawPage);
  const rubuStart =
    RUBU_LIST.find((rubu) => rubu.startPage === pageMeta.page) ?? null;
  const quarterSupported = isMashariqahQuarterSupported(activeMushafId);

  return {
    page: pageMeta.page,
    surahLabel: pageMeta.surahs.map((surah) => surah.nameAr).join("، "),
    surahNumbers: pageMeta.surahs.map((surah) => surah.number),
    juzNumber: pageMeta.juzNumber,
    juzLabel: pageMeta.juzNameAr,
    juzTransition: MID_PAGE_JUZ_TRANSITIONS[pageMeta.page] ?? null,
    rubuStart,
    rubuPillLabel:
      rubuStart && quarterSupported ? rubuStart.quarterLabel : null,
  };
}
