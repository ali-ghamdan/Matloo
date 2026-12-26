export interface ReviewableWeakSpot {
  readonly wordKey: string;
  readonly surah: number;
  readonly ayah: number;
  readonly mistakeCount: number;
  readonly peekCount: number;
  readonly cleanStreak: number;
  readonly lastReviewedAt?: number | null;
  readonly nextReviewAt?: number | null;
}

export interface AyahReviewGroup {
  readonly ayahKey: string;
  readonly surah: number;
  readonly ayah: number;
  readonly wordKeys: readonly string[];
  readonly totalMistakes: number;
  readonly totalPeeks: number;
  readonly earliestNextReviewAt: number | null;
  readonly isOverdue: boolean;
}

export interface ReviewSchedulePartition {
  readonly overdue: readonly AyahReviewGroup[];
  readonly upcoming: readonly AyahReviewGroup[];
  readonly totalOverdueAyahs: number;
}

export interface ReviewedAyahWordStatus {
  readonly wordKey: string;
  readonly status: string;
  readonly fullStatus?: string;
}

export interface ReviewedAyahCandidate {
  readonly surah: number;
  readonly ayah: number;
  readonly words: readonly ReviewedAyahWordStatus[];
}

export interface ReviewedAyahRef {
  readonly surah: number;
  readonly ayah: number;
}

const CLEAN_WORD_STATUSES = new Set(["located", "correct"]);
const SECONDS_PER_DAY = 86_400;

/**
 * Computes the next spaced-repetition interval (in seconds) for an ayah or word.
 * Repeated mistakes stay on a 1-day cadence; consecutive clean reviews expand up to 14 days.
 */
export function computeNextReviewIntervalSec(
  mistakeCount: number,
  cleanStreak: number,
): number {
  if (mistakeCount >= 2 || cleanStreak <= 0) {
    return SECONDS_PER_DAY;
  }
  if (cleanStreak === 1) {
    return 2 * SECONDS_PER_DAY;
  }
  if (cleanStreak === 2) {
    return 4 * SECONDS_PER_DAY;
  }
  if (cleanStreak === 3) {
    return 7 * SECONDS_PER_DAY;
  }
  return 14 * SECONDS_PER_DAY;
}

/**
 * Groups weak spots strictly per ayah (`surah:ayah`) so reviewing one ayah
 * in a surah never marks unreviewed sibling ayahs as complete.
 */
export function partitionDueAyahs(
  spots: readonly ReviewableWeakSpot[],
  nowSec = Math.floor(Date.now() / 1000),
): ReviewSchedulePartition {
  const byAyah = new Map<string, ReviewableWeakSpot[]>();
  for (const spot of spots) {
    const key = `${spot.surah}:${spot.ayah}`;
    const list = byAyah.get(key);
    if (list) {
      list.push(spot);
    } else {
      byAyah.set(key, [spot]);
    }
  }

  const overdue: AyahReviewGroup[] = [];
  const upcoming: AyahReviewGroup[] = [];

  for (const [ayahKey, list] of byAyah.entries()) {
    const first = list[0];
    let totalMistakes = 0;
    let totalPeeks = 0;
    let earliestNextReviewAt: number | null = null;
    for (const s of list) {
      totalMistakes += s.mistakeCount;
      totalPeeks += s.peekCount;
      if (s.nextReviewAt !== null && s.nextReviewAt !== undefined) {
        if (earliestNextReviewAt === null || s.nextReviewAt < earliestNextReviewAt) {
          earliestNextReviewAt = s.nextReviewAt;
        }
      }
    }
    const isOverdue =
      earliestNextReviewAt === null || earliestNextReviewAt <= nowSec;
    const group: AyahReviewGroup = {
      ayahKey,
      surah: first.surah,
      ayah: first.ayah,
      wordKeys: list.map((s) => s.wordKey),
      totalMistakes,
      totalPeeks,
      earliestNextReviewAt,
      isOverdue,
    };
    if (isOverdue) {
      overdue.push(group);
    } else {
      upcoming.push(group);
    }
  }

  overdue.sort((a, b) => (a.earliestNextReviewAt ?? 0) - (b.earliestNextReviewAt ?? 0));
  upcoming.sort((a, b) => (a.earliestNextReviewAt ?? 0) - (b.earliestNextReviewAt ?? 0));

  return {
    overdue,
    upcoming,
    totalOverdueAyahs: overdue.length,
  };
}

/**
 * Returns only ayahs whose every word was cleanly recited (located/correct)
 * and which have no post-take flags. Partial ayahs and unrecited sibling
 * ayahs in the same surah are never returned.
 */
export function collectCleanlyReviewedAyahs(
  ayahs: readonly ReviewedAyahCandidate[],
  flags: readonly { readonly surah: number; readonly ayah: number }[],
): ReviewedAyahRef[] {
  const flaggedAyahs = new Set(
    flags.map((flag) => `${flag.surah}:${flag.ayah}`),
  );
  const reviewed: ReviewedAyahRef[] = [];
  for (const ayah of ayahs) {
    const key = `${ayah.surah}:${ayah.ayah}`;
    if (flaggedAyahs.has(key) || ayah.words.length === 0) {
      continue;
    }
    const isClean = ayah.words.every((word) => {
      const status = word.fullStatus ?? word.status;
      return CLEAN_WORD_STATUSES.has(status);
    });
    if (isClean) {
      reviewed.push({ surah: ayah.surah, ayah: ayah.ayah });
    }
  }
  return reviewed;
}
