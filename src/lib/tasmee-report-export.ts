export interface FailureReportInput {
  readonly wordKey: string;
  readonly expectedText?: string;
  readonly expectedUnits?: readonly number[];
  readonly predictedText?: string;
  readonly predictedUnits?: readonly number[];
  readonly ruleClass: string;
  readonly severity: string;
  readonly startMs?: number;
  readonly endMs?: number;
  readonly isUncertain?: boolean;
  readonly snrDb?: number;
  readonly modelVersion?: string;
}

export interface FailureReportPayload {
  readonly schemaVersion: 1;
  readonly exportedAt: string;
  readonly modelVersion: string;
  readonly surah: number;
  readonly ayah: number;
  readonly wordNumber: number;
  readonly wordKey: string;
  readonly ruleClass: string;
  readonly severity: string;
  readonly expectedText?: string;
  readonly expectedUnits?: readonly number[];
  readonly predictedText?: string;
  readonly predictedUnits?: readonly number[];
  readonly startMs?: number;
  readonly endMs?: number;
  readonly cutStartMs?: number;
  readonly cutEndMs?: number;
  readonly isUncertain?: boolean;
  readonly snrDb?: number;
}

/**
 * Builds a privacy-safe JSON payload for opt-in reporting of suspected false alarms
 * upstream to Quran Lab. Contains no user identity, email, or device identifiers.
 */
export function buildFailureReportPayload(
  input: FailureReportInput,
  exportedAt = new Date().toISOString(),
): FailureReportPayload {
  const [surahStr, ayahStr, wordStr] = input.wordKey.split(":");
  const surah = Number(surahStr) || 0;
  const ayah = Number(ayahStr) || 0;
  const wordNumber = Number(wordStr) || 0;
  const cutStartMs =
    input.startMs !== undefined ? Math.max(0, input.startMs - 120) : undefined;
  const cutEndMs = input.endMs !== undefined ? input.endMs + 220 : undefined;

  return {
    schemaVersion: 1,
    exportedAt,
    modelVersion: input.modelVersion ?? "unknown",
    surah,
    ayah,
    wordNumber,
    wordKey: input.wordKey,
    ruleClass: input.ruleClass,
    severity: input.severity,
    expectedText: input.expectedText,
    expectedUnits: input.expectedUnits ? [...input.expectedUnits] : undefined,
    predictedText: input.predictedText,
    predictedUnits: input.predictedUnits ? [...input.predictedUnits] : undefined,
    startMs: input.startMs,
    endMs: input.endMs,
    cutStartMs,
    cutEndMs,
    isUncertain: input.isUncertain,
    snrDb: input.snrDb,
  };
}

export function downloadFailureReportJson(payload: FailureReportPayload): void {
  const filename = `matloo-tasmee-report-${payload.surah}-${payload.ayah}-${payload.wordNumber}-${payload.ruleClass}.json`;
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
