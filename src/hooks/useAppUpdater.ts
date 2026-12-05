import { useCallback, useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { isTauri } from "@tauri-apps/api/core";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";

export type UpdateState =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "up_to_date" }
  | { status: "available"; update: Update }
  | {
      status: "downloading";
      version: string;
      downloadedBytes: number;
      totalBytes: number | null;
    }
  | { status: "installing"; version: string }
  | { status: "installed"; version: string }
  | { status: "error"; message: string };

export interface UseAppUpdaterResult {
  currentVersion: string;
  state: UpdateState;
  availableUpdate: Update | null;
  isBannerDismissed: boolean;
  dismissBanner: () => void;
  checkForUpdates: () => Promise<void>;
  installAvailableUpdate: (update: Update) => Promise<void>;
  relaunchApp: () => Promise<void>;
}

const BACKGROUND_CHECK_DELAY_MS = 1500;

function errorMessage(err: unknown, fallback: string): string {
  if (typeof err === "string" && err.trim().length > 0) return err;
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  return fallback;
}

export function useAppUpdater(): UseAppUpdaterResult {
  const [currentVersion, setCurrentVersion] = useState<string>("");
  const [state, setState] = useState<UpdateState>({ status: "idle" });
  const [availableUpdate, setAvailableUpdate] = useState<Update | null>(null);
  const [isBannerDismissed, setIsBannerDismissed] = useState<boolean>(false);

  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    getVersion()
      .then((version) => {
        if (active) setCurrentVersion(version);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Silent background check once on startup.
  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    const timerId = window.setTimeout(() => {
      check()
        .then((update) => {
          if (!active) return;
          if (update) {
            setAvailableUpdate(update);
            setState((prev) =>
              prev.status === "idle" ? { status: "available", update } : prev,
            );
          }
        })
        .catch(() => {
          // Stay silent on offline/background check failures.
        });
    }, BACKGROUND_CHECK_DELAY_MS);

    return () => {
      active = false;
      window.clearTimeout(timerId);
    };
  }, []);

  const checkForUpdates = useCallback(async () => {
    if (!isTauri()) {
      setState({
        status: "error",
        message: "التحقق من التحديثات متاح في تطبيق سطح المكتب فقط.",
      });
      return;
    }

    setState({ status: "checking" });
    try {
      const update = await check();
      if (update) {
        setAvailableUpdate(update);
        setIsBannerDismissed(false);
        setState({ status: "available", update });
      } else {
        setAvailableUpdate(null);
        setState({ status: "up_to_date" });
      }
    } catch (err) {
      setState({
        status: "error",
        message: errorMessage(err, "تعذر التحقق من التحديثات."),
      });
    }
  }, []);

  const installAvailableUpdate = useCallback(async (update: Update) => {
    let downloadedBytes = 0;
    let totalBytes: number | null = null;
    setState({
      status: "downloading",
      version: update.version,
      downloadedBytes: 0,
      totalBytes: null,
    });

    try {
      await update.downloadAndInstall((event) => {
        switch (event.event) {
          case "Started":
            totalBytes = event.data.contentLength ?? null;
            setState({
              status: "downloading",
              version: update.version,
              downloadedBytes,
              totalBytes,
            });
            break;
          case "Progress":
            downloadedBytes += event.data.chunkLength;
            setState({
              status: "downloading",
              version: update.version,
              downloadedBytes,
              totalBytes,
            });
            break;
          case "Finished":
            setState({
              status: "installing",
              version: update.version,
            });
            break;
        }
      });
      setAvailableUpdate(null);
      setState({ status: "installed", version: update.version });
    } catch (err) {
      setState({
        status: "error",
        message: errorMessage(err, "تعذر تنزيل التحديث وتثبيته."),
      });
    }
  }, []);

  const relaunchApp = useCallback(async () => {
    try {
      await relaunch();
    } catch (err) {
      setState({
        status: "error",
        message: errorMessage(err, "يرجى إعادة تشغيل التطبيق يدوياً."),
      });
    }
  }, []);

  const dismissBanner = useCallback(() => {
    setIsBannerDismissed(true);
  }, []);

  return {
    currentVersion,
    state,
    availableUpdate,
    isBannerDismissed,
    dismissBanner,
    checkForUpdates,
    installAvailableUpdate,
    relaunchApp,
  };
}
