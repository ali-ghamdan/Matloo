export type TimingLevel = "phoneme" | "letter" | "word" | "ayah";

export type AudioQualityTier = "original" | "mp3_64" | "opus_48";

export interface RecitationCoverage {
  complete: boolean;
  surahs: number[];
}

export interface RecitationAudioTemplate {
  base: string;
  files: Partial<Record<AudioQualityTier, string>>;
}

export interface SurahFileTierInfo {
  url: string;
  bytes?: number | null;
  sha256?: string | null;
  bitrate_kbps?: number | null;
}

export type SurahFilesMap = Partial<Record<AudioQualityTier, SurahFileTierInfo>>;

export interface RecitationItem {
  code: string;
  id: number;
  reciterCode: string;
  reciterName: string;
  reciterImageUrl: string | null;
  riwayahCode: string;
  riwayahName: string;
  qiraahCode: string | null;
  style: string | null;
  hasAyahTimings: boolean;
  coverage: RecitationCoverage;
  audio: RecitationAudioTemplate;
  updatedAt: string | null;
  isFavorite: boolean;
}

export interface SurahFileItem {
  recitationCode: string;
  surah: number;
  durationMs: number | null;
  timings: TimingLevel[];
  files: SurahFilesMap;
}

export function parseCoverageJson(raw: string): RecitationCoverage {
  try {
    const parsed = JSON.parse(raw) as Partial<RecitationCoverage>;
    return {
      complete: Boolean(parsed.complete),
      surahs: Array.isArray(parsed.surahs) ? parsed.surahs : [],
    };
  } catch {
    return { complete: false, surahs: [] };
  }
}

export function parseAudioTemplateJson(raw: string): RecitationAudioTemplate {
  try {
    const parsed = JSON.parse(raw) as Partial<RecitationAudioTemplate>;
    return {
      base: typeof parsed.base === "string" ? parsed.base : "",
      files: parsed.files ?? {},
    };
  } catch {
    return { base: "", files: {} };
  }
}

const LOWEST_SIZE_TIER_ORDER: readonly AudioQualityTier[] = [
  "opus_48",
  "mp3_64",
  "original",
];

export function parseSurahFilesJson(raw: string | null | undefined): SurahFilesMap {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    return parsed as SurahFilesMap;
  } catch {
    return {};
  }
}

export function pickLowestSizeTierFromFiles(
  files: SurahFilesMap,
): AudioQualityTier {
  let bestTier: AudioQualityTier | null = null;
  let bestBytes = Number.POSITIVE_INFINITY;

  for (const tier of LOWEST_SIZE_TIER_ORDER) {
    const info = files[tier];
    if (info && typeof info.bytes === "number" && info.bytes > 0) {
      if (info.bytes < bestBytes) {
        bestBytes = info.bytes;
        bestTier = tier;
      }
    }
  }

  if (bestTier) {
    return bestTier;
  }
  for (const tier of LOWEST_SIZE_TIER_ORDER) {
    if (files[tier]?.url) {
      return tier;
    }
  }
  return "original";
}

export function pickLowestSizeAudioUrl(
  filesJson: string | null | undefined,
  template: RecitationAudioTemplate,
  surah: number,
): string | null {
  const files = parseSurahFilesJson(filesJson);
  const tier = pickLowestSizeTierFromFiles(files);
  if (files[tier]?.url) {
    return files[tier].url;
  }
  for (const fallbackTier of LOWEST_SIZE_TIER_ORDER) {
    if (template.files[fallbackTier]) {
      return buildSurahAudioUrl(template, surah, fallbackTier);
    }
  }
  return buildSurahAudioUrl(template, surah, "original");
}

export function buildSurahAudioUrl(
  template: RecitationAudioTemplate,
  surah: number,
  tier: AudioQualityTier = "opus_48",
): string | null {
  const pattern = template.files[tier] ?? template.files.original;
  if (!template.base || !pattern) {
    return null;
  }
  const padded = String(surah).padStart(3, "0");
  const filePart = pattern.replace("{surah:03d}", padded);
  return `${template.base.replace(/\/+$/, "")}/${filePart.replace(/^\/+/, "")}`;
}

const RECITATION_STYLE_AR: Record<string, string> = {
  murattal: "مرتل",
  mujawwad: "مجود",
  muallim: "معلم",
  teacher: "معلم",
  hadr: "حدر",
  tahqiq: "تحقيق",
  tadwir: "تدوير",
  qasr: "بقصر المنفصل",
  archival: "أرشيفية",
  featured: "مميزة",
};

export function formatRecitationStyleAr(
  style: string | null | undefined,
): string | null {
  if (!style) return null;
  const trimmed = style.trim();
  if (!trimmed) return null;
  const normalized = trimmed.toLowerCase();
  return RECITATION_STYLE_AR[normalized] ?? trimmed;
}
