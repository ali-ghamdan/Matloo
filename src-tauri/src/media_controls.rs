use std::sync::Mutex;
use std::time::Duration;

use souvlaki::{
    MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, MediaPosition, PlatformConfig,
};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

use crate::error::AppError;
pub use crate::media_controls_contract::MEDIA_CONTROL_EVENT;
use crate::media_controls_contract::{MediaControlActionPayload, MediaPlaybackStatus};

fn action_for_media_event(event: MediaControlEvent) -> Option<&'static str> {
    match event {
        MediaControlEvent::Play => Some("play"),
        MediaControlEvent::Pause => Some("pause"),
        MediaControlEvent::Toggle => Some("toggle"),
        MediaControlEvent::Next => Some("next"),
        MediaControlEvent::Previous => Some("previous"),
        MediaControlEvent::Stop => Some("stop"),
        _ => None,
    }
}

#[derive(Default)]
pub struct MediaControlsInner {
    app: Option<AppHandle>,
    controls: Option<MediaControls>,
}

#[derive(Default)]
pub struct MediaControlsState(pub Mutex<MediaControlsInner>);

pub fn register_app_handle(state: &MediaControlsState, app: AppHandle) -> Result<(), AppError> {
    let mut guard = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
    guard.app = Some(app);
    Ok(())
}

fn create_media_controls(app: &AppHandle, window: &WebviewWindow) -> Option<MediaControls> {
    #[cfg(target_os = "windows")]
    let hwnd = window.hwnd().ok().map(|h| h.0 as *mut std::ffi::c_void);
    #[cfg(not(target_os = "windows"))]
    let hwnd: Option<*mut std::ffi::c_void> = {
        let _ = window;
        None
    };

    let config = PlatformConfig {
        dbus_name: "com.matloo.quran",
        display_name: "Matloo — متلو",
        hwnd,
    };

    let mut controls = match MediaControls::new(config) {
        Ok(c) => c,
        Err(err) => {
            log::warn!("Failed to initialize OS media controls: {err:?}");
            return None;
        }
    };

    let app_handle = app.clone();
    if let Err(err) = controls.attach(move |event: MediaControlEvent| {
        if let Some(action_name) = action_for_media_event(event)
            && let Err(err) = app_handle.emit(
                MEDIA_CONTROL_EVENT,
                MediaControlActionPayload {
                    action: action_name.to_string(),
                },
            )
        {
            log::warn!("Failed to dispatch OS media control event: {err}");
        }
    }) {
        log::warn!("Failed to attach OS media control handler: {err:?}");
        return None;
    }

    Some(controls)
}

fn ensure_controls(inner: &mut MediaControlsInner) -> Option<&mut MediaControls> {
    if inner.controls.is_none()
        && let Some(ref app) = inner.app
        && let Some(window) = app.webview_windows().into_values().next()
    {
        inner.controls = create_media_controls(app, &window);
    }
    inner.controls.as_mut()
}

pub fn update_metadata(
    state: &MediaControlsState,
    title: &str,
    artist: &str,
    album: &str,
    cover_url: Option<&str>,
    duration_ms: Option<u64>,
) -> Result<(), AppError> {
    let mut guard = state.0.lock().map_err(|_| AppError::LockPoisoned)?;
    let Some(controls) = ensure_controls(&mut guard) else {
        return Ok(());
    };

    let metadata = MediaMetadata {
        title: Some(title),
        artist: Some(artist),
        album: Some(album),
        cover_url,
        duration: duration_ms.map(Duration::from_millis),
    };
    controls
        .set_metadata(metadata)
        .map_err(|err| AppError::Validation(format!("failed to update media metadata: {err:?}")))?;
    Ok(())
}

pub fn update_playback(
    state: &MediaControlsState,
    playback_state: &str,
    position_ms: Option<u64>,
) -> Result<(), AppError> {
    let mut guard = state.0.lock().map_err(|_| AppError::LockPoisoned)?;

    let playback_state = MediaPlaybackStatus::parse(playback_state)
        .ok_or_else(|| AppError::Validation("invalid media playback state".to_string()))?;
    if playback_state == MediaPlaybackStatus::Stopped {
        if let Some(mut controls) = guard.controls.take() {
            controls
                .set_playback(MediaPlayback::Stopped)
                .map_err(|err| {
                    AppError::Validation(format!("failed to stop media controls: {err:?}"))
                })?;
        }
        return Ok(());
    }

    let Some(controls) = ensure_controls(&mut guard) else {
        return Ok(());
    };

    let progress = position_ms.map(|ms| MediaPosition(Duration::from_millis(ms)));
    let playback = match playback_state {
        MediaPlaybackStatus::Playing => MediaPlayback::Playing { progress },
        MediaPlaybackStatus::Paused => MediaPlayback::Paused { progress },
        MediaPlaybackStatus::Stopped => unreachable!("stopped state returned above"),
    };

    controls
        .set_playback(playback)
        .map_err(|err| AppError::Validation(format!("failed to update media playback: {err:?}")))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::action_for_media_event;
    use souvlaki::MediaControlEvent;

    #[test]
    fn native_media_events_map_to_the_frontend_action_contract() {
        let cases = [
            (MediaControlEvent::Play, "play"),
            (MediaControlEvent::Pause, "pause"),
            (MediaControlEvent::Toggle, "toggle"),
            (MediaControlEvent::Stop, "stop"),
            (MediaControlEvent::Next, "next"),
            (MediaControlEvent::Previous, "previous"),
        ];
        for (event, expected) in cases {
            assert_eq!(action_for_media_event(event), Some(expected));
        }
    }
}
