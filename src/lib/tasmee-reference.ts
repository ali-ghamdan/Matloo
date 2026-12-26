import type {
  TajweedReference,
  TajweedReferenceUnitFlags,
  TajweedReferenceWord,
} from "@quran-lab/tajweedformer";
import { SURAHS } from "../data/quran-metadata.ts";
import { nativeTajweedReferenceAyahPrefixes } from "./ipc.ts";

function isTauriEnv(): boolean {
  return (
    typeof window !== "undefined" &&
    "__TAURI_INTERNALS__" in (window as unknown as Record<string, unknown>)
  );
}

export const TOKEN_BLANK = 0;
export const TOKEN_WORD_BAR = 1;
export const TOKEN_CONSONANT_MIN = 2;
export const TOKEN_CONSONANT_MAX = 29;
export const TOKEN_IKHFA_NASAL = 30;
export const TOKEN_SHORT_VOWEL_MIN = 31;
export const TOKEN_SHORT_VOWEL_MAX = 33;
export const TOKEN_LONG_VOWEL_MIN = 34;
export const TOKEN_LONG_VOWEL_MAX = 36;

export interface AyahRef {
  readonly surah: number;
  readonly ayah: number;
}

export interface TasmeeRangeSpec {
  readonly startSurah: number;
  readonly startAyah: number;
  readonly endSurah: number;
  readonly endAyah: number;
}

export interface ReferenceUnit {
  /** Token ID in TajweedFormer's 38-token vocabulary (word bars removed). */
  readonly tokenId: number;
  /** 0-based word index across the entire sliced range. */
  readonly rangeWordIndex: number;
  /** 1-based word index within its ayah (matches `@quran.ws/engine` `surah:ayah:word`). */
  readonly ayahWordNumber: number;
  readonly surah: number;
  readonly ayah: number;
  /** True when the next unit belongs to a different word or this is the final unit. */
  readonly isWordEnd: boolean;
  /** Reference-pack attributes; present when loaded from SDK 4.1+. */
  readonly tajweedFlags?: TajweedReferenceUnitFlags;
  readonly isGeminate?: boolean;
  readonly isQalqalahSite?: boolean;
  readonly madd?: {
    readonly maddClass: string;
    readonly scoring: readonly number[];
    readonly aaredAtStop?: boolean;
  };
}

export interface ReferenceWord {
  /** Canonical `@quran.ws/engine` word key: `"surah:ayah:word"` (1-based word). */
  readonly wordKey: string;
  readonly surah: number;
  readonly ayah: number;
  /** 1-based word index within the ayah. */
  readonly wordNumber: number;
  /** 0-based word index within the sliced range. */
  readonly rangeWordIndex: number;
  /** Inclusive start index into `TasmeeReferenceSlice.units`. */
  readonly unitStart: number;
  /** Exclusive end index into `TasmeeReferenceSlice.units`. */
  readonly unitEnd: number;
  /** Token IDs of this word (excluding word bars). */
  readonly tokenIds: readonly number[];
}

export interface TasmeeReferenceSlice {
  readonly range: TasmeeRangeSpec;
  readonly ayahs: readonly AyahRef[];
  readonly units: readonly ReferenceUnit[];
  readonly words: readonly ReferenceWord[];
}

export function formatWordKey(
  surah: number,
  ayah: number,
  wordNumber: number,
): string {
  return `${surah}:${ayah}:${wordNumber}`;
}

/**
 * Enumerates every `(surah, ayah)` pair in reading order between
 * `(startSurah, startAyah)` and `(endSurah, endAyah)` inclusive.
 */
export function expandAyahRange(range: TasmeeRangeSpec): AyahRef[] {
  const { startSurah, startAyah, endSurah, endAyah } = range;
  if (
    startSurah < 1 ||
    startSurah > 114 ||
    endSurah < 1 ||
    endSurah > 114 ||
    startSurah > endSurah ||
    (startSurah === endSurah && startAyah > endAyah)
  ) {
    throw new Error(
      `Invalid ayah range: ${startSurah}:${startAyah}..${endSurah}:${endAyah}`,
    );
  }

  const ayahs: AyahRef[] = [];
  for (let surah = startSurah; surah <= endSurah; surah += 1) {
    const meta = SURAHS[surah - 1];
    if (!meta) {
      throw new Error(`Unknown surah number: ${surah}`);
    }
    const fromAyah = surah === startSurah ? startAyah : 1;
    const toAyah = surah === endSurah ? endAyah : meta.ayahCount;
    if (fromAyah < 1 || toAyah > meta.ayahCount || fromAyah > toAyah) {
      throw new Error(
        `Invalid ayah bounds for surah ${surah}: ${fromAyah}..${toAyah} (max ${meta.ayahCount})`,
      );
    }
    for (let ayah = fromAyah; ayah <= toAyah; ayah += 1) {
      ayahs.push({ surah, ayah });
    }
  }
  return ayahs;
}

/**
 * Converts a single ayah's raw `model.reference.units(surah, ayah)` payload
 * (which includes `TOKEN_WORD_BAR` separators) into canonical words & units
 * aligned with `@quran.ws/engine` `"surah:ayah:word"` keys.
 */
export function buildAyahReferenceEntries(
  surah: number,
  ayah: number,
  rawUnits: readonly number[],
  rawWords: readonly number[],
  baseRangeWordIndex: number,
  baseUnitOffset: number,
): { units: ReferenceUnit[]; words: ReferenceWord[] } {
  const groupedTokens = new Map<number, number[]>();
  let fallbackWordIdx = 0;

  for (let i = 0; i < rawUnits.length; i += 1) {
    const tokenId = rawUnits[i];
    if (tokenId === TOKEN_WORD_BAR) {
      fallbackWordIdx += 1;
      continue;
    }
    const wordIdx = i < rawWords.length ? rawWords[i] : fallbackWordIdx;
    let list = groupedTokens.get(wordIdx);
    if (!list) {
      list = [];
      groupedTokens.set(wordIdx, list);
    }
    list.push(tokenId);
  }

  const sortedWordIndices = Array.from(groupedTokens.keys()).sort((a, b) => a - b);
  const units: ReferenceUnit[] = [];
  const words: ReferenceWord[] = [];

  for (let localIdx = 0; localIdx < sortedWordIndices.length; localIdx += 1) {
    const tokenIds = groupedTokens.get(sortedWordIndices[localIdx]) ?? [];
    if (tokenIds.length === 0) {
      continue;
    }

    const rangeWordIndex = baseRangeWordIndex + words.length;
    const ayahWordNumber = words.length + 1;
    const unitStart = baseUnitOffset + units.length;

    for (let u = 0; u < tokenIds.length; u += 1) {
      units.push({
        tokenId: tokenIds[u],
        rangeWordIndex,
        ayahWordNumber,
        surah,
        ayah,
        isWordEnd: u === tokenIds.length - 1,
      });
    }

    words.push({
      wordKey: formatWordKey(surah, ayah, ayahWordNumber),
      surah,
      ayah,
      wordNumber: ayahWordNumber,
      rangeWordIndex,
      unitStart,
      unitEnd: baseUnitOffset + units.length,
      tokenIds,
    });
  }

  return { units, words };
}

/**
 * Loads and flattens `model.reference` for every ayah in `range`.
 * Supports single-ayah, multi-ayah, full-page, and cross-page ranges.
 */
export async function loadTasmeeReferenceSlice(
  reference: TajweedReference,
  range: TasmeeRangeSpec,
): Promise<TasmeeReferenceSlice> {
  if (!reference.isDownloaded) {
    await reference.fetch();
  }

  const ayahs = expandAyahRange(range);
  const allUnits: ReferenceUnit[] = [];
  const allWords: ReferenceWord[] = [];

  for (const { surah, ayah } of ayahs) {
    const [payload, tajweedWords] = await Promise.all([
      reference.units(surah, ayah),
      typeof reference.words === "function"
        ? reference.words(surah, ayah)
        : Promise.resolve([] as TajweedReferenceWord[]),
    ]);
    const { units, words } = buildAyahReferenceEntries(
      surah,
      ayah,
      payload.units,
      payload.words,
      allWords.length,
      allUnits.length,
    );
    const referenceWordByIndex = new Map<number, TajweedReferenceWord>(
      tajweedWords.map((word) => [word.index, word]),
    );
    const unitOffsetByWord = new Map<number, number>();
    const enrichedUnits = units.map((unit) => {
      const localWordIndex = unit.ayahWordNumber - 1;
      const referenceWord = referenceWordByIndex.get(localWordIndex);
      const offset = unitOffsetByWord.get(localWordIndex) ?? 0;
      unitOffsetByWord.set(localWordIndex, offset + 1);
      const flags = referenceWord?.flags[offset];
      const madd = referenceWord?.madd.find((entry) => entry.unit === offset);
      return {
        ...unit,
        ...(flags
          ? {
              tajweedFlags: flags,
              isGeminate: flags.geminate,
              isQalqalahSite: flags.qalqalahSite,
            }
          : {}),
        ...(madd
          ? {
              madd: {
                maddClass: madd.maddClass,
                scoring: madd.accepted,
              },
            }
          : {}),
      };
    });
    allUnits.push(...enrichedUnits);
    allWords.push(...words);
  }

  return {
    range,
    ayahs,
    units: allUnits,
    words: allWords,
  };
}

export interface AyahStartPrefix {
  readonly surah: number;
  readonly ayah: number;
  readonly words: readonly ReferenceWord[];
}

let ayahPrefixesCache: Promise<readonly AyahStartPrefix[]> | null = null;

/**
 * Loads the first-4-words prefix of every ayah (6236 entries) once and caches
 * it for Quran-wide auto-detect matching. Native uses the fast Rust bulk
 * loader; Web falls back to per-ayah `reference.units` calls.
 */
export function loadAllAyahStartPrefixes(
  reference: TajweedReference,
): Promise<readonly AyahStartPrefix[]> {
  if (!ayahPrefixesCache) {
    ayahPrefixesCache = (async () => {
      const prefixes: AyahStartPrefix[] = [];
      if (isTauriEnv()) {
        try {
          const records = await nativeTajweedReferenceAyahPrefixes();
          for (const rec of records) {
            const { words } = buildAyahReferenceEntries(
              rec.surah,
              rec.ayah,
              rec.ids,
              rec.word,
              0,
              0,
            );
            prefixes.push({
              surah: rec.surah,
              ayah: rec.ayah,
              words: words.slice(0, 4),
            });
          }
          return prefixes;
        } catch {
          // Fall through to the per-ayah Web loader below.
        }
      }
      if (!reference.isDownloaded) {
        await reference.fetch();
      }
      for (const meta of SURAHS) {
        for (let ayah = 1; ayah <= meta.ayahCount; ayah += 1) {
          const payload = await reference.units(meta.number, ayah);
          const { words } = buildAyahReferenceEntries(
            meta.number,
            ayah,
            payload.units,
            payload.words,
            0,
            0,
          );
          prefixes.push({
            surah: meta.number,
            ayah,
            words: words.slice(0, 4),
          });
        }
      }
      return prefixes;
    })();
  }
  return ayahPrefixesCache;
}

export function getNextAyahAfter(surah: number, ayah: number): AyahRef | null {
  const meta = SURAHS[surah - 1];
  if (!meta) {
    return null;
  }
  if (ayah < meta.ayahCount) {
    return { surah, ayah: ayah + 1 };
  }
  if (surah < 114) {
    return { surah: surah + 1, ayah: 1 };
  }
  return null;
}

export function buildRollingRangeFromAyah(
  startSurah: number,
  startAyah: number,
  maxAyahs = 40,
): TasmeeRangeSpec {
  const safeSurah = Math.min(114, Math.max(1, startSurah));
  const startMeta = SURAHS[safeSurah - 1];
  const safeAyah = Math.min(
    startMeta?.ayahCount ?? 1,
    Math.max(1, startAyah),
  );
  let remaining = Math.max(1, Math.round(maxAyahs));
  let endSurah = safeSurah;
  let endAyah = safeAyah;
  let cursor: AyahRef = { surah: safeSurah, ayah: safeAyah };
  remaining -= 1;
  while (remaining > 0) {
    const next = getNextAyahAfter(cursor.surah, cursor.ayah);
    if (!next) {
      break;
    }
    cursor = next;
    endSurah = cursor.surah;
    endAyah = cursor.ayah;
    remaining -= 1;
  }
  return {
    startSurah: safeSurah,
    startAyah: safeAyah,
    endSurah,
    endAyah,
  };
}

export function sliceReferenceByWordRange(
  slice: TasmeeReferenceSlice,
  startWordIndex: number,
  endWordIndex: number,
): TasmeeReferenceSlice {
  const safeStart = Math.max(0, Math.min(slice.words.length, startWordIndex));
  const safeEnd = Math.max(safeStart, Math.min(slice.words.length, endWordIndex));
  const selectedWords = slice.words.slice(safeStart, safeEnd);

  if (selectedWords.length === 0) {
    return {
      range: slice.range,
      ayahs: [],
      units: [],
      words: [],
    };
  }

  const units: ReferenceUnit[] = [];
  const words: ReferenceWord[] = [];
  const ayahs: AyahRef[] = [];
  const seenAyahs = new Set<string>();

  for (let localWordIdx = 0; localWordIdx < selectedWords.length; localWordIdx += 1) {
    const srcWord = selectedWords[localWordIdx];
    const ayahKey = `${srcWord.surah}:${srcWord.ayah}`;
    if (!seenAyahs.has(ayahKey)) {
      seenAyahs.add(ayahKey);
      ayahs.push({ surah: srcWord.surah, ayah: srcWord.ayah });
    }

    const unitStart = units.length;
    for (let u = 0; u < srcWord.tokenIds.length; u += 1) {
      units.push({
        tokenId: srcWord.tokenIds[u],
        rangeWordIndex: localWordIdx,
        ayahWordNumber: srcWord.wordNumber,
        surah: srcWord.surah,
        ayah: srcWord.ayah,
        isWordEnd: u === srcWord.tokenIds.length - 1,
      });
    }

    words.push({
      wordKey: srcWord.wordKey,
      surah: srcWord.surah,
      ayah: srcWord.ayah,
      wordNumber: srcWord.wordNumber,
      rangeWordIndex: localWordIdx,
      unitStart,
      unitEnd: units.length,
      tokenIds: srcWord.tokenIds,
    });
  }

  const first = selectedWords[0];
  const last = selectedWords[selectedWords.length - 1];

  return {
    range: {
      startSurah: first.surah,
      startAyah: first.ayah,
      endSurah: last.surah,
      endAyah: last.ayah,
    },
    ayahs,
    units,
    words,
  };
}
