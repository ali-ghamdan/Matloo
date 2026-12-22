#[cfg(any(
    all(target_os = "linux", target_arch = "x86_64"),
    all(target_os = "windows", target_arch = "x86_64")
))]
pub mod ffi;

use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use tauri::AppHandle;
#[cfg(target_os = "android")]
use tauri::Manager;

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
    fn reference_ayah_prefixes(&self) -> Result<Vec<NativeAyahPrefix>, AppError>;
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

pub struct NativeTajweedManager {
    backend: Box<dyn TasmeeBackend>,
}

impl NativeTajweedManager {
    pub fn new(app: &AppHandle, storage_dir: PathBuf) -> Self {
        Self {
            backend: pick_backend(app, storage_dir),
        }
    }

    pub fn is_supported(&self) -> bool {
        self.backend.is_supported()
    }

    pub fn is_configured(&self) -> bool {
        self.backend.is_configured()
    }

    pub fn storage_summary(&self) -> Result<NativeStorageSummary, AppError> {
        self.backend.storage_summary()
    }

    pub fn prefetch(&self, app: &AppHandle) -> Result<(), AppError> {
        self.backend.prefetch(app)
    }

    pub fn open_model(&self) -> Result<NativeModelInfo, AppError> {
        self.backend.open_model()
    }

    pub fn reference_units(&self, surah: i32, ayah: i32) -> Result<NativeReferenceUnits, AppError> {
        self.backend.reference_units(surah, ayah)
    }

    pub fn reference_ayah_prefixes(&self) -> Result<Vec<NativeAyahPrefix>, AppError> {
        self.backend.reference_ayah_prefixes()
    }

    pub fn remove_models(&self) -> Result<(), AppError> {
        self.backend.remove_models()
    }

    pub fn diagnose(&self) -> Result<String, AppError> {
        self.backend.diagnose()
    }

    pub fn start_session(
        &self,
        app: &AppHandle,
        context: Option<String>,
        heads: Option<String>,
    ) -> Result<(), AppError> {
        self.backend.start_session(app, context, heads)
    }

    pub fn finish_session(&self) -> Result<NativeFinishResult, AppError> {
        self.backend.finish_session()
    }

    pub fn cancel_session(&self) -> Result<(), AppError> {
        self.backend.cancel_session()
    }

    pub fn report_recited(
        &self,
        surah: i32,
        ayah_from: i32,
        ayah_to: i32,
        outcome: Option<NativeRecitedOutcomeInput>,
    ) -> Result<(), AppError> {
        self.backend.report_recited(surah, ayah_from, ayah_to, outcome)
    }
}

fn pick_backend(app: &AppHandle, storage_dir: PathBuf) -> Box<dyn TasmeeBackend> {
    #[cfg(target_os = "android")]
    {
        if let Some(state) = app.try_state::<tauri_plugin_tasmee_android::TasmeeAndroid>() {
            return Box::new(android_backend::AndroidBackend::new(
                (*state).clone(),
                storage_dir,
            ));
        }
        return Box::new(stub_backend::UnsupportedBackend);
    }
    #[cfg(all(
        not(target_os = "android"),
        any(
            all(target_os = "linux", target_arch = "x86_64"),
            all(target_os = "windows", target_arch = "x86_64")
        )
    ))]
    {
        let _ = app;
        return Box::new(native_backend::DesktopC::new(storage_dir));
    }
    #[cfg(all(
        not(target_os = "android"),
        not(any(
            all(target_os = "linux", target_arch = "x86_64"),
            all(target_os = "windows", target_arch = "x86_64")
        ))
    ))]
    {
        let _ = (app, storage_dir);
        return Box::new(stub_backend::UnsupportedBackend);
    }
}

fn clean_opt(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
}

fn parse_env_file_credentials(contents: &str) -> (Option<String>, Option<String>, Option<String>) {
    let mut key: Option<String> = None;
    let mut mobile_key: Option<String> = None;
    let mut app_id: Option<String> = None;
    for line in contents.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if let Some((k, v)) = trimmed.split_once('=') {
            let val = v.trim().trim_matches('"').trim_matches('\'').trim().to_string();
            if val.is_empty() {
                continue;
            }
            match k.trim() {
                "QURANLAB_DESKTOP_KEY" => key = Some(val),
                "QURANLAB_KEY" if key.is_none() => key = Some(val),
                "QURANLAB_KEY_MOBILE" if mobile_key.is_none() => mobile_key = Some(val),
                "QURANLAB_APP_ID" if app_id.is_none() => app_id = Some(val),
                _ => {}
            }
        }
    }
    (key, mobile_key, app_id)
}

#[allow(dead_code)] // exercised by unit tests; production uses resolve_credentials_from_ex
fn resolve_credentials_from(
    runtime_desktop_key: Option<&str>,
    runtime_key: Option<&str>,
    runtime_app_id: Option<&str>,
    file_contents: Option<&str>,
    build_desktop_key: Option<&str>,
    build_key: Option<&str>,
    build_app_id: Option<&str>,
) -> Option<(String, String)> {
    resolve_credentials_from_ex(
        runtime_desktop_key,
        runtime_key,
        None,
        runtime_app_id,
        file_contents,
        build_desktop_key,
        build_key,
        None,
        build_app_id,
        false,
    )
}

#[allow(clippy::too_many_arguments)]
fn resolve_credentials_from_ex(
    runtime_desktop_key: Option<&str>,
    runtime_key: Option<&str>,
    runtime_mobile_key: Option<&str>,
    runtime_app_id: Option<&str>,
    file_contents: Option<&str>,
    build_desktop_key: Option<&str>,
    build_key: Option<&str>,
    build_mobile_key: Option<&str>,
    build_app_id: Option<&str>,
    prefer_mobile: bool,
) -> Option<(String, String)> {
    let (file_key, file_mobile_key, file_app_id) = file_contents
        .map(parse_env_file_credentials)
        .unwrap_or((None, None, None));

    // Android: mobile key (runtime, file, build-time) wins; generic/desktop
    // chain is only a fallback. Desktop (`prefer_mobile == false`) ignores
    // mobile keys entirely, keeping its precedence unchanged.
    let mobile_key = if prefer_mobile {
        clean_opt(runtime_mobile_key)
            .or(file_mobile_key)
            .or_else(|| clean_opt(build_mobile_key))
    } else {
        None
    };

    let key = mobile_key
        .or_else(|| clean_opt(runtime_desktop_key))
        .or_else(|| clean_opt(runtime_key))
        .or(file_key)
        .or_else(|| clean_opt(build_desktop_key))
        .or_else(|| clean_opt(build_key))?;

    let app_id = clean_opt(runtime_app_id)
        .or(file_app_id)
        .or_else(|| clean_opt(build_app_id))
        .unwrap_or_else(|| "com.matloo.app".to_string());

    Some((key, app_id))
}

fn resolve_credentials() -> Option<(String, String)> {
    let runtime_desktop_key = std::env::var("QURANLAB_DESKTOP_KEY").ok();
    let runtime_key = std::env::var("QURANLAB_KEY").ok();
    let runtime_mobile_key = std::env::var("QURANLAB_KEY_MOBILE").ok();
    let runtime_app_id = std::env::var("QURANLAB_APP_ID").ok();

    let file_contents = [
        PathBuf::from(".env.quranlab"),
        PathBuf::from("../.env.quranlab"),
    ]
    .into_iter()
    .find_map(|candidate| fs::read_to_string(candidate).ok());

    resolve_credentials_from_ex(
        runtime_desktop_key.as_deref(),
        runtime_key.as_deref(),
        runtime_mobile_key.as_deref(),
        runtime_app_id.as_deref(),
        file_contents.as_deref(),
        option_env!("QURANLAB_DESKTOP_KEY"),
        option_env!("QURANLAB_KEY"),
        option_env!("QURANLAB_KEY_MOBILE"),
        option_env!("QURANLAB_APP_ID"),
        cfg!(target_os = "android"),
    )
}

fn structured_error(
    code: &str,
    message: impl Into<String>,
    fix: Option<String>,
    needs: Option<String>,
) -> AppError {
    let payload = NativeTajweedError {
        code: code.to_string(),
        message: message.into(),
        fix,
        docs: None,
        needs,
    };
    AppError::Validation(serde_json::to_string(&payload).unwrap_or_else(|_| code.to_string()))
}

#[cfg(any(
    all(target_os = "linux", target_arch = "x86_64"),
    all(target_os = "windows", target_arch = "x86_64")
))]
mod native_backend {
    use std::ffi::{CStr, CString};
    use std::fs;
    use std::os::raw::{c_char, c_int, c_longlong, c_void};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex, mpsc};
    use std::thread::JoinHandle;

    use base64::Engine as _;
    use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
    use tauri::Emitter;

    use super::*;

    const DEFAULT_HEADS: &str = "log_probs,inter1_log_probs,timing_log_probs,attr_tafkheem,attr_ghunna,attr_qalqalah,conf";
    const MAX_RECORDING_MINUTES: usize = 20;
    const TARGET_SAMPLE_RATE: u32 = 16_000;
    const RNNOISE_SAMPLE_RATE: u32 = 48_000;

struct SendClient(*mut ffi::TfClient);
unsafe impl Send for SendClient {}

struct SendModel(*mut ffi::TfModel);
unsafe impl Send for SendModel {}

struct SendSession(*mut ffi::TfSession);
unsafe impl Send for SendSession {}

struct SendStream(#[allow(dead_code)] cpal::Stream);
unsafe impl Send for SendStream {}

struct ActiveSessionState {
    session: SendSession,
    sample_rate: u32,
    stop_flag: Arc<AtomicBool>,
    _stream: SendStream,
    worker: Option<JoinHandle<()>>,
    recorded_pcm: Arc<Mutex<Vec<f32>>>,
}

struct InnerState {
    storage_dir: PathBuf,
    client: Option<SendClient>,
    model: Option<SendModel>,
    active_session: Option<ActiveSessionState>,
}

pub struct DesktopC {
    inner: Mutex<InnerState>,
}

impl DesktopC {
    pub fn new(storage_dir: PathBuf) -> Self {
        Self {
            inner: Mutex::new(InnerState {
                storage_dir,
                client: None,
                model: None,
                active_session: None,
            }),
        }
    }
}

impl super::TasmeeBackend for DesktopC {
    fn is_supported(&self) -> bool {
        true
    }

    fn is_configured(&self) -> bool {
        resolve_credentials().is_some()
    }

    fn storage_summary(&self) -> Result<NativeStorageSummary, AppError> {
        let mut guard = self.inner.lock().map_err(|_| AppError::LockPoisoned)?;
        let client = ensure_client(&mut guard)?;
        let raw = unsafe { ffi::tf_client_storage_json(client) };
        if raw.is_null() {
            return Err(last_ffi_error("storage_error"));
        }
        let json_str = unsafe { CStr::from_ptr(raw) }.to_string_lossy().into_owned();
        let parsed: serde_json::Value = serde_json::from_str(&json_str)?;
        let models = parsed
            .get("models")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        let first = models.first();
        let total_bytes: u64 = models
            .iter()
            .filter_map(|m| m.get("bytes").and_then(|b| b.as_u64()))
            .sum();
        Ok(NativeStorageSummary {
            has_cached_model: !models.is_empty(),
            total_bytes,
            model_version: first
                .and_then(|m| m.get("version"))
                .and_then(|v| v.as_str())
                .map(ToOwned::to_owned),
            model_build: first
                .and_then(|m| m.get("build"))
                .and_then(|v| v.as_str())
                .map(ToOwned::to_owned),
        })
    }

    fn prefetch(&self, app: &AppHandle) -> Result<(), AppError> {
        let client_ptr = {
            let mut guard = self.inner.lock().map_err(|_| AppError::LockPoisoned)?;
            ensure_client(&mut guard)? as usize
        };

        struct ProgressCtx {
            app: AppHandle,
        }
        unsafe extern "C" fn on_progress(
            user: *mut c_void,
            bytes_done: c_longlong,
            bytes_total: c_longlong,
        ) {
            if user.is_null() {
                return;
            }
            let ctx = unsafe { &*(user as *const ProgressCtx) };
            let done = bytes_done.max(0) as u64;
            let total = bytes_total.max(0) as u64;
            let percent = done
                .saturating_mul(100)
                .checked_div(total)
                .map_or(0, |v| v.min(100) as u8);
            let _ = ctx.app.emit(
                "tasmee:download-progress",
                NativeDownloadProgress {
                    bytes_done: done,
                    bytes_total: total,
                    percent,
                },
            );
        }

        let ctx = Box::new(ProgressCtx { app: app.clone() });
        let ctx_ptr = Box::into_raw(ctx) as *mut c_void;
        let opts = ffi::TfPrefetchOptions {
            on_progress: Some(on_progress),
            user: ctx_ptr,
            version: std::ptr::null(),
        };
        let rc = unsafe { ffi::tf_client_prefetch(client_ptr as *mut ffi::TfClient, &opts) };
        unsafe {
            drop(Box::from_raw(ctx_ptr as *mut ProgressCtx));
        }
        if rc != 0 {
            return Err(last_ffi_error("download_failed"));
        }
        Ok(())
    }

    fn open_model(&self) -> Result<NativeModelInfo, AppError> {
        let mut guard = self.inner.lock().map_err(|_| AppError::LockPoisoned)?;
        let client = ensure_client(&mut guard)?;
        if guard.model.is_none() {
            let model = unsafe { ffi::tf_client_model(client, std::ptr::null()) };
            if model.is_null() {
                return Err(last_ffi_error("model_open_failed"));
            }
            guard.model = Some(SendModel(model));
        }
        let model = guard.model.as_ref().expect("model present").0;

        let reference = unsafe { ffi::tf_model_reference(model) };
        let has_reference = !reference.is_null();
        if has_reference && unsafe { ffi::tf_reference_is_downloaded(reference) } == 0 {
            let rc = unsafe { ffi::tf_reference_fetch(reference) };
            if rc != 0 {
                return Err(last_ffi_error("reference_fetch_failed"));
            }
        }

        let id = cstr_to_string(unsafe { ffi::tf_model_id(model) });
        let version = cstr_to_string(unsafe { ffi::tf_model_version(model) });
        let build = cstr_to_string(unsafe { ffi::tf_model_build(model) });
        let info_json = cstr_to_string(unsafe { ffi::tf_model_info_json(model) });

        let mut cal = ffi::TfCalibration {
            json: std::ptr::null(),
            size: 0,
            format: std::ptr::null(),
            sha256: std::ptr::null(),
        };
        let has_cal = unsafe { ffi::tf_model_calibration(model, &mut cal) } == 1;
        let calibration_json = if has_cal && !cal.json.is_null() {
            Some(cstr_to_string(cal.json))
        } else {
            None
        };
        let calibration_sha256 = if has_cal && !cal.sha256.is_null() {
            Some(cstr_to_string(cal.sha256))
        } else {
            None
        };

        Ok(NativeModelInfo {
            id,
            version,
            build,
            info_json,
            calibration_json,
            calibration_sha256,
            has_reference,
        })
    }

    fn reference_units(&self, surah: i32, ayah: i32) -> Result<NativeReferenceUnits, AppError> {
        let guard = self.inner.lock().map_err(|_| AppError::LockPoisoned)?;
        let model = guard
            .model
            .as_ref()
            .ok_or_else(|| structured_error("model_missing", "النموذج غير مفتوح", None, None))?
            .0;
        let reference = unsafe { ffi::tf_model_reference(model) };
        if reference.is_null() {
            return Err(structured_error(
                "reference_missing",
                "بيانات المرجع غير متوفرة",
                None,
                None,
            ));
        }
        let mut out = ffi::TfUnits {
            n: 0,
            ids: std::ptr::null(),
            word: std::ptr::null(),
            n_words: 0,
        };
        let rc = unsafe { ffi::tf_reference_units(reference, surah, ayah, &mut out) };
        if rc != 0 {
            return Err(last_ffi_error("reference_units_failed"));
        }
        let len = out.n.max(0) as usize;
        let ids = if len > 0 && !out.ids.is_null() {
            unsafe { std::slice::from_raw_parts(out.ids, len) }.to_vec()
        } else {
            Vec::new()
        };
        let word = if len > 0 && !out.word.is_null() {
            unsafe { std::slice::from_raw_parts(out.word, len) }.to_vec()
        } else {
            Vec::new()
        };
        Ok(NativeReferenceUnits {
            ids,
            word,
            n_words: out.n_words,
        })
    }

    fn reference_ayah_prefixes(&self) -> Result<Vec<NativeAyahPrefix>, AppError> {
        let guard = self.inner.lock().map_err(|_| AppError::LockPoisoned)?;
        let model = guard
            .model
            .as_ref()
            .ok_or_else(|| structured_error("model_missing", "النموذج غير مفتوح", None, None))?
            .0;
        let reference = unsafe { ffi::tf_model_reference(model) };
        if reference.is_null() {
            return Err(structured_error(
                "reference_missing",
                "بيانات المرجع غير متوفرة",
                None,
                None,
            ));
        }

        let mut prefixes = Vec::with_capacity(6236);
        for surah in 1..=114i32 {
            for ayah in 1..=300i32 {
                let mut out = ffi::TfUnits {
                    n: 0,
                    ids: std::ptr::null(),
                    word: std::ptr::null(),
                    n_words: 0,
                };
                let rc = unsafe { ffi::tf_reference_units(reference, surah, ayah, &mut out) };
                if rc != 0 {
                    break;
                }
                let len = out.n.max(0) as usize;
                if len == 0 || out.ids.is_null() || out.word.is_null() {
                    break;
                }
                let ids_slice =
                    unsafe { std::slice::from_raw_parts(out.ids, len) };
                let word_slice =
                    unsafe { std::slice::from_raw_parts(out.word, len) };
                let mut ids: Vec<i32> = Vec::new();
                let mut word: Vec<i32> = Vec::new();
                for i in 0..len {
                    if word_slice[i] < 4 {
                        ids.push(ids_slice[i]);
                        word.push(word_slice[i]);
                    }
                }
                prefixes.push(NativeAyahPrefix {
                    surah,
                    ayah,
                    ids,
                    word,
                });
            }
        }
        Ok(prefixes)
    }

    fn remove_models(&self) -> Result<(), AppError> {
        let mut guard = self.inner.lock().map_err(|_| AppError::LockPoisoned)?;
        if let Some(m) = guard.model.take() {
            unsafe { ffi::tf_model_close(m.0) };
        }
        let client = ensure_client(&mut guard)?;
        let rc = unsafe { ffi::tf_client_remove_models(client) };
        if rc != 0 {
            return Err(last_ffi_error("remove_models_failed"));
        }
        Ok(())
    }

    fn diagnose(&self) -> Result<String, AppError> {
        let mut guard = self.inner.lock().map_err(|_| AppError::LockPoisoned)?;
        let client = ensure_client(&mut guard)?;
        let raw = unsafe { ffi::tf_client_diagnose_json(client) };
        if raw.is_null() {
            return Err(last_ffi_error("diagnose_failed"));
        }
        Ok(cstr_to_string(raw))
    }

    fn start_session(
        &self,
        app: &AppHandle,
        context: Option<String>,
        heads: Option<String>,
    ) -> Result<(), AppError> {
        let mut guard = self.inner.lock().map_err(|_| AppError::LockPoisoned)?;
        if guard.active_session.is_some() {
            return Err(structured_error(
                "session_open",
                "توجد جلسة تسميع مفتوحة بالفعل",
                None,
                None,
            ));
        }
        let model = guard
            .model
            .as_ref()
            .ok_or_else(|| structured_error("model_missing", "النموذج غير مفتوح", None, None))?
            .0;

        let host = cpal::default_host();
        let device = host.default_input_device().ok_or_else(|| {
            structured_error(
                "microphone_unavailable",
                "لم يتم العثور على ميكروفون متصل",
                Some("تأكد من توصيل الميكروفون ثم أعد المحاولة.".to_string()),
                None,
            )
        })?;
        let supported = device.default_input_config().map_err(|e| {
            structured_error(
                "microphone_unavailable",
                format!("تعذر تهيئة الميكروفون: {e}"),
                None,
                None,
            )
        })?;
        let sample_rate = supported.sample_rate().0.clamp(8000, 48000);
        let channels = supported.channels() as usize;

        struct ChunkUser {
            app: AppHandle,
        }
        unsafe extern "C" fn on_chunk(user: *mut c_void, chunk: *const ffi::TfChunk) {
            if user.is_null() || chunk.is_null() {
                return;
            }
            let ctx = unsafe { &*(user as *const ChunkUser) };
            let c = unsafe { &*chunk };
            let decoded = if c.decoded.is_null() {
                NativeDecodedPayload {
                    text: String::new(),
                    settled: 0,
                    is_final: false,
                    tokens: Vec::new(),
                    words: Vec::new(),
                }
            } else {
                let d = unsafe { &*c.decoded };
                let n_tokens = d.n_tokens.max(0) as usize;
                let mut tokens = Vec::with_capacity(n_tokens);
                if n_tokens > 0 && !d.tokens.is_null() {
                    let slice = unsafe { std::slice::from_raw_parts(d.tokens, n_tokens) };
                    for t in slice {
                        tokens.push(NativeTokenPayload {
                            id: t.id,
                            name: cstr_to_string(t.name),
                            first_ms: t.first_ms,
                            peak_ms: t.peak_ms,
                            last_ms: t.last_ms,
                            confidence: if t.confidence.is_nan() { 1.0 } else { t.confidence },
                        });
                    }
                }
                NativeDecodedPayload {
                    text: cstr_to_string(d.text),
                    settled: d.settled,
                    is_final: d.is_final != 0,
                    tokens,
                    words: Vec::new(),
                }
            };
            let _ = ctx.app.emit(
                "tasmee:chunk",
                NativeChunkPayload {
                    index: c.index,
                    start_ms: c.start_ms,
                    end_ms: c.end_ms,
                    first_frame: c.first_frame,
                    speech: c.speech != 0,
                    decoded,
                },
            );
        }

        let c_ctx = context
            .as_deref()
            .filter(|s| !s.is_empty())
            .and_then(|s| CString::new(s).ok());
        let c_heads = CString::new(heads.as_deref().unwrap_or(DEFAULT_HEADS))
            .map_err(|e| AppError::Validation(e.to_string()))?;

        let user_ptr = Box::into_raw(Box::new(ChunkUser { app: app.clone() })) as *mut c_void;
        let opts = ffi::TfSessionOptions {
            context: c_ctx.as_ref().map_or(std::ptr::null(), |s| s.as_ptr()),
            sample_rate: TARGET_SAMPLE_RATE as c_int,
            heads: c_heads.as_ptr(),
            backend: std::ptr::null(),
            top_k: 0,
            end_on_silence_ms: 0,
            pace: 0,
            on_chunk: Some(on_chunk),
            on_event: None,
            user: user_ptr,
            input_route: std::ptr::null(),
        };

        let session = unsafe { ffi::tf_session_create(model, &opts) };
        if session.is_null() {
            unsafe {
                drop(Box::from_raw(user_ptr as *mut ChunkUser));
            }
            return Err(last_ffi_error("session_create_failed"));
        }

        let (tx, rx) = mpsc::channel::<Vec<f32>>();
        let stop_flag = Arc::new(AtomicBool::new(false));
        let stop_clone = Arc::clone(&stop_flag);
        let recorded_pcm = Arc::new(Mutex::new(Vec::<f32>::new()));
        let recorded_clone = Arc::clone(&recorded_pcm);
        let max_samples = TARGET_SAMPLE_RATE as usize * 60 * MAX_RECORDING_MINUTES;

        let config: cpal::StreamConfig = supported.into();
        let stream = device
            .build_input_stream(
                &config,
                move |data: &[f32], _| {
                    if stop_clone.load(Ordering::Relaxed) {
                        return;
                    }
                    let mut mono = Vec::with_capacity(data.len() / channels.max(1));
                    for frame in data.chunks(channels.max(1)) {
                        let sum: f32 = frame.iter().copied().sum();
                        mono.push(sum / frame.len() as f32);
                    }
                    let _ = tx.send(mono);
                },
                |_| {},
                None,
            )
            .map_err(|e| {
                unsafe {
                    ffi::tf_session_destroy(session);
                    drop(Box::from_raw(user_ptr as *mut ChunkUser));
                }
                structured_error(
                    "microphone_unavailable",
                    format!("تعذر بدء التقاط الصوت: {e}"),
                    None,
                    None,
                )
            })?;

        if let Err(e) = stream.play() {
            unsafe {
                ffi::tf_session_destroy(session);
                drop(Box::from_raw(user_ptr as *mut ChunkUser));
            }
            return Err(structured_error(
                "microphone_unavailable",
                format!("تعذر تشغيل الميكروفون: {e}"),
                None,
                None,
            ));
        }

        let session_addr = session as usize;
        let worker = std::thread::spawn(move || {
            let sess_ptr = session_addr as *mut ffi::TfSession;
            let mut dc_blocker = DcBlocker::new();
            let mut rnnoise = RnnoiseProcessor::new();
            while let Ok(mut buf) = rx.recv() {
                if buf.is_empty() {
                    continue;
                }
                dc_blocker.process(&mut buf);
                let audio_48k = resample_sinc(&buf, sample_rate, RNNOISE_SAMPLE_RATE);
                let denoised_48k = rnnoise.process(&audio_48k);
                if denoised_48k.is_empty() {
                    continue;
                }
                let resampled = resample_sinc(&denoised_48k, RNNOISE_SAMPLE_RATE, TARGET_SAMPLE_RATE);
                if resampled.is_empty() {
                    continue;
                }
                if let Ok(mut rec) = recorded_clone.lock()
                    && rec.len() < max_samples
                {
                    let remaining = max_samples - rec.len();
                    let take = resampled.len().min(remaining);
                    rec.extend_from_slice(&resampled[..take]);
                }
                unsafe {
                    let _ = ffi::tf_session_push(sess_ptr, resampled.as_ptr(), resampled.len() as c_int);
                }
            }
            let tail_48k = rnnoise.flush();
            let tail_16k = resample_sinc(&tail_48k, RNNOISE_SAMPLE_RATE, TARGET_SAMPLE_RATE);
            if !tail_16k.is_empty() {
                if let Ok(mut rec) = recorded_clone.lock()
                    && rec.len() < max_samples
                {
                    let remaining = max_samples - rec.len();
                    let take = tail_16k.len().min(remaining);
                    rec.extend_from_slice(&tail_16k[..take]);
                }
                unsafe {
                    let _ = ffi::tf_session_push(sess_ptr, tail_16k.as_ptr(), tail_16k.len() as c_int);
                }
            }
        });

        guard.active_session = Some(ActiveSessionState {
            session: SendSession(session),
            sample_rate: TARGET_SAMPLE_RATE,
            stop_flag,
            _stream: SendStream(stream),
            worker: Some(worker),
            recorded_pcm,
        });
        Ok(())
    }

    fn finish_session(&self) -> Result<NativeFinishResult, AppError> {
        let mut active = {
            let mut guard = self.inner.lock().map_err(|_| AppError::LockPoisoned)?;
            guard.active_session.take().ok_or_else(|| {
                structured_error("session_closed", "لا توجد جلسة نشطة", None, None)
            })?
        };

        active.stop_flag.store(true, Ordering::Relaxed);
        drop(active._stream);
        if let Some(worker) = active.worker.take() {
            let _ = worker.join();
        }

        let sess = active.session.0;
        let rc = unsafe { ffi::tf_session_finish(sess) };
        if rc < 0 {
            unsafe { ffi::tf_session_destroy(sess) };
            return Err(last_ffi_error("session_finish_failed"));
        }

        let heads_ptr = unsafe { ffi::tf_session_heads(sess) };
        let mut heads = HashMap::new();
        if !heads_ptr.is_null() {
            let count = unsafe { ffi::tf_heads_count(heads_ptr) };
            for i in 0..count {
                let name_ptr = unsafe { ffi::tf_heads_name(heads_ptr, i) };
                if name_ptr.is_null() {
                    continue;
                }
                let name = cstr_to_string(name_ptr);
                let mut head = ffi::TfHead {
                    name: std::ptr::null(),
                    kind: std::ptr::null(),
                    frame_ms: 0,
                    frames: 0,
                    classes: 0,
                    values: std::ptr::null(),
                    class_names: std::ptr::null(),
                };
                if unsafe { ffi::tf_heads_get(heads_ptr, name_ptr, &mut head) } == 0
                    && !head.values.is_null()
                    && head.frames > 0
                    && head.classes > 0
                {
                    let len = (head.frames as usize) * (head.classes as usize);
                    let floats = unsafe { std::slice::from_raw_parts(head.values, len) };
                    let mut bytes = Vec::with_capacity(len * 4);
                    for f in floats {
                        bytes.extend_from_slice(&f.to_le_bytes());
                    }
                    heads.insert(
                        name,
                        NativeHeadPayload {
                            frames: head.frames,
                            classes: head.classes,
                            frame_ms: head.frame_ms,
                            data_base64: base64::engine::general_purpose::STANDARD.encode(bytes),
                        },
                    );
                }
            }
        }

        unsafe { ffi::tf_session_destroy(sess) };

        let audio_wav_base64 = active
            .recorded_pcm
            .lock()
            .ok()
            .filter(|pcm| !pcm.is_empty())
            .map(|pcm| {
                let wav = encode_pcm_wav(&pcm, active.sample_rate);
                base64::engine::general_purpose::STANDARD.encode(wav)
            });

        Ok(NativeFinishResult {
            heads,
            audio_wav_base64,
        })
    }

    fn cancel_session(&self) -> Result<(), AppError> {
        let active = {
            let mut guard = self.inner.lock().map_err(|_| AppError::LockPoisoned)?;
            guard.active_session.take()
        };
        if let Some(mut act) = active {
            act.stop_flag.store(true, Ordering::Relaxed);
            drop(act._stream);
            if let Some(worker) = act.worker.take() {
                let _ = worker.join();
            }
            unsafe {
                let _ = ffi::tf_session_cancel(act.session.0);
                ffi::tf_session_destroy(act.session.0);
            }
        }
        Ok(())
    }

    fn report_recited(
        &self,
        surah: i32,
        ayah_from: i32,
        ayah_to: i32,
        outcome: Option<NativeRecitedOutcomeInput>,
    ) -> Result<(), AppError> {
        let guard = self.inner.lock().map_err(|_| AppError::LockPoisoned)?;
        let Some(ref active) = guard.active_session else {
            return Ok(());
        };
        let sess = active.session.0;
        if let Some(out) = outcome {
            let c_rules: Vec<CString> = out
                .rules
                .iter()
                .filter_map(|r| CString::new(r.as_str()).ok())
                .collect();
            let rule_ptrs: Vec<*const c_char> = c_rules.iter().map(|s| s.as_ptr()).collect();
            let tf_out = ffi::TfRecitedOutcome {
                correct: if out.correct { 1 } else { 0 },
                mistakes: out.mistakes,
                rules: if rule_ptrs.is_empty() {
                    std::ptr::null()
                } else {
                    rule_ptrs.as_ptr()
                },
                n_rules: rule_ptrs.len() as c_int,
            };
            unsafe {
                let _ = ffi::tf_session_report_recited_outcome(
                    sess,
                    surah,
                    ayah_from,
                    ayah_to,
                    &tf_out,
                    std::ptr::null(),
                    0,
                );
            }
        }
        Ok(())
    }
}

impl Drop for DesktopC {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.inner.lock() {
            if let Some(mut active) = guard.active_session.take() {
                active.stop_flag.store(true, Ordering::Relaxed);
                if let Some(worker) = active.worker.take() {
                    let _ = worker.join();
                }
                unsafe {
                    let _ = ffi::tf_session_cancel(active.session.0);
                    ffi::tf_session_destroy(active.session.0);
                }
            }
            if let Some(model) = guard.model.take() {
                unsafe { ffi::tf_model_close(model.0) };
            }
            if let Some(client) = guard.client.take() {
                unsafe { ffi::tf_client_destroy(client.0) };
            }
        }
    }
}

fn ensure_client(guard: &mut InnerState) -> Result<*mut ffi::TfClient, AppError> {
    if let Some(ref c) = guard.client {
        return Ok(c.0);
    }
    let (key, app_id) = resolve_credentials().ok_or_else(|| {
        structured_error(
            "invalid_key",
            "مفتاح Quran Lab غير مُعدّ",
            Some("أضف QURANLAB_KEY في ملف .env.quranlab.".to_string()),
            None,
        )
    })?;
    fs::create_dir_all(&guard.storage_dir)?;

    let c_key = CString::new(key).map_err(|e| AppError::Validation(e.to_string()))?;
    let c_app_id = CString::new(app_id).map_err(|e| AppError::Validation(e.to_string()))?;
    let c_version =
        CString::new(env!("CARGO_PKG_VERSION")).map_err(|e| AppError::Validation(e.to_string()))?;
    let c_storage = CString::new(guard.storage_dir.to_string_lossy().as_ref())
        .map_err(|e| AppError::Validation(e.to_string()))?;
    let c_lang = CString::new("ar").map_err(|e| AppError::Validation(e.to_string()))?;

    let opts = ffi::TfClientOptions {
        key: c_key.as_ptr(),
        app_id: c_app_id.as_ptr(),
        app_version: c_version.as_ptr(),
        storage: c_storage.as_ptr(),
        language: c_lang.as_ptr(),
        on_consent: None,
        debug: 0,
        on_log: None,
        user: std::ptr::null_mut(),
    };
    let client = unsafe { ffi::tf_client_create(&opts) };
    if client.is_null() {
        return Err(last_ffi_error("client_create_failed"));
    }
    guard.client = Some(SendClient(client));
    Ok(client)
}

fn cstr_to_string(ptr: *const c_char) -> String {
    if ptr.is_null() {
        return String::new();
    }
    unsafe { CStr::from_ptr(ptr) }.to_string_lossy().into_owned()
}

fn last_ffi_error(fallback_code: &str) -> AppError {
    let code_num = unsafe { ffi::tf_last_error_code() };
    let code_name = cstr_to_string(unsafe { ffi::tf_error_name(code_num) });
    let message = cstr_to_string(unsafe { ffi::tf_last_error() });
    let fix = cstr_to_string(unsafe { ffi::tf_last_error_fix() });
    let docs = cstr_to_string(unsafe { ffi::tf_error_docs(code_num) });
    let mut cause = ffi::TfErrorCause {
        stage: std::ptr::null(),
        reason: std::ptr::null(),
        error_name: std::ptr::null(),
        error_code: std::ptr::null(),
        needs: std::ptr::null(),
        http_status: 0,
    };
    let has_cause = unsafe { ffi::tf_last_error_cause(&mut cause) } == 1;
    let needs = if has_cause && !cause.needs.is_null() {
        Some(cstr_to_string(cause.needs))
    } else {
        None
    };

    let payload = NativeTajweedError {
        code: if code_name.is_empty() || code_name == "ok" {
            fallback_code.to_string()
        } else {
            code_name
        },
        message: if message.is_empty() {
            "حدث خطأ في محرك التسميع المحلي".to_string()
        } else {
            message
        },
        fix: if fix.is_empty() { None } else { Some(fix) },
        docs: if docs.is_empty() { None } else { Some(docs) },
        needs,
    };
    AppError::Validation(
        serde_json::to_string(&payload).unwrap_or_else(|_| fallback_code.to_string()),
    )
}

struct DcBlocker {
    prev_x: f32,
    prev_y: f32,
}

impl DcBlocker {
    fn new() -> Self {
        Self {
            prev_x: 0.0,
            prev_y: 0.0,
        }
    }

    fn process(&mut self, samples: &mut [f32]) {
        for s in samples.iter_mut() {
            let y = *s - self.prev_x + 0.995 * self.prev_y;
            self.prev_x = *s;
            self.prev_y = y;
            *s = y;
        }
    }
}

struct RnnoiseProcessor {
    state: Box<nnnoiseless::DenoiseState<'static>>,
    pending: Vec<f32>,
    primed: bool,
}

impl RnnoiseProcessor {
    fn new() -> Self {
        Self {
            state: nnnoiseless::DenoiseState::new(),
            pending: Vec::with_capacity(nnnoiseless::DenoiseState::FRAME_SIZE * 2),
            primed: false,
        }
    }

    fn process(&mut self, samples_48k: &[f32]) -> Vec<f32> {
        const FRAME_SIZE: usize = nnnoiseless::DenoiseState::FRAME_SIZE;
        self.pending.extend_from_slice(samples_48k);
        let mut output = Vec::new();
        while self.pending.len() >= FRAME_SIZE {
            let mut in_frame = [0.0_f32; FRAME_SIZE];
            for (dst, src) in in_frame.iter_mut().zip(self.pending.iter()) {
                *dst = (src * 32_767.0).clamp(-32_768.0, 32_767.0);
            }
            self.pending.drain(..FRAME_SIZE);
            let mut out_frame = [0.0_f32; FRAME_SIZE];
            self.state.process_frame(&mut out_frame, &in_frame);
            if !self.primed {
                self.primed = true;
                continue;
            }
            output.extend(
                out_frame
                    .iter()
                    .map(|s| (s / 32_767.0).clamp(-1.0, 1.0)),
            );
        }
        output
    }

    fn flush(&mut self) -> Vec<f32> {
        const FRAME_SIZE: usize = nnnoiseless::DenoiseState::FRAME_SIZE;
        if self.pending.is_empty() {
            return Vec::new();
        }
        let rem = self.pending.len().min(FRAME_SIZE);
        let mut in_frame = [0.0_f32; FRAME_SIZE];
        for (dst, src) in in_frame.iter_mut().zip(self.pending.iter()) {
            *dst = (src * 32_767.0).clamp(-32_768.0, 32_767.0);
        }
        self.pending.clear();
        let mut out_frame = [0.0_f32; FRAME_SIZE];
        self.state.process_frame(&mut out_frame, &in_frame);
        out_frame[..rem]
            .iter()
            .map(|s| (s / 32_767.0).clamp(-1.0, 1.0))
            .collect()
    }
}

fn resample_linear_to_16k(input: &[f32], source_sample_rate: u32) -> Vec<f32> {
    resample_sinc(input, source_sample_rate, TARGET_SAMPLE_RATE)
}

fn resample_sinc(
    input: &[f32],
    source_sample_rate: u32,
    target_sample_rate: u32,
) -> Vec<f32> {
    if input.is_empty() || source_sample_rate == 0 || target_sample_rate == 0 {
        return Vec::new();
    }
    if source_sample_rate == target_sample_rate {
        return input.to_vec();
    }

    const SINC_HALF_TAPS: isize = 16;
    let ratio = source_sample_rate as f64 / target_sample_rate as f64;
    let cutoff = (0.92 * target_sample_rate as f64 / source_sample_rate as f64).min(1.0);
    let output_len = ((input.len() as f64) / ratio).round().max(1.0) as usize;
    let last_idx = (input.len() - 1) as isize;
    let mut out = Vec::with_capacity(output_len);

    let sinc = |x: f64| -> f64 {
        if x.abs() < 1e-12 {
            1.0
        } else {
            (std::f64::consts::PI * x).sin() / (std::f64::consts::PI * x)
        }
    };
    let hann_window = |t: f64| -> f64 {
        if t.abs() >= 1.0 {
            0.0
        } else {
            0.5 * (1.0 + (std::f64::consts::PI * t).cos())
        }
    };

    for i in 0..output_len {
        let center = (i as f64) * ratio;
        let center_idx = center.floor() as isize;
        let mut weighted_sum = 0.0_f64;
        let mut weight_total = 0.0_f64;
        for m in (center_idx - SINC_HALF_TAPS)..=(center_idx + SINC_HALF_TAPS) {
            let clamped = m.clamp(0, last_idx);
            let d = m as f64 - center;
            let w = sinc(cutoff * d) * hann_window(d / SINC_HALF_TAPS as f64);
            weighted_sum += input[clamped as usize] as f64 * w;
            weight_total += w;
        }
        let value = if weight_total.abs() < 1e-12 {
            0.0
        } else {
            weighted_sum / weight_total
        };
        out.push(value as f32);
    }

    out
}

fn encode_pcm_wav(samples: &[f32], sample_rate: u32) -> Vec<u8> {
    let data_bytes = (samples.len() * 2) as u32;
    let mut out = Vec::with_capacity(44 + data_bytes as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data_bytes).to_le_bytes());
    out.extend_from_slice(b"WAVE");
    out.extend_from_slice(b"fmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes()); // PCM
    out.extend_from_slice(&1u16.to_le_bytes()); // mono
    out.extend_from_slice(&sample_rate.to_le_bytes());
    out.extend_from_slice(&(sample_rate * 2).to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_bytes.to_le_bytes());
    for &s in samples {
        let clamped = s.clamp(-1.0, 1.0);
        let i16_val = (clamped * i16::MAX as f32) as i16;
        out.extend_from_slice(&i16_val.to_le_bytes());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn falls_back_to_build_time_credentials() {
        let resolved = resolve_credentials_from(
            None,
            None,
            None,
            None,
            None,
            Some("qlk_build_key"),
            Some("com.matloo.custom"),
        );
        assert_eq!(
            resolved,
            Some(("qlk_build_key".to_string(), "com.matloo.custom".to_string()))
        );
    }

    #[test]
    fn prefers_runtime_over_file_and_build_time() {
        let env_file = "QURANLAB_KEY=qlk_file_key\nQURANLAB_APP_ID=com.matloo.file\n";
        let resolved = resolve_credentials_from(
            None,
            Some("qlk_runtime_key"),
            None,
            Some(env_file),
            Some("qlk_build_desktop"),
            Some("qlk_build_key"),
            Some("com.matloo.build"),
        );
        assert_eq!(
            resolved,
            Some(("qlk_runtime_key".to_string(), "com.matloo.file".to_string()))
        );
    }

    #[test]
    fn prefers_desktop_key_and_defaults_app_id() {
        let resolved = resolve_credentials_from(
            None,
            None,
            None,
            Some("QURANLAB_KEY=qlk_file_key\nQURANLAB_DESKTOP_KEY=qlk_file_desktop\n"),
            Some("qlk_build_desktop"),
            None,
            None,
        );
        assert_eq!(
            resolved,
            Some(("qlk_file_desktop".to_string(), "com.matloo.app".to_string()))
        );
    }

    #[test]
    fn returns_none_when_no_key_present() {
        assert_eq!(resolve_credentials_from(None, None, None, None, None, None, None), None);
    }

    #[test]
    fn android_prefers_runtime_mobile_over_all() {
        let resolved = resolve_credentials_from_ex(
            Some("qlk_runtime_desktop"),
            Some("qlk_runtime"),
            Some("qlk_runtime_mobile"),
            None,
            Some("QURANLAB_KEY=qlk_file\nQURANLAB_KEY_MOBILE=qlk_file_mobile\n"),
            Some("qlk_build_desktop"),
            Some("qlk_build"),
            Some("qlk_build_mobile"),
            None,
            true,
        );
        assert_eq!(resolved.map(|(k, _)| k), Some("qlk_runtime_mobile".to_string()));
    }

    #[test]
    fn android_prefers_file_mobile_over_build_and_generic() {
        let resolved = resolve_credentials_from_ex(
            Some("qlk_runtime_desktop"),
            Some("qlk_runtime"),
            None,
            None,
            Some("QURANLAB_KEY=qlk_file\nQURANLAB_KEY_MOBILE=qlk_file_mobile\n"),
            Some("qlk_build_desktop"),
            Some("qlk_build"),
            Some("qlk_build_mobile"),
            None,
            true,
        );
        assert_eq!(resolved.map(|(k, _)| k), Some("qlk_file_mobile".to_string()));
    }

    #[test]
    fn android_prefers_build_mobile_over_runtime_generic() {
        let resolved = resolve_credentials_from_ex(
            Some("qlk_runtime_desktop"),
            Some("qlk_runtime"),
            None,
            None,
            Some("QURANLAB_KEY=qlk_file\n"),
            None,
            None,
            Some("qlk_build_mobile"),
            None,
            true,
        );
        assert_eq!(resolved.map(|(k, _)| k), Some("qlk_build_mobile".to_string()));
    }

    #[test]
    fn android_falls_back_to_generic_when_no_mobile_key() {
        let resolved = resolve_credentials_from_ex(
            None,
            Some("qlk_runtime"),
            None,
            None,
            Some("QURANLAB_KEY=qlk_file\n"),
            Some("qlk_build_desktop"),
            Some("qlk_build"),
            None,
            None,
            true,
        );
        assert_eq!(resolved.map(|(k, _)| k), Some("qlk_runtime".to_string()));
    }

    #[test]
    fn desktop_ignores_mobile_key() {
        // prefer_mobile=false: mobile sources never consulted, even when present.
        let resolved = resolve_credentials_from_ex(
            None,
            None,
            Some("qlk_runtime_mobile"),
            None,
            Some("QURANLAB_KEY=qlk_file\nQURANLAB_KEY_MOBILE=qlk_file_mobile\n"),
            None,
            None,
            Some("qlk_build_mobile"),
            None,
            false,
        );
        assert_eq!(resolved.map(|(k, _)| k), Some("qlk_file".to_string()));
        // And mobile-only sources resolve to nothing on desktop.
        let resolved = resolve_credentials_from_ex(
            None,
            None,
            Some("qlk_runtime_mobile"),
            None,
            Some("QURANLAB_KEY_MOBILE=qlk_file_mobile\n"),
            None,
            None,
            Some("qlk_build_mobile"),
            None,
            false,
        );
        assert_eq!(resolved, None);
    }

    #[test]
    fn parse_env_file_captures_mobile_key_separately() {
        let (key, mobile, app_id) = parse_env_file_credentials(
            "QURANLAB_KEY=qlk_file\nQURANLAB_KEY_MOBILE=qlk_file_mobile\nQURANLAB_APP_ID=com.matloo.file\n",
        );
        assert_eq!(key.as_deref(), Some("qlk_file"));
        assert_eq!(mobile.as_deref(), Some("qlk_file_mobile"));
        assert_eq!(app_id.as_deref(), Some("com.matloo.file"));
    }

    #[test]
    fn resample_16k_is_identity() {
        let input = vec![0.1_f32, -0.2, 0.3, -0.4];
        assert_eq!(resample_linear_to_16k(&input, 16_000), input);
    }

    #[test]
    fn resample_48k_to_16k_reduces_by_three() {
        let input: Vec<f32> = (0..480).map(|i| (i as f32) / 480.0).collect();
        let out = resample_linear_to_16k(&input, 48_000);
        assert_eq!(out.len(), 160);
        assert!((out[0] - 0.0).abs() < 2e-3);
        assert!((out[80] - 0.5).abs() < 1e-3);
    }

    #[test]
    fn resample_attenuates_high_frequency_aliasing() {
        let input: Vec<f32> = (0..4800)
            .map(|i| {
                (2.0 * std::f64::consts::PI * 18_000.0 * i as f64 / 48_000.0).sin() as f32
            })
            .collect();
        let out = resample_linear_to_16k(&input, 48_000);
        assert!(!out.is_empty());
        let rms = (out.iter().map(|s| (*s as f64) * (*s as f64)).sum::<f64>()
            / out.len() as f64)
            .sqrt();
        assert!(rms < 0.15, "18 kHz sine RMS after resampling was {rms}");
    }

    #[test]
    fn resample_empty_returns_empty() {
        assert!(resample_linear_to_16k(&[], 44_100).is_empty());
        assert!(resample_linear_to_16k(&[0.5], 0).is_empty());
    }

    #[test]
    fn resample_sinc_round_trips_44100_via_48k_to_16k() {
        assert_eq!(resample_sinc(&[0.1, -0.2], 48_000, 48_000), vec![0.1, -0.2]);
        assert!(resample_sinc(&[], 44_100, 48_000).is_empty());
        assert!(resample_sinc(&[0.5], 0, 48_000).is_empty());
        assert!(resample_sinc(&[0.5], 44_100, 0).is_empty());

        let input: Vec<f32> = (0..4410).map(|i| (i as f32) / 4410.0 - 0.5).collect();
        let at_48k = resample_sinc(&input, 44_100, RNNOISE_SAMPLE_RATE);
        assert!(!at_48k.is_empty());
        assert!(at_48k.iter().all(|s| s.is_finite()));

        let back = resample_sinc(&at_48k, RNNOISE_SAMPLE_RATE, TARGET_SAMPLE_RATE);
        assert!(!back.is_empty());
        assert!(back.iter().all(|s| s.is_finite()));
    }

    #[test]
    fn rnnoise_processor_multi_frame_and_flush() {
        let mut processor = RnnoiseProcessor::new();
        let frame_size = nnnoiseless::DenoiseState::FRAME_SIZE;
        let input: Vec<f32> = (0..frame_size * 3 + 40)
            .map(|i| ((i as f32) * 0.01).sin() * 0.5)
            .collect();

        let mut out = processor.process(&input);
        out.extend_from_slice(&processor.flush());

        assert_eq!(out.len(), input.len() - frame_size);
        assert!(
            out.iter()
                .all(|s| s.is_finite() && (-1.0..=1.0).contains(s))
        );
        assert!(processor.flush().is_empty());
    }
}
}

#[cfg(not(any(
    all(target_os = "linux", target_arch = "x86_64"),
    all(target_os = "windows", target_arch = "x86_64")
)))]
mod stub_backend {
    use super::*;

    pub struct UnsupportedBackend;

    impl UnsupportedBackend {
        fn unsupported() -> AppError {
            AppError::Validation(
                "native tajweedformer-c backend is not available on this platform".into(),
            )
        }
    }

    impl super::TasmeeBackend for UnsupportedBackend {
        fn is_supported(&self) -> bool {
            false
        }

        fn is_configured(&self) -> bool {
            false
        }

        fn storage_summary(&self) -> Result<NativeStorageSummary, AppError> {
            Err(Self::unsupported())
        }

        fn prefetch(&self, _app: &AppHandle) -> Result<(), AppError> {
            Err(Self::unsupported())
        }

        fn open_model(&self) -> Result<NativeModelInfo, AppError> {
            Err(Self::unsupported())
        }

        fn reference_units(
            &self,
            _surah: i32,
            _ayah: i32,
        ) -> Result<NativeReferenceUnits, AppError> {
            Err(Self::unsupported())
        }

        fn reference_ayah_prefixes(&self) -> Result<Vec<NativeAyahPrefix>, AppError> {
            Err(Self::unsupported())
        }

        fn remove_models(&self) -> Result<(), AppError> {
            Err(Self::unsupported())
        }

        fn diagnose(&self) -> Result<String, AppError> {
            Err(Self::unsupported())
        }

        fn start_session(
            &self,
            _app: &AppHandle,
            _context: Option<String>,
            _heads: Option<String>,
        ) -> Result<(), AppError> {
            Err(Self::unsupported())
        }

        fn finish_session(&self) -> Result<NativeFinishResult, AppError> {
            Err(Self::unsupported())
        }

        fn cancel_session(&self) -> Result<(), AppError> {
            Err(Self::unsupported())
        }

        fn report_recited(
            &self,
            _surah: i32,
            _ayah_from: i32,
            _ayah_to: i32,
            _outcome: Option<NativeRecitedOutcomeInput>,
        ) -> Result<(), AppError> {
            Err(Self::unsupported())
        }
    }
}


#[cfg(target_os = "android")]
mod android_backend {
    use std::sync::Mutex;

    use serde::de::DeserializeOwned;
    use serde::Serialize;
    use tauri::ipc::{Channel, InvokeResponseBody};
    use tauri::plugin::mobile::PluginInvokeError;
    use tauri::Emitter;

    use super::*;

    pub struct AndroidBackend {
        handle: tauri_plugin_tasmee_android::TasmeeAndroid,
        storage_dir: PathBuf,
        session_channel: Mutex<Option<Channel<serde_json::Value>>>,
    }

    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct ClientArgs {
        key: String,
        app_id: String,
        app_version: String,
        storage_path: String,
    }

    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct ReferenceArgs {
        key: String,
        app_id: String,
        app_version: String,
        storage_path: String,
        surah: i32,
        ayah: i32,
    }

    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct PrefetchArgs {
        #[serde(flatten)]
        base: ClientArgs,
        on_progress: Channel<serde_json::Value>,
    }

    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct SessionArgs {
        #[serde(flatten)]
        base: ClientArgs,
        context: Option<String>,
        heads: Option<String>,
        on_chunk: Channel<serde_json::Value>,
        on_event: Channel<serde_json::Value>,
    }

    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct OutcomeArgs {
        correct: bool,
        mistakes: i32,
        rules: Vec<String>,
    }

    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct ReportArgs {
        #[serde(flatten)]
        base: ClientArgs,
        surah: i32,
        ayah_from: i32,
        ayah_to: i32,
        outcome: Option<OutcomeArgs>,
    }

    #[derive(Deserialize)]
    struct DiagnoseResponse {
        json: String,
    }

    #[derive(Deserialize)]
    struct PrefixesResponse {
        items: Vec<NativeAyahPrefix>,
    }

    impl AndroidBackend {
        pub fn new(
            handle: tauri_plugin_tasmee_android::TasmeeAndroid,
            storage_dir: PathBuf,
        ) -> Self {
            Self {
                handle,
                storage_dir,
                session_channel: Mutex::new(None),
            }
        }

        fn client_args(&self) -> Result<ClientArgs, AppError> {
            let (key, app_id) = resolve_credentials().ok_or_else(|| {
                structured_error(
                    "invalid_key",
                    "مفتاح Quran Lab غير مُعدّ",
                    Some("أضف QURANLAB_KEY_MOBILE في ملف .env.quranlab.".to_string()),
                    None,
                )
            })?;
            Ok(ClientArgs {
                key,
                app_id,
                app_version: env!("CARGO_PKG_VERSION").to_string(),
                storage_path: self.storage_dir.to_string_lossy().into_owned(),
            })
        }

        /// Client args without requiring credentials, for session lifecycle
        /// calls that must stay safe no-ops when no session exists.
        fn client_args_lenient(&self) -> ClientArgs {
            let (key, app_id) = resolve_credentials().unwrap_or_default();
            ClientArgs {
                key,
                app_id,
                app_version: env!("CARGO_PKG_VERSION").to_string(),
                storage_path: self.storage_dir.to_string_lossy().into_owned(),
            }
        }

        fn run<T: DeserializeOwned>(
            &self,
            command: &str,
            payload: impl Serialize,
        ) -> Result<T, AppError> {
            self.handle
                .run(command, payload)
                .map_err(plugin_error)
        }

        fn clear_session_channel(&self) {
            if let Ok(mut guard) = self.session_channel.lock() {
                *guard = None;
            }
        }
    }

    fn forwarding_channel(app: AppHandle, event: &'static str) -> Channel<serde_json::Value> {
        Channel::new(move |body: InvokeResponseBody| {
            if let InvokeResponseBody::Json(json) = body {
                if let Ok(value) = serde_json::from_str::<serde_json::Value>(&json) {
                    let _ = app.emit(event, value);
                }
            }
            Ok(())
        })
    }

    fn plugin_error(error: PluginInvokeError) -> AppError {
        match error {
            PluginInvokeError::InvokeRejected(rejected) => {
                if let Some(message) = &rejected.message {
                    if let Ok(parsed) = serde_json::from_str::<NativeTajweedError>(message) {
                        return AppError::Validation(
                            serde_json::to_string(&parsed).unwrap_or_else(|_| message.clone()),
                        );
                    }
                }
                structured_error(
                    rejected.code.as_deref().unwrap_or("plugin_error"),
                    rejected
                        .message
                        .unwrap_or_else(|| "حدث خطأ في محرك التسميع المحلي".to_string()),
                    None,
                    None,
                )
            }
            other => AppError::Validation(other.to_string()),
        }
    }

    impl TasmeeBackend for AndroidBackend {
        fn is_supported(&self) -> bool {
            true
        }

        fn is_configured(&self) -> bool {
            resolve_credentials().is_some()
        }

        fn storage_summary(&self) -> Result<NativeStorageSummary, AppError> {
            self.run("storage", self.client_args()?)
        }

        fn prefetch(&self, app: &AppHandle) -> Result<(), AppError> {
            let channel = forwarding_channel(app.clone(), "tasmee:download-progress");
            self.run::<serde_json::Value>(
                "prefetch",
                PrefetchArgs {
                    base: self.client_args()?,
                    on_progress: channel,
                },
            )?;
            Ok(())
        }

        fn open_model(&self) -> Result<NativeModelInfo, AppError> {
            self.run("openModel", self.client_args()?)
        }

        fn reference_units(
            &self,
            surah: i32,
            ayah: i32,
        ) -> Result<NativeReferenceUnits, AppError> {
            let base = self.client_args()?;
            self.run(
                "referenceUnits",
                ReferenceArgs {
                    key: base.key,
                    app_id: base.app_id,
                    app_version: base.app_version,
                    storage_path: base.storage_path,
                    surah,
                    ayah,
                },
            )
        }

        fn reference_ayah_prefixes(&self) -> Result<Vec<NativeAyahPrefix>, AppError> {
            let response: PrefixesResponse =
                self.run("referenceAyahPrefixes", self.client_args()?)?;
            Ok(response.items)
        }

        fn remove_models(&self) -> Result<(), AppError> {
            self.run::<serde_json::Value>("removeModels", self.client_args()?)?;
            Ok(())
        }

        fn diagnose(&self) -> Result<String, AppError> {
            let response: DiagnoseResponse = self.run("diagnose", self.client_args()?)?;
            Ok(response.json)
        }

        fn start_session(
            &self,
            app: &AppHandle,
            context: Option<String>,
            heads: Option<String>,
        ) -> Result<(), AppError> {
            let channel = forwarding_channel(app.clone(), "tasmee:chunk");
            let event_channel = forwarding_channel(app.clone(), "tasmee:session-ended");
            if let Ok(mut guard) = self.session_channel.lock() {
                *guard = Some(channel.clone());
            }
            let result = self.run::<serde_json::Value>(
                "startSession",
                SessionArgs {
                    base: self.client_args()?,
                    context,
                    heads,
                    on_chunk: channel,
                    on_event: event_channel,
                },
            );
            if result.is_err() {
                self.clear_session_channel();
                return result.map(|_| ());
            }
            Ok(())
        }

        fn finish_session(&self) -> Result<NativeFinishResult, AppError> {
            let result: Result<NativeFinishResult, AppError> =
                self.run("finishSession", self.client_args_lenient());
            self.clear_session_channel();
            result
        }

        fn cancel_session(&self) -> Result<(), AppError> {
            let result = self.run::<serde_json::Value>(
                "cancelSession",
                self.client_args_lenient(),
            );
            self.clear_session_channel();
            result.map(|_| ())
        }

        fn report_recited(
            &self,
            surah: i32,
            ayah_from: i32,
            ayah_to: i32,
            outcome: Option<NativeRecitedOutcomeInput>,
        ) -> Result<(), AppError> {
            self.run::<serde_json::Value>(
                "reportRecited",
                ReportArgs {
                    base: self.client_args_lenient(),
                    surah,
                    ayah_from,
                    ayah_to,
                    outcome: outcome.map(|o| OutcomeArgs {
                        correct: o.correct,
                        mistakes: o.mistakes,
                        rules: o.rules,
                    }),
                },
            )?;
            Ok(())
        }
    }
}
