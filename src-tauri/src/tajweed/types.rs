use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::error::AppError;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeTajweedError {
    pub code: String,
    pub message: String,
    pub fix: Option<String>,
    pub docs: Option<String>,
    pub needs: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeStorageSummary {
    pub has_cached_model: bool,
    pub total_bytes: u64,
    pub model_version: Option<String>,
    pub model_build: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeDownloadProgress {
    pub bytes_done: u64,
    pub bytes_total: u64,
    pub percent: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeModelInfo {
    pub id: String,
    pub version: String,
    pub build: String,
    pub info_json: String,
    pub calibration_json: Option<String>,
    pub calibration_sha256: Option<String>,
    pub has_reference: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeReferenceUnits {
    pub ids: Vec<i32>,
    pub word: Vec<i32>,
    pub n_words: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeAyahPrefix {
    pub surah: i32,
    pub ayah: i32,
    pub ids: Vec<i32>,
    pub word: Vec<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeReferenceUnitFlags {
    pub geminate: bool,
    pub qalqalah_site: bool,
    pub qalqalah: i32,
    pub ghunna: i32,
    pub tafkheem: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeReferenceMadd {
    pub unit: i32,
    pub madd_class: String,
    pub kind: String,
    pub allowed: Vec<i32>,
    pub accepted: Vec<i32>,
    pub canonical: i32,
    pub madd_letter: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeReferenceForm {
    pub start: String,
    pub end: String,
    pub mode: String,
    pub cross_ayah: bool,
    pub wajh: Option<String>,
    pub units: Vec<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeReferenceWord {
    pub index: i32,
    pub offset: i32,
    pub units: Vec<i32>,
    pub flags: Vec<NativeReferenceUnitFlags>,
    pub madd: Vec<NativeReferenceMadd>,
    pub forms: Vec<NativeReferenceForm>,
    pub stoppable_after: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeTokenPayload {
    pub id: i32,
    pub name: String,
    pub first_ms: i32,
    pub peak_ms: i32,
    pub last_ms: i32,
    pub confidence: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeDecodedPayload {
    pub text: String,
    pub settled: i32,
    pub is_final: bool,
    pub tokens: Vec<NativeTokenPayload>,
    pub words: Vec<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeChunkPayload {
    pub index: i32,
    pub start_ms: i32,
    pub end_ms: i32,
    pub first_frame: i32,
    pub speech: bool,
    pub decoded: NativeDecodedPayload,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeHeadPayload {
    pub frames: i32,
    pub classes: i32,
    pub frame_ms: i32,
    pub data_base64: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeFinishResult {
    pub heads: HashMap<String, NativeHeadPayload>,
    pub audio_wav_base64: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeRecitedOutcomeInput {
    pub correct: bool,
    pub mistakes: i32,
    pub rules: Vec<String>,
}


pub trait TasmeeBackend: Send + Sync {
    fn is_supported(&self) -> bool;
    fn is_configured(&self) -> bool;
    fn storage_summary(&self) -> Result<NativeStorageSummary, AppError>;
    fn prefetch(&self, app: &AppHandle) -> Result<(), AppError>;
    fn open_model(&self) -> Result<NativeModelInfo, AppError>;
    fn reference_units(&self, surah: i32, ayah: i32) -> Result<NativeReferenceUnits, AppError>;
    fn reference_words(
        &self,
        surah: i32,
        ayah: i32,
    ) -> Result<Vec<NativeReferenceWord>, AppError>;
    fn reference_ayah_prefixes(&self) -> Result<Vec<NativeAyahPrefix>, AppError>;
    fn close_model(&self) -> Result<(), AppError> {
        Ok(())
    }
    fn remove_models(&self) -> Result<(), AppError>;
    fn diagnose(&self) -> Result<String, AppError>;
    fn start_session(
        &self,
        app: &AppHandle,
        context: Option<String>,
        heads: Option<String>,
    ) -> Result<(), AppError>;
    fn finish_session(&self) -> Result<NativeFinishResult, AppError>;
    fn cancel_session(&self) -> Result<(), AppError>;
    fn report_recited(
        &self,
        surah: i32,
        ayah_from: i32,
        ayah_to: i32,
        outcome: Option<NativeRecitedOutcomeInput>,
    ) -> Result<(), AppError>;
}
