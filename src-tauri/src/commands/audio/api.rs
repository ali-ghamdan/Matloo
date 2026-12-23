use std::path::Path;
use std::time::Duration;

use futures_util::StreamExt;
use reqwest::StatusCode;
use reqwest::header::{ETAG, IF_NONE_MATCH, USER_AGENT};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;
use tauri::State;

use crate::audio_cache::{
    AudioCacheDb, AudioPrefsDto, CachedRecitationDto, CachedSurahFileDto, CachedTimingsDto,
    get_audio_prefs, get_cached_timings, get_sync_meta, list_cached_recitations,
    list_cached_surah_files, set_audio_pref, set_sync_meta, toggle_favorite_recitation,
    upsert_cached_timings,
};
use crate::db::unix_timestamp_secs;
use crate::error::AppError;

use super::paths::validate_tier;

pub(super) const MP3QURAN_BASE_URL: &str = "https://api.mp3quran.net/v4";
const ALLOWED_TIMING_LEVELS: [&str; 4] = ["phoneme", "letter", "word", "ayah"];
const ALLOWED_PREF_KEYS: [&str; 10] = [
    "last_recitation_code",
    "last_start_surah",
    "last_start_ayah",
    "last_end_surah",
    "last_end_ayah",
    "preferred_offline_tier",
    "auto_follow",
    "hifz_ayah_repeat",
    "hifz_range_repeat",
    "hifz_pause_after_verse",
];

pub(super) fn build_http_client() -> Result<reqwest::Client, AppError> {
    reqwest::Client::builder()
        .build()
        .map_err(|e| AppError::Network(e.to_string()))
}

pub(super) fn user_agent_header() -> String {
    format!("Matloo/{}", env!("CARGO_PKG_VERSION"))
}

#[derive(Debug, Deserialize)]
pub(super) struct ApiListEnvelope<T> {
    pub(super) data: Vec<T>,
}

#[derive(Debug, Deserialize)]
pub(super) struct ApiSingleEnvelope<T> {
    pub(super) data: T,
}

#[derive(Debug, Deserialize)]
pub(super) struct ApiReciterItem {
    pub(super) id: i64,
    pub(super) code: String,
    pub(super) name: String,
    pub(super) name_latin: Option<String>,
    pub(super) image_url: Option<String>,
    pub(super) recitation_count: Option<i64>,
    pub(super) updated_at: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct ApiRecitationReciterRef {
    pub(super) name: String,
    pub(super) code: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct ApiRiwayahRef {
    pub(super) code: String,
    pub(super) name: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct ApiRecitationItem {
    pub(super) id: i64,
    pub(super) code: String,
    pub(super) reciter: ApiRecitationReciterRef,
    pub(super) riwayahs: Vec<ApiRiwayahRef>,
    #[serde(default)]
    pub(super) qiraahs: Vec<String>,
    pub(super) style: Option<String>,
    pub(super) has_ayah_timings: bool,
    pub(super) coverage: serde_json::Value,
    pub(super) audio: serde_json::Value,
    pub(super) updated_at: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct ApiSurahFileItem {
    pub(super) surah: u16,
    pub(super) duration_ms: Option<i64>,
    #[serde(default)]
    pub(super) timings: serde_json::Value,
    #[serde(default)]
    pub(super) files: serde_json::Value,
}

#[derive(Debug, Deserialize)]
pub(super) struct ApiTimingsData {
    #[serde(default = "default_true")]
    pub(super) complete: bool,
    pub(super) ayahs: Option<serde_json::Value>,
    pub(super) words: Option<serde_json::Value>,
    pub(super) letters: Option<serde_json::Value>,
    pub(super) phonemes: Option<serde_json::Value>,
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
        return Err(AppError::Validation(
            "recitationCode cannot be empty".into(),
        ));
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

pub(super) async fn probe_content_length_head(client: &reqwest::Client, url: &str) -> Option<u64> {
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

pub(super) fn persist_discovered_surh_bytes(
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

    let probed: Vec<(u16, Option<u64>)> =
        futures_util::stream::iter(missing_surah_urls.into_iter().map(|(surah, url)| {
            let client = client.clone();
            async move { (surah, probe_content_length_head(&client, &url).await) }
        }))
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
            let Ok(mut root) = serde_json::from_str::<serde_json::Value>(&row.files_json) else {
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
        return Err(AppError::Validation(
            "surah must be between 1 and 114".into(),
        ));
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
    let url =
        format!("{MP3QURAN_BASE_URL}/recitations/{recitation_code}/surahs/{surah}/{level}-timings");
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
    upsert_cached_timings(
        &conn,
        &recitation_code,
        surah,
        &level,
        complete,
        &payload_json,
    )?;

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

pub(super) async fn fetch_surah_files(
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

pub(super) fn persist_surah_files(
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

pub(super) struct SurahTierFile {
    pub(super) url: String,
    pub(super) bytes: Option<u64>,
    pub(super) sha256: Option<String>,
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

pub(super) fn tier_file_ref(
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

pub(super) fn audio_file_extension(url: &str, tier: &str) -> String {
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

pub(super) fn available_timing_levels(timings_json: &str) -> Vec<String> {
    match serde_json::from_str::<serde_json::Value>(timings_json) {
        Ok(serde_json::Value::Array(items)) => items
            .iter()
            .filter_map(|item| item.as_str().map(str::to_string))
            .collect(),
        _ => Vec::new(),
    }
}
