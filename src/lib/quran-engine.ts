import { QvpEngine, type QvpPage } from "@quran.ws/engine";
import qvpWasmUrl from "@quran.ws/engine/qvp_ffi.wasm?url";
import { readResourcePage } from "@/lib/ipc";

export const MUSHAF_MIN_PAGE = 1;
export const MUSHAF_MAX_PAGE = 604;
export const MUSHAF_VIEWBOX_WIDTH = 345;
export const MUSHAF_VIEWBOX_HEIGHT = 550;
export const MUSHAF_ASPECT_RATIO = MUSHAF_VIEWBOX_WIDTH / MUSHAF_VIEWBOX_HEIGHT;

/** Matches `--mushaf-ink` (`oklch(0.9269 0.019 83.1)` / `#EDE6D9`) in `src/index.css`. */
export const MUSHAF_INK_HEX = "#EDE6D9";

const PAGE_CACHE_LIMIT = 12;

interface CachedPageEntry {
  page: QvpPage;
  refCount: number;
  lastUsed: number;
}

let enginePromise: Promise<QvpEngine> | null = null;
let engineInstance: QvpEngine | null = null;
let usageCounter = 0;
let activeMushafId = "hafs";

const pageCache = new Map<number, CachedPageEntry>();
const pendingPages = new Map<number, Promise<QvpPage>>();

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
  for (const entry of pageCache.values()) {
    entry.page.free();
  }
  pageCache.clear();
  pendingPages.clear();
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
  if (pageCache.size <= PAGE_CACHE_LIMIT) {
    return;
  }

  const evictable = Array.from(pageCache.entries())
    .filter(([, entry]) => entry.refCount <= 0)
    .sort(([, a], [, b]) => a.lastUsed - b.lastUsed);

  for (const [pageNumber, entry] of evictable) {
    if (pageCache.size <= PAGE_CACHE_LIMIT) {
      break;
    }
    entry.page.free();
    pageCache.delete(pageNumber);
  }
}

/**
 * Acquires a decoded `QvpPage` for `pageNumber` (1..604) and increments its
 * active reference count. Callers must pair every resolved acquisition with
 * `releaseMushafPage(pageNumber)` on unmount or page change.
 */
export async function acquireMushafPage(pageNumber: number): Promise<QvpPage> {
  const safePage = clampMushafPage(pageNumber);
  const targetMushafId = activeMushafId;

  const cached = pageCache.get(safePage);
  if (cached) {
    cached.refCount += 1;
    cached.lastUsed = ++usageCounter;
    return cached.page;
  }

  let loader = pendingPages.get(safePage);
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
    pendingPages.set(safePage, loader);
  }

  try {
    const page = await loader;
    const existing = pageCache.get(safePage);
    if (existing) {
      existing.refCount += 1;
      existing.lastUsed = ++usageCounter;
      return existing.page;
    }

    pageCache.set(safePage, {
      page,
      refCount: 1,
      lastUsed: ++usageCounter,
    });
    evictUnusedPages();
    return page;
  } finally {
    if (pendingPages.get(safePage) === loader) {
      pendingPages.delete(safePage);
    }
  }
}

export function releaseMushafPage(pageNumber: number): void {
  const safePage = clampMushafPage(pageNumber);
  const entry = pageCache.get(safePage);
  if (!entry) {
    return;
  }
  entry.refCount = Math.max(0, entry.refCount - 1);
  entry.lastUsed = ++usageCounter;
  evictUnusedPages();
}

export async function findAyahPageInActiveMushaf(
  surah: number,
  ayah: number,
  hintPage: number,
): Promise<number> {
  const safeHint = clampMushafPage(hintPage);
  if (activeMushafId === "hafs") {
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
      page = await acquireMushafPage(candidatePage);
      if (page.ayahs.some((frag) => frag.surah === surah && frag.ayah === ayah)) {
        return candidatePage;
      }
    } catch {
      // Ignore missing/unreadable candidate pages and continue checking neighbors.
    } finally {
      if (page) {
        releaseMushafPage(candidatePage);
      }
    }
  }

  return safeHint;
}

export async function getSurahsOnActiveMushafPage(
  pageNumber: number,
): Promise<number[]> {
  const safePage = clampMushafPage(pageNumber);
  let page: QvpPage | null = null;
  try {
    page = await acquireMushafPage(safePage);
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
      releaseMushafPage(safePage);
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
