import { useEffect, useMemo, useState } from "react";
import {
  clampMushafPage,
  MUSHAF_ASPECT_RATIO,
  MUSHAF_MAX_PAGE,
  MUSHAF_VIEWBOX_HEIGHT,
  MUSHAF_VIEWBOX_WIDTH,
} from "@/lib/quran-engine";

export type ReadingMode = "single" | "spread";

export const TWO_PAGE_BREAKPOINT_PX = 1024;

/** Locked 100% desktop reading scale for 1-page continuous vertical scroll. */
export const SINGLE_PAGE_WIDTH = Math.round(MUSHAF_VIEWBOX_WIDTH * 1.6); // 552px
export const SINGLE_PAGE_HEIGHT = Math.round(MUSHAF_VIEWBOX_HEIGHT * 1.6); // 880px

const SPREAD_VERTICAL_CHROME_PX = 136; // 40px titlebar + 48px vertical padding + 48px under-page medallion
const SPREAD_HORIZONTAL_CHROME_PX = 65; // 64px inline padding + 1px central spine seam
const SPREAD_MIN_HEIGHT_PX = 360;
const SPREAD_MIN_WIDTH_PX = Math.round(SPREAD_MIN_HEIGHT_PX * MUSHAF_ASPECT_RATIO);

export interface ReadingModeState {
  mode: ReadingMode;
  viewportWidth: number;
  viewportHeight: number;
  spreadPageWidth: number;
  spreadPageHeight: number;
}

export interface SpreadPages {
  rightPage: number;
  leftPage: number;
}

export function getSpreadPages(page: number): SpreadPages {
  const safe = clampMushafPage(page);
  const rightPage = safe % 2 === 1 ? safe : safe - 1;
  const leftPage = Math.min(MUSHAF_MAX_PAGE, rightPage + 1);
  return { rightPage, leftPage };
}

function computeReadingModeState(
  viewportWidth: number,
  viewportHeight: number,
  isFocusMode = false,
): ReadingModeState {
  const mode: ReadingMode =
    viewportWidth >= TWO_PAGE_BREAKPOINT_PX ? "spread" : "single";

  const verticalChromePx = isFocusMode ? 96 : SPREAD_VERTICAL_CHROME_PX;
  const maxHeight = Math.max(
    SPREAD_MIN_HEIGHT_PX,
    viewportHeight - verticalChromePx,
  );
  const maxWidthPerPage = Math.max(
    SPREAD_MIN_WIDTH_PX,
    Math.floor((viewportWidth - SPREAD_HORIZONTAL_CHROME_PX) / 2),
  );
  const heightFromWidth = Math.floor(maxWidthPerPage / MUSHAF_ASPECT_RATIO);
  const baseSpreadHeight = Math.min(maxHeight, heightFromWidth);
  const baseSpreadWidth = Math.round(baseSpreadHeight * MUSHAF_ASPECT_RATIO);

  return {
    mode,
    viewportWidth,
    viewportHeight,
    spreadPageWidth: baseSpreadWidth,
    spreadPageHeight: baseSpreadHeight,
  };
}

export function useReadingMode(isFocusMode = false): ReadingModeState {

  const [viewport, setViewport] = useState(() => ({
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
  }));

  useEffect(() => {
    const handleResize = () => {
      setViewport((prev) => {
        const nextWidth = window.innerWidth;
        const nextHeight = window.innerHeight;
        if (
          prev.viewportWidth === nextWidth &&
          prev.viewportHeight === nextHeight
        ) {
          return prev;
        }
        return { viewportWidth: nextWidth, viewportHeight: nextHeight };
      });
    };

    window.addEventListener("resize", handleResize);
    return () => {
      window.removeEventListener("resize", handleResize);
    };
  }, []);

  return useMemo(
    () =>
      computeReadingModeState(
        viewport.viewportWidth,
        viewport.viewportHeight,
        isFocusMode,
      ),
    [viewport.viewportWidth, viewport.viewportHeight, isFocusMode],
  );
}
