import {
  getCountingSystemForMushaf,
  mapHafsAyahToRiwayah,
  mapRiwayahAyahToHafs,
} from "@/lib/qiraat-map";
import {
  isHafsRiwayahCode,
  mapRiwayahCodeToMushafId,
  resolveRiwayahCompatibility,
  type RiwayahCompatibilityResult,
  type RiwayahSwitchAction,
} from "@/lib/audio-riwayah-core";

export type { RiwayahCompatibilityResult, RiwayahSwitchAction };
export {
  isHafsRiwayahCode,
  mapRiwayahCodeToMushafId,
  resolveRiwayahCompatibility,
};

/**
 * Maps an ayah number in the active display Mushaf to the corresponding
 * canonical ayah number(s) in the recitation's riwayah.
 */
export function mapDisplayAyahToRecitationAyahs(
  displayMushafId: string,
  recitationRiwayahCode: string,
  surah: number,
  displayAyah: number,
): number[] {
  const recitationMushafId =
    mapRiwayahCodeToMushafId(recitationRiwayahCode) ?? "hafs";
  if (
    getCountingSystemForMushaf(displayMushafId) ===
    getCountingSystemForMushaf(recitationMushafId)
  ) {
    return [displayAyah];
  }
  const hafsAyahs = mapRiwayahAyahToHafs(displayMushafId, surah, displayAyah);
  const out = new Set<number>();
  for (const hafsAyah of hafsAyahs) {
    const mapped = mapHafsAyahToRiwayah(recitationMushafId, surah, hafsAyah);
    for (const target of mapped.targetAyahs) {
      out.add(target);
    }
  }
  return out.size > 0 ? Array.from(out).sort((a, b) => a - b) : [displayAyah];
}

/**
 * Maps a recitation ayah number back to the corresponding ayah number(s)
 * in the active display Mushaf for highlighting and page navigation.
 */
export function mapRecitationAyahToDisplayAyahs(
  displayMushafId: string,
  recitationRiwayahCode: string,
  surah: number,
  recitationAyah: number,
): number[] {
  const recitationMushafId =
    mapRiwayahCodeToMushafId(recitationRiwayahCode) ?? "hafs";
  if (
    getCountingSystemForMushaf(displayMushafId) ===
    getCountingSystemForMushaf(recitationMushafId)
  ) {
    return [recitationAyah];
  }
  const hafsAyahs = mapRiwayahAyahToHafs(
    recitationMushafId,
    surah,
    recitationAyah,
  );
  const out = new Set<number>();
  for (const hafsAyah of hafsAyahs) {
    const mapped = mapHafsAyahToRiwayah(displayMushafId, surah, hafsAyah);
    for (const target of mapped.targetAyahs) {
      out.add(target);
    }
  }
  return out.size > 0
    ? Array.from(out).sort((a, b) => a - b)
    : [recitationAyah];
}
