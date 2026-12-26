#[cfg(any(
    all(target_os = "linux", target_arch = "x86_64"),
    all(target_os = "windows", target_arch = "x86_64")
))]
pub mod ffi;

mod credentials;
mod errors;
mod types;

#[cfg(any(
    all(target_os = "linux", target_arch = "x86_64"),
    all(target_os = "windows", target_arch = "x86_64")
))]
mod native_backend;

#[cfg(not(any(
    all(target_os = "linux", target_arch = "x86_64"),
    all(target_os = "windows", target_arch = "x86_64")
)))]
mod stub_backend;

#[cfg(target_os = "android")]
mod android_backend;

use std::path::PathBuf;

use tauri::AppHandle;
#[cfg(target_os = "android")]
use tauri::Manager;

use crate::error::AppError;

pub use types::*;
pub(crate) use credentials::resolve_credentials;
pub(crate) use errors::structured_error;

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

    pub fn reference_words(
        &self,
        surah: i32,
        ayah: i32,
    ) -> Result<Vec<NativeReferenceWord>, AppError> {
        self.backend.reference_words(surah, ayah)
    }

    pub fn reference_ayah_prefixes(&self) -> Result<Vec<NativeAyahPrefix>, AppError> {
        self.backend.reference_ayah_prefixes()
    }

    pub fn close_model(&self) -> Result<(), AppError> {
        self.backend.close_model()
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
        Box::new(native_backend::DesktopC::new(storage_dir))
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
