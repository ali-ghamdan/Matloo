import duriRaw from "@/data/tajweed-qiraat/duri.json";
import qaloonRaw from "@/data/tajweed-qiraat/qaloon.json";
import rulesRaw from "@/data/tajweed-qiraat/rules.json";
import shubahRaw from "@/data/tajweed-qiraat/shubah.json";
import susiRaw from "@/data/tajweed-qiraat/susi.json";
import warshRaw from "@/data/tajweed-qiraat/warsh.json";
import {
  buildQiraatLegend,
  describeQiraatRuleFromCatalogue,
  getAnnotatedAyahsInSurahFromPack,
  getKhilafAyahsFromPack,
  getQiraatRiwayahForMushaf,
  getQiraatRuleColors,
  getWordRulesFromPack,
  hasAnyQiraatDataInAyah,
  hasKhilafInPack,
  hasWordRulesInAyahFromPack,
  mapBaseLetterRangeToCodePoints,
  type CodePointRange,
  type QiraatLegendItem,
  type QiraatRiwayahSlug,
  type QiraatRuleColorPair,
  type QiraatRuleDescription,
  type QiraatRulesCatalogue,
  type QiraatWordRule,
  type RawQiraatTajweedPack,
} from "@/lib/qiraat-tajweed-core";

export type {
  CodePointRange,
  QiraatLegendItem,
  QiraatRiwayahSlug,
  QiraatRuleColorPair,
  QiraatRuleDescription,
  QiraatRulesCatalogue,
  QiraatWordRule,
  RawQiraatTajweedPack,
};

export {
  getQiraatRiwayahForMushaf,
  getQiraatRuleColors,
  mapBaseLetterRangeToCodePoints,
};

const RULES_CATALOGUE = rulesRaw as unknown as QiraatRulesCatalogue;

const PACKS_BY_RIWAYAH: Readonly<Record<QiraatRiwayahSlug, RawQiraatTajweedPack>> = {
  warsh: warshRaw as unknown as RawQiraatTajweedPack,
  qaloon: qaloonRaw as unknown as RawQiraatTajweedPack,
  shubah: shubahRaw as unknown as RawQiraatTajweedPack,
  duri: duriRaw as unknown as RawQiraatTajweedPack,
  susi: susiRaw as unknown as RawQiraatTajweedPack,
};

export function getAvailableQiraatRiwayat(): readonly QiraatRiwayahSlug[] {
  return ["warsh", "qaloon", "shubah", "duri", "susi"];
}

export function getQiraatPackForMushaf(
  mushafId: string,
): RawQiraatTajweedPack | null {
  const slug = getQiraatRiwayahForMushaf(mushafId);
  return slug ? PACKS_BY_RIWAYAH[slug] : null;
}

export function describeQiraatRule(rule: string): QiraatRuleDescription | null {
  return describeQiraatRuleFromCatalogue(RULES_CATALOGUE, rule);
}

export function getQiraatLegend(mushafId: string): QiraatLegendItem[] {
  const pack = getQiraatPackForMushaf(mushafId);
  if (!pack) {
    return [];
  }
  return buildQiraatLegend(pack, RULES_CATALOGUE);
}

export function getQiraatKhilafAyahs(
  mushafId: string,
  surah: number,
): readonly number[] {
  const pack = getQiraatPackForMushaf(mushafId);
  if (!pack) {
    return [];
  }
  return getKhilafAyahsFromPack(pack, surah);
}

export function hasQiraatKhilaf(
  mushafId: string,
  surah: number,
  ayah: number,
): boolean {
  const pack = getQiraatPackForMushaf(mushafId);
  if (!pack) {
    return false;
  }
  return hasKhilafInPack(pack, surah, ayah);
}

export function hasQiraatAnnotations(
  mushafId: string,
  surah: number,
  ayah: number,
): boolean {
  const pack = getQiraatPackForMushaf(mushafId);
  if (!pack) {
    return false;
  }
  return hasAnyQiraatDataInAyah(pack, surah, ayah);
}

export function getQiraatAnnotatedAyahsInSurah(
  mushafId: string,
  surah: number,
): number[] {
  const pack = getQiraatPackForMushaf(mushafId);
  if (!pack) {
    return [];
  }
  return getAnnotatedAyahsInSurahFromPack(pack, surah);
}

export function getQiraatSurahAnnotationCount(
  mushafId: string,
  surah: number,
): number {
  return getQiraatAnnotatedAyahsInSurah(mushafId, surah).length;
}

export function hasQiraatWordRules(
  mushafId: string,
  surah: number,
  ayah: number,
): boolean {
  const pack = getQiraatPackForMushaf(mushafId);
  if (!pack) {
    return false;
  }
  return hasWordRulesInAyahFromPack(pack, surah, ayah);
}

export function getQiraatWordRules(
  mushafId: string,
  surah: number,
  ayah: number,
): QiraatWordRule[] {
  const pack = getQiraatPackForMushaf(mushafId);
  if (!pack) {
    return [];
  }
  return getWordRulesFromPack(pack, surah, ayah);
}
