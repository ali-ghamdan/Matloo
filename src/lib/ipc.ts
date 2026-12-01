import { invoke } from "@tauri-apps/api/core";

export type BookmarkType = "single" | "multi";

export interface BookmarkItem {
  id: number;
  bookmarkId: number;
  surah: number;
  ayah: number;
  page: number;
  createdAt: number;
}

export interface BookmarkWithItems {
  id: number;
  name: string;
  type: BookmarkType;
  color: string;
  createdAt: number;
  updatedAt: number;
  items: BookmarkItem[];
}

export interface ToggleBookmarkResult {
  added: boolean;
  item: BookmarkItem | null;
}

export interface VerseSearchResult {
  surah: number;
  ayah: number;
  page: number;
  textDisplay: string;
}

export interface AyahRefInput {
  surah: number;
  ayah: number;
}

export interface AyahTextResult {
  surah: number;
  ayah: number;
  textDisplay: string;
}

export interface CreateBookmarkInput {
  name: string;
  bookmarkType: BookmarkType;
  color: string;
}

export interface UpdateBookmarkInput {
  id: number;
  name?: string;
  color?: string;
}

export interface AyahBookmarkTarget {
  bookmarkId: number;
  surah: number;
  ayah: number;
  page: number;
}

export function getLastPage(): Promise<number> {
  return invoke<number>("get_last_page");
}

export function setLastPage(page: number): Promise<void> {
  return invoke<void>("set_last_page", { page });
}

export function listBookmarks(): Promise<BookmarkWithItems[]> {
  return invoke<BookmarkWithItems[]>("list_bookmarks");
}

export function createBookmark(
  input: CreateBookmarkInput,
): Promise<BookmarkWithItems> {
  return invoke<BookmarkWithItems>("create_bookmark", {
    name: input.name,
    bookmarkType: input.bookmarkType,
    color: input.color,
  });
}

export function updateBookmark(
  input: UpdateBookmarkInput,
): Promise<BookmarkWithItems> {
  return invoke<BookmarkWithItems>("update_bookmark", {
    id: input.id,
    name: input.name ?? null,
    color: input.color ?? null,
  });
}

export function deleteBookmark(id: number): Promise<void> {
  return invoke<void>("delete_bookmark", { id });
}

export function assignSingleBookmark(
  target: AyahBookmarkTarget,
): Promise<BookmarkItem> {
  return invoke<BookmarkItem>("assign_single_bookmark", {
    bookmarkId: target.bookmarkId,
    surah: target.surah,
    ayah: target.ayah,
    page: target.page,
  });
}

export function toggleMultiBookmark(
  target: AyahBookmarkTarget,
): Promise<ToggleBookmarkResult> {
  return invoke<ToggleBookmarkResult>("toggle_multi_bookmark", {
    bookmarkId: target.bookmarkId,
    surah: target.surah,
    ayah: target.ayah,
    page: target.page,
  });
}

export function searchVerses(
  query: string,
  limit?: number,
): Promise<VerseSearchResult[]> {
  return invoke<VerseSearchResult[]>("search_verses", {
    query,
    limit: limit ?? null,
  });
}

export function getAyahTexts(ayahs: AyahRefInput[]): Promise<AyahTextResult[]> {
  return invoke<AyahTextResult[]>("get_ayah_texts", { ayahs });
}
