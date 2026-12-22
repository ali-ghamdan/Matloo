import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import type {
  TajweedCalibration,
  TajweedHeads,
  TajweedSession,
} from "@quran-lab/tajweedformer";
import type { AyahTeleportTarget } from "@/components/search/HizbRubuTab";
import { SURAHS } from "@/data/quran-metadata";
import {
  cancelTasmeeSession,
  createTasmeeSession,
  deleteAllTasmeeSessions,
  dismissTasmeeMistake,
  finishTasmeeSession,
  getTasmeeSessionReview,
  listTasmeeSessions,
  listWeakSpots,
  recordTasmeeEvent,
  saveTasmeeAudio,
  saveTasmeeSessionReview,
  updateTasmeeSessionProgress,
  type TasmeeEventType,
  type TasmeeMaskStyle,
  type TasmeeMode,
  type TasmeeRangeType,
  type TasmeeSensitivity,
  type TasmeeSessionRecord,
  type WeakSpotRecord,
} from "@/lib/ipc";
import { getAyahTexts } from "@/lib/quran-search";
import {
  consumeLastNativeAudioWav,
  getTajweedModel,
  getTajweedStorage,
  isNativeTajweedBackend,
  isTajweedBackendConfigured,
  listenNativeTasmeeSessionEnded,
  mapTajweedErrorToArabic,
  prefetchTajweedModel,
  removeTajweedModels,
  type NativeTasmeeSessionEndedPayload,
  type TajweedDownloadProgress,
  type TajweedStorageSummary,
  type TajweedUserError,
} from "@/lib/tajweedformer";
import { isMicActivityStalled } from "@/lib/tasmee-mic-activity";
import {
  ALL_SITE_ERROR_CLASSES,
  evaluateTakeWithCalibration,
  extractStreamPhonemes,
  inspectCalibrationContext,
  resolveRequestedHeads,
  type CalibratedFlag,
  type CalibrationContextSummary,
  type CalibrationStatus,
  type LiveWordStatus,
  type EvaluateTakeOptions,
  type TakeEvaluationResult,
  type TakeHeadDiagnostics,
  type WordPhonemeSpan,
  type ActivePhonemePosition,
  type StreamCursorSnapshot,
  type WordTimingSpan,
} from "@/lib/tasmee-feedback";
import type { SpeakingRateSnapshot } from "@/lib/tasmee-speaking-rate";
import { TasmeeVoiceRecorder } from "@/lib/tasmee-recorder";
import {
  playTasmeeErrorBuzz,
  playTasmeeWarningTone,
} from "@/lib/tasmee-audio";
import {
  formatLastHeardLine,
  phonemeIdsToArabic,
} from "@/lib/tasmee-phoneme-arabic";
import {
  buildRollingRangeFromAyah,
  getNextAyahAfter,
  loadAllAyahStartPrefixes,
  loadTasmeeReferenceSlice,
  sliceReferenceByWordRange,
  type AyahStartPrefix,
  type TasmeeReferenceSlice,
} from "@/lib/tasmee-reference";
import {
  computeFairAccuracy,
  getAccuracyWeightsForMode,
  type SessionLifecycleState,
  type WordEvaluationRecord,
  type WordStatus,
} from "@/lib/tasmee-state-machine";
import {
  generateSheikhQuestions,
  type SheikhQuestion,
} from "@/lib/tasmee-sheikh-quiz";
import {
  TasmeeDefensiveTracker,
  matchUniqueStartingAyah,
  type DefensiveTrackerSnapshot,
} from "@/lib/tasmee-defensive-tracker";
import {
  filterPostTakeFlagsWithHafsRules,
} from "@/lib/tasmee-hafs-rules";
import {
  TasmeeVadGate,
  type WindowSnrSummary,
} from "@/lib/tasmee-vad";
import type { TasmeeRetestMistakesPayload } from "@/components/tasmee/TasmeeReviewSidebar";
import type {
  SerializedHeadBuffer,
  TasmeeEvalWorkerResponse,
} from "@/workers/tasmee-eval.worker";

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
  readonly expectedText?: string | null;
  readonly predictedText?: string | null;
  readonly siteConsonantOffset?: number;
  readonly startMs?: number;
  readonly endMs?: number;
  readonly isUncertain?: boolean;
  readonly snrDb?: number;
}

export interface TasmeeCanvasOverlay {
  readonly active: boolean;
  readonly mode: TasmeeMode;
  readonly maskStyle: TasmeeMaskStyle;
  readonly rangeWords: readonly TasmeeReferenceSlice["words"][number][];
  readonly revealedWordKeySet: ReadonlySet<string>;
  readonly wordStatuses: Readonly<Record<string, LiveWordStatus>>;
  readonly wordFullStatuses?: Readonly<Record<string, WordStatus>>;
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
  readonly includeUnverifiedChecks: boolean;
  readonly soundEnabled: boolean;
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
    readonly status: LiveWordStatus | "unrecited";
    readonly fullStatus?: WordStatus;
    readonly startMs?: number;
    readonly endMs?: number;
    readonly phonemes?: readonly { readonly tokenId: number; readonly startMs: number; readonly endMs: number }[];
  }[];
  readonly startMs?: number;
  readonly endMs?: number;
}

export interface TasmeeSessionSummary {
  readonly mode?: TasmeeMode;
  readonly selfCorrectedWeight?: number;
  readonly sessionId: number | null;
  readonly wordsRecited: number;
  readonly totalWords: number;
  readonly mistakesCount: number;
  readonly peeksCount: number;
  readonly selfCorrectedCount?: number;
  readonly skippedCount?: number;
  readonly accuracyPercent?: number;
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
  word: "خطأ في الكلمة",
  pending: "تنبيه أثناء التلاوة",
  low_snr_uncertain: "صوت غير واضح — تأكد",
  skipped: "كلمة ساقطة سهواً",
  tafkheem: "ملاحظة تفخيم/ترقيق (إرشادي)",
  ghunna: "ملاحظة غنة (إرشادي)",
};

export function getRuleLabelAr(ruleClass: string): string {
  return RULE_LABELS_AR[ruleClass] ?? ruleClass;
}

const EMPTY_SLICE: TasmeeReferenceSlice = {
  range: { startSurah: 1, startAyah: 1, endSurah: 1, endAyah: 1 },
  ayahs: [],
  units: [],
  words: [],
};

const NATIVE_ENDED_NOTICE_AR: Readonly<Record<string, string>> = {
  silence: "توقف الاستماع تلقائياً بسبب السكوت. اضغط استئناف لمتابعة التسميع.",
  background: "توقف الاستماع لأن التطبيق انتقل إلى الخلفية.",
  hidden: "توقف الاستماع لأن التطبيق أصبح مخفياً.",
  interrupted: "انقطع الاستماع بسبب مقاطعة من النظام أو تغيّر مسار الصوت.",
  source_end: "انتهى مصدر الصوت.",
  limit: "بلغ التسجيل الحد الأقصى للمدة.",
};

function nativeEndedNoticeAr(payload: NativeTasmeeSessionEndedPayload): string {
  return (
    NATIVE_ENDED_NOTICE_AR[payload.reason] ??
    (payload.message
      ? `انقطع الاستماع: ${payload.message}`
      : "انقطع الاستماع بسبب خطأ.")
  );
}

export function useTasmeeSession(
  onJumpToAyah: (target: AyahTeleportTarget) => void,
) {
  const [modelStatus, setModelStatus] = useState<ModelStatus>("idle");
  const [downloadProgress, setDownloadProgress] =
    useState<TajweedDownloadProgress | null>(null);
  const [storageSummary, setStorageSummary] =
    useState<TajweedStorageSummary | null>(null);
  const [modelError, setModelError] = useState<TajweedUserError | null>(null);
  const [calibrationSummary, setCalibrationSummary] =
    useState<CalibrationContextSummary | null>(null);

  const [isActive, setIsActive] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingStage, setProcessingStage] =
    useState<TasmeeProcessingStage | null>(null);
  const [isPaused, setIsPaused] = useState(false);
  const [pauseReason, setPauseReason] = useState<string | null>(null);
  const [speechDetected, setSpeechDetected] = useState(false);
  const [micStalled, setMicStalled] = useState(false);
  const [heardText, setHeardText] = useState<string>("");
  const [activeConfig, setActiveConfig] = useState<TasmeeStartConfig | null>(
    null,
  );
  const [slice, setSlice] = useState<TasmeeReferenceSlice | null>(null);
  const [cursorSnapshot, setCursorSnapshot] =
    useState<StreamCursorSnapshot | null>(null);
  const [wordFullStatuses, setWordFullStatuses] =
    useState<Readonly<Record<string, WordStatus>>>({});
  const [lifecycleState, setLifecycleState] =
    useState<SessionLifecycleState>("idle");
  const [isBacktracking, setIsBacktracking] = useState(false);
  const [isLowSnr, setIsLowSnr] = useState(false);
  const [snrDb, setSnrDb] = useState<number | null>(null);
  const [sessionStartedAtMs, setSessionStartedAtMs] =
    useState<number | null>(null);
  const [activeDurationMs, setActiveDurationMs] = useState(0);
  const [tempUnmaskedAyahKey, setTempUnmaskedAyahKey] = useState<string | null>(
    null,
  );
  const [flags, setFlags] = useState<TasmeeFlagItem[]>([]);
  const [inspectedFlagKey, setInspectedFlagKey] = useState<string | null>(null);
  const [summary, setSummary] = useState<TasmeeSessionSummary | null>(null);
  const [sessionError, setSessionError] = useState<TajweedUserError | null>(
    null,
  );
  const [recentSessions, setRecentSessions] = useState<TasmeeSessionRecord[]>(
    [],
  );
  const [weakSpots, setWeakSpots] = useState<WeakSpotRecord[]>([]);
  const [sheikhQuizProgress, setSheikhQuizProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const [isDetectingAyah, setIsDetectingAyah] = useState(false);
  const isDetectingAyahRef = useRef(false);
  const ayahPrefixesRef = useRef<readonly AyahStartPrefix[]>([]);
  const isExtendingSliceRef = useRef(false);

  const sessionRecordIdRef = useRef<number | null>(null);
  const sdkSessionRef = useRef<TajweedSession | null>(null);
  const defensiveTrackerRef = useRef<TasmeeDefensiveTracker | null>(null);
  const stateMachineRef = useRef<ReturnType<
    TasmeeDefensiveTracker["getStateMachine"]
  > | null>(null);
  const lastConfigRef = useRef<TasmeeStartConfig | null>(null);
  const silenceTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastAudioActivityAtRef = useRef<number>(0);
  const lastChunkAtRef = useRef<number>(0);
  const lastSnrDbRef = useRef<number | null>(null);
  const isLowSnrRef = useRef<boolean>(false);
  const vadGateRef = useRef<TasmeeVadGate | null>(null);
  const soundEnabledRef = useRef<boolean>(true);
  const lastSpeechDetectedRef = useRef<boolean>(false);
  const flagsRef = useRef<TasmeeFlagItem[]>([]);
  const evaluationExtrasRef = useRef<{
    headDiagnostics?: TakeHeadDiagnostics;
    speakingRate?: SpeakingRateSnapshot;
    checkedByRule: Record<string, number>;
    flaggedByRule: Record<string, number>;
    wordPhonemeSpans: Readonly<Record<string, readonly WordPhonemeSpan[]>>;
  }>({ checkedByRule: {}, flaggedByRule: {}, wordPhonemeSpans: {} });
  const startedAtRef = useRef<number | null>(null);
  const peeksCountRef = useRef<number>(0);
  const abortTakeRef = useRef<boolean>(false);
  const isStartingRef = useRef<boolean>(false);
  const recorderRef = useRef<TasmeeVoiceRecorder | null>(null);
  const sessionStartedAtRef = useRef<number>(0);
  const hasSpeechInTakeRef = useRef<boolean>(false);
  const finishPromiseRef = useRef<Promise<TajweedHeads> | null>(null);
  const takeLifecyclePromiseRef = useRef<Promise<void> | null>(null);
  const pauseRequestedRef = useRef<boolean>(false);
  const stopRequestedRef = useRef<boolean>(false);
  const ignoreNativeSessionEndedRef = useRef<boolean>(false);
  const nativeEndedRef = useRef<NativeTasmeeSessionEndedPayload | null>(null);
  const uthmanicWordsRef = useRef<Map<string, string>>(new Map());
  const ayahPageMapRef = useRef<Map<string, number>>(new Map());
  const lastFollowedPageRef = useRef<number | null>(null);
  const lastHandledEventSeqRef = useRef<number>(0);
  const sliceRef = useRef<TasmeeReferenceSlice | null>(null);
  const stopSessionRef = useRef<(() => Promise<void>) | null>(null);
  const startListeningTakeRef = useRef<
    ((currentSlice: TasmeeReferenceSlice, config: TasmeeStartConfig) => Promise<void>) | null
  >(null);
  const sheikhQuestionsRef = useRef<readonly SheikhQuestion[]>([]);
  const sheikhQuestionIdxRef = useRef<number>(0);
  const sheikhCompletedAyahsRef = useRef<TasmeeSummaryAyah[]>([]);
  const sheikhCompletedWordsRef = useRef<WordEvaluationRecord[]>([]);
  const sheikhTotalWordsRef = useRef<number>(0);

  const refreshHistory = useCallback(async () => {
    if (!isTauri()) {
      return;
    }
    try {
      const [sessions, spots] = await Promise.all([
        listTasmeeSessions(20),
        listWeakSpots(50),
      ]);
      setRecentSessions(sessions);
      setWeakSpots(spots);
    } catch {
      // Ignore history load errors when outside Tauri runtime.
    }
  }, []);

  const checkModelStatus = useCallback(async () => {
    const useNative = await isNativeTajweedBackend();
    const configured = await isTajweedBackendConfigured();
    if (!configured) {
      setModelStatus("error");
      setModelError(
        useNative
          ? mapTajweedErrorToArabic(
              JSON.stringify({
                code: "invalid_key",
                message: "مفتاح Quran Lab غير مُعدّ",
                fix: "أضف QURANLAB_KEY في ملف .env.quranlab.",
                docs: null,
                needs: null,
              }),
            )
          : mapTajweedErrorToArabic(
              new Error("QURANLAB_KEY_WEB is not configured."),
            ),
      );
      return;
    }

    setModelStatus("checking");
    setModelError(null);
    try {
      const storage = await getTajweedStorage();
      setStorageSummary(storage);
      setModelStatus(storage.hasCachedModel ? "ready" : "idle");
    } catch (error: unknown) {
      setModelStatus("error");
      setModelError(mapTajweedErrorToArabic(error));
    }
  }, []);

  const downloadModel = useCallback(async () => {
    setModelStatus("downloading");
    setModelError(null);
    setDownloadProgress({ bytesDone: 0, bytesTotal: 0, percent: 0 });
    try {
      await prefetchTajweedModel((progress) => {
        setDownloadProgress(progress);
      });
      await getTajweedModel();
      const storage = await getTajweedStorage();
      setStorageSummary(storage);
      setModelStatus("ready");
      setDownloadProgress(null);
    } catch (error: unknown) {
      setModelStatus("error");
      setModelError(mapTajweedErrorToArabic(error));
    }
  }, []);

  const clearCachedModel = useCallback(async () => {
    setModelError(null);
    try {
      await removeTajweedModels();
      const storage = await getTajweedStorage();
      setStorageSummary(storage);
      setModelStatus("idle");
      setDownloadProgress(null);
    } catch (error: unknown) {
      setModelStatus("error");
      setModelError(mapTajweedErrorToArabic(error));
    }
  }, []);

  const adaptDefensiveSnapshot = useCallback(
    (snap: DefensiveTrackerSnapshot): StreamCursorSnapshot => {
      const liveStatuses: Record<string, LiveWordStatus> = {};
      const revealedWordKeys: string[] = [];
      const selfCorrectedWordKeys: string[] = [];
      for (const rec of snap.words) {
        if (rec.status === "hidden") {
          continue;
        }
        revealedWordKeys.push(rec.wordKey);
        if (rec.status === "self_corrected") {
          selfCorrectedWordKeys.push(rec.wordKey);
        }
        liveStatuses[rec.wordKey] =
          rec.status === "error"
            ? "error"
            : rec.status === "warning" || rec.status === "skipped"
              ? "warning"
              : "correct";
      }
      const ev = snap.lastEvent;
      return {
        cursorWordIndex: snap.cursorWordIndex,
        activeWordKey: snap.activeWordKey,
        activePhoneme: snap.activePhoneme,
        revealedWordKeys,
        pendingWarningWordKey: null,
        selfCorrectedWordKeys,
        isComplete: snap.isComplete,
        wordStatuses: liveStatuses,
        wordTimings: snap.wordTimings,
        attemptsOnCurrentWord: snap.attemptsOnCurrentWord,
        trailingHeardPhonemes: snap.trailingHeardPhonemes,
        lastEvent: ev
          ? {
              seq: ev.seq,
              kind:
                ev.kind === "warning" || ev.kind === "lookahead_skip"
                  ? "warning"
                  : ev.kind === "wrong_retry"
                    ? "wrong_retry"
                    : ev.kind === "wrong_skip"
                      ? "wrong_skip"
                      : "correct",
              wordKey: ev.wordKey,
              attempt: ev.attempt,
              ruleClass: ev.ruleClass,
              heardTokenIds: ev.heardTokenIds,
              startMs: ev.startMs,
              endMs: ev.endMs,
            }
          : null,
      };
    },
    [],
  );

  const applyDefensiveSnapshot = useCallback(
    (snap: DefensiveTrackerSnapshot) => {
      setCursorSnapshot(adaptDefensiveSnapshot(snap));
      setWordFullStatuses(snap.wordStatuses);
      setIsBacktracking(snap.isBacktracking);
      setActiveDurationMs(snap.activeDurationMs);
    },
    [adaptDefensiveSnapshot],
  );

  const transitionLifecycle = useCallback(
    (next: SessionLifecycleState) => {
      setLifecycleState(next);
      try {
        defensiveTrackerRef.current?.getStateMachine().transitionTo(next);
      } catch {
        // Mirror only when the transition is valid for the inner machine.
      }
    },
    [],
  );

  const startListeningTake = useCallback(
    async (currentSlice: TasmeeReferenceSlice, config: TasmeeStartConfig) => {
      if (isStartingRef.current || sdkSessionRef.current) {
        return;
      }

      isStartingRef.current = true;
      abortTakeRef.current = false;
      pauseRequestedRef.current = false;
      stopRequestedRef.current = false;
      hasSpeechInTakeRef.current = false;
      finishPromiseRef.current = null;
      setIsStarting(true);
      setIsPaused(false);
      setSpeechDetected(false);
      setSessionError(null);
      ignoreNativeSessionEndedRef.current = false;
      nativeEndedRef.current = null;
      setPauseReason(null);
      lastChunkAtRef.current = 0;
      setMicStalled(false);

      let resolveLifecycle!: () => void;
      takeLifecyclePromiseRef.current = new Promise<void>((resolve) => {
        resolveLifecycle = resolve;
      });
      let shouldAutoStop = false;
      let unlistenSessionEnded: (() => void) | null = null;
      let nextSheikhQuestion: {
        slice: TasmeeReferenceSlice;
        config: TasmeeStartConfig;
      } | null = null;

      try {
        const model = await getTajweedModel();
        const contextName = model.defaultContext;
        setCalibrationSummary(
          inspectCalibrationContext(model.calibration, contextName),
        );

        soundEnabledRef.current = config.soundEnabled;
        let tracker = defensiveTrackerRef.current;
        if (!tracker) {
          tracker = new TasmeeDefensiveTracker(currentSlice, {
            holdOnMistake: config.holdOnMistake,
            sensitivity: config.sensitivity,
            detectTajweed: config.detectTajweed,
            exemptLetters: [...(config.exemptLetters ?? [])],
            autoNudgeOnSilenceMs: config.autoHintOnSilence ? 3000 : 0,
            autoPeekOnSilenceMs: config.autoHintOnSilence ? 5000 : 0,
            freeRecitation: config.freeRecitation,
            accuracyWeights: getAccuracyWeightsForMode(config.mode),
            evaluateWindowSnr: (startMs, endMs) =>
              evaluateWindowSnrFromGate(vadGateRef.current, startMs, endMs),
          });
          defensiveTrackerRef.current = tracker;
          stateMachineRef.current = tracker.getStateMachine();
        }
        tracker.beginTake(
          sessionStartedAtRef.current > 0
            ? Date.now() - sessionStartedAtRef.current
            : 0,
        );
        lastAudioActivityAtRef.current = Date.now();

        const requestedHeads = [...resolveRequestedHeads(config.detectTajweed)];
        if (isTauri()) {
          unlistenSessionEnded = await listenNativeTasmeeSessionEnded((payload) => {
            if (
              abortTakeRef.current ||
              pauseRequestedRef.current ||
              stopRequestedRef.current ||
              ignoreNativeSessionEndedRef.current
            ) {
              return;
            }
            nativeEndedRef.current = payload;
            pauseRequestedRef.current = true;
            setPauseReason(nativeEndedNoticeAr(payload));
            if (payload.reason === "error" || payload.code) {
              setSessionError(
                mapTajweedErrorToArabic(
                  JSON.stringify({
                    code: payload.code ?? "session_error",
                    message: payload.message ?? "",
                    fix: payload.fix ?? null,
                    docs: payload.docs ?? null,
                    needs: payload.needs ?? null,
                  }),
                ),
              );
            }
          });
        }
        const take = await model.listen({
          context: contextName,
          heads: requestedHeads,
        });

        if (abortTakeRef.current) {
          await take.cancel().catch(() => {});
          return;
        }

        sdkSessionRef.current = take;
        isStartingRef.current = false;
        setIsStarting(false);
        setIsListening(true);
        lastChunkAtRef.current = Date.now();
        transitionLifecycle("listening");

        const populateMapsForSlice = async (
          targetSlice: TasmeeReferenceSlice,
        ) => {
          if (targetSlice.ayahs.length === 0) {
            return;
          }
          try {
            const rows = await getAyahTexts([...targetSlice.ayahs]);
            for (const row of rows) {
              ayahPageMapRef.current.set(`${row.surah}:${row.ayah}`, row.page);
              const tokens = row.textDisplay
                .trim()
                .split(/\s+/)
                .filter((t) => t.length > 0);
              tokens.forEach((tok, idx) => {
                uthmanicWordsRef.current.set(
                  `${row.surah}:${row.ayah}:${idx + 1}`,
                  tok,
                );
              });
            }
          } catch {
            // Fall back to surah metadata if Hafs text lookup is unavailable.
          }
        };

        const extendSliceIfNeeded = async (
          sliceNow: TasmeeReferenceSlice,
        ): Promise<void> => {
          if (isExtendingSliceRef.current || !model.reference) {
            return;
          }
          const lastAyah = sliceNow.ayahs[sliceNow.ayahs.length - 1];
          if (!lastAyah) {
            return;
          }
          const next = getNextAyahAfter(lastAyah.surah, lastAyah.ayah);
          if (!next) {
            return;
          }
          isExtendingSliceRef.current = true;
          try {
            const nextSlice = await loadTasmeeReferenceSlice(
              model.reference,
              buildRollingRangeFromAyah(next.surah, next.ayah, 40),
            );
            await populateMapsForSlice(nextSlice);
            const activeTracker = defensiveTrackerRef.current;
            if (activeTracker) {
              activeTracker.appendSlice(nextSlice);
              const mergedSlice: TasmeeReferenceSlice = {
                ...sliceNow,
                ayahs: [...sliceNow.ayahs],
                units: [...sliceNow.units],
                words: [...sliceNow.words],
              };
              currentSlice = mergedSlice;
              sliceRef.current = mergedSlice;
              setSlice(mergedSlice);
            }
          } catch {
            // Keep the existing slice; extension retries on a later chunk.
          } finally {
            isExtendingSliceRef.current = false;
          }
        };

        for await (const chunk of take.chunks) {
          if (abortTakeRef.current) {
            break;
          }
          lastChunkAtRef.current = Date.now();
          if (chunk.speech || chunk.decoded.tokens.length > 0) {
            hasSpeechInTakeRef.current = true;
            lastAudioActivityAtRef.current = Date.now();
          }

          if (Boolean(chunk.speech) !== lastSpeechDetectedRef.current) {
            lastSpeechDetectedRef.current = Boolean(chunk.speech);
            setSpeechDetected(Boolean(chunk.speech));
          }
          if (isDetectingAyahRef.current) {
            const { settled, tentative } = extractStreamPhonemes(chunk);
            const heardLine = formatLastHeardLine(
              uthmanicWordsRef.current,
              [],
              [...settled.phonemes, ...tentative.phonemes],
              9,
            );
            if (heardLine.length > 0) {
              setHeardText(heardLine);
            }
            const match = matchUniqueStartingAyah(
              settled.phonemes,
              settled.hasBoundaryAfter,
              chunk.decoded.isFinal,
              ayahPrefixesRef.current,
              {
                sensitivity: config.sensitivity,
                detectTajweed: config.detectTajweed,
                exemptLetters: config.exemptLetters ?? [],
              },
            );
            if (match.status !== "unique" || !model.reference) {
              continue;
            }
            const initialSlice = await loadTasmeeReferenceSlice(
              model.reference,
              buildRollingRangeFromAyah(match.surah, match.ayah, 40),
            );
            await populateMapsForSlice(initialSlice);
            const nextTracker = new TasmeeDefensiveTracker(initialSlice, {
              holdOnMistake: config.holdOnMistake,
              sensitivity: config.sensitivity,
              detectTajweed: config.detectTajweed,
              exemptLetters: [...(config.exemptLetters ?? [])],
              autoNudgeOnSilenceMs: config.autoHintOnSilence ? 3000 : 0,
              autoPeekOnSilenceMs: config.autoHintOnSilence ? 5000 : 0,
              freeRecitation: false,
              accuracyWeights: getAccuracyWeightsForMode(config.mode),
              evaluateWindowSnr: (startMs, endMs) =>
                evaluateWindowSnrFromGate(vadGateRef.current, startMs, endMs),
            });
            nextTracker.beginTake(
              sessionStartedAtRef.current > 0
                ? Date.now() - sessionStartedAtRef.current
                : 0,
            );
            defensiveTrackerRef.current = nextTracker;
            stateMachineRef.current = nextTracker.getStateMachine();
            tracker = nextTracker;
            currentSlice = initialSlice;
            sliceRef.current = initialSlice;
            setSlice(initialSlice);
            isDetectingAyahRef.current = false;
            setIsDetectingAyah(false);
            lastAudioActivityAtRef.current = Date.now();
            const resolvedPage =
              ayahPageMapRef.current.get(`${match.surah}:${match.ayah}`) ??
              SURAHS[match.surah - 1]?.startPage ??
              1;
            lastFollowedPageRef.current = resolvedPage;
            onJumpToAyah({
              surah: match.surah,
              ayah: match.ayah,
              page: resolvedPage,
              wordNumber: 1,
            });
            setHeardText("");
          }

          const snap = tracker.pushChunk(chunk);
          applyDefensiveSnapshot(snap);

          if (
            snap.lastEvent &&
            snap.lastEvent.seq > lastHandledEventSeqRef.current
          ) {
            const ev = snap.lastEvent;
            lastHandledEventSeqRef.current = ev.seq;

            if (soundEnabledRef.current) {
              if (ev.kind === "warning") {
                playTasmeeWarningTone();
              } else if (
                ev.kind === "wrong_retry" ||
                ev.kind === "wrong_skip"
              ) {
                playTasmeeErrorBuzz();
              }
            }

            if (ev.kind === "warning" || ev.kind === "wrong_skip") {
              const parts = ev.wordKey.split(":").map(Number);
              if (parts.length === 3) {
                const liveFlag: TasmeeFlagItem = {
                  eventId: null,
                  wordKey: ev.wordKey,
                  surah: parts[0],
                  ayah: parts[1],
                  wordNumber: parts[2],
                  ruleClass: ev.ruleClass ?? "word",
                  severity: ev.kind === "wrong_skip" ? "red" : "amber",
                  status: "experimental",
                  score: 1,
                  threshold: 0,
                  predictedUnits: ev.heardTokenIds,
                  eventType: ev.kind,
                  expectedText:
                    uthmanicWordsRef.current.get(ev.wordKey) ?? null,
                  predictedText:
                    ev.heardTokenIds && ev.heardTokenIds.length > 0
                      ? phonemeIdsToArabic(ev.heardTokenIds) || null
                      : null,
                  isUncertain: isLowSnrRef.current || undefined,
                  snrDb: lastSnrDbRef.current ?? undefined,
                };
                setFlags((prev) => {
                  const merged = new Map(
                    prev.map((x) => [`${x.wordKey}::${x.ruleClass}`, x]),
                  );
                  merged.set(
                    `${liveFlag.wordKey}::${liveFlag.ruleClass}`,
                    liveFlag,
                  );
                  const next = Array.from(merged.values());
                  flagsRef.current = next;
                  return next;
                });
              }
            }

            if (ev.kind === "lookahead_skip" && ev.skippedWordKeys) {
              const skippedFlags: TasmeeFlagItem[] = [];
              for (const skippedKey of ev.skippedWordKeys) {
                const parts = skippedKey.split(":").map(Number);
                if (parts.length !== 3) {
                  continue;
                }
                const skippedWord = currentSlice.words.find(
                  (w) => w.wordKey === skippedKey,
                );
                skippedFlags.push({
                  eventId: null,
                  wordKey: skippedKey,
                  surah: parts[0],
                  ayah: parts[1],
                  wordNumber: parts[2],
                  ruleClass: "skipped",
                  severity: "amber",
                  status: "experimental",
                  score: 1,
                  threshold: 0,
                  expectedUnits: skippedWord?.tokenIds,
                  eventType: "lookahead_skip",
                  expectedText:
                    uthmanicWordsRef.current.get(skippedKey) ?? null,
                  predictedText: null,
                  isUncertain: isLowSnrRef.current || undefined,
                  snrDb: lastSnrDbRef.current ?? undefined,
                });
              }
              if (skippedFlags.length > 0) {
                setFlags((prev) => {
                  const merged = new Map(
                    prev.map((x) => [`${x.wordKey}::${x.ruleClass}`, x]),
                  );
                  for (const item of skippedFlags) {
                    merged.set(`${item.wordKey}::${item.ruleClass}`, item);
                  }
                  const next = Array.from(merged.values());
                  flagsRef.current = next;
                  return next;
                });
              }
            }
          }

          const formattedLine = formatLastHeardLine(
            uthmanicWordsRef.current,
            adaptDefensiveSnapshot(snap).revealedWordKeys,
            snap.trailingHeardPhonemes,
            9,
          );
          if (formattedLine.length > 0) {
            setHeardText(formattedLine);
          }

          if (
            config.freeRecitation &&
            !isDetectingAyahRef.current &&
            snap.cursorWordIndex >= currentSlice.words.length - 40 &&
            !isExtendingSliceRef.current
          ) {
            void extendSliceIfNeeded(currentSlice);
          }

          if (snap.isComplete && !config.freeRecitation) {
            setIsListening(false);
            setSpeechDetected(false);
            setIsProcessing(true);
            setProcessingStage("finishing_audio");
            if (!finishPromiseRef.current) {
              ignoreNativeSessionEndedRef.current = true;
              finishPromiseRef.current = take.finish();
            }
            break;
          }
        }

        if (abortTakeRef.current) {
          return;
        }

        const finishPromise = finishPromiseRef.current ?? take.finish();
        finishPromiseRef.current = finishPromise;
        const heads = await finishPromise;
        finishPromiseRef.current = null;
        sdkSessionRef.current = null;
        setIsListening(false);
        setSpeechDetected(false);

        const { startWordIndex, endWordIndex } = tracker.getTakeWordRange();
        const evalSlice =
          endWordIndex > startWordIndex
            ? sliceReferenceByWordRange(currentSlice, startWordIndex, endWordIndex)
            : null;

        if (evalSlice && evalSlice.words.length > 0) {
          setProcessingStage("evaluating_tajweed");
          const optInChecks: string[] = [];
          if (config.includeUnverifiedChecks) {
            optInChecks.push(...ALL_SITE_ERROR_CLASSES);
          }
          if (config.detectTajweed) {
            optInChecks.push("qalqalah", "tafkheem", "ghunna");
          }

          const snrWindows = vadGateRef.current?.exportSnrWindows();
          const evaluation = await evaluateTakeOffThread(
            heads,
            model.calibration,
            evalSlice,
            {
              contextName,
              preset: config.sensitivity,
              enabledOptInChecks: optInChecks,
              snrWindows: snrWindows && snrWindows.length > 0 ? snrWindows : undefined,
              wordTimings: tracker.snapshot().wordTimings,
            },
          );

          {
            const extras = evaluationExtrasRef.current;
            for (const [rule, n] of Object.entries(evaluation.checkedCountByRule)) {
              extras.checkedByRule[rule] = (extras.checkedByRule[rule] ?? 0) + n;
            }
            for (const [rule, n] of Object.entries(evaluation.flaggedCountByRule)) {
              extras.flaggedByRule[rule] = (extras.flaggedByRule[rule] ?? 0) + n;
            }
            extras.wordPhonemeSpans = {
              ...extras.wordPhonemeSpans,
              ...evaluation.wordPhonemeSpans,
            };
            extras.speakingRate = evaluation.speakingRate;
            extras.headDiagnostics = {
              ...evaluation.headDiagnostics,
              headsPresent: [
                ...new Set([
                  ...(extras.headDiagnostics?.headsPresent ?? []),
                  ...(evaluation.headDiagnostics?.headsPresent ?? []),
                ]),
              ],
            };
          }
          const hafsFilteredFlags = filterPostTakeFlagsWithHafsRules(
            evaluation.flags,
            evalSlice,
            {
              detectTajweed: config.detectTajweed,
              exemptLetters: config.exemptLetters ?? [],
            },
          );
          const newFlags: TasmeeFlagItem[] = hafsFilteredFlags.map((f) =>
            buildTasmeeFlagItem(f, null, {
              isUncertain: f.isUncertain,
              snrDb: f.snrDb,
              eventType: tasmeeEventTypeForFlag(f),
              expectedText: uthmanicWordsRef.current.get(f.wordKey) ?? null,
              predictedText:
                f.predictedUnits.length > 0
                  ? phonemeIdsToArabic(f.predictedUnits) || null
                  : null,
            }),
          );

          if (newFlags.length > 0) {
            setFlags((prev) => {
              const merged = new Map(
                prev.map((x) => [`${x.wordKey}::${x.ruleClass}`, x]),
              );
              for (const item of newFlags) {
                merged.set(`${item.wordKey}::${item.ruleClass}`, item);
              }
              const next = Array.from(merged.values());
              flagsRef.current = next;
              return next;
            });
            const activeSessionId = sessionRecordIdRef.current;
            if (isTauri() && activeSessionId !== null) {
              void Promise.all(
                hafsFilteredFlags.map((f) =>
                  persistCalibratedFlag(activeSessionId, f, config.startPage, {
                    isUncertain: f.isUncertain,
                    snrDb: f.snrDb,
                    eventType: tasmeeEventTypeForFlag(f),
                    expectedText:
                      uthmanicWordsRef.current.get(f.wordKey) ?? null,
                    predictedText:
                      f.predictedUnits.length > 0
                        ? phonemeIdsToArabic(f.predictedUnits) || null
                        : null,
                  }),
                ),
              ).then((persistedFlags) => {
                const idByKey = new Map<string, number>();
                for (const item of persistedFlags) {
                  if (item.eventId !== null) {
                    idByKey.set(`${item.wordKey}::${item.ruleClass}`, item.eventId);
                  }
                }
                if (idByKey.size === 0) {
                  return;
                }
                const patchList = (list: readonly TasmeeFlagItem[]) =>
                  list.map((item) => {
                    const id = idByKey.get(`${item.wordKey}::${item.ruleClass}`);
                    return id !== undefined && item.eventId === null
                      ? { ...item, eventId: id }
                      : item;
                  });
                flagsRef.current = patchList(flagsRef.current);
                setFlags((prev) => patchList(prev));
                setSummary((prev) =>
                  prev ? { ...prev, flags: patchList(prev.flags) } : prev,
                );
              });
            }
          }

          if (evalSlice.ayahs.length > 0) {
            try {
              const firstAyah = evalSlice.ayahs[0];
              const lastAyah = evalSlice.ayahs[evalSlice.ayahs.length - 1];
              if (firstAyah.surah === lastAyah.surah) {
                take.reportRecited(
                  firstAyah.surah,
                  firstAyah.ayah,
                  lastAyah.ayah,
                );
              }
            } catch {
              // Ignore reportRecited errors on already closed sessions.
            }
          }
        }

        const finalSnap = tracker.snapshot();
        applyDefensiveSnapshot(finalSnap);
        if (isTauri() && sessionRecordIdRef.current !== null) {
          updateTasmeeSessionProgress({
            sessionId: sessionRecordIdRef.current,
            lastWordKey: finalSnap.activeWordKey,
            wordsRecited: finalSnap.cursorWordIndex,
            status: finalSnap.isComplete ? "completed" : "paused",
          }).catch(() => {});
        }

        const canAutoContinue =
          !abortTakeRef.current &&
          !pauseRequestedRef.current &&
          !stopRequestedRef.current;

        if (canAutoContinue && finalSnap.isComplete && !config.freeRecitation) {
          const quizQuestions = sheikhQuestionsRef.current;
          const nextIdx = sheikhQuestionIdxRef.current + 1;
          if (quizQuestions.length > 0 && nextIdx < quizQuestions.length) {
            sheikhCompletedWordsRef.current.push(...finalSnap.words);
            sheikhCompletedAyahsRef.current.push(
              ...buildSummaryAyahs(
                currentSlice,
                uthmanicWordsRef.current,
                ayahPageMapRef.current,
                {},
                finalSnap.wordTimings,
                finalSnap.wordStatuses,
                evaluationExtrasRef.current.wordPhonemeSpans,
              ),
            );

            sheikhQuestionIdxRef.current = nextIdx;
            const nextQ = quizQuestions[nextIdx];
            setSheikhQuizProgress({
              current: nextIdx + 1,
              total: quizQuestions.length,
            });

            const nextPreRevealed = new Set<string>(nextQ.preRevealedWordKeys);
            const nextTracker = new TasmeeDefensiveTracker(nextQ.slice, {
              holdOnMistake: config.holdOnMistake,
              sensitivity: config.sensitivity,
              detectTajweed: config.detectTajweed,
              exemptLetters: [...(config.exemptLetters ?? [])],
              autoNudgeOnSilenceMs: config.autoHintOnSilence ? 3000 : 0,
              autoPeekOnSilenceMs: config.autoHintOnSilence ? 5000 : 0,
              freeRecitation: false,
              accuracyWeights: getAccuracyWeightsForMode(config.mode),
              evaluateWindowSnr: (startMs, endMs) =>
                evaluateWindowSnrFromGate(vadGateRef.current, startMs, endMs),
              preRevealedWordKeys:
                nextPreRevealed.size > 0 ? nextPreRevealed : undefined,
            });

            defensiveTrackerRef.current = nextTracker;
            stateMachineRef.current = nextTracker.getStateMachine();
            sliceRef.current = nextQ.slice;
            setSlice(nextQ.slice);
            applyDefensiveSnapshot(nextTracker.snapshot());

            const nextPage =
              ayahPageMapRef.current.get(
                `${nextQ.startAyah.surah}:${nextQ.startAyah.ayah}`,
              ) ??
              SURAHS[nextQ.startAyah.surah - 1]?.startPage ??
              1;
            lastFollowedPageRef.current = nextPage;
            onJumpToAyah({
              surah: nextQ.startAyah.surah,
              ayah: nextQ.startAyah.ayah,
              page: nextPage,
              wordNumber: 1,
            });
            nextSheikhQuestion = { slice: nextQ.slice, config };
          } else {
            setProcessingStage("preparing_summary");
            shouldAutoStop = true;
          }
        } else {
          setIsProcessing(false);
          setProcessingStage(null);
          setIsPaused(true);
        }
      } catch (error: unknown) {
        sdkSessionRef.current = null;
        setIsStarting(false);
        setIsListening(false);
        setSpeechDetected(false);
        setIsProcessing(false);
        setProcessingStage(null);
        if (!abortTakeRef.current) {
          if (
            (nativeEndedRef.current as NativeTasmeeSessionEndedPayload | null)
              ?.reason !== "error"
          ) {
            setSessionError(mapTajweedErrorToArabic(error));
          }
          setIsPaused(true);
        }
      } finally {
        isStartingRef.current = false;
        finishPromiseRef.current = null;
        setIsStarting(false);
        unlistenSessionEnded?.();
        resolveLifecycle();
        takeLifecyclePromiseRef.current = null;
        if (shouldAutoStop) {
          void stopSessionRef.current?.();
        } else if (nextSheikhQuestion) {
          void startListeningTakeRef.current?.(
            nextSheikhQuestion.slice,
            nextSheikhQuestion.config,
          );
        }
      }
    },
    [adaptDefensiveSnapshot, applyDefensiveSnapshot, onJumpToAyah, transitionLifecycle],
  );

  useEffect(() => {
    startListeningTakeRef.current = startListeningTake;
  }, [startListeningTake]);

  const startSession = useCallback(
    async (config: TasmeeStartConfig) => {
      setSessionError(null);
      setPauseReason(null);
      nativeEndedRef.current = null;
      setSummary(null);
      setFlags([]);
      flagsRef.current = [];
      setInspectedFlagKey(null);
      setHeardText("");
      setProcessingStage(null);
      setActiveDurationMs(0);
      evaluationExtrasRef.current = { checkedByRule: {}, flaggedByRule: {}, wordPhonemeSpans: {} };
      startedAtRef.current = Date.now();
      lastHandledEventSeqRef.current = 0;
      uthmanicWordsRef.current = new Map();
      ayahPageMapRef.current = new Map();
      lastFollowedPageRef.current = null;
      peeksCountRef.current = 0;
      if (!vadGateRef.current) {
        vadGateRef.current = new TasmeeVadGate();
      }
      vadGateRef.current.reset();
      sheikhQuestionsRef.current = [];
      sheikhQuestionIdxRef.current = 0;
      sheikhCompletedAyahsRef.current = [];
      sheikhCompletedWordsRef.current = [];
      sheikhTotalWordsRef.current = 0;
      setSheikhQuizProgress(null);

      try {
        const model = await getTajweedModel();
        setModelStatus("ready");
        if (!model.reference) {
          throw new Error(
            "مرجع الآيات غير متوفر في هذا الإصدار من نموذج TajweedFormer.",
          );
        }

        let loadedSlice: TasmeeReferenceSlice;
        if (config.freeRecitation) {
          loadedSlice = EMPTY_SLICE;
          if (ayahPrefixesRef.current.length === 0) {
            ayahPrefixesRef.current =
              await loadAllAyahStartPrefixes(model.reference);
          }
          isDetectingAyahRef.current = true;
          setIsDetectingAyah(true);
        } else {
          isDetectingAyahRef.current = false;
          setIsDetectingAyah(false);
          loadedSlice = await loadTasmeeReferenceSlice(model.reference, {
            startSurah: config.startSurah,
            startAyah: config.startAyah,
            endSurah: config.endSurah,
            endAyah: config.endAyah,
          });
        }

        if (loadedSlice.ayahs.length > 0) {
          try {
            const rows = await getAyahTexts([...loadedSlice.ayahs]);
            const wordMap = new Map<string, string>();
            const pageMap = new Map<string, number>();
            for (const row of rows) {
              pageMap.set(`${row.surah}:${row.ayah}`, row.page);
              const tokens = row.textDisplay
                .trim()
                .split(/\s+/)
                .filter((t) => t.length > 0);
              for (let idx = 0; idx < tokens.length; idx += 1) {
                wordMap.set(`${row.surah}:${row.ayah}:${idx + 1}`, tokens[idx]);
              }
            }
            uthmanicWordsRef.current = wordMap;
            ayahPageMapRef.current = pageMap;
          } catch {
            // Fall back to surah metadata if Hafs text lookup is unavailable.
          }
        }

        let activeSlice = loadedSlice;
        let effectiveFreeRecitation = config.freeRecitation;
        const preRevealedWordKeys = new Set<string>();
        let jumpTargetAyah: { surah: number; ayah: number } = {
          surah: config.startSurah,
          ayah: config.startAyah,
        };

        if (
          config.mode === "testing_sheikh" &&
          config.sheikhQuizEnabled &&
          !config.freeRecitation
        ) {
          const weakAyahKeys = new Set(
            weakSpots.map((spot) => `${spot.surah}:${spot.ayah}`),
          );
          const plan = generateSheikhQuestions(loadedSlice, {
            questionCount: config.sheikhQuestionCount,
            revealFirstWords: config.sheikhTestRevealFirstWords !== false,
            weakAyahKeys,
          });
          if (plan.questions.length > 0) {
            sheikhQuestionsRef.current = plan.questions;
            sheikhQuestionIdxRef.current = 0;
            sheikhTotalWordsRef.current = plan.questions.reduce(
              (sum, q) => sum + q.slice.words.length,
              0,
            );
            setSheikhQuizProgress({ current: 1, total: plan.questions.length });
            activeSlice = plan.questions[0].slice;
            effectiveFreeRecitation = false;
            for (const wk of plan.questions[0].preRevealedWordKeys) {
              preRevealedWordKeys.add(wk);
            }
            jumpTargetAyah = plan.questions[0].startAyah;
          }
        } else if (
          config.mode === "testing_sheikh" &&
          config.sheikhTestRevealFirstWords !== false
        ) {
          const perAyahCount = new Map<string, number>();
          for (const w of loadedSlice.words) {
            const ayahKey = `${w.surah}:${w.ayah}`;
            const count = perAyahCount.get(ayahKey) ?? 0;
            if (count < 2) {
              preRevealedWordKeys.add(w.wordKey);
              perAyahCount.set(ayahKey, count + 1);
            }
          }
        }

        const tracker = new TasmeeDefensiveTracker(activeSlice, {
          holdOnMistake: config.holdOnMistake,
          sensitivity: config.sensitivity,
          detectTajweed: config.detectTajweed,
          exemptLetters: [...(config.exemptLetters ?? [])],
          autoNudgeOnSilenceMs: config.autoHintOnSilence ? 3000 : 0,
          autoPeekOnSilenceMs: config.autoHintOnSilence ? 5000 : 0,
          freeRecitation: effectiveFreeRecitation,
          accuracyWeights: getAccuracyWeightsForMode(config.mode),
          evaluateWindowSnr: (startMs, endMs) =>
            evaluateWindowSnrFromGate(vadGateRef.current, startMs, endMs),
          preRevealedWordKeys:
            preRevealedWordKeys.size > 0 ? preRevealedWordKeys : undefined,
        });

        defensiveTrackerRef.current = tracker;
        stateMachineRef.current = tracker.getStateMachine();
        transitionLifecycle("initializing_mic");
        sliceRef.current = activeSlice;
        sessionStartedAtRef.current = Date.now();
        setSessionStartedAtMs(sessionStartedAtRef.current);
        soundEnabledRef.current = config.soundEnabled;
        lastSnrDbRef.current = null;
        isLowSnrRef.current = false;
        setSnrDb(null);
        setIsLowSnr(false);
        setIsBacktracking(false);
        if (!(await isNativeTajweedBackend())) {
          const recorder = new TasmeeVoiceRecorder();
          recorderRef.current = recorder;
          void recorder.start();
        }

        const resolvedStartPage =
          ayahPageMapRef.current.get(
            `${config.startSurah}:${config.startAyah}`,
          ) ??
          config.startPage ??
          SURAHS[config.startSurah - 1]?.startPage ??
          1;
        const resolvedEndPage =
          ayahPageMapRef.current.get(`${config.endSurah}:${config.endAyah}`) ??
          config.endPage;
        const resolvedConfig: TasmeeStartConfig = {
          ...config,
          freeRecitation: effectiveFreeRecitation,
          startPage: resolvedStartPage,
          endPage: resolvedEndPage,
        };

        setSlice(activeSlice);
        setActiveConfig(resolvedConfig);
        lastConfigRef.current = resolvedConfig;
        applyDefensiveSnapshot(tracker.snapshot());
        setIsActive(true);

        const jumpPage =
          ayahPageMapRef.current.get(
            `${jumpTargetAyah.surah}:${jumpTargetAyah.ayah}`,
          ) ?? resolvedStartPage;
        lastFollowedPageRef.current = jumpPage;
        if (!effectiveFreeRecitation) {
          onJumpToAyah({
            surah: jumpTargetAyah.surah,
            ayah: jumpTargetAyah.ayah,
            page: jumpPage,
            wordNumber: 1,
          });
        }

        if (isTauri()) {
          const rec = await createTasmeeSession({
            mode: resolvedConfig.mode,
            rangeType: resolvedConfig.rangeType,
            startPage: resolvedConfig.startPage,
            endPage: resolvedConfig.endPage,
            startSurah: resolvedConfig.startSurah,
            startAyah: resolvedConfig.startAyah,
            endSurah: resolvedConfig.endSurah,
            endAyah: resolvedConfig.endAyah,
            maskStyle:
              resolvedConfig.mode === "follow_along"
                ? "none"
                : resolvedConfig.maskStyle,
            sensitivity: resolvedConfig.sensitivity,
            holdOnMistake: resolvedConfig.holdOnMistake,
            detectTajweed: resolvedConfig.detectTajweed,
            autoHintOnSilence: resolvedConfig.autoHintOnSilence ?? false,
            exemptLetters: [...(resolvedConfig.exemptLetters ?? [])],
          });
          sessionRecordIdRef.current = rec.id;
        } else {
          sessionRecordIdRef.current = null;
        }

        void startListeningTake(activeSlice, resolvedConfig);
      } catch (error: unknown) {
        setSessionError(mapTajweedErrorToArabic(error));
        setIsActive(false);
        setIsListening(false);
      }
    },
    [onJumpToAyah, startListeningTake, transitionLifecycle, applyDefensiveSnapshot, weakSpots],
  );

  useEffect(() => {
    if (!isListening || isPaused || isProcessing) {
      return;
    }
    const timer = setInterval(() => {
      setMicStalled(isMicActivityStalled(lastChunkAtRef.current, Date.now()));
    }, 1000);
    return () => clearInterval(timer);
  }, [isListening, isPaused, isProcessing]);

  useEffect(() => {
    if (
      !isListening ||
      isPaused ||
      isDetectingAyahRef.current ||
      !activeConfig?.autoHintOnSilence
    ) {
      return;
    }
    const timer = setInterval(() => {
      const tracker = defensiveTrackerRef.current;
      if (!tracker) {
        return;
      }
      const silenceMs = Date.now() - lastAudioActivityAtRef.current;
      if (silenceMs < 3000) {
        return;
      }
      const result = tracker.onSilenceElapsed(silenceMs);
      if (result.action === "peek" && result.wordKey) {
        applyDefensiveSnapshot(result.snapshot);
        peeksCountRef.current += 1;
        const parts = result.wordKey.split(":").map(Number);
        if (
          isTauri() &&
          sessionRecordIdRef.current !== null &&
          parts.length === 3
        ) {
          recordTasmeeEvent({
            sessionId: sessionRecordIdRef.current,
            wordKey: result.wordKey,
            surah: parts[0],
            ayah: parts[1],
            wordIndex: parts[2],
            pageNumber: activeConfig.startPage ?? null,
            eventType: "peek_word",
            severity: "info",
          }).catch(() => {});
        }
      } else if (result.action === "nudge") {
        applyDefensiveSnapshot(result.snapshot);
      }
    }, 500);
    silenceTimerRef.current = timer;
    return () => {
      clearInterval(timer);
      silenceTimerRef.current = null;
    };
  }, [isListening, isPaused, activeConfig, applyDefensiveSnapshot]);

  useEffect(() => {
    if (!isActive) {
      lastFollowedPageRef.current = null;
      return;
    }
    const activeWordKey = cursorSnapshot?.activeWordKey;
    if (!activeWordKey) {
      return;
    }
    const parts = activeWordKey.split(":").map(Number);
    if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
      return;
    }
    const [surah, ayah, wordNumber] = parts;
    const targetPage = ayahPageMapRef.current.get(`${surah}:${ayah}`);
    if (targetPage !== undefined && targetPage !== lastFollowedPageRef.current) {
      lastFollowedPageRef.current = targetPage;
      onJumpToAyah({ surah, ayah, page: targetPage, wordNumber });
    }
  }, [cursorSnapshot?.activeWordKey, isActive, onJumpToAyah]);

  const pauseSession = useCallback(async () => {
    pauseRequestedRef.current = true;
    setPauseReason(null);
    transitionLifecycle("paused");
    recorderRef.current?.pause();
    const activeTake = sdkSessionRef.current;
    if (activeTake && hasSpeechInTakeRef.current && !isStartingRef.current) {
      setIsListening(false);
      setSpeechDetected(false);
      setIsProcessing(true);
      setProcessingStage("finishing_audio");
      if (!finishPromiseRef.current) {
        finishPromiseRef.current = activeTake.finish();
      }
      if (takeLifecyclePromiseRef.current) {
        await takeLifecyclePromiseRef.current;
      }
      return;
    }

    abortTakeRef.current = true;
    isStartingRef.current = false;
    sdkSessionRef.current = null;
    if (activeTake) {
      await activeTake.cancel().catch(() => {});
    }
    setIsStarting(false);
    setIsListening(false);
    setSpeechDetected(false);
    setIsProcessing(false);
    setProcessingStage(null);
    setIsPaused(true);

    const snap = defensiveTrackerRef.current?.snapshot();
    if (isTauri() && sessionRecordIdRef.current !== null && snap) {
      updateTasmeeSessionProgress({
        sessionId: sessionRecordIdRef.current,
        lastWordKey: snap.activeWordKey,
        wordsRecited: snap.cursorWordIndex,
        status: "paused",
      }).catch(() => {});
    }
  }, [transitionLifecycle]);

  const resumeSession = useCallback(async () => {
    if (!slice || !activeConfig || isListening || isStartingRef.current) {
      return;
    }
    setSessionError(null);
    setPauseReason(null);
    transitionLifecycle("listening");
    recorderRef.current?.resume();
    await startListeningTake(slice, activeConfig);
  }, [slice, activeConfig, isListening, startListeningTake, transitionLifecycle]);

  const stopSession = useCallback(async () => {
    stopRequestedRef.current = true;
    transitionLifecycle("finalizing");
    setIsProcessing(true);
    setProcessingStage((prev) => prev ?? "preparing_summary");
    try {
      const activeTake = sdkSessionRef.current;
      if (activeTake && hasSpeechInTakeRef.current && !isStartingRef.current) {
        setIsListening(false);
        setSpeechDetected(false);
        setProcessingStage("finishing_audio");
        if (!finishPromiseRef.current) {
          finishPromiseRef.current = activeTake.finish();
        }
        if (takeLifecyclePromiseRef.current) {
          await takeLifecyclePromiseRef.current;
        }
      } else {
        abortTakeRef.current = true;
        isStartingRef.current = false;
        sdkSessionRef.current = null;
        if (activeTake) {
          await activeTake.cancel().catch(() => {});
        }
      }

      const nativeWav = isTauri() ? consumeLastNativeAudioWav() : null;
      const recordedAudio = nativeWav
        ? {
            bytes: nativeWav,
            mimeType: "audio/wav",
            blobUrl: URL.createObjectURL(
              new Blob([new Uint8Array(nativeWav)], { type: "audio/wav" }),
            ),
          }
        : await (recorderRef.current?.stop() ?? Promise.resolve(null));
      recorderRef.current = null;

      setProcessingStage("preparing_summary");
      const currentSlice = sliceRef.current ?? slice;
      const snap = defensiveTrackerRef.current?.snapshot();
      const wordTimings = snap?.wordTimings ?? {};
      const sessionId = sessionRecordIdRef.current;

      const enrichedFlags: TasmeeFlagItem[] = flagsRef.current.map((flag) => {
        const timing = wordTimings[flag.wordKey];
        if (!timing || (flag.startMs !== undefined && flag.endMs !== undefined)) {
          return flag;
        }
        return {
          ...flag,
          startMs: timing.startMs,
          endMs: timing.endMs,
        };
      });

      const isSheikhQuiz = sheikhQuestionsRef.current.length > 0;
      const config = lastConfigRef.current;
      const currentAyahs = buildSummaryAyahs(
        currentSlice,
        uthmanicWordsRef.current,
        ayahPageMapRef.current,
        {},
        wordTimings,
        snap?.wordStatuses ?? {},
        evaluationExtrasRef.current.wordPhonemeSpans,
      );
      const scopedAyahs =
        config?.rangeType !== "ayah_range"
          ? trimSummaryAyahsToRecited(currentAyahs)
          : currentAyahs;
      const allAyahs = isSheikhQuiz
        ? [...sheikhCompletedAyahsRef.current, ...scopedAyahs]
        : scopedAyahs;
      const allWordRecords = isSheikhQuiz
        ? [...sheikhCompletedWordsRef.current, ...(snap?.words ?? [])]
        : (snap?.words ?? []);
      const totalWords = isSheikhQuiz
        ? sheikhTotalWordsRef.current
        : (currentSlice?.words.length ?? 0);
      const wordsRecited = isSheikhQuiz
        ? allWordRecords.filter((w) => w.status !== "hidden").length
        : (snap?.cursorWordIndex ?? 0);

      const activeMode = lastConfigRef.current?.mode;
      const accuracyWeights = getAccuracyWeightsForMode(activeMode);
      const accuracySummary = allWordRecords.length > 0
        ? computeFairAccuracy(allWordRecords, accuracyWeights)
        : null;
      const endedAtMs = Date.now();
      const summaryObj: TasmeeSessionSummary = {
        mode: activeMode,
        startedAt: startedAtRef.current ?? undefined,
        endedAt: endedAtMs,
        durationMs:
          startedAtRef.current !== null ? Math.max(0, endedAtMs - startedAtRef.current) : undefined,
        sensitivity: config?.sensitivity,
        detectTajweed: config?.detectTajweed,
        holdOnMistake: config?.holdOnMistake,
        maskStyle: config?.maskStyle,
        exemptLetters: config?.exemptLetters ? [...config.exemptLetters] : undefined,
        rangeSummary: config
          ? {
              rangeType: config.rangeType,
              startPage: config.startPage ?? null,
              endPage: config.endPage ?? null,
              startSurah: currentSlice?.range.startSurah ?? config.startSurah,
              startAyah: currentSlice?.range.startAyah ?? config.startAyah,
              endSurah: currentSlice?.range.endSurah ?? config.endSurah,
              endAyah: currentSlice?.range.endAyah ?? config.endAyah,
            }
          : undefined,
        speakingRate: evaluationExtrasRef.current.speakingRate,
        headDiagnostics: evaluationExtrasRef.current.headDiagnostics,
        ruleCoverage: {
          checkedByRule: { ...evaluationExtrasRef.current.checkedByRule },
          flaggedByRule: { ...evaluationExtrasRef.current.flaggedByRule },
        },
        selfCorrectedWeight: accuracyWeights.self_corrected,
        sessionId,
        wordsRecited,
        totalWords,
        mistakesCount: enrichedFlags.length,
        peeksCount: peeksCountRef.current,
        selfCorrectedCount: accuracySummary?.selfCorrectedCount ?? 0,
        skippedCount: accuracySummary?.skippedCount ?? 0,
        accuracyPercent: accuracySummary?.accuracyPercent ?? 100,
        flags: enrichedFlags,
        ayahs: allAyahs,
        audioUrl: recordedAudio?.blobUrl ?? null,
        audioMimeType: recordedAudio?.mimeType ?? null,
      };

      setSummary((prev) => {
        if (prev?.audioUrl?.startsWith("blob:")) {
          URL.revokeObjectURL(prev.audioUrl);
        }
        return summaryObj;
      });

      transitionLifecycle("summary");
      setWordFullStatuses({});
      setIsStarting(false);
      setIsListening(false);
      setSpeechDetected(false);
      setIsPaused(false);
      setPauseReason(null);
      nativeEndedRef.current = null;
      setIsActive(false);
      setTempUnmaskedAyahKey(null);
      setInspectedFlagKey(null);
      sessionRecordIdRef.current = null;
      setHeardText("");
      defensiveTrackerRef.current = null;
      stateMachineRef.current = null;
      sliceRef.current = null;
      sheikhQuestionsRef.current = [];
      sheikhQuestionIdxRef.current = 0;
      sheikhCompletedAyahsRef.current = [];
      sheikhCompletedWordsRef.current = [];
      sheikhTotalWordsRef.current = 0;
      setSheikhQuizProgress(null);
      isDetectingAyahRef.current = false;
      setIsDetectingAyah(false);
      isExtendingSliceRef.current = false;
      vadGateRef.current?.reset();

      if (isTauri() && sessionId !== null) {
        void (async () => {
          try {
            await Promise.all([
              finishTasmeeSession(
                sessionId,
                wordsRecited,
                snap?.activeWordKey ?? null,
                summaryObj.accuracyPercent ?? null,
              ),
              saveTasmeeSessionReview(
                sessionId,
                JSON.stringify({ ...summaryObj, audioUrl: null }),
              ),
            ]);
            if (recordedAudio) {
              const audioB64 = await bytesToBase64Async(
                recordedAudio.bytes,
                recordedAudio.mimeType,
              );
              await saveTasmeeAudio(
                sessionId,
                audioB64,
                recordedAudio.mimeType,
              );
            }
          } catch {
            // Ignore background persistence errors during teardown.
          } finally {
            void refreshHistory();
          }
        })();
      } else {
        void refreshHistory();
      }
    } finally {
      setIsProcessing(false);
      setProcessingStage(null);
    }
  }, [refreshHistory, slice, transitionLifecycle]);

  const cancelSession = useCallback(async () => {
    abortTakeRef.current = true;
    stopRequestedRef.current = true;
    transitionLifecycle("cancelled");

    const activeTake = sdkSessionRef.current;
    sdkSessionRef.current = null;
    isStartingRef.current = false;
    if (activeTake) {
      await activeTake.cancel().catch(() => {});
    }

    try {
      const discarded = await (recorderRef.current?.stop() ??
        Promise.resolve(null));
      if (discarded) {
        URL.revokeObjectURL(discarded.blobUrl);
      }
    } catch {
      // Discard recording on cancel.
    }
    recorderRef.current = null;
    if (isTauri()) {
      consumeLastNativeAudioWav();
    }

    const recordId = sessionRecordIdRef.current;
    if (isTauri() && recordId !== null) {
      await cancelTasmeeSession(recordId).catch(() => {});
    }

    sessionRecordIdRef.current = null;
    flagsRef.current = [];
    setFlags([]);
    setSummary(null);
    setInspectedFlagKey(null);
    setIsStarting(false);
    setIsListening(false);
    setIsPaused(false);
    setPauseReason(null);
    nativeEndedRef.current = null;
    setIsProcessing(false);
    setProcessingStage(null);
    setSpeechDetected(false);
    setHeardText("");
    setCursorSnapshot(null);
    setWordFullStatuses({});
    setIsBacktracking(false);
    setIsLowSnr(false);
    isLowSnrRef.current = false;
    setSnrDb(null);
    lastSnrDbRef.current = null;
    setSessionStartedAtMs(null);
    setActiveDurationMs(0);
    sessionStartedAtRef.current = 0;
    setSlice(null);
    sliceRef.current = null;
    sheikhQuestionsRef.current = [];
    sheikhQuestionIdxRef.current = 0;
    sheikhCompletedAyahsRef.current = [];
    sheikhCompletedWordsRef.current = [];
    sheikhTotalWordsRef.current = 0;
    setSheikhQuizProgress(null);
    isDetectingAyahRef.current = false;
    setIsDetectingAyah(false);
    isExtendingSliceRef.current = false;
    vadGateRef.current?.reset();
    setActiveConfig(null);
    setTempUnmaskedAyahKey(null);
    defensiveTrackerRef.current = null;
    stateMachineRef.current = null;
    peeksCountRef.current = 0;
    lastHandledEventSeqRef.current = 0;
    hasSpeechInTakeRef.current = false;
    setIsActive(false);
    transitionLifecycle("idle");
    void refreshHistory();
  }, [refreshHistory, transitionLifecycle]);

  const toggleSoundEnabled = useCallback(() => {
    setActiveConfig((prev) => {
      if (!prev) {
        return prev;
      }
      soundEnabledRef.current = !prev.soundEnabled;
      return { ...prev, soundEnabled: !prev.soundEnabled };
    });
  }, []);

  const startFocusedRetest = useCallback(
    async (payload: TasmeeRetestMistakesPayload) => {
      if (payload.ayahs.length === 0) {
        return;
      }
      const sorted = [...payload.ayahs].sort(
        (a, b) => a.surah - b.surah || a.ayah - b.ayah,
      );
      const first = sorted[0];
      const last = sorted[sorted.length - 1];
      if (!first || !last) {
        return;
      }
      const base = lastConfigRef.current;
      await startSession({
        mode: "testing_sheikh",
        rangeType: "ayah_range",
        startPage: first.page || null,
        endPage: last.page || null,
        startSurah: first.surah,
        startAyah: first.ayah,
        endSurah: last.surah,
        endAyah: last.ayah,
        maskStyle: base?.maskStyle ?? "blur",
        sensitivity: base?.sensitivity ?? "strict",
        holdOnMistake: base?.holdOnMistake ?? false,
        detectTajweed: base?.detectTajweed ?? false,
        includeUnverifiedChecks: base?.includeUnverifiedChecks ?? false,
        soundEnabled: base?.soundEnabled ?? true,
        autoHintOnSilence: false,
        exemptLetters: base?.exemptLetters ?? [],
        sheikhTestRevealFirstWords:
          base?.sheikhTestRevealFirstWords ?? true,
      });
    },
    [startSession],
  );

  useEffect(() => {
    stopSessionRef.current = stopSession;
  }, [stopSession]);

  const peekNextWord = useCallback(() => {
    const tracker = defensiveTrackerRef.current;
    const currentSlice = sliceRef.current ?? slice;
    if (!tracker || !currentSlice) {
      return;
    }
    const before = tracker.snapshot();
    const word = currentSlice.words[before.cursorWordIndex];
    if (!word) {
      return;
    }
    const after = tracker.revealCurrentWord();
    applyDefensiveSnapshot(after);
    peeksCountRef.current += 1;

    if (isTauri() && sessionRecordIdRef.current !== null) {
      recordTasmeeEvent({
        sessionId: sessionRecordIdRef.current,
        wordKey: word.wordKey,
        surah: word.surah,
        ayah: word.ayah,
        wordIndex: word.wordNumber,
        pageNumber: activeConfig?.startPage ?? null,
        eventType: "peek_word",
        severity: "info",
      }).catch(() => {});
    }
  }, [activeConfig?.startPage, slice, applyDefensiveSnapshot]);

  const peekNextAyahFirstWord = useCallback(() => {
    const tracker = defensiveTrackerRef.current;
    const currentSlice = sliceRef.current ?? slice;
    if (!tracker || !currentSlice) {
      return;
    }
    const result = tracker.peekNextAyahFirstWord();
    if (!result.wordKey) {
      return;
    }
    const nextAyahWord = currentSlice.words.find(
      (w) => w.wordKey === result.wordKey,
    );
    applyDefensiveSnapshot(result.snapshot);
    peeksCountRef.current += 1;

    if (
      nextAyahWord &&
      isTauri() &&
      sessionRecordIdRef.current !== null
    ) {
      recordTasmeeEvent({
        sessionId: sessionRecordIdRef.current,
        wordKey: nextAyahWord.wordKey,
        surah: nextAyahWord.surah,
        ayah: nextAyahWord.ayah,
        wordIndex: nextAyahWord.wordNumber,
        pageNumber: activeConfig?.startPage ?? null,
        eventType: "peek_ayah",
        severity: "info",
      }).catch(() => {});
    }
  }, [activeConfig?.startPage, slice, applyDefensiveSnapshot]);

  const setTempUnmaskActiveAyah = useCallback(
    (visible: boolean) => {
      if (!visible) {
        setTempUnmaskedAyahKey(null);
        return;
      }
      const key = cursorSnapshot?.activeWordKey;
      if (!key) {
        return;
      }
      const [surah, ayah] = key.split(":");
      if (surah && ayah) {
        setTempUnmaskedAyahKey(`${surah}:${ayah}`);
      }
    },
    [cursorSnapshot?.activeWordKey],
  );

  const dismissFlag = useCallback(
    async (wordKey: string, ruleClass?: string) => {
      const target = flagsRef.current.find((item) =>
        ruleClass
          ? item.wordKey === wordKey && item.ruleClass === ruleClass
          : item.wordKey === wordKey,
      );

      setFlags((prev) => {
        const next = prev.filter((item) =>
          ruleClass
            ? !(item.wordKey === wordKey && item.ruleClass === ruleClass)
            : item.wordKey !== wordKey,
        );
        flagsRef.current = next;
        return next;
      });

      setSummary((prev) =>
        prev
          ? {
              ...prev,
              flags: prev.flags.filter((item) =>
                ruleClass
                  ? !(item.wordKey === wordKey && item.ruleClass === ruleClass)
                  : item.wordKey !== wordKey,
              ),
            }
          : prev,
      );

      if (target) {
        const tracker = defensiveTrackerRef.current;
        if (tracker) {
          tracker.getStateMachine().dismissMistake(wordKey);
          applyDefensiveSnapshot(tracker.snapshot());
        }
      }

      if (isTauri() && target?.eventId) {
        dismissTasmeeMistake(target.eventId).catch(() => {});
        void refreshHistory();
      }
    },
    [refreshHistory, applyDefensiveSnapshot],
  );

  useEffect(() => {
    if (!isActive) {
      return;
    }

    const isEditable = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target.isContentEditable
      );
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        isEditable(event.target)
      ) {
        return;
      }
      if (event.code === "Space") {
        event.preventDefault();
        if (event.shiftKey) {
          peekNextAyahFirstWord();
        } else {
          peekNextWord();
        }
      } else if (event.key === "Tab" && !event.repeat) {
        event.preventDefault();
        setTempUnmaskActiveAyah(true);
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key === "Tab") {
        setTempUnmaskActiveAyah(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
    };
  }, [isActive, peekNextWord, peekNextAyahFirstWord, setTempUnmaskActiveAyah]);

  const canvasOverlay = useMemo<TasmeeCanvasOverlay | null>(() => {
    if (!isActive || !slice || !activeConfig || isDetectingAyah) {
      return null;
    }
    const revealedSet = new Set(cursorSnapshot?.revealedWordKeys ?? []);
    const flagMap = new Map<string, TasmeeFlagItem>();
    for (const f of flags) {
      const existing = flagMap.get(f.wordKey);
      if (!existing || (existing.severity !== "red" && f.severity === "red")) {
        flagMap.set(f.wordKey, f);
      }
    }
    return {
      active: true,
      mode: activeConfig.mode,
      maskStyle:
        activeConfig.mode === "follow_along" ? "none" : activeConfig.maskStyle,
      rangeWords: slice.words,
      revealedWordKeySet: revealedSet,
      wordStatuses: cursorSnapshot?.wordStatuses ?? {},
      wordFullStatuses,
      activeWordKey: cursorSnapshot?.activeWordKey ?? null,
      activePhoneme: cursorSnapshot?.activePhoneme ?? null,
      pendingWarningWordKey: cursorSnapshot?.pendingWarningWordKey ?? null,
      tempUnmaskedAyahKey,
      flaggedWords: flagMap,
    };
  }, [isActive, slice, activeConfig, cursorSnapshot, wordFullStatuses, flags, tempUnmaskedAyahKey, isDetectingAyah]);

  const inspectedFlags = useMemo(
    () =>
      inspectedFlagKey
        ? flags.filter((f) => f.wordKey === inspectedFlagKey)
        : [],
    [flags, inspectedFlagKey],
  );

  const enableUnverifiedChecksNow = useCallback(() => {
    setActiveConfig((prev) =>
      prev ? { ...prev, includeUnverifiedChecks: true } : prev,
    );
  }, []);

  const dismissSummary = useCallback(() => {
    setSummary((prev) => {
      if (prev?.audioUrl?.startsWith("blob:")) {
        URL.revokeObjectURL(prev.audioUrl);
      }
      return null;
    });
  }, []);

  const openSavedSessionReview = useCallback(async (sessionId: number) => {
    if (!isTauri()) {
      return;
    }
    setIsProcessing(true);
    setProcessingStage("preparing_summary");
    try {
      const review = await getTasmeeSessionReview(sessionId);
      let parsed: TasmeeSessionSummary | null = null;
      if (review.summaryJson) {
        try {
          parsed = JSON.parse(review.summaryJson) as TasmeeSessionSummary;
        } catch {
          parsed = null;
        }
      }

      let audioUrl: string | null = null;
      if (review.audioBase64) {
        const binary = atob(review.audioBase64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) {
          bytes[i] = binary.charCodeAt(i);
        }
        const blob = new Blob([bytes], {
          type: review.audioMimeType ?? "audio/webm",
        });
        audioUrl = URL.createObjectURL(blob);
      }

      const fallbackSummary: TasmeeSessionSummary = {
        mode: review.session.mode,
        selfCorrectedWeight: getAccuracyWeightsForMode(review.session.mode).self_corrected,
        sessionId: review.session.id,
        wordsRecited: review.session.wordsRecited,
        totalWords: review.session.wordsRecited,
        mistakesCount: review.session.mistakesCount,
        peeksCount: review.session.peeksCount,
        selfCorrectedCount: review.session.selfCorrectedCount,
        skippedCount: review.session.skippedCount,
        accuracyPercent: review.session.accuracyPercent ?? undefined,
        flags: [],
        ayahs: [],
      };

      const baseSummary = parsed ?? fallbackSummary;
      let hydratedAyahs = baseSummary.ayahs;
      if (baseSummary.ayahs.length > 0) {
        try {
          const rows = await getAyahTexts(
            baseSummary.ayahs.map((a) => ({ surah: a.surah, ayah: a.ayah })),
          );
          const pageByAyah = new Map(
            rows.map((r) => [`${r.surah}:${r.ayah}`, r.page]),
          );
          hydratedAyahs = baseSummary.ayahs.map((a) => ({
            ...a,
            page: pageByAyah.get(`${a.surah}:${a.ayah}`) ?? a.page,
          }));
        } catch {
          // Keep stored page numbers if lookup fails.
        }
      }

      const textByWordKey = new Map<string, string>();
      for (const a of hydratedAyahs) {
        for (const w of a.words) {
          if (w.textUthmani) {
            textByWordKey.set(w.wordKey, w.textUthmani);
          }
        }
      }
      const reviewEvents = review.events ?? [];
      const dismissedEventIds = new Set(
        reviewEvents.filter((e) => e.dismissed).map((e) => e.id),
      );
      const eventById = new Map(reviewEvents.map((e) => [e.id, e]));
      const hydratedFlags: TasmeeFlagItem[] = baseSummary.flags.flatMap(
        (flag) => {
          if (flag.eventId !== null && dismissedEventIds.has(flag.eventId)) {
            return [];
          }
          const event =
            (flag.eventId !== null ? eventById.get(flag.eventId) : undefined) ??
            reviewEvents.find(
              (e) => e.wordKey === flag.wordKey && e.tajweedRule === flag.ruleClass,
            );
          const expectedText =
            flag.expectedText || event?.expectedText || textByWordKey.get(flag.wordKey) || null;
          const predictedText =
            flag.predictedText ||
            event?.predictedText ||
            (flag.predictedUnits && flag.predictedUnits.length > 0
              ? phonemeIdsToArabic(flag.predictedUnits) || null
              : null);
          const eventType =
            flag.eventType ??
            event?.eventType ??
            (flag.ruleClass === "skipped" ? "skipped_word" : undefined);
          const isUncertain = flag.isUncertain ?? (event?.isUncertain || undefined);
          const snrDb = flag.snrDb ?? event?.snrDb ?? undefined;
          if (
            expectedText === flag.expectedText &&
            predictedText === flag.predictedText &&
            eventType === flag.eventType &&
            isUncertain === flag.isUncertain &&
            snrDb === flag.snrDb
          ) {
            return [flag];
          }
          return [{ ...flag, expectedText, predictedText, eventType, isUncertain, snrDb }];
        },
      );

      const finalSummary: TasmeeSessionSummary = {
        ...baseSummary,
        flags: hydratedFlags,
        mode: baseSummary.mode ?? review.session.mode,
        selfCorrectedWeight:
          baseSummary.selfCorrectedWeight ??
          getAccuracyWeightsForMode(baseSummary.mode ?? review.session.mode).self_corrected,
        sessionId: review.session.id,
        audioUrl,
        audioMimeType: review.audioMimeType,
        ayahs: hydratedAyahs,
      };

      setSummary((prev) => {
        if (prev?.audioUrl?.startsWith("blob:")) {
          URL.revokeObjectURL(prev.audioUrl);
        }
        return finalSummary;
      });
    } finally {
      setIsProcessing(false);
      setProcessingStage(null);
    }
  }, []);

  const clearAllSavedSessions = useCallback(async () => {
    if (isTauri()) {
      await deleteAllTasmeeSessions();
    }
    setRecentSessions([]);
    setWeakSpots([]);
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void refreshHistory();
      if (isTauri()) {
        void checkModelStatus();
      }
    });
  }, [refreshHistory, checkModelStatus]);

  return {
    modelStatus,
    downloadProgress,
    storageSummary,
    modelError,
    calibrationSummary,
    checkModelStatus,
    downloadModel,
    clearCachedModel,
    isActive,
    isStarting,
    isListening,
    isProcessing,
    processingStage,
    isPaused,
    speechDetected,
    micStalled,
    lifecycleState,
    isCalibrating: lifecycleState === "calibrating_noise",
    isBacktracking,
    isLowSnr,
    snrDb,
    sessionStartedAtMs,
    activeDurationMs,
    heardText,
    activeConfig,
    slice,
    cursorSnapshot,
    flags,
    inspectedFlags,
    setInspectedFlagKey,
    summary,
    dismissSummary,
    openSavedSessionReview,
    clearAllSavedSessions,
    sessionError,
    pauseReason,
    clearSessionError: () => setSessionError(null),
    recentSessions,
    weakSpots,
    refreshHistory,
    startSession,
    pauseSession,
    resumeSession,
    stopSession,
    peekNextWord,
    peekNextAyahFirstWord,
    cancelSession,
    toggleSoundEnabled,
    startFocusedRetest,
    enableUnverifiedChecksNow,
    dismissFlag,
    sheikhQuizProgress,
    isDetectingAyah,
    canvasOverlay,
  };
}

function evaluateWindowSnrFromGate(
  gate: TasmeeVadGate | null,
  startMs: number,
  endMs: number,
): WindowSnrSummary {
  return gate
    ? gate.evaluateWindowSnr(startMs, endMs)
    : {
        startMs,
        endMs,
        sampleCount: 0,
        speechFrameRatio: 0,
        meanSnrDb: 0,
        minSnrDb: 0,
        uncertain: false,
      };
}

function tasmeeEventTypeForFlag(flag: CalibratedFlag): TasmeeEventType {
  return flag.kind === "qalqalah"
    ? "tajweed"
    : flag.ruleClass === "vowel_sub" ||
        flag.ruleClass === "vowel_del" ||
        flag.ruleClass === "vowel_ins" ||
        flag.ruleClass === "short_to_long" ||
        flag.ruleClass === "long_to_short"
      ? "tashkeel"
      : "wrong_word";
}

async function persistCalibratedFlag(
  sessionId: number | null,
  flag: CalibratedFlag,
  pageNumber: number | null,
  extras?: {
    readonly isUncertain?: boolean;
    readonly snrDb?: number;
    readonly eventType?: string;
    readonly expectedText?: string | null;
    readonly predictedText?: string | null;
  },
): Promise<TasmeeFlagItem> {
  let eventId: number | null = null;
  const eventType = (extras?.eventType ??
    tasmeeEventTypeForFlag(flag)) as TasmeeEventType;
  if (isTauri() && sessionId !== null) {
    try {
      const recorded = await recordTasmeeEvent({
        sessionId,
        wordKey: flag.wordKey,
        surah: flag.surah,
        ayah: flag.ayah,
        wordIndex: flag.wordNumber,
        pageNumber,
        eventType,
        severity: flag.severity,
        tajweedRule: flag.ruleClass,
        expectedText: extras?.expectedText ?? null,
        predictedText: extras?.predictedText ?? null,
        confidence: flag.score,
        isUncertain: extras?.isUncertain ?? false,
        snrDb: extras?.snrDb ?? null,
      });
      eventId = recorded.id;
    } catch {
      eventId = null;
    }
  }

  return buildTasmeeFlagItem(flag, eventId, { ...extras, eventType });
}

function buildTasmeeFlagItem(
  flag: CalibratedFlag,
  eventId: number | null,
  extras?: {
    readonly isUncertain?: boolean;
    readonly snrDb?: number | null;
    readonly eventType?: string;
    readonly expectedText?: string | null;
    readonly predictedText?: string | null;
  },
): TasmeeFlagItem {
  return {
    eventId,
    wordKey: flag.wordKey,
    surah: flag.surah,
    ayah: flag.ayah,
    wordNumber: flag.wordNumber,
    ruleClass: flag.ruleClass,
    severity: flag.severity,
    status: flag.status,
    score: flag.score,
    threshold: flag.threshold,
    expectedUnits: flag.expectedUnits,
    predictedUnits: flag.predictedUnits,
    eventType: extras?.eventType,
    expectedText: extras?.expectedText ?? null,
    predictedText: extras?.predictedText ?? null,
    siteConsonantOffset: flag.siteConsonantOffset,
    startMs: flag.startMs,
    endMs: flag.endMs,
    isUncertain: extras?.isUncertain,
    snrDb: extras?.snrDb ?? undefined,
  };
}

export function trimSummaryAyahsToRecited(
  ayahs: readonly TasmeeSummaryAyah[],
): TasmeeSummaryAyah[] {
  let lastRecitedAyahIndex = -1;
  for (let i = ayahs.length - 1; i >= 0; i -= 1) {
    const hasRecitedWord = ayahs[i].words.some((word) =>
      word.fullStatus !== undefined
        ? word.fullStatus !== "hidden"
        : word.status !== "unrecited",
    );
    if (hasRecitedWord) {
      lastRecitedAyahIndex = i;
      break;
    }
  }
  return lastRecitedAyahIndex >= 0
    ? ayahs.slice(0, lastRecitedAyahIndex + 1)
    : [];
}

function buildSummaryAyahs(
  slice: TasmeeReferenceSlice | null,
  uthmanicWords: ReadonlyMap<string, string>,
  ayahPages: ReadonlyMap<string, number>,
  wordStatuses: Readonly<Record<string, LiveWordStatus>>,
  wordTimings: Readonly<Record<string, WordTimingSpan>>,
  wordFullStatuses?: Readonly<Record<string, WordStatus>>,
  wordPhonemeSpans?: Readonly<Record<string, readonly WordPhonemeSpan[]>>,
): TasmeeSummaryAyah[] {
  if (!slice) {
    return [];
  }
  const byAyah = new Map<string, TasmeeSummaryAyah>();
  for (const word of slice.words) {
    const ayahKey = `${word.surah}:${word.ayah}`;
    let entry = byAyah.get(ayahKey);
    if (!entry) {
      const surahMeta = SURAHS[word.surah - 1];
      entry = {
        surah: word.surah,
        ayah: word.ayah,
        page: ayahPages.get(ayahKey) ?? surahMeta?.startPage ?? 1,
        words: [],
      };
      byAyah.set(ayahKey, entry);
    }
    const timing = wordTimings[word.wordKey];
    const phonemes = wordPhonemeSpans?.[word.wordKey];
    const fullStatus = wordFullStatuses?.[word.wordKey];
    (entry.words as TasmeeSummaryAyah["words"][number][]).push({
      wordKey: word.wordKey,
      wordNumber: word.wordNumber,
      textUthmani: uthmanicWords.get(word.wordKey) ?? "",
      expectedTokenIds: word.tokenIds,
      status: fullStatus
        ? fullStatus === "hidden"
          ? "unrecited"
          : fullStatus === "error"
            ? "error"
            : fullStatus === "warning"
              ? "warning"
              : "correct"
        : (wordStatuses[word.wordKey] ?? "unrecited"),
      fullStatus,
      startMs: timing?.startMs,
      endMs: timing?.endMs,
      ...(phonemes && phonemes.length > 0
        ? { phonemes: phonemes.map((s) => ({ tokenId: s.tokenId, startMs: s.startMs, endMs: s.endMs })) }
        : {}),
    });
  }
  for (const entry of byAyah.values()) {
    let minStart: number | undefined;
    let maxEnd: number | undefined;
    const consider = (s?: number, e?: number) => {
      if (s !== undefined) minStart = minStart === undefined ? s : Math.min(minStart, s);
      if (e !== undefined) maxEnd = maxEnd === undefined ? e : Math.max(maxEnd, e);
    };
    for (const w of entry.words) {
      consider(w.startMs, w.endMs);
      for (const p of w.phonemes ?? []) consider(p.startMs, p.endMs);
    }
    if (minStart !== undefined && maxEnd !== undefined) {
      (entry as { startMs?: number }).startMs = minStart;
      (entry as { endMs?: number }).endMs = maxEnd;
    }
  }
  return Array.from(byAyah.values());
}

let nextEvalWorkerReqId = 1;

async function evaluateTakeOffThread(
  heads: TajweedHeads,
  calibration: TajweedCalibration | null,
  evalSlice: TasmeeReferenceSlice,
  options: EvaluateTakeOptions,
): Promise<TakeEvaluationResult> {
  if (typeof Worker === "undefined") {
    return evaluateTakeWithCalibration(heads, calibration, evalSlice, options);
  }

  const serializedHeads: SerializedHeadBuffer[] = [];
  const transferables: ArrayBuffer[] = [];
  for (const name of heads.names) {
    const h = heads.get(name);
    if (!h || !(h.values instanceof Float32Array)) {
      continue;
    }
    const copy = new Float32Array(h.values);
    serializedHeads.push({
      name,
      frames: h.frames,
      classes: h.classes,
      frameMs: h.frameMs,
      values: copy,
    });
    transferables.push(copy.buffer);
  }

  return new Promise<TakeEvaluationResult>((resolve) => {
    const reqId = nextEvalWorkerReqId;
    nextEvalWorkerReqId += 1;
    const worker = new Worker(
      new URL("../workers/tasmee-eval.worker.ts", import.meta.url),
      { type: "module" },
    );
    const cleanup = () => {
      worker.terminate();
    };
    worker.onmessage = (event: MessageEvent<TasmeeEvalWorkerResponse>) => {
      if (event.data.id !== reqId) {
        return;
      }
      cleanup();
      if (event.data.result) {
        resolve(event.data.result);
      } else {
        resolve(
          evaluateTakeWithCalibration(heads, calibration, evalSlice, options),
        );
      }
    };
    worker.onerror = () => {
      cleanup();
      resolve(
        evaluateTakeWithCalibration(heads, calibration, evalSlice, options),
      );
    };
    worker.postMessage(
      {
        id: reqId,
        heads: serializedHeads,
        calibrationJson: (calibration?.json as Record<string, unknown>) ?? null,
        slice: evalSlice,
        options,
      },
      transferables,
    );
  });
}

async function bytesToBase64Async(
  bytes: Uint8Array,
  mimeType: string,
): Promise<string> {
  if (typeof FileReader !== "undefined") {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === "string" ? reader.result : "";
        const commaIdx = result.indexOf(",");
        resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
      };
      reader.onerror = () =>
        reject(reader.error ?? new Error("FileReader encoding failed"));
      reader.readAsDataURL(
        new Blob([new Uint8Array(bytes)], { type: mimeType }),
      );
    });
  }

  const CHUNK_SIZE = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const chunk = bytes.subarray(i, i + CHUNK_SIZE);
    binary += String.fromCharCode(...chunk);
    if (i > 0 && (i / CHUNK_SIZE) % 8 === 0) {
      await new Promise<void>((r) => setTimeout(r, 0));
    }
  }
  return btoa(binary);
}
