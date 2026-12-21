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

const MOBILE_VERTICAL_META_PX = 232; // 48px top bar + 56px bottom nav + ~65px in-page header/footer rows + ~63px safe-area insets (top+bottom)
const MOBILE_HORIZONTAL_MARGIN_PX = 4; // tight breathing margin for maximum Arabic legibility

export interface ReadingModeState {
  mode: ReadingMode;
  viewportWidth: number;
  viewportHeight: number;
  spreadPageWidth: number;
  spreadPageHeight: number;
  singlePageWidth: number;
  singlePageHeight: number;
  mobilePageWidth: number;
  mobilePageHeight: number;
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
  reservedWidth = 0,
): ReadingModeState {
  const mode: ReadingMode =
    viewportWidth >= TWO_PAGE_BREAKPOINT_PX ? "spread" : "single";
  const availableWidth = Math.max(
    1,
    viewportWidth - Math.max(0, reservedWidth),
  );

  const verticalChromePx = isFocusMode ? 96 : SPREAD_VERTICAL_CHROME_PX;
  const maxHeight = Math.max(
    SPREAD_MIN_HEIGHT_PX,
    viewportHeight - verticalChromePx,
  );
  const maxWidthPerPage = Math.max(
    SPREAD_MIN_WIDTH_PX,
    Math.floor((availableWidth - SPREAD_HORIZONTAL_CHROME_PX) / 2),
  );
  const heightFromWidth = Math.floor(maxWidthPerPage / MUSHAF_ASPECT_RATIO);
  const baseSpreadHeight = Math.min(maxHeight, heightFromWidth);
  const baseSpreadWidth = Math.round(baseSpreadHeight * MUSHAF_ASPECT_RATIO);

  const singlePageWidth = Math.min(
    SINGLE_PAGE_WIDTH,
    Math.max(240, viewportWidth - 24),
  );
  const singlePageHeight = Math.round(singlePageWidth / MUSHAF_ASPECT_RATIO);

  const mobileAvailWidth = Math.max(
    200,
    viewportWidth - MOBILE_HORIZONTAL_MARGIN_PX,
  );
  const mobileAvailHeight = Math.max(
    280,
    viewportHeight - MOBILE_VERTICAL_META_PX,
  );
  const mobileScale = Math.min(
    mobileAvailWidth / MUSHAF_VIEWBOX_WIDTH,
    mobileAvailHeight / MUSHAF_VIEWBOX_HEIGHT,
  );
  const mobilePageWidth = Math.round(MUSHAF_VIEWBOX_WIDTH * mobileScale);
  const mobilePageHeight = Math.round(MUSHAF_VIEWBOX_HEIGHT * mobileScale);

  return {
    mode,
    viewportWidth,
    viewportHeight,
    spreadPageWidth: baseSpreadWidth,
    spreadPageHeight: baseSpreadHeight,
    singlePageWidth,
    singlePageHeight,
    mobilePageWidth,
    mobilePageHeight,
  };
}

export function useReadingMode(
  isFocusMode = false,
  reservedWidth = 0,
): ReadingModeState {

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
        reservedWidth,
      ),
    [
      viewport.viewportWidth,
      viewport.viewportHeight,
      isFocusMode,
      reservedWidth,
    ],
  );
}
