use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use base64::{Engine as _, engine::general_purpose::STANDARD};
use futures_util::StreamExt;
use minisign_verify::{PublicKey, Signature};
use reqwest::StatusCode;
use reqwest::header::{CONTENT_TYPE, RANGE};
use rusqlite::Connection;
use tauri::{AppHandle, Emitter, State};
use tokio::io::AsyncWriteExt;
use tokio_util::sync::CancellationToken;

use crate::commands::state::{DEFAULT_MUSHAF_ID, get_active_mushaf_impl, set_active_mushaf_impl};
use crate::error::AppError;

use super::local::*;
use super::types::*;

pub(super) fn copy_zip_entry_limited(
    reader: &mut impl Read,
    writer: &mut impl Write,
    max_bytes: u64,
) -> Result<u64, AppError> {
    let mut buffer = [0u8; 64 * 1024];
    let mut written = 0u64;
    loop {
        let read = reader.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        let next = written.saturating_add(read as u64);
        if next > max_bytes {
            return Err(AppError::Validation(
                "zip archive exceeds safe extraction limits".into(),
            ));
        }
        writer.write_all(&buffer[..read])?;
        written = next;
    }
    Ok(written)
}

pub(crate) fn extract_zip_archive(
    archive_path: &Path,
    target_dir: &Path,
) -> Result<Vec<LocalVerifiedFile>, AppError> {
    let file = File::open(archive_path)?;
    let archive_len = file.metadata()?.len().max(1);
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|e| AppError::Validation(format!("invalid zip archive: {e}")))?;
    if archive.len() > MAX_ZIP_ENTRIES {
        return Err(AppError::Validation(
            "zip archive contains too many entries".into(),
        ));
    }
    let max_uncompressed =
        MAX_ZIP_UNCOMPRESSED_BYTES.min(archive_len.saturating_mul(MAX_ZIP_COMPRESSION_RATIO));
    let mut extracted = Vec::new();
    let mut total_uncompressed = 0u64;

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| AppError::Validation(format!("failed reading zip entry: {e}")))?;
        if entry.name().len() > MAX_ZIP_ENTRY_NAME_BYTES {
            return Err(AppError::Validation("zip entry name is too long".into()));
        }
        let Some(enclosed) = entry.enclosed_name() else {
            return Err(AppError::Validation(
                "zip archive contains unsafe path traversal".into(),
            ));
        };
        let out_path = target_dir.join(&enclosed);
        if entry.is_dir() {
            fs::create_dir_all(&out_path)?;
        } else {
            if entry.size() > max_uncompressed.saturating_sub(total_uncompressed) {
                return Err(AppError::Validation(
                    "zip archive exceeds safe extraction limits".into(),
                ));
            }
            if let Some(parent) = out_path.parent() {
                fs::create_dir_all(parent)?;
            }
            let mut out_file = File::create(&out_path)?;
            let written = copy_zip_entry_limited(
                &mut entry,
                &mut out_file,
                max_uncompressed.saturating_sub(total_uncompressed),
            )?;
            total_uncompressed = total_uncompressed.saturating_add(written);
            let sha256 = compute_file_sha256(&out_path)?;
            let size = fs::metadata(&out_path)?.len();
            extracted.push(LocalVerifiedFile {
                name: enclosed.to_string_lossy().replace('\\', "/"),
                sha256,
                size,
            });
        }
    }

    Ok(extracted)
}

pub(super) async fn download_single_file_with_resume<F>(
    client: &reqwest::Client,
    url: &str,
    part_path: &Path,
    expected_sha256: &str,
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

        let mut req = client.get(url);
        if attempt == 0 && existing_len > 0 {
            req = req.header(RANGE, format!("bytes={existing_len}-"));
        }

        let response = req
            .send()
            .await
            .map_err(|e| AppError::Network(e.to_string()))?;

        let status = response.status();
        if status == StatusCode::RANGE_NOT_SATISFIABLE && attempt == 0 && existing_len > 0 {
            let actual = compute_file_sha256(part_path)?;
            if actual.eq_ignore_ascii_case(expected_sha256) {
                on_chunk(existing_len);
                return Ok(());
            }
            let _ = tokio::fs::remove_file(part_path).await;
            continue;
        }

        let (mut file, mut downloaded) =
            if status == StatusCode::PARTIAL_CONTENT && attempt == 0 && existing_len > 0 {
                let f = tokio::fs::OpenOptions::new()
                    .append(true)
                    .open(part_path)
                    .await?;
                (f, existing_len)
            } else if status.is_success() {
                let f = tokio::fs::File::create(part_path).await?;
                (f, 0u64)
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

        let actual = compute_file_sha256(part_path)?;
        if actual.eq_ignore_ascii_case(expected_sha256) {
            return Ok(());
        }
        let _ = tokio::fs::remove_file(part_path).await;
        if attempt == 1 {
            return Err(AppError::Validation(format!(
                "SHA-256 mismatch: expected {expected_sha256}, got {actual}"
            )));
        }
    }

    Err(AppError::Validation("download failed after retry".into()))
}

pub(super) fn remove_part_files_recursive(dir: &Path) -> Result<(), AppError> {
    if !dir.exists() {
        return Ok(());
    }
    for entry in fs::read_dir(dir)?.flatten() {
        let path = entry.path();
        if path.is_dir() {
            if path.file_name().and_then(|n| n.to_str()) == Some(UPDATE_STAGING_DIR) {
                fs::remove_dir_all(&path)?;
            } else {
                remove_part_files_recursive(&path)?;
            }
        } else if let Some(name) = path.file_name().and_then(|n| n.to_str())
            && name.ends_with(PART_SUFFIX)
        {
            fs::remove_file(&path)?;
        }
    }
    Ok(())
}

pub(super) fn staging_dir_for(target_dir: &Path) -> Result<PathBuf, AppError> {
    let id = target_dir
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| AppError::Validation("resource directory has no name".into()))?;
    let parent = target_dir
        .parent()
        .ok_or_else(|| AppError::Validation("resource directory has no parent".into()))?;
    Ok(parent.join(format!(".staging-{id}")))
}

pub(super) fn backup_dir_for(target_dir: &Path) -> Result<PathBuf, AppError> {
    let id = target_dir
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| AppError::Validation("resource directory has no name".into()))?;
    let parent = target_dir
        .parent()
        .ok_or_else(|| AppError::Validation("resource directory has no parent".into()))?;
    Ok(parent.join(format!(".backup-{id}")))
}

pub(super) fn recover_interrupted_activation(target_dir: &Path) -> Result<(), AppError> {
    let backup_dir = backup_dir_for(target_dir)?;
    if !target_dir.exists() && backup_dir.is_dir() {
        fs::rename(&backup_dir, target_dir)?;
    }
    Ok(())
}

pub(super) fn activate_staged_resource(
    staging_dir: &Path,
    target_dir: &Path,
) -> Result<(), AppError> {
    if !staging_dir.is_dir() {
        return Err(AppError::Validation(
            "staged resource directory is missing".into(),
        ));
    }
    let receipt = read_receipt(staging_dir)
        .ok_or_else(|| AppError::Validation("staged resource receipt is missing".into()))?;
    if !verify_receipt_on_disk(staging_dir, &receipt).unwrap_or(false) {
        return Err(AppError::Validation(
            "staged resource verification failed".into(),
        ));
    }

    let backup_dir = backup_dir_for(target_dir)?;
    if backup_dir.exists() {
        if backup_dir.is_dir() {
            fs::remove_dir_all(&backup_dir)?;
        } else {
            return Err(AppError::Validation(
                "resource backup path is blocked by a file".into(),
            ));
        }
    }

    let had_previous = target_dir.exists();
    if had_previous {
        fs::rename(target_dir, &backup_dir)?;
    }
    if let Err(error) = fs::rename(staging_dir, target_dir) {
        if had_previous {
            let _ = fs::rename(&backup_dir, target_dir);
        }
        return Err(error.into());
    }
    if had_previous {
        let _ = fs::remove_dir_all(&backup_dir);
    }
    Ok(())
}

pub(super) fn is_allowed_remote_url(url: &reqwest::Url) -> bool {
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    let host = host.to_ascii_lowercase();
    ALLOWED_REMOTE_HOST_SUFFIXES
        .iter()
        .any(|suffix| host == *suffix || host.ends_with(&format!(".{suffix}")))
}

pub(super) fn validate_remote_url(raw: &str) -> Result<reqwest::Url, AppError> {
    let url = reqwest::Url::parse(raw)
        .map_err(|_| AppError::Validation(format!("invalid remote URL: {raw}")))?;
    if !is_allowed_remote_url(&url) {
        return Err(AppError::Validation(format!(
            "remote URL is not an allowed HTTPS origin: {raw}"
        )));
    }
    Ok(url)
}

pub(super) fn build_resource_http_client() -> Result<reqwest::Client, AppError> {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(30))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= RESOURCE_REDIRECT_LIMIT {
                attempt.error("too many redirects")
            } else if is_allowed_remote_url(attempt.url()) {
                attempt.follow()
            } else {
                attempt.error("redirect to untrusted host")
            }
        }))
        .build()
        .map_err(|e| AppError::Network(e.to_string()))
}

pub(super) async fn read_response_limited(
    response: reqwest::Response,
    max_bytes: u64,
    label: &str,
) -> Result<Vec<u8>, AppError> {
    if let Some(length) = response.content_length()
        && length > max_bytes
    {
        return Err(AppError::Validation(format!(
            "{label} response exceeds the size limit"
        )));
    }
    let mut stream = response.bytes_stream();
    let mut bytes = Vec::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| AppError::Network(e.to_string()))?;
        if (bytes.len() as u64).saturating_add(chunk.len() as u64) > max_bytes {
            return Err(AppError::Validation(format!(
                "{label} response exceeds the size limit"
            )));
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

pub(super) async fn fetch_url_limited(
    client: &reqwest::Client,
    url: &reqwest::Url,
    max_bytes: u64,
    label: &str,
) -> Result<Vec<u8>, AppError> {
    let response = client
        .get(url.clone())
        .send()
        .await
        .map_err(|e| AppError::Network(e.to_string()))?
        .error_for_status()
        .map_err(|e| AppError::Network(e.to_string()))?;
    read_response_limited(response, max_bytes, label).await
}

pub(super) fn validate_manifest_resource(resource: &ManifestResource) -> Result<(), AppError> {
    validate_resource_type(&resource.resource_type)?;
    validate_segment(&resource.id, "resource id")?;
    if resource.files.is_empty() || resource.files.len() > MAX_RESOURCE_FILES {
        return Err(AppError::Validation(format!(
            "resource '{}' has an invalid number of files",
            resource.id
        )));
    }
    let mut names = HashSet::new();
    let mut total_bytes = 0u64;
    for file in &resource.files {
        resolve_safe_relative_path(Path::new("."), &file.name)?;
        if file.name.contains('\\') || file.name.split('/').any(|segment| segment.starts_with('.'))
        {
            return Err(AppError::Validation(format!(
                "resource '{}' has an unsafe file name",
                resource.id
            )));
        }
        if !names.insert(file.name.clone()) {
            return Err(AppError::Validation(format!(
                "resource '{}' has duplicate file names",
                resource.id
            )));
        }
        validate_remote_url(&file.url)?;
        if file.sha256.len() != 64 || !file.sha256.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(AppError::Validation(format!(
                "resource '{}' has an invalid SHA-256 value",
                resource.id
            )));
        }
        total_bytes = total_bytes.checked_add(file.size).ok_or_else(|| {
            AppError::Validation(format!("resource '{}' size overflow", resource.id))
        })?;
        if total_bytes > MAX_RESOURCE_TOTAL_BYTES {
            return Err(AppError::Validation(format!(
                "resource '{}' exceeds the total size limit",
                resource.id
            )));
        }
    }
    if let Some(preview_url) = resource
        .metadata
        .as_ref()
        .and_then(|metadata| metadata.get("preview_url"))
        .and_then(|value| value.as_str())
    {
        validate_remote_url(preview_url)?;
    }
    Ok(())
}

pub(super) fn validate_manifest(manifest: &Manifest) -> Result<(), AppError> {
    if manifest.resources.len() > MAX_MANIFEST_RESOURCES {
        return Err(AppError::Validation(
            "manifest contains too many resources".into(),
        ));
    }
    let mut seen = HashSet::new();
    for resource in &manifest.resources {
        validate_manifest_resource(resource)?;
        if !seen.insert((resource.resource_type.clone(), resource.id.clone())) {
            return Err(AppError::Validation(format!(
                "manifest contains duplicate resource '{}'",
                resource.id
            )));
        }
    }
    Ok(())
}

pub(super) fn manifest_signature_url(url: &reqwest::Url) -> Result<reqwest::Url, AppError> {
    let mut signature_url = url.clone();
    let path = format!("{}.minisig", signature_url.path());
    signature_url.set_path(&path);
    signature_url.set_fragment(None);
    Ok(signature_url)
}

pub(super) fn verify_manifest_signature_with_key(
    manifest_bytes: &[u8],
    signature_text: &str,
    public_key_b64: &str,
) -> Result<(), AppError> {
    let public_key = PublicKey::from_base64(public_key_b64)
        .map_err(|_| AppError::Validation("invalid embedded manifest public key".into()))?;
    let signature = Signature::decode(signature_text.trim())
        .map_err(|_| AppError::Validation("resource manifest signature is malformed".into()))?;
    public_key
        .verify(manifest_bytes, &signature, true)
        .map_err(|_| AppError::Validation("resource manifest signature verification failed".into()))
}

pub(super) fn verify_manifest_signature(
    manifest_bytes: &[u8],
    signature_text: &str,
) -> Result<(), AppError> {
    verify_manifest_signature_with_key(manifest_bytes, signature_text, RESOURCE_MANIFEST_PUBLIC_KEY)
}

#[tauri::command]
pub async fn fetch_resources_manifest(
    manifest_url: String,
    app: AppHandle,
) -> Result<Vec<ResourceStatusDto>, AppError> {
    let client = build_resource_http_client()?;
    let url = validate_remote_url(&manifest_url)?;
    let bytes = fetch_url_limited(&client, &url, MAX_MANIFEST_BYTES, "resource manifest").await?;
    let signature_url = manifest_signature_url(&url)?;
    let signature_bytes = fetch_url_limited(
        &client,
        &signature_url,
        MAX_MANIFEST_SIGNATURE_BYTES,
        "resource manifest signature",
    )
    .await?;
    let signature_text = std::str::from_utf8(&signature_bytes)
        .map_err(|_| AppError::Validation("resource manifest signature is not UTF-8".into()))?;
    verify_manifest_signature(&bytes, signature_text)?;

    let manifest: Manifest = serde_json::from_slice(&bytes)
        .map_err(|e| AppError::Network(format!("invalid resource manifest: {e}")))?;
    validate_manifest(&manifest)?;

    let root = resources_root_dir(&app)?;
    write_cached_manifest(&root, &bytes, &signature_bytes)?;
    let mut statuses = Vec::with_capacity(manifest.resources.len());
    for resource in &manifest.resources {
        statuses.push(evaluate_resource_status(&root, resource)?);
    }
    Ok(statuses)
}

pub(super) fn write_cached_manifest(
    root: &Path,
    manifest_bytes: &[u8],
    signature_bytes: &[u8],
) -> Result<(), AppError> {
    fs::create_dir_all(root)?;
    let path = root.join(CACHED_MANIFEST_FILENAME);
    let signature_path = root.join(CACHED_MANIFEST_SIGNATURE_FILENAME);
    let tmp = root.join(format!("{CACHED_MANIFEST_FILENAME}.tmp"));
    let signature_tmp = root.join(format!("{CACHED_MANIFEST_SIGNATURE_FILENAME}.tmp"));
    fs::write(&tmp, manifest_bytes)?;
    fs::write(&signature_tmp, signature_bytes)?;
    fs::rename(&signature_tmp, &signature_path)?;
    fs::rename(&tmp, &path)?;
    Ok(())
}

pub(super) fn read_cached_manifest_with_key(root: &Path, public_key_b64: &str) -> Option<Manifest> {
    let raw = fs::read(root.join(CACHED_MANIFEST_FILENAME)).ok()?;
    let signature = fs::read_to_string(root.join(CACHED_MANIFEST_SIGNATURE_FILENAME)).ok()?;
    verify_manifest_signature_with_key(&raw, &signature, public_key_b64).ok()?;
    let manifest = serde_json::from_slice::<Manifest>(&raw).ok()?;
    validate_manifest(&manifest).ok()?;
    Some(manifest)
}

pub(super) fn read_cached_manifest(root: &Path) -> Option<Manifest> {
    read_cached_manifest_with_key(root, RESOURCE_MANIFEST_PUBLIC_KEY)
}

#[tauri::command]
pub async fn cache_resource_preview(
    resource_type: String,
    id: String,
    url: String,
    app: AppHandle,
) -> Result<String, AppError> {
    validate_resource_type(&resource_type)?;
    validate_segment(&id, "resource id")?;
    let url = validate_remote_url(&url)?;
    let root = resources_root_dir(&app)?;
    if let Some((path, _)) = find_cached_preview_file(&root, &resource_type, &id)? {
        match read_validated_preview(&path) {
            Ok((bytes, ext)) => {
                let mime = mime_for_preview_ext(ext);
                return Ok(format!("data:{mime};base64,{}", STANDARD.encode(bytes)));
            }
            Err(_) => {
                let _ = fs::remove_file(&path);
            }
        }
    }

    let client = build_resource_http_client()?;
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|e| AppError::Network(e.to_string()))?
        .error_for_status()
        .map_err(|e| AppError::Network(e.to_string()))?;
    let content_type = response
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if !content_type.starts_with("image/") {
        return Err(AppError::Validation(
            "preview response is not an image".into(),
        ));
    }
    let bytes = read_response_limited(response, MAX_PREVIEW_BYTES as u64, "preview image").await?;
    if bytes.is_empty() {
        return Err(AppError::Validation("preview image is empty".into()));
    }
    let ext = detect_preview_extension(&bytes)
        .ok_or_else(|| AppError::Validation("unsupported preview image format".into()))?;
    let dir = root.join(PREVIEWS_DIR).join(&resource_type);
    tokio::fs::create_dir_all(&dir).await?;
    let dest = dir.join(format!("{id}.{ext}"));
    tokio::fs::write(&dest, &bytes).await?;
    let mime = mime_for_preview_ext(ext);
    Ok(format!("data:{mime};base64,{}", STANDARD.encode(&bytes)))
}

#[tauri::command]
pub async fn download_resource(
    resource: ManifestResource,
    app: AppHandle,
    registry: State<'_, DownloadRegistry>,
) -> Result<ResourceStatusDto, AppError> {
    validate_manifest_resource(&resource)?;
    let root = resources_root_dir(&app)?;
    let target_dir = resource_dir(&root, &resource.resource_type, &resource.id)?;
    let key = resource_key(&resource.resource_type, &resource.id);
    let token = registry.register(&key)?;

    recover_interrupted_activation(&target_dir)?;
    let staging_base = staging_dir_for(&target_dir)?;

    let client = build_resource_http_client()?;
    let total_files = resource.files.len().max(1);
    let total_bytes: u64 = resource.files.iter().map(|f| f.size).sum();

    let result: Result<(), AppError> = async {
        tokio::fs::create_dir_all(&staging_base).await?;
        let mut completed_bytes = 0u64;
        let mut staged_paths: Vec<String> = Vec::new();
        let mut extracted_files: Vec<LocalVerifiedFile> = Vec::new();

        for (idx, file) in resource.files.iter().enumerate() {
            let final_path = resolve_safe_relative_path(&staging_base, &file.name)?;
            if !file.archive
                && final_path.is_file()
                && compute_file_sha256(&final_path)
                    .map(|h| h.eq_ignore_ascii_case(&file.sha256))
                    .unwrap_or(false)
            {
                completed_bytes = completed_bytes.saturating_add(file.size);
                staged_paths.push(file.name.clone());
                continue;
            }

            let part_path = PathBuf::from(format!("{}{PART_SUFFIX}", final_path.display()));
            let base_bytes = completed_bytes;

            download_single_file_with_resume(
                &client,
                &file.url,
                &part_path,
                &file.sha256,
                &token,
                |file_downloaded| {
                    let _ = app.emit(
                        PROGRESS_EVENT_NAME,
                        ResourceDownloadProgress {
                            resource_id: resource.id.clone(),
                            resource_type: resource.resource_type.clone(),
                            file_name: file.name.clone(),
                            file_index: idx,
                            total_files,
                            bytes_downloaded: base_bytes.saturating_add(file_downloaded),
                            total_bytes,
                            state: "downloading".to_string(),
                        },
                    );
                },
            )
            .await?;

            if file.archive {
                let extracted = extract_zip_archive(&part_path, &staging_base)?;
                let _ = fs::remove_file(&part_path);
                for item in extracted {
                    staged_paths.push(item.name.clone());
                    extracted_files.push(item);
                }
            } else {
                if let Some(parent) = final_path.parent() {
                    fs::create_dir_all(parent)?;
                }
                fs::rename(&part_path, &final_path)?;
                staged_paths.push(file.name.clone());
            }
            completed_bytes = completed_bytes.saturating_add(file.size);
        }

        let receipt = LocalResourceReceipt {
            id: resource.id.clone(),
            resource_type: resource.resource_type.clone(),
            name: resource.name.clone(),
            description: resource.description.clone(),
            version: resource.version,
            metadata: resource.metadata.clone(),
            files: resource.files.clone(),
            extracted_files,
        };
        let receipt_json = serde_json::to_string_pretty(&receipt)?;
        let receipt_tmp = staging_base.join(format!("{RECEIPT_FILENAME}.tmp"));
        fs::write(&receipt_tmp, receipt_json)?;
        fs::rename(&receipt_tmp, staging_base.join(RECEIPT_FILENAME))?;
        activate_staged_resource(&staging_base, &target_dir)?;

        let _ = app.emit(
            PROGRESS_EVENT_NAME,
            ResourceDownloadProgress {
                resource_id: resource.id.clone(),
                resource_type: resource.resource_type.clone(),
                file_name: String::new(),
                file_index: total_files,
                total_files,
                bytes_downloaded: total_bytes,
                total_bytes,
                state: "verified".to_string(),
            },
        );

        Ok(())
    }
    .await;

    registry.clear(&key);
    result?;
    evaluate_resource_status(&root, &resource)
}

#[tauri::command]
pub fn pause_resource_download(
    resource_type: String,
    id: String,
    registry: State<'_, DownloadRegistry>,
) -> Result<(), AppError> {
    validate_resource_type(&resource_type)?;
    validate_segment(&id, "resource id")?;
    let key = resource_key(&resource_type, &id);
    registry.cancel(&key)?;
    Ok(())
}

#[tauri::command]
pub fn cancel_resource_download(
    resource_type: String,
    id: String,
    app: AppHandle,
    registry: State<'_, DownloadRegistry>,
) -> Result<(), AppError> {
    let root = resources_root_dir(&app)?;
    let dir = resource_dir(&root, &resource_type, &id)?;
    let key = resource_key(&resource_type, &id);
    registry.cancel(&key)?;
    remove_part_files_recursive(&dir)?;
    let staging_dir = staging_dir_for(&dir)?;
    if staging_dir.is_dir() {
        fs::remove_dir_all(&staging_dir)?;
    }
    Ok(())
}

#[tauri::command]
pub fn delete_resource(
    resource_type: String,
    id: String,
    app: AppHandle,
    registry: State<'_, DownloadRegistry>,
    db: State<'_, Mutex<Connection>>,
) -> Result<(), AppError> {
    let root = resources_root_dir(&app)?;
    let dir = resource_dir(&root, &resource_type, &id)?;
    let key = resource_key(&resource_type, &id);
    registry.cancel(&key)?;

    if dir.exists() {
        fs::remove_dir_all(&dir)?;
    }

    for sibling in [staging_dir_for(&dir)?, backup_dir_for(&dir)?] {
        if sibling.is_dir() {
            let _ = fs::remove_dir_all(&sibling);
        }
    }

    if resource_type == "mushaf" {
        let conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
        let active = get_active_mushaf_impl(&conn)?;
        if active == id {
            set_active_mushaf_impl(&conn, DEFAULT_MUSHAF_ID)?;
        }
    }

    Ok(())
}
