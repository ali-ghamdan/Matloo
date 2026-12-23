import { useEffect, useState } from "react";
import {
  REVIEW_SIDEBAR_WIDTH_KEY,
  readStoredReviewSidebarWidth,
} from "@/lib/app-shell";

export function useReviewSidebarWidth() {
  const [reviewSidebarWidth, setReviewSidebarWidth] = useState<number>(
    readStoredReviewSidebarWidth,
  );
  useEffect(() => {
    window.localStorage.setItem(
      REVIEW_SIDEBAR_WIDTH_KEY,
      String(reviewSidebarWidth),
    );
  }, [reviewSidebarWidth]);
  return [reviewSidebarWidth, setReviewSidebarWidth] as const;
}
