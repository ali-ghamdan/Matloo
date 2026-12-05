import {
  buildInvertedIndex,
  getHighlightRanges,
  LRUCache,
  loadMorphology,
  loadQuranData,
  loadWordMap,
  normalizeArabic,
  search,
  type QuranText,
  type SearchContext,
  type SearchResponse,
} from "quran-search-engine";
import { SURAHS, type SurahMeta } from "../data/quran-metadata.ts";

export interface VerseSearchResult {
  surah: number;
  ayah: number;
  page: number;
  textDisplay: string;
  matchedTokens?: string[];
  matchedWordIndices?: number[];
}

export interface ChapterSearchResult {
  surah: number;
  nameAr: string;
  revelation: SurahMeta["revelation"];
  ayahCount: number;
  startPage: number;
}

export interface CombinedSearchResult {
  chapters: ChapterSearchResult[];
  verses: VerseSearchResult[];
}

export interface AyahRefInput {
  surah: number;
  ayah: number;
}

export interface AyahTextResult {
  surah: number;
  ayah: number;
  page: number;
  textDisplay: string;
}

export interface AyahPageRef {
  surah: number;
  ayah: number;
  page: number;
}

interface LoadedHafsEngine {
  context: SearchContext<QuranText>;
  bySurahAyah: Map<string, QuranText>;
  orderedVerses: QuranText[];
  cache: LRUCache<string, SearchResponse<QuranText>>;
}

interface NormalizedSurahEntry {
  meta: SurahMeta;
  normalizedName: string;
  normalizedWithPrefix: string;
}

const DEFAULT_VERSE_LIMIT = 50;
const MAX_VERSE_LIMIT = 200;

let hafsEnginePromise: Promise<LoadedHafsEngine> | null = null;

const NORMALIZED_SURAHS: readonly NormalizedSurahEntry[] = SURAHS.map((meta) => {
  const normalizedName = normalizeArabic(meta.nameAr);
  return {
    meta,
    normalizedName,
    normalizedWithPrefix: normalizeArabic(`سورة ${meta.nameAr}`),
  };
});

async function getHafsEngine(): Promise<LoadedHafsEngine> {
  if (hafsEnginePromise) {
    return hafsEnginePromise;
  }

  hafsEnginePromise = (async () => {
    const [quranData, morphologyMap, wordMap] = await Promise.all([
      loadQuranData(),
      loadMorphology(),
      loadWordMap(),
    ]);

    const invertedIndex = buildInvertedIndex(morphologyMap, quranData);
    const bySurahAyah = new Map<string, QuranText>();
    const orderedVerses: QuranText[] = [];

    for (const verse of quranData.values()) {
      bySurahAyah.set(`${verse.sura_id}:${verse.aya_id}`, verse);
      orderedVerses.push(verse);
    }

    orderedVerses.sort((a, b) =>
      a.sura_id !== b.sura_id ? a.sura_id - b.sura_id : a.aya_id - b.aya_id,
    );

    return {
      context: {
        quranData,
        morphologyMap,
        wordMap,
        invertedIndex,
      },
      bySurahAyah,
      orderedVerses,
      cache: new LRUCache<string, SearchResponse<QuranText>>(64),
    };
  })().catch((error: unknown) => {
    hafsEnginePromise = null;
    throw error;
  });

  return hafsEnginePromise;
}

export function searchChapters(query: string): ChapterSearchResult[] {
  const normalizedQuery = normalizeArabic(query).trim();
  if (!normalizedQuery) {
    return [];
  }

  const strippedPrefix = normalizedQuery.replace(/^سوره\s+|^سورة\s+/, "").trim();
  const effectiveQuery = strippedPrefix || normalizedQuery;

  const exactMatches: ChapterSearchResult[] = [];
  const prefixMatches: ChapterSearchResult[] = [];
  const partialMatches: ChapterSearchResult[] = [];

  for (const entry of NORMALIZED_SURAHS) {
    const { meta, normalizedName, normalizedWithPrefix } = entry;
    const item: ChapterSearchResult = {
      surah: meta.number,
      nameAr: meta.nameAr,
      revelation: meta.revelation,
      ayahCount: meta.ayahCount,
      startPage: meta.startPage,
    };

    if (
      normalizedName === effectiveQuery ||
      normalizedWithPrefix === normalizedQuery
    ) {
      exactMatches.push(item);
    } else if (
      normalizedName.startsWith(effectiveQuery) ||
      normalizedWithPrefix.startsWith(normalizedQuery)
    ) {
      prefixMatches.push(item);
    } else if (
      normalizedName.includes(effectiveQuery) ||
      normalizedWithPrefix.includes(normalizedQuery)
    ) {
      partialMatches.push(item);
    }
  }

  return [...exactMatches, ...prefixMatches, ...partialMatches];
}

export function computeMatchedWordIndices(
  uthmani: string,
  matchedTokens: readonly string[] | undefined,
  tokenTypes?: Record<string, import("quran-search-engine").MatchType>,
): number[] {
  if (!uthmani || !matchedTokens || matchedTokens.length === 0) {
    return [];
  }

  const ranges = getHighlightRanges(uthmani, matchedTokens, tokenTypes);
  const normalizedTargets = new Set(
    matchedTokens
      .map((token) => normalizeArabic(token).trim())
      .filter((token) => token.length > 0),
  );

  const matched = new Set<number>();
  let wordNumber = 0;
  const tokenRegex = /\S+/g;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(uthmani)) !== null) {
    const rawToken = match[0];
    const normalizedToken = normalizeArabic(rawToken).trim();
    // Skip standalone Quranic waqf/pause marks that do not count as QVP words.
    if (normalizedToken.length === 0) {
      continue;
    }

    wordNumber += 1;
    const tokenStart = match.index;
    const tokenEnd = tokenStart + rawToken.length;

    const overlapsHighlight = ranges.some(
      (range) => range.start < tokenEnd && range.end > tokenStart,
    );
    if (overlapsHighlight) {
      matched.add(wordNumber);
      continue;
    }

    for (const target of normalizedTargets) {
      if (
        normalizedToken === target ||
        normalizedToken.includes(target) ||
        target.includes(normalizedToken)
      ) {
        matched.add(wordNumber);
        break;
      }
    }
  }

  return [...matched].sort((a, b) => a - b);
}

export async function searchQuranCombined(
  query: string,
  limit = DEFAULT_VERSE_LIMIT,
): Promise<CombinedSearchResult> {
  const trimmed = query.trim();
  if (!trimmed) {
    return { chapters: [], verses: [] };
  }

  const chapters = searchChapters(trimmed);
  const clampedLimit = Math.min(
    MAX_VERSE_LIMIT,
    Math.max(1, Math.trunc(limit)),
  );

  const engine = await getHafsEngine();
  let verses: VerseSearchResult[];

  try {
    const response = search(
      trimmed,
      engine.context,
      {
        lemma: true,
        root: false,
        fuzzy: false,
      },
      {
        page: 1,
        limit: clampedLimit,
      },
      undefined,
      engine.cache,
    );

    verses = response.results.map((item) => ({
      surah: item.sura_id,
      ayah: item.aya_id,
      page: item.page_id,
      textDisplay: item.uthmani,
      matchedTokens: item.matchedTokens,
      matchedWordIndices: computeMatchedWordIndices(
        item.uthmani,
        item.matchedTokens,
        item.tokenTypes,
      ),
    }));
  } catch {
    verses = [];
  }

  return { chapters, verses };
}

export async function getAyahTexts(
  ayahs: readonly AyahRefInput[],
): Promise<AyahTextResult[]> {
  if (ayahs.length === 0) {
    return [];
  }

  const engine = await getHafsEngine();
  const results: AyahTextResult[] = [];

  for (const item of ayahs) {
    const verse = engine.bySurahAyah.get(`${item.surah}:${item.ayah}`);
    if (verse) {
      results.push({
        surah: verse.sura_id,
        ayah: verse.aya_id,
        page: verse.page_id,
        textDisplay: verse.uthmani,
      });
    }
  }

  return results;
}

export async function getAyahPage(
  surah: number,
  ayah: number,
): Promise<number | null> {
  const engine = await getHafsEngine();
  const verse = engine.bySurahAyah.get(`${surah}:${ayah}`);
  return verse ? verse.page_id : null;
}

export async function getAyahRange(
  start: AyahRefInput,
  end: AyahRefInput,
): Promise<AyahPageRef[]> {
  const isForward =
    start.surah < end.surah ||
    (start.surah === end.surah && start.ayah <= end.ayah);
  const from = isForward ? start : end;
  const to = isForward ? end : start;

  const engine = await getHafsEngine();
  const results: AyahPageRef[] = [];

  for (const verse of engine.orderedVerses) {
    const afterStart =
      verse.sura_id > from.surah ||
      (verse.sura_id === from.surah && verse.aya_id >= from.ayah);
    if (!afterStart) {
      continue;
    }

    const beforeEnd =
      verse.sura_id < to.surah ||
      (verse.sura_id === to.surah && verse.aya_id <= to.ayah);
    if (!beforeEnd) {
      break;
    }

    results.push({
      surah: verse.sura_id,
      ayah: verse.aya_id,
      page: verse.page_id,
    });
  }

  return results;
}

export async function getFirstAyahOnPage(
  page: number,
): Promise<AyahPageRef | null> {
  const engine = await getHafsEngine();
  for (const verse of engine.orderedVerses) {
    if (verse.page_id === page) {
      return {
        surah: verse.sura_id,
        ayah: verse.aya_id,
        page: verse.page_id,
      };
    }
  }
  return null;
}

export async function getAdjacentAyah(
  surah: number,
  ayah: number,
  direction: "prev" | "next",
): Promise<AyahPageRef | null> {
  const engine = await getHafsEngine();
  const index = engine.orderedVerses.findIndex(
    (verse) => verse.sura_id === surah && verse.aya_id === ayah,
  );
  if (index === -1) {
    return null;
  }
  const nextIndex = direction === "next" ? index + 1 : index - 1;
  const target = engine.orderedVerses[nextIndex];
  if (!target) {
    return null;
  }
  return {
    surah: target.sura_id,
    ayah: target.aya_id,
    page: target.page_id,
  };
}

export async function getSurahsOnPage(page: number): Promise<number[]> {
  const engine = await getHafsEngine();
  const seen = new Set<number>();
  const surahs: number[] = [];
  for (const verse of engine.orderedVerses) {
    if (verse.page_id === page && !seen.has(verse.sura_id)) {
      seen.add(verse.sura_id);
      surahs.push(verse.sura_id);
    }
  }
  return surahs;
}
