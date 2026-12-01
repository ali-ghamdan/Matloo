import { useCallback, useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import {
  createBookmark as createBookmarkIpc,
  deleteBookmark as deleteBookmarkIpc,
  listBookmarks as listBookmarksIpc,
  updateBookmark as updateBookmarkIpc,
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
}

export function useBookmarks(): UseBookmarksResult {
  const [bookmarks, setBookmarks] = useState<BookmarkWithItems[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(() => isTauri());
  const [error, setError] = useState<string | null>(null);

  const refreshBookmarks = useCallback(async () => {
    if (!isTauri()) {
      setIsLoading(false);
      return;
    }

    try {
      const list = await listBookmarksIpc();
      setBookmarks(list);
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
    listBookmarksIpc()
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
  }, []);

  const createBookmark = useCallback(
    async (input: CreateBookmarkInput): Promise<BookmarkWithItems> => {
      const created = await createBookmarkIpc(input);
      setBookmarks((prev) => [created, ...prev]);
      setError(null);
      return created;
    },
    [],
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

  return {
    bookmarks,
    isLoading,
    error,
    refreshBookmarks,
    createBookmark,
    updateBookmark,
    deleteBookmark,
  };
}
