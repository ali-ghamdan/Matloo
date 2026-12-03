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
  type BookmarkWithItems,
  type CreateBookmarkInput,
  type UpdateBookmarkInput,
} from "@/lib/ipc";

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
  const [bookmarks, setBookmarks] = useState<BookmarkWithItems[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(() => isTauri());
  const [error, setError] = useState<string | null>(null);

  const refreshBookmarks = useCallback(async () => {
    if (!isTauri()) {
      setIsLoading(false);
      return;
    }

    try {
      const list = await listBookmarksIpc(resourceId);
      setBookmarks(list);
      setError(null);
    } catch {
      setError("تعذّر تحميل الفواصل المحفوظة.");
    } finally {
      setIsLoading(false);
    }
  }, [resourceId]);

  useEffect(() => {
    if (!isTauri()) {
      return;
    }

    let cancelled = false;
    listBookmarksIpc(resourceId)
      .then((list) => {
        if (!cancelled) {
          setBookmarks(list);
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
  }, [resourceId]);

  const createBookmark = useCallback(
    async (input: CreateBookmarkInput): Promise<BookmarkWithItems> => {
      const created = await createBookmarkIpc(input, resourceId);
      setBookmarks((prev) => [created, ...prev]);
      setError(null);
      return created;
    },
    [resourceId],
  );

  const updateBookmark = useCallback(
    async (input: UpdateBookmarkInput): Promise<BookmarkWithItems> => {
      const updated = await updateBookmarkIpc(input);
      setBookmarks((prev) =>
        prev.map((bookmark) => (bookmark.id === updated.id ? updated : bookmark)),
      );
      setError(null);
      return updated;
    },
    [],
  );

  const deleteBookmark = useCallback(async (id: number): Promise<void> => {
    await deleteBookmarkIpc(id);
    setBookmarks((prev) => prev.filter((bookmark) => bookmark.id !== id));
    setError(null);
  }, []);

  const assignSingleBookmark = useCallback(
    async (target: AyahBookmarkTarget): Promise<void> => {
      if (!isTauri()) {
        return;
      }
      await assignSingleBookmarkIpc(target);
      const list = await listBookmarksIpc(resourceId);
      setBookmarks(list);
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

      const bookmark = bookmarks.find(
        (entry) => entry.id === bookmarkId && entry.type === "multi",
      );
      const existingKeys = new Set(
        (bookmark?.items ?? []).map((item) => `${item.surah}:${item.ayah}`),
      );
      const allPresent = ayahs.every((ayah) =>
        existingKeys.has(`${ayah.surah}:${ayah.ayah}`),
      );

      const targetsToToggle = allPresent
        ? ayahs
        : ayahs.filter((ayah) => !existingKeys.has(`${ayah.surah}:${ayah.ayah}`));

      for (const ayah of targetsToToggle) {
        await toggleMultiBookmarkIpc({
          bookmarkId,
          surah: ayah.surah,
          ayah: ayah.ayah,
          page: ayah.page,
        });
      }

      const list = await listBookmarksIpc(resourceId);
      setBookmarks(list);
      setError(null);
    },
    [bookmarks, resourceId],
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
