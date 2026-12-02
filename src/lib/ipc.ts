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

export interface AyahPageRef {
  surah: number;
  ayah: number;
  page: number;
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

export function getAyahRange(
  start: AyahRefInput,
  end: AyahRefInput,
): Promise<AyahPageRef[]> {
  return invoke<AyahPageRef[]>("get_ayah_range", { start, end });
}

export function saveImageWithDialog(
  defaultName: string,
  extension: string,
  bytes: number[],
): Promise<string | null> {
  return invoke<string | null>("save_image_with_dialog", {
    defaultName,
    extension,
    bytes,
  });
}

export type TasmeeMode = "strict_hide" | "testing_sheikh" | "follow_along";
export type TasmeeRangeType =
  | "page"
  | "page_range"
  | "surah"
  | "juz"
  | "hizb"
  | "ayah_range";
export type TasmeeMaskStyle = "hide" | "blur" | "block" | "none";
export type TasmeeSensitivity =
  | "strict"
  | "balanced"
  | "sensitive"
  | "very_sensitive";
export type TasmeeSessionStatus =
  | "active"
  | "paused"
  | "completed"
  | "abandoned";
export type TasmeeEventType =
  | "wrong_word"
  | "skipped_word"
  | "extra_word"
  | "order_error"
  | "tashkeel"
  | "tajweed"
  | "peek_word"
  | "peek_ayah"
  | "self_corrected";
export type TasmeeSeverity = "red" | "amber" | "info";
export type MasteryState = "weak" | "improving" | "mastered";

export interface TasmeeSessionRecord {
  id: number;
  mode: TasmeeMode;
  rangeType: TasmeeRangeType;
  startPage: number | null;
  endPage: number | null;
  startSurah: number;
  startAyah: number;
  endSurah: number;
  endAyah: number;
  maskStyle: TasmeeMaskStyle;
  sensitivity: TasmeeSensitivity;
  holdOnMistake: boolean;
  detectTajweed: boolean;
  countsForMastery: boolean;
  lastWordKey: string | null;
  wordsRecited: number;
  mistakesCount: number;
  peeksCount: number;
  status: TasmeeSessionStatus;
  startedAt: number;
  endedAt: number | null;
  hasAudio: boolean;
  hasSummary: boolean;
}

export interface TasmeeSessionReviewRecord {
  session: TasmeeSessionRecord;
  summaryJson: string | null;
  audioBase64: string | null;
  audioMimeType: string | null;
}

export interface TasmeeEventRecord {
  id: number;
  sessionId: number;
  wordKey: string;
  surah: number;
  ayah: number;
  wordIndex: number;
  pageNumber: number | null;
  eventType: TasmeeEventType;
  severity: TasmeeSeverity;
  tajweedRule: string | null;
  expectedText: string | null;
  predictedText: string | null;
  confidence: number | null;
  dismissed: boolean;
  createdAt: number;
}

export interface WeakSpotRecord {
  wordKey: string;
  surah: number;
  ayah: number;
  wordIndex: number;
  pageNumber: number | null;
  mistakeCount: number;
  peekCount: number;
  cleanStreak: number;
  masteryState: MasteryState;
  lastMistakeAt: number | null;
  lastReviewedAt: number | null;
  nextReviewAt: number | null;
}

export interface CreateTasmeeSessionInput {
  mode: TasmeeMode;
  rangeType: TasmeeRangeType;
  startPage?: number | null;
  endPage?: number | null;
  startSurah: number;
  startAyah: number;
  endSurah: number;
  endAyah: number;
  maskStyle: TasmeeMaskStyle;
  sensitivity: TasmeeSensitivity;
  holdOnMistake: boolean;
  detectTajweed: boolean;
}

export interface RecordTasmeeEventInput {
  sessionId: number;
  wordKey: string;
  surah: number;
  ayah: number;
  wordIndex: number;
  pageNumber?: number | null;
  eventType: TasmeeEventType;
  severity: TasmeeSeverity;
  tajweedRule?: string | null;
  expectedText?: string | null;
  predictedText?: string | null;
  confidence?: number | null;
}

export interface UpdateTasmeeProgressInput {
  sessionId: number;
  lastWordKey?: string | null;
  wordsRecited: number;
  status?: TasmeeSessionStatus | null;
}

export function createTasmeeSession(
  input: CreateTasmeeSessionInput,
): Promise<TasmeeSessionRecord> {
  return invoke<TasmeeSessionRecord>("create_tasmee_session", {
    input: {
      ...input,
      startPage: input.startPage ?? null,
      endPage: input.endPage ?? null,
    },
  });
}

export function recordTasmeeEvent(
  input: RecordTasmeeEventInput,
): Promise<TasmeeEventRecord> {
  return invoke<TasmeeEventRecord>("record_tasmee_event", {
    input: {
      ...input,
      pageNumber: input.pageNumber ?? null,
      tajweedRule: input.tajweedRule ?? null,
      expectedText: input.expectedText ?? null,
      predictedText: input.predictedText ?? null,
      confidence: input.confidence ?? null,
    },
  });
}

export function updateTasmeeSessionProgress(
  input: UpdateTasmeeProgressInput,
): Promise<TasmeeSessionRecord> {
  return invoke<TasmeeSessionRecord>("update_tasmee_session_progress", {
    input: {
      sessionId: input.sessionId,
      lastWordKey: input.lastWordKey ?? null,
      wordsRecited: input.wordsRecited,
      status: input.status ?? null,
    },
  });
}

export function finishTasmeeSession(
  sessionId: number,
  wordsRecited: number,
  lastWordKey?: string | null,
): Promise<TasmeeSessionRecord> {
  return invoke<TasmeeSessionRecord>("finish_tasmee_session", {
    sessionId,
    wordsRecited,
    lastWordKey: lastWordKey ?? null,
  });
}

export function dismissTasmeeMistake(eventId: number): Promise<void> {
  return invoke<void>("dismiss_tasmee_mistake", { eventId });
}

export function listTasmeeSessions(
  limit?: number,
): Promise<TasmeeSessionRecord[]> {
  return invoke<TasmeeSessionRecord[]>("list_tasmee_sessions", {
    limit: limit ?? null,
  });
}

export function listWeakSpots(limit?: number): Promise<WeakSpotRecord[]> {
  return invoke<WeakSpotRecord[]>("list_weak_spots", {
    limit: limit ?? null,
  });
}

export function saveTasmeeSessionReview(
  sessionId: number,
  summaryJson: string,
): Promise<void> {
  return invoke<void>("save_tasmee_session_review", {
    sessionId,
    summaryJson,
  });
}

export function saveTasmeeAudio(
  sessionId: number,
  bytes: number[],
  mimeType: string,
): Promise<void> {
  return invoke<void>("save_tasmee_audio", {
    sessionId,
    bytes,
    mimeType,
  });
}

export function getTasmeeSessionReview(
  sessionId: number,
): Promise<TasmeeSessionReviewRecord> {
  return invoke<TasmeeSessionReviewRecord>("get_tasmee_session_review", {
    sessionId,
  });
}

export function deleteAllTasmeeSessions(): Promise<void> {
  return invoke<void>("delete_all_tasmee_sessions");
}
