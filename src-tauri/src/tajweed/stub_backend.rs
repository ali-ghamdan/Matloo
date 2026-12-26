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

    fn reference_words(
        &self,
        _surah: i32,
        _ayah: i32,
    ) -> Result<Vec<NativeReferenceWord>, AppError> {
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
