use reqwest::StatusCode;
use reqwest::header::{ETAG, IF_NONE_MATCH, USER_AGENT};
use rusqlite::params;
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

    let list: Vec<ApiSurahFileItem> = resp
        .json::<ApiListEnvelope<ApiSurahFileItem>>()
        .await
        .map_err(|e| AppError::Network(e.to_string()))?
        .data;

    let now = unix_timestamp_secs();
    let mut conn = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
    let tx = conn.transaction()?;
    for item in &list {
        let timings_json = serde_json::to_string(&item.timings)?;
        let files_json = serde_json::to_string(&item.files)?;
        tx.execute(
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
    tx.commit()?;

    list_cached_surah_files(&conn, &recitation_code)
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
