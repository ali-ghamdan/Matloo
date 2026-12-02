import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { SURAHS } from "@/data/quran-metadata";
import { getAyahRange, type BookmarkWithItems } from "@/lib/ipc";
import { expandAyahRange } from "@/lib/tasmee-reference";

export interface SelectedAyah {
  surah: number;
  ayah: number;
  page: number;
}

export interface PageBookmarkHighlight {
  ayahKey: string;
  color: string;
}

export function toAyahKey(surah: number, ayah: number): string {
  return `${surah}:${ayah}`;
}

export function parseAyahKey(
  ayahKey: string,
): { surah: number; ayah: number } | null {
  const [rawSurah, rawAyah] = ayahKey.split(":");
  const surah = Number.parseInt(rawSurah ?? "", 10);
  const ayah = Number.parseInt(rawAyah ?? "", 10);
  if (
    !Number.isInteger(surah) ||
    !Number.isInteger(ayah) ||
    surah < 1 ||
    surah > 114 ||
    ayah < 1
  ) {
    return null;
  }
  return { surah, ayah };
}

export function compareAyahs(a: SelectedAyah, b: SelectedAyah): number {
  if (a.surah !== b.surah) {
    return a.surah - b.surah;
  }
  return a.ayah - b.ayah;
}

/**
 * Applies a two-digit hex alpha suffix (default `"2B"`, ~16.9%, within
 * DESIGN.md's 14%–20% range) to a hex color for subtle canvas band tints.
 */
export function withHexAlpha(hex: string, alphaHex = "2B"): string {
  const trimmed = hex.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return `${trimmed}${alphaHex}`;
  }
  if (/^#[0-9a-fA-F]{8}$/.test(trimmed)) {
    return `${trimmed.slice(0, 7)}${alphaHex}`;
  }
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const r = trimmed[1];
    const g = trimmed[2];
    const b = trimmed[3];
    return `#${r}${r}${g}${g}${b}${b}${alphaHex}`;
  }
  return `#4BB58E${alphaHex}`;
}

/**
 * Computes deduplicated bookmark highlights for a given Mushaf page so
 * overlapping bookmarks never stack alpha above the subtle 14%–20% range.
 * Most recently updated bookmarks take precedence when multiple cover an ayah.
 */
export function getPageBookmarkHighlights(
  bookmarks: readonly BookmarkWithItems[],
  pageNumber: number,
): PageBookmarkHighlight[] {
  const sortedBookmarks = [...bookmarks].sort(
    (a, b) => a.updatedAt - b.updatedAt || a.id - b.id,
  );
  const byAyahKey = new Map<string, string>();

  for (const bookmark of sortedBookmarks) {
    for (const item of bookmark.items) {
      if (item.page === pageNumber) {
        byAyahKey.set(toAyahKey(item.surah, item.ayah), bookmark.color);
      }
    }
  }

  return Array.from(byAyahKey.entries()).map(([ayahKey, color]) => ({
    ayahKey,
    color,
  }));
}

function buildFallbackRange(
  start: SelectedAyah,
  end: SelectedAyah,
): SelectedAyah[] {
  const [from, to] = compareAyahs(start, end) <= 0 ? [start, end] : [end, start];
  const refs = expandAyahRange({
    startSurah: from.surah,
    startAyah: from.ayah,
    endSurah: to.surah,
    endAyah: to.ayah,
  });
  return refs.map((ref) => {
    let page = from.page;
    if (from.page !== to.page) {
      if (ref.surah === to.surah && ref.ayah === to.ayah) {
        page = to.page;
      } else if (ref.surah !== from.surah) {
        page = SURAHS[ref.surah - 1]?.startPage ?? from.page;
      }
    }
    return { surah: ref.surah, ayah: ref.ayah, page };
  });
}

export interface UseAyahSelectionResult {
  selectedAyahs: SelectedAyah[];
  selectedAyahKeySet: Set<string>;
  selectSingleAyah: (ayah: SelectedAyah) => void;
  selectRangeToAyah: (ayah: SelectedAyah) => void;
  ensureContextMenuSelection: (ayah: SelectedAyah) => SelectedAyah[];
  clearSelection: () => void;
}

export function useAyahSelection(): UseAyahSelectionResult {
  const [selectedAyahs, setSelectedAyahs] = useState<SelectedAyah[]>([]);
  const anchorAyahRef = useRef<SelectedAyah | null>(null);
  const rangeRequestIdRef = useRef<number>(0);

  const selectedAyahKeySet = useMemo(
    () => new Set(selectedAyahs.map((item) => toAyahKey(item.surah, item.ayah))),
    [selectedAyahs],
  );

  const selectSingleAyah = useCallback((ayah: SelectedAyah) => {
    rangeRequestIdRef.current += 1;
    anchorAyahRef.current = ayah;
    setSelectedAyahs([ayah]);
  }, []);

  const selectRangeToAyah = useCallback((target: SelectedAyah) => {
    const anchor = anchorAyahRef.current;
    if (!anchor) {
      rangeRequestIdRef.current += 1;
      anchorAyahRef.current = target;
      setSelectedAyahs([target]);
      return;
    }

    if (anchor.surah === target.surah && anchor.ayah === target.ayah) {
      rangeRequestIdRef.current += 1;
      setSelectedAyahs([anchor]);
      return;
    }

    const requestId = ++rangeRequestIdRef.current;

    if (!isTauri()) {
      setSelectedAyahs(buildFallbackRange(anchor, target));
      return;
    }

    getAyahRange(
      { surah: anchor.surah, ayah: anchor.ayah },
      { surah: target.surah, ayah: target.ayah },
    )
      .then((range) => {
        if (rangeRequestIdRef.current !== requestId) {
          return;
        }
        setSelectedAyahs(range.length > 0 ? range : buildFallbackRange(anchor, target));
      })
      .catch(() => {
        if (rangeRequestIdRef.current !== requestId) {
          return;
        }
        setSelectedAyahs(buildFallbackRange(anchor, target));
      });
  }, []);

  const ensureContextMenuSelection = useCallback(
    (ayah: SelectedAyah): SelectedAyah[] => {
      const targetKey = toAyahKey(ayah.surah, ayah.ayah);
      const alreadySelected = selectedAyahs.some(
        (item) => toAyahKey(item.surah, item.ayah) === targetKey,
      );
      if (alreadySelected) {
        return selectedAyahs;
      }
      rangeRequestIdRef.current += 1;
      anchorAyahRef.current = ayah;
      const next = [ayah];
      setSelectedAyahs(next);
      return next;
    },
    [selectedAyahs],
  );

  const clearSelection = useCallback(() => {
    rangeRequestIdRef.current += 1;
    anchorAyahRef.current = null;
    setSelectedAyahs((prev) => (prev.length === 0 ? prev : []));
  }, []);

  // Clear ayah selection on Escape when no modal/input consumes the key.
  useEffect(() => {
    if (selectedAyahs.length === 0) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        rangeRequestIdRef.current += 1;
        anchorAyahRef.current = null;
        setSelectedAyahs([]);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [selectedAyahs.length]);

  return {
    selectedAyahs,
    selectedAyahKeySet,
    selectSingleAyah,
    selectRangeToAyah,
    ensureContextMenuSelection,
    clearSelection,
  };
}
