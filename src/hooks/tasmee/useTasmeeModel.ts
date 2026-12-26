import { useCallback, useState } from "react";
import type { CalibrationContextSummary } from "@/lib/tasmee-feedback";
import { isAndroidRuntime } from "@/lib/platform";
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
import type { ModelStatus } from "./tasmee-types";

export function useTasmeeModel() {
  const [modelStatus, setModelStatus] = useState<ModelStatus>("idle");
  const [downloadProgress, setDownloadProgress] =
    useState<TajweedDownloadProgress | null>(null);
  const [storageSummary, setStorageSummary] =
    useState<TajweedStorageSummary | null>(null);
  const [modelError, setModelError] = useState<TajweedUserError | null>(null);
  const [calibrationSummary, setCalibrationSummary] =
    useState<CalibrationContextSummary | null>(null);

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
                fix: isAndroidRuntime()
                  ? "أضف QURANLAB_KEY_MOBILE في ملف .env.quranlab."
                  : "أضف QURANLAB_KEY في ملف .env.quranlab.",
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

  return {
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
  };
}
