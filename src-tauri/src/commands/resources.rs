use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

use base64::{Engine as _, engine::general_purpose::STANDARD};
use futures_util::StreamExt;
use reqwest::header::RANGE;
use reqwest::StatusCode;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::AsyncWriteExt;
use tokio_util::sync::CancellationToken;

use crate::commands::state::{DEFAULT_MUSHAF_ID, get_active_mushaf_impl, set_active_mushaf_impl};
use crate::error::AppError;

const RECEIPT_FILENAME: &str = ".resource.json";
const CACHED_MANIFEST_FILENAME: &str = ".manifest.json";
const PREVIEWS_DIR: &str = ".previews";
const MAX_PREVIEW_BYTES: usize = 5 * 1024 * 1024;
const UPDATE_STAGING_DIR: &str = ".update";
const PART_SUFFIX: &str = ".part";
const PROGRESS_EVENT_NAME: &str = "resource-download-progress";
const MIN_PAGE: u16 = 1;
const MAX_PAGE: u16 = 604;

pub struct DownloadRegistry {
    tokens: Mutex<HashMap<String, CancellationToken>>,
}

impl Default for DownloadRegistry {
    fn default() -> Self {
        Self {
            tokens: Mutex::new(HashMap::new()),
        }
    }
}

impl DownloadRegistry {
    pub(crate) fn register(&self, key: &str) -> Result<CancellationToken, AppError> {
        let mut guard = self.tokens.lock().map_err(|_| AppError::LockPoisoned)?;
        if let Some(prev) = guard.remove(key) {
            prev.cancel();
        }
        let token = CancellationToken::new();
        guard.insert(key.to_string(), token.clone());
        Ok(token)
    }

    pub(crate) fn cancel(&self, key: &str) -> Result<bool, AppError> {
        let mut guard = self.tokens.lock().map_err(|_| AppError::LockPoisoned)?;
        if let Some(token) = guard.remove(key) {
            token.cancel();
            Ok(true)
        } else {
            Ok(false)
        }
    }

    pub(crate) fn is_active(&self, key: &str) -> bool {
        if let Ok(guard) = self.tokens.lock() {
            guard.contains_key(key)
        } else {
            false
        }
    }

    pub(crate) fn clear(&self, key: &str) {
        if let Ok(mut guard) = self.tokens.lock() {
            guard.remove(key);
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Manifest {
    pub version: u32,
    pub resources: Vec<ManifestResource>,
}

fn deserialize_version_u32<'de, D>(deserializer: D) -> Result<u32, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let val = serde_json::Value::deserialize(deserializer)?;
    match val {
        serde_json::Value::Number(n) => Ok(n.as_u64().unwrap_or(0) as u32),
        serde_json::Value::String(_) => Ok(0),
        _ => Ok(0),
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ManifestResource {
    pub id: String,
    #[serde(rename = "type")]
    pub resource_type: String,
    #[serde(alias = "name_ar")]
    pub name: String,
    #[serde(default, alias = "description_ar")]
    pub description: String,
    pub version: u32,
    #[serde(default)]
    pub upgrade_note: Option<String>,
    #[serde(default)]
    pub metadata: Option<serde_json::Value>,
    pub files: Vec<ManifestFile>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ManifestFile {
    pub name: String,
    #[serde(default)]
    pub archive: bool,
    #[serde(alias = "download_url")]
    pub url: String,
    pub sha256: String,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub(crate) struct LocalVerifiedFile {
    pub(crate) name: String,
    pub(crate) sha256: String,
    pub(crate) size: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct LocalResourceReceipt {
    pub(crate) id: String,
    #[serde(rename = "type")]
    pub(crate) resource_type: String,
    #[serde(alias = "name_ar")]
    pub(crate) name: String,
    #[serde(default, alias = "description_ar")]
    pub(crate) description: String,
    #[serde(deserialize_with = "deserialize_version_u32")]
    pub(crate) version: u32,
    #[serde(default)]
    pub(crate) metadata: Option<serde_json::Value>,
    pub(crate) files: Vec<ManifestFile>,
    #[serde(default)]
    pub(crate) extracted_files: Vec<LocalVerifiedFile>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ResourceInstallStatus {
    Verified,
    UpdateAvailable,
    Incomplete,
    NotDownloaded,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourceStatusDto {
    pub id: String,
    #[serde(rename = "type")]
    pub resource_type: String,
    pub name: String,
    pub description: String,
    pub version: u32,
    pub installed_version: Option<u32>,
    pub upgrade_note: Option<String>,
    pub metadata: Option<serde_json::Value>,
    pub total_size: u64,
    pub bytes_on_disk: u64,
    pub status: ResourceInstallStatus,
    pub has_tajweed_sidecars: bool,
    pub files: Vec<ManifestFile>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourceDownloadProgress {
    pub resource_id: String,
    pub resource_type: String,
    pub file_name: String,
    pub file_index: usize,
    pub total_files: usize,
    pub bytes_downloaded: u64,
    pub total_bytes: u64,
    pub state: String,
}

pub(crate) fn resources_root_dir(app: &AppHandle) -> Result<PathBuf, AppError> {
    let config_dir = app
        .path()
        .config_dir()
        .map_err(|e| AppError::Io(io::Error::other(e.to_string())))?;
    Ok(config_dir.join("matloo").join("resources"))
}

const ALLOWED_RESOURCE_TYPES: &[&str] = &["mushaf", "tafsir"];

fn validate_resource_type(resource_type: &str) -> Result<(), AppError> {
    if !ALLOWED_RESOURCE_TYPES.contains(&resource_type) {
        return Err(AppError::Validation(format!(
            "invalid resource type: {resource_type}"
        )));
    }
    Ok(())
}

pub(crate) fn validate_segment(segment: &str, label: &str) -> Result<(), AppError> {
    let has_safe_chars = segment
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'));
    if segment.is_empty()
        || segment == "."
        || segment.starts_with('.')
        || segment.ends_with('.')
        || segment.contains("..")
        || !has_safe_chars
    {
        return Err(AppError::Validation(format!(
            "invalid {label} segment: {segment}"
        )));
    }
    Ok(())
}

fn resolve_safe_relative_path(base_dir: &Path, relative: &str) -> Result<PathBuf, AppError> {
    let rel = Path::new(relative);
    if rel.is_absolute() || relative.is_empty() {
        return Err(AppError::Validation(format!(
            "invalid relative file path: {relative}"
        )));
    }
    for comp in rel.components() {
        match comp {
            Component::Normal(_) => {}
            _ => {
                return Err(AppError::Validation(format!(
                    "disallowed path component in: {relative}"
                )));
            }
        }
    }
    Ok(base_dir.join(rel))
}

pub(crate) fn resource_dir(root: &Path, resource_type: &str, id: &str) -> Result<PathBuf, AppError> {
    validate_resource_type(resource_type)?;
    validate_segment(id, "resource id")?;
    let dir = root.join(resource_type).join(id);
    let mut parts = dir
        .strip_prefix(root)
        .map(|path| path.components())
        .map_err(|_| {
            AppError::Validation(format!(
                "resource path escapes root: {resource_type}/{id}"
            ))
        })?;
    if !matches!(
        (parts.next(), parts.next(), parts.next()),
        (Some(Component::Normal(_)), Some(Component::Normal(_)), None)
    ) {
        return Err(AppError::Validation(format!(
            "resource path escapes root: {resource_type}/{id}"
        )));
    }
    Ok(dir)
}

fn resource_key(resource_type: &str, id: &str) -> String {
    format!("{resource_type}/{id}")
}

pub fn compute_file_sha256(path: &Path) -> Result<String, AppError> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let read_bytes = file.read(&mut buffer)?;
        if read_bytes == 0 {
            break;
        }
        hasher.update(&buffer[..read_bytes]);
    }
    Ok(hex::encode(hasher.finalize()))
}

fn dir_size_bytes(dir: &Path) -> u64 {
    if !dir.exists() {
        return 0;
    }
    let mut total = 0u64;
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                total = total.saturating_add(dir_size_bytes(&path));
            } else if let Ok(meta) = entry.metadata() {
                total = total.saturating_add(meta.len());
            }
        }
    }
    total
}

fn dir_has_any_entries(dir: &Path) -> bool {
    fs::read_dir(dir)
        .map(|mut it| it.next().is_some())
        .unwrap_or(false)
}

pub(crate) fn verify_file_list(base_dir: &Path, files: &[ManifestFile]) -> Result<bool, AppError> {
    if files.is_empty() {
        return Ok(false);
    }
    for file in files {
        let path = resolve_safe_relative_path(base_dir, &file.name)?;
        if !path.is_file() {
            return Ok(false);
        }
        let actual = compute_file_sha256(&path)?;
        if !actual.eq_ignore_ascii_case(&file.sha256) {
            return Ok(false);
        }
    }
    Ok(true)
}

fn verify_extracted_files(base_dir: &Path, files: &[LocalVerifiedFile]) -> Result<bool, AppError> {
    if files.is_empty() {
        return Ok(false);
    }
    for file in files {
        let path = resolve_safe_relative_path(base_dir, &file.name)?;
        if !path.is_file() {
            return Ok(false);
        }
        let actual = compute_file_sha256(&path)?;
        if !actual.eq_ignore_ascii_case(&file.sha256) {
            return Ok(false);
        }
    }
    Ok(true)
}

fn verify_receipt_on_disk(base_dir: &Path, receipt: &LocalResourceReceipt) -> Result<bool, AppError> {
    if !receipt.extracted_files.is_empty() {
        return verify_extracted_files(base_dir, &receipt.extracted_files);
    }
    verify_file_list(base_dir, &receipt.files)
}

fn manifest_sha256_match(a: &[ManifestFile], b: &[ManifestFile]) -> bool {
    a.len() == b.len()
        && a.iter().all(|x| {
            b.iter()
                .any(|y| x.name == y.name && x.sha256.eq_ignore_ascii_case(&y.sha256))
        })
}

pub(crate) fn read_receipt(dir: &Path) -> Option<LocalResourceReceipt> {
    let receipt_path = dir.join(RECEIPT_FILENAME);
    let raw = fs::read_to_string(receipt_path).ok()?;
    serde_json::from_str::<LocalResourceReceipt>(&raw).ok()
}

pub fn evaluate_resource_status(
    resources_root: &Path,
    resource: &ManifestResource,
) -> Result<ResourceStatusDto, AppError> {
    let dir = resource_dir(resources_root, &resource.resource_type, &resource.id)?;
    let total_size: u64 = resource.files.iter().map(|f| f.size).sum();
    let bytes_on_disk = dir_size_bytes(&dir);

    let mut installed_version: Option<u32> = None;
    let all_plain = resource.files.iter().all(|f| !f.archive);
    let status = if !dir.exists() || !dir_has_any_entries(&dir) {
        ResourceInstallStatus::NotDownloaded
    } else if let Some(receipt) = read_receipt(&dir) {
        let receipt_files_valid = verify_receipt_on_disk(&dir, &receipt).unwrap_or(false);
        if receipt_files_valid {
            installed_version = Some(receipt.version);
            if manifest_sha256_match(&receipt.files, &resource.files) {
                ResourceInstallStatus::Verified
            } else {
                ResourceInstallStatus::UpdateAvailable
            }
        } else if all_plain && verify_file_list(&dir, &resource.files).unwrap_or(false) {
            installed_version = Some(resource.version);
            ResourceInstallStatus::Verified
        } else {
            ResourceInstallStatus::Incomplete
        }
    } else if all_plain && verify_file_list(&dir, &resource.files).unwrap_or(false) {
        installed_version = Some(resource.version);
        ResourceInstallStatus::Verified
    } else {
        ResourceInstallStatus::Incomplete
    };

    Ok(ResourceStatusDto {
        id: resource.id.clone(),
        resource_type: resource.resource_type.clone(),
        name: resource.name.clone(),
        description: resource.description.clone(),
        version: resource.version,
        installed_version,
        upgrade_note: resource.upgrade_note.clone(),
        metadata: resource.metadata.clone(),
        total_size,
        bytes_on_disk,
        status,
        has_tajweed_sidecars: resource.resource_type == "mushaf" && has_mushaf_tajweed_sidecars(&dir),
        files: resource.files.clone(),
    })
}

pub fn scan_local_resources_offline(resources_root: &Path) -> Result<Vec<ResourceStatusDto>, AppError> {
    if !resources_root.exists() {
        return Ok(Vec::new());
    }

    let mut results = Vec::new();
    for type_entry in fs::read_dir(resources_root)?.flatten() {
        let type_path = type_entry.path();
        if !type_path.is_dir() {
            continue;
        }
        for id_entry in fs::read_dir(&type_path)?.flatten() {
            let id_path = id_entry.path();
            if !id_path.is_dir() {
                continue;
            }
            if let Some(receipt) = read_receipt(&id_path) {
                let valid = verify_receipt_on_disk(&id_path, &receipt).unwrap_or(false);
                let total_size = receipt.files.iter().map(|f| f.size).sum();
                let bytes_on_disk = dir_size_bytes(&id_path);
                let has_tajweed_sidecars =
                    receipt.resource_type == "mushaf" && has_mushaf_tajweed_sidecars(&id_path);
                results.push(ResourceStatusDto {
                    id: receipt.id,
                    resource_type: receipt.resource_type,
                    name: receipt.name,
                    description: receipt.description,
                    version: receipt.version,
                    installed_version: if valid { Some(receipt.version) } else { None },
                    upgrade_note: None,
                    metadata: receipt.metadata,
                    total_size,
                    bytes_on_disk,
                    status: if valid {
                        ResourceInstallStatus::Verified
                    } else {
                        ResourceInstallStatus::Incomplete
                    },
                    has_tajweed_sidecars,
                    files: receipt.files,
                });
            }
        }
    }

    results.sort_by(|a, b| a.resource_type.cmp(&b.resource_type).then(a.id.cmp(&b.id)));
    Ok(results)
}

fn is_verified_mushaf(resources_root: &Path, mushaf_id: &str) -> Result<bool, AppError> {
    if mushaf_id == DEFAULT_MUSHAF_ID {
        return Ok(true);
    }
    let dir = resource_dir(resources_root, "mushaf", mushaf_id)?;
    let Some(receipt) = read_receipt(&dir) else {
        return Ok(false);
    };
    verify_receipt_on_disk(&dir, &receipt)
}

pub(crate) fn extract_zip_archive(
    archive_path: &Path,
    target_dir: &Path,
) -> Result<Vec<LocalVerifiedFile>, AppError> {
    let file = File::open(archive_path)?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|e| AppError::Validation(format!("invalid zip archive: {e}")))?;
    let mut extracted = Vec::new();

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| AppError::Validation(format!("failed reading zip entry: {e}")))?;
        let Some(enclosed) = entry.enclosed_name() else {
            return Err(AppError::Validation(
                "zip archive contains unsafe path traversal".to_string(),
            ));
        };
        let out_path = target_dir.join(&enclosed);
        if entry.is_dir() {
            fs::create_dir_all(&out_path)?;
        } else {
            if let Some(parent) = out_path.parent() {
                fs::create_dir_all(parent)?;
            }
            let mut out_file = File::create(&out_path)?;
            io::copy(&mut entry, &mut out_file)?;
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

async fn download_single_file_with_resume<F>(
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

    let existing_len = tokio::fs::metadata(part_path)
        .await
        .map(|m| m.len())
        .unwrap_or(0);

    let mut req = client.get(url);
    if existing_len > 0 {
        req = req.header(RANGE, format!("bytes={existing_len}-"));
    }

    let response = req
        .send()
        .await
        .map_err(|e| AppError::Network(e.to_string()))?;

    let status = response.status();
    let (mut file, mut downloaded) = if status == StatusCode::PARTIAL_CONTENT && existing_len > 0 {
        let f = tokio::fs::OpenOptions::new()
            .append(true)
            .open(part_path)
            .await?;
        (f, existing_len)
    } else if status.is_success() {
        let f = tokio::fs::File::create(part_path).await?;
        (f, 0u64)
    } else if status == StatusCode::RANGE_NOT_SATISFIABLE && existing_len > 0 {
        // File may already be completely downloaded in `.part`; proceed to hash check.
        let actual = compute_file_sha256(part_path)?;
        if actual.eq_ignore_ascii_case(expected_sha256) {
            on_chunk(existing_len);
            return Ok(());
        }
        return Err(AppError::Validation(format!(
            "SHA-256 mismatch on resumed file: expected {expected_sha256}, got {actual}"
        )));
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
    if !actual.eq_ignore_ascii_case(expected_sha256) {
        return Err(AppError::Validation(format!(
            "SHA-256 mismatch: expected {expected_sha256}, got {actual}"
        )));
    }

    Ok(())
}

fn remove_part_files_recursive(dir: &Path) -> Result<(), AppError> {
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

#[tauri::command]
pub async fn fetch_resources_manifest(
    manifest_url: String,
    app: AppHandle,
) -> Result<Vec<ResourceStatusDto>, AppError> {
    let client = reqwest::Client::new();
    let manifest: Manifest = client
        .get(&manifest_url)
        .send()
        .await
        .map_err(|e| AppError::Network(e.to_string()))?
        .error_for_status()
        .map_err(|e| AppError::Network(e.to_string()))?
        .json()
        .await
        .map_err(|e| AppError::Network(e.to_string()))?;

    let root = resources_root_dir(&app)?;
    write_cached_manifest(&root, &manifest)?;
    let mut statuses = Vec::with_capacity(manifest.resources.len());
    for resource in &manifest.resources {
        statuses.push(evaluate_resource_status(&root, resource)?);
    }
    Ok(statuses)
}

fn write_cached_manifest(root: &Path, manifest: &Manifest) -> Result<(), AppError> {
    fs::create_dir_all(root)?;
    let path = root.join(CACHED_MANIFEST_FILENAME);
    let tmp = root.join(format!("{CACHED_MANIFEST_FILENAME}.tmp"));
    let json = serde_json::to_string_pretty(manifest)?;
    fs::write(&tmp, json)?;
    fs::rename(&tmp, &path)?;
    Ok(())
}

fn read_cached_manifest(root: &Path) -> Option<Manifest> {
    let path = root.join(CACHED_MANIFEST_FILENAME);
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str::<Manifest>(&raw).ok()
}

#[tauri::command]
pub fn inspect_local_resources(
    manifest: Option<Manifest>,
    app: AppHandle,
) -> Result<Vec<ResourceStatusDto>, AppError> {
    let root = resources_root_dir(&app)?;
    if let Some(m) = manifest.or_else(|| read_cached_manifest(&root)) {
        let mut statuses = Vec::with_capacity(m.resources.len());
        let mut seen = HashSet::new();
        for resource in &m.resources {
            seen.insert((resource.resource_type.clone(), resource.id.clone()));
            statuses.push(evaluate_resource_status(&root, resource)?);
        }
        for local in scan_local_resources_offline(&root)? {
            if !seen.contains(&(local.resource_type.clone(), local.id.clone())) {
                statuses.push(local);
            }
        }
        Ok(statuses)
    } else {
        scan_local_resources_offline(&root)
    }
}

fn preview_extension_from_url(url: &str) -> &'static str {
    let path_part = url.split('?').next().unwrap_or(url).to_ascii_lowercase();
    if path_part.ends_with(".webp") {
        "webp"
    } else if path_part.ends_with(".png") {
        "png"
    } else if path_part.ends_with(".jpg") || path_part.ends_with(".jpeg") {
        "jpg"
    } else if path_part.ends_with(".svg") {
        "svg"
    } else {
        "webp"
    }
}

fn mime_for_preview_ext(ext: &str) -> &'static str {
    match ext {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "svg" => "image/svg+xml",
        _ => "image/webp",
    }
}

fn find_cached_preview_file(root: &Path, resource_type: &str, id: &str) -> Result<Option<(PathBuf, &'static str)>, AppError> {
    validate_resource_type(resource_type)?;
    validate_segment(id, "resource id")?;
    let dir = root.join(PREVIEWS_DIR).join(resource_type);
    for ext in ["webp", "png", "jpg", "svg"] {
        let candidate = dir.join(format!("{id}.{ext}"));
        if candidate.is_file() && fs::metadata(&candidate).map(|m| m.len() > 0).unwrap_or(false) {
            return Ok(Some((candidate, ext)));
        }
    }
    Ok(None)
}

#[tauri::command]
pub fn read_cached_resource_preview(
    resource_type: String,
    id: String,
    app: AppHandle,
) -> Result<Option<String>, AppError> {
    let root = resources_root_dir(&app)?;
    if let Some((path, ext)) = find_cached_preview_file(&root, &resource_type, &id)? {
        let bytes = fs::read(&path)?;
        let mime = mime_for_preview_ext(ext);
        return Ok(Some(format!("data:{mime};base64,{}", STANDARD.encode(bytes))));
    }
    Ok(None)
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
    let root = resources_root_dir(&app)?;
    if let Some((path, ext)) = find_cached_preview_file(&root, &resource_type, &id)? {
        let bytes = fs::read(&path)?;
        let mime = mime_for_preview_ext(ext);
        return Ok(format!("data:{mime};base64,{}", STANDARD.encode(bytes)));
    }
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err(AppError::Validation("invalid preview image URL".into()));
    }
    let ext = preview_extension_from_url(&url);
    let dir = root.join(PREVIEWS_DIR).join(&resource_type);
    tokio::fs::create_dir_all(&dir).await?;
    let dest = dir.join(format!("{id}.{ext}"));

    let client = reqwest::Client::new();
    let resp = client
        .get(&url)
        .send()
        .await
        .map_err(|e| AppError::Network(e.to_string()))?
        .error_for_status()
        .map_err(|e| AppError::Network(e.to_string()))?;

    let bytes = resp
        .bytes()
        .await
        .map_err(|e| AppError::Network(e.to_string()))?;
    if bytes.is_empty() || bytes.len() > MAX_PREVIEW_BYTES {
        return Err(AppError::Validation("preview image size out of bounds".into()));
    }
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
    let root = resources_root_dir(&app)?;
    let target_dir = resource_dir(&root, &resource.resource_type, &resource.id)?;
    let key = resource_key(&resource.resource_type, &resource.id);
    let token = registry.register(&key)?;

    let is_update = read_receipt(&target_dir)
        .map(|r| !manifest_sha256_match(&r.files, &resource.files))
        .unwrap_or(false);
    let staging_base = if is_update {
        target_dir.join(UPDATE_STAGING_DIR)
    } else {
        target_dir.clone()
    };

    let client = reqwest::Client::new();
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

        if is_update {
            let old_files: HashSet<String> = read_receipt(&target_dir)
                .map(|r| {
                    if !r.extracted_files.is_empty() {
                        r.extracted_files.into_iter().map(|f| f.name).collect()
                    } else {
                        r.files.into_iter().map(|f| f.name).collect()
                    }
                })
                .unwrap_or_default();
            let new_files: HashSet<String> = staged_paths.iter().cloned().collect();

            for rel in &staged_paths {
                let src = resolve_safe_relative_path(&staging_base, rel)?;
                let dst = resolve_safe_relative_path(&target_dir, rel)?;
                if let Some(parent) = dst.parent() {
                    fs::create_dir_all(parent)?;
                }
                fs::rename(&src, &dst)?;
            }

            for stale in old_files.difference(&new_files) {
                if let Ok(stale_path) = resolve_safe_relative_path(&target_dir, stale) {
                    let _ = fs::remove_file(stale_path);
                }
            }
            let _ = fs::remove_dir_all(&staging_base);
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
        let receipt_tmp = target_dir.join(format!("{RECEIPT_FILENAME}.tmp"));
        fs::write(&receipt_tmp, receipt_json)?;
        fs::rename(&receipt_tmp, target_dir.join(RECEIPT_FILENAME))?;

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

    if resource_type == "mushaf" {
        let conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
        let active = get_active_mushaf_impl(&conn)?;
        if active == id {
            set_active_mushaf_impl(&conn, DEFAULT_MUSHAF_ID)?;
        }
    }

    Ok(())
}

#[tauri::command]
pub fn get_active_mushaf(db: State<'_, Mutex<Connection>>) -> Result<String, AppError> {
    let conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
    get_active_mushaf_impl(&conn)
}

#[tauri::command]
pub fn set_active_mushaf(
    mushaf_id: String,
    app: AppHandle,
    db: State<'_, Mutex<Connection>>,
) -> Result<String, AppError> {
    let trimmed = mushaf_id.trim();
    if trimmed != DEFAULT_MUSHAF_ID {
        let root = resources_root_dir(&app)?;
        if !is_verified_mushaf(&root, trimmed)? {
            return Err(AppError::Validation(format!(
                "mushaf resource '{trimmed}' is not installed and verified"
            )));
        }
    }

    let conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
    set_active_mushaf_impl(&conn, trimmed)?;
    Ok(trimmed.to_string())
}

#[tauri::command]
pub fn read_resource_page(
    mushaf_id: String,
    page: u16,
    app: AppHandle,
) -> Result<String, AppError> {
    if !(MIN_PAGE..=MAX_PAGE).contains(&page) {
        return Err(AppError::Validation(format!(
            "page must be between {MIN_PAGE} and {MAX_PAGE}, got {page}"
        )));
    }
    let root = resources_root_dir(&app)?;
    let dir = resource_dir(&root, "mushaf", &mushaf_id)?;
    let file_path = dir.join(format!("{page:03}.qvp"));
    if !file_path.is_file() {
        return Err(AppError::NotFound(format!(
            "mushaf page {page:03}.qvp not found for '{mushaf_id}'"
        )));
    }
    let bytes = fs::read(&file_path)?;
    Ok(STANDARD.encode(&bytes))
}

fn has_mushaf_tajweed_sidecars(dir: &Path) -> bool {
    dir.join("words").join("001.words.json").is_file() && dir.join("letters").join("001.qvl").is_file()
}

fn read_resource_sidecar_bytes(
    root: &Path,
    mushaf_id: &str,
    subdir: &str,
    file_name: &str,
) -> Result<Vec<u8>, AppError> {
    let dir = resource_dir(root, "mushaf", mushaf_id)?;
    let file_path = dir.join(subdir).join(file_name);
    if !file_path.is_file() {
        return Err(AppError::NotFound(format!(
            "mushaf sidecar {subdir}/{file_name} not found for '{mushaf_id}'"
        )));
    }
    Ok(fs::read(&file_path)?)
}

#[tauri::command]
pub fn read_resource_page_words(
    mushaf_id: String,
    page: u16,
    app: AppHandle,
) -> Result<String, AppError> {
    if !(MIN_PAGE..=MAX_PAGE).contains(&page) {
        return Err(AppError::Validation(format!(
            "page must be between {MIN_PAGE} and {MAX_PAGE}, got {page}"
        )));
    }
    let root = resources_root_dir(&app)?;
    let file_name = format!("{page:03}.words.json");
    let bytes = read_resource_sidecar_bytes(&root, &mushaf_id, "words", &file_name)?;
    String::from_utf8(bytes).map_err(|err| {
        AppError::Io(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            format!("invalid UTF-8 in {file_name}: {err}"),
        ))
    })
}

#[tauri::command]
pub fn read_resource_page_letters(
    mushaf_id: String,
    page: u16,
    app: AppHandle,
) -> Result<String, AppError> {
    if !(MIN_PAGE..=MAX_PAGE).contains(&page) {
        return Err(AppError::Validation(format!(
            "page must be between {MIN_PAGE} and {MAX_PAGE}, got {page}"
        )));
    }
    let root = resources_root_dir(&app)?;
    let file_name = format!("{page:03}.qvl");
    let bytes = read_resource_sidecar_bytes(&root, &mushaf_id, "letters", &file_name)?;
    Ok(STANDARD.encode(&bytes))
}

#[cfg(test)]
mod tests {
    use std::io::Write;
    use std::time::{SystemTime, UNIX_EPOCH};

    use super::*;

    fn temp_test_dir(tag: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("matloo_res_test_{tag}_{nanos}"));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    fn sha256_bytes(data: &[u8]) -> String {
        let mut h = Sha256::new();
        h.update(data);
        hex::encode(h.finalize())
    }

    #[test]
    fn evaluate_status_transitions_cleanly_across_filesystem_states() {
        let root = temp_test_dir("states");
        let payload = b"qvp-page-001-bytes";
        let hash = sha256_bytes(payload);

        let resource_v1 = ManifestResource {
            id: "warsh_madani".to_string(),
            resource_type: "mushaf".to_string(),
            name: "مصحف ورش".to_string(),
            description: String::new(),
            version: 1,
            upgrade_note: None,
            metadata: None,
            files: vec![ManifestFile {
                name: "001.qvp".to_string(),
                archive: false,
                url: "https://example.com/001.qvp".to_string(),
                sha256: hash.clone(),
                size: payload.len() as u64,
            }],
        };

        // 1. Not downloaded
        let s0 = evaluate_resource_status(&root, &resource_v1).expect("eval not downloaded");
        assert_eq!(s0.status, ResourceInstallStatus::NotDownloaded);

        // 2. Partial/corrupt file -> Incomplete
        let dir = resource_dir(&root, "mushaf", "warsh_madani").expect("dir");
        fs::create_dir_all(&dir).expect("mkdir");
        fs::write(dir.join("001.qvp"), b"corrupt").expect("write corrupt");
        let s1 = evaluate_resource_status(&root, &resource_v1).expect("eval incomplete");
        assert_eq!(s1.status, ResourceInstallStatus::Incomplete);

        // 3. Valid file + receipt -> Verified
        fs::write(dir.join("001.qvp"), payload).expect("write valid");
        let receipt = LocalResourceReceipt {
            id: resource_v1.id.clone(),
            resource_type: resource_v1.resource_type.clone(),
            name: resource_v1.name.clone(),
            description: String::new(),
            version: 1,
            metadata: None,
            files: resource_v1.files.clone(),
            extracted_files: Vec::new(),
        };
        fs::write(
            dir.join(RECEIPT_FILENAME),
            serde_json::to_string(&receipt).expect("serialize receipt"),
        )
        .expect("write receipt");
        let s2 = evaluate_resource_status(&root, &resource_v1).expect("eval verified");
        assert_eq!(s2.status, ResourceInstallStatus::Verified);
        assert_eq!(s2.installed_version, Some(1));
        assert!(!s2.has_tajweed_sidecars);

        // 4. Newer manifest version with changed sha256 -> UpdateAvailable
        let mut resource_v2 = resource_v1.clone();
        resource_v2.version = 2;
        resource_v2.files[0].sha256 = sha256_bytes(b"qvp-page-001-bytes-v2");
        resource_v2.upgrade_note = Some("اضافة مميزة التجويد.".to_string());
        let s3 = evaluate_resource_status(&root, &resource_v2).expect("eval update");
        assert_eq!(s3.status, ResourceInstallStatus::UpdateAvailable);
        assert_eq!(s3.installed_version, Some(1));
        assert_eq!(s3.upgrade_note.as_deref(), Some("اضافة مميزة التجويد."));

        // 5. Offline scan discovers verified resource
        let offline = scan_local_resources_offline(&root).expect("offline scan");
        assert_eq!(offline.len(), 1);
        assert_eq!(offline[0].id, "warsh_madani");
        assert_eq!(offline[0].status, ResourceInstallStatus::Verified);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn evaluate_status_detects_tajweed_sidecars_and_v120_upgrade() {
        let root = temp_test_dir("sidecars-v120");
        let qvp = b"qvp-page-001-bytes";
        let words: &[u8] = r#"{"1:1:1":{"qpc":"بِسْمِ"}}"#.as_bytes();
        let qvl = b"QVL1";
        let file = |name: &str, data: &[u8]| ManifestFile {
            name: name.to_string(),
            archive: false,
            url: format!("https://example.com/{name}"),
            sha256: sha256_bytes(data),
            size: data.len() as u64,
        };

        let dir = resource_dir(&root, "mushaf", "warsh_madani").expect("dir");
        fs::create_dir_all(&dir).expect("mkdir");
        fs::write(dir.join("001.qvp"), qvp).expect("write qvp");

        let resource_v114 = ManifestResource {
            id: "warsh_madani".to_string(),
            resource_type: "mushaf".to_string(),
            name: "مصحف ورش".to_string(),
            description: String::new(),
            version: 1,
            upgrade_note: None,
            metadata: None,
            files: vec![file("001.qvp", qvp)],
        };
        let receipt_v114 = LocalResourceReceipt {
            id: resource_v114.id.clone(),
            resource_type: resource_v114.resource_type.clone(),
            name: resource_v114.name.clone(),
            description: String::new(),
            version: 1,
            metadata: None,
            files: resource_v114.files.clone(),
            extracted_files: Vec::new(),
        };
        fs::write(
            dir.join(RECEIPT_FILENAME),
            serde_json::to_string(&receipt_v114).expect("serialize receipt"),
        )
        .expect("write receipt");

        let s_old = evaluate_resource_status(&root, &resource_v114).expect("eval v1.1.4");
        assert_eq!(s_old.status, ResourceInstallStatus::Verified);
        assert!(!s_old.has_tajweed_sidecars);

        let mut resource_v120 = resource_v114.clone();
        resource_v120.version = 2;
        resource_v120.files = vec![
            file("001.qvp", qvp),
            file("words/001.words.json", words),
            file("letters/001.qvl", qvl),
        ];
        let s_update = evaluate_resource_status(&root, &resource_v120).expect("eval v1.2.0 update");
        assert_eq!(s_update.status, ResourceInstallStatus::UpdateAvailable);
        assert!(!s_update.has_tajweed_sidecars);

        fs::create_dir_all(dir.join("words")).expect("mkdir words");
        fs::create_dir_all(dir.join("letters")).expect("mkdir letters");
        fs::write(dir.join("words/001.words.json"), words).expect("write words");
        fs::write(dir.join("letters/001.qvl"), qvl).expect("write qvl");
        let receipt_v120 = LocalResourceReceipt {
            version: 2,
            files: resource_v120.files.clone(),
            ..receipt_v114
        };
        fs::write(
            dir.join(RECEIPT_FILENAME),
            serde_json::to_string(&receipt_v120).expect("serialize receipt"),
        )
        .expect("write receipt v1.2.0");

        let s_new = evaluate_resource_status(&root, &resource_v120).expect("eval v1.2.0 installed");
        assert_eq!(s_new.status, ResourceInstallStatus::Verified);
        assert!(s_new.has_tajweed_sidecars);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn version_bump_without_sha256_change_stays_verified() {
        let root = temp_test_dir("version-bump-sha");
        let payload = b"qvp-page-001-bytes";
        let hash = sha256_bytes(payload);

        let dir = resource_dir(&root, "mushaf", "warsh_madani").expect("dir");
        fs::create_dir_all(&dir).expect("mkdir");
        fs::write(dir.join("001.qvp"), payload).expect("write valid");

        let receipt = LocalResourceReceipt {
            id: "warsh_madani".to_string(),
            resource_type: "mushaf".to_string(),
            name: "مصحف ورش".to_string(),
            description: String::new(),
            version: 1,
            metadata: None,
            files: vec![ManifestFile {
                name: "001.qvp".to_string(),
                archive: false,
                url: "https://example.com/v1/001.qvp".to_string(),
                sha256: hash.clone(),
                size: payload.len() as u64,
            }],
            extracted_files: Vec::new(),
        };
        fs::write(
            dir.join(RECEIPT_FILENAME),
            serde_json::to_string(&receipt).expect("serialize receipt"),
        )
        .expect("write receipt");

        // Version/size/url bump with identical sha256 stays Verified.
        let mut resource_v2 = ManifestResource {
            id: "warsh_madani".to_string(),
            resource_type: "mushaf".to_string(),
            name: "مصحف ورش".to_string(),
            description: String::new(),
            version: 2,
            upgrade_note: None,
            metadata: None,
            files: vec![ManifestFile {
                name: "001.qvp".to_string(),
                archive: false,
                url: "https://example.com/v2/001.qvp".to_string(),
                sha256: hash.clone(),
                size: payload.len() as u64 + 999,
            }],
        };
        let s_same_sha = evaluate_resource_status(&root, &resource_v2).expect("eval same sha");
        assert_eq!(s_same_sha.status, ResourceInstallStatus::Verified);
        assert_eq!(s_same_sha.installed_version, Some(1));

        // Changed sha256 -> UpdateAvailable.
        resource_v2.files[0].sha256 = sha256_bytes(b"qvp-page-001-bytes-v2");
        let s_diff_sha = evaluate_resource_status(&root, &resource_v2).expect("eval diff sha");
        assert_eq!(s_diff_sha.status, ResourceInstallStatus::UpdateAvailable);
        assert_eq!(s_diff_sha.installed_version, Some(1));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn rejects_path_traversal_segments_and_relative_paths() {
        for bad in [
            "",
            ".",
            "..",
            ".hidden",
            "trailing.",
            "a..b",
            "../etc",
            "a/b",
            "a\\b",
            "bad name",
        ] {
            assert!(
                validate_segment(bad, "id").is_err(),
                "expected segment to be rejected: {bad:?}"
            );
        }
        assert!(validate_segment("warsh_madani", "id").is_ok());
        assert!(validate_segment("douri-madani.v2", "id").is_ok());
        assert!(resolve_safe_relative_path(Path::new("/tmp"), "../secret.db").is_err());
        assert!(resolve_safe_relative_path(Path::new("/tmp"), "001.mp3").is_ok());

        let root = temp_test_dir("segments");
        let sentinel = root.join("keep.txt");
        fs::write(&sentinel, b"keep").expect("write sentinel");

        for (resource_type, id) in [
            (".", "."),
            ("mushaf", "."),
            ("mushaf", ".."),
            (".previews", "image"),
            ("recitations", "hafs"),
        ] {
            assert!(
                resource_dir(&root, resource_type, id).is_err(),
                "expected resource_dir to reject {resource_type:?}/{id:?}"
            );
        }
        assert_eq!(
            resource_dir(&root, "mushaf", "hafs").expect("valid resource dir"),
            root.join("mushaf").join("hafs")
        );
        assert!(sentinel.is_file(), "invalid paths must not touch the root");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn extract_zip_archive_unpacks_valid_files() {
        let root = temp_test_dir("zip");
        let zip_path = root.join("pack.zip");
        let out_dir = root.join("out");
        fs::create_dir_all(&out_dir).expect("mkdir out");

        {
            let file = File::create(&zip_path).expect("create zip");
            let mut writer = zip::ZipWriter::new(file);
            let opts = zip::write::SimpleFileOptions::default();
            writer.start_file("001.qvp", opts).expect("start file");
            writer.write_all(b"hello-qvp").expect("write zip body");
            writer.finish().expect("finish zip");
        }

        extract_zip_archive(&zip_path, &out_dir).expect("extract zip");
        assert_eq!(
            fs::read(out_dir.join("001.qvp")).expect("read extracted"),
            b"hello-qvp"
        );

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn read_resource_sidecar_bytes_reads_existing_and_errors_on_missing() {
        let root = temp_test_dir("sidecar");
        let words_dir = root.join("mushaf").join("warsh_madani").join("words");
        fs::create_dir_all(&words_dir).expect("create words dir");
        fs::write(words_dir.join("001.words.json"), r#"{"1:1:1":{"qpc":"بِسْمِ"}}"#.as_bytes())
            .expect("write words json");

        let ok = read_resource_sidecar_bytes(&root, "warsh_madani", "words", "001.words.json")
            .expect("should read words json");
        assert!(ok.starts_with(b"{"));

        let err = read_resource_sidecar_bytes(&root, "warsh_madani", "letters", "001.qvl")
            .expect_err("missing qvl should return NotFound");
        assert!(matches!(err, AppError::NotFound(_)));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn evaluate_archive_resource_and_legacy_receipt_upgrade() {
        let root = temp_test_dir("archive-legacy");
        let dir = resource_dir(&root, "mushaf", "douri_madani").expect("dir");
        fs::create_dir_all(&dir).expect("mkdir");
        fs::write(dir.join("001.qvp"), b"page1").expect("write qvp");

        // Legacy .resource.json from v1.2.0 schema deserializes cleanly and triggers UpdateAvailable.
        let legacy_json = serde_json::json!({
            "id": "douri_madani",
            "type": "mushaf",
            "name_ar": "الدوري عن أبي عمرو",
            "description_ar": "وصف",
            "version": "1.2.0",
            "files": [{
                "name": "001.qvp",
                "download_url": "https://example.com/001.qvp",
                "sha256": sha256_bytes(b"page1"),
                "size": 5
            }]
        });
        fs::write(dir.join(RECEIPT_FILENAME), legacy_json.to_string()).expect("write legacy");

        let archive_resource = ManifestResource {
            id: "douri_madani".to_string(),
            resource_type: "mushaf".to_string(),
            name: "الدوري عن أبي عمرو".to_string(),
            description: "وصف".to_string(),
            version: 3,
            upgrade_note: Some("اضافة مميزة التجويد.".to_string()),
            metadata: Some(serde_json::json!({ "preview_url": "https://example.com/preview.webp" })),
            files: vec![ManifestFile {
                name: "douri_madani.zip".to_string(),
                archive: true,
                url: "https://example.com/douri_madani.zip".to_string(),
                sha256: sha256_bytes(b"zip-bytes"),
                size: 99999,
            }],
        };

        let s_legacy = evaluate_resource_status(&root, &archive_resource).expect("eval legacy");
        assert_eq!(s_legacy.status, ResourceInstallStatus::UpdateAvailable);
        assert_eq!(s_legacy.installed_version, Some(0));
        assert_eq!(s_legacy.upgrade_note.as_deref(), Some("اضافة مميزة التجويد."));

        // Extracted archive receipt matches archive sha256 + version -> Verified.
        let receipt = LocalResourceReceipt {
            id: "douri_madani".to_string(),
            resource_type: "mushaf".to_string(),
            name: "الدوري عن أبي عمرو".to_string(),
            description: "وصف".to_string(),
            version: 3,
            metadata: archive_resource.metadata.clone(),
            files: archive_resource.files.clone(),
            extracted_files: vec![LocalVerifiedFile {
                name: "001.qvp".to_string(),
                sha256: sha256_bytes(b"page1"),
                size: 5,
            }],
        };
        fs::write(
            dir.join(RECEIPT_FILENAME),
            serde_json::to_string(&receipt).expect("serialize"),
        )
        .expect("write receipt");
        let s_verified = evaluate_resource_status(&root, &archive_resource).expect("eval verified");
        assert_eq!(s_verified.status, ResourceInstallStatus::Verified);
        assert_eq!(s_verified.installed_version, Some(3));

        let _ = fs::remove_dir_all(&root);
    }
}
