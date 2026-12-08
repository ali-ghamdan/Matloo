/**
 * Computes each word's starting code-point offset in `uthmani-hafs.json`
 * (which `tajweed.json` spans index into), accounting for:
 * 1. The leading `"۞ "` (2 code points) on Rub' al-Hizb ayahs (`ayah > 1`)
 *    when `qpc` omits the rosette decoration.
 * 2. The 3 documented `uthmani-hafs.json` vs `qpc` text differences:
 *    - `27:20` (`مَا لِيَ` vs `مَالِيَ`) and `36:22` (`وَمَا لِيَ` vs `وَمَالِيَ`)
 *    - `35:43` (`ٱلسَّيِّئُ` precomposed `ئ` vs decomposed `ئ`)
 */
export function computeTajweedWordStarts(
  surah: number,
  ayah: number,
  words: ReadonlyArray<{ readonly qpc: string }>,
  hasRubuPrefix: boolean,
): number[] {
  const firstQpc = words[0]?.qpc ?? "";
  let offset = hasRubuPrefix && ayah > 1 && !firstQpc.startsWith("۞") ? 2 : 0;

  return words.map((w, idx) => {
    const from = offset;
    const len = [...w.qpc].length;
    let sep = 1;
    let delta = 0;

    if (surah === 27 && ayah === 20 && idx === 3 && w.qpc === "مَا") {
      sep = 0;
    } else if (surah === 36 && ayah === 22 && idx === 0 && w.qpc === "وَمَا") {
      sep = 0;
    } else if (surah === 35 && ayah === 43 && idx === 8 && len === 11) {
      delta = -1;
    }

    offset += len + delta + sep;
    return from;
  });
}

export interface SilentJoiningSpan {
  readonly wordIdx: number;
  readonly from: number;
  readonly to: number;
}

const SUN_LETTERS = new Set([
  "ت",
  "ث",
  "د",
  "ذ",
  "ر",
  "ز",
  "س",
  "ش",
  "ص",
  "ض",
  "ط",
  "ظ",
  "ل",
  "ن",
]);

function isCombiningMark(ch: string): boolean {
  return /\p{M}/u.test(ch);
}

/**
 * Detects silent/joining letters per `02-tajweed.md` directly from QPC text:
 * - `hamzatWaslSilent`: `ٱ` (`U+0671`) on `wordIdx > 0` (silent when connecting).
 * - `lamShamsiyah`: bare `ل` (`U+0644`, no diacritics/sukoon) after `ٱ`/`ا`/`لِ`
 *   followed by a sun letter carrying shadda (`U+0651`).
 */
export function detectSilentJoiningSpans(
  words: ReadonlyArray<{ readonly qpc: string }>,
): SilentJoiningSpan[] {
  const spans: SilentJoiningSpan[] = [];

  for (let wordIdx = 0; wordIdx < words.length; wordIdx += 1) {
    const chars = [...(words[wordIdx]?.qpc ?? "")];
    for (let i = 0; i < chars.length; i += 1) {
      const ch = chars[i] ?? "";

      if (ch === "\u0671" && wordIdx > 0) {
        let end = i;
        while (end + 1 < chars.length && isCombiningMark(chars[end + 1] ?? "")) {
          end += 1;
        }
        spans.push({ wordIdx, from: i, to: end });
        continue;
      }

      if (ch === "\u0644" && i > 0) {
        const next = chars[i + 1] ?? "";
        // Bare lam: next code point must be a sun letter (not a harakah/sukoon).
        if (!SUN_LETTERS.has(next)) continue;
        // Sun letter must carry shadda before the next base letter.
        let hasShadda = false;
        for (let k = i + 2; k < chars.length && isCombiningMark(chars[k] ?? ""); k += 1) {
          if (chars[k] === "\u0651") {
            hasShadda = true;
            break;
          }
        }
        if (!hasShadda) continue;

        const prev = chars[i - 1] ?? "";
        const prevPrev = i >= 2 ? (chars[i - 2] ?? "") : "";
        const isAlPrefix =
          prev === "\u0671" ||
          prev === "\u0627" ||
          (prev === "\u0650" && prevPrev === "\u0644");
        if (isAlPrefix) {
          spans.push({ wordIdx, from: i, to: i });
        }
      }
    }
  }

  return spans;
}
