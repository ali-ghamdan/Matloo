import { RUBU_LIST, type RubuMeta } from "../data/hizb-metadata.ts";
import { JUZ_LIST, SURAHS, type SurahMeta } from "../data/quran-metadata.ts";

// Inlined clamp (same semantics as clampMushafPage in quran-engine.ts) so this
// pure helper stays importable by plain `node --test` without the WASM engine.
function clampPage(page: number): number {
  if (!Number.isFinite(page)) {
    return 1;
  }
  return Math.min(604, Math.max(1, Math.trunc(page)));
}

export type MushafPageSide = "right" | "left";

export interface MobilePageMeta {
  readonly page: number;
  readonly juzNumber: number;
  readonly juzNameAr: string;
  /** First Rub' starting on this page, or null if none begins on this page. */
  readonly rubuStart: RubuMeta | null;
  /** All Surahs appearing on this page in Mushaf reading order. */
  readonly surahs: readonly SurahMeta[];
  /** Physical side in a 2-page RTL spread: odd = right, even = left. */
  readonly side: MushafPageSide;
}

export function getMobilePageMeta(rawPage: number): MobilePageMeta {
  const page = clampPage(rawPage);

  let currentJuz = JUZ_LIST[0];
  for (const juz of JUZ_LIST) {
    if (juz.startPage <= page) {
      currentJuz = juz;
    } else {
      break;
    }
  }

  const rubuStart = RUBU_LIST.find((rubu) => rubu.startPage === page) ?? null;

  // Surahs that start on or before `page` and have not finished before `page`.
  // A Surah spans from its `startPage` through the next Surah's `startPage`
  // (inclusive only if the next Surah shares a page with it).
  const surahs: SurahMeta[] = [];
  for (let index = 0; index < SURAHS.length; index += 1) {
    const surah = SURAHS[index];
    const nextSurah = SURAHS[index + 1];
    if (surah.startPage > page) {
      break;
    }
    const endsBeforePage = nextSurah !== undefined && nextSurah.startPage < page;
    if (!endsBeforePage) {
      surahs.push(surah);
    }
  }

  return {
    page,
    juzNumber: currentJuz.number,
    juzNameAr: currentJuz.nameAr,
    rubuStart,
    surahs,
    side: page % 2 === 1 ? "right" : "left",
  };
}
