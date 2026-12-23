use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

use base64::{Engine as _, engine::general_purpose::STANDARD};
use rusqlite::Connection;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager, State};

use crate::commands::state::{DEFAULT_MUSHAF_ID, get_active_mushaf_impl, set_active_mushaf_impl};
use crate::error::AppError;

use super::transfer::read_cached_manifest;
use super::types::*;

pub(crate) fn resources_root_dir(app: &AppHandle) -> Result<PathBuf, AppError> {
    let config_dir = app
        .path()
        .config_dir()
        .map_err(|e| AppError::Io(io::Error::other(e.to_string())))?;
    Ok(config_dir.join("matloo").join("resources"))
}

pub(super) const ALLOWED_RESOURCE_TYPES: &[&str] = &["mushaf", "tafsir"];

pub(super) fn validate_resource_type(resource_type: &str) -> Result<(), AppError> {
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

pub(super) fn resolve_safe_relative_path(
    base_dir: &Path,
    relative: &str,
) -> Result<PathBuf, AppError> {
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

pub(crate) fn resource_dir(
    root: &Path,
    resource_type: &str,
    id: &str,
) -> Result<PathBuf, AppError> {
    validate_resource_type(resource_type)?;
    validate_segment(id, "resource id")?;
    let dir = root.join(resource_type).join(id);
    let mut parts = dir
        .strip_prefix(root)
        .map(|path| path.components())
        .map_err(|_| {
            AppError::Validation(format!("resource path escapes root: {resource_type}/{id}"))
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

pub(super) fn resource_key(resource_type: &str, id: &str) -> String {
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

pub(super) fn dir_size_bytes(dir: &Path) -> u64 {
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

pub(super) fn dir_has_any_entries(dir: &Path) -> bool {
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

pub(super) fn verify_extracted_files(
    base_dir: &Path,
    files: &[LocalVerifiedFile],
) -> Result<bool, AppError> {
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

pub(super) fn verify_receipt_on_disk(
    base_dir: &Path,
    receipt: &LocalResourceReceipt,
) -> Result<bool, AppError> {
    if !receipt.extracted_files.is_empty() {
        return verify_extracted_files(base_dir, &receipt.extracted_files);
    }
    verify_file_list(base_dir, &receipt.files)
}

pub(super) fn manifest_sha256_match(a: &[ManifestFile], b: &[ManifestFile]) -> bool {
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
        has_tajweed_sidecars: resource.resource_type == "mushaf"
            && has_mushaf_tajweed_sidecars(&dir),
        files: resource.files.clone(),
    })
}

pub fn scan_local_resources_offline(
    resources_root: &Path,
) -> Result<Vec<ResourceStatusDto>, AppError> {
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
            let id_name = id_entry.file_name();
            if id_name
                .to_str()
                .map(|name| name.starts_with('.'))
                .unwrap_or(false)
            {
                continue;
            }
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

pub(super) fn is_verified_mushaf(resources_root: &Path, mushaf_id: &str) -> Result<bool, AppError> {
    if mushaf_id == DEFAULT_MUSHAF_ID {
        return Ok(true);
    }
    let dir = resource_dir(resources_root, "mushaf", mushaf_id)?;
    let Some(receipt) = read_receipt(&dir) else {
        return Ok(false);
    };
    verify_receipt_on_disk(&dir, &receipt)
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

pub(super) fn detect_preview_extension(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("png")
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("jpg")
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("webp")
    } else {
        None
    }
}

pub(super) fn mime_for_preview_ext(ext: &str) -> &'static str {
    match ext {
        "png" => "image/png",
        "jpg" => "image/jpeg",
        _ => "image/webp",
    }
}

pub(super) fn find_cached_preview_file(
    root: &Path,
    resource_type: &str,
    id: &str,
) -> Result<Option<(PathBuf, &'static str)>, AppError> {
    validate_resource_type(resource_type)?;
    validate_segment(id, "resource id")?;
    let dir = root.join(PREVIEWS_DIR).join(resource_type);
    for ext in ["webp", "png", "jpg"] {
        let candidate = dir.join(format!("{id}.{ext}"));
        if candidate.is_file()
            && fs::metadata(&candidate)
                .map(|m| m.len() > 0)
                .unwrap_or(false)
        {
            return Ok(Some((candidate, ext)));
        }
    }
    Ok(None)
}

pub(super) fn read_validated_preview(path: &Path) -> Result<(Vec<u8>, &'static str), AppError> {
    if fs::metadata(path)?.len() > MAX_PREVIEW_BYTES as u64 {
        return Err(AppError::Validation(
            "cached preview image exceeds the size limit".into(),
        ));
    }
    let bytes = fs::read(path)?;
    let ext = detect_preview_extension(&bytes).ok_or_else(|| {
        AppError::Validation("cached preview image has an unsupported format".into())
    })?;
    Ok((bytes, ext))
}

#[tauri::command]
pub fn read_cached_resource_preview(
    resource_type: String,
    id: String,
    app: AppHandle,
) -> Result<Option<String>, AppError> {
    let root = resources_root_dir(&app)?;
    if let Some((path, _)) = find_cached_preview_file(&root, &resource_type, &id)? {
        let (bytes, ext) = read_validated_preview(&path)?;
        let mime = mime_for_preview_ext(ext);
        return Ok(Some(format!(
            "data:{mime};base64,{}",
            STANDARD.encode(bytes)
        )));
    }
    Ok(None)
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

pub(super) fn has_mushaf_tajweed_sidecars(dir: &Path) -> bool {
    dir.join("words").join("001.words.json").is_file()
        && dir.join("letters").join("001.qvl").is_file()
}

pub(super) fn read_resource_sidecar_bytes(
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
