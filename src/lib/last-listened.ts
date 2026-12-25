export interface LastListenedAyah {
  readonly surah: number;
  readonly ayah: number;
  readonly page: number;
  readonly reciterName: string | null;
  readonly updatedAt: number;
}

export const LAST_LISTENED_STORAGE_KEY = "matloo.lastListenedAyah.v1";

function isPositiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

export function parseLastListenedAyah(raw: string | null): LastListenedAyah | null {
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<LastListenedAyah> | null;
    if (!parsed || typeof parsed !== "object") {
      return null;
    }
    if (
      !isPositiveInt(parsed.surah) ||
      parsed.surah > 114 ||
      !isPositiveInt(parsed.ayah) ||
      !isPositiveInt(parsed.page) ||
      parsed.page > 604
    ) {
      return null;
    }
    return {
      surah: parsed.surah,
      ayah: parsed.ayah,
      page: parsed.page,
      reciterName: typeof parsed.reciterName === "string" ? parsed.reciterName : null,
      updatedAt:
        typeof parsed.updatedAt === "number" && Number.isFinite(parsed.updatedAt)
          ? parsed.updatedAt
          : 0,
    };
  } catch {
    return null;
  }
}

export function saveLastListenedAyah(
  entry: LastListenedAyah,
  storage: Pick<Storage, "setItem"> | null | undefined =
    typeof window !== "undefined" ? window.localStorage : null,
): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(LAST_LISTENED_STORAGE_KEY, JSON.stringify(entry));
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}
