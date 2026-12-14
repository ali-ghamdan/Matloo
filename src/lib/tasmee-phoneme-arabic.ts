import { TOKEN_BLANK, TOKEN_WORD_BAR } from "./tasmee-reference.ts";

const CONSONANT_MAP: Readonly<Record<number, string>> = {
  2: "ء",
  3: "ب",
  4: "ت",
  5: "ث",
  6: "ج",
  7: "ح",
  8: "خ",
  9: "د",
  10: "ذ",
  11: "ر",
  12: "ز",
  13: "س",
  14: "ش",
  15: "ص",
  16: "ض",
  17: "ط",
  18: "ظ",
  19: "ع",
  20: "غ",
  21: "ف",
  22: "ق",
  23: "ك",
  24: "ل",
  25: "م",
  26: "ن",
  27: "ه",
  28: "و",
  29: "ي",
  30: "نْ",
};

/**
 * Converts TajweedFormer 38-token phoneme IDs into readable Arabic script
 * without any Latin vowel placeholders (e.g. `ء aa م ii ن` -> `آمِين`).
 */
export function phonemeIdsToArabic(tokenIds: readonly number[]): string {
  const words: string[] = [];
  let current = "";
  let prevTokenId = -1;

  for (const id of tokenIds) {
    if (id === TOKEN_BLANK || id === 37) {
      continue;
    }
    if (id === TOKEN_WORD_BAR) {
      if (current.length > 0) {
        words.push(current);
        current = "";
      }
      prevTokenId = id;
      continue;
    }

    const cons = CONSONANT_MAP[id];
    if (cons) {
      current += cons;
      prevTokenId = id;
      continue;
    }

    if (id === 31) {
      current += "\u064E";
    } else if (id === 32) {
      current += "\u0650";
    } else if (id === 33) {
      current += "\u064F";
    } else if (id === 34) {
      if (prevTokenId === 2 && current.endsWith("ء")) {
        current = `${current.slice(0, -1)}آ`;
      } else {
        current += "\u064Eا";
      }
    } else if (id === 35) {
      current += "\u0650ي";
    } else if (id === 36) {
      current += "\u064Fو";
    }
    prevTokenId = id;
  }

  if (current.length > 0) {
    words.push(current);
  }

  return words.join(" ");
}

/**
 * Formats the single last line heard using confirmed Uthmanic Mushaf words
 * plus any in-progress trailing phonemes converted to clean Arabic script.
 */
export function formatLastHeardLine(
  uthmanicWordsByKey: ReadonlyMap<string, string>,
  revealedWordKeys: readonly string[],
  trailingPhonemeIds: readonly number[],
  maxWords = 9,
): string {
  const tailKeys =
    revealedWordKeys.length > maxWords
      ? revealedWordKeys.slice(revealedWordKeys.length - maxWords)
      : revealedWordKeys;

  const parts: string[] = [];
  for (const key of tailKeys) {
    const word = uthmanicWordsByKey.get(key);
    if (word) {
      parts.push(word);
    }
  }

  const trailingArabic = phonemeIdsToArabic(trailingPhonemeIds).trim();
  if (trailingArabic.length > 0) {
    parts.push(trailingArabic);
  }

  return parts.join(" ");
}

export interface HighlightedLetterSegment {
  readonly text: string;
  readonly status: "normal" | "warning" | "error";
}

const ARABIC_COMBINING_RE = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/;

/**
 * Splits an Arabic Uthmanic word into grapheme clusters so each base letter
 * stays attached to all of its following tashkeel / tajweed marks.
 */
export function splitArabicGraphemes(word: string): string[] {
  const clusters: string[] = [];
  for (const ch of word) {
    if (ARABIC_COMBINING_RE.test(ch) && clusters.length > 0) {
      clusters[clusters.length - 1] += ch;
    } else {
      clusters.push(ch);
    }
  }
  return clusters;
}

function isConsonantOrMaddToken(id: number): boolean {
  return (id >= 2 && id <= 30) || (id >= 34 && id <= 36);
}

function isSilentCarrierCluster(cluster: string): boolean {
  const base = cluster[0] ?? "";
  return base === "\u0671" || base === "\u0640";
}

function mapTokenIndicesToClusters(
  clusters: readonly string[],
  tokenIds: readonly number[],
): number[] {
  const baseIndices: number[] = [];
  for (let i = 0; i < clusters.length; i += 1) {
    if (!isSilentCarrierCluster(clusters[i])) {
      baseIndices.push(i);
    }
  }
  if (baseIndices.length === 0) {
    for (let i = 0; i < clusters.length; i += 1) {
      baseIndices.push(i);
    }
  }

  let consCount = 0;
  for (const id of tokenIds) {
    if (isConsonantOrMaddToken(id)) {
      consCount += 1;
    }
  }

  const mapping: number[] = [];
  let seenCons = 0;
  for (let t = 0; t < tokenIds.length; t += 1) {
    const id = tokenIds[t];
    if (isConsonantOrMaddToken(id)) {
      const ratio = consCount > 0 ? seenCons / consCount : 0;
      const idx = Math.min(
        baseIndices.length - 1,
        Math.floor(ratio * baseIndices.length),
      );
      mapping.push(baseIndices[idx] ?? 0);
      seenCons += 1;
    } else {
      const prevCluster = mapping.length > 0 ? mapping[mapping.length - 1] : baseIndices[0] ?? 0;
      mapping.push(prevCluster);
    }
  }
  return mapping;
}

function mergeHighlightSegments(
  clusters: readonly string[],
  statuses: readonly ("normal" | "warning" | "error")[],
): HighlightedLetterSegment[] {
  const result: HighlightedLetterSegment[] = [];
  for (let i = 0; i < clusters.length; i += 1) {
    const status = statuses[i] ?? "normal";
    const text = clusters[i];
    if (result.length > 0 && result[result.length - 1].status === status) {
      result[result.length - 1] = {
        status,
        text: result[result.length - 1].text + text,
      };
    } else {
      result.push({ text, status });
    }
  }
  return result;
}

/**
 * Highlights the exact differing letter grapheme clusters inside an Uthmanic
 * word using either a calibrated `siteConsonantOffset` or a DP edit-script
 * alignment between `expectedTokenIds` and `heardTokenIds`.
 */
export function highlightUthmanicWordLetters(
  uthmanicWord: string,
  expectedTokenIds: readonly number[],
  heardTokenIds: readonly number[],
  severity: "red" | "amber",
  siteConsonantOffset?: number,
): HighlightedLetterSegment[] {
  const clusters = splitArabicGraphemes(uthmanicWord);
  if (clusters.length === 0) {
    return [];
  }

  const highlightStatus: "warning" | "error" =
    severity === "amber" ? "warning" : "error";
  const statuses: ("normal" | "warning" | "error")[] = new Array(
    clusters.length,
  ).fill("normal");

  if (
    typeof siteConsonantOffset === "number" &&
    Number.isFinite(siteConsonantOffset) &&
    siteConsonantOffset >= 0
  ) {
    const baseIndices: number[] = [];
    for (let i = 0; i < clusters.length; i += 1) {
      if (!isSilentCarrierCluster(clusters[i])) {
        baseIndices.push(i);
      }
    }
    const targetList =
      baseIndices.length > 0
        ? baseIndices
        : clusters.map((_, idx) => idx);
    const clamped = Math.min(
      targetList.length - 1,
      Math.max(0, Math.floor(siteConsonantOffset)),
    );
    statuses[targetList[clamped]] = highlightStatus;
    return mergeHighlightSegments(clusters, statuses);
  }

  const exp = expectedTokenIds.filter((id) => id !== TOKEN_BLANK && id !== TOKEN_WORD_BAR && id !== 37);
  const hrd = heardTokenIds.filter((id) => id !== TOKEN_BLANK && id !== TOKEN_WORD_BAR && id !== 37);

  if (exp.length === 0 || hrd.length === 0) {
    statuses.fill(highlightStatus);
    return mergeHighlightSegments(clusters, statuses);
  }

  const n = exp.length;
  const m = hrd.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () =>
    new Array<number>(m + 1).fill(0),
  );
  for (let i = 0; i <= n; i += 1) dp[i][0] = i;
  for (let j = 0; j <= m; j += 1) dp[0][j] = j;

  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= m; j += 1) {
      const cost = exp[i - 1] === hrd[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost,
      );
    }
  }

  // If completely unrelated, highlight the whole word.
  if (dp[n][m] >= Math.max(n, m)) {
    statuses.fill(highlightStatus);
    return mergeHighlightSegments(clusters, statuses);
  }

  const tokenToCluster = mapTokenIndicesToClusters(clusters, exp);
  let i = n;
  let j = m;
  let anyHighlighted = false;

  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && dp[i][j] === dp[i - 1][j - 1] && exp[i - 1] === hrd[j - 1]) {
      i -= 1;
      j -= 1;
    } else if (i > 0 && j > 0 && dp[i][j] === dp[i - 1][j - 1] + 1) {
      statuses[tokenToCluster[i - 1] ?? 0] = highlightStatus;
      anyHighlighted = true;
      i -= 1;
      j -= 1;
    } else if (i > 0 && dp[i][j] === dp[i - 1][j] + 1) {
      statuses[tokenToCluster[i - 1] ?? 0] = highlightStatus;
      anyHighlighted = true;
      i -= 1;
    } else {
      j -= 1;
    }
  }

  if (!anyHighlighted) {
    statuses.fill(highlightStatus);
  }

  return mergeHighlightSegments(clusters, statuses);
}

export interface LetterCharRange {
  readonly from: number;
  readonly to: number;
  readonly status: "warning" | "error";
}

export function tokenIndexToCharRange(
  qpcWord: string,
  expectedTokenIds: readonly number[],
  tokenIndexInWord: number,
): { readonly from: number; readonly to: number } | null {
  if (!qpcWord || tokenIndexInWord < 0 || tokenIndexInWord >= expectedTokenIds.length) {
    return null;
  }
  const clusters = splitArabicGraphemes(qpcWord);
  if (clusters.length === 0) {
    return null;
  }
  const clusterIdx = mapTokenIndicesToClusters(clusters, expectedTokenIds)[tokenIndexInWord];
  if (clusterIdx === undefined || clusterIdx < 0 || clusterIdx >= clusters.length) {
    return null;
  }
  let from = 0;
  for (let i = 0; i < clusterIdx; i += 1) {
    from += Array.from(clusters[i]).length;
  }
  const to = from + Array.from(clusters[clusterIdx]).length - 1;
  return { from, to };
}

export function computeLetterHighlightRanges(
  qpcWord: string,
  expectedTokenIds: readonly number[],
  heardTokenIds: readonly number[],
  severity: "red" | "amber",
  siteConsonantOffset?: number,
): LetterCharRange[] {
  const segments = highlightUthmanicWordLetters(
    qpcWord,
    expectedTokenIds,
    heardTokenIds,
    severity,
    siteConsonantOffset,
  );
  const ranges: LetterCharRange[] = [];
  let cpOffset = 0;
  for (const seg of segments) {
    const cpLen = Array.from(seg.text).length;
    if (cpLen > 0 && (seg.status === "error" || seg.status === "warning")) {
      ranges.push({
        from: cpOffset,
        to: cpOffset + cpLen - 1,
        status: seg.status,
      });
    }
    cpOffset += cpLen;
  }
  return ranges;
}
