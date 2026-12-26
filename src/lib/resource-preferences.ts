export interface ResourcePreferences {
  wifiOnlyDownloads: boolean;
}

export interface ResourceByteEntry {
  readonly type: string;
  readonly bytesOnDisk: number;
}

export interface ResourceStorageBreakdown {
  totalBytes: number;
  mushafBytes: number;
  tafsirBytes: number;
  recitationsBytes: number;
  tasmeeBytes: number;
}

export const RESOURCE_PREFERENCES_STORAGE_KEY =
  "matloo.resourcePreferences.v1";

export const DEFAULT_RESOURCE_PREFERENCES: ResourcePreferences = {
  wifiOnlyDownloads: false,
};

function sanitizeBytes(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

export function parseResourcePreferences(
  raw: string | null,
): ResourcePreferences {
  if (!raw) {
    return { ...DEFAULT_RESOURCE_PREFERENCES };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<ResourcePreferences> | null;
    if (!parsed || typeof parsed !== "object") {
      return { ...DEFAULT_RESOURCE_PREFERENCES };
    }
    return {
      wifiOnlyDownloads:
        typeof parsed.wifiOnlyDownloads === "boolean"
          ? parsed.wifiOnlyDownloads
          : DEFAULT_RESOURCE_PREFERENCES.wifiOnlyDownloads,
    };
  } catch {
    return { ...DEFAULT_RESOURCE_PREFERENCES };
  }
}

export function loadResourcePreferences(
  storage?: Pick<Storage, "getItem"> | null,
): ResourcePreferences {
  const target =
    storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
  if (!target) {
    return { ...DEFAULT_RESOURCE_PREFERENCES };
  }
  try {
    return parseResourcePreferences(
      target.getItem(RESOURCE_PREFERENCES_STORAGE_KEY),
    );
  } catch {
    return { ...DEFAULT_RESOURCE_PREFERENCES };
  }
}

export function saveResourcePreferences(
  prefs: ResourcePreferences,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  const target =
    storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
  if (!target) {
    return;
  }
  try {
    target.setItem(RESOURCE_PREFERENCES_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota or private-mode failures.
  }
}

export function computeResourceStorageSummary(
  resources: readonly ResourceByteEntry[],
  tasmeeModelBytes = 0,
): ResourceStorageBreakdown {
  let mushafBytes = 0;
  let tafsirBytes = 0;
  let recitationsBytes = 0;

  for (const item of resources) {
    const bytes = sanitizeBytes(item.bytesOnDisk);
    if (bytes === 0) {
      continue;
    }
    if (item.type === "mushaf") {
      mushafBytes += bytes;
    } else if (item.type === "tafsir") {
      tafsirBytes += bytes;
    } else if (item.type === "recitations") {
      recitationsBytes += bytes;
    }
  }

  const tasmeeBytes = sanitizeBytes(tasmeeModelBytes);
  const totalBytes = mushafBytes + tafsirBytes + recitationsBytes + tasmeeBytes;

  return {
    totalBytes,
    mushafBytes,
    tafsirBytes,
    recitationsBytes,
    tasmeeBytes,
  };
}
