use std::sync::Mutex;

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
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

#[derive(Deserialize)]
struct WordsResponse {
    items: Vec<NativeReferenceWord>,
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

    fn reference_words(
        &self,
        surah: i32,
        ayah: i32,
    ) -> Result<Vec<NativeReferenceWord>, AppError> {
        let base = self.client_args()?;
        let response: WordsResponse = self.run(
            "referenceWords",
            ReferenceArgs {
                key: base.key,
                app_id: base.app_id,
                app_version: base.app_version,
                storage_path: base.storage_path,
                surah,
                ayah,
            },
        )?;
        Ok(response.items)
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
