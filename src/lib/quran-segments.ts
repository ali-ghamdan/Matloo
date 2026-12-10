import rawSegmentsJson from "@/data/quran-segments.json";
import { mapRiwayahAyahToHafs } from "@/lib/qiraat-map";
import {
  buildSurahSegmentsIndex,
  listDarkSegmentCategories,
  resolveSegmentForMushafAyah,
  type DarkSegmentCategory,
  type RawQuranSegmentsDataset,
  type ResolvedAyahSegment,
  type SegmentCategoryId,
} from "@/lib/quran-segments-core";

export type {
  DarkSegmentCategory,
  ResolvedAyahSegment,
  SegmentCategoryId,
};

const DATASET = rawSegmentsJson as unknown as RawQuranSegmentsDataset;
const SURAH_SEGMENTS_INDEX = buildSurahSegmentsIndex(DATASET);

export const SEGMENT_CATEGORIES: DarkSegmentCategory[] =
  listDarkSegmentCategories(DATASET);

export function getAyahSegment(
  mushafId: string,
  surah: number,
  ayah: number,
): ResolvedAyahSegment | null {
  return resolveSegmentForMushafAyah(
    SURAH_SEGMENTS_INDEX,
    mushafId,
    surah,
    ayah,
    mapRiwayahAyahToHafs,
  );
}

export function getSurahSegments(surah: number): ResolvedAyahSegment[] {
  return SURAH_SEGMENTS_INDEX.get(surah) ?? [];
}
