use std::sync::Arc;

use tauri::{AppHandle, State};

use crate::error::AppError;
use crate::tajweed::{
    NativeAyahPrefix, NativeFinishResult, NativeModelInfo, NativeRecitedOutcomeInput,
    NativeReferenceUnits, NativeReferenceWord,
    NativeStorageSummary, NativeTajweedManager,
};

#[tauri::command]
pub fn native_tajweed_is_supported(manager: State<'_, Arc<NativeTajweedManager>>) -> bool {
    manager.is_supported()
}

#[tauri::command]
pub fn native_tajweed_is_configured(manager: State<'_, Arc<NativeTajweedManager>>) -> bool {
    manager.is_configured()
}

#[tauri::command]
pub fn native_tajweed_storage(
    manager: State<'_, Arc<NativeTajweedManager>>,
) -> Result<NativeStorageSummary, AppError> {
    manager.storage_summary()
}

#[tauri::command]
pub async fn native_tajweed_prefetch(
    app: AppHandle,
    manager: State<'_, Arc<NativeTajweedManager>>,
) -> Result<(), AppError> {
    let mgr = Arc::clone(&manager);
    tauri::async_runtime::spawn_blocking(move || mgr.prefetch(&app))
        .await
        .map_err(|e| AppError::Validation(e.to_string()))?
}

#[tauri::command]
pub async fn native_tajweed_open_model(
    manager: State<'_, Arc<NativeTajweedManager>>,
) -> Result<NativeModelInfo, AppError> {
    let mgr = Arc::clone(&manager);
    tauri::async_runtime::spawn_blocking(move || mgr.open_model())
        .await
        .map_err(|e| AppError::Validation(e.to_string()))?
}

#[tauri::command]
pub fn native_tajweed_reference_units(
    manager: State<'_, Arc<NativeTajweedManager>>,
    surah: i32,
    ayah: i32,
) -> Result<NativeReferenceUnits, AppError> {
    manager.reference_units(surah, ayah)
}

#[tauri::command]
pub fn native_tajweed_reference_words(
    manager: State<'_, Arc<NativeTajweedManager>>,
    surah: i32,
    ayah: i32,
) -> Result<Vec<NativeReferenceWord>, AppError> {
    manager.reference_words(surah, ayah)
}

#[tauri::command]
pub fn native_tajweed_reference_ayah_prefixes(
    manager: State<'_, Arc<NativeTajweedManager>>,
) -> Result<Vec<NativeAyahPrefix>, AppError> {
    manager.reference_ayah_prefixes()
}

#[tauri::command]
pub fn native_tajweed_close_model(
    manager: State<'_, Arc<NativeTajweedManager>>,
) -> Result<(), AppError> {
    manager.close_model()
}

#[tauri::command]
pub fn native_tajweed_remove_models(
    manager: State<'_, Arc<NativeTajweedManager>>,
) -> Result<(), AppError> {
    manager.remove_models()
}

#[tauri::command]
pub fn native_tajweed_diagnose(
    manager: State<'_, Arc<NativeTajweedManager>>,
) -> Result<String, AppError> {
    manager.diagnose()
}

#[tauri::command]
pub fn native_tajweed_start_session(
    app: AppHandle,
    manager: State<'_, Arc<NativeTajweedManager>>,
    context: Option<String>,
    heads: Option<String>,
) -> Result<(), AppError> {
    manager.start_session(&app, context, heads)
}

#[tauri::command]
pub async fn native_tajweed_finish_session(
    manager: State<'_, Arc<NativeTajweedManager>>,
) -> Result<NativeFinishResult, AppError> {
    let mgr = Arc::clone(&manager);
    tauri::async_runtime::spawn_blocking(move || mgr.finish_session())
        .await
        .map_err(|e| AppError::Validation(e.to_string()))?
}

#[tauri::command]
pub async fn native_tajweed_cancel_session(
    manager: State<'_, Arc<NativeTajweedManager>>,
) -> Result<(), AppError> {
    let mgr = Arc::clone(&manager);
    tauri::async_runtime::spawn_blocking(move || mgr.cancel_session())
        .await
        .map_err(|e| AppError::Validation(e.to_string()))?
}

#[tauri::command]
pub fn native_tajweed_report_recited(
    manager: State<'_, Arc<NativeTajweedManager>>,
    surah: i32,
    ayah_from: i32,
    ayah_to: i32,
    outcome: Option<NativeRecitedOutcomeInput>,
) -> Result<(), AppError> {
    manager.report_recited(surah, ayah_from, ayah_to, outcome)
}
