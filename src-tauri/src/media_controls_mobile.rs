#[cfg(target_os = "android")]
use serde::Serialize;
use std::sync::Mutex;
use tauri::AppHandle;

use crate::error::AppError;

pub const MEDIA_CONTROL_EVENT: &str = "audio-media-control";

#[derive(Default)]
struct MediaControlsInner {
    app: Option<AppHandle>,
}

#[derive(Default)]
pub struct MediaControlsState(pub Mutex<MediaControlsInner>);

pub fn register_app_handle(state: &MediaControlsState, app: AppHandle) {
    if let Ok(mut guard) = state.0.lock() {
        guard.app = Some(app);
    }
}

#[cfg(target_os = "android")]
fn run_plugin(app: &AppHandle, command: &str, payload: impl Serialize) -> Result<(), AppError> {
    use tauri::Manager;
    if let Some(handle) = app.try_state::<tauri_plugin_tasmee_android::TasmeeAndroid>() {
        let _: serde_json::Value = handle
            .run(command, payload)
            .map_err(|e| AppError::Validation(e.to_string()))?;
    }
    Ok(())
}

#[cfg(target_os = "android")]
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MediaMetadataArgs<'a> {
    title: &'a str,
    artist: &'a str,
    album: &'a str,
    cover_url: Option<&'a str>,
    duration_ms: Option<u64>,
}

#[cfg(target_os = "android")]
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MediaPlaybackArgs<'a> {
    playback_state: &'a str,
    position_ms: Option<u64>,
}

pub fn update_metadata(
    state: &MediaControlsState,
    title: &str,
    artist: &str,
    album: &str,
    cover_url: Option<&str>,
    duration_ms: Option<u64>,
) -> Result<(), AppError> {
    #[cfg(target_os = "android")]
    {
        let app = state
            .0
            .lock()
            .map_err(|_| AppError::LockPoisoned)?
            .app
            .clone();
        if let Some(app) = app {
            run_plugin(
                &app,
                "updateMediaMetadata",
                MediaMetadataArgs {
                    title,
                    artist,
                    album,
                    cover_url,
                    duration_ms,
                },
            )?;
        }
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (state, title, artist, album, cover_url, duration_ms);
    }
    Ok(())
}

pub fn update_playback(
    state: &MediaControlsState,
    playback_state: &str,
    position_ms: Option<u64>,
) -> Result<(), AppError> {
    #[cfg(target_os = "android")]
    {
        let app = state
            .0
            .lock()
            .map_err(|_| AppError::LockPoisoned)?
            .app
            .clone();
        if let Some(app) = app {
            run_plugin(
                &app,
                "updateMediaPlayback",
                MediaPlaybackArgs {
                    playback_state,
                    position_ms,
                },
            )?;
        }
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (state, playback_state, position_ms);
    }
    Ok(())
}
