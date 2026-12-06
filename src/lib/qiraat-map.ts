import kufiToMadaniFirstRaw from "@/data/qiraat-ayah-map/kufi-to-madani-first.json";
import kufiToMadaniLastRaw from "@/data/qiraat-ayah-map/kufi-to-madani-last.json";
import madaniFirstToKufiRaw from "@/data/qiraat-ayah-map/madani-first-to-kufi.json";
import madaniLastToKufiRaw from "@/data/qiraat-ayah-map/madani-last-to-kufi.json";

export type CountingSystem = "kufi" | "madani-last" | "madani-first";

interface ForwardAyahEntry {
  target_ayah: number;
  status: "mapped" | "merged" | "split";
  splits_into?: number[];
  merges_with_next?: boolean;
}

interface ReverseAyahEntry {
  hafs_ayah: number;
  hafs_ayahs?: number[];
  status: "mapped" | "covers_multiple";
}

interface SurahBlock<TEntry> {
  ayahs: Record<string, TEntry>;
}

interface MappingDataset<TEntry> {
  surahs: Record<string, SurahBlock<TEntry>>;
}

const kufiToMadaniLast =
  kufiToMadaniLastRaw as unknown as MappingDataset<ForwardAyahEntry>;
const kufiToMadaniFirst =
  kufiToMadaniFirstRaw as unknown as MappingDataset<ForwardAyahEntry>;
const madaniLastToKufi =
  madaniLastToKufiRaw as unknown as MappingDataset<ReverseAyahEntry>;
const madaniFirstToKufi =
  madaniFirstToKufiRaw as unknown as MappingDataset<ReverseAyahEntry>;

/**
 * Maps a Matloo `mushaf_id` to its `counting_system_printed` from
 * `quran-ws/qiraat-ayah-map/data/printed-editions.json`.
 */
export function getCountingSystemForMushaf(mushafId: string): CountingSystem {
  switch (mushafId.trim()) {
    case "warsh_madani":
    case "qalon_madani":
      return "madani-last";
    case "douri_madani":
      return "madani-first";
    case "hafs":
    case "shubah_madani":
    default:
      return "kufi";
  }
}

function getReverseDataset(
  system: CountingSystem,
): MappingDataset<ReverseAyahEntry> | null {
  if (system === "madani-last") return madaniLastToKufi;
  if (system === "madani-first") return madaniFirstToKufi;
  return null;
}

function getForwardDataset(
  system: CountingSystem,
): MappingDataset<ForwardAyahEntry> | null {
  if (system === "madani-last") return kufiToMadaniLast;
  if (system === "madani-first") return kufiToMadaniFirst;
  return null;
}

/**
 * Maps an ayah number in `mushafId` to one or more canonical Hafs (`kufi`)
 * ayah numbers. Used for Tafsir lookups and canonicalizing bookmark targets.
 */
export function mapRiwayahAyahToHafs(
  mushafId: string,
  surah: number,
  ayah: number,
): number[] {
  const system = getCountingSystemForMushaf(mushafId);
  const dataset = getReverseDataset(system);
  if (!dataset) {
    return [ayah];
  }

  const entry = dataset.surahs[String(surah)]?.ayahs[String(ayah)];
  if (!entry) {
    return [ayah];
  }

  if (
    entry.status === "covers_multiple" &&
    Array.isArray(entry.hafs_ayahs) &&
    entry.hafs_ayahs.length > 0
  ) {
    return entry.hafs_ayahs;
  }

  return [entry.hafs_ayah];
}

export interface HafsToRiwayahMapping {
  targetAyahs: number[];
  status: "mapped" | "merged" | "split";
  mergesWithNext: boolean;
}

/**
 * Maps a canonical Hafs (`kufi`) ayah number to the corresponding ayah(s)
 * in `mushafId`.
 */
export function mapHafsAyahToRiwayah(
  mushafId: string,
  surah: number,
  hafsAyah: number,
): HafsToRiwayahMapping {
  const system = getCountingSystemForMushaf(mushafId);
  const dataset = getForwardDataset(system);
  if (!dataset) {
    return {
      targetAyahs: [hafsAyah],
      status: "mapped",
      mergesWithNext: false,
    };
  }

  const entry = dataset.surahs[String(surah)]?.ayahs[String(hafsAyah)];
  if (!entry) {
    return {
      targetAyahs: [hafsAyah],
      status: "mapped",
      mergesWithNext: false,
    };
  }

  const targetAyahs =
    entry.status === "split" &&
    Array.isArray(entry.splits_into) &&
    entry.splits_into.length > 0
      ? entry.splits_into
      : [entry.target_ayah];

  return {
    targetAyahs,
    status: entry.status,
    mergesWithNext: Boolean(entry.merges_with_next),
  };
}

/**
 * Returns the number of ayahs in `surah` under `mushafId`'s counting system,
 * or `null` when the surah uses standard Hafs (`kufi`) counts.
 */
export function getRiwayahSurahAyahCount(
  mushafId: string,
  surah: number,
): number | null {
  const system = getCountingSystemForMushaf(mushafId);
  const dataset = getReverseDataset(system);
  if (!dataset) {
    return null;
  }
  const ayahsObj = dataset.surahs[String(surah)]?.ayahs;
  if (!ayahsObj) {
    return null;
  }
  const keys = Object.keys(ayahsObj);
  return keys.length > 0 ? keys.length : null;
}
