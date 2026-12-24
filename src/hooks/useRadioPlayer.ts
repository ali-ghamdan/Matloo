import { useCallback, useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { SURAHS } from "@/data/quran-metadata";
import type { AudioMushafHighlight } from "@/hooks/useAudioPlayer";
import {
  mapRecitationAyahToDisplayAyahs,
  mapRiwayahCodeToMushafId,
} from "@/lib/audio-riwayah";
import {
  findActiveAyahAtMs,
  findActiveTimingAtMs,
  parseAyahTimingsPayload,
  parseDetailTimingsPayload,
  resolveBestAvailableTimingLevel,
  type ActiveTimingMatch,
  type AyahTimingTuple,
  type SurahTimingsTrack,
} from "@/lib/audio-timings";
import {
  audioGetSurahTimings,
  audioListDownloadedSurahs,
  audioListOfflineRecitations,
  audioListRecitations,
  audioResolveLocalSurahUrl,
  audioStreamPause,
  audioStreamPlay,
  audioStreamResume,
  audioStreamStop,
  audioUpdateMediaMetadata,
  audioUpdateMediaPlayback,
  type CachedRecitationDto,
} from "@/lib/ipc";
import {
  buildSurahAudioUrl,
  parseAudioTemplateJson,
  parseCoverageJson,
  type AudioQualityTier,
  type RecitationItem,
  type TimingLevel,
} from "@/lib/mp3quran";
import { supportsNativeAudioStream } from "@/lib/platform";
import {
  MEDIA_CONTROL_EVENT,
  dispatchMediaControlAction,
  shouldHandleMediaControlAction,
} from "@/lib/media-controls";
import { mapHafsAyahToRiwayah } from "@/lib/qiraat-map";
import { getAyahTexts } from "@/lib/quran-search";
import { getSurahSegments } from "@/lib/quran-segments";
import type { ResolvedAyahSegment } from "@/lib/quran-segments-core";
import {
  formatRadioMprisTitle,
  RadioPlaybackHistory,
  pickOfflineRadioCandidate,
  pickOnlineRadioCandidate,
  resolveSegmentTimingBounds,
  type RadioCandidate,
} from "@/lib/radio-core";

export type RadioStatus = "off" | "loading" | "playing" | "paused";

function toRecitationItem(dto: CachedRecitationDto): RecitationItem {
  return {
    code: dto.code,
    id: dto.id,
    reciterCode: dto.reciterCode,
    reciterName: dto.reciterName,
    reciterImageUrl: dto.reciterImageUrl,
    riwayahCode: dto.riwayahCode,
    riwayahName: dto.riwayahName,
    qiraahCode: dto.qiraahCode,
    style: dto.style,
    hasAyahTimings: dto.hasAyahTimings,
    coverage: parseCoverageJson(dto.coverageJson),
    audio: parseAudioTemplateJson(dto.audioJson),
    updatedAt: dto.updatedAt,
    isFavorite: dto.isFavorite,
  };
}

function isAudioQualityTier(tier: string): tier is AudioQualityTier {
  return tier === "original" || tier === "mp3_64" || tier === "opus_48";
}

function buildOnlineStreamMp3Url(
  rec: RecitationItem,
  surah: number,
): string | null {
  return (
    buildSurahAudioUrl(rec.audio, surah, "mp3_64") ??
    buildSurahAudioUrl(rec.audio, surah, "original")
  );
}

function waitForAudioMetadata(
  audio: HTMLAudioElement,
  timeoutMs = 8000,
): Promise<void> {
  if (audio.readyState >= 1) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      audio.removeEventListener("loadedmetadata", finish);
      audio.removeEventListener("error", finish);
      resolve();
    };
    const timer = window.setTimeout(finish, timeoutMs);
    audio.addEventListener("loadedmetadata", finish, { once: true });
    audio.addEventListener("error", finish, { once: true });
  });
}

function seekAudioToSeconds(
  audio: HTMLAudioElement,
  targetSeconds: number,
  timeoutMs = 5000,
): Promise<void> {
  if (targetSeconds <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      audio.removeEventListener("seeked", finish);
      audio.removeEventListener("canplay", finish);
      audio.removeEventListener("error", finish);
      resolve();
    };
    const timer = window.setTimeout(finish, timeoutMs);
    audio.addEventListener("seeked", finish, { once: true });
    audio.addEventListener("canplay", finish, { once: true });
    audio.addEventListener("error", finish, { once: true });
    audio.currentTime = targetSeconds;
  });
}

function buildAllSurahSegmentsMap(): Map<number, readonly ResolvedAyahSegment[]> {
  const map = new Map<number, readonly ResolvedAyahSegment[]>();
  for (let surah = 1; surah <= 114; surah += 1) {
    const segs = getSurahSegments(surah);
    if (segs.length > 0) {
      map.set(surah, segs);
    }
  }
  return map;
}

const ALL_SURAH_SEGMENTS_MAP = buildAllSurahSegmentsMap();

export function useRadioPlayer(options: {
  activeMushafId: string;
  onJumpToAyah: (target: { surah: number; ayah: number }) => void;
  onBeforeStart?: () => void;
}) {
  const { activeMushafId, onJumpToAyah, onBeforeStart } = options;

  const [status, setStatus] = useState<RadioStatus>("off");
  const [currentRecitation, setCurrentRecitation] =
    useState<RecitationItem | null>(null);
  const [currentSegment, setCurrentSegment] =
    useState<ResolvedAyahSegment | null>(null);
  const [currentSurah, setCurrentSurah] = useState<number>(1);
  const [currentAyah, setCurrentAyah] = useState<number>(1);
  const [activeMatch, setActiveMatch] = useState<ActiveTimingMatch | null>(null);
  const [trackLevel, setTrackLevel] = useState<TimingLevel>("ayah");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const statusRef = useRef<RadioStatus>(status);
  const activeMushafIdRef = useRef<string>(activeMushafId);
  const onJumpToAyahRef = useRef(onJumpToAyah);
  const onBeforeStartRef = useRef(onBeforeStart);

  const sessionGenRef = useRef<number>(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const isStreamModeRef = useRef<boolean>(false);
  const trackRef = useRef<SurahTimingsTrack | null>(null);
  const endMsRef = useRef<number>(0);
  const reciterRef = useRef<RecitationItem | null>(null);
  const currentSurahRef = useRef<number>(1);
  const lastAyahSeenRef = useRef<number>(0);
  const lastJumpedDisplayRef = useRef<string>("");
  const advancingRef = useRef<boolean>(false);
  const historyRef = useRef(new RadioPlaybackHistory());
  const positionMsRef = useRef(0);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);
  useEffect(() => {
    activeMushafIdRef.current = activeMushafId;
  }, [activeMushafId]);
  useEffect(() => {
    onJumpToAyahRef.current = onJumpToAyah;
  }, [onJumpToAyah]);
  useEffect(() => {
    onBeforeStartRef.current = onBeforeStart;
  }, [onBeforeStart]);

  const ensureAudioElement = useCallback((): HTMLAudioElement => {
    if (!audioRef.current) {
      audioRef.current = new Audio();
      audioRef.current.preload = "metadata";
    }
    return audioRef.current;
  }, []);

  const stopInternal = useCallback((clearErr = false) => {
    sessionGenRef.current += 1;
    advancingRef.current = false;
    historyRef.current.reset();
    positionMsRef.current = 0;
    isStreamModeRef.current = false;
    endMsRef.current = 0;
    trackRef.current = null;
    reciterRef.current = null;
    lastAyahSeenRef.current = 0;
    lastJumpedDisplayRef.current = "";

    if (supportsNativeAudioStream()) {
      void audioStreamStop().catch(() => {});
    }
    if (isTauri()) {
      void audioUpdateMediaPlayback("stopped", null).catch((error: unknown) => {
        console.error("Failed to stop native radio media session", error);
      });
    }

    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    }

    if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
      navigator.mediaSession.playbackState = "none";
      navigator.mediaSession.metadata = null;
    }

    statusRef.current = "off";
    setStatus("off");
    setCurrentRecitation(null);
    setCurrentSegment(null);
    setActiveMatch(null);
    if (clearErr) {
      setErrorMessage(null);
    }
  }, []);

  const stop = useCallback(() => {
    stopInternal(true);
  }, [stopInternal]);

  const failToOff = useCallback(
    (message: string) => {
      stopInternal(false);
      setErrorMessage(message);
    },
    [stopInternal],
  );

  const playNextRandomSegmentRef = useRef<
    (requestedCandidate?: RadioCandidate) => Promise<void>
  >(async () => {});

  const playNextRandomSegment = useCallback(async (requestedCandidate?: RadioCandidate) => {
    const gen = ++sessionGenRef.current;
    advancingRef.current = false;
    statusRef.current = "loading";
    setStatus("loading");
    setErrorMessage(null);
    setActiveMatch(null);

    if (supportsNativeAudioStream()) {
      void audioStreamStop().catch(() => {});
    }
    const audio = ensureAudioElement();
    audio.pause();
    audio.removeAttribute("src");
    isStreamModeRef.current = false;

    try {
      const isOnline =
        typeof navigator === "undefined" ? true : navigator.onLine;
      let candidate: RadioCandidate | null = requestedCandidate ?? null;
      let localUrl: string | null = null;

      const pickFromOffline = async (): Promise<{
        picked: RadioCandidate;
        url: string;
      } | null> => {
        const [cachedList, offlineRows] = await Promise.all([
          audioListRecitations().catch(() => []),
          audioListOfflineRecitations().catch(() => []),
        ]);
        if (sessionGenRef.current !== gen) return null;

        const recItems = cachedList.map(toRecitationItem);
        const downloadedMap = new Map<string, number[]>();
        for (const off of offlineRows) {
          if (!isAudioQualityTier(off.tier)) continue;
          const statuses = await audioListDownloadedSurahs(
            off.recitationCode,
            off.tier,
          ).catch(() => []);
          const done = statuses
            .filter((s) => s.status === "downloaded")
            .map((s) => s.surah);
          if (done.length > 0) {
            const existing = downloadedMap.get(off.recitationCode) ?? [];
            const merged = Array.from(new Set([...existing, ...done]));
            downloadedMap.set(off.recitationCode, merged);
          }
        }
        if (sessionGenRef.current !== gen) return null;

        const picked = pickOfflineRadioCandidate(
          recItems,
          downloadedMap,
          ALL_SURAH_SEGMENTS_MAP,
        );
        if (!picked) {
          return null;
        }
        const resolved = await audioResolveLocalSurahUrl(
          picked.recitation.code,
          picked.surah,
        );
        if (!resolved) {
          return null;
        }
        return { picked, url: resolved };
      };

      if (!candidate && isOnline) {
        try {
          const cachedList = await audioListRecitations();
          if (sessionGenRef.current !== gen) return;
          const recItems = cachedList.map(toRecitationItem);
          candidate = pickOnlineRadioCandidate(
            recItems,
            ALL_SURAH_SEGMENTS_MAP,
          );
        } catch {
          candidate = null;
        }
      }

      if (!candidate) {
        const offlinePick = await pickFromOffline();
        if (sessionGenRef.current !== gen) return;
        if (!offlinePick) {
          failToOff(
            isOnline
              ? "تعذر تحميل قائمة التلاوات ولا توجد تلاوات منزّلة متاحة."
              : "لا توجد تلاوات منزّلة متاحة للتشغيل دون إنترنت.",
          );
          return;
        }
        candidate = offlinePick.picked;
        localUrl = offlinePick.url;
      } else if (isTauri()) {
        // Prefer local file if already downloaded for this random surah.
        localUrl = await audioResolveLocalSurahUrl(
          candidate.recitation.code,
          candidate.surah,
        ).catch(() => null);
        if (sessionGenRef.current !== gen) return;
      }

      const { recitation: rec, surah, segment } = candidate;
      const ayahDto = await audioGetSurahTimings(rec.code, surah, "ayah").catch(
        () => null,
      );
      if (sessionGenRef.current !== gen) return;
      if (!ayahDto) {
        throw new Error("تعذر جلب توقيتات الآيات لهذه التلاوة.");
      }

      const ayahTimings: AyahTimingTuple[] = parseAyahTimingsPayload(
        ayahDto.payloadJson,
      );
      const recMushafId = mapRiwayahCodeToMushafId(rec.riwayahCode) ?? "hafs";
      const recStartAyah =
        mapHafsAyahToRiwayah(recMushafId, surah, segment.start)
          .targetAyahs[0] ?? segment.start;
      const recEndTargets = mapHafsAyahToRiwayah(
        recMushafId,
        surah,
        segment.end,
      ).targetAyahs;
      const recEndAyah =
        recEndTargets[recEndTargets.length - 1] ?? segment.end;

      const bounds = resolveSegmentTimingBounds(
        ayahTimings,
        recStartAyah,
        recEndAyah,
      );
      if (!bounds) {
        throw new Error("تعذر تحديد نطاق التوقيت لهذا المقطع.");
      }
      positionMsRef.current = bounds.startMs;

      let chosenLevel: TimingLevel = "ayah";
      let detailEntries: SurahTimingsTrack["detailEntries"] = ayahTimings;
      let complete = ayahDto.complete;

      {
        const bestLevel = resolveBestAvailableTimingLevel(
          ["phoneme", "letter", "word", "ayah"],
          "word",
        );
        if (bestLevel !== "ayah") {
          const detailDto = await audioGetSurahTimings(
            rec.code,
            surah,
            bestLevel,
          ).catch(() => null);
          if (sessionGenRef.current !== gen) return;
          if (detailDto) {
            const parsedDetail = parseDetailTimingsPayload(
              bestLevel,
              detailDto.payloadJson,
            );
            if (parsedDetail.length > 0) {
              chosenLevel = bestLevel;
              detailEntries = parsedDetail;
              complete = detailDto.complete;
            }
          }
        }
      }

      const ayahTexts = await getAyahTexts([
        { surah, ayah: segment.start },
      ]).catch(() => []);
      if (sessionGenRef.current !== gen) return;

      const surahMeta = SURAHS.find((s) => s.number === surah);
      const surahLabel = `سورة ${surahMeta?.nameAr ?? surah}`;
      const mprisTitle = formatRadioMprisTitle(
        ayahTexts[0]?.textDisplay ?? "",
        rec.reciterName,
        surahLabel,
        5,
      );

      trackRef.current = {
        level: chosenLevel,
        complete,
        ayahTimings,
        detailEntries,
      };
      setTrackLevel(chosenLevel);
      endMsRef.current = bounds.endMs;
      reciterRef.current = rec;
      currentSurahRef.current = surah;
      lastAyahSeenRef.current = recStartAyah;

      const jumpAyah =
        mapRecitationAyahToDisplayAyahs(
          activeMushafIdRef.current,
          rec.riwayahCode,
          surah,
          recStartAyah,
        )[0] ?? segment.start;
      lastJumpedDisplayRef.current = `${surah}:${jumpAyah}`;

      setCurrentRecitation(rec);
      setCurrentSegment(segment);
      setCurrentSurah(surah);
      setCurrentAyah(recStartAyah);
      onJumpToAyahRef.current({ surah, ayah: jumpAyah });

      const segmentDurationMs = bounds.endMs - bounds.startMs;
      if (
        typeof navigator !== "undefined" &&
        "mediaSession" in navigator &&
        typeof MediaMetadata !== "undefined"
      ) {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: mprisTitle,
          artist: rec.reciterName,
          album: "إذاعة متلو ٢٤/٧",
          artwork: rec.reciterImageUrl ? [{ src: rec.reciterImageUrl }] : [],
        });
      }
      if (isTauri()) {
        void audioUpdateMediaMetadata({
          title: mprisTitle,
          artist: rec.reciterName,
          album: "إذاعة متلو ٢٤/٧",
          coverUrl: rec.reciterImageUrl,
          durationMs: segmentDurationMs,
        }).catch((error: unknown) => {
          console.error("Failed to update native radio media metadata", error);
        });
      }

      if (localUrl !== null || !supportsNativeAudioStream()) {
        const srcUrl = localUrl ?? buildOnlineStreamMp3Url(rec, surah);
        if (!srcUrl) {
          throw new Error("تعذر تحديد رابط الصوت لهذه التلاوة.");
        }
        isStreamModeRef.current = false;
        if (audio.src !== srcUrl) {
          audio.src = srcUrl;
        }
        await waitForAudioMetadata(audio);
        if (sessionGenRef.current !== gen) return;
        await seekAudioToSeconds(audio, bounds.startMs / 1000);
        if (sessionGenRef.current !== gen) return;
        await audio.play();
        if (sessionGenRef.current !== gen) return;
        statusRef.current = "playing";
        setStatus("playing");
      } else {
        const streamUrl = buildOnlineStreamMp3Url(rec, surah);
        if (!streamUrl) {
          throw new Error("تعذر تحديد رابط البث لهذه التلاوة.");
        }
        isStreamModeRef.current = true;
        await audioStreamPlay({
          url: streamUrl,
          startMs: bounds.startMs,
          durationMs: bounds.endMs,
        });
      }
      historyRef.current.select(candidate);
    } catch (err) {
      if (sessionGenRef.current !== gen) return;
      failToOff(
        err instanceof Error ? err.message : "تعذر تشغيل إذاعة ٢٤/٧.",
      );
    }
  }, [ensureAudioElement, failToOff]);

  useEffect(() => {
    playNextRandomSegmentRef.current = playNextRandomSegment;
  }, [playNextRandomSegment]);

  const playPreviousRandomSegment = useCallback(() => {
    const previous = historyRef.current.getPrevious();
    if (previous) {
      void playNextRandomSegmentRef.current(previous);
    }
  }, []);

  const toggle = useCallback(() => {
    if (statusRef.current === "loading") {
      return;
    }
    if (statusRef.current === "off") {
      onBeforeStartRef.current?.();
      void playNextRandomSegment();
    } else {
      stop();
    }
  }, [playNextRandomSegment, stop]);

  const pause = useCallback(() => {
    if (statusRef.current !== "playing") return;
    if (isStreamModeRef.current) {
      void audioStreamPause().catch(() => {});
    } else {
      audioRef.current?.pause();
    }
    statusRef.current = "paused";
    setStatus("paused");
  }, []);

  const resume = useCallback(async () => {
    if (statusRef.current !== "paused") return;
    if (isStreamModeRef.current) {
      try {
        await audioStreamResume();
        statusRef.current = "playing";
        setStatus("playing");
      } catch (err) {
        failToOff(
          err instanceof Error ? err.message : "تعذر استئناف إذاعة ٢٤/٧.",
        );
      }
      return;
    }
    const audio = audioRef.current;
    if (!audio || !audio.src) {
      void playNextRandomSegment();
      return;
    }
    try {
      await audio.play();
      statusRef.current = "playing";
      setStatus("playing");
    } catch (err) {
      failToOff(
        err instanceof Error ? err.message : "تعذر استئناف إذاعة ٢٤/٧.",
      );
    }
  }, [failToOff, playNextRandomSegment]);

  const clearError = useCallback(() => {
    setErrorMessage(null);
  }, []);

  const processPositionMs = useCallback((timeMs: number) => {
    if (statusRef.current !== "playing") return;
    positionMsRef.current = timeMs;
    const endMs = endMsRef.current;
    if (endMs > 0 && timeMs >= endMs) {
      if (!advancingRef.current) {
        advancingRef.current = true;
        void playNextRandomSegmentRef.current();
      }
      return;
    }

    const track = trackRef.current;
    if (!track) return;

    const ayahTuple = findActiveAyahAtMs(track.ayahTimings, timeMs);
    const activeAyah = ayahTuple ? ayahTuple[0] : lastAyahSeenRef.current;
    if (activeAyah > 0 && activeAyah !== lastAyahSeenRef.current) {
      lastAyahSeenRef.current = activeAyah;
      setCurrentAyah(activeAyah);
      const rec = reciterRef.current;
      if (rec) {
        const displayAyah =
          mapRecitationAyahToDisplayAyahs(
            activeMushafIdRef.current,
            rec.riwayahCode,
            currentSurahRef.current,
            activeAyah,
          )[0] ?? activeAyah;
        const jumpKey = `${currentSurahRef.current}:${displayAyah}`;
        if (jumpKey !== lastJumpedDisplayRef.current) {
          lastJumpedDisplayRef.current = jumpKey;
          onJumpToAyahRef.current({
            surah: currentSurahRef.current,
            ayah: displayAyah,
          });
        }
      }
    }

    setActiveMatch(findActiveTimingAtMs(track, timeMs));
  }, []);

  useEffect(() => {
    const audio = ensureAudioElement();
    const handleTimeUpdate = () => {
      processPositionMs(Math.round(audio.currentTime * 1000));
    };
    const handleEnded = () => {
      if (statusRef.current === "playing" && !advancingRef.current) {
        advancingRef.current = true;
        void playNextRandomSegmentRef.current();
      }
    };
    const handleError = () => {
      if (statusRef.current === "playing" || statusRef.current === "loading") {
        failToOff("تعذر تشغيل الملف الصوتي لهذه التلاوة.");
      }
    };

    audio.addEventListener("timeupdate", handleTimeUpdate);
    audio.addEventListener("ended", handleEnded);
    audio.addEventListener("error", handleError);
    return () => {
      audio.removeEventListener("timeupdate", handleTimeUpdate);
      audio.removeEventListener("ended", handleEnded);
      audio.removeEventListener("error", handleError);
    };
  }, [ensureAudioElement, failToOff, processPositionMs]);

  useEffect(() => {
    if (!isTauri()) return;
    let unlistenTime: (() => void) | null = null;
    let unlistenState: (() => void) | null = null;
    let unlistenMedia: (() => void) | null = null;
    let disposed = false;

    listen<{ positionMs: number; durationMs: number }>(
      "audio-stream-time",
      (event) => {
        if (!isStreamModeRef.current || statusRef.current === "off") return;
        processPositionMs(event.payload.positionMs);
      },
    )
      .then((fn) => {
        if (disposed) fn();
        else unlistenTime = fn;
      })
      .catch(() => {});

    listen<{
      state: string;
      positionMs: number;
      durationMs: number;
      error: string | null;
    }>("audio-stream-state", (event) => {
      if (!isStreamModeRef.current || statusRef.current === "off") return;
      switch (event.payload.state) {
        case "playing":
          statusRef.current = "playing";
          setStatus("playing");
          break;
        case "ended":
          if (!advancingRef.current) {
            advancingRef.current = true;
            void playNextRandomSegmentRef.current();
          }
          break;
        case "error":
          failToOff(event.payload.error ?? "تعذر بث التلاوة.");
          break;
        default:
          break;
      }
    })
      .then((fn) => {
        if (disposed) fn();
        else unlistenState = fn;
      })
      .catch(() => {});

    listen<{ action: string }>(MEDIA_CONTROL_EVENT, (event) => {
      const currentStatus = statusRef.current;
      if (!shouldHandleMediaControlAction(currentStatus, event.payload.action)) {
        return;
      }
      if (currentStatus === "loading") {
        stop();
        return;
      }
      dispatchMediaControlAction(event.payload.action, {
        play: () => void resume(),
        pause,
        toggle: () => {
          if (statusRef.current === "playing") {
            pause();
          } else if (statusRef.current === "paused") {
            void resume();
          }
        },
        stop,
        next: () => void playNextRandomSegmentRef.current(),
        previous: playPreviousRandomSegment,
      });
    })
      .then((fn) => {
        if (disposed) fn();
        else unlistenMedia = fn;
      })
      .catch((error: unknown) => {
        console.error("Failed to register native radio media controls", error);
      });

    return () => {
      disposed = true;
      unlistenTime?.();
      unlistenState?.();
      unlistenMedia?.();
    };
  }, [failToOff, pause, playPreviousRandomSegment, processPositionMs, resume, stop]);

  useEffect(() => {
    if (!isTauri() || status === "off" || status === "loading") return;
    const state =
      status === "playing"
        ? "playing"
        : status === "paused"
          ? "paused"
          : "stopped";
    void audioUpdateMediaPlayback(state, positionMsRef.current).catch((error: unknown) => {
      console.error("Failed to update native radio playback state", error);
    });
  }, [status]);

  useEffect(() => {
    return () => {
      const audio = audioRef.current;
      if (audio) {
        audio.pause();
        audio.removeAttribute("src");
      }
    };
  }, []);

  const displayAyahs =
    currentRecitation && currentAyah > 0
      ? mapRecitationAyahToDisplayAyahs(
          activeMushafId,
          currentRecitation.riwayahCode,
          currentSurah,
          currentAyah,
        )
      : [];

  const recitationMushafId = currentRecitation
    ? mapRiwayahCodeToMushafId(currentRecitation.riwayahCode)
    : null;
  const exactTextMatch = Boolean(
    recitationMushafId && recitationMushafId === activeMushafId,
  );

  const mushafHighlight: AudioMushafHighlight | null =
    status === "playing" || status === "paused"
      ? {
          active: true,
          surah: currentSurah,
          displayAyahs,
          wordPosition: exactTextMatch ? (activeMatch?.wordPosition ?? null) : null,
          letterIndex: exactTextMatch ? (activeMatch?.letterIndex ?? null) : null,
          phonemeIndex: exactTextMatch ? (activeMatch?.phonemeIndex ?? null) : null,
          level: activeMatch?.level ?? trackLevel ?? "ayah",
          hasActiveMatch: activeMatch !== null,
          isAutoGenerated: activeMatch?.isAutoGenerated ?? false,
          exactTextMatch,
        }
      : null;

  return {
    status,
    isActive: status !== "off",
    isLoading: status === "loading",
    currentRecitation,
    currentReciterName: currentRecitation?.reciterName ?? null,
    currentSegment,
    mushafHighlight,
    errorMessage,
    clearError,
    toggle,
    stop,
  };
}
