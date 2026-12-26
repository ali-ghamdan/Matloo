import type { InstalledMushafOption } from "@/components/chrome/Titlebar";

export const SAVE_DEBOUNCE_MS = 200;

export const DEFAULT_HAFS_OPTION: InstalledMushafOption = {
  id: "hafs",
  nameAr: "حفص عن عاصم",
};

export async function writeTextToClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall back to execCommand below when Clipboard API is restricted.
    }
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand("copy");
  document.body.removeChild(textarea);
}

export const REVIEW_SIDEBAR_WIDTH_KEY = "matloo_tasmee_review_width";
export const REVIEW_SIDEBAR_DEFAULT_WIDTH = 440;
export const TAFSIR_DOCKED_KEY = "matloo_tafsir_docked";
export const TAFSIR_DOCKED_WIDTH = 420;
export const EMPTY_REVEALED_WORD_SET: ReadonlySet<string> = new Set<string>();

export function readStoredReviewSidebarWidth(): number {
  if (typeof window === "undefined") {
    return REVIEW_SIDEBAR_DEFAULT_WIDTH;
  }
  const raw = Number(window.localStorage.getItem(REVIEW_SIDEBAR_WIDTH_KEY));
  if (!Number.isFinite(raw) || raw <= 0) {
    return REVIEW_SIDEBAR_DEFAULT_WIDTH;
  }
  return Math.round(raw);
}

export function readStoredTafsirDocked(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  return window.localStorage.getItem(TAFSIR_DOCKED_KEY) === "true";
}
