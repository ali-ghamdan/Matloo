use std::fs;
use std::path::Path;

use futures_util::StreamExt;
use reqwest::StatusCode;
use reqwest::header::{CONTENT_RANGE, RANGE, USER_AGENT};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use tokio::io::AsyncWriteExt;
use tokio_util::sync::CancellationToken;

use crate::audio_cache::{
    AudioCacheDb, OfflineRecitationDto, OfflineSurahStatusDto, delete_offline_recitation,
    delete_offline_surah_row, delete_offline_surah_rows, delete_recitation_timings_if_unused,
    get_cached_timings, list_cached_surah_files, list_offline_recitations,
    recalculate_offline_recitation, upsert_cached_timings, upsert_offline_recitation,
    upsert_offline_surah,
};
use crate::commands::resources::{DownloadRegistry, compute_file_sha256};
use crate::error::AppError;
use crate::media_controls::{MediaControlsState, update_metadata, update_playback};

use super::api::*;
use super::local_http::local_audio_url;
use super::paths::*;
const AUDIO_PROGRESS_EVENT: &str = "audio-download-progress";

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

fn parse_content_range_total(headers: &reqwest::header::HeaderMap) -> Option<u64> {
    let value = headers.get(CONTENT_RANGE)?.to_str().ok()?;
    let total = value.rsplit('/').next()?.trim();
    if total == "*" {
        None
    } else {
        total.parse().ok()
    }
}

pub(super) async fn download_audio_file_with_resume<F>(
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

    for attempt in 0..2 {
        let existing_len = tokio::fs::metadata(part_path)
            .await
            .map(|m| m.len())
            .unwrap_or(0);

        let mut req = client.get(url).header(USER_AGENT, user_agent_header());
        if attempt == 0 && existing_len > 0 {
            req = req.header(RANGE, format!("bytes={existing_len}-"));
        }

        let response = req
            .send()
            .await
            .map_err(|e| AppError::Network(e.to_string()))?;

        let status = response.status();
        if status == StatusCode::RANGE_NOT_SATISFIABLE && attempt == 0 && existing_len > 0 {
            let complete = if let Some(expected) = expected_sha256 {
                compute_file_sha256(part_path)?.eq_ignore_ascii_case(expected)
            } else {
                parse_content_range_total(response.headers()) == Some(existing_len)
            };
            if complete {
                on_chunk(existing_len);
                return Ok(());
            }
            let _ = tokio::fs::remove_file(part_path).await;
            continue;
        }

        let (mut file, mut downloaded) =
            if status == StatusCode::PARTIAL_CONTENT && attempt == 0 && existing_len > 0 {
                let file = tokio::fs::OpenOptions::new()
                    .append(true)
                    .open(part_path)
                    .await?;
                (file, existing_len)
            } else if status.is_success() {
                (tokio::fs::File::create(part_path).await?, 0u64)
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
            if actual.eq_ignore_ascii_case(expected) {
                return Ok(());
            }
            let _ = tokio::fs::remove_file(part_path).await;
            if attempt == 1 {
                return Err(AppError::Validation(format!(
                    "SHA-256 mismatch: expected {expected}, got {actual}"
                )));
            }
            continue;
        }
        return Ok(());
    }

    Err(AppError::Validation("download failed after retry".into()))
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
                    upsert_offline_surah(&conn, recitation_code, tier, *surah, existing, &ext)?;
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
                let path = format!(
                    "{}/{}/{}",
                    encode_uri_path_segment(&safe_dir),
                    encode_uri_path_segment(tier),
                    encode_uri_path_segment(&filename)
                );
                return Ok(Some(local_audio_url(&path)));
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
