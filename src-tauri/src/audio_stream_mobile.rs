use crate::error::AppError;

#[derive(Default)]
pub struct AudioStreamState;

fn desktop_only() -> AppError {
    AppError::Validation("native audio stream is desktop-only".into())
}

#[tauri::command]
pub async fn audio_stream_play() -> Result<(), AppError> {
    Err(desktop_only())
}

#[tauri::command]
pub fn audio_stream_pause() -> Result<(), AppError> {
    Err(desktop_only())
}

#[tauri::command]
pub fn audio_stream_resume() -> Result<(), AppError> {
    Err(desktop_only())
}

#[tauri::command]
pub fn audio_stream_stop() -> Result<(), AppError> {
    Err(desktop_only())
}
