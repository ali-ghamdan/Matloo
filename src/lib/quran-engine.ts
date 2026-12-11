import { QvpEngine, type QvpPage } from "@quran.ws/engine";
import qvpWasmUrl from "@quran.ws/engine/qvp_ffi.wasm?url";
import { readResourcePage } from "@/lib/ipc";
import { getMushafInkHexForTheme, type ResolvedTheme } from "@/lib/display-settings";

export const MUSHAF_MIN_PAGE = 1;
export const MUSHAF_MAX_PAGE = 604;
export const MUSHAF_VIEWBOX_WIDTH = 345;
export const MUSHAF_VIEWBOX_HEIGHT = 550;
export const MUSHAF_ASPECT_RATIO = MUSHAF_VIEWBOX_WIDTH / MUSHAF_VIEWBOX_HEIGHT;

/** Matches `--mushaf-ink` (`oklch(0.9269 0.019 83.1)` / `#EDE6D9`) in `src/index.css`. */
export const MUSHAF_INK_HEX = "#EDE6D9";

export function getCurrentMushafInkHex(): string {
  if (typeof document === "undefined") {
    return MUSHAF_INK_HEX;
  }
  const theme = document.documentElement.dataset.theme;
  if (theme === "light" || theme === "sepia" || theme === "dark") {
    return getMushafInkHexForTheme(theme as ResolvedTheme);
  }
  return MUSHAF_INK_HEX;
}

const PAGE_CACHE_LIMIT = 12;

interface CachedPageEntry {
  mushafId: string;
  pageNumber: number;
  page: QvpPage;
  refCount: number;
  lastUsed: number;
}

let enginePromise: Promise<QvpEngine> | null = null;
let engineInstance: QvpEngine | null = null;
let usageCounter = 0;
let activeMushafId = "hafs";

const pageCache = new Map<string, CachedPageEntry>();
const pendingPages = new Map<string, Promise<QvpPage>>();

function pageCacheKey(mushafId: string, pageNumber: number): string {
  return `${mushafId}:${pageNumber}`;
}

export function clampMushafPage(page: number): number {
  if (!Number.isFinite(page)) {
    return MUSHAF_MIN_PAGE;
  }
  return Math.min(MUSHAF_MAX_PAGE, Math.max(MUSHAF_MIN_PAGE, Math.trunc(page)));
}

export function formatPageFileName(page: number): string {
  const safePage = clampMushafPage(page);
  return `${String(safePage).padStart(3, "0")}.qvp`;
}

export function getEngineActiveMushaf(): string {
  return activeMushafId;
}

export function setEngineActiveMushaf(mushafId: string): void {
  const normalized = mushafId.trim() || "hafs";
  if (normalized === activeMushafId) {
    return;
  }
  activeMushafId = normalized;
  for (const [key, entry] of pageCache.entries()) {
    if (entry.mushafId !== activeMushafId && entry.refCount <= 0) {
      entry.page.free();
      pageCache.delete(key);
    }
  }
}

export function getQuranEngine(): Promise<QvpEngine> {
  if (enginePromise) {
    return enginePromise;
  }

  enginePromise = (async () => {
    const response = await fetch(qvpWasmUrl);
    if (!response.ok) {
      throw new Error(`Failed to load local qvp_ffi.wasm (${response.status})`);
    }
    const wasmBytes = new Uint8Array(await response.arrayBuffer());
    const engine = await QvpEngine.init(wasmBytes);
    engineInstance = engine;
    return engine;
  })().catch((error: unknown) => {
    enginePromise = null;
    engineInstance = null;
    throw error;
  });

  return enginePromise;
}

function evictUnusedPages(): void {
  for (const [key, entry] of pageCache.entries()) {
    if (entry.mushafId !== activeMushafId && entry.refCount <= 0) {
      entry.page.free();
      pageCache.delete(key);
    }
  }

  if (pageCache.size <= PAGE_CACHE_LIMIT) {
    return;
  }

  const evictable = Array.from(pageCache.entries())
    .filter(([, entry]) => entry.refCount <= 0)
    .sort(([, a], [, b]) => a.lastUsed - b.lastUsed);

  for (const [key, entry] of evictable) {
    if (pageCache.size <= PAGE_CACHE_LIMIT) {
      break;
    }
    entry.page.free();
    pageCache.delete(key);
  }
}

/**
 * Acquires a decoded `QvpPage` for `pageNumber` (1..604) and increments its
 * active reference count. Callers must pair every resolved acquisition with
 * `releaseMushafPage(pageNumber, mushafId)` on unmount or page change.
 */
export async function acquireMushafPage(
  pageNumber: number,
  mushafId: string = activeMushafId,
): Promise<QvpPage> {
  const safePage = clampMushafPage(pageNumber);
  const targetMushafId = mushafId.trim() || "hafs";
  const cacheKey = pageCacheKey(targetMushafId, safePage);

  const cached = pageCache.get(cacheKey);
  if (cached) {
    cached.refCount += 1;
    cached.lastUsed = ++usageCounter;
    return cached.page;
  }

  let loader = pendingPages.get(cacheKey);
  if (!loader) {
    loader = (async () => {
      const engine = await getQuranEngine();
      let bytes: Uint8Array;
      if (targetMushafId === "hafs") {
        const response = await fetch(`/mushaf/${formatPageFileName(safePage)}`);
        if (!response.ok) {
          throw new Error(
            `Failed to load local Mushaf page ${safePage} (${response.status})`,
          );
        }
        bytes = new Uint8Array(await response.arrayBuffer());
      } else {
        bytes = await readResourcePage(targetMushafId, safePage);
        if (bytes.byteLength === 0) {
          throw new Error(
            `Empty QVP payload for mushaf '${targetMushafId}' page ${safePage}`,
          );
        }
      }

      const page = engine.loadPage(bytes);
      page.setDefaultColor(MUSHAF_INK_HEX);
      page.buildPaths();
      return page;
    })();
    pendingPages.set(cacheKey, loader);
  }

  try {
    const page = await loader;
    const existing = pageCache.get(cacheKey);
    if (existing) {
      existing.refCount += 1;
      existing.lastUsed = ++usageCounter;
      return existing.page;
    }

    pageCache.set(cacheKey, {
      mushafId: targetMushafId,
      pageNumber: safePage,
      page,
      refCount: 1,
      lastUsed: ++usageCounter,
    });
    evictUnusedPages();
    return page;
  } finally {
    if (pendingPages.get(cacheKey) === loader) {
      pendingPages.delete(cacheKey);
    }
  }
}

export function releaseMushafPage(
  pageNumber: number,
  mushafId: string = activeMushafId,
): void {
  const safePage = clampMushafPage(pageNumber);
  const targetMushafId = mushafId.trim() || "hafs";
  const cacheKey = pageCacheKey(targetMushafId, safePage);
  const entry = pageCache.get(cacheKey);
  if (!entry) {
    return;
  }
  entry.refCount = Math.max(0, entry.refCount - 1);
  entry.lastUsed = ++usageCounter;
  if (entry.refCount <= 0 && entry.mushafId !== activeMushafId) {
    entry.page.free();
    pageCache.delete(cacheKey);
    return;
  }
  evictUnusedPages();
}

export async function findAyahPageInActiveMushaf(
  surah: number,
  ayah: number,
  hintPage: number,
): Promise<number> {
  const safeHint = clampMushafPage(hintPage);
  const targetMushafId = activeMushafId;
  if (targetMushafId === "hafs") {
    return safeHint;
  }

  const candidates = Array.from(
    new Set(
      [safeHint, safeHint - 1, safeHint + 1, safeHint - 2, safeHint + 2].map(
        clampMushafPage,
      ),
    ),
  );

  for (const candidatePage of candidates) {
    let page: QvpPage | null = null;
    try {
      page = await acquireMushafPage(candidatePage, targetMushafId);
      if (page.ayahs.some((frag) => frag.surah === surah && frag.ayah === ayah)) {
        return candidatePage;
      }
    } catch {
      // Ignore missing/unreadable candidate pages and continue checking neighbors.
    } finally {
      if (page) {
        releaseMushafPage(candidatePage, targetMushafId);
      }
    }
  }

  return safeHint;
}

export async function getSurahsOnActiveMushafPage(
  pageNumber: number,
): Promise<number[]> {
  const safePage = clampMushafPage(pageNumber);
  const targetMushafId = activeMushafId;
  let page: QvpPage | null = null;
  try {
    page = await acquireMushafPage(safePage, targetMushafId);
    const seen = new Set<number>();
    const out: number[] = [];
    for (const frag of page.ayahs) {
      if (!seen.has(frag.surah)) {
        seen.add(frag.surah);
        out.push(frag.surah);
      }
    }
    return out;
  } finally {
    if (page) {
      releaseMushafPage(safePage, targetMushafId);
    }
  }
}

export function disposeQuranEngine(): void {
  for (const entry of pageCache.values()) {
    entry.page.free();
  }
  pageCache.clear();
  pendingPages.clear();
  if (engineInstance) {
    engineInstance.free();
    engineInstance = null;
  }
  enginePromise = null;
}
