export interface NativeSessionEndState {
  readonly reason: string;
  readonly code?: string | null;
}

/** An SDK/native error end is not a completed recitation and must not be scored. */
export function isNativeSessionFailure(
  payload: NativeSessionEndState | null | undefined,
): boolean {
  return Boolean(
    payload &&
      (payload.reason === "error" ||
        (typeof payload.code === "string" && payload.code.trim().length > 0)),
  );
}
