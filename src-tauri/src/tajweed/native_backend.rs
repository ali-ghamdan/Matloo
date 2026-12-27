use std::ffi::{CStr, CString};
use std::fs;
use std::os::raw::{c_char, c_int, c_longlong, c_void};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::thread::JoinHandle;
use std::collections::HashMap;
use base64::Engine as _;
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use tauri::Emitter;

use super::*;

const DEFAULT_HEADS: &str = "log_probs,inter1_log_probs,timing_log_probs,attr_qalqalah,gem";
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
_stream: Option<SendStream>,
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

fn reference_words(
    &self,
    surah: i32,
    ayah: i32,
) -> Result<Vec<NativeReferenceWord>, AppError> {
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
    let mut out = ffi::TfReferenceWords {
        n_words: 0,
        words: std::ptr::null(),
    };
    let rc = unsafe { ffi::tf_reference_words(reference, surah, ayah, &mut out) };
    if rc != 0 {
        return Err(last_ffi_error("reference_words_failed"));
    }
    let len = out.n_words.max(0) as usize;
    if len == 0 || out.words.is_null() {
        return Ok(Vec::new());
    }
    let raw_words = unsafe { std::slice::from_raw_parts(out.words, len) };
    raw_words.iter().map(map_reference_word).collect()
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

fn close_model(&self) -> Result<(), AppError> {
    let mut guard = self.inner.lock().map_err(|_| AppError::LockPoisoned)?;
    teardown_active_session(&mut guard);
    if let Some(m) = guard.model.take() {
        unsafe { ffi::tf_model_close(m.0) };
    }
    Ok(())
}

fn remove_models(&self) -> Result<(), AppError> {
    let mut guard = self.inner.lock().map_err(|_| AppError::LockPoisoned)?;
    if guard.active_session.is_some() {
        return Err(structured_error(
            "session_active",
            "لا يمكن حذف النموذج أثناء جلسة تسميع نشطة",
            Some("أوقف الجلسة أو ألغها ثم أعد المحاولة.".to_string()),
            None,
        ));
    }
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
        _stream: Some(SendStream(stream)),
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
    if let Some(stream) = active._stream.take() {
        drop(stream);
    }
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
        if let Some(stream) = act._stream.take() {
            drop(stream);
        }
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
        teardown_active_session(&mut guard);
        if let Some(model) = guard.model.take() {
            unsafe { ffi::tf_model_close(model.0) };
        }
        if let Some(client) = guard.client.take() {
            unsafe { ffi::tf_client_destroy(client.0) };
        }
    }
}
}

fn teardown_active_session(guard: &mut InnerState) {
    if let Some(mut active) = guard.active_session.take() {
        active.stop_flag.store(true, Ordering::Relaxed);
        if let Some(stream) = active._stream.take() {
            drop(stream);
        }
        if let Some(worker) = active.worker.take() {
            let _ = worker.join();
        }
        unsafe {
            let _ = ffi::tf_session_cancel(active.session.0);
            ffi::tf_session_destroy(active.session.0);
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

fn ffi_i32_vec(ptr: *const c_int, len: c_int) -> Vec<i32> {
    if len <= 0 || ptr.is_null() {
        return Vec::new();
    }
    unsafe { std::slice::from_raw_parts(ptr, len as usize) }.to_vec()
}

fn madd_class_name(value: i32) -> Result<&'static str, AppError> {
    match value {
        1 => Ok("fixed2"),
        2 => Ok("muttasil"),
        3 => Ok("free"),
        4 => Ok("lazim"),
        5 => Ok("consonant_length"),
        other => Err(structured_error(
            "reference_words_failed",
            format!("قيمة madd_class غير معروفة: {other}"),
            None,
            None,
        )),
    }
}

fn madd_kind_name(value: i32) -> Result<&'static str, AppError> {
    match value {
        0 => Ok("fixed"),
        1 => Ok("free"),
        other => Err(structured_error(
            "reference_words_failed",
            format!("قيمة madd_kind غير معروفة: {other}"),
            None,
            None,
        )),
    }
}

fn form_mode_name(value: i32) -> Result<&'static str, AppError> {
    match value {
        0 => Ok("plain"),
        1 => Ok("sukun"),
        2 => Ok("rawm"),
        3 => Ok("ishmam"),
        other => Err(structured_error(
            "reference_words_failed",
            format!("قيمة form_mode غير معروفة: {other}"),
            None,
            None,
        )),
    }
}

fn map_reference_word(raw: &ffi::TfReferenceWord) -> Result<NativeReferenceWord, AppError> {
    let n_units = raw.n_units.max(0) as usize;
    let units = ffi_i32_vec(raw.units, raw.n_units);
    let flags = if n_units > 0 && !raw.flags.is_null() {
        unsafe { std::slice::from_raw_parts(raw.flags, n_units) }
            .iter()
            .map(|flag| NativeReferenceUnitFlags {
                geminate: flag.geminate != 0,
                qalqalah_site: flag.qalqalah_site != 0,
                qalqalah: flag.qalqalah,
                ghunna: flag.ghunna,
                tafkheem: flag.tafkheem,
            })
            .collect()
    } else {
        Vec::new()
    };

    let madd = if raw.n_madd > 0 && !raw.madd.is_null() {
        unsafe { std::slice::from_raw_parts(raw.madd, raw.n_madd as usize) }
            .iter()
            .map(|entry| {
                Ok(NativeReferenceMadd {
                    unit: entry.unit,
                    madd_class: madd_class_name(entry.madd_class)?.to_string(),
                    kind: madd_kind_name(entry.kind)?.to_string(),
                    allowed: ffi_i32_vec(entry.allowed, entry.n_allowed),
                    accepted: ffi_i32_vec(entry.accepted, entry.n_accepted),
                    canonical: entry.canonical,
                    madd_letter: entry.madd_letter != 0,
                })
            })
            .collect::<Result<Vec<_>, AppError>>()?
    } else {
        Vec::new()
    };

    let forms = if raw.n_forms > 0 && !raw.forms.is_null() {
        unsafe { std::slice::from_raw_parts(raw.forms, raw.n_forms as usize) }
            .iter()
            .map(|form| {
                Ok(NativeReferenceForm {
                    start: if form.ibtida != 0 { "ibtida" } else { "wasl" }.to_string(),
                    end: if form.waqf != 0 { "waqf" } else { "wasl" }.to_string(),
                    mode: form_mode_name(form.mode)?.to_string(),
                    cross_ayah: form.cross_ayah != 0,
                    wajh: if form.wajh.is_null() {
                        None
                    } else {
                        Some(cstr_to_string(form.wajh))
                    },
                    units: ffi_i32_vec(form.units, form.n_units),
                })
            })
            .collect::<Result<Vec<_>, AppError>>()?
    } else {
        Vec::new()
    };

    Ok(NativeReferenceWord {
        index: raw.index,
        offset: raw.offset,
        units,
        flags,
        madd,
        forms,
        stoppable_after: raw.stoppable_after != 0,
    })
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
mod tests;
