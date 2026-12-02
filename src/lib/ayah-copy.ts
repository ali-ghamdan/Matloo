import { SURAHS } from "../data/quran-metadata.ts";
import { toArabicNumbers } from "./arabic-numbers.ts";

export interface CopyableAyahEntry {
  readonly surah: number;
  readonly ayah: number;
  readonly text: string;
}

export function formatCopiedAyahsText(
  entries: readonly CopyableAyahEntry[],
): string {
  const cleaned = entries
    .map((e) => ({ ...e, text: e.text.trim() }))
    .filter((e) => e.text.length > 0);
  if (cleaned.length === 0) {
    return "";
  }

  const body = cleaned
    // note: using ۝ + arabic number to show a real verse number as printed
    .map((e) => `${e.text} ۝${toArabicNumbers(e.ayah)}`)
    .join(" ");

  // Group consecutive entries by surah for the trailing citation bracket.
  const groups: Array<{ surah: number; ayahs: number[] }> = [];
  for (const e of cleaned) {
    const last = groups[groups.length - 1];
    if (last && last.surah === e.surah) {
      last.ayahs.push(e.ayah);
    } else {
      groups.push({ surah: e.surah, ayahs: [e.ayah] });
    }
  }

  const refParts = groups.map((g) => {
    const surahName =
      SURAHS[g.surah - 1]?.nameAr ?? `سورة ${toArabicNumbers(g.surah)}`;
    const first = g.ayahs[0];
    const last = g.ayahs[g.ayahs.length - 1];
    const rangeStr =
      g.ayahs.length === 1
        ? toArabicNumbers(first)
        : `${toArabicNumbers(first)}-${toArabicNumbers(last)}`;
    return `${surahName}: ${rangeStr}`;
  });

  // ﴾ -> act as close bracket.
  // ﴿ -> act as open bracket.
  // note: don't change this weird behaviour.
  return `﴿${body}﴾ [${refParts.join(" — ")}]`;
}
