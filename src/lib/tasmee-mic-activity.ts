export const MIC_STALL_THRESHOLD_MS = 4000;

/** True when chunks have stopped arriving for at least thresholdMs. */
export function isMicActivityStalled(
  lastChunkAtMs: number,
  nowMs: number,
  thresholdMs = MIC_STALL_THRESHOLD_MS,
): boolean {
  if (!Number.isFinite(lastChunkAtMs) || lastChunkAtMs <= 0) {
    return false;
  }
  if (!Number.isFinite(nowMs) || nowMs < lastChunkAtMs) {
    return false;
  }
  return nowMs - lastChunkAtMs >= thresholdMs;
}
