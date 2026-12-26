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
  resourceId: string;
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

export function getSegmentsEnabled(): Promise<boolean> {
  return invoke<boolean>("get_segments_enabled");
}

export function setSegmentsEnabled(enabled: boolean): Promise<void> {
  return invoke<void>("set_segments_enabled", { enabled });
}

export function listBookmarks(
  resourceId?: string,
): Promise<BookmarkWithItems[]> {
  return invoke<BookmarkWithItems[]>("list_bookmarks", {
    resourceId: resourceId ?? null,
  });
}

export function createBookmark(
  input: CreateBookmarkInput,
  resourceId?: string,
): Promise<BookmarkWithItems> {
  return invoke<BookmarkWithItems>("create_bookmark", {
    name: input.name,
    bookmarkType: input.bookmarkType,
    color: input.color,
    resourceId: resourceId ?? null,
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

export function shareExportedImage(
  filename: string,
  mimeType: string,
  bytes: number[],
): Promise<void> {
  return invoke<void>("share_exported_image", {
    filename,
    mimeType,
    bytes,
  });
}

export function saveImageToGallery(
  filename: string,
  mimeType: string,
  bytes: number[],
): Promise<void> {
  return invoke<void>("save_image_to_gallery", {
    filename,
    mimeType,
    bytes,
  });
}

export interface BackupRestoreSummary {
  bookmarks: number;
  tasmeeSessions: number;
  weakSpots: number;
  filesRestored: number;
}

export function exportBackupZip(): Promise<string | null> {
  return invoke<string | null>("export_backup_zip");
}

export function restoreBackupZip(): Promise<BackupRestoreSummary | null> {
  return invoke<BackupRestoreSummary | null>("restore_backup_zip");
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
  autoHintOnSilence: boolean;
  exemptLetters: string[];
  countsForMastery: boolean;
  lastWordKey: string | null;
  wordsRecited: number;
  mistakesCount: number;
  peeksCount: number;
  selfCorrectedCount: number;
  skippedCount: number;
  accuracyPercent: number | null;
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
  events: TasmeeEventRecord[];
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
  isUncertain: boolean;
  snrDb: number | null;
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

export interface ReviewedAyahRef {
  surah: number;
  ayah: number;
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
  autoHintOnSilence?: boolean;
  exemptLetters?: string[];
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
  isUncertain?: boolean;
  snrDb?: number | null;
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
      autoHintOnSilence: input.autoHintOnSilence ?? false,
      exemptLetters: input.exemptLetters ?? [],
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
      isUncertain: input.isUncertain ?? false,
      snrDb: input.snrDb ?? null,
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
  accuracyPercent?: number | null,
): Promise<TasmeeSessionRecord> {
  return invoke<TasmeeSessionRecord>("finish_tasmee_session", {
    sessionId,
    wordsRecited,
    lastWordKey: lastWordKey ?? null,
    accuracyPercent: accuracyPercent ?? null,
  });
}

export function completeTasmeeAyahReviews(
  sessionId: number,
  ayahs: readonly ReviewedAyahRef[],
): Promise<void> {
  return invoke<void>("complete_tasmee_ayah_reviews", {
    sessionId,
    ayahs: ayahs.map((ayah) => ({ surah: ayah.surah, ayah: ayah.ayah })),
  });
}

export function cancelTasmeeSession(sessionId: number): Promise<void> {
  return invoke<void>("cancel_tasmee_session", { sessionId });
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
  audioBase64: string,
  mimeType: string,
): Promise<void> {
  return invoke<void>("save_tasmee_audio", {
    sessionId,
    audioBase64,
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

export interface NativeStorageSummaryRecord {
  hasCachedModel: boolean;
  totalBytes: number;
  modelVersion: string | null;
  modelBuild: string | null;
}

export interface NativeModelInfoRecord {
  id: string;
  version: string;
  build: string;
  infoJson: string;
  calibrationJson: string | null;
  calibrationSha256: string | null;
  hasReference: boolean;
}

export interface NativeReferenceUnitsRecord {
  ids: number[];
  word: number[];
  nWords: number;
}

export type NativeReferenceMaddClass =
  | "fixed2"
  | "muttasil"
  | "free"
  | "lazim"
  | "consonant_length";

export type NativeReferenceMaddKind = "fixed" | "free";

export type NativeReferenceFormStart = "ibtida" | "wasl";

export type NativeReferenceFormEnd = "waqf" | "wasl";

export type NativeReferenceFormMode = "plain" | "sukun" | "rawm" | "ishmam";

export interface NativeReferenceUnitFlagsRecord {
  geminate: boolean;
  qalqalahSite: boolean;
  qalqalah: number;
  ghunna: number;
  tafkheem: number;
}

export interface NativeReferenceMaddRecord {
  unit: number;
  maddClass: NativeReferenceMaddClass;
  kind: NativeReferenceMaddKind;
  allowed: number[];
  accepted: number[];
  canonical: number;
  maddLetter: boolean;
}

export interface NativeReferenceFormRecord {
  start: NativeReferenceFormStart;
  end: NativeReferenceFormEnd;
  mode: NativeReferenceFormMode;
  crossAyah: boolean;
  wajh: string | null;
  units: number[];
}

export interface NativeReferenceWordRecord {
  index: number;
  offset: number;
  units: number[];
  flags: NativeReferenceUnitFlagsRecord[];
  madd: NativeReferenceMaddRecord[];
  forms: NativeReferenceFormRecord[];
  stoppableAfter: boolean;
}

export interface NativeHeadPayloadRecord {
  frames: number;
  classes: number;
  frameMs: number;
  dataBase64: string;
}

export interface NativeFinishResultRecord {
  heads: Record<string, NativeHeadPayloadRecord>;
  audioWavBase64: string | null;
}

export function nativeTajweedIsSupported(): Promise<boolean> {
  return invoke<boolean>("native_tajweed_is_supported");
}

export function nativeTajweedIsConfigured(): Promise<boolean> {
  return invoke<boolean>("native_tajweed_is_configured");
}

export function nativeTajweedStorage(): Promise<NativeStorageSummaryRecord> {
  return invoke<NativeStorageSummaryRecord>("native_tajweed_storage");
}

export function nativeTajweedPrefetch(): Promise<void> {
  return invoke<void>("native_tajweed_prefetch");
}

export function nativeTajweedOpenModel(): Promise<NativeModelInfoRecord> {
  return invoke<NativeModelInfoRecord>("native_tajweed_open_model");
}

export interface NativeAyahPrefixRecord {
  surah: number;
  ayah: number;
  ids: number[];
  word: number[];
}

export function nativeTajweedReferenceAyahPrefixes(): Promise<
  NativeAyahPrefixRecord[]
> {
  return invoke<NativeAyahPrefixRecord[]>(
    "native_tajweed_reference_ayah_prefixes",
  );
}

export function nativeTajweedReferenceUnits(
  surah: number,
  ayah: number,
): Promise<NativeReferenceUnitsRecord> {
  return invoke<NativeReferenceUnitsRecord>("native_tajweed_reference_units", {
    surah,
    ayah,
  });
}

export function nativeTajweedReferenceWords(
  surah: number,
  ayah: number,
): Promise<NativeReferenceWordRecord[]> {
  return invoke<NativeReferenceWordRecord[]>("native_tajweed_reference_words", {
    surah,
    ayah,
  });
}

export function nativeTajweedCloseModel(): Promise<void> {
  return invoke<void>("native_tajweed_close_model");
}

export function nativeTajweedRemoveModels(): Promise<void> {
  return invoke<void>("native_tajweed_remove_models");
}

export function nativeTajweedDiagnose(): Promise<string> {
  return invoke<string>("native_tajweed_diagnose");
}

export function nativeTajweedStartSession(
  context?: string | null,
  heads?: string | null,
): Promise<void> {
  return invoke<void>("native_tajweed_start_session", {
    context: context ?? null,
    heads: heads ?? null,
  });
}

export function nativeTajweedFinishSession(): Promise<NativeFinishResultRecord> {
  return invoke<NativeFinishResultRecord>("native_tajweed_finish_session");
}

export function nativeTajweedCancelSession(): Promise<void> {
  return invoke<void>("native_tajweed_cancel_session");
}

export function nativeTajweedReportRecited(
  surah: number,
  ayahFrom: number,
  ayahTo: number,
  outcome?: { correct: boolean; mistakes: number; rules: string[] } | null,
): Promise<void> {
  return invoke<void>("native_tajweed_report_recited", {
    surah,
    ayahFrom,
    ayahTo,
    outcome: outcome ?? null,
  });
}

export type ResourceInstallStatus =
  | "verified"
  | "update_available"
  | "incomplete"
  | "not_downloaded";

export interface ManifestFile {
  name: string;
  archive: boolean;
  url: string;
  sha256: string;
  size: number;
}

export interface ManifestResource {
  id: string;
  type: string;
  name: string;
  description: string;
  version: number;
  upgrade_note?: string | null;
  metadata?: Record<string, unknown> | null;
  files: ManifestFile[];
}

export interface ResourceStatusDto {
  id: string;
  type: string;
  name: string;
  description: string;
  version: number;
  installedVersion: number | null;
  upgradeNote: string | null;
  metadata: Record<string, unknown> | null;
  totalSize: number;
  bytesOnDisk: number;
  status: ResourceInstallStatus;
  hasTajweedSidecars: boolean;
  files: ManifestFile[];
}

export interface ResourceDownloadProgress {
  resourceId: string;
  resourceType: string;
  fileName: string;
  fileIndex: number;
  totalFiles: number;
  bytesDownloaded: number;
  totalBytes: number;
  state: string;
}

export function fetchResourcesManifest(
  manifestUrl: string,
): Promise<ResourceStatusDto[]> {
  return invoke<ResourceStatusDto[]>("fetch_resources_manifest", {
    manifestUrl,
  });
}

export function inspectLocalResources(): Promise<ResourceStatusDto[]> {
  return invoke<ResourceStatusDto[]>("inspect_local_resources", {
    manifest: null,
  });
}

export function readCachedResourcePreview(
  resourceType: string,
  id: string,
): Promise<string | null> {
  return invoke<string | null>("read_cached_resource_preview", {
    resourceType,
    id,
  });
}

export function cacheResourcePreview(
  resourceType: string,
  id: string,
  url: string,
): Promise<string> {
  return invoke<string>("cache_resource_preview", {
    resourceType,
    id,
    url,
  });
}

export function downloadResource(
  resource: ManifestResource,
): Promise<ResourceStatusDto> {
  return invoke<ResourceStatusDto>("download_resource", { resource });
}

export function pauseResourceDownload(
  resourceType: string,
  id: string,
): Promise<void> {
  return invoke<void>("pause_resource_download", { resourceType, id });
}

export function cancelResourceDownload(
  resourceType: string,
  id: string,
): Promise<void> {
  return invoke<void>("cancel_resource_download", { resourceType, id });
}

export function deleteResource(
  resourceType: string,
  id: string,
): Promise<void> {
  return invoke<void>("delete_resource", { resourceType, id });
}

export function getActiveMushaf(): Promise<string> {
  return invoke<string>("get_active_mushaf");
}

export function setActiveMushaf(mushafId: string): Promise<string> {
  return invoke<string>("set_active_mushaf", { mushafId });
}

export async function readResourcePage(
  mushafId: string,
  page: number,
): Promise<Uint8Array> {
  const encoded = await invoke<string>("read_resource_page", {
    mushafId,
    page,
  });
  const bin = atob(encoded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export async function readResourcePageWords(
  mushafId: string,
  page: number,
): Promise<Record<string, unknown> | null> {
  try {
    const raw = await invoke<string>("read_resource_page_words", {
      mushafId,
      page,
    });
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function readResourcePageLetters(
  mushafId: string,
  page: number,
): Promise<Uint8Array | null> {
  try {
    const encoded = await invoke<string>("read_resource_page_letters", {
      mushafId,
      page,
    });
    const bin = atob(encoded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

export interface InstalledTafsirDto {
  id: string;
  nameAr: string;
  shortName: string | null;
  author: string | null;
  descriptionAr: string;
  version: string;
  edition: string | null;
}

export interface AyahTafsirDto {
  tafsirId: string;
  bookName: string;
  author: string | null;
  edition: string | null;
  surah: number;
  requestedAyah: number;
  ayahStart: number | null;
  nextEntryAyah: number | null;
  textHtml: string;
  found: boolean;
}

export function listInstalledTafsirs(): Promise<InstalledTafsirDto[]> {
  return invoke<InstalledTafsirDto[]>("list_installed_tafsirs");
}

export function getActiveTafsir(): Promise<string | null> {
  return invoke<string | null>("get_active_tafsir");
}

export function setActiveTafsir(tafsirId: string): Promise<string> {
  return invoke<string>("set_active_tafsir", { tafsirId });
}

export function getAyahTafsir(
  tafsirId: string,
  surah: number,
  ayah: number,
): Promise<AyahTafsirDto> {
  return invoke<AyahTafsirDto>("get_ayah_tafsir", {
    tafsirId,
    surah,
    ayah,
  });
}

export interface CachedRecitationDto {
  code: string;
  id: number;
  reciterCode: string;
  reciterName: string;
  reciterImageUrl: string | null;
  riwayahCode: string;
  riwayahName: string;
  qiraahCode: string | null;
  style: string | null;
  hasAyahTimings: boolean;
  coverageJson: string;
  audioJson: string;
  updatedAt: string | null;
  isFavorite: boolean;
}

export interface CachedSurahFileDto {
  recitationCode: string;
  surah: number;
  durationMs: number | null;
  timingsJson: string;
  filesJson: string;
}

export interface CachedTimingsDto {
  recitationCode: string;
  surah: number;
  level: string;
  complete: boolean;
  payloadJson: string;
}

export interface AudioPrefsDto {
  lastRecitationCode: string | null;
  lastStartSurah: number | null;
  lastStartAyah: number | null;
  lastEndSurah: number | null;
  lastEndAyah: number | null;
  preferredOfflineTier: string | null;
  autoFollow: boolean | null;
  hifzAyahRepeat: number | null;
  hifzRangeRepeat: number | null;
  hifzPauseAfterVerse: string | null;
}

export function audioListRecitations(
  forceRefresh = false,
): Promise<CachedRecitationDto[]> {
  return invoke<CachedRecitationDto[]>("audio_list_recitations", {
    forceRefresh,
  });
}

export function audioGetRecitationSurahs(
  recitationCode: string,
  forceRefresh = false,
): Promise<CachedSurahFileDto[]> {
  return invoke<CachedSurahFileDto[]>("audio_get_recitation_surahs", {
    recitationCode,
    forceRefresh,
  });
}

export function audioEstimateRecitationSize(
  recitationCode: string,
  tier: "original" | "mp3_64" | "opus_48",
): Promise<number | null> {
  return invoke<number | null>("audio_estimate_recitation_size", {
    recitationCode,
    tier,
  });
}

export function audioGetSurahTimings(
  recitationCode: string,
  surah: number,
  level: "phoneme" | "letter" | "word" | "ayah",
): Promise<CachedTimingsDto> {
  return invoke<CachedTimingsDto>("audio_get_surah_timings", {
    recitationCode,
    surah,
    level,
  });
}

export function audioToggleFavoriteRecitation(
  recitationCode: string,
): Promise<boolean> {
  return invoke<boolean>("audio_toggle_favorite_recitation", {
    recitationCode,
  });
}

export function audioGetPrefs(): Promise<AudioPrefsDto> {
  return invoke<AudioPrefsDto>("audio_get_prefs");
}

export function audioSetPref(key: string, value: string): Promise<void> {
  return invoke<void>("audio_set_pref", { key, value });
}

export interface OfflineRecitationDto {
  recitationCode: string;
  tier: string;
  surahCount: number;
  totalBytes: number;
  status: string;
}

export interface AudioDownloadProgress {
  recitationCode: string;
  tier: string;
  surah?: number | null;
  completedSurahs: number;
  totalSurahs: number;
  bytesDownloaded: number;
  totalBytes: number;
  percent: number;
  state: "downloading" | "paused" | "completed" | "cancelled";
}

export function audioListOfflineRecitations(): Promise<OfflineRecitationDto[]> {
  return invoke<OfflineRecitationDto[]>("audio_list_offline_recitations");
}

export function audioDownloadRecitation(
  recitationCode: string,
  tier: "original" | "mp3_64" | "opus_48",
): Promise<OfflineRecitationDto> {
  return invoke<OfflineRecitationDto>("audio_download_recitation", {
    recitationCode,
    tier,
  });
}

export interface OfflineSurahStatusDto {
  surah: number;
  status: "downloaded" | "downloading" | "none";
  bytes: number;
}

export function audioDownloadSurah(
  recitationCode: string,
  surah: number,
  tier: "original" | "mp3_64" | "opus_48",
): Promise<OfflineRecitationDto> {
  return invoke<OfflineRecitationDto>("audio_download_surah", {
    recitationCode,
    surah,
    tier,
  });
}

export function audioListDownloadedSurahs(
  recitationCode: string,
  tier: "original" | "mp3_64" | "opus_48",
): Promise<OfflineSurahStatusDto[]> {
  return invoke<OfflineSurahStatusDto[]>("audio_list_downloaded_surahs", {
    recitationCode,
    tier,
  });
}

export function audioPauseRecitationDownload(
  recitationCode: string,
  tier: string,
): Promise<boolean> {
  return invoke<boolean>("audio_pause_recitation_download", {
    recitationCode,
    tier,
  });
}

export function audioCancelRecitationDownload(
  recitationCode: string,
  tier: string,
): Promise<void> {
  return invoke<void>("audio_cancel_recitation_download", {
    recitationCode,
    tier,
  });
}

export function audioDeleteRecitation(
  recitationCode: string,
  tier: string,
): Promise<void> {
  return invoke<void>("audio_delete_recitation", {
    recitationCode,
    tier,
  });
}

export function audioDeleteSurah(
  recitationCode: string,
  surah: number,
  tier: string,
): Promise<void> {
  return invoke<void>("audio_delete_surah", {
    recitationCode,
    surah,
    tier,
  });
}

export function audioResolveLocalSurahUrl(
  recitationCode: string,
  surah: number,
): Promise<string | null> {
  return invoke<string | null>("audio_resolve_local_surah_url", {
    recitationCode,
    surah,
  });
}

export function audioUpdateMediaMetadata(input: {
  title: string;
  artist: string;
  album: string;
  coverUrl?: string | null;
  durationMs?: number | null;
}): Promise<void> {
  return invoke<void>("audio_update_media_metadata", {
    title: input.title,
    artist: input.artist,
    album: input.album,
    coverUrl: input.coverUrl ?? null,
    durationMs: input.durationMs ?? null,
  });
}

export function audioUpdateMediaPlayback(
  playbackState: "playing" | "paused" | "stopped",
  positionMs?: number | null,
): Promise<void> {
  return invoke<void>("audio_update_media_playback", {
    playbackState,
    positionMs: positionMs ?? null,
  });
}

export function audioStreamPlay(input: {
  url: string;
  startMs: number;
  durationMs?: number | null;
}): Promise<void> {
  return invoke<void>("audio_stream_play", {
    url: input.url,
    startMs: Math.max(0, Math.round(input.startMs)),
    durationMs:
      typeof input.durationMs === "number" && input.durationMs > 0
        ? Math.round(input.durationMs)
        : null,
  });
}

export function audioStreamPause(): Promise<void> {
  return invoke<void>("audio_stream_pause");
}

export function audioStreamResume(): Promise<void> {
  return invoke<void>("audio_stream_resume");
}

export function audioStreamStop(): Promise<void> {
  return invoke<void>("audio_stream_stop");
}
