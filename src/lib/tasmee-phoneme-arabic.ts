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
