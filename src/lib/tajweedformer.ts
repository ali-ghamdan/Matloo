import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  TajweedClient,
  TajweedError,
  type TajweedChunk,
  type TajweedClientOptions,
  type TajweedDiagnosis,
  type TajweedHeads,
  type TajweedModel,
  type TajweedSession,
} from "@quran-lab/tajweedformer";
import {
  nativeTajweedCancelSession,
  nativeTajweedDiagnose,
  nativeTajweedFinishSession,
  nativeTajweedIsSupported,
  nativeTajweedOpenModel,
  nativeTajweedPrefetch,
  nativeTajweedReferenceUnits,
  nativeTajweedRemoveModels,
  nativeTajweedReportRecited,
  nativeTajweedStartSession,
  nativeTajweedStorage,
} from "@/lib/ipc";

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

export interface TajweedUserError {
  code: string;
  titleAr: string;
  messageAr: string;
  retryable: boolean;
  docsUrl: string | null;
}

export interface TajweedSampleRunResult {
  clipName: string;
  durationMs: number;
  decodedText: string;
  wordCount: number;
  chunkCount: number;
}

let clientPromise: Promise<TajweedClient> | null = null;
let clientInstance: TajweedClient | null = null;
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
      clientInstance = client;
      return client;
    })
    .catch((error: unknown) => {
      clientPromise = null;
      clientInstance = null;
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
        version: summary.models[0]?.version ?? "4.0.3",
        build: summary.models[0]?.build ?? "",
        bytes: summary.totalModelBytes,
      } as unknown as TajweedPrefetchResult;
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
        reference: info.hasReference
          ? {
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
            }
          : null,
        sampleClips: [],
        close: async () => {},
        listen: async (options?: {
          context?: string;
          heads?: readonly string[];
        }) => {
          const queue: TajweedChunk[] = [];
          let resolver: ((res: IteratorResult<TajweedChunk>) => void) | null =
            null;
          let ended = false;

          const unlisten = await listen<TajweedChunk>("tasmee:chunk", (ev) => {
            if (resolver) {
              const r = resolver;
              resolver = null;
              r({ value: ev.payload, done: false });
            } else {
              queue.push(ev.payload);
            }
          });

          const headsArg = options?.heads?.length
            ? options.heads.join(",")
            : null;
          await nativeTajweedStartSession(options?.context ?? null, headsArg);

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

          const closeQueue = () => {
            ended = true;
            unlisten();
            if (resolver) {
              const r = resolver;
              resolver = null;
              r({
                value: undefined as unknown as TajweedChunk,
                done: true,
              });
            }
          };

          const session = {
            chunks,
            finish: async (): Promise<TajweedHeads> => {
              const res = await nativeTajweedFinishSession();
              closeQueue();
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
            version: info.modelVersion ?? "4.0.3",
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

/** Returns a structured SDK diagnostic snapshot safe for support/debugging. */
export async function diagnoseTajweedClient(): Promise<TajweedDiagnosis> {
  if (await isNativeTajweedBackend()) {
    const raw = await nativeTajweedDiagnose();
    return JSON.parse(raw) as TajweedDiagnosis;
  }
  const client = await getTajweedClient();
  return client.diagnose();
}

/**
 * Runs one of the model's built-in self-test audio clips through `model.listen`
 * for headless/no-microphone verification.
 */
export async function runTajweedSampleClip(
  clipIndex = 0,
  onChunk?: (chunk: TajweedChunk) => void,
): Promise<TajweedSampleRunResult> {
  const model = await getTajweedModel();
  const clip = model.sampleClips[clipIndex];
  if (!clip) {
    throw new Error(`Sample clip index ${clipIndex} is not available.`);
  }

  const session = await model.listen({
    from: clip,
    pace: "fast",
  });

  let chunkCount = 0;
  let decodedText = "";
  let wordCount = 0;

  for await (const chunk of session.chunks) {
    chunkCount += 1;
    decodedText = chunk.decoded.text;
    wordCount = chunk.decoded.words.length;
    onChunk?.(chunk);
  }

  return {
    clipName: clip.name,
    durationMs: clip.durationMs,
    decodedText,
    wordCount,
    chunkCount,
  };
}

/** Maps SDK and configuration errors to clear Arabic user-facing feedback. */
export function mapTajweedErrorToArabic(error: unknown): TajweedUserError {
  if (error instanceof TajweedError) {
    const docsUrl = error.docs ?? null;
    switch (error.code) {
      case "needs_connection":
        return {
          code: error.code,
          titleAr:
            error.errorCause?.needs === "lease"
              ? "يلزم الاتصال بالإنترنت للتجديد"
              : "يلزم الاتصال بالإنترنت للتنزيل الأول",
          messageAr:
            error.errorCause?.needs === "lease"
              ? "النموذج محفوظ محلياً لكنه يحتاج اتصالاً مؤقتاً للتحقق من الصلاحية ثم يعود للعمل دون إنترنت."
              : "يتطلب التسميع الذكي تنزيل نموذج TajweedFormer v4 (~55.5 ميجابايت) لمرة واحدة، وبعدها يعمل دون إنترنت.",
          retryable: true,
          docsUrl,
        };
      case "invalid_key":
        return {
          code: error.code,
          titleAr: "مفتاح Quran Lab غير صالح",
          messageAr:
            "تعذّر التحقق من مفتاح التشغيل (QURANLAB_KEY_WEB). تأكد من صلاحية المفتاح في ملف .env.quranlab.",
          retryable: false,
          docsUrl,
        };
      case "server_rejected":
        return {
          code: error.code,
          titleAr: "تم رفض صلاحية التطبيق",
          messageAr:
            "رفض خادم Quran Lab هذا الأصل أو التطبيق. تأكد من إعدادات المفتاح والأصول المسموح بها في البوابة.",
          retryable: false,
          docsUrl,
        };
      case "microphone_denied":
        return {
          code: error.code,
          titleAr: "تم رفض إذن الميكروفون",
          messageAr:
            "امنح تطبيق متلو إذن الوصول إلى الميكروفون من إعدادات النظام لبدء التسميع.",
          retryable: true,
          docsUrl,
        };
      case "microphone_unavailable":
        return {
          code: error.code,
          titleAr: "لا يوجد ميكروفون متاح",
          messageAr:
            "لم يتم العور على جهاز إدخال صوتي متصل. وصّل ميكروفوناً ثم حاول مرة أخرى.",
          retryable: true,
          docsUrl,
        };
      case "storage_full":
        return {
          code: error.code,
          titleAr: "مساحة التخزين غير كافية",
          messageAr:
            "لا توجد مساحة كافية لحفظ نموذج التسميع (~70 ميجابايت). حرّر بعض المساحة ثم أعد المحاولة.",
          retryable: true,
          docsUrl,
        };
      case "download_failed":
        return {
          code: error.code,
          titleAr: "تعذّر إكمال التنزيل",
          messageAr:
            "انقطع تنزيل نموذج التسميع. يمكنك إعادة المحاولة وسيستكمل التنزيل من حيث توقف.",
          retryable: true,
          docsUrl,
        };
      case "sdk_too_old":
        return {
          code: error.code,
          titleAr: "يتطلب تحديث التطبيق",
          messageAr:
            "إصدار حزمة التسميع قديم ولم يعد مدعوماً. يرجى تحديث متلو إلى أحدث إصدار.",
          retryable: false,
          docsUrl,
        };
      default:
        return {
          code: error.code,
          titleAr: "حدث خطأ في محرك التسميع",
          messageAr:
            error.message || "تعذّر تشغيل محرك التسميع الذكي. أعد المحاولة لاحقاً.",
          retryable: true,
          docsUrl,
        };
    }
  }

  if (!isTajweedFormerConfigured()) {
    return {
      code: "missing_key",
      titleAr: "مفتاح التسميع غير مهيّأ",
      messageAr:
        "أضف QURANLAB_KEY_WEB إلى ملف .env.quranlab في جذر المشروع لتفعيل التسميع الذكي.",
      retryable: false,
      docsUrl: "https://sdk.quranlab.ai/docs/quickstart/web",
    };
  }

  const fallbackMessage =
    error instanceof Error ? error.message : "حدث خطأ غير متوقع في محرك التسميع.";
  return {
    code: "unknown",
    titleAr: "تعذّر تشغيل التسميع الذكي",
    messageAr: fallbackMessage,
    retryable: true,
    docsUrl: null,
  };
}

/** Cleanly closes the open model and client handles. */
export async function disposeTajweedClient(): Promise<void> {
  if (modelInstance) {
    await modelInstance.close();
    modelInstance = null;
  }
  modelPromise = null;
  referenceReady = false;

  if (clientInstance) {
    await clientInstance.close();
    clientInstance = null;
  }
  clientPromise = null;
}
