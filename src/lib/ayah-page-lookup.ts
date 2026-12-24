export interface AyahPageFragment {
  surah: number;
  ayah: number;
}

export interface ResolveAyahPageOptions {
  surah: number;
  ayah: number;
  hintPage: number;
  clampPage: (page: number) => number;
  hasAyahOnPage: (pageNumber: number, surah: number, ayah: number) => Promise<boolean>;
}

/**
 * Resolves the actual Mushaf page containing `(surah, ayah)` by inspecting
 * candidate pages around `hintPage` in the active Mushaf layout (including Hafs),
 * rather than blindly trusting coarse external search-index pagination.
 */
export async function resolveAyahPageFromCandidates({
  surah,
  ayah,
  hintPage,
  clampPage,
  hasAyahOnPage,
}: ResolveAyahPageOptions): Promise<{ page: number; matched: boolean }> {
  const safeHint = clampPage(hintPage);
  const candidates = Array.from(
    new Set(
      [safeHint, safeHint + 1, safeHint - 1, safeHint + 2, safeHint - 2].map(
        clampPage,
      ),
    ),
  );

  for (const candidatePage of candidates) {
    try {
      if (await hasAyahOnPage(candidatePage, surah, ayah)) {
        return { page: candidatePage, matched: true };
      }
    } catch {
      // Ignore missing/unreadable candidate pages and continue checking neighbors.
    }
  }

  return { page: safeHint, matched: false };
}
