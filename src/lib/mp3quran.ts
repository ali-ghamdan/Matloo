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

export function buildSurahAudioUrl(
  template: RecitationAudioTemplate,
  surah: number,
  tier: AudioQualityTier = "original",
): string | null {
  const pattern = template.files[tier] ?? template.files.original;
  if (!template.base || !pattern) {
    return null;
  }
  const padded = String(surah).padStart(3, "0");
  const filePart = pattern.replace("{surah:03d}", padded);
  return `${template.base.replace(/\/+$/, "")}/${filePart.replace(/^\/+/, "")}`;
}
