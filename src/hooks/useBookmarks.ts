import { useCallback, useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import {
  assignSingleBookmark as assignSingleBookmarkIpc,
  createBookmark as createBookmarkIpc,
  deleteBookmark as deleteBookmarkIpc,
  listBookmarks as listBookmarksIpc,
  toggleMultiBookmark as toggleMultiBookmarkIpc,
  updateBookmark as updateBookmarkIpc,
  type AyahBookmarkTarget,
  type BookmarkItem,
  type BookmarkWithItems,
  type CreateBookmarkInput,
  type UpdateBookmarkInput,
} from "@/lib/ipc";
import { mapHafsAyahToRiwayah, mapRiwayahAyahToHafs } from "@/lib/qiraat-map";
import { findAyahPageInActiveMushaf } from "@/lib/quran-engine";

const CANONICAL_BOOKMARK_SCOPE = "hafs";

export interface UseBookmarksResult {
  bookmarks: BookmarkWithItems[];
  isLoading: boolean;
  error: string | null;
  refreshBookmarks: () => Promise<void>;
  createBookmark: (input: CreateBookmarkInput) => Promise<BookmarkWithItems>;
  updateBookmark: (input: UpdateBookmarkInput) => Promise<BookmarkWithItems>;
  deleteBookmark: (id: number) => Promise<void>;
  assignSingleBookmark: (target: AyahBookmarkTarget) => Promise<void>;
  toggleMultiBookmarkForAyahs: (
    bookmarkId: number,
    ayahs: readonly { surah: number; ayah: number; page: number }[],
  ) => Promise<void>;
}

export function useBookmarks(resourceId = "hafs"): UseBookmarksResult {
  const [rawBookmarks, setRawBookmarks] = useState<BookmarkWithItems[]>([]);
  const [projectedBookmarks, setProjectedBookmarks] = useState<
    BookmarkWithItems[]
  >([]);
  const [isLoading, setIsLoading] = useState<boolean>(() => isTauri());
  const [error, setError] = useState<string | null>(null);

  const bookmarks =
    resourceId === CANONICAL_BOOKMARK_SCOPE ? rawBookmarks : projectedBookmarks;

  const refreshBookmarks = useCallback(async () => {
    if (!isTauri()) {
      setIsLoading(false);
      return;
    }

    try {
      const list = await listBookmarksIpc(CANONICAL_BOOKMARK_SCOPE);
      setRawBookmarks(list);
      setError(null);
    } catch {
      setError("تعذّر تحميل الفواصل المحفوظة.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isTauri()) {
      return;
    }

    let cancelled = false;
    listBookmarksIpc(CANONICAL_BOOKMARK_SCOPE)
      .then((list) => {
        if (!cancelled) {
          setRawBookmarks(list);
          setError(null);
          setIsLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError("تعذّر تحميل الفواصل المحفوظة.");
          setIsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (resourceId === CANONICAL_BOOKMARK_SCOPE) {
      return;
    }

    let cancelled = false;
    void (async () => {
      const projected = await Promise.all(
        rawBookmarks.map(async (bookmark) => {
          const items: BookmarkItem[] = (
            await Promise.all(
              bookmark.items.map(async (item) => {
                const { targetAyahs } = mapHafsAyahToRiwayah(
                  resourceId,
                  item.surah,
                  item.ayah,
                );
                return Promise.all(
                  targetAyahs.map(async (targetAyah) => {
                    const page = await findAyahPageInActiveMushaf(
                      item.surah,
                      targetAyah,
                      item.page,
                    );
                    return { ...item, ayah: targetAyah, page };
                  }),
                );
              }),
            )
          ).flat();
          return { ...bookmark, items };
        }),
      );
      if (!cancelled) {
        setProjectedBookmarks(projected);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [rawBookmarks, resourceId]);

  const createBookmark = useCallback(
    async (input: CreateBookmarkInput): Promise<BookmarkWithItems> => {
      const created = await createBookmarkIpc(input, CANONICAL_BOOKMARK_SCOPE);
      setRawBookmarks((prev) => [created, ...prev]);
      setError(null);
      return created;
    },
    [],
  );

  const updateBookmark = useCallback(
    async (input: UpdateBookmarkInput): Promise<BookmarkWithItems> => {
      const updated = await updateBookmarkIpc(input);
      setRawBookmarks((prev) =>
        prev.map((bookmark) => (bookmark.id === updated.id ? updated : bookmark)),
      );
      setError(null);
      return updated;
    },
    [],
  );

  const deleteBookmark = useCallback(async (id: number): Promise<void> => {
    await deleteBookmarkIpc(id);
    setRawBookmarks((prev) => prev.filter((bookmark) => bookmark.id !== id));
    setError(null);
  }, []);

  const assignSingleBookmark = useCallback(
    async (target: AyahBookmarkTarget): Promise<void> => {
      if (!isTauri()) {
        return;
      }
      const hafsAyah =
        mapRiwayahAyahToHafs(resourceId, target.surah, target.ayah)[0] ??
        target.ayah;
      await assignSingleBookmarkIpc({ ...target, ayah: hafsAyah });
      const list = await listBookmarksIpc(CANONICAL_BOOKMARK_SCOPE);
      setRawBookmarks(list);
      setError(null);
    },
    [resourceId],
  );

  const toggleMultiBookmarkForAyahs = useCallback(
    async (
      bookmarkId: number,
      ayahs: readonly { surah: number; ayah: number; page: number }[],
    ): Promise<void> => {
      if (!isTauri() || ayahs.length === 0) {
        return;
      }

      const seenHafsKeys = new Set<string>();
      const canonicalAyahs = ayahs
        .map((ayah) => ({
          surah: ayah.surah,
          ayah:
            mapRiwayahAyahToHafs(resourceId, ayah.surah, ayah.ayah)[0] ??
            ayah.ayah,
          page: ayah.page,
        }))
        .filter((ayah) => {
          const key = `${ayah.surah}:${ayah.ayah}`;
          if (seenHafsKeys.has(key)) {
            return false;
          }
          seenHafsKeys.add(key);
          return true;
        });

      const bookmark = rawBookmarks.find(
        (entry) => entry.id === bookmarkId && entry.type === "multi",
      );
      const existingKeys = new Set(
        (bookmark?.items ?? []).map((item) => `${item.surah}:${item.ayah}`),
      );
      const allPresent = canonicalAyahs.every((ayah) =>
        existingKeys.has(`${ayah.surah}:${ayah.ayah}`),
      );

      const targetsToToggle = allPresent
        ? canonicalAyahs
        : canonicalAyahs.filter(
            (ayah) => !existingKeys.has(`${ayah.surah}:${ayah.ayah}`),
          );

      for (const ayah of targetsToToggle) {
        await toggleMultiBookmarkIpc({
          bookmarkId,
          surah: ayah.surah,
          ayah: ayah.ayah,
          page: ayah.page,
        });
      }

      const list = await listBookmarksIpc(CANONICAL_BOOKMARK_SCOPE);
      setRawBookmarks(list);
      setError(null);
    },
    [rawBookmarks, resourceId],
  );

  return {
    bookmarks,
    isLoading,
    error,
    refreshBookmarks,
    createBookmark,
    updateBookmark,
    deleteBookmark,
    assignSingleBookmark,
    toggleMultiBookmarkForAyahs,
  };
}
