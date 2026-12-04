import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import type { TajweedSession } from "@quran-lab/tajweedformer";
import type { AyahTeleportTarget } from "@/components/search/HizbRubuTab";
import { SURAHS } from "@/data/quran-metadata";
import type {
  TasmeeMaskStyle,
  TasmeeMode,
  TasmeeRangeType,
  TasmeeSensitivity,
  TasmeeSessionRecord,
  WeakSpotRecord,
} from "@/lib/ipc";
import { getAyahTexts } from "@/lib/quran-search";
import {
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
  TasmeeStreamTracker,
  type CalibrationContextSummary,
  type CalibrationStatus,
  type LiveWordStatus,
  type StreamCursorSnapshot,
  type WordTimingSpan,
} from "@/lib/tasmee-feedback";
import { playTasmeeErrorBuzz } from "@/lib/tasmee-audio";
import { formatLastHeardLine } from "@/lib/tasmee-phoneme-arabic";
import {
  loadTasmeeReferenceSlice,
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
  readonly rangeWords: readonly TasmeeReferenceSlice["words"][number][];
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

const EMPTY_SESSIONS: TasmeeSessionRecord[] = [];
const EMPTY_WEAK_SPOTS: WeakSpotRecord[] = [];

export function useTasmeeSession(
  onJumpToAyah: (target: AyahTeleportTarget) => void,
) {
  const [modelStatus, setModelStatus] = useState<ModelStatus>("idle");
  const [downloadProgress, setDownloadProgress] =
    useState<TajweedDownloadProgress | null>(null);
  const [storageSummary, setStorageSummary] =
    useState<TajweedStorageSummary | null>(null);
  const [modelError, setModelError] = useState<TajweedUserError | null>(null);

  const [isActive, setIsActive] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingStage, setProcessingStage] =
    useState<TasmeeProcessingStage | null>(null);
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
  const [summary, setSummary] = useState<TasmeeSessionSummary | null>(null);
  const [sessionError, setSessionError] = useState<TajweedUserError | null>(
    null,
  );

  const sdkSessionRef = useRef<TajweedSession | null>(null);
  const trackerRef = useRef<TasmeeStreamTracker | null>(null);
  const flagsRef = useRef<TasmeeFlagItem[]>([]);
  const peeksCountRef = useRef<number>(0);
  const abortTakeRef = useRef<boolean>(false);
  const isStartingRef = useRef<boolean>(false);
  const sessionStartedAtRef = useRef<number>(0);
  const uthmanicWordsRef = useRef<Map<string, string>>(new Map());
  const ayahPageMapRef = useRef<Map<string, number>>(new Map());
  const lastFollowedPageRef = useRef<number | null>(null);
  const lastHandledEventSeqRef = useRef<number>(0);
  const sliceRef = useRef<TasmeeReferenceSlice | null>(null);
  const stopSessionRef = useRef<(() => Promise<void>) | null>(null);

  const refreshHistory = useCallback(async () => {}, []);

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

  const finalizeSummary = useCallback((currentSlice: TasmeeReferenceSlice | null) => {
    const snap = trackerRef.current?.snapshot();
    const wordTimings = snap?.wordTimings ?? {};
    const wordsRecited = snap?.cursorWordIndex ?? 0;
    const totalWords = currentSlice?.words.length ?? 0;

    const summaryObj: TasmeeSessionSummary = {
      sessionId: null,
      wordsRecited,
      totalWords,
      mistakesCount: flagsRef.current.length,
      peeksCount: peeksCountRef.current,
      flags: flagsRef.current,
      ayahs: buildSummaryAyahs(
        currentSlice,
        uthmanicWordsRef.current,
        ayahPageMapRef.current,
        snap?.wordStatuses ?? {},
        wordTimings,
      ),
      audioUrl: null,
      audioMimeType: null,
    };

    setSummary(summaryObj);
    setIsStarting(false);
    setIsListening(false);
    setSpeechDetected(false);
    setIsProcessing(false);
    setProcessingStage(null);
    setIsPaused(false);
    setIsActive(false);
    setTempUnmaskedAyahKey(null);
    setInspectedFlagKey(null);
    setHeardText("");
    trackerRef.current = null;
    sliceRef.current = null;
  }, []);

  const startListeningTake = useCallback(
    async (currentSlice: TasmeeReferenceSlice, config: TasmeeStartConfig) => {
      if (isStartingRef.current || sdkSessionRef.current) {
        return;
      }

      isStartingRef.current = true;
      abortTakeRef.current = false;
      setIsStarting(true);
      setIsPaused(false);
      setSpeechDetected(false);
      setSessionError(null);

      try {
        const model = await getTajweedModel();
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

        const take = await model.listen({
          context: model.defaultContext,
          heads: [],
        });

        if (abortTakeRef.current) {
          await take.cancel().catch(() => {});
          return;
        }

        sdkSessionRef.current = take;
        isStartingRef.current = false;
        setIsStarting(false);
        setIsListening(true);

        for await (const chunk of take.chunks) {
          if (abortTakeRef.current) {
            break;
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

            if (
              ev.kind === "warning" ||
              ev.kind === "wrong_retry" ||
              ev.kind === "wrong_skip"
            ) {
              if (config.soundEnabled) {
                playTasmeeErrorBuzz();
              }

              const parts = ev.wordKey.split(":").map(Number);
              if (parts.length === 3) {
                const liveFlag: TasmeeFlagItem = {
                  eventId: null,
                  wordKey: ev.wordKey,
                  surah: parts[0],
                  ayah: parts[1],
                  wordNumber: parts[2],
                  ruleClass: ev.ruleClass ?? "word",
                  severity: ev.kind === "warning" ? "amber" : "red",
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
            setProcessingStage("preparing_summary");
            break;
          }
        }

        if (abortTakeRef.current) {
          return;
        }

        sdkSessionRef.current = null;
        await take.cancel().catch(() => {});

        const finalSnap = tracker.snapshot();
        setCursorSnapshot(finalSnap);

        if (finalSnap.isComplete) {
          await stopSessionRef.current?.();
        } else {
          setIsListening(false);
          setSpeechDetected(false);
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
          setSessionError(mapTajweedErrorToArabic(error));
          setIsPaused(true);
        }
      } finally {
        isStartingRef.current = false;
        setIsStarting(false);
      }
    },
    [],
  );

  const startSession = useCallback(
    async (config: TasmeeStartConfig) => {
      setSessionError(null);
      setSummary(null);
      setFlags([]);
      flagsRef.current = [];
      setInspectedFlagKey(null);
      setHeardText("");
      setProcessingStage(null);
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
        sliceRef.current = loadedSlice;
        sessionStartedAtRef.current = Date.now();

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

        void startListeningTake(loadedSlice, resolvedConfig);
      } catch (error: unknown) {
        setSessionError(mapTajweedErrorToArabic(error));
        setIsActive(false);
        setIsListening(false);
      }
    },
    [onJumpToAyah, startListeningTake],
  );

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
    abortTakeRef.current = true;
    isStartingRef.current = false;
    const activeTake = sdkSessionRef.current;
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
  }, []);

  const resumeSession = useCallback(async () => {
    if (!slice || !activeConfig || isListening || isStartingRef.current) {
      return;
    }
    setSessionError(null);
    await startListeningTake(slice, activeConfig);
  }, [slice, activeConfig, isListening, startListeningTake]);

  const stopSession = useCallback(async () => {
    abortTakeRef.current = true;
    isStartingRef.current = false;
    const activeTake = sdkSessionRef.current;
    sdkSessionRef.current = null;
    if (activeTake) {
      await activeTake.cancel().catch(() => {});
    }
    finalizeSummary(sliceRef.current ?? slice);
  }, [finalizeSummary, slice]);

  useEffect(() => {
    stopSessionRef.current = stopSession;
  }, [stopSession]);

  const peekNextWord = useCallback(() => {
    const tracker = trackerRef.current;
    if (!tracker || !slice) {
      return;
    }
    const before = tracker.snapshot();
    if (!slice.words[before.cursorWordIndex]) {
      return;
    }
    const after = tracker.revealCurrentWord();
    setCursorSnapshot(after);
    peeksCountRef.current += 1;
  }, [slice]);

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
    const nextAyahWord = slice.words
      .slice(snap.cursorWordIndex)
      .find((w) => w.surah !== current.surah || w.ayah !== current.ayah);
    if (!nextAyahWord) {
      return;
    }
    const after = tracker.revealCurrentWord();
    setCursorSnapshot(after);
    peeksCountRef.current += 1;
  }, [slice]);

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
      setFlags((prev) => {
        const next = prev.filter((item) =>
          ruleClass
            ? !(item.wordKey === wordKey && item.ruleClass === ruleClass)
            : item.wordKey !== wordKey,
        );
        flagsRef.current = next;
        return next;
      });
    },
    [],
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

  const enableUnverifiedChecksNow = useCallback(() => {}, []);

  const dismissSummary = useCallback(() => {
    setSummary(null);
  }, []);

  const openSavedSessionReview = useCallback(async (_sessionId: number) => {
    void _sessionId;
  }, []);

  const clearAllSavedSessions = useCallback(async () => {}, []);

  useEffect(() => {
    queueMicrotask(() => {
      if (isTauri()) {
        void checkModelStatus();
      }
    });
  }, [checkModelStatus]);

  return {
    modelStatus,
    downloadProgress,
    storageSummary,
    modelError,
    calibrationSummary: null as CalibrationContextSummary | null,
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
    recentSessions: EMPTY_SESSIONS,
    weakSpots: EMPTY_WEAK_SPOTS,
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
