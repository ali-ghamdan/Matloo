#[cfg(target_os = "android")]
use serde::Serialize;
use std::sync::Mutex;
use tauri::AppHandle;

use crate::error::AppError;
use crate::media_controls_contract::MediaPlaybackStatus;
#[cfg(target_os = "android")]
use crate::media_controls_contract::{
    ANDROID_UPDATE_MEDIA_METADATA_COMMAND, ANDROID_UPDATE_MEDIA_PLAYBACK_COMMAND,
    AndroidMediaMetadataArgs, AndroidMediaPlaybackArgs,
};

#[derive(Default)]
pub struct MediaControlsInner {
    app: Option<AppHandle>,
}

#[derive(Default)]
pub struct MediaControlsState(pub Mutex<MediaControlsInner>);

pub fn register_app_handle(state: &MediaControlsState, app: AppHandle) -> Result<(), AppError> {
    let mut guard = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
    guard.app = Some(app);
    Ok(())
}

#[cfg(target_os = "android")]
fn run_plugin(app: &AppHandle, command: &str, payload: impl Serialize) -> Result<(), AppError> {
    use tauri::Manager;
    let handle = app
        .try_state::<tauri_plugin_tasmee_android::TasmeeAndroid>()
        .ok_or_else(|| {
            AppError::Validation("Android media plugin is not registered".to_string())
        })?;
    let _: serde_json::Value = handle
        .run(command, payload)
        .map_err(|e| AppError::Validation(e.to_string()))?;
    Ok(())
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
            .clone()
            .ok_or_else(|| {
                AppError::Validation("Android app handle is not registered".to_string())
            })?;
        run_plugin(
            &app,
            ANDROID_UPDATE_MEDIA_METADATA_COMMAND,
            AndroidMediaMetadataArgs {
                title,
                artist,
                album,
                cover_url,
                duration_ms,
            },
        )?;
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
    let playback_state = MediaPlaybackStatus::parse(playback_state)
        .ok_or_else(|| AppError::Validation("invalid media playback state".to_string()))?;
    #[cfg(target_os = "android")]
    {
        let app = state
            .0
            .lock()
            .map_err(|_| AppError::LockPoisoned)?
            .app
            .clone()
            .ok_or_else(|| {
                AppError::Validation("Android app handle is not registered".to_string())
            })?;
        run_plugin(
            &app,
            ANDROID_UPDATE_MEDIA_PLAYBACK_COMMAND,
            AndroidMediaPlaybackArgs {
                playback_state: playback_state.as_str(),
                position_ms,
            },
        )?;
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (state, playback_state, position_ms);
    }
    Ok(())
}
