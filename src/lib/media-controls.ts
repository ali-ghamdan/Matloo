export const MEDIA_CONTROL_EVENT = "audio-media-control" as const;

export const MEDIA_CONTROL_ACTIONS = [
  "play",
  "pause",
  "toggle",
  "stop",
  "next",
  "previous",
] as const;

export type MediaControlAction = (typeof MEDIA_CONTROL_ACTIONS)[number];

const MEDIA_CONTROL_ACTION_SET: ReadonlySet<string> = new Set(
  MEDIA_CONTROL_ACTIONS,
);

export function parseMediaControlAction(
  action: unknown,
): MediaControlAction | null {
  return typeof action === "string" && MEDIA_CONTROL_ACTION_SET.has(action)
    ? (action as MediaControlAction)
    : null;
}

/** Only active players receive transport actions; a loading player still accepts Stop. */
export function shouldHandleMediaControlAction(
  status: string,
  action: unknown,
): boolean {
  const parsed = parseMediaControlAction(action);
  if (!parsed) return false;
  if (status === "loading") return parsed === "stop";
  return status === "playing" || status === "paused";
}

/** Dispatch one validated native media action to at most one mapped handler. */
export function dispatchMediaControlAction(
  action: unknown,
  handlers: Partial<Record<MediaControlAction, () => void>>,
): boolean {
  const parsed = parseMediaControlAction(action);
  if (!parsed) return false;
  const handler = handlers[parsed];
  if (!handler) return false;
  handler();
  return true;
}
