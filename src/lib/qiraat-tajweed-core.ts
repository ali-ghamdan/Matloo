export type QiraatRiwayahSlug = "warsh" | "qaloon" | "shubah" | "duri" | "susi";

export type QiraatRuleKey =
  | "ghunnah_kha_ghayn"
  | "ha_dhamir"
  | "ibtida_wasl"
  | "idgham"
  | "imalah"
  | "imalah_taqlil"
  | "ishmam_sad"
  | "khilaf_harf"
  | "khilaf_word"
  | "lam_mughallazah"
  | "madd_badal"
  | "madd_leen"
  | "raa_muraqqaqah"
  | "sakt"
  | "silah_meem"
  | "taqlil"
  | "tashdid_ta";

export interface QiraatRuleDescription {
  readonly short: string;
  readonly long: string;
}

export type QiraatRulesCatalogue = Readonly<
  Record<string, QiraatRuleDescription>
>;

export interface RawQiraatLegendEntry {
  readonly code: string;
  readonly rule: string;
  readonly arabic: string;
  readonly english: string;
}

/** `[code, firstLetter, lastLetter]` (0-based base letters; `-1` for wholeWord). */
export type RawQiraatWordRuleTuple = readonly [string, number, number];

export interface RawQiraatTajweedPack {
  readonly riwayah: string;
  readonly version: number;
  readonly legend: readonly RawQiraatLegendEntry[];
  readonly rules: Readonly<
    Record<
      string,
      Readonly<Record<string, Readonly<Record<string, readonly RawQiraatWordRuleTuple[]>>>>
    >
  >;
  readonly khilafMarkers: Readonly<Record<string, readonly number[]>>;
}

export interface QiraatLegendItem {
  readonly code: string;
  readonly rule: string;
  readonly arabic: string;
  readonly english: string;
  readonly short: string;
  readonly long: string;
  readonly darkColor: string;
  readonly lightColor: string;
}

export interface QiraatWordRule {
  readonly word: number;
  readonly rule: string;
  readonly code: string;
  readonly firstLetter: number;
  readonly lastLetter: number;
  readonly wholeWord: boolean;
}

export interface QiraatRuleColorPair {
  readonly darkColor: string;
  readonly lightColor: string;
}

export interface CodePointRange {
  readonly from: number;
  readonly to: number;
}

const DEFAULT_RULE_COLORS: QiraatRuleColorPair = {
  darkColor: "#38BDF8",
  lightColor: "#0284C7",
};

export const QIRAAT_RULE_COLORS: Readonly<Record<string, QiraatRuleColorPair>> = {
  khilaf_harf: { darkColor: "#38BDF8", lightColor: "#0284C7" },
  khilaf_word: { darkColor: "#60A5FA", lightColor: "#2563EB" },
  idgham: { darkColor: "#3FB950", lightColor: "#169200" },
  imalah: { darkColor: "#F472B6", lightColor: "#DB2777" },
  imalah_taqlil: { darkColor: "#EC4899", lightColor: "#BE185D" },
  taqlil: { darkColor: "#E879F9", lightColor: "#A21CAF" },
  silah_meem: { darkColor: "#2DD4BF", lightColor: "#0D9488" },
  ha_dhamir: { darkColor: "#34D399", lightColor: "#059669" },
  sakt: { darkColor: "#FBBF24", lightColor: "#D97706" },
  ishmam_sad: { darkColor: "#FB923C", lightColor: "#EA580C" },
  ghunnah_kha_ghayn: { darkColor: "#FF9442", lightColor: "#FF7E1E" },
  madd_badal: { darkColor: "#818CF8", lightColor: "#4F46E5" },
  madd_leen: { darkColor: "#A78BFA", lightColor: "#7C3AED" },
  raa_muraqqaqah: { darkColor: "#93C5FD", lightColor: "#2563EB" },
  lam_mughallazah: { darkColor: "#F87171", lightColor: "#DC2626" },
  tashdid_ta: { darkColor: "#F85149", lightColor: "#DD0008" },
  ibtida_wasl: { darkColor: "#9CA3AF", lightColor: "#6B7280" },
};

export function getQiraatRiwayahForMushaf(
  mushafId: string,
): QiraatRiwayahSlug | null {
  switch (mushafId.trim()) {
    case "warsh_madani":
      return "warsh";
    case "qalon_madani":
      return "qaloon";
    case "shubah_madani":
      return "shubah";
    case "douri_madani":
      return "duri";
    case "susi_madani":
    case "sousi_madani":
    case "susi":
      return "susi";
    default:
      return null;
  }
}

export function getQiraatRuleColors(rule: string): QiraatRuleColorPair {
  return QIRAAT_RULE_COLORS[rule] ?? DEFAULT_RULE_COLORS;
}

export function describeQiraatRuleFromCatalogue(
  catalogue: QiraatRulesCatalogue,
  rule: string,
): QiraatRuleDescription | null {
  return catalogue[rule] ?? null;
}

export function buildQiraatLegend(
  pack: RawQiraatTajweedPack,
  catalogue: QiraatRulesCatalogue,
): QiraatLegendItem[] {
  return pack.legend.map((entry) => {
    const desc = catalogue[entry.rule];
    const colors = getQiraatRuleColors(entry.rule);
    return {
      code: entry.code,
      rule: entry.rule,
      arabic: entry.arabic,
      english: entry.english,
      short: desc?.short ?? entry.english,
      long: desc?.long ?? entry.english,
      darkColor: colors.darkColor,
      lightColor: colors.lightColor,
    };
  });
}

export function getKhilafAyahsFromPack(
  pack: RawQiraatTajweedPack,
  surah: number,
): readonly number[] {
  return pack.khilafMarkers[String(surah)] ?? [];
}

export function hasKhilafInPack(
  pack: RawQiraatTajweedPack,
  surah: number,
  ayah: number,
): boolean {
  const list = getKhilafAyahsFromPack(pack, surah);
  return list.includes(ayah);
}

export function getWordRulesFromPack(
  pack: RawQiraatTajweedPack,
  surah: number,
  ayah: number,
): QiraatWordRule[] {
  const ayahBlock = pack.rules[String(surah)]?.[String(ayah)];
  if (!ayahBlock) {
    return [];
  }

  const codeToRule = new Map<string, string>();
  for (const entry of pack.legend) {
    codeToRule.set(entry.code, entry.rule);
  }

  const wordNumbers = Object.keys(ayahBlock)
    .map(Number)
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b);

  const out: QiraatWordRule[] = [];
  for (const wordNum of wordNumbers) {
    const tuples = ayahBlock[String(wordNum)];
    if (!tuples) continue;
    for (const [code, firstLetter, lastLetter] of tuples) {
      const isWholeWord = firstLetter === -1 || lastLetter === -1;
      const oneBasedFirst = isWholeWord ? -1 : firstLetter + 1;
      const oneBasedLast = isWholeWord ? -1 : lastLetter + 1;
      out.push({
        word: wordNum + 1,
        rule: codeToRule.get(code) ?? code,
        code,
        firstLetter: oneBasedFirst,
        lastLetter: oneBasedLast,
        wholeWord: isWholeWord,
      });
    }
  }
  return out;
}

export function hasAnyQiraatDataInAyah(
  pack: RawQiraatTajweedPack,
  surah: number,
  ayah: number,
): boolean {
  if (hasKhilafInPack(pack, surah, ayah)) {
    return true;
  }
  const ayahBlock = pack.rules[String(surah)]?.[String(ayah)];
  return Boolean(ayahBlock && Object.keys(ayahBlock).length > 0);
}

export function hasWordRulesInAyahFromPack(
  pack: RawQiraatTajweedPack,
  surah: number,
  ayah: number,
): boolean {
  const ayahBlock = pack.rules[String(surah)]?.[String(ayah)];
  return Boolean(ayahBlock && Object.keys(ayahBlock).length > 0);
}

export function getAnnotatedAyahsInSurahFromPack(
  pack: RawQiraatTajweedPack,
  surah: number,
): number[] {
  const set = new Set<number>(getKhilafAyahsFromPack(pack, surah));
  const rulesBlock = pack.rules[String(surah)];
  if (rulesBlock) {
    for (const ayahKey of Object.keys(rulesBlock)) {
      const ayahNum = Number(ayahKey);
      const wordBlock = rulesBlock[ayahKey];
      if (Number.isFinite(ayahNum) && wordBlock && Object.keys(wordBlock).length > 0) {
        set.add(ayahNum);
      }
    }
  }
  return [...set].sort((a, b) => a - b);
}

/**
 * Translates 1-based base-letter indices (`firstLetter..lastLetter` from
 * `11-qiraat-tajweed`, excluding combining diacritics `\p{M}`) into inclusive
 * 0-based Unicode code-point indices suitable for `Sel.wordChars`.
 * Trailing combining marks attached to `lastLetter` are included.
 */
export function mapBaseLetterRangeToCodePoints(
  wordText: string,
  firstLetter: number,
  lastLetter: number,
): CodePointRange | null {
  const chars = [...wordText];
  if (chars.length === 0) {
    return null;
  }

  if (firstLetter === -1 || lastLetter === -1) {
    return { from: 0, to: chars.length - 1 };
  }

  if (firstLetter < 1 || lastLetter < firstLetter) {
    return null;
  }

  let baseCount = 0;
  let from = -1;
  let to = -1;

  for (let cpIdx = 0; cpIdx < chars.length; cpIdx += 1) {
    const ch = chars[cpIdx] ?? "";
    const isCombining = /\p{M}/u.test(ch);
    if (!isCombining) {
      baseCount += 1;
      if (baseCount === firstLetter && from === -1) {
        from = cpIdx;
      }
      if (baseCount > lastLetter) {
        break;
      }
    }
    if (baseCount >= firstLetter && baseCount <= lastLetter) {
      to = cpIdx;
    }
  }

  if (from === -1 || to === -1 || to < from) {
    return null;
  }
  return { from, to };
}
