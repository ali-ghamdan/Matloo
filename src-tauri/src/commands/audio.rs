use std::fs;
use std::io::{self, BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::TcpListener;
use std::path::{Component, Path, PathBuf};
use std::thread;
use std::time::Duration;

use futures_util::StreamExt;
use reqwest::StatusCode;
use reqwest::header::{ETAG, IF_NONE_MATCH, RANGE, USER_AGENT};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::AsyncWriteExt;
use tokio_util::sync::CancellationToken;

use crate::audio_cache::{
    AudioCacheDb, AudioPrefsDto, CachedRecitationDto, CachedSurahFileDto, CachedTimingsDto,
    OfflineRecitationDto, OfflineSurahStatusDto, delete_offline_recitation,
    delete_offline_surah_row, delete_offline_surah_rows, delete_recitation_timings_if_unused,
    get_audio_prefs, get_cached_timings, get_sync_meta, list_cached_recitations,
    list_cached_surah_files, list_offline_recitations, recalculate_offline_recitation,
    set_audio_pref, set_sync_meta, toggle_favorite_recitation, upsert_cached_timings,
    upsert_offline_recitation, upsert_offline_surah,
};
use crate::commands::resources::{DownloadRegistry, compute_file_sha256};
use crate::db::unix_timestamp_secs;
use crate::error::AppError;
use crate::media_controls::{MediaControlsState, update_metadata, update_playback};

const MP3QURAN_BASE_URL: &str = "https://api.mp3quran.net/v4";
const ALLOWED_TIMING_LEVELS: [&str; 4] = ["phoneme", "letter", "word", "ayah"];
const ALLOWED_PREF_KEYS: [&str; 7] = [
    "last_recitation_code",
    "last_start_surah",
    "last_start_ayah",
    "last_end_surah",
    "last_end_ayah",
    "preferred_offline_tier",
    "auto_follow",
];

fn build_http_client() -> Result<reqwest::Client, AppError> {
    reqwest::Client::builder()
        .build()
        .map_err(|e| AppError::Network(e.to_string()))
}

fn user_agent_header() -> String {
    format!("Matloo/{}", env!("CARGO_PKG_VERSION"))
}

#[derive(Debug, Deserialize)]
struct ApiListEnvelope<T> {
    data: Vec<T>,
}

#[derive(Debug, Deserialize)]
struct ApiSingleEnvelope<T> {
    data: T,
}

#[derive(Debug, Deserialize)]
struct ApiReciterItem {
    id: i64,
    code: String,
    name: String,
    name_latin: Option<String>,
    image_url: Option<String>,
    recitation_count: Option<i64>,
    updated_at: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ApiRecitationReciterRef {
    name: String,
    code: String,
}

#[derive(Debug, Deserialize)]
struct ApiRiwayahRef {
    code: String,
    name: String,
}

#[derive(Debug, Deserialize)]
struct ApiRecitationItem {
    id: i64,
    code: String,
    reciter: ApiRecitationReciterRef,
    riwayahs: Vec<ApiRiwayahRef>,
    #[serde(default)]
    qiraahs: Vec<String>,
    style: Option<String>,
    has_ayah_timings: bool,
    coverage: serde_json::Value,
    audio: serde_json::Value,
    updated_at: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ApiSurahFileItem {
    surah: u16,
    duration_ms: Option<i64>,
    #[serde(default)]
    timings: serde_json::Value,
    #[serde(default)]
    files: serde_json::Value,
}

#[derive(Debug, Deserialize)]
struct ApiTimingsData {
    #[serde(default = "default_true")]
    complete: bool,
    ayahs: Option<serde_json::Value>,
    words: Option<serde_json::Value>,
    letters: Option<serde_json::Value>,
    phonemes: Option<serde_json::Value>,
}

fn default_true() -> bool {
    true
}

#[tauri::command]
pub async fn audio_list_recitations(
    force_refresh: Option<bool>,
    state: State<'_, AudioCacheDb>,
) -> Result<Vec<CachedRecitationDto>, AppError> {
    let force = force_refresh.unwrap_or(false);
    let (cached, saved_etag) = {
        let conn = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
        let rows = list_cached_recitations(&conn)?;
        let etag = get_sync_meta(&conn, "recitations_etag")?;
        (rows, etag)
    };

    if !force && !cached.is_empty() {
        return Ok(cached);
    }

    let client = build_http_client()?;

    // Fetch reciters (for optional image_url / name_latin metadata)
    let reciters_resp = client
        .get(format!("{MP3QURAN_BASE_URL}/reciters?locale=ar&all=true"))
        .header(USER_AGENT, user_agent_header())
        .send()
        .await
        .map_err(|e| AppError::Network(e.to_string()))?;

    let reciters_list: Vec<ApiReciterItem> = if reciters_resp.status().is_success() {
        reciters_resp
            .json::<ApiListEnvelope<ApiReciterItem>>()
            .await
            .map_err(|e| AppError::Network(e.to_string()))?
            .data
    } else {
        Vec::new()
    };

    // Fetch recitations with ayah timings
    let mut req = client
        .get(format!(
            "{MP3QURAN_BASE_URL}/recitations?locale=ar&has=ayah_timings&all=true"
        ))
        .header(USER_AGENT, user_agent_header());
    if let Some(ref etag) = saved_etag
        && !cached.is_empty()
    {
        req = req.header(IF_NONE_MATCH, etag);
    }

    let recitations_resp = req
        .send()
        .await
        .map_err(|e| AppError::Network(e.to_string()))?;

    if recitations_resp.status() == StatusCode::NOT_MODIFIED {
        return Ok(cached);
    }
    if !recitations_resp.status().is_success() {
        return Err(AppError::Network(format!(
            "mp3quran /recitations returned HTTP {}",
            recitations_resp.status()
        )));
    }

    let new_etag = recitations_resp
        .headers()
        .get(ETAG)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());

    let recitations_list: Vec<ApiRecitationItem> = recitations_resp
        .json::<ApiListEnvelope<ApiRecitationItem>>()
        .await
        .map_err(|e| AppError::Network(e.to_string()))?
        .data;

    let mut conn = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
    let tx = conn.transaction()?;

    for r in &reciters_list {
        tx.execute(
            "INSERT INTO reciters (code, id, name, name_latin, image_url, recitation_count, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(code) DO UPDATE SET
                 id = excluded.id,
                 name = excluded.name,
                 name_latin = excluded.name_latin,
                 image_url = excluded.image_url,
                 recitation_count = excluded.recitation_count,
                 updated_at = excluded.updated_at",
            params![
                r.code,
                r.id,
                r.name,
                r.name_latin,
                r.image_url,
                r.recitation_count.unwrap_or(0),
                r.updated_at
            ],
        )?;
    }

    for item in &recitations_list {
        let primary_riwayah = item.riwayahs.first();
        let riwayah_code = primary_riwayah
            .map(|w| w.code.as_str())
            .unwrap_or("hafs_an_asim");
        let riwayah_name = primary_riwayah
            .map(|w| w.name.as_str())
            .unwrap_or("حفص عن عاصم");
        let qiraah_code = item.qiraahs.first().cloned();
        let coverage_json = serde_json::to_string(&item.coverage)?;
        let audio_json = serde_json::to_string(&item.audio)?;

        tx.execute(
            "INSERT INTO recitations (
                 code, id, reciter_code, reciter_name, riwayah_code, riwayah_name,
                 qiraah_code, style, has_ayah_timings, coverage_json, audio_json, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
             ON CONFLICT(code) DO UPDATE SET
                 id = excluded.id,
                 reciter_code = excluded.reciter_code,
                 reciter_name = excluded.reciter_name,
                 riwayah_code = excluded.riwayah_code,
                 riwayah_name = excluded.riwayah_name,
                 qiraah_code = excluded.qiraah_code,
                 style = excluded.style,
                 has_ayah_timings = excluded.has_ayah_timings,
                 coverage_json = excluded.coverage_json,
                 audio_json = excluded.audio_json,
                 updated_at = excluded.updated_at",
            params![
                item.code,
                item.id,
                item.reciter.code,
                item.reciter.name,
                riwayah_code,
                riwayah_name,
                qiraah_code,
                item.style,
                if item.has_ayah_timings { 1 } else { 0 },
                coverage_json,
                audio_json,
                item.updated_at
            ],
        )?;
    }

    if let Some(etag) = new_etag {
        set_sync_meta(&tx, "recitations_etag", &etag)?;
    }
    tx.commit()?;

    list_cached_recitations(&conn)
}

#[tauri::command]
pub async fn audio_get_recitation_surahs(
    recitation_code: String,
    force_refresh: Option<bool>,
    state: State<'_, AudioCacheDb>,
) -> Result<Vec<CachedSurahFileDto>, AppError> {
    if recitation_code.trim().is_empty() {
        return Err(AppError::Validation("recitationCode cannot be empty".into()));
    }
    let force = force_refresh.unwrap_or(false);
    if !force {
        let conn = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
        let cached = list_cached_surah_files(&conn, &recitation_code)?;
        if !cached.is_empty() {
            return Ok(cached);
        }
    }

    let client = build_http_client()?;
    let list = fetch_surah_files(&client, &recitation_code).await?;
    let conn = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
    persist_surah_files(&conn, &recitation_code, &list)?;
    list_cached_surah_files(&conn, &recitation_code)
}

async fn probe_content_length_head(client: &reqwest::Client, url: &str) -> Option<u64> {
    let resp = client
        .head(url)
        .header(USER_AGENT, user_agent_header())
        .timeout(Duration::from_secs(5))
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    resp.content_length().filter(|&len| len > 0)
}

fn persist_discovered_surh_bytes(
    conn: &Connection,
    recitation_code: &str,
    tier: &str,
    surah: u16,
    bytes: u64,
) {
    let files_json: Option<String> = conn
        .query_row(
            "SELECT files_json FROM surah_files WHERE recitation_code = ?1 AND surah = ?2",
            params![recitation_code, surah],
            |row| row.get(0),
        )
        .optional()
        .ok()
        .flatten();
    let Some(files_json) = files_json else {
        return;
    };
    let Ok(mut root) = serde_json::from_str::<serde_json::Value>(&files_json) else {
        return;
    };
    let Some(root_obj) = root.as_object_mut() else {
        return;
    };
    let tier_entry = root_obj
        .entry(tier.to_string())
        .or_insert_with(|| serde_json::json!({}));
    if !tier_entry.is_object() {
        *tier_entry = serde_json::json!({});
    }
    tier_entry["bytes"] = serde_json::json!(bytes);
    let Ok(new_json) = serde_json::to_string(&root) else {
        return;
    };
    let _ = conn.execute(
        "UPDATE surah_files SET files_json = ?1 WHERE recitation_code = ?2 AND surah = ?3",
        params![new_json, recitation_code, surah],
    );
}

#[tauri::command]
pub async fn audio_estimate_recitation_size(
    recitation_code: String,
    tier: String,
    state: State<'_, AudioCacheDb>,
) -> Result<Option<u64>, AppError> {
    validate_tier(&tier)?;
    let client = build_http_client()?;

    let (mut rows, audio_json) = {
        let conn = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
        let rows = list_cached_surah_files(&conn, &recitation_code)?;
        let audio_json: Option<String> = conn
            .query_row(
                "SELECT audio_json FROM recitations WHERE code = ?1",
                params![recitation_code],
                |row| row.get(0),
            )
            .optional()?;
        (rows, audio_json.unwrap_or_default())
    };

    if rows.is_empty() {
        let fetched = fetch_surah_files(&client, &recitation_code).await?;
        {
            let conn = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
            persist_surah_files(&conn, &recitation_code, &fetched)?;
        }
        let conn = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
        rows = list_cached_surah_files(&conn, &recitation_code)?;
    }
    if rows.is_empty() {
        return Ok(None);
    }

    let mut known_bytes_sum: u64 = 0;
    let mut missing_surah_urls: Vec<(u16, String)> = Vec::new();

    for row in &rows {
        let info = serde_json::from_str::<serde_json::Value>(&row.files_json)
            .ok()
            .and_then(|files| {
                files
                    .get(tier.as_str())
                    .or_else(|| files.get("original"))
                    .cloned()
            });

        let known_bytes = info
            .as_ref()
            .and_then(|info| info.get("bytes"))
            .and_then(|v| v.as_u64())
            .filter(|&bytes| bytes > 0);
        let has_known_bytes = known_bytes.is_some();
        if let Some(bytes) = known_bytes {
            known_bytes_sum += bytes;
        }

        if !has_known_bytes {
            let url = info
                .as_ref()
                .and_then(|info| info.get("url"))
                .and_then(|v| v.as_str())
                .map(str::to_string)
                .or_else(|| build_template_url(&audio_json, row.surah, &tier));
            if let Some(url) = url {
                missing_surah_urls.push((row.surah, url));
            }
        }
    }

    if missing_surah_urls.is_empty() && known_bytes_sum > 0 {
        return Ok(Some(known_bytes_sum));
    }

    let probed: Vec<(u16, Option<u64>)> = futures_util::stream::iter(
        missing_surah_urls
            .into_iter()
            .map(|(surah, url)| {
                let client = client.clone();
                async move { (surah, probe_content_length_head(&client, &url).await) }
            }),
    )
    .buffer_unordered(16)
    .collect()
    .await;

    let probed_sum: u64 = probed.iter().filter_map(|(_, len)| *len).sum();
    let total = known_bytes_sum.saturating_add(probed_sum);
    if total == 0 {
        return Ok(None);
    }

    // Cache discovered byte counts back so subsequent calls are instant (best-effort).
    {
        let conn = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
        for (surah, len) in &probed {
            let Some(len) = len else { continue };
            let Some(row) = rows.iter().find(|r| r.surah == *surah) else {
                continue;
            };
            let Ok(mut root) =
                serde_json::from_str::<serde_json::Value>(&row.files_json)
            else {
                continue;
            };
            let Some(root_obj) = root.as_object_mut() else {
                continue;
            };
            let tier_entry = root_obj
                .entry(tier.clone())
                .or_insert_with(|| serde_json::json!({}));
            if !tier_entry.is_object() {
                *tier_entry = serde_json::json!({});
            }
            tier_entry["bytes"] = serde_json::json!(len);
            let Ok(new_json) = serde_json::to_string(&root) else {
                continue;
            };
            let _ = conn.execute(
                "UPDATE surah_files SET files_json = ?1 WHERE recitation_code = ?2 AND surah = ?3",
                params![new_json, recitation_code, surah],
            );
        }
    }

    Ok(Some(total))
}

#[tauri::command]
pub async fn audio_get_surah_timings(
    recitation_code: String,
    surah: u16,
    level: String,
    state: State<'_, AudioCacheDb>,
) -> Result<CachedTimingsDto, AppError> {
    if !(1..=114).contains(&surah) {
        return Err(AppError::Validation("surah must be between 1 and 114".into()));
    }
    if !ALLOWED_TIMING_LEVELS.contains(&level.as_str()) {
        return Err(AppError::Validation(format!(
            "invalid timing level '{level}'"
        )));
    }

    {
        let conn = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
        if let Some(cached) = get_cached_timings(&conn, &recitation_code, surah, &level)? {
            return Ok(cached);
        }
    }

    let client = build_http_client()?;
    let url = format!(
        "{MP3QURAN_BASE_URL}/recitations/{recitation_code}/surahs/{surah}/{level}-timings"
    );
    let resp = client
        .get(url)
        .header(USER_AGENT, user_agent_header())
        .send()
        .await
        .map_err(|e| AppError::Network(e.to_string()))?;

    if resp.status() == StatusCode::NOT_FOUND {
        return Err(AppError::NotFound(format!(
            "{level}-timings unavailable for {recitation_code} surah {surah}"
        )));
    }
    if !resp.status().is_success() {
        return Err(AppError::Network(format!(
            "mp3quran /{level}-timings returned HTTP {}",
            resp.status()
        )));
    }

    let envelope: ApiSingleEnvelope<ApiTimingsData> = resp
        .json()
        .await
        .map_err(|e| AppError::Network(e.to_string()))?;

    let entries = match level.as_str() {
        "ayah" => envelope.data.ayahs,
        "word" => envelope.data.words,
        "letter" => envelope.data.letters,
        "phoneme" => envelope.data.phonemes,
        _ => None,
    }
    .unwrap_or(serde_json::Value::Array(Vec::new()));

    let payload_json = serde_json::to_string(&entries)?;
    let complete = envelope.data.complete;

    let conn = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
    upsert_cached_timings(&conn, &recitation_code, surah, &level, complete, &payload_json)?;

    Ok(CachedTimingsDto {
        recitation_code,
        surah,
        level,
        complete,
        payload_json,
    })
}

#[tauri::command]
pub fn audio_toggle_favorite_recitation(
    recitation_code: String,
    state: State<'_, AudioCacheDb>,
) -> Result<bool, AppError> {
    let conn = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
    toggle_favorite_recitation(&conn, &recitation_code)
}

#[tauri::command]
pub fn audio_get_prefs(state: State<'_, AudioCacheDb>) -> Result<AudioPrefsDto, AppError> {
    let conn = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
    get_audio_prefs(&conn)
}

#[tauri::command]
pub fn audio_set_pref(
    key: String,
    value: String,
    state: State<'_, AudioCacheDb>,
) -> Result<(), AppError> {
    if !ALLOWED_PREF_KEYS.contains(&key.as_str()) {
        return Err(AppError::Validation(format!("unknown audio pref '{key}'")));
    }
    let conn = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
    set_audio_pref(&conn, &key, &value)
}

const AUDIO_PROGRESS_EVENT: &str = "audio-download-progress";
const ALLOWED_TIERS: [&str; 3] = ["original", "mp3_64", "opus_48"];
const AUDIO_PART_SUFFIX: &str = ".part";

async fn fetch_surah_files(
    client: &reqwest::Client,
    recitation_code: &str,
) -> Result<Vec<ApiSurahFileItem>, AppError> {
    let url = format!("{MP3QURAN_BASE_URL}/recitations/{recitation_code}/surahs?all=true");
    let resp = client
        .get(url)
        .header(USER_AGENT, user_agent_header())
        .send()
        .await
        .map_err(|e| AppError::Network(e.to_string()))?;

    if resp.status() == StatusCode::NOT_FOUND {
        return Err(AppError::NotFound(format!(
            "recitation '{recitation_code}' not found"
        )));
    }
    if !resp.status().is_success() {
        return Err(AppError::Network(format!(
            "mp3quran /surahs returned HTTP {}",
            resp.status()
        )));
    }

    Ok(resp
        .json::<ApiListEnvelope<ApiSurahFileItem>>()
        .await
        .map_err(|e| AppError::Network(e.to_string()))?
        .data)
}

fn persist_surah_files(
    conn: &Connection,
    recitation_code: &str,
    list: &[ApiSurahFileItem],
) -> Result<(), AppError> {
    let now = unix_timestamp_secs();
    for item in list {
        let timings_json = serde_json::to_string(&item.timings)?;
        let files_json = serde_json::to_string(&item.files)?;
        conn.execute(
            "INSERT INTO surah_files (recitation_code, surah, duration_ms, timings_json, files_json, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(recitation_code, surah) DO UPDATE SET
                 duration_ms = excluded.duration_ms,
                 timings_json = excluded.timings_json,
                 files_json = excluded.files_json,
                 updated_at = excluded.updated_at",
            params![
                recitation_code,
                item.surah,
                item.duration_ms,
                timings_json,
                files_json,
                now
            ],
        )?;
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioDownloadProgress {
    pub recitation_code: String,
    pub tier: String,
    pub surah: Option<u16>,
    pub completed_surahs: usize,
    pub total_surahs: usize,
    pub bytes_downloaded: u64,
    pub total_bytes: u64,
    pub percent: f64,
    pub state: String,
}

fn validate_tier(tier: &str) -> Result<(), AppError> {
    if !ALLOWED_TIERS.contains(&tier) {
        return Err(AppError::Validation(format!(
            "invalid audio tier '{tier}'"
        )));
    }
    Ok(())
}

pub(crate) fn sanitize_recitation_dir(code: &str) -> Result<String, AppError> {
    let trimmed = code.trim();
    if trimmed.is_empty() || trimmed.contains("..") || trimmed.contains('\\') {
        return Err(AppError::Validation(format!(
            "invalid recitation code '{code}'"
        )));
    }
    for segment in trimmed.split('/') {
        if segment.is_empty() || segment == "." {
            return Err(AppError::Validation(format!(
                "invalid recitation code '{code}'"
            )));
        }
    }
    Ok(trimmed.replace('/', "__"))
}

fn recitations_root(app: &AppHandle) -> Result<PathBuf, AppError> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::Io(io::Error::other(e.to_string())))?;
    Ok(app_data_dir.join("recitations"))
}

fn recitation_tier_dir(
    app: &AppHandle,
    recitation_code: &str,
    tier: &str,
) -> Result<PathBuf, AppError> {
    Ok(recitations_root(app)?
        .join(sanitize_recitation_dir(recitation_code)?)
        .join(tier))
}

fn download_key(recitation_code: &str, tier: &str) -> Result<String, AppError> {
    Ok(format!(
        "audio/{}/{tier}",
        sanitize_recitation_dir(recitation_code)?
    ))
}

fn surah_download_key(recitation_code: &str, tier: &str, surah: u16) -> Result<String, AppError> {
    Ok(format!(
        "audio-surah/{}/{tier}/{surah:03}",
        sanitize_recitation_dir(recitation_code)?
    ))
}

fn scan_downloaded_surahs_on_disk(target_dir: &Path, tier: &str) -> Vec<(u16, u64, String)> {
    let extensions: [&str; 2] = if tier == "opus_48" {
        ["opus", "mp3"]
    } else {
        ["mp3", "opus"]
    };
    let mut out = Vec::new();
    for surah in 1..=114u16 {
        for ext in extensions {
            let path = target_dir.join(format!("{surah:03}.{ext}"));
            if path.is_file() {
                let bytes = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
                out.push((surah, bytes, ext.to_string()));
                break;
            }
        }
    }
    out
}

fn has_partial_surah_on_disk(target_dir: &Path, surah: u16, tier: &str) -> bool {
    let extensions: [&str; 2] = if tier == "opus_48" {
        ["opus", "mp3"]
    } else {
        ["mp3", "opus"]
    };
    extensions
        .iter()
        .any(|ext| target_dir.join(format!("{surah:03}.{ext}{AUDIO_PART_SUFFIX}")).is_file())
}

fn partial_surah_bytes_on_disk(target_dir: &Path, surah: u16, tier: &str) -> u64 {
    let extensions: [&str; 2] = if tier == "opus_48" {
        ["opus", "mp3"]
    } else {
        ["mp3", "opus"]
    };
    for ext in extensions {
        let path = target_dir.join(format!("{surah:03}.{ext}{AUDIO_PART_SUFFIX}"));
        if path.is_file() {
            return fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        }
    }
    0
}

pub(crate) fn parse_byte_range(header: &str, total_len: u64) -> Option<(u64, u64)> {
    if total_len == 0 {
        return None;
    }
    let spec = header.trim().strip_prefix("bytes=")?;
    if spec.contains(',') {
        return None;
    }
    let (start_raw, end_raw) = spec.split_once('-')?;
    let start_raw = start_raw.trim();
    let end_raw = end_raw.trim();

    if start_raw.is_empty() {
        let suffix: u64 = end_raw.parse().ok()?;
        if suffix == 0 {
            return None;
        }
        return Some((total_len.saturating_sub(suffix), total_len - 1));
    }

    let start: u64 = start_raw.parse().ok()?;
    if start >= total_len {
        return None;
    }
    let end = if end_raw.is_empty() {
        total_len - 1
    } else {
        end_raw.parse::<u64>().ok()?.min(total_len - 1)
    };
    if end < start {
        return None;
    }
    Some((start, end))
}

pub struct LocalAudioServerState {
    pub port: u16,
}

pub fn start_local_audio_server(app_data_dir: PathBuf) -> Result<LocalAudioServerState, AppError> {
    let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|e| {
        AppError::Io(io::Error::other(format!(
            "failed to bind local audio server: {e}"
        )))
    })?;
    let port = listener
        .local_addr()
        .map_err(|e| {
            AppError::Io(io::Error::other(format!(
                "failed to read local audio server addr: {e}"
            )))
        })?
        .port();

    thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else {
                continue;
            };
            let root = app_data_dir.clone();
            thread::spawn(move || {
                handle_local_audio_tcp(&mut stream, &root);
            });
        }
    });

    Ok(LocalAudioServerState { port })
}

fn write_http_error(stream: &mut std::net::TcpStream, status: &str, body: &[u8]) {
    let header = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(header.as_bytes());
    let _ = stream.write_all(body);
}

fn handle_local_audio_tcp(stream: &mut std::net::TcpStream, app_data_dir: &Path) {
    let Ok(cloned) = stream.try_clone() else {
        return;
    };
    let mut reader = BufReader::new(cloned);
    let mut request_line = String::new();
    if reader.read_line(&mut request_line).is_err() || request_line.is_empty() {
        return;
    }

    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or_default();
    let raw_target = parts.next().unwrap_or_default();
    if method != "GET" && method != "HEAD" {
        write_http_error(stream, "405 Method Not Allowed", b"Method Not Allowed");
        return;
    }

    let mut range_header: Option<String> = None;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).is_err() {
            return;
        }
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            break;
        }
        if let Some((name, value)) = trimmed.split_once(':')
            && name.trim().eq_ignore_ascii_case("range")
        {
            range_header = Some(value.trim().to_string());
        }
    }

    let uri_path = raw_target.split('?').next().unwrap_or_default();
    let relative = uri_path.trim_start_matches('/');
    let rel_path = Path::new(relative);
    if relative.is_empty()
        || rel_path
            .components()
            .any(|component| !matches!(component, Component::Normal(_)))
    {
        write_http_error(stream, "404 Not Found", b"Not Found");
        return;
    }

    let file_path = app_data_dir.join("recitations").join(rel_path);
    let Ok(metadata) = fs::metadata(&file_path) else {
        write_http_error(stream, "404 Not Found", b"Not Found");
        return;
    };
    if !metadata.is_file() {
        write_http_error(stream, "404 Not Found", b"Not Found");
        return;
    }
    let Ok(mut file) = fs::File::open(&file_path) else {
        write_http_error(stream, "404 Not Found", b"Not Found");
        return;
    };

    let total_len = metadata.len();
    let content_type = match file_path
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "opus" => "audio/ogg",
        "mp3" => "audio/mpeg",
        _ => "application/octet-stream",
    };

    if let Some((start, end)) = range_header
        .as_deref()
        .and_then(|header| parse_byte_range(header, total_len))
    {
        let len = end - start + 1;
        if file.seek(SeekFrom::Start(start)).is_err() {
            write_http_error(stream, "500 Internal Server Error", b"Seek Error");
            return;
        }
        let header = format!(
            "HTTP/1.1 206 Partial Content\r\nContent-Type: {content_type}\r\nAccept-Ranges: bytes\r\nContent-Length: {len}\r\nContent-Range: bytes {start}-{end}/{total_len}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n"
        );
        if stream.write_all(header.as_bytes()).is_err() {
            return;
        }
        if method != "HEAD" {
            let mut limited = file.take(len);
            let _ = io::copy(&mut limited, stream);
        }
        return;
    }

    let header = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nAccept-Ranges: bytes\r\nContent-Length: {total_len}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n"
    );
    if stream.write_all(header.as_bytes()).is_err() {
        return;
    }
    if method != "HEAD" {
        let _ = io::copy(&mut file, stream);
    }
}

pub fn serve_local_audio_request(
    app_data_dir: &Path,
    uri_path: &str,
    range_header: Option<&str>,
) -> tauri::http::Response<Vec<u8>> {
    let not_found = || {
        tauri::http::Response::builder()
            .status(404)
            .header("Content-Type", "text/plain; charset=utf-8")
            .body(b"Not Found".to_vec())
            .expect("static 404 response")
    };

    let relative = uri_path.trim_start_matches('/');
    if relative.is_empty() {
        return not_found();
    }

    let rel_path = Path::new(relative);
    if rel_path
        .components()
        .any(|component| !matches!(component, Component::Normal(_)))
    {
        return not_found();
    }

    let file_path = app_data_dir.join("recitations").join(rel_path);
    let Ok(metadata) = fs::metadata(&file_path) else {
        return not_found();
    };
    if !metadata.is_file() {
        return not_found();
    }
    let Ok(mut file) = fs::File::open(&file_path) else {
        return not_found();
    };
    let total_len = metadata.len();
    let content_type = match file_path
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "opus" => "audio/ogg",
        "mp3" => "audio/mpeg",
        _ => "application/octet-stream",
    };

    if let Some((start, end)) = range_header.and_then(|header| parse_byte_range(header, total_len)) {
        let len = end - start + 1;
        if file.seek(SeekFrom::Start(start)).is_err() {
            return not_found();
        }
        let mut buffer = vec![0u8; len as usize];
        if file.read_exact(&mut buffer).is_err() {
            return not_found();
        }
        return tauri::http::Response::builder()
            .status(206)
            .header("Content-Type", content_type)
            .header("Accept-Ranges", "bytes")
            .header("Content-Length", len.to_string())
            .header("Content-Range", format!("bytes {start}-{end}/{total_len}"))
            .body(buffer)
            .expect("valid partial response");
    }

    let mut buffer = Vec::with_capacity(total_len as usize);
    if file.read_to_end(&mut buffer).is_err() {
        return not_found();
    }
    tauri::http::Response::builder()
        .status(200)
        .header("Content-Type", content_type)
        .header("Accept-Ranges", "bytes")
        .header("Content-Length", total_len.to_string())
        .body(buffer)
        .expect("valid full response")
}

struct SurahTierFile {
    url: String,
    bytes: Option<u64>,
    sha256: Option<String>,
}

fn build_template_url(audio_json: &str, surah: u16, tier: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(audio_json).ok()?;
    let base = value.get("base")?.as_str()?;
    let files = value.get("files")?.as_object()?;
    let pattern = files
        .get(tier)
        .or_else(|| files.get("original"))?
        .as_str()?;
    let padded = format!("{surah:03}");
    let file_part = pattern.replace("{surah:03d}", &padded);
    Some(format!(
        "{}/{}",
        base.trim_end_matches('/'),
        file_part.trim_start_matches('/')
    ))
}

fn tier_file_ref(
    files_json: &str,
    audio_json: &str,
    surah: u16,
    tier: &str,
) -> Option<SurahTierFile> {
    if let Ok(value) = serde_json::from_str::<serde_json::Value>(files_json)
        && let Some(object) = value.as_object()
        && let Some(entry) = object.get(tier).or_else(|| object.get("original"))
        && let Some(url) = entry.get("url").and_then(|v| v.as_str())
    {
        return Some(SurahTierFile {
            url: url.to_string(),
            bytes: entry.get("bytes").and_then(|v| v.as_u64()),
            sha256: entry
                .get("sha256")
                .and_then(|v| v.as_str())
                .map(str::to_string),
        });
    }
    let url = build_template_url(audio_json, surah, tier)?;
    Some(SurahTierFile {
        url,
        bytes: None,
        sha256: None,
    })
}

fn audio_file_extension(url: &str, tier: &str) -> String {
    let from_url = url
        .split(['?', '#'])
        .next()
        .and_then(|path| Path::new(path).extension())
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase());
    match from_url.as_deref() {
        Some("mp3") => "mp3".to_string(),
        Some("opus") | Some("ogg") => "opus".to_string(),
        _ if tier == "opus_48" => "opus".to_string(),
        _ => "mp3".to_string(),
    }
}

fn available_timing_levels(timings_json: &str) -> Vec<String> {
    match serde_json::from_str::<serde_json::Value>(timings_json) {
        Ok(serde_json::Value::Array(items)) => items
            .iter()
            .filter_map(|item| item.as_str().map(str::to_string))
            .collect(),
        _ => Vec::new(),
    }
}

#[allow(clippy::too_many_arguments)]
fn emit_audio_progress(
    app: &AppHandle,
    recitation_code: &str,
    tier: &str,
    surah: Option<u16>,
    completed_surahs: usize,
    total_surahs: usize,
    bytes_downloaded: u64,
    total_bytes: u64,
    state: &str,
) {
    let percent = if total_bytes > 0 {
        (bytes_downloaded as f64 / total_bytes as f64 * 100.0).clamp(0.0, 100.0)
    } else {
        (completed_surahs as f64 / total_surahs.max(1) as f64 * 100.0).clamp(0.0, 100.0)
    };
    let _ = app.emit(
        AUDIO_PROGRESS_EVENT,
        AudioDownloadProgress {
            recitation_code: recitation_code.to_string(),
            tier: tier.to_string(),
            surah,
            completed_surahs,
            total_surahs,
            bytes_downloaded,
            total_bytes,
            percent,
            state: state.to_string(),
        },
    );
}

fn offline_row_exists(
    conn: &Connection,
    recitation_code: &str,
    tier: &str,
) -> Result<bool, AppError> {
    Ok(list_offline_recitations(conn)?
        .iter()
        .any(|row| row.recitation_code == recitation_code && row.tier == tier))
}

fn save_paused_status(
    state: &AudioCacheDb,
    recitation_code: &str,
    tier: &str,
    surah_count: u16,
    total_bytes: u64,
) -> Result<(), AppError> {
    let conn = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
    if offline_row_exists(&conn, recitation_code, tier)? {
        upsert_offline_recitation(
            &conn,
            recitation_code,
            tier,
            surah_count,
            total_bytes,
            "paused",
        )?;
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn pause_download(
    app: &AppHandle,
    state: &AudioCacheDb,
    recitation_code: &str,
    tier: &str,
    surah: Option<u16>,
    completed_surahs: usize,
    total_surahs: usize,
    bytes_downloaded: u64,
    total_bytes: u64,
) -> Result<(), AppError> {
    save_paused_status(
        state,
        recitation_code,
        tier,
        completed_surahs as u16,
        bytes_downloaded,
    )?;
    emit_audio_progress(
        app,
        recitation_code,
        tier,
        surah,
        completed_surahs,
        total_surahs,
        bytes_downloaded,
        total_bytes,
        "paused",
    );
    Ok(())
}

async fn download_audio_file_with_resume<F>(
    client: &reqwest::Client,
    url: &str,
    part_path: &Path,
    expected_sha256: Option<&str>,
    token: &CancellationToken,
    mut on_chunk: F,
) -> Result<(), AppError>
where
    F: FnMut(u64),
{
    if let Some(parent) = part_path.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }

    let existing_len = tokio::fs::metadata(part_path)
        .await
        .map(|m| m.len())
        .unwrap_or(0);

    let mut req = client.get(url).header(USER_AGENT, user_agent_header());
    if existing_len > 0 {
        req = req.header(RANGE, format!("bytes={existing_len}-"));
    }

    let response = req
        .send()
        .await
        .map_err(|e| AppError::Network(e.to_string()))?;

    let status = response.status();
    let (mut file, mut downloaded) = if status == StatusCode::PARTIAL_CONTENT && existing_len > 0 {
        let file = tokio::fs::OpenOptions::new()
            .append(true)
            .open(part_path)
            .await?;
        (file, existing_len)
    } else if status.is_success() {
        (tokio::fs::File::create(part_path).await?, 0u64)
    } else if status == StatusCode::RANGE_NOT_SATISFIABLE && existing_len > 0 {
        if let Some(expected) = expected_sha256 {
            let actual = compute_file_sha256(part_path)?;
            if !actual.eq_ignore_ascii_case(expected) {
                return Err(AppError::Validation(format!(
                    "SHA-256 mismatch on resumed file: expected {expected}, got {actual}"
                )));
            }
        }
        on_chunk(existing_len);
        return Ok(());
    } else {
        return Err(AppError::Network(format!(
            "unexpected HTTP status {status} for {url}"
        )));
    };

    on_chunk(downloaded);
    let mut stream = response.bytes_stream();

    loop {
        tokio::select! {
            _ = token.cancelled() => {
                file.flush().await?;
                return Err(AppError::Cancelled);
            }
            next = stream.next() => {
                match next {
                    Some(Ok(chunk)) => {
                        file.write_all(&chunk).await?;
                        downloaded = downloaded.saturating_add(chunk.len() as u64);
                        on_chunk(downloaded);
                    }
                    Some(Err(e)) => {
                        file.flush().await?;
                        return Err(AppError::Network(e.to_string()));
                    }
                    None => break,
                }
            }
        }
    }

    file.flush().await?;
    drop(file);

    if let Some(expected) = expected_sha256 {
        let actual = compute_file_sha256(part_path)?;
        if !actual.eq_ignore_ascii_case(expected) {
            return Err(AppError::Validation(format!(
                "SHA-256 mismatch: expected {expected}, got {actual}"
            )));
        }
    }

    Ok(())
}

async fn ensure_surah_timings(
    client: &reqwest::Client,
    state: &AudioCacheDb,
    token: &CancellationToken,
    recitation_code: &str,
    surah: u16,
    level: &str,
) -> Result<(), AppError> {
    {
        let conn = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
        if get_cached_timings(&conn, recitation_code, surah, level)?.is_some() {
            return Ok(());
        }
    }

    let url =
        format!("{MP3QURAN_BASE_URL}/recitations/{recitation_code}/surahs/{surah}/{level}-timings");
    let request = client
        .get(url)
        .header(USER_AGENT, user_agent_header())
        .send();
    let resp = tokio::select! {
        _ = token.cancelled() => return Err(AppError::Cancelled),
        response = request => response.map_err(|e| AppError::Network(e.to_string()))?,
    };

    if resp.status() == StatusCode::NOT_FOUND {
        return Ok(());
    }
    if !resp.status().is_success() {
        return Err(AppError::Network(format!(
            "mp3quran /{level}-timings returned HTTP {}",
            resp.status()
        )));
    }

    let envelope: ApiSingleEnvelope<ApiTimingsData> = resp
        .json()
        .await
        .map_err(|e| AppError::Network(e.to_string()))?;
    let entries = match level {
        "ayah" => envelope.data.ayahs,
        "word" => envelope.data.words,
        "letter" => envelope.data.letters,
        "phoneme" => envelope.data.phonemes,
        _ => None,
    }
    .unwrap_or(serde_json::Value::Array(Vec::new()));
    let payload_json = serde_json::to_string(&entries)?;

    let conn = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
    upsert_cached_timings(
        &conn,
        recitation_code,
        surah,
        level,
        envelope.data.complete,
        &payload_json,
    )?;
    Ok(())
}

#[tauri::command]
pub fn audio_list_offline_recitations(
    state: State<'_, AudioCacheDb>,
) -> Result<Vec<OfflineRecitationDto>, AppError> {
    let conn = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
    list_offline_recitations(&conn)
}

#[tauri::command]
pub fn audio_list_downloaded_surahs(
    recitation_code: String,
    tier: String,
    app: AppHandle,
    registry: State<'_, DownloadRegistry>,
) -> Result<Vec<OfflineSurahStatusDto>, AppError> {
    validate_tier(&tier)?;
    let target_dir = recitation_tier_dir(&app, &recitation_code, &tier)?;
    let full_active = registry.is_active(&download_key(&recitation_code, &tier)?);
    let downloaded = scan_downloaded_surahs_on_disk(&target_dir, &tier);

    let mut out = Vec::new();
    for surah in 1..=114u16 {
        if let Some((_, bytes, _)) = downloaded.iter().find(|(s, _, _)| *s == surah) {
            out.push(OfflineSurahStatusDto {
                surah,
                status: "downloaded".to_string(),
                bytes: *bytes,
            });
            continue;
        }
        let surah_active = surah_download_key(&recitation_code, &tier, surah)
            .map(|key| registry.is_active(&key))
            .unwrap_or(false);
        if surah_active || full_active || has_partial_surah_on_disk(&target_dir, surah, &tier) {
            out.push(OfflineSurahStatusDto {
                surah,
                status: "downloading".to_string(),
                bytes: partial_surah_bytes_on_disk(&target_dir, surah, &tier),
            });
        }
    }
    Ok(out)
}

#[tauri::command]
pub async fn audio_download_surah(
    recitation_code: String,
    surah: u16,
    tier: String,
    app: AppHandle,
    state: State<'_, AudioCacheDb>,
    registry: State<'_, DownloadRegistry>,
) -> Result<OfflineRecitationDto, AppError> {
    if !(1..=114).contains(&surah) {
        return Err(AppError::Validation(
            "surah must be between 1 and 114".into(),
        ));
    }
    validate_tier(&tier)?;
    let key = surah_download_key(&recitation_code, &tier, surah)?;
    let token = registry.register(&key)?;
    let result =
        run_single_surah_download(&app, &state, &token, &recitation_code, &tier, surah).await;
    registry.clear(&key);
    result
}

async fn run_single_surah_download(
    app: &AppHandle,
    state: &AudioCacheDb,
    token: &CancellationToken,
    recitation_code: &str,
    tier: &str,
    surah: u16,
) -> Result<OfflineRecitationDto, AppError> {
    let client = build_http_client()?;
    let target_dir = recitation_tier_dir(app, recitation_code, tier)?;
    tokio::fs::create_dir_all(&target_dir).await?;

    let (audio_json, has_ayah_timings, mut entry) = {
        let conn = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
        let recitation: Option<(String, bool)> = conn
            .query_row(
                "SELECT audio_json, has_ayah_timings FROM recitations WHERE code = ?1",
                params![recitation_code],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)? != 0)),
            )
            .optional()?;
        let (audio_json, has_ayah_timings) = recitation.ok_or_else(|| {
            AppError::NotFound(format!("recitation '{recitation_code}' not found"))
        })?;
        let entries = list_cached_surah_files(&conn, recitation_code)?;
        let entry = entries.into_iter().find(|e| e.surah == surah);
        (audio_json, has_ayah_timings, entry)
    };

    if entry.is_none() {
        let fetched = fetch_surah_files(&client, recitation_code).await?;
        let conn = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
        persist_surah_files(&conn, recitation_code, &fetched)?;
        entry = list_cached_surah_files(&conn, recitation_code)?
            .into_iter()
            .find(|e| e.surah == surah);
    }
    let entry = entry.ok_or_else(|| {
        AppError::NotFound(format!(
            "no surah file for '{recitation_code}' surah {surah}"
        ))
    })?;

    let file = tier_file_ref(&entry.files_json, &audio_json, surah, tier).ok_or_else(|| {
        AppError::NotFound(format!(
            "no audio file for '{recitation_code}' surah {surah} tier '{tier}'"
        ))
    })?;

    let ext = audio_file_extension(&file.url, tier);
    let final_path = target_dir.join(format!("{surah:03}.{ext}"));

    let before = scan_downloaded_surahs_on_disk(&target_dir, tier);
    let base_completed = before.len();
    let base_bytes: u64 = before.iter().map(|(_, bytes, _)| *bytes).sum();
    let expected_total = base_bytes.saturating_add(file.bytes.unwrap_or(0));

    let mut already_downloaded = false;
    if final_path.is_file() {
        let hash_ok = match &file.sha256 {
            Some(expected) => compute_file_sha256(&final_path)
                .map(|actual| actual.eq_ignore_ascii_case(expected))
                .unwrap_or(false),
            None => true,
        };
        if hash_ok {
            already_downloaded = true;
        } else {
            fs::remove_file(&final_path)?;
        }
    }

    if !already_downloaded {
        let part_path = target_dir.join(format!("{surah:03}.{ext}{AUDIO_PART_SUFFIX}"));
        let download = download_audio_file_with_resume(
            &client,
            &file.url,
            &part_path,
            file.sha256.as_deref(),
            token,
            |file_downloaded| {
                let current = base_bytes.saturating_add(file_downloaded);
                emit_audio_progress(
                    app,
                    recitation_code,
                    tier,
                    Some(surah),
                    base_completed,
                    114,
                    current,
                    expected_total.max(current),
                    "downloading",
                );
            },
        )
        .await;

        if let Err(err) = download {
            let part_size = fs::metadata(&part_path).map(|m| m.len()).unwrap_or(0);
            let current = base_bytes.saturating_add(part_size);
            let _ = pause_download(
                app,
                state,
                recitation_code,
                tier,
                Some(surah),
                base_completed,
                114,
                current,
                expected_total.max(current),
            );
            return Err(err);
        }

        fs::rename(&part_path, &final_path)?;
    }

    let size = fs::metadata(&final_path).map(|m| m.len()).unwrap_or(0);
    {
        let conn = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
        upsert_offline_surah(&conn, recitation_code, tier, surah, size, &ext)?;
    }

    let available = available_timing_levels(&entry.timings_json);
    let mut levels: Vec<&str> = Vec::new();
    if has_ayah_timings {
        levels.push("ayah");
    }
    for level in ["word", "letter", "phoneme"] {
        if available.iter().any(|item| item == level) {
            levels.push(level);
        }
    }
    for level in levels {
        ensure_surah_timings(&client, state, token, recitation_code, surah, level).await?;
    }

    let scanned = scan_downloaded_surahs_on_disk(&target_dir, tier);
    let surah_count = scanned.len() as u16;
    let total_bytes: u64 = scanned.iter().map(|(_, bytes, _)| *bytes).sum();
    let status = if surah_count == 114 {
        "completed"
    } else {
        "partial"
    };

    {
        let conn = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
        upsert_offline_recitation(
            &conn,
            recitation_code,
            tier,
            surah_count,
            total_bytes,
            status,
        )?;
    }
    emit_audio_progress(
        app,
        recitation_code,
        tier,
        Some(surah),
        surah_count as usize,
        114,
        total_bytes,
        expected_total.max(total_bytes),
        "completed",
    );

    Ok(OfflineRecitationDto {
        recitation_code: recitation_code.to_string(),
        tier: tier.to_string(),
        surah_count,
        total_bytes,
        status: status.to_string(),
    })
}

#[tauri::command]
pub async fn audio_download_recitation(
    recitation_code: String,
    tier: String,
    app: AppHandle,
    state: State<'_, AudioCacheDb>,
    registry: State<'_, DownloadRegistry>,
) -> Result<OfflineRecitationDto, AppError> {
    validate_tier(&tier)?;
    let key = download_key(&recitation_code, &tier)?;
    let token = registry.register(&key)?;
    let result = run_recitation_download(&app, &state, &token, &recitation_code, &tier).await;
    registry.clear(&key);
    result
}

async fn run_recitation_download(
    app: &AppHandle,
    state: &AudioCacheDb,
    token: &CancellationToken,
    recitation_code: &str,
    tier: &str,
) -> Result<OfflineRecitationDto, AppError> {
    let client = build_http_client()?;
    let target_dir = recitation_tier_dir(app, recitation_code, tier)?;
    tokio::fs::create_dir_all(&target_dir).await?;

    let (audio_json, has_ayah_timings, mut entries) = {
        let conn = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
        let recitation: Option<(String, bool)> = conn
            .query_row(
                "SELECT audio_json, has_ayah_timings FROM recitations WHERE code = ?1",
                params![recitation_code],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)? != 0)),
            )
            .optional()?;
        let (audio_json, has_ayah_timings) = recitation.ok_or_else(|| {
            AppError::NotFound(format!("recitation '{recitation_code}' not found"))
        })?;
        let entries = list_cached_surah_files(&conn, recitation_code)?;
        (audio_json, has_ayah_timings, entries)
    };

    if entries.is_empty() {
        let fetched = fetch_surah_files(&client, recitation_code).await?;
        let conn = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
        persist_surah_files(&conn, recitation_code, &fetched)?;
        entries = list_cached_surah_files(&conn, recitation_code)?;
    }
    if entries.is_empty() {
        return Err(AppError::NotFound(format!(
            "no surah files for '{recitation_code}'"
        )));
    }

    let mut plan: Vec<(u16, SurahTierFile)> = entries
        .iter()
        .filter_map(|entry| {
            tier_file_ref(&entry.files_json, &audio_json, entry.surah, tier)
                .map(|file| (entry.surah, file))
        })
        .collect();
    if plan.is_empty() {
        return Err(AppError::NotFound(format!(
            "no audio files for '{recitation_code}' tier '{tier}'"
        )));
    }

    // Probe missing Content-Length sizes via HEAD so progress percentages are
    // accurate even when the user confirmed before size estimation finished.
    let missing: Vec<(usize, u16, String)> = plan
        .iter()
        .enumerate()
        .filter_map(|(idx, (surah, file))| {
            file.bytes
                .is_none()
                .then(|| (idx, *surah, file.url.clone()))
        })
        .collect();
    if !missing.is_empty() {
        let probed: Vec<(usize, Option<u64>)> = tokio::select! {
            _ = token.cancelled() => return Err(AppError::Cancelled),
            res = futures_util::stream::iter(missing.into_iter().map(|(idx, _surah, url)| {
                let client = client.clone();
                async move { (idx, probe_content_length_head(&client, &url).await) }
            }))
            .buffer_unordered(16)
            .collect::<Vec<_>>() => res,
        };
        let discovered: Vec<(u16, u64)> = probed
            .iter()
            .filter_map(|(idx, len)| len.map(|bytes| (plan[*idx].0, bytes)))
            .collect();
        for (idx, len) in probed {
            if let Some(bytes) = len {
                plan[idx].1.bytes = Some(bytes);
            }
        }
        if !discovered.is_empty() {
            let conn = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
            for (surah, bytes) in discovered {
                persist_discovered_surh_bytes(&conn, recitation_code, tier, surah, bytes);
            }
        }
    }

    let total_surahs = plan.len();
    let estimated_total: u64 = plan.iter().filter_map(|(_, file)| file.bytes).sum();

    let initial_surahs = scan_downloaded_surahs_on_disk(&target_dir, tier);
    let initial_count = initial_surahs.len() as u16;
    let initial_bytes: u64 = initial_surahs.iter().map(|(_, bytes, _)| *bytes).sum();

    {
        let conn = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
        upsert_offline_recitation(
            &conn,
            recitation_code,
            tier,
            initial_count,
            initial_bytes,
            "downloading",
        )?;
    }
    emit_audio_progress(
        app,
        recitation_code,
        tier,
        None,
        initial_count as usize,
        total_surahs,
        initial_bytes,
        estimated_total.max(initial_bytes),
        "downloading",
    );

    let mut completed_surahs = 0usize;
    let mut bytes_downloaded = 0u64;

    for (surah, file) in &plan {
        if token.is_cancelled() {
            pause_download(
                app,
                state,
                recitation_code,
                tier,
                None,
                completed_surahs,
                total_surahs,
                bytes_downloaded,
                estimated_total.max(bytes_downloaded),
            )?;
            return Err(AppError::Cancelled);
        }

        let ext = audio_file_extension(&file.url, tier);
        let final_path = target_dir.join(format!("{surah:03}.{ext}"));
        if final_path.is_file() {
            let existing = fs::metadata(&final_path).map(|m| m.len()).unwrap_or(0);
            let hash_ok = match &file.sha256 {
                Some(expected) => compute_file_sha256(&final_path)
                    .map(|actual| actual.eq_ignore_ascii_case(expected))
                    .unwrap_or(false),
                None => true,
            };
            if hash_ok {
                completed_surahs += 1;
                bytes_downloaded = bytes_downloaded.saturating_add(existing);
                {
                    let conn = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
                    upsert_offline_surah(
                        &conn,
                        recitation_code,
                        tier,
                        *surah,
                        existing,
                        &ext,
                    )?;
                }
                emit_audio_progress(
                    app,
                    recitation_code,
                    tier,
                    Some(*surah),
                    completed_surahs,
                    total_surahs,
                    bytes_downloaded,
                    estimated_total.max(bytes_downloaded),
                    "downloading",
                );
                continue;
            }
            fs::remove_file(&final_path)?;
        }

        let part_path = target_dir.join(format!("{surah:03}.{ext}{AUDIO_PART_SUFFIX}"));
        let base_bytes = bytes_downloaded;
        let download = download_audio_file_with_resume(
            &client,
            &file.url,
            &part_path,
            file.sha256.as_deref(),
            token,
            |file_downloaded| {
                let current = base_bytes.saturating_add(file_downloaded);
                emit_audio_progress(
                    app,
                    recitation_code,
                    tier,
                    Some(*surah),
                    completed_surahs,
                    total_surahs,
                    current,
                    estimated_total.max(current),
                    "downloading",
                );
            },
        )
        .await;

        if let Err(err) = download {
            let part_size = fs::metadata(&part_path).map(|m| m.len()).unwrap_or(0);
            let current = bytes_downloaded.saturating_add(part_size);
            pause_download(
                app,
                state,
                recitation_code,
                tier,
                Some(*surah),
                completed_surahs,
                total_surahs,
                current,
                estimated_total.max(current),
            )?;
            return Err(err);
        }

        fs::rename(&part_path, &final_path)?;
        let size = fs::metadata(&final_path).map(|m| m.len()).unwrap_or(0);
        bytes_downloaded = bytes_downloaded.saturating_add(size);
        completed_surahs += 1;
        {
            let conn = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
            upsert_offline_surah(&conn, recitation_code, tier, *surah, size, &ext)?;
            upsert_offline_recitation(
                &conn,
                recitation_code,
                tier,
                completed_surahs as u16,
                bytes_downloaded,
                "downloading",
            )?;
        }
        emit_audio_progress(
            app,
            recitation_code,
            tier,
            Some(*surah),
            completed_surahs,
            total_surahs,
            bytes_downloaded,
            estimated_total.max(bytes_downloaded),
            "downloading",
        );
    }

    for entry in &entries {
        if token.is_cancelled() {
            pause_download(
                app,
                state,
                recitation_code,
                tier,
                None,
                completed_surahs,
                total_surahs,
                bytes_downloaded,
                estimated_total.max(bytes_downloaded),
            )?;
            return Err(AppError::Cancelled);
        }

        let available = available_timing_levels(&entry.timings_json);
        let mut levels: Vec<&str> = Vec::new();
        if has_ayah_timings {
            levels.push("ayah");
        }
        for level in ["word", "letter", "phoneme"] {
            if available.iter().any(|item| item == level) {
                levels.push(level);
            }
        }

        for level in levels {
            if let Err(err) =
                ensure_surah_timings(&client, state, token, recitation_code, entry.surah, level)
                    .await
            {
                pause_download(
                    app,
                    state,
                    recitation_code,
                    tier,
                    None,
                    completed_surahs,
                    total_surahs,
                    bytes_downloaded,
                    estimated_total.max(bytes_downloaded),
                )?;
                return Err(err);
            }
        }
    }

    {
        let conn = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
        upsert_offline_recitation(
            &conn,
            recitation_code,
            tier,
            completed_surahs as u16,
            bytes_downloaded,
            "completed",
        )?;
    }
    emit_audio_progress(
        app,
        recitation_code,
        tier,
        None,
        completed_surahs,
        total_surahs,
        bytes_downloaded,
        estimated_total.max(bytes_downloaded),
        "completed",
    );

    Ok(OfflineRecitationDto {
        recitation_code: recitation_code.to_string(),
        tier: tier.to_string(),
        surah_count: completed_surahs as u16,
        total_bytes: bytes_downloaded,
        status: "completed".to_string(),
    })
}

#[tauri::command]
pub fn audio_pause_recitation_download(
    recitation_code: String,
    tier: String,
    registry: State<'_, DownloadRegistry>,
) -> Result<bool, AppError> {
    validate_tier(&tier)?;
    registry.cancel(&download_key(&recitation_code, &tier)?)
}

#[tauri::command]
pub fn audio_cancel_recitation_download(
    recitation_code: String,
    tier: String,
    app: AppHandle,
    state: State<'_, AudioCacheDb>,
    registry: State<'_, DownloadRegistry>,
) -> Result<(), AppError> {
    remove_recitation_files(&app, &state, &registry, &recitation_code, &tier)
}

#[tauri::command]
pub fn audio_delete_recitation(
    recitation_code: String,
    tier: String,
    app: AppHandle,
    state: State<'_, AudioCacheDb>,
    registry: State<'_, DownloadRegistry>,
) -> Result<(), AppError> {
    remove_recitation_files(&app, &state, &registry, &recitation_code, &tier)
}

#[tauri::command]
pub fn audio_delete_surah(
    recitation_code: String,
    surah: u16,
    tier: String,
    app: AppHandle,
    state: State<'_, AudioCacheDb>,
    registry: State<'_, DownloadRegistry>,
) -> Result<(), AppError> {
    if !(1..=114).contains(&surah) {
        return Err(AppError::Validation(
            "surah must be between 1 and 114".into(),
        ));
    }
    validate_tier(&tier)?;
    let surah_key = surah_download_key(&recitation_code, &tier, surah)?;
    let _ = registry.cancel(&surah_key);

    let dir = recitation_tier_dir(&app, &recitation_code, &tier)?;
    for ext in ["mp3", "opus"] {
        let file_path = dir.join(format!("{surah:03}.{ext}"));
        if file_path.exists() {
            let _ = fs::remove_file(&file_path);
        }
        let part_path = dir.join(format!("{surah:03}.{ext}.part"));
        if part_path.exists() {
            let _ = fs::remove_file(&part_path);
        }
    }
    if dir.exists() && fs::read_dir(&dir)?.next().is_none() {
        let _ = fs::remove_dir(&dir);
        if let Some(parent) = dir.parent()
            && parent.exists()
            && fs::read_dir(parent)?.next().is_none()
        {
            let _ = fs::remove_dir(parent);
        }
    }

    let conn = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
    delete_offline_surah_row(&conn, &recitation_code, &tier, surah)?;
    recalculate_offline_recitation(&conn, &recitation_code, &tier)?;
    delete_recitation_timings_if_unused(&conn, &recitation_code)?;
    Ok(())
}

fn remove_recitation_files(
    app: &AppHandle,
    state: &AudioCacheDb,
    registry: &DownloadRegistry,
    recitation_code: &str,
    tier: &str,
) -> Result<(), AppError> {
    validate_tier(tier)?;
    let key = download_key(recitation_code, tier)?;
    registry.cancel(&key)?;
    for surah in 1..=114u16 {
        if let Ok(surah_key) = surah_download_key(recitation_code, tier, surah) {
            let _ = registry.cancel(&surah_key);
        }
    }

    let dir = recitation_tier_dir(app, recitation_code, tier)?;
    if dir.exists() {
        fs::remove_dir_all(&dir)?;
    }
    if let Some(parent) = dir.parent()
        && parent.exists()
        && fs::read_dir(parent)?.next().is_none()
    {
        let _ = fs::remove_dir(parent);
    }

    let conn = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
    delete_offline_surah_rows(&conn, recitation_code, tier)?;
    delete_offline_recitation(&conn, recitation_code, tier)?;
    delete_recitation_timings_if_unused(&conn, recitation_code)?;
    Ok(())
}

#[tauri::command]
pub fn audio_resolve_local_surah_url(
    recitation_code: String,
    surah: u16,
    app: AppHandle,
    server: State<'_, LocalAudioServerState>,
) -> Result<Option<String>, AppError> {
    if !(1..=114).contains(&surah) {
        return Err(AppError::Validation(
            "surah must be between 1 and 114".into(),
        ));
    }
    let safe_dir = sanitize_recitation_dir(&recitation_code)?;
    let base = recitations_root(&app)?.join(&safe_dir);
    for tier in ALLOWED_TIERS {
        let extensions: [&str; 2] = if tier == "opus_48" {
            ["opus", "mp3"]
        } else {
            ["mp3", "opus"]
        };
        for ext in extensions {
            let filename = format!("{surah:03}.{ext}");
            if base.join(tier).join(&filename).is_file() {
                return Ok(Some(format!(
                    "http://127.0.0.1:{}/{safe_dir}/{tier}/{filename}",
                    server.port
                )));
            }
        }
    }
    Ok(None)
}

#[tauri::command]
pub fn audio_update_media_metadata(
    title: String,
    artist: String,
    album: String,
    cover_url: Option<String>,
    duration_ms: Option<u64>,
    state: State<'_, MediaControlsState>,
) -> Result<(), AppError> {
    update_metadata(
        &state,
        &title,
        &artist,
        &album,
        cover_url.as_deref(),
        duration_ms,
    )
}

#[tauri::command]
pub fn audio_update_media_playback(
    playback_state: String,
    position_ms: Option<u64>,
    state: State<'_, MediaControlsState>,
) -> Result<(), AppError> {
    update_playback(&state, &playback_state, position_ms)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_byte_range_supports_common_forms() {
        assert_eq!(parse_byte_range("bytes=0-99", 1000), Some((0, 99)));
        assert_eq!(parse_byte_range("bytes=100-", 1000), Some((100, 999)));
        assert_eq!(parse_byte_range("bytes=-50", 1000), Some((950, 999)));
        assert_eq!(parse_byte_range("bytes=0-5000", 1000), Some((0, 999)));
        assert_eq!(parse_byte_range("bytes=-5000", 1000), Some((0, 999)));
    }

    #[test]
    fn parse_byte_range_rejects_invalid_ranges() {
        assert_eq!(parse_byte_range("bytes=abc", 1000), None);
        assert_eq!(parse_byte_range("items=0-1", 1000), None);
        assert_eq!(parse_byte_range("bytes=1000-", 1000), None);
        assert_eq!(parse_byte_range("bytes=10-5", 1000), None);
        assert_eq!(parse_byte_range("bytes=-0", 1000), None);
        assert_eq!(parse_byte_range("bytes=0-99", 0), None);
        assert_eq!(parse_byte_range("bytes=0-1,5-6", 1000), None);
    }
}
