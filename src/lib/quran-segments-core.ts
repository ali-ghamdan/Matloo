export type SegmentCategoryId =
  | "believers_attributes"
  | "disbelievers_state"
  | "hypocrites_state"
  | "prophets_stories"
  | "nations_history"
  | "miracles_of_allah"
  | "rulings_and_laws"
  | "duaa_supplication";

export interface RawSegmentCategory {
  id: string;
  name_ar: string;
  color: string;
}

export interface RawQuranSegment {
  start: number;
  end: number;
  theme: string;
  category: string;
  color: string;
  description: string;
}

export interface RawSurahSegments {
  surah_name: string;
  surah_number: number;
  total_ayahs: number;
  segments: RawQuranSegment[];
}

export interface RawQuranSegmentsDataset {
  version: number;
  total_surahs: number;
  total_segments: number;
  categories: RawSegmentCategory[];
  surahs: RawSurahSegments[];
}

export interface DarkSegmentCategory {
  id: string;
  nameAr: string;
  swatchColor: string;
  bandHexEven: string;
  bandHexOdd: string;
}

export interface ResolvedAyahSegment {
  surah: number;
  segmentIndex: number;
  start: number;
  end: number;
  theme: string;
  category: string;
  categoryNameAr: string;
  description: string;
  swatchColor: string;
  bandColor: string;
}

export type MapRiwayahAyahToHafsFn = (
  mushafId: string,
  surah: number,
  ayah: number,
) => number[];

const DARK_CATEGORY_SWATCHES: Record<
  string,
  { nameAr: string; swatchColor: string }
> = {
  believers_attributes: {
    nameAr: "صفات المؤمنين",
    swatchColor: "#3D9978",
  },
  disbelievers_state: {
    nameAr: "أحوال الكافرين",
    swatchColor: "#D96B6B",
  },
  hypocrites_state: {
    nameAr: "صفات المنافقين",
    swatchColor: "#8FA3B0",
  },
  prophets_stories: {
    nameAr: "قصص الأنبياء",
    swatchColor: "#5B9BD5",
  },
  nations_history: {
    nameAr: "أخبار الأمم",
    swatchColor: "#D9934E",
  },
  miracles_of_allah: {
    nameAr: "دلائل القدرة الإلهية",
    swatchColor: "#A77BCA",
  },
  rulings_and_laws: {
    nameAr: "أحكام وتشريعات",
    swatchColor: "#C9B449",
  },
  duaa_supplication: {
    nameAr: "دعاء ومناجاة",
    swatchColor: "#4AA8A6",
  },
};

const FALLBACK_SWATCH = "#7E7A72";
const BAND_ALPHA_EVEN = "26";
const BAND_ALPHA_ODD = "33";

function withHexAlpha(hexColor: string, alphaHex: string): string {
  const normalized = hexColor.trim();
  if (/^#[0-9A-Fa-f]{6}$/.test(normalized)) {
    return `${normalized}${alphaHex}`;
  }
  return `${FALLBACK_SWATCH}${alphaHex}`;
}

export function getDarkCategoryPalette(
  categoryId: string,
  fallbackNameAr?: string,
): DarkSegmentCategory {
  const known = DARK_CATEGORY_SWATCHES[categoryId];
  const swatchColor = known?.swatchColor ?? FALLBACK_SWATCH;
  const nameAr = known?.nameAr ?? fallbackNameAr ?? categoryId;

  return {
    id: categoryId,
    nameAr,
    swatchColor,
    bandHexEven: withHexAlpha(swatchColor, BAND_ALPHA_EVEN),
    bandHexOdd: withHexAlpha(swatchColor, BAND_ALPHA_ODD),
  };
}

export function listDarkSegmentCategories(
  dataset: RawQuranSegmentsDataset,
): DarkSegmentCategory[] {
  return dataset.categories.map((cat) =>
    getDarkCategoryPalette(cat.id, cat.name_ar),
  );
}

export function buildSurahSegmentsIndex(
  dataset: RawQuranSegmentsDataset,
): Map<number, ResolvedAyahSegment[]> {
  const categoryNames = new Map<string, string>();
  for (const cat of dataset.categories) {
    categoryNames.set(cat.id, cat.name_ar);
  }

  const index = new Map<number, ResolvedAyahSegment[]>();

  for (const surahBlock of dataset.surahs) {
    const resolvedList: ResolvedAyahSegment[] = [];
    let prevCategory = "";
    let oddInRun = false;

    for (let i = 0; i < surahBlock.segments.length; i += 1) {
      const seg = surahBlock.segments[i];
      if (seg.category === prevCategory) {
        oddInRun = !oddInRun;
      } else {
        oddInRun = false;
        prevCategory = seg.category;
      }

      const palette = getDarkCategoryPalette(
        seg.category,
        categoryNames.get(seg.category),
      );

      resolvedList.push({
        surah: surahBlock.surah_number,
        segmentIndex: i,
        start: seg.start,
        end: seg.end,
        theme: seg.theme,
        category: seg.category,
        categoryNameAr: palette.nameAr,
        description: seg.description,
        swatchColor: palette.swatchColor,
        bandColor: oddInRun ? palette.bandHexOdd : palette.bandHexEven,
      });
    }

    index.set(surahBlock.surah_number, resolvedList);
  }

  return index;
}

export function resolveSegmentForHafsAyah(
  index: Map<number, ResolvedAyahSegment[]>,
  surah: number,
  hafsAyah: number,
): ResolvedAyahSegment | null {
  const segments = index.get(surah);
  if (!segments || segments.length === 0) {
    return null;
  }

  for (const seg of segments) {
    if (hafsAyah >= seg.start && hafsAyah <= seg.end) {
      return seg;
    }
  }

  return null;
}

export function resolveSegmentForMushafAyah(
  index: Map<number, ResolvedAyahSegment[]>,
  mushafId: string,
  surah: number,
  ayah: number,
  mapToHafs: MapRiwayahAyahToHafsFn,
): ResolvedAyahSegment | null {
  const hafsAyahs = mapToHafs(mushafId, surah, ayah);
  for (const hafsAyah of hafsAyahs) {
    const resolved = resolveSegmentForHafsAyah(index, surah, hafsAyah);
    if (resolved) {
      return resolved;
    }
  }
  return null;
}
