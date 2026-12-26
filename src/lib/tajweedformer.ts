import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  TajweedClient,
  TajweedError,
  type TajweedChunk,
  type TajweedClientOptions,
  type TajweedHeads,
  type TajweedModel,
  type TajweedReference,
  type TajweedReferenceWord,
  type TajweedSession,
} from "@quran-lab/tajweedformer";
import {
  nativeTajweedCancelSession,
  nativeTajweedCloseModel,
  nativeTajweedFinishSession,
  nativeTajweedIsConfigured,
  nativeTajweedIsSupported,
  nativeTajweedOpenModel,
  nativeTajweedPrefetch,
  nativeTajweedReferenceUnits,
  nativeTajweedReferenceWords,
  nativeTajweedRemoveModels,
  nativeTajweedReportRecited,
  nativeTajweedStartSession,
  nativeTajweedStorage,
} from "@/lib/ipc";
import {
  mapTajweedCodeToArabic,
  mapUnknownTajweedErrorToArabic,
  type TajweedUserError,
} from "./tajweed-errors.ts";

export type { TajweedUserError };

let nativeBackendPromise: Promise<boolean> | null = null;

export async function isNativeTajweedBackend(): Promise<boolean> {
  if (!isTauri()) {
    return false;
  }
  if (!nativeBackendPromise) {
    nativeBackendPromise = nativeTajweedIsSupported().catch(() => false);
  }
  return nativeBackendPromise;
}

export interface TajweedDownloadProgress {
  bytesDone: number;
  bytesTotal: number;
  percent: number;
}

export interface TajweedPrefetchResult {
  bytesDone: number;
  bytesTotal: number;
  complete: boolean;
}

export interface TajweedStorageSummary {
  models: Array<{ version: string; build: string; bytes: number }>;
  sharingQueueBytes: number;
  totalModelBytes: number;
  hasCachedModel: boolean;
}

let clientPromise: Promise<TajweedClient> | null = null;
let modelPromise: Promise<TajweedModel> | null = null;
let modelInstance: TajweedModel | null = null;
let referenceReady = false;

function getCredentials(): { key: string; appId: string } {
  return {
    key: __QURANLAB_KEY_WEB__.trim(),
    appId: __QURANLAB_APP_ID__.trim(),
  };
}

/** Returns true when a Quran Lab key is configured via `.env.quranlab` or CI env. */
export function isTajweedFormerConfigured(): boolean {
  return getCredentials().key.length > 0;
}

/** Returns true when the active backend (native C SDK or Web SDK) has a configured key. */
export async function isTajweedBackendConfigured(): Promise<boolean> {
  if (await isNativeTajweedBackend()) {
    return nativeTajweedIsConfigured().catch(() => false);
  }
  return isTajweedFormerConfigured();
}

/**
 * Lazily creates the single process-wide `TajweedClient`.
 * Calling this is the first point where any network or frame setup occurs,
 * keeping normal Mushaf reading 100% offline.
 */
export function getTajweedClient(): Promise<TajweedClient> {
  if (clientPromise) {
    return clientPromise;
  }

  const { key, appId } = getCredentials();
  if (!key) {
    return Promise.reject(
      new Error(
        "QURANLAB_KEY_WEB is not configured. Add it to .env.quranlab before initializing TajweedFormer.",
      ),
    );
  }

  const options: TajweedClientOptions = {
    key,
    appVersion: __APP_VERSION__,
    ...(appId ? { appId } : {}),
  };

  clientPromise = TajweedClient.create(options)
    .then((client) => {
      return client;
    })
    .catch((error: unknown) => {
      clientPromise = null;
      throw error;
    });

  return clientPromise;
}

let lastNativeAudioWav: Uint8Array | null = null;

export function consumeLastNativeAudioWav(): Uint8Array | null {
  const wav = lastNativeAudioWav;
  lastNativeAudioWav = null;
  return wav;
}

export interface NativeTasmeeSessionEndedPayload {
  type?: string;
  reason: string;
  code?: string | null;
  message?: string | null;
  fix?: string | null;
  docs?: string | null;
  needs?: string | null;
}

/** Subscribes to Android/native Tasmee session-ended events. */
export function listenNativeTasmeeSessionEnded(
  handler: (payload: NativeTasmeeSessionEndedPayload) => void,
): Promise<() => void> {
  return listen<NativeTasmeeSessionEndedPayload>(
    "tasmee:session-ended",
    (event) => {
      handler(event.payload);
    },
  );
}

function decodeBase64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function decodeBase64ToFloat32Array(b64: string): Float32Array {
  const bytes = decodeBase64ToBytes(b64);
  if (bytes.byteLength % 4 !== 0) {
    throw new Error(
      `Invalid Float32 base64 payload length: ${bytes.byteLength} bytes`,
    );
  }
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
}

/**
 * Downloads and verifies the TajweedFormer v4 model (~55.5 MB) ahead of use.
 * Resumable and idempotent when the model is already cached in browser storage.
 */
export async function prefetchTajweedModel(
  onProgress?: (progress: TajweedDownloadProgress) => void,
): Promise<TajweedPrefetchResult> {
  if (await isNativeTajweedBackend()) {
    const unlisten = onProgress
      ? await listen<{
          bytesDone: number;
          bytesTotal: number;
          percent: number;
        }>("tasmee:download-progress", (ev) => {
          onProgress(ev.payload);
        })
      : null;
    try {
      await nativeTajweedPrefetch();
      const summary = await getTajweedStorage();
      return {
        bytesDone: summary.totalModelBytes,
        bytesTotal: summary.totalModelBytes,
        complete: summary.hasCachedModel,
      };
    } finally {
      unlisten?.();
    }
  }

  const client = await getTajweedClient();
  return client.prefetch({
    onProgress: onProgress
      ? ({ bytesDone, bytesTotal }) => {
          const percent =
            bytesTotal > 0
              ? Math.min(100, Math.round((bytesDone / bytesTotal) * 100))
              : 0;
          onProgress({ bytesDone, bytesTotal, percent });
        }
      : undefined,
  });
}

/**
 * Opens the verified TajweedFormer v4 model (downloading once on first run)
 * and ensures its bundled ayah reference table is ready.
 */
export function getTajweedModel(): Promise<TajweedModel> {
  if (modelPromise) {
    return modelPromise;
  }

  modelPromise = (async () => {
    if (await isNativeTajweedBackend()) {
      const info = await nativeTajweedOpenModel();
      const parsedInfo = JSON.parse(info.infoJson) as {
        contexts?: string[];
        default_context?: string;
        tokens?: string[];
        blank?: number;
        word_bar?: number;
      };
      const calRaw = info.calibrationJson
        ? (JSON.parse(info.calibrationJson) as {
            format?: string;
            contexts?: Record<string, unknown>;
            classes?: string[];
            presets?: string[];
          })
        : null;

      const calibration = calRaw
        ? {
            format: calRaw.format ?? null,
            sha256: info.calibrationSha256 ?? "",
            text: info.calibrationJson ?? "",
            json: calRaw,
            contexts: Object.keys(calRaw.contexts ?? {}),
            classes: calRaw.classes ?? [],
            presets: calRaw.presets ?? [],
            context(name: string) {
              return (calRaw.contexts?.[name] ?? null) as never;
            },
            threshold(ctx: string, cls: string, preset: string) {
              const c = calRaw.contexts?.[ctx] as
                | {
                    sites?: Record<
                      string,
                      { thresholds?: Record<string, number> }
                    >;
                  }
                | undefined;
              const val = c?.sites?.[cls]?.thresholds?.[preset];
              return typeof val === "number" ? val : null;
            },
          }
        : null;

      const nativeReference = {
        isDownloaded: true,
        fetch: async () => {},
        units: async (surah: number, ayah: number) => {
          const res = await nativeTajweedReferenceUnits(surah, ayah);
          return {
            units: res.ids,
            words: res.word,
            wordCount: res.nWords,
          };
        },
        words: async (
          surah: number,
          ayah: number,
        ): Promise<TajweedReferenceWord[]> =>
          nativeTajweedReferenceWords(surah, ayah),
      } satisfies Pick<
        TajweedReference,
        "isDownloaded" | "fetch" | "units" | "words"
      >;

      const nativeModel = {
        id: info.id,
        version: info.version,
        build: info.build,
        contexts: parsedInfo.contexts ?? [],
        defaultContext: parsedInfo.default_context ?? "c16_l64",
        tokens: parsedInfo.tokens ?? [],
        blank: parsedInfo.blank ?? 0,
        wordBar: parsedInfo.word_bar ?? 1,
        calibration,
        reference: info.hasReference ? nativeReference : null,
        sampleClips: [],
        close: async () => {
          await nativeTajweedCloseModel().catch(() => {});
        },
        listen: async (options?: {
          context?: string;
          heads?: readonly string[];
        }) => {
          lastNativeAudioWav = null;
          const queue: TajweedChunk[] = [];
          let resolver: ((res: IteratorResult<TajweedChunk>) => void) | null =
            null;
          let ended = false;
          let unlistenChunk: (() => void) | null = null;
          let unlistenEnded: (() => void) | null = null;

          const closeQueue = () => {
            if (ended) {
              return;
            }
            ended = true;
            unlistenChunk?.();
            unlistenEnded?.();
            if (resolver) {
              const r = resolver;
              resolver = null;
              r({
                value: undefined as unknown as TajweedChunk,
                done: true,
              });
            }
          };

          try {
            const MAX_PENDING_CHUNKS = 64;
            unlistenChunk = await listen<TajweedChunk>("tasmee:chunk", (ev) => {
              if (resolver) {
                const r = resolver;
                resolver = null;
                r({ value: ev.payload, done: false });
              } else {
                if (queue.length >= MAX_PENDING_CHUNKS) {
                  queue.shift();
                }
                queue.push(ev.payload);
              }
            });
            unlistenEnded = await listen<NativeTasmeeSessionEndedPayload>(
              "tasmee:session-ended",
              () => {
                closeQueue();
              },
            );

            const headsArg = options?.heads?.length
              ? options.heads.join(",")
              : null;
            await nativeTajweedStartSession(options?.context ?? null, headsArg);
          } catch (error) {
            closeQueue();
            throw error;
          }

          const chunks: AsyncIterable<TajweedChunk> = {
            [Symbol.asyncIterator]() {
              return {
                next(): Promise<IteratorResult<TajweedChunk>> {
                  if (queue.length > 0) {
                    return Promise.resolve({
                      value: queue.shift()!,
                      done: false,
                    });
                  }
                  if (ended) {
                    return Promise.resolve({
                      value: undefined as unknown as TajweedChunk,
                      done: true,
                    });
                  }
                  return new Promise((resolve) => {
                    resolver = resolve;
                  });
                },
              };
            },
          };

          const session = {
            chunks,
            finish: async (): Promise<TajweedHeads> => {
              try {
                const res = await nativeTajweedFinishSession();
                lastNativeAudioWav = res.audioWavBase64
                  ? decodeBase64ToBytes(res.audioWavBase64)
                  : null;
                const headMap: Record<string, unknown> = {};
                for (const [name, payload] of Object.entries(res.heads)) {
                  headMap[name] = {
                    name,
                    frames: payload.frames,
                    classes: payload.classes,
                    frameMs: payload.frameMs,
                    values: decodeBase64ToFloat32Array(payload.dataBase64),
                  };
                }
                return {
                  get(name: string) {
                    return headMap[name] as never;
                  },
                  names: Object.keys(headMap),
                } as unknown as TajweedHeads;
              } finally {
                closeQueue();
              }
            },
            cancel: async () => {
              try {
                await nativeTajweedCancelSession();
              } finally {
                closeQueue();
              }
            },
            reportRecited: async (
              surah: number,
              ayahFrom: number,
              ayahTo: number,
              outcome?: { correct: boolean; mistakes: number; rules: string[] },
            ) => {
              await nativeTajweedReportRecited(
                surah,
                ayahFrom,
                ayahTo,
                outcome ?? null,
              );
            },
          };

          return session as unknown as TajweedSession;
        },
      } as unknown as TajweedModel;

      modelInstance = nativeModel;
      return nativeModel;
    }

    const client = await getTajweedClient();
    const model = await client.model();
    if (model.reference && !referenceReady) {
      await model.reference.fetch();
      referenceReady = true;
    }
    modelInstance = model;
    return model;
  })().catch((error: unknown) => {
    modelPromise = null;
    modelInstance = null;
    throw error;
  });

  return modelPromise;
}

/** Reports cached model storage usage without triggering a model download. */
export async function getTajweedStorage(): Promise<TajweedStorageSummary> {
  if (await isNativeTajweedBackend()) {
    const info = await nativeTajweedStorage();
    const models = info.hasCachedModel
      ? [
          {
            version: info.modelVersion ?? "4.1.2",
            build: info.modelBuild ?? "",
            bytes: info.totalBytes,
          },
        ]
      : [];
    return {
      models,
      sharingQueueBytes: 0,
      totalModelBytes: info.totalBytes,
      hasCachedModel: info.hasCachedModel,
    };
  }
  const client = await getTajweedClient();
  const info = await client.storage();
  const totalModelBytes = info.models.reduce((sum, item) => sum + item.bytes, 0);
  return {
    models: info.models,
    sharingQueueBytes: info.sharingQueueBytes,
    totalModelBytes,
    hasCachedModel: info.models.length > 0,
  };
}

/** Removes cached model files from browser storage and resets the active model handle. */
export async function removeTajweedModels(): Promise<void> {
  if (await isNativeTajweedBackend()) {
    modelInstance = null;
    modelPromise = null;
    referenceReady = false;
    await nativeTajweedRemoveModels();
    return;
  }
  if (modelInstance) {
    await modelInstance.close();
    modelInstance = null;
    modelPromise = null;
    referenceReady = false;
  }
  const client = await getTajweedClient();
  await client.removeModels();
}

/** Maps SDK and configuration errors to clear Arabic user-facing feedback. */
export function mapTajweedErrorToArabic(error: unknown): TajweedUserError {
  if (error instanceof TajweedError) {
    return mapTajweedCodeToArabic({
      code: error.code,
      message: error.message,
      docs: error.docs ?? null,
      needs: error.errorCause?.needs ?? null,
      isNative: false,
    });
  }

  return mapUnknownTajweedErrorToArabic(error, {
    isWebConfigured: isTajweedFormerConfigured(),
  });
}
