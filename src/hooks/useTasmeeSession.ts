import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import type {
  TajweedHeads,
  TajweedSession,
} from "@quran-lab/tajweedformer";
import type { AyahTeleportTarget } from "@/components/search/HizbRubuTab";
import { SURAHS } from "@/data/quran-metadata";
import {
  cancelTasmeeSession,
  completeTasmeeAyahReviews,
  nativeTajweedCancelSession,
  createTasmeeSession,
  dismissTasmeeMistake,
  finishTasmeeSession,
  recordTasmeeEvent,
  saveTasmeeAudio,
  saveTasmeeSessionReview,
  updateTasmeeSessionProgress,
} from "@/lib/ipc";
import { getAyahTexts } from "@/lib/quran-search";
import {
  consumeLastNativeAudioWav,
  getTajweedModel,
  isNativeTajweedBackend,
  listenNativeTasmeeSessionEnded,
  mapTajweedErrorToArabic,
  type NativeTasmeeSessionEndedPayload,
  type TajweedUserError,
} from "@/lib/tajweedformer";
import { buildTasmeeCaptureConstraints } from "@/lib/tasmee-audio-pipeline";
import { isMicActivityStalled } from "@/lib/tasmee-mic-activity";
import { isNativeSessionFailure } from "@/lib/tasmee-session-recovery";
import { collectCleanlyReviewedAyahs } from "@/lib/tasmee-review-schedule";
import {
  extractStreamPhonemes,
  inspectCalibrationContext,
  resolveAppOptInChecks,
  resolveRequestedHeads,
  type LiveWordStatus,
  type TakeHeadDiagnostics,
  type WordPhonemeSpan,
  type WordTimingSpan,
  type StreamCursorSnapshot,
} from "@/lib/tasmee-feedback";
import type { SpeakingRateSnapshot } from "@/lib/tasmee-speaking-rate";
import { TasmeeVoiceRecorder } from "@/lib/tasmee-recorder";
import {
  playTasmeeErrorBuzz,
  playTasmeeWarningTone,
  primeTasmeeAudio,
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
  filterFreeRecitationOpening,
  sliceChunkByPhonemeOffset,
  sliceSettledPhonemes,
} from "@/lib/tasmee-opening-filter";
import {
  filterPostTakeFlagsWithHafsRules,
} from "@/lib/tasmee-hafs-rules";
import {
  TasmeeVadGate,
} from "@/lib/tasmee-vad";
import type { TasmeeRetestMistakesPayload } from "@/components/tasmee/TasmeeReviewSidebar";
import { loadSavedTasmeeSessionSummary } from "./tasmee/saved-session-review";
import {
  EMPTY_SLICE,
  buildSummaryAyahs,
  buildTasmeeFlagItem,
  bytesToBase64Async,
  evaluateTakeOffThread,
  nativeEndedNoticeAr,
  persistCalibratedFlag,
  tasmeeEventTypeForFlag,
  trimSummaryAyahsToRecited,
} from "./tasmee/tasmee-helpers";
import type {
  TasmeeCanvasOverlay,
  TasmeeFlagItem,
  TasmeeProcessingStage,
  TasmeeSessionSummary,
  TasmeeStartConfig,
  TasmeeSummaryAyah,
} from "./tasmee/tasmee-types";
import { useTasmeeHistory } from "./tasmee/useTasmeeHistory";
import { useTasmeeKeyboardShortcuts } from "./tasmee/useTasmeeKeyboardShortcuts";
import { useTasmeeModel } from "./tasmee/useTasmeeModel";

export { getRuleLabelAr } from "./tasmee/tasmee-types";
export { trimSummaryAyahsToRecited } from "./tasmee/tasmee-helpers";
export type {
  ModelStatus,
  TasmeeCanvasOverlay,
  TasmeeFlagItem,
  TasmeeProcessingStage,
  TasmeeSessionSummary,
  TasmeeStartConfig,
  TasmeeSummaryAyah,
} from "./tasmee/tasmee-types";

const PAUSE_EVAL_SILENCE_MS = 1500;
const PAUSE_EVAL_MARGIN_MS = 160;

function toRelativeSnrWindows<T extends { readonly startMs: number; readonly endMs: number }>(
  windows: readonly T[] | undefined,
  offsetMs: number,
): T[] | undefined {
  if (!windows || windows.length === 0) {
    return undefined;
  }
  if (offsetMs <= 0) {
    return [...windows];
  }
  const shifted: T[] = [];
  for (const w of windows) {
    const endMs = w.endMs - offsetMs;
    if (endMs <= 0) continue;
    shifted.push({
      ...w,
      startMs: Math.max(0, w.startMs - offsetMs),
      endMs,
    });
  }
  return shifted.length > 0 ? shifted : undefined;
}

interface BufferedChunkHeads {
  readonly startMs: number;
  readonly endMs: number;
  readonly heads: TajweedHeads;
}

function sliceJoinedChunkHeads(
  chunks: readonly BufferedChunkHeads[],
  windowStartMs: number,
  windowEndMs: number,
  marginMs = PAUSE_EVAL_MARGIN_MS,
): TajweedHeads | null {
  const start = Math.max(0, windowStartMs - marginMs);
  const end = Math.max(start, windowEndMs + marginMs);
  const overlapping = chunks.filter(
    (c) => c.endMs > start && c.startMs < end,
  );
  if (overlapping.length === 0) {
    return null;
  }
  const commonNames = overlapping[0].heads.names.filter((name) =>
    overlapping.every((c) => c.heads.get(name) !== null),
  );
  if (commonNames.length === 0) {
    return null;
  }

  type RawHead = NonNullable<ReturnType<TajweedHeads["get"]>>;
  const joined = new Map<string, RawHead>();
  for (const name of commonNames) {
    const first = overlapping[0].heads.get(name);
    if (!first) continue;
    const parts: Float32Array[] = [];
    let totalFrames = 0;
    for (const chunk of overlapping) {
      const h = chunk.heads.get(name);
      if (!h || h.frames <= 0) continue;
      const frameMs = h.frameMs > 0 ? h.frameMs : 40;
      const classes = h.classes > 0 ? h.classes : Math.round(h.values.length / h.frames);
      const fromFrame = Math.max(
        0,
        Math.floor((start - chunk.startMs) / frameMs),
      );
      const toFrame = Math.min(
        h.frames,
        Math.ceil((end - chunk.startMs) / frameMs),
      );
      if (toFrame <= fromFrame) continue;
      parts.push(h.values.subarray(fromFrame * classes, toFrame * classes));
      totalFrames += toFrame - fromFrame;
    }
    if (totalFrames <= 0) continue;
    const totalLen = parts.reduce((acc, p) => acc + p.length, 0);
    const merged = new Float32Array(totalLen);
    let offset = 0;
    for (const p of parts) {
      merged.set(p, offset);
      offset += p.length;
    }
    joined.set(name, {
      ...first,
      frames: totalFrames,
      values: merged,
    });
  }

  if (joined.size === 0 || !joined.has("log_probs")) {
    return null;
  }

  return {
    names: [...joined.keys()],
    get(name: string) {
      return joined.get(name) ?? null;
    },
    greedy() {
      return [];
    },
    decoded() {
      return overlapping[0].heads.decoded();
    },
  } as TajweedHeads;
}

export function useTasmeeSession(
  onJumpToAyah: (target: AyahTeleportTarget) => void,
) {
  const {
    modelStatus,
    downloadProgress,
    storageSummary,
    modelError,
    calibrationSummary,
    setModelStatus,
    setCalibrationSummary,
    checkModelStatus,
    downloadModel,
    clearCachedModel,
  } = useTasmeeModel();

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
  const [uncertainWordKeys, setUncertainWordKeys] =
    useState<ReadonlySet<string>>(() => new Set());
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
  const { recentSessions, weakSpots, refreshHistory, clearAllSavedSessions } =
    useTasmeeHistory();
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
  const modelVersionRef = useRef<string | null>(null);
  const silenceTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastAudioActivityAtRef = useRef<number>(0);
  const lastChunkAtRef = useRef<number>(0);
  const lastSnrDbRef = useRef<number | null>(null);
  const isLowSnrRef = useRef<boolean>(false);
  const vadGateRef = useRef<TasmeeVadGate | null>(null);
  const soundEnabledRef = useRef<boolean>(true);
  const lastSpeechDetectedRef = useRef<boolean>(false);
  const flagsRef = useRef<TasmeeFlagItem[]>([]);
  const takeAudioOffsetMsRef = useRef<number>(0);
  const unevaluatedAyahKeysRef = useRef<Set<string>>(new Set());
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
  const sessionGenerationRef = useRef<number>(0);
  const isStartingRef = useRef<boolean>(false);
  const isActiveRef = useRef(false);
  const startInFlightRef = useRef(false);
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
        liveStatuses[rec.wordKey] =
          rec.status === "peeked" ? "peeked" : "located";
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
              kind: ev.kind,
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
      const nextUncertain = new Set<string>();
      for (const rec of snap.words) {
        if (rec.isUncertain) {
          nextUncertain.add(rec.wordKey);
        }
      }
      setUncertainWordKeys(nextUncertain);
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

      const takeGeneration = ++sessionGenerationRef.current;
      isExtendingSliceRef.current = false;
      const isStaleTake = () =>
        abortTakeRef.current ||
        takeGeneration !== sessionGenerationRef.current;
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
        if (isStaleTake()) {
          return;
        }
        modelVersionRef.current = model.version;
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
          });
          defensiveTrackerRef.current = tracker;
          stateMachineRef.current = tracker.getStateMachine();
        }
        tracker.beginTake(takeAudioOffsetMsRef.current);
        let openingSkipOffset = 0;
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
        if (isStaleTake()) {
          return;
        }
        const take = await model.listen({
          context: contextName,
          heads: requestedHeads,
        });

        if (isStaleTake()) {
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
            if (isStaleTake()) {
              return;
            }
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
            if (isStaleTake()) {
              return;
            }
            await populateMapsForSlice(nextSlice);
            if (isStaleTake()) {
              return;
            }
            const activeTracker = defensiveTrackerRef.current;
            if (activeTracker) {
              activeTracker.appendSlice(nextSlice);
              const mergedSlice = activeTracker.getSlice();
              currentSlice = mergedSlice;
              sliceRef.current = mergedSlice;
              setSlice(mergedSlice);
            }
          } catch {
            // Keep the existing slice; extension retries on a later chunk.
          } finally {
            if (takeGeneration === sessionGenerationRef.current) {
              isExtendingSliceRef.current = false;
            }
          }
        };

        const takeChunkHeads: BufferedChunkHeads[] = [];
        const pauseEvaluatedSegmentKeys = new Set<string>();
        let isPauseEvaluating = false;
        const takeBaseOffsetMs = takeAudioOffsetMsRef.current;

        const runPauseEvaluation = async (): Promise<void> => {
          const activeTracker = tracker;
          if (!activeTracker || isPauseEvaluating || isStaleTake() || !model.calibration) {
            return;
          }
          const segments = activeTracker.getTakeSegments();
          const pendingSegments = segments.filter((seg) => {
            if (seg.endWordIndex <= seg.startWordIndex) return false;
            const key = `${seg.startWordIndex}:${seg.endWordIndex}:${Math.round(seg.endMs)}`;
            return !pauseEvaluatedSegmentKeys.has(key);
          });
          if (pendingSegments.length === 0) {
            return;
          }

          isPauseEvaluating = true;
          try {
            const optInChecks = resolveAppOptInChecks({
              includeUnverifiedChecks: config.includeUnverifiedChecks,
              detectTajweed: config.detectTajweed,
              checkMadd: config.checkMadd,
            });
            const sm = activeTracker.getStateMachine();
            const rawWordTimings = activeTracker.snapshot().wordTimings;
            const snrWindows = vadGateRef.current?.exportSnrWindows();
            const allReEvaluatedWordKeys = new Set<string>();
            const allActiveNewKeys = new Set<string>();
            const allNewFlags: TasmeeFlagItem[] = [];
            let hasSureRed = false;
            let hasSureWarning = false;

            for (const seg of pendingSegments) {
              const segKey = `${seg.startWordIndex}:${seg.endWordIndex}:${Math.round(seg.endMs)}`;
              const segStartRel = Math.max(0, seg.startMs - takeBaseOffsetMs);
              const segEndRel = Math.max(segStartRel, seg.endMs - takeBaseOffsetMs);
              const windowHeads = sliceJoinedChunkHeads(
                takeChunkHeads,
                segStartRel,
                segEndRel,
              );
              if (!windowHeads) {
                continue;
              }
              const segSlice = sliceReferenceByWordRange(
                currentSlice,
                seg.startWordIndex,
                seg.endWordIndex,
              );
              if (segSlice.words.length === 0) {
                pauseEvaluatedSegmentKeys.add(segKey);
                continue;
              }
              const windowBaseMs = Math.max(0, segStartRel - PAUSE_EVAL_MARGIN_MS);
              const windowAbsoluteOffsetMs = takeBaseOffsetMs + windowBaseMs;
              const relativeWordTimings: Record<string, WordTimingSpan> = {};
              for (const [wk, span] of Object.entries(rawWordTimings)) {
                relativeWordTimings[wk] = {
                  startMs: Math.max(0, span.startMs - windowAbsoluteOffsetMs),
                  endMs: Math.max(0, span.endMs - windowAbsoluteOffsetMs),
                  ...(span.cutStartMs !== undefined
                    ? { cutStartMs: Math.max(0, span.cutStartMs - windowAbsoluteOffsetMs) }
                    : {}),
                  ...(span.cutEndMs !== undefined
                    ? { cutEndMs: Math.max(0, span.cutEndMs - windowAbsoluteOffsetMs) }
                    : {}),
                };
              }
              const evaluation = await evaluateTakeOffThread(
                windowHeads,
                model.calibration,
                segSlice,
                {
                  contextName,
                  preset: config.sensitivity,
                  enabledOptInChecks: optInChecks,
                  snrWindows: toRelativeSnrWindows(snrWindows, windowAbsoluteOffsetMs),
                  wordTimings: relativeWordTimings,
                  includeEngineTrace: import.meta.env.DEV,
                },
              );
              if (isStaleTake()) {
                return;
              }
              pauseEvaluatedSegmentKeys.add(segKey);
              if (!evaluation.evaluated) {
                continue;
              }
              const shiftedFlags = evaluation.flags.map((f) => ({
                ...f,
                ...(f.startMs !== undefined
                  ? { startMs: f.startMs + windowAbsoluteOffsetMs }
                  : {}),
                ...(f.endMs !== undefined
                  ? { endMs: f.endMs + windowAbsoluteOffsetMs }
                  : {}),
              }));
              const hafsFilteredFlags = filterPostTakeFlagsWithHafsRules(
                shiftedFlags,
                segSlice,
                {
                  detectTajweed: config.detectTajweed,
                  exemptLetters: config.exemptLetters ?? [],
                },
              ).filter((f) => {
                const rec = sm.getWordRecord(f.wordKey);
                return !rec || (rec.status !== "skipped" && rec.status !== "hidden");
              });

              for (const word of segSlice.words) {
                const rec = sm.getWordRecord(word.wordKey);
                if (!rec || rec.status === "hidden" || rec.status === "skipped") continue;
                allReEvaluatedWordKeys.add(word.wordKey);

                const wordFlags = hafsFilteredFlags.filter((f) => f.wordKey === word.wordKey);
                const sure = wordFlags.filter((f) => !f.isUncertain);

                if (sure.length > 0) {
                  const worst = sure.find((f) => f.severity === "red") ?? sure[0];
                  if (worst.severity === "red") hasSureRed = true;
                  else hasSureWarning = true;
                  sm.markWord(word.wordKey, worst.severity === "red" ? "error" : "warning", {
                    ruleClass: worst.ruleClass,
                  });
                } else if (wordFlags.length > 0 || rec.isUncertain) {
                  sm.markWord(word.wordKey, rec.status, { isUncertain: true });
                } else {
                  sm.markWord(word.wordKey, "correct");
                }
              }

              for (const f of hafsFilteredFlags) {
                allActiveNewKeys.add(`${f.wordKey}::${f.ruleClass}`);
                allNewFlags.push(
                  buildTasmeeFlagItem(f, null, {
                    isUncertain: f.isUncertain,
                    snrDb: f.snrDb,
                    eventType: tasmeeEventTypeForFlag(f),
                    expectedText: uthmanicWordsRef.current.get(f.wordKey) ?? null,
                    predictedText:
                      f.ruleClass === "madd" && f.ruleDetails?.observedCount !== undefined
                        ? `المقدار المقاس: ${f.ruleDetails.observedCount} حركات؛ المقبول: ${(f.ruleDetails.expectedCounts ?? []).join(" أو ")}`
                        : f.ruleClass === "gemination" && f.ruleDetails?.heldProbability !== undefined
                          ? `مؤشر استمرار الشدة: ${Math.round(f.ruleDetails.heldProbability * 100)}٪`
                          : f.predictedUnits.length > 0
                            ? phonemeIdsToArabic(f.predictedUnits) || null
                            : null,
                  }),
                );
              }
            }

            if (allReEvaluatedWordKeys.size > 0) {
              applyDefensiveSnapshot(activeTracker.snapshot());
              setFlags((prev) => {
                const merged = new Map<string, TasmeeFlagItem>();
                for (const x of prev) {
                  const key = `${x.wordKey}::${x.ruleClass}`;
                  if (
                    !x.resolved &&
                    allReEvaluatedWordKeys.has(x.wordKey) &&
                    !allActiveNewKeys.has(key)
                  ) {
                    merged.set(key, { ...x, resolved: true });
                  } else {
                    merged.set(key, x);
                  }
                }
                for (const item of allNewFlags) {
                  merged.set(`${item.wordKey}::${item.ruleClass}`, item);
                }
                const next = Array.from(merged.values());
                flagsRef.current = next;
                return next;
              });
              if (soundEnabledRef.current && (hasSureRed || hasSureWarning)) {
                if (hasSureRed) {
                  playTasmeeErrorBuzz();
                } else {
                  playTasmeeWarningTone();
                }
              }
            }
          } finally {
            isPauseEvaluating = false;
          }
        };

        for await (const chunk of take.chunks) {
          if (isStaleTake()) {
            break;
          }
          lastChunkAtRef.current = Date.now();
          if (
            chunk.heads &&
            typeof chunk.heads.get === "function" &&
            Array.isArray(chunk.heads.names) &&
            typeof chunk.startMs === "number" &&
            typeof chunk.endMs === "number" &&
            chunk.endMs > chunk.startMs
          ) {
            takeChunkHeads.push({
              startMs: chunk.startMs,
              endMs: chunk.endMs,
              heads: chunk.heads,
            });
          }
          if (chunk.speech || chunk.decoded.tokens.length > 0) {
            hasSpeechInTakeRef.current = true;
            lastAudioActivityAtRef.current = Date.now();
          } else if (
            hasSpeechInTakeRef.current &&
            takeChunkHeads.length > 0 &&
            Date.now() - lastAudioActivityAtRef.current >= PAUSE_EVAL_SILENCE_MS
          ) {
            void runPauseEvaluation();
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
            const opening = filterFreeRecitationOpening(
              settled.phonemes,
              chunk.decoded.isFinal,
              ayahPrefixesRef.current,
            );
            if (opening.status === "wait") {
              continue;
            }
            let match: ReturnType<typeof matchUniqueStartingAyah>;
            if (opening.status === "lock_fatihah") {
              match = { status: "unique", surah: 1, ayah: 1 };
            } else {
              const filtered = sliceSettledPhonemes(
                settled.phonemes,
                settled.hasBoundaryAfter,
                opening.skipOffset,
              );
              match = matchUniqueStartingAyah(
                filtered.phonemes,
                filtered.hasBoundaryAfter,
                chunk.decoded.isFinal,
                ayahPrefixesRef.current,
                {
                  sensitivity: config.sensitivity,
                  detectTajweed: config.detectTajweed,
                  exemptLetters: config.exemptLetters ?? [],
                },
              );
            }
            if (match.status !== "unique" || !model.reference) {
              continue;
            }
            const lockedSkipOffset = opening.skipOffset;
            const initialSlice = await loadTasmeeReferenceSlice(
              model.reference,
              buildRollingRangeFromAyah(match.surah, match.ayah, 40),
            );
            if (isStaleTake()) {
              break;
            }
            await populateMapsForSlice(initialSlice);
            if (isStaleTake()) {
              break;
            }
            const nextTracker = new TasmeeDefensiveTracker(initialSlice, {
              holdOnMistake: config.holdOnMistake,
              sensitivity: config.sensitivity,
              detectTajweed: config.detectTajweed,
              exemptLetters: [...(config.exemptLetters ?? [])],
              autoNudgeOnSilenceMs: config.autoHintOnSilence ? 3000 : 0,
              autoPeekOnSilenceMs: config.autoHintOnSilence ? 5000 : 0,
              freeRecitation: false,
              accuracyWeights: getAccuracyWeightsForMode(config.mode),
            });
            nextTracker.beginTake(takeAudioOffsetMsRef.current);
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
            openingSkipOffset = lockedSkipOffset;
          }

          const trackedChunk =
            openingSkipOffset > 0
              ? sliceChunkByPhonemeOffset(chunk, openingSkipOffset)
              : chunk;
          const snap = tracker.pushChunk(trackedChunk);
          applyDefensiveSnapshot(snap);

          if (
            snap.lastEvent &&
            snap.lastEvent.seq > lastHandledEventSeqRef.current
          ) {
            if (
              snap.lastEvent.kind === "lookahead_skip" &&
              soundEnabledRef.current &&
              snap.lastEvent.skippedWordKeys?.some(
                (key) => tracker?.getStateMachine().getWordRecord(key)?.status === "skipped",
              )
            ) {
              playTasmeeWarningTone();
            }
            // Streaming recognition is used only for position and timing.
            // Pronunciation feedback is calculated once, after finish().
            lastHandledEventSeqRef.current = snap.lastEvent.seq;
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

        if (isStaleTake()) {
          return;
        }

        const finishPromise = finishPromiseRef.current ?? take.finish();
        finishPromiseRef.current = finishPromise;
        const heads = await finishPromise;
        finishPromiseRef.current = null;
        sdkSessionRef.current = null;
        if (isStaleTake()) {
          return;
        }
        const ended = nativeEndedRef.current as NativeTasmeeSessionEndedPayload | null;
        if (isNativeSessionFailure(ended)) {
          throw new Error(JSON.stringify({
            code: ended?.code ?? "session_error",
            message: ended?.message ?? "Native recitation session ended with an error",
            fix: ended?.fix ?? null,
            docs: ended?.docs ?? null,
            needs: ended?.needs ?? null,
          }));
        }
        setIsListening(false);
        setSpeechDetected(false);

        const takeOffsetMs = takeAudioOffsetMsRef.current;
        const durationHead =
          heads.get("timing_log_probs") ?? heads.get("log_probs");
        const takeDurationMs =
          durationHead && durationHead.frames > 0
            ? durationHead.frames *
              (durationHead.frameMs > 0 ? durationHead.frameMs : 20)
            : 0;
        if (takeDurationMs > 0) {
          takeAudioOffsetMsRef.current += takeDurationMs;
        }

        const { startWordIndex, endWordIndex } = tracker.getTakeWordRange();
        const evalSlice =
          endWordIndex > startWordIndex
            ? sliceReferenceByWordRange(currentSlice, startWordIndex, endWordIndex)
            : null;

        if (evalSlice && evalSlice.words.length > 0) {
          setProcessingStage("evaluating_tajweed");
          const optInChecks = resolveAppOptInChecks({
            includeUnverifiedChecks: config.includeUnverifiedChecks,
            detectTajweed: config.detectTajweed,
            checkMadd: config.checkMadd,
          });

          const rawWordTimings = tracker.snapshot().wordTimings;
          const relativeWordTimings: Record<string, WordTimingSpan> = {};
          if (takeOffsetMs > 0) {
            for (const [wk, span] of Object.entries(rawWordTimings)) {
              relativeWordTimings[wk] = {
                startMs: Math.max(0, span.startMs - takeOffsetMs),
                endMs: Math.max(0, span.endMs - takeOffsetMs),
                ...(span.cutStartMs !== undefined
                  ? { cutStartMs: Math.max(0, span.cutStartMs - takeOffsetMs) }
                  : {}),
                ...(span.cutEndMs !== undefined
                  ? { cutEndMs: Math.max(0, span.cutEndMs - takeOffsetMs) }
                  : {}),
              };
            }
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
              snrWindows: toRelativeSnrWindows(snrWindows, takeOffsetMs),
              wordTimings: takeOffsetMs > 0 ? relativeWordTimings : rawWordTimings,
              includeEngineTrace: import.meta.env.DEV,
            },
          );
          if (isStaleTake()) {
            return;
          }

          if (import.meta.env.DEV) {
            const calCtx = model.calibration?.context(contextName) as
              | Record<string, unknown>
              | undefined;
            console.debug("[tasmee:diag]", {
              evaluated: evaluation.evaluated,
              preset: evaluation.preset,
              contextName: evaluation.contextName,
              checkedCountByRule: evaluation.checkedCountByRule,
              flaggedCountByRule: evaluation.flaggedCountByRule,
              calibrationSites: calCtx?.sites,
              calibrationMadd: calCtx?.madd,
              calibrationQalqalah: calCtx?.qalqalah,
              calibrationGemination: calCtx?.gemination,
              engineTrace: evaluation.engineTrace,
            });
          }

          if (!evaluation.evaluated) {
            setPauseReason("تعذّر تقييم النطق في هذا المقطع");
            for (const ayah of evalSlice.ayahs) {
              unevaluatedAyahKeysRef.current.add(`${ayah.surah}:${ayah.ayah}`);
            }
          } else {
            const shiftedWordPhonemeSpans: Record<string, readonly WordPhonemeSpan[]> = {};
            for (const [wk, spans] of Object.entries(evaluation.wordPhonemeSpans)) {
              shiftedWordPhonemeSpans[wk] =
                takeOffsetMs > 0
                  ? spans.map((s) => ({
                      ...s,
                      startMs: s.startMs + takeOffsetMs,
                      endMs: s.endMs + takeOffsetMs,
                    }))
                  : spans;
            }
            const shiftedFlags =
              takeOffsetMs > 0
                ? evaluation.flags.map((f) => ({
                    ...f,
                    ...(f.startMs !== undefined
                      ? { startMs: f.startMs + takeOffsetMs }
                      : {}),
                    ...(f.endMs !== undefined
                      ? { endMs: f.endMs + takeOffsetMs }
                      : {}),
                  }))
                : evaluation.flags;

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
                ...shiftedWordPhonemeSpans,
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

            const sm = tracker.getStateMachine();
            const hafsFilteredFlags = filterPostTakeFlagsWithHafsRules(
              shiftedFlags,
              evalSlice,
              {
                detectTajweed: config.detectTajweed,
                exemptLetters: config.exemptLetters ?? [],
              },
            ).filter((f) => {
              const rec = sm.getWordRecord(f.wordKey);
              return !rec || (rec.status !== "skipped" && rec.status !== "hidden");
            });

            for (const word of evalSlice.words) {
              const rec = sm.getWordRecord(word.wordKey);
              if (!rec || rec.status === "hidden" || rec.status === "skipped") continue;

              const wordFlags = hafsFilteredFlags.filter((f) => f.wordKey === word.wordKey);
              const sure = wordFlags.filter((f) => !f.isUncertain);

              if (sure.length > 0) {
                const worst = sure.find((f) => f.severity === "red") ?? sure[0];
                sm.markWord(word.wordKey, worst.severity === "red" ? "error" : "warning", {
                  ruleClass: worst.ruleClass,
                });
              } else if (wordFlags.length > 0 || rec.isUncertain) {
                sm.markWord(word.wordKey, rec.status, { isUncertain: true });
              } else {
                sm.markWord(word.wordKey, "correct");
              }
            }

            const reEvaluatedWordKeys = new Set(
              evalSlice.words
                .filter((w) => {
                  const rec = sm.getWordRecord(w.wordKey);
                  return !rec || (rec.status !== "skipped" && rec.status !== "hidden");
                })
                .map((w) => w.wordKey),
            );
            const activeNewKeys = new Set(
              hafsFilteredFlags.map((f) => `${f.wordKey}::${f.ruleClass}`),
            );

            const newFlags: TasmeeFlagItem[] = hafsFilteredFlags.map((f) =>
              buildTasmeeFlagItem(f, null, {
                isUncertain: f.isUncertain,
                snrDb: f.snrDb,
                eventType: tasmeeEventTypeForFlag(f),
                expectedText: uthmanicWordsRef.current.get(f.wordKey) ?? null,
                predictedText:
                  f.ruleClass === "madd" && f.ruleDetails?.observedCount !== undefined
                    ? `المقدار المقاس: ${f.ruleDetails.observedCount} حركات؛ المقبول: ${(f.ruleDetails.expectedCounts ?? []).join(" أو ")}`
                    : f.ruleClass === "gemination" && f.ruleDetails?.heldProbability !== undefined
                      ? `مؤشر استمرار الشدة: ${Math.round(f.ruleDetails.heldProbability * 100)}٪`
                      : f.predictedUnits.length > 0
                        ? phonemeIdsToArabic(f.predictedUnits) || null
                        : null,
              }),
            );

            // Audio cues follow only the completed, calibration-backed, non-uncertain take result.
            const sureNewFlags = newFlags.filter((flag) => !flag.isUncertain);
            if (soundEnabledRef.current && sureNewFlags.length > 0) {
              if (sureNewFlags.some((flag) => flag.severity === "red")) {
                playTasmeeErrorBuzz();
              } else {
                playTasmeeWarningTone();
              }
            }

            setFlags((prev) => {
              const merged = new Map<string, TasmeeFlagItem>();
              for (const x of prev) {
                const key = `${x.wordKey}::${x.ruleClass}`;
                if (
                  !x.resolved &&
                  reEvaluatedWordKeys.has(x.wordKey) &&
                  !activeNewKeys.has(key)
                ) {
                  merged.set(key, { ...x, resolved: true });
                } else {
                  merged.set(key, x);
                }
              }
              for (const item of newFlags) {
                merged.set(`${item.wordKey}::${item.ruleClass}`, item);
              }
              const next = Array.from(merged.values());
              flagsRef.current = next;
              return next;
            });

            if (newFlags.length > 0) {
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
                        f.ruleClass === "madd" && f.ruleDetails?.observedCount !== undefined
                          ? `المقدار المقاس: ${f.ruleDetails.observedCount} حركات؛ المقبول: ${(f.ruleDetails.expectedCounts ?? []).join(" أو ")}`
                          : f.ruleClass === "gemination" && f.ruleDetails?.heldProbability !== undefined
                            ? `مؤشر استمرار الشدة: ${Math.round(f.ruleDetails.heldProbability * 100)}٪`
                            : f.predictedUnits.length > 0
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
        if (takeGeneration === sessionGenerationRef.current) {
          const orphanedTake = sdkSessionRef.current;
          sdkSessionRef.current = null;
          if (orphanedTake && !finishPromiseRef.current) {
            void orphanedTake.cancel().catch(() => {});
          }
          setIsStarting(false);
          setIsListening(false);
          setSpeechDetected(false);
          setIsProcessing(false);
          setProcessingStage(null);
          if (!abortTakeRef.current) {
            if (!isNativeSessionFailure(nativeEndedRef.current)) {
              setSessionError(mapTajweedErrorToArabic(error));
            }
            setIsPaused(true);
          }
        }
      } finally {
        unlistenSessionEnded?.();
        resolveLifecycle();
        if (takeGeneration === sessionGenerationRef.current) {
          isStartingRef.current = false;
          finishPromiseRef.current = null;
          setIsStarting(false);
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
      }
    },
    [adaptDefensiveSnapshot, applyDefensiveSnapshot, onJumpToAyah, setCalibrationSummary, transitionLifecycle],
  );

  useEffect(() => {
    startListeningTakeRef.current = startListeningTake;
  }, [startListeningTake]);

  const startSession = useCallback(
    async (config: TasmeeStartConfig) => {
      if (
        startInFlightRef.current ||
        isActiveRef.current ||
        isStartingRef.current ||
        sdkSessionRef.current ||
        sessionRecordIdRef.current !== null
      ) {
        return;
      }
      startInFlightRef.current = true;
      const startGeneration = ++sessionGenerationRef.current;
      const isStaleStart = () =>
        abortTakeRef.current ||
        sessionGenerationRef.current !== startGeneration;
      abortTakeRef.current = false;
      pauseRequestedRef.current = false;
      stopRequestedRef.current = false;
      setSessionError(null);
      setPauseReason(null);
      nativeEndedRef.current = null;
      setSummary(null);
      setFlags([]);
      flagsRef.current = [];
      takeAudioOffsetMsRef.current = 0;
      unevaluatedAyahKeysRef.current = new Set();
      setUncertainWordKeys(new Set());
      if (config.soundEnabled) {
        primeTasmeeAudio();
      }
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
        if (isStaleStart()) {
          return;
        }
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
            const prefixes = await loadAllAyahStartPrefixes(model.reference);
            if (isStaleStart()) {
              return;
            }
            ayahPrefixesRef.current = prefixes;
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
          if (isStaleStart()) {
            return;
          }
        }

        if (loadedSlice.ayahs.length > 0) {
          try {
            const rows = await getAyahTexts([...loadedSlice.ayahs]);
            if (isStaleStart()) {
              return;
            }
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
        const nativeBackend = await isNativeTajweedBackend();
        if (isStaleStart()) {
          return;
        }
        if (!nativeBackend) {
          const recorder = new TasmeeVoiceRecorder();
          recorderRef.current = recorder;
          void recorder
            .start({
              constraints: buildTasmeeCaptureConstraints(
                config.noiseSuppression === true,
              ),
              onPcmFrame: (frame16k) => {
                vadGateRef.current?.processFrame(frame16k);
              },
            })
            .then((started) => {
              if (!started) {
                if (recorderRef.current === recorder) {
                  recorderRef.current = null;
                }
                return;
              }
              if (abortTakeRef.current || recorderRef.current !== recorder) {
                if (recorderRef.current === recorder) {
                  recorderRef.current = null;
                }
                void recorder
                  .stop()
                  .then((discarded) => {
                    if (discarded) {
                      URL.revokeObjectURL(discarded.blobUrl);
                    }
                  })
                  .catch(() => {});
              }
            })
            .catch(() => {
              if (recorderRef.current === recorder) {
                recorderRef.current = null;
              }
            });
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
        isActiveRef.current = true;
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
          if (isStaleStart()) {
            await cancelTasmeeSession(rec.id).catch(() => {});
            return;
          }
          sessionRecordIdRef.current = rec.id;
        } else {
          sessionRecordIdRef.current = null;
        }

        void startListeningTake(activeSlice, resolvedConfig);
      } catch (error: unknown) {
        setSessionError(mapTajweedErrorToArabic(error));
        isActiveRef.current = false;
        setIsActive(false);
        setIsListening(false);
      } finally {
        startInFlightRef.current = false;
      }
    },
    [onJumpToAyah, setModelStatus, startListeningTake, transitionLifecycle, applyDefensiveSnapshot, weakSpots],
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
    if (activeTake) {
      sdkSessionRef.current = null;
      await activeTake.cancel().catch(() => {});
    } else if (isStartingRef.current && isTauri() && await isNativeTajweedBackend()) {
      await nativeTajweedCancelSession().catch(() => {});
    }
    const pendingLifecycle = takeLifecyclePromiseRef.current;
    if (pendingLifecycle) {
      await pendingLifecycle;
    }
    sdkSessionRef.current = null;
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
        sessionGenerationRef.current += 1;
        if (activeTake) {
          sdkSessionRef.current = null;
          await activeTake.cancel().catch(() => {});
        } else if (isStartingRef.current && isTauri() && await isNativeTajweedBackend()) {
          await nativeTajweedCancelSession().catch(() => {});
        }
        const pendingLifecycle = takeLifecyclePromiseRef.current;
        if (pendingLifecycle) {
          await pendingLifecycle;
        }
        sdkSessionRef.current = null;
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
        const startMs = flag.startMs ?? timing?.startMs;
        const endMs = flag.endMs ?? timing?.endMs;
        const cutStartMs =
          flag.cutStartMs ??
          (flag.startMs === undefined ? timing?.cutStartMs : undefined);
        const cutEndMs =
          flag.cutEndMs ??
          (flag.endMs === undefined ? timing?.cutEndMs : undefined);
        if (
          startMs === flag.startMs &&
          endMs === flag.endMs &&
          cutStartMs === flag.cutStartMs &&
          cutEndMs === flag.cutEndMs
        ) {
          return flag;
        }
        return { ...flag, startMs, endMs, cutStartMs, cutEndMs };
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
      const cleanReviewedAyahs =
        activeMode === "follow_along"
          ? []
          : collectCleanlyReviewedAyahs(allAyahs, enrichedFlags);
      const accuracyWeights = getAccuracyWeightsForMode(activeMode);
      const accuracySummary = allWordRecords.length > 0
        ? computeFairAccuracy(allWordRecords, accuracyWeights)
        : null;
      const endedAtMs = Date.now();
      const summaryObj: TasmeeSessionSummary = {
        mode: activeMode,
        modelVersion: modelVersionRef.current ?? undefined,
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
        mistakesCount: enrichedFlags.filter((f) => !f.resolved).length,
        peeksCount: peeksCountRef.current,
        selfCorrectedCount: accuracySummary?.selfCorrectedCount ?? 0,
        skippedCount: accuracySummary?.skippedCount ?? 0,
        accuracyPercent: accuracySummary?.accuracyPercent ?? null,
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
      isStartingRef.current = false;
      setIsStarting(false);
      setIsListening(false);
      setSpeechDetected(false);
      setIsPaused(false);
      setPauseReason(null);
      nativeEndedRef.current = null;
      isActiveRef.current = false;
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
      takeAudioOffsetMsRef.current = 0;
      unevaluatedAyahKeysRef.current = new Set();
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
            if (cleanReviewedAyahs.length > 0) {
              await completeTasmeeAyahReviews(sessionId, cleanReviewedAyahs).catch(() => {});
            }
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
    sessionGenerationRef.current += 1;
    stopRequestedRef.current = true;
    transitionLifecycle("cancelled");

    const activeTake = sdkSessionRef.current;
    if (activeTake) {
      sdkSessionRef.current = null;
      await activeTake.cancel().catch(() => {});
    } else if (isStartingRef.current && isTauri() && await isNativeTajweedBackend()) {
      await nativeTajweedCancelSession().catch(() => {});
    }
    const pendingLifecycle = takeLifecyclePromiseRef.current;
    if (pendingLifecycle) {
      await pendingLifecycle;
    }
    sdkSessionRef.current = null;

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
    isStartingRef.current = false;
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
    isActiveRef.current = false;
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

  useTasmeeKeyboardShortcuts({
    isActive,
    onPeekWord: peekNextWord,
    onPeekNextAyah: peekNextAyahFirstWord,
    onTempUnmaskActiveAyah: setTempUnmaskActiveAyah,
  });

  const canvasOverlay = useMemo<TasmeeCanvasOverlay | null>(() => {
    if (!isActive || !slice || !activeConfig || isDetectingAyah) {
      return null;
    }
    const revealedSet = new Set(cursorSnapshot?.revealedWordKeys ?? []);
    const flagMap = new Map<string, TasmeeFlagItem>();
    for (const f of flags) {
      if (f.resolved) continue;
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
      uncertainWordKeys,
      activeWordKey: cursorSnapshot?.activeWordKey ?? null,
      activePhoneme: cursorSnapshot?.activePhoneme ?? null,
      pendingWarningWordKey: cursorSnapshot?.pendingWarningWordKey ?? null,
      tempUnmaskedAyahKey,
      flaggedWords: flagMap,
    };
  }, [isActive, slice, activeConfig, cursorSnapshot, wordFullStatuses, uncertainWordKeys, flags, tempUnmaskedAyahKey, isDetectingAyah]);

  const inspectedFlags = useMemo(
    () =>
      inspectedFlagKey
        ? flags.filter((f) => !f.resolved && f.wordKey === inspectedFlagKey)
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
      const finalSummary = await loadSavedTasmeeSessionSummary(sessionId);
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
