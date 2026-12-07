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
