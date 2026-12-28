import type {
  TasmeeMaskStyle,
  TasmeeMode,
  TasmeeRangeType,
  TasmeeSensitivity,
} from "@/lib/ipc";
import type {
  ActivePhonemePosition,
  CalibrationStatus,
  LiveWordStatus,
  TakeHeadDiagnostics,
} from "@/lib/tasmee-feedback";
import type { TasmeeReferenceSlice } from "@/lib/tasmee-reference";
import type { WordStatus } from "@/lib/tasmee-state-machine";
import type { SpeakingRateSnapshot } from "@/lib/tasmee-speaking-rate";

export interface TasmeeFlagItem {
  readonly eventId: number | null;
  readonly wordKey: string;
  readonly surah: number;
  readonly ayah: number;
  readonly wordNumber: number;
  readonly ruleClass: string;
  readonly severity: "red" | "amber";
  readonly status: CalibrationStatus;
  readonly score: number;
  readonly threshold: number;
  readonly expectedUnits?: readonly number[];
  readonly predictedUnits?: readonly number[];
  readonly eventType?: string;
  readonly ruleDetails?: {
    readonly referenceUnitIndex?: number;
    readonly expectedCounts?: readonly number[];
    readonly observedCount?: number;
    readonly durationRatio?: number;
    readonly heldProbability?: number;
  };
  readonly expectedText?: string | null;
  readonly predictedText?: string | null;
  readonly siteConsonantOffset?: number;
  readonly startMs?: number;
  readonly endMs?: number;
  readonly cutStartMs?: number;
  readonly cutEndMs?: number;
  readonly isUncertain?: boolean;
  readonly snrDb?: number;
  readonly resolved?: boolean;
}

export interface TasmeeCanvasOverlay {
  readonly active: boolean;
  readonly mode: TasmeeMode;
  readonly maskStyle: TasmeeMaskStyle;
  readonly rangeWords: readonly TasmeeReferenceSlice["words"][number][];
  readonly revealedWordKeySet: ReadonlySet<string>;
  readonly wordStatuses: Readonly<Record<string, LiveWordStatus>>;
  readonly wordFullStatuses?: Readonly<Record<string, WordStatus>>;
  readonly uncertainWordKeys?: ReadonlySet<string>;
  readonly activeWordKey: string | null;
  readonly activePhoneme?: ActivePhonemePosition | null;
  readonly activePhonemeTokenIds?: readonly number[] | null;
  readonly pendingWarningWordKey: string | null;
  readonly tempUnmaskedAyahKey: string | null;
  readonly flaggedWords: ReadonlyMap<string, TasmeeFlagItem>;
}

export interface TasmeeStartConfig {
  readonly mode: TasmeeMode;
  readonly rangeType: TasmeeRangeType;
  readonly startPage: number | null;
  readonly endPage: number | null;
  readonly startSurah: number;
  readonly startAyah: number;
  readonly endSurah: number;
  readonly endAyah: number;
  readonly maskStyle: TasmeeMaskStyle;
  readonly sensitivity: TasmeeSensitivity;
  readonly holdOnMistake: boolean;
  readonly detectTajweed: boolean;
  readonly checkMadd?: boolean;
  readonly includeUnverifiedChecks: boolean;
  readonly soundEnabled: boolean;
  readonly noiseSuppression?: boolean;
  readonly autoHintOnSilence?: boolean;
  readonly exemptLetters?: readonly string[];
  readonly sheikhTestRevealFirstWords?: boolean;
  readonly sheikhQuizEnabled?: boolean;
  readonly sheikhQuestionCount?: number;
  readonly freeRecitation?: boolean;
}

export interface TasmeeSummaryAyah {
  readonly surah: number;
  readonly ayah: number;
  readonly page: number;
  readonly words: readonly {
    readonly wordKey: string;
    readonly wordNumber: number;
    readonly textUthmani: string;
    readonly expectedTokenIds: readonly number[];
    readonly status: LiveWordStatus | "skipped" | "unrecited";
    readonly fullStatus?: WordStatus;
    readonly startMs?: number;
    readonly endMs?: number;
    readonly cutStartMs?: number;
    readonly cutEndMs?: number;
    readonly phonemes?: readonly { readonly tokenId: number; readonly startMs: number; readonly endMs: number }[];
  }[];
  readonly startMs?: number;
  readonly endMs?: number;
}

export interface TasmeeSessionSummary {
  readonly mode?: TasmeeMode;
  readonly modelVersion?: string;
  readonly selfCorrectedWeight?: number;
  readonly sessionId: number | null;
  readonly wordsRecited: number;
  readonly totalWords: number;
  readonly mistakesCount: number;
  readonly peeksCount: number;
  readonly selfCorrectedCount?: number;
  readonly skippedCount?: number;
  readonly accuracyPercent?: number | null;
  readonly flags: readonly TasmeeFlagItem[];
  readonly ayahs: readonly TasmeeSummaryAyah[];
  readonly audioUrl?: string | null;
  readonly audioMimeType?: string | null;
  readonly startedAt?: number;
  readonly endedAt?: number;
  readonly durationMs?: number;
  readonly sensitivity?: TasmeeSensitivity;
  readonly detectTajweed?: boolean;
  readonly holdOnMistake?: boolean;
  readonly maskStyle?: TasmeeMaskStyle;
  readonly exemptLetters?: readonly string[];
  readonly rangeSummary?: {
    readonly rangeType: TasmeeRangeType;
    readonly startPage: number | null;
    readonly endPage: number | null;
    readonly startSurah: number;
    readonly startAyah: number;
    readonly endSurah: number;
    readonly endAyah: number;
  };
  readonly speakingRate?: SpeakingRateSnapshot;
  readonly headDiagnostics?: TakeHeadDiagnostics;
  readonly ruleCoverage?: {
    readonly checkedByRule: Record<string, number>;
    readonly flaggedByRule: Record<string, number>;
  };
}

export type ModelStatus = "idle" | "checking" | "downloading" | "ready" | "error";

export type TasmeeProcessingStage =
  | "finishing_audio"
  | "evaluating_tajweed"
  | "preparing_summary";

const RULE_LABELS_AR: Readonly<Record<string, string>> = {
  cons_sub: "إبدال حرف",
  cons_del: "حذف حرف",
  vowel_sub: "تبديل حركة",
  short_to_long: "إشباع حركة (مد زائد)",
  long_to_short: "قصر مد",
  vowel_del: "حذف حركة",
  vowel_ins: "زيادة حركة",
  qalqalah: "قلقلة ناقصة (تجريبي)",
  madd: "تفاوت في مقدار المد (تجريبي)",
  gemination: "ملاحظة في الشدة (غير مفعّلة)",
  word: "خطأ في الكلمة",
  pending: "تنبيه أثناء التلاوة",
  low_snr_uncertain: "صوت غير واضح — تأكد",
  skipped: "كلمة ساقطة سهواً",
  tafkheem: "ملاحظة تفخيم/ترقيق (تجريبي)",
  ghunna: "ملاحظة غنة (تجريبي)",
};

export function getRuleLabelAr(ruleClass: string): string {
  return RULE_LABELS_AR[ruleClass] ?? ruleClass;
}
