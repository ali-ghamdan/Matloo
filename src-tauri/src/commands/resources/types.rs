use std::collections::HashMap;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tokio_util::sync::CancellationToken;

use crate::error::AppError;

pub(super) const RECEIPT_FILENAME: &str = ".resource.json";
pub(super) const CACHED_MANIFEST_FILENAME: &str = ".manifest.json";
pub(super) const CACHED_MANIFEST_SIGNATURE_FILENAME: &str = ".manifest.json.minisig";
pub(super) const MAX_MANIFEST_SIGNATURE_BYTES: u64 = 64 * 1024;
pub(super) const RESOURCE_MANIFEST_PUBLIC_KEY: &str =
    "RWTCL/6s9PtqsiP5bUC3y/cLge7uP+IdjoT0yvBdUj56JNkKxok6Z5uQ";
pub(super) const PREVIEWS_DIR: &str = ".previews";
pub(super) const MAX_PREVIEW_BYTES: usize = 5 * 1024 * 1024;
pub(super) const UPDATE_STAGING_DIR: &str = ".update";
pub(super) const PART_SUFFIX: &str = ".part";
pub(super) const PROGRESS_EVENT_NAME: &str = "resource-download-progress";
pub(super) const MIN_PAGE: u16 = 1;
pub(super) const MAX_PAGE: u16 = 604;
pub(super) const MAX_MANIFEST_BYTES: u64 = 1024 * 1024;
pub(super) const MAX_MANIFEST_RESOURCES: usize = 256;
pub(super) const MAX_RESOURCE_FILES: usize = 64;
pub(super) const MAX_RESOURCE_TOTAL_BYTES: u64 = 8 * 1024 * 1024 * 1024;
pub(super) const MAX_ZIP_ENTRIES: usize = 4096;
pub(super) const MAX_ZIP_ENTRY_NAME_BYTES: usize = 1024;
pub(super) const MAX_ZIP_UNCOMPRESSED_BYTES: u64 = 512 * 1024 * 1024;
pub(super) const MAX_ZIP_COMPRESSION_RATIO: u64 = 200;
pub(super) const RESOURCE_REDIRECT_LIMIT: usize = 5;
pub(super) const ALLOWED_REMOTE_HOST_SUFFIXES: &[&str] = &["huggingface.co", "hf.co"];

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

pub(super) fn deserialize_version_u32<'de, D>(deserializer: D) -> Result<u32, D::Error>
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
