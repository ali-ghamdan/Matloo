#![allow(dead_code, non_camel_case_types)]

use std::os::raw::{c_char, c_double, c_float, c_int, c_longlong, c_void};

pub enum TfClient {}
pub enum TfModel {}
pub enum TfReference {}
pub enum TfSession {}
pub enum TfHeads {}

#[repr(C)]
pub struct TfErrorCause {
    pub stage: *const c_char,
    pub reason: *const c_char,
    pub error_name: *const c_char,
    pub error_code: *const c_char,
    pub needs: *const c_char,
    pub http_status: c_int,
}

#[repr(C)]
pub struct TfBackend {
    pub kind: *const c_char,
    pub name: *const c_char,
    pub stage: *const c_char,
    pub reason: *const c_char,
}

#[repr(C)]
pub struct TfHead {
    pub name: *const c_char,
    pub kind: *const c_char,
    pub frame_ms: c_int,
    pub frames: c_int,
    pub classes: c_int,
    pub values: *const c_float,
    pub class_names: *const *const c_char,
}

#[repr(C)]
pub struct TfFrame {
    pub top1: c_int,
    pub top1_log_prob: c_float,
    pub runner_up: c_int,
    pub runner_up_log_prob: c_float,
    pub margin: c_double,
}

#[repr(C)]
pub struct TfToken {
    pub id: c_int,
    pub name: *const c_char,
    pub first_ms: c_int,
    pub peak_ms: c_int,
    pub last_ms: c_int,
    pub first_frame: c_int,
    pub last_frame: c_int,
    pub peak_frame: c_int,
    pub start_ms: c_int,
    pub end_ms: c_int,
    pub log_prob: c_float,
    pub runner_up: c_int,
    pub runner_up_log_prob: c_float,
    pub margin: c_double,
    pub confidence: c_double,
}

#[repr(C)]
pub struct TfWord {
    pub first_token: c_int,
    pub n_tokens: c_int,
    pub start_ms: c_int,
    pub end_ms: c_int,
    pub confidence: c_double,
    pub margin: c_double,
}

#[repr(C)]
pub struct TfDecoded {
    pub text: *const c_char,
    pub n_tokens: c_int,
    pub tokens: *const TfToken,
    pub n_words: c_int,
    pub words: *const TfWord,
    pub n_frames: c_int,
    pub frames: *const TfFrame,
    pub top_k: c_int,
    pub ranked_ids: *const c_int,
    pub ranked_log_probs: *const c_float,
    pub ranked_margins: *const c_double,
    pub settled: c_int,
    pub is_final: c_int,
}

#[repr(C)]
pub struct TfChunk {
    pub index: c_int,
    pub start_ms: c_int,
    pub end_ms: c_int,
    pub first_frame: c_int,
    pub backend: TfBackend,
    pub speech: c_int,
    pub heads: *const TfHeads,
    pub decoded: *const TfDecoded,
}

#[repr(C)]
pub struct TfEvent {
    pub event_type: c_int,
    pub name: *const c_char,
    pub at_ms: c_int,
    pub silence_ms: c_int,
    pub reason: c_int,
    pub reason_name: *const c_char,
    pub error: c_int,
}

#[repr(C)]
pub struct TfClientOptions {
    pub key: *const c_char,
    pub app_id: *const c_char,
    pub app_version: *const c_char,
    pub storage: *const c_char,
    pub language: *const c_char,
    pub on_consent: Option<unsafe extern "C" fn(user: *mut c_void, request: *const c_void)>,
    pub debug: c_int,
    pub on_log: Option<unsafe extern "C" fn(user: *mut c_void, level: c_int, message: *const c_char)>,
    pub user: *mut c_void,
}

#[repr(C)]
pub struct TfModelOptions {
    pub version: *const c_char,
    pub threads: c_int,
    pub pin: c_int,
}

#[repr(C)]
pub struct TfPrefetchOptions {
    pub on_progress: Option<
        unsafe extern "C" fn(user: *mut c_void, bytes_done: c_longlong, bytes_total: c_longlong),
    >,
    pub user: *mut c_void,
    pub version: *const c_char,
}

#[repr(C)]
pub struct TfCalibration {
    pub json: *const c_char,
    pub size: usize,
    pub format: *const c_char,
    pub sha256: *const c_char,
}

#[repr(C)]
pub struct TfUnits {
    pub n: c_int,
    pub ids: *const c_int,
    pub word: *const c_int,
    pub n_words: c_int,
}

#[repr(C)]
pub struct TfReferenceUnitFlags {
    pub geminate: c_int,
    pub qalqalah_site: c_int,
    pub qalqalah: c_int,
    pub ghunna: c_int,
    pub tafkheem: c_int,
}

#[repr(C)]
pub struct TfReferenceMadd {
    pub unit: c_int,
    pub madd_class: c_int,
    pub kind: c_int,
    pub n_allowed: c_int,
    pub allowed: *const c_int,
    pub n_accepted: c_int,
    pub accepted: *const c_int,
    pub canonical: c_int,
    pub madd_letter: c_int,
}

#[repr(C)]
pub struct TfReferenceForm {
    pub ibtida: c_int,
    pub waqf: c_int,
    pub mode: c_int,
    pub cross_ayah: c_int,
    pub wajh: *const c_char,
    pub n_units: c_int,
    pub units: *const c_int,
}

#[repr(C)]
pub struct TfReferenceWord {
    pub index: c_int,
    pub offset: c_int,
    pub n_units: c_int,
    pub units: *const c_int,
    pub flags: *const TfReferenceUnitFlags,
    pub n_madd: c_int,
    pub madd: *const TfReferenceMadd,
    pub n_forms: c_int,
    pub forms: *const TfReferenceForm,
    pub stoppable_after: c_int,
}

#[repr(C)]
pub struct TfReferenceWords {
    pub n_words: c_int,
    pub words: *const TfReferenceWord,
}

#[repr(C)]
pub struct TfClip {
    pub name: *const c_char,
    pub kind: *const c_char,
    pub duration_ms: c_int,
}

#[repr(C)]
pub struct TfSessionOptions {
    pub context: *const c_char,
    pub sample_rate: c_int,
    pub heads: *const c_char,
    pub backend: *const c_char,
    pub top_k: c_int,
    pub end_on_silence_ms: c_int,
    pub pace: c_int,
    pub on_chunk: Option<unsafe extern "C" fn(user: *mut c_void, chunk: *const TfChunk)>,
    pub on_event: Option<unsafe extern "C" fn(user: *mut c_void, event: *const TfEvent)>,
    pub user: *mut c_void,
    pub input_route: *const c_char,
}

#[repr(C)]
pub struct TfRecitedOutcome {
    pub correct: c_int,
    pub mistakes: c_int,
    pub rules: *const *const c_char,
    pub n_rules: c_int,
}

#[repr(C)]
pub struct TfRecitedAyah {
    pub ayah: c_int,
    pub outcome: TfRecitedOutcome,
}

unsafe extern "C" {
    pub fn tf_version() -> *const c_char;
    pub fn tf_last_error_code() -> c_int;
    pub fn tf_last_error() -> *const c_char;
    pub fn tf_last_error_fix() -> *const c_char;
    pub fn tf_error_name(error: c_int) -> *const c_char;
    pub fn tf_error_docs(error: c_int) -> *const c_char;
    pub fn tf_last_error_cause(out: *mut TfErrorCause) -> c_int;

    pub fn tf_client_create(options: *const TfClientOptions) -> *mut TfClient;
    pub fn tf_client_destroy(c: *mut TfClient);
    pub fn tf_client_model(c: *mut TfClient, options: *const TfModelOptions) -> *mut TfModel;
    pub fn tf_client_prefetch(c: *mut TfClient, options: *const TfPrefetchOptions) -> c_int;
    pub fn tf_client_storage_json(c: *mut TfClient) -> *const c_char;
    pub fn tf_client_remove_models(c: *mut TfClient) -> c_int;
    pub fn tf_client_diagnose_json(c: *mut TfClient) -> *const c_char;

    pub fn tf_model_close(m: *mut TfModel);
    pub fn tf_model_id(m: *const TfModel) -> *const c_char;
    pub fn tf_model_version(m: *const TfModel) -> *const c_char;
    pub fn tf_model_build(m: *const TfModel) -> *const c_char;
    pub fn tf_model_info_json(m: *mut TfModel) -> *const c_char;
    pub fn tf_model_calibration(m: *const TfModel, out: *mut TfCalibration) -> c_int;
    pub fn tf_model_reference(m: *mut TfModel) -> *mut TfReference;
    pub fn tf_reference_is_downloaded(r: *const TfReference) -> c_int;
    pub fn tf_reference_fetch(r: *mut TfReference) -> c_int;
    pub fn tf_reference_units(
        r: *mut TfReference,
        surah: c_int,
        ayah: c_int,
        out: *mut TfUnits,
    ) -> c_int;
    pub fn tf_reference_words(
        r: *mut TfReference,
        surah: c_int,
        ayah: c_int,
        out: *mut TfReferenceWords,
    ) -> c_int;

    pub fn tf_session_create(m: *mut TfModel, options: *const TfSessionOptions) -> *mut TfSession;
    pub fn tf_session_push(s: *mut TfSession, samples: *const c_float, n: c_int) -> c_int;
    pub fn tf_session_finish(s: *mut TfSession) -> c_int;
    pub fn tf_session_heads(s: *mut TfSession) -> *const TfHeads;
    pub fn tf_session_cancel(s: *mut TfSession) -> c_int;
    pub fn tf_session_destroy(s: *mut TfSession);
    pub fn tf_session_report_recited_outcome(
        s: *mut TfSession,
        surah: c_int,
        ayah_from: c_int,
        ayah_to: c_int,
        outcome: *const TfRecitedOutcome,
        per_ayah: *const TfRecitedAyah,
        n_per_ayah: c_int,
    ) -> c_int;

    pub fn tf_heads_count(h: *const TfHeads) -> c_int;
    pub fn tf_heads_name(h: *const TfHeads, i: c_int) -> *const c_char;
    pub fn tf_heads_get(h: *const TfHeads, name: *const c_char, out: *mut TfHead) -> c_int;
}
