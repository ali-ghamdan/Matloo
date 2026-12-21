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

  const startingHere = SURAHS.filter((surah) => surah.startPage === page);
  let surahs: SurahMeta[];
  if (startingHere.length > 0) {
    surahs = startingHere;
  } else {
    let active = SURAHS[0];
    for (const surah of SURAHS) {
      if (surah.startPage < page) {
        active = surah;
      } else {
        break;
      }
    }
    surahs = [active];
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
