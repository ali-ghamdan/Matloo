use tauri::AppHandle;

use crate::error::AppError;

#[allow(dead_code)]
pub const MEDIA_CONTROL_EVENT: &str = "audio-media-control";

#[derive(Default)]
pub struct MediaControlsState;

#[allow(dead_code)]
pub fn register_app_handle(_state: &MediaControlsState, _app: AppHandle) {}

pub fn update_metadata(
    _state: &MediaControlsState,
    _title: &str,
    _artist: &str,
    _album: &str,
    _cover_url: Option<&str>,
    _duration_ms: Option<u64>,
) -> Result<(), AppError> {
    Ok(())
}

pub fn update_playback(
    _state: &MediaControlsState,
    _playback_state: &str,
    _position_ms: Option<u64>,
) -> Result<(), AppError> {
    Ok(())
}
