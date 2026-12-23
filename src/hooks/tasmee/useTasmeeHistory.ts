import { useCallback, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import {
  deleteAllTasmeeSessions,
  listTasmeeSessions,
  listWeakSpots,
  type TasmeeSessionRecord,
  type WeakSpotRecord,
} from "@/lib/ipc";

export function useTasmeeHistory() {
  const [recentSessions, setRecentSessions] = useState<TasmeeSessionRecord[]>(
    [],
  );
  const [weakSpots, setWeakSpots] = useState<WeakSpotRecord[]>([]);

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

  const clearAllSavedSessions = useCallback(async () => {
    if (isTauri()) {
      await deleteAllTasmeeSessions();
    }
    setRecentSessions([]);
    setWeakSpots([]);
  }, []);

  return {
    recentSessions,
    weakSpots,
    refreshHistory,
    clearAllSavedSessions,
  };
}
