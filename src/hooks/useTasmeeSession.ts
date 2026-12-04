import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import type { TajweedHeads, TajweedSession } from "@quran-lab/tajweedformer";
import type { AyahTeleportTarget } from "@/components/search/HizbRubuTab";
import { SURAHS } from "@/data/quran-metadata";
import {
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
  mapTajweedErrorToArabic,
  prefetchTajweedModel,
  removeTajweedModels,
  type TajweedDownloadProgress,
  type TajweedStorageSummary,
  type TajweedUserError,
} from "@/lib/tajweedformer";
import {
  ALL_SITE_ERROR_CLASSES,
  TasmeeStreamTracker,
  evaluateTakeWithCalibration,
  inspectCalibrationContext,
  type CalibratedFlag,
  type CalibrationContextSummary,
  type CalibrationStatus,
  type LiveWordStatus,
  type StreamCursorSnapshot,
  type WordTimingSpan,
} from "@/lib/tasmee-feedback";
import { TasmeeVoiceRecorder } from "@/lib/tasmee-recorder";
import {
  playTasmeeErrorBuzz,
  playTasmeeWarningTone,
} from "@/lib/tasmee-audio";
import { formatLastHeardLine } from "@/lib/tasmee-phoneme-arabic";
import {
  loadTasmeeReferenceSlice,
  sliceReferenceByWordRange,
  type ReferenceWord,
  type TasmeeReferenceSlice,
} from "@/lib/tasmee-reference";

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
  readonly siteConsonantOffset?: number;
  readonly startMs?: number;
  readonly endMs?: number;
}

export interface TasmeeCanvasOverlay {
  readonly active: boolean;
  readonly mode: TasmeeMode;
  readonly maskStyle: TasmeeMaskStyle;
  readonly rangeWords: readonly ReferenceWord[];
  readonly revealedWordKeySet: ReadonlySet<string>;
  readonly wordStatuses: Readonly<Record<string, LiveWordStatus>>;
  readonly activeWordKey: string | null;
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
    readonly startMs?: number;
    readonly endMs?: number;
  }[];
}

export interface TasmeeSessionSummary {
  readonly sessionId: number | null;
  readonly wordsRecited: number;
  readonly totalWords: number;
  readonly mistakesCount: number;
  readonly peeksCount: number;
  readonly flags: readonly TasmeeFlagItem[];
  readonly ayahs: readonly TasmeeSummaryAyah[];
  readonly audioUrl?: string | null;
  readonly audioMimeType?: string | null;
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
};

export function getRuleLabelAr(ruleClass: string): string {
  return RULE_LABELS_AR[ruleClass] ?? ruleClass;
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
  const [isPaused, setIsPaused] = useState(false);
  const [speechDetected, setSpeechDetected] = useState(false);
  const [heardText, setHeardText] = useState<string>("");
  const [activeConfig, setActiveConfig] = useState<TasmeeStartConfig | null>(
    null,
  );
  const [slice, setSlice] = useState<TasmeeReferenceSlice | null>(null);
  const [cursorSnapshot, setCursorSnapshot] =
    useState<StreamCursorSnapshot | null>(null);
  const [tempUnmaskedAyahKey, setTempUnmaskedAyahKey] = useState<string | null>(
    null,
  );
  const [flags, setFlags] = useState<TasmeeFlagItem[]>([]);
  const [inspectedFlagKey, setInspectedFlagKey] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingStage, setProcessingStage] =
    useState<TasmeeProcessingStage | null>(null);
  const [summary, setSummary] = useState<TasmeeSessionSummary | null>(null);
  const [sessionError, setSessionError] = useState<TajweedUserError | null>(
    null,
  );

  const [recentSessions, setRecentSessions] = useState<TasmeeSessionRecord[]>(
    [],
  );
  const [weakSpots, setWeakSpots] = useState<WeakSpotRecord[]>([]);

  const sessionRecordIdRef = useRef<number | null>(null);
  const sdkSessionRef = useRef<TajweedSession | null>(null);
  const trackerRef = useRef<TasmeeStreamTracker | null>(null);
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
  const uthmanicWordsRef = useRef<Map<string, string>>(new Map());
  const ayahPageMapRef = useRef<Map<string, number>>(new Map());
  const lastFollowedPageRef = useRef<number | null>(null);
  const lastHandledEventSeqRef = useRef<number>(0);
  const startListeningTakeRef = useRef<
    ((slice: TasmeeReferenceSlice, config: TasmeeStartConfig) => Promise<void>) | null
  >(null);
  const stopSessionRef = useRef<(() => Promise<void>) | null>(null);
  const flagsRef = useRef<TasmeeFlagItem[]>([]);
  const completedHeardSegmentsRef = useRef<string[]>([]);
  const currentTakeHeardRef = useRef<string>("");

  const syncHeardText = useCallback(() => {
    const parts = [
      ...completedHeardSegmentsRef.current,
      currentTakeHeardRef.current.trim(),
    ].filter((segment) => segment.length > 0);
    setHeardText(parts.join(" "));
  }, []);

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
          : mapTajweedErrorToArabic(new Error("Missing QURANLAB_KEY_WEB")),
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

  const startListeningTake = useCallback(
    async (
      currentSlice: TasmeeReferenceSlice,
      config: TasmeeStartConfig,
    ): Promise<void> => {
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

      let resolveLifecycle!: () => void;
      takeLifecyclePromiseRef.current = new Promise<void>((resolve) => {
        resolveLifecycle = resolve;
      });
      let shouldAutoStop = false;

      try {
        const model = await getTajweedModel();
        const contextName = model.defaultContext;
        setCalibrationSummary(
          inspectCalibrationContext(model.calibration, contextName),
        );
        const tracker =
          trackerRef.current ??
          new TasmeeStreamTracker(currentSlice, {
            holdOnMistake: config.holdOnMistake,
          });
        tracker.beginTake(
          sessionStartedAtRef.current > 0
            ? Date.now() - sessionStartedAtRef.current
            : 0,
        );
        trackerRef.current = tracker;

        const requestedHeads = [
          "log_probs",
          "inter1_log_probs",
          "timing_log_probs",
          ...(config.detectTajweed ? ["attr_qalqalah"] : []),
        ];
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
        setIsPaused(false);

        for await (const chunk of take.chunks) {
          if (abortTakeRef.current) {
            break;
          }
          if (chunk.speech || chunk.decoded.tokens.length > 0) {
            hasSpeechInTakeRef.current = true;
          }
          setSpeechDetected(Boolean(chunk.speech));
          const snap = tracker.pushChunk(chunk);
          setCursorSnapshot(snap);

          if (
            snap.lastEvent &&
            snap.lastEvent.seq > lastHandledEventSeqRef.current
          ) {
            const ev = snap.lastEvent;
            lastHandledEventSeqRef.current = ev.seq;
            if (config.soundEnabled) {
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
          }

          const formattedLine = formatLastHeardLine(
            uthmanicWordsRef.current,
            snap.revealedWordKeys,
            snap.trailingHeardPhonemes,
            9,
          );
          if (formattedLine.length > 0) {
            setHeardText(formattedLine);
          }

          if (snap.isComplete) {
            setIsListening(false);
            setSpeechDetected(false);
            setIsProcessing(true);
            setProcessingStage("finishing_audio");
            if (!finishPromiseRef.current) {
              finishPromiseRef.current = take.finish();
            }
            break;
          }
        }

        if (abortTakeRef.current) {
          return;
        }

        const finishPromise =
          finishPromiseRef.current ?? take.finish();
        finishPromiseRef.current = finishPromise;
        const heads = await finishPromise;
        finishPromiseRef.current = null;

        const finishedText = currentTakeHeardRef.current.trim();
        if (finishedText.length > 0) {
          completedHeardSegmentsRef.current.push(finishedText);
          currentTakeHeardRef.current = "";
          syncHeardText();
        }
        sdkSessionRef.current = null;
        setIsListening(false);
        setSpeechDetected(false);

        const { startWordIndex, endWordIndex } = tracker.getTakeWordRange();
        const evalSlice =
          endWordIndex > startWordIndex
            ? sliceReferenceByWordRange(currentSlice, startWordIndex, endWordIndex)
            : null;

        if (evalSlice && evalSlice.words.length > 0) {
          const optInChecks: string[] = [];
          if (config.includeUnverifiedChecks) {
            optInChecks.push(...ALL_SITE_ERROR_CLASSES);
          }
          if (config.detectTajweed) {
            optInChecks.push("qalqalah");
          }

          setProcessingStage("evaluating_tajweed");
          const evaluation = evaluateTakeWithCalibration(
            heads,
            model.calibration,
            evalSlice,
            {
              contextName,
              preset: config.sensitivity,
              enabledOptInChecks: optInChecks,
            },
          );

          const newFlags = await Promise.all(
            evaluation.flags.map((f) =>
              persistCalibratedFlag(
                sessionRecordIdRef.current,
                f,
                config.startPage,
              ),
            ),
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
        setCursorSnapshot(finalSnap);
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
        if (canAutoContinue && !finalSnap.isComplete) {
          void startListeningTakeRef.current?.(currentSlice, config);
        } else if (canAutoContinue && finalSnap.isComplete) {
          shouldAutoStop = true;
        } else {
          setIsProcessing(false);
          setProcessingStage(null);
          setIsPaused(true);
        }
      } catch (error: unknown) {
        sdkSessionRef.current = null;
        isStartingRef.current = false;
        setIsStarting(false);
        setIsListening(false);
        setSpeechDetected(false);
        setIsProcessing(false);
        setProcessingStage(null);
        if (!abortTakeRef.current) {
          setSessionError(mapTajweedErrorToArabic(error));
          setIsPaused(true);
        }
      } finally {
        isStartingRef.current = false;
        finishPromiseRef.current = null;
        setIsStarting(false);
        resolveLifecycle();
        takeLifecyclePromiseRef.current = null;
        if (shouldAutoStop) {
          void stopSessionRef.current?.();
        }
      }
    },
    [syncHeardText],
  );

  useEffect(() => {
    startListeningTakeRef.current = startListeningTake;
  }, [startListeningTake]);

  const startSession = useCallback(
    async (config: TasmeeStartConfig) => {
      setSessionError(null);
      setProcessingStage(null);
      setSummary(null);
      setFlags([]);
      flagsRef.current = [];
      setInspectedFlagKey(null);
      completedHeardSegmentsRef.current = [];
      currentTakeHeardRef.current = "";
      setHeardText("");
      lastHandledEventSeqRef.current = 0;
      uthmanicWordsRef.current = new Map();
      ayahPageMapRef.current = new Map();
      lastFollowedPageRef.current = null;
      peeksCountRef.current = 0;

      try {
        const model = await getTajweedModel();
        setModelStatus("ready");
        if (!model.reference) {
          throw new Error(
            "مرجع الآيات غير متوفر في هذا الإصدار من نموذج TajweedFormer.",
          );
        }

        const loadedSlice = await loadTasmeeReferenceSlice(model.reference, {
          startSurah: config.startSurah,
          startAyah: config.startAyah,
          endSurah: config.endSurah,
          endAyah: config.endAyah,
        });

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

        const tracker = new TasmeeStreamTracker(loadedSlice, {
          holdOnMistake: config.holdOnMistake,
        });

        if (config.mode === "testing_sheikh") {
          for (let i = 0; i < Math.min(2, loadedSlice.words.length); i += 1) {
            tracker.revealCurrentWord();
          }
        }

        trackerRef.current = tracker;
        sessionStartedAtRef.current = Date.now();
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
          startPage: resolvedStartPage,
          endPage: resolvedEndPage,
        };

        setSlice(loadedSlice);
        setActiveConfig(resolvedConfig);
        setCursorSnapshot(tracker.snapshot());
        setIsActive(true);

        lastFollowedPageRef.current = resolvedStartPage;
        onJumpToAyah({
          surah: config.startSurah,
          ayah: config.startAyah,
          page: resolvedStartPage,
          wordNumber: 1,
        });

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
          });
          sessionRecordIdRef.current = rec.id;
        } else {
          sessionRecordIdRef.current = null;
        }

        void startListeningTake(loadedSlice, resolvedConfig);
      } catch (error: unknown) {
        setSessionError(mapTajweedErrorToArabic(error));
        setIsActive(false);
        setIsListening(false);
      }
    },
    [onJumpToAyah, startListeningTake],
  );

  // Automatically teleport when the active Tasmee word crosses onto a new page.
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
    recorderRef.current?.pause();
    const activeTake = sdkSessionRef.current;
    if (activeTake && hasSpeechInTakeRef.current && !isStartingRef.current) {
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
      try {
        await activeTake.cancel();
      } catch {
        // Ignore cancel errors on already closed sessions.
      }
    }
    const partialText = currentTakeHeardRef.current.trim();
    if (partialText.length > 0) {
      completedHeardSegmentsRef.current.push(partialText);
      currentTakeHeardRef.current = "";
      syncHeardText();
    }
    setIsStarting(false);
    setIsListening(false);
    setSpeechDetected(false);
    setIsPaused(true);

    const snap = trackerRef.current?.snapshot();
    if (isTauri() && sessionRecordIdRef.current !== null && snap) {
      updateTasmeeSessionProgress({
        sessionId: sessionRecordIdRef.current,
        lastWordKey: snap.activeWordKey,
        wordsRecited: snap.cursorWordIndex,
        status: "paused",
      }).catch(() => {});
    }
  }, [syncHeardText]);

  const resumeSession = useCallback(async () => {
    if (!slice || !activeConfig || isListening || isStartingRef.current) {
      return;
    }
    setSessionError(null);
    recorderRef.current?.resume();
    await startListeningTake(slice, activeConfig);
  }, [slice, activeConfig, isListening, startListeningTake]);

  const stopSession = useCallback(async () => {
    stopRequestedRef.current = true;
    setIsProcessing(true);
    setProcessingStage((prev) => prev ?? "preparing_summary");
    try {
      const activeTake = sdkSessionRef.current;
      if (activeTake && hasSpeechInTakeRef.current && !isStartingRef.current) {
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
          try {
            await activeTake.cancel();
          } catch {
            // Ignore cancel errors.
          }
        }
      }

      const nativeWav = isTauri() ? consumeLastNativeAudioWav() : null;
      const recordedAudio = nativeWav
        ? {
            bytes: nativeWav,
            mimeType: "audio/wav",
            blobUrl: URL.createObjectURL(
              new Blob([nativeWav.buffer as ArrayBuffer], { type: "audio/wav" }),
            ),
          }
        : await (recorderRef.current?.stop() ?? Promise.resolve(null));
      recorderRef.current = null;

      const snap = trackerRef.current?.snapshot();
      const wordTimings = snap?.wordTimings ?? {};
      const wordsRecited = snap?.cursorWordIndex ?? 0;
      const totalWords = slice?.words.length ?? 0;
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

      const summaryObj: TasmeeSessionSummary = {
        sessionId,
        wordsRecited,
        totalWords,
        mistakesCount: enrichedFlags.length,
        peeksCount: peeksCountRef.current,
        flags: enrichedFlags,
        ayahs: buildSummaryAyahs(
          slice,
          uthmanicWordsRef.current,
          ayahPageMapRef.current,
          snap?.wordStatuses ?? {},
          wordTimings,
        ),
        audioUrl: recordedAudio?.blobUrl ?? null,
        audioMimeType: recordedAudio?.mimeType ?? null,
      };

      if (isTauri() && sessionId !== null) {
        setProcessingStage("preparing_summary");
        try {
          await Promise.all([
            finishTasmeeSession(
              sessionId,
              wordsRecited,
              snap?.activeWordKey ?? null,
            ),
            saveTasmeeSessionReview(
              sessionId,
              JSON.stringify({ ...summaryObj, audioUrl: null }),
            ),
          ]);
        } catch {
          // Ignore persistence errors during teardown.
        }
        if (recordedAudio) {
          void saveTasmeeAudio(
            sessionId,
            bytesToBase64(recordedAudio.bytes),
            recordedAudio.mimeType,
          ).catch(() => {});
        }
      }

      setSummary((prev) => {
        if (prev?.audioUrl?.startsWith("blob:")) {
          URL.revokeObjectURL(prev.audioUrl);
        }
        return summaryObj;
      });

      setIsStarting(false);
      setIsListening(false);
      setSpeechDetected(false);
      setIsPaused(false);
      setIsActive(false);
      setTempUnmaskedAyahKey(null);
      setInspectedFlagKey(null);
      sessionRecordIdRef.current = null;
      completedHeardSegmentsRef.current = [];
      currentTakeHeardRef.current = "";
      setHeardText("");
      trackerRef.current = null;

      void refreshHistory();
    } finally {
      setIsProcessing(false);
      setProcessingStage(null);
    }
  }, [refreshHistory, slice]);

  useEffect(() => {
    stopSessionRef.current = stopSession;
  }, [stopSession]);

  const peekNextWord = useCallback(() => {
    const tracker = trackerRef.current;
    if (!tracker || !slice) {
      return;
    }
    const before = tracker.snapshot();
    const word = slice.words[before.cursorWordIndex];
    if (!word) {
      return;
    }
    const after = tracker.revealCurrentWord();
    setCursorSnapshot(after);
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
  }, [activeConfig?.startPage, slice]);

  const peekNextAyahFirstWord = useCallback(() => {
    const tracker = trackerRef.current;
    if (!tracker || !slice) {
      return;
    }
    const snap = tracker.snapshot();
    const current = slice.words[snap.cursorWordIndex];
    if (!current) {
      return;
    }
    const nextAyahWord = slice.words.find(
      (w, idx) =>
        idx > snap.cursorWordIndex &&
        (w.surah !== current.surah || w.ayah !== current.ayah),
    );
    const target = nextAyahWord ?? current;
    peeksCountRef.current += 1;

    setCursorSnapshot((prev) => {
      if (!prev) return prev;
      const nextSet = new Set(prev.revealedWordKeys);
      nextSet.add(target.wordKey);
      return {
        ...prev,
        revealedWordKeys: Array.from(nextSet),
      };
    });

    if (isTauri() && sessionRecordIdRef.current !== null) {
      recordTasmeeEvent({
        sessionId: sessionRecordIdRef.current,
        wordKey: target.wordKey,
        surah: target.surah,
        ayah: target.ayah,
        wordIndex: target.wordNumber,
        pageNumber: activeConfig?.startPage ?? null,
        eventType: "peek_ayah",
        severity: "info",
      }).catch(() => {});
    }
  }, [activeConfig?.startPage, slice]);

  const setTempUnmaskActiveAyah = useCallback(
    (enabled: boolean) => {
      if (!enabled || !slice || !cursorSnapshot) {
        setTempUnmaskedAyahKey(null);
        return;
      }
      const word = slice.words[cursorSnapshot.cursorWordIndex];
      setTempUnmaskedAyahKey(word ? `${word.surah}:${word.ayah}` : null);
    },
    [cursorSnapshot, slice],
  );

  const dismissFlag = useCallback(
    async (wordKey: string, ruleClass?: string) => {
      const matchesTarget = (f: TasmeeFlagItem) =>
        f.wordKey === wordKey &&
        (ruleClass === undefined || f.ruleClass === ruleClass);

      const targets = flags.filter(matchesTarget);
      const remainingForWord = flags.filter(
        (f) => f.wordKey === wordKey && !matchesTarget(f),
      );

      setFlags((prev) => prev.filter((f) => !matchesTarget(f)));
      setSummary((prev) => {
        if (!prev) return null;
        const nextFlags = prev.flags.filter((f) => !matchesTarget(f));
        return {
          ...prev,
          flags: nextFlags,
          mistakesCount: nextFlags.length,
        };
      });
      if (inspectedFlagKey === wordKey && remainingForWord.length === 0) {
        setInspectedFlagKey(null);
      }

      for (const target of targets) {
        if (isTauri() && target.eventId !== null) {
          try {
            await dismissTasmeeMistake(target.eventId);
          } catch {
            // Ignore dismissal sync errors.
          }
        }
      }
      if (isTauri() && targets.some((t) => t.eventId !== null)) {
        void refreshHistory();
      }
    },
    [flags, inspectedFlagKey, refreshHistory],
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
      if (event.ctrlKey || event.metaKey || event.altKey || isEditable(event.target)) {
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
    if (!isActive || !slice || !activeConfig) {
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
      activeWordKey: cursorSnapshot?.activeWordKey ?? null,
      pendingWarningWordKey: cursorSnapshot?.pendingWarningWordKey ?? null,
      tempUnmaskedAyahKey,
      flaggedWords: flagMap,
    };
  }, [isActive, slice, activeConfig, cursorSnapshot, flags, tempUnmaskedAyahKey]);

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
        sessionId: review.session.id,
        wordsRecited: review.session.wordsRecited,
        totalWords: review.session.wordsRecited,
        mistakesCount: review.session.mistakesCount,
        peeksCount: review.session.peeksCount,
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

      const finalSummary: TasmeeSessionSummary = {
        ...baseSummary,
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
    enableUnverifiedChecksNow,
    dismissFlag,
    canvasOverlay,
  };
}

async function persistCalibratedFlag(
  sessionId: number | null,
  flag: CalibratedFlag,
  pageNumber: number | null,
): Promise<TasmeeFlagItem> {
  let eventId: number | null = null;
  if (isTauri() && sessionId !== null) {
    try {
      const eventType =
        flag.kind === "qalqalah"
          ? "tajweed"
          : flag.ruleClass === "vowel_sub" ||
              flag.ruleClass === "vowel_del" ||
              flag.ruleClass === "vowel_ins" ||
              flag.ruleClass === "short_to_long" ||
              flag.ruleClass === "long_to_short"
            ? "tashkeel"
            : "wrong_word";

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
        confidence: flag.score,
      });
      eventId = recorded.id;
    } catch {
      eventId = null;
    }
  }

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
    siteConsonantOffset: flag.siteConsonantOffset,
  };
}

function buildSummaryAyahs(
  slice: TasmeeReferenceSlice | null,
  uthmanicWords: ReadonlyMap<string, string>,
  ayahPages: ReadonlyMap<string, number>,
  wordStatuses: Readonly<Record<string, LiveWordStatus>>,
  wordTimings: Readonly<Record<string, WordTimingSpan>>,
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
    (entry.words as TasmeeSummaryAyah["words"][number][]).push({
      wordKey: word.wordKey,
      wordNumber: word.wordNumber,
      textUthmani: uthmanicWords.get(word.wordKey) ?? "",
      expectedTokenIds: word.tokenIds,
      status: wordStatuses[word.wordKey] ?? "unrecited",
      startMs: timing?.startMs,
      endMs: timing?.endMs,
    });
  }
  return Array.from(byAyah.values());
}

function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK_SIZE = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const chunk = bytes.subarray(i, i + CHUNK_SIZE);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}
