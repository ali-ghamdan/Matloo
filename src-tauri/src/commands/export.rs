use std::io::Write;

#[cfg(target_os = "android")]
use base64::Engine as _;
#[cfg(target_os = "android")]
use serde::Serialize;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_fs::{FsExt, OpenOptions};

use crate::error::AppError;

/// Opens a native OS Save File dialog and writes the exported image bytes to
/// the user-chosen path. Returns `Ok(Some(path))` if saved, or `Ok(None)` if
/// the user cancelled the dialog.
#[tauri::command]
pub async fn save_image_with_dialog(
    app: tauri::AppHandle,
    default_name: String,
    extension: String,
    bytes: Vec<u8>,
) -> Result<Option<String>, AppError> {
    let clean_ext = extension.trim().trim_start_matches('.').to_lowercase();
    if !matches!(clean_ext.as_str(), "png" | "jpg" | "jpeg" | "webp") {
        return Err(AppError::Validation(format!(
            "Unsupported image extension: {extension}"
        )));
    }

    let filter_label = match clean_ext.as_str() {
        "png" => "PNG Image",
        "jpg" | "jpeg" => "JPEG Image",
        "webp" => "WebP Image",
        _ => "Image",
    }
    .to_string();

    let dialog_app = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        dialog_app.dialog()
            .file()
            .set_file_name(&default_name)
            .add_filter(&filter_label, &[clean_ext.as_str()])
            .blocking_save_file()
    })
    .await
    .map_err(|e| AppError::Validation(e.to_string()))?;

    let Some(file_path) = picked else {
        return Ok(None);
    };

    let display_path = file_path.to_string();
    let mut options = OpenOptions::new();
    options.write(true).create(true).truncate(true);
    let mut file = app
        .fs()
        .open(file_path, options)
        .map_err(|e| AppError::Validation(e.to_string()))?;
    file.write_all(&bytes)?;

    Ok(Some(display_path))
}

const MAX_EXPORT_IMAGE_BYTES: usize = 32 * 1024 * 1024;

fn validate_export_mime(mime_type: &str) -> Result<(), AppError> {
    match mime_type.trim() {
        "image/png" | "image/jpeg" | "image/webp" => Ok(()),
        other => Err(AppError::Validation(format!(
            "Unsupported image MIME type: {other}"
        ))),
    }
}

#[cfg(target_os = "android")]
fn sanitize_export_filename(filename: &str) -> String {
    let base = filename
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("matloo-ayah.png");
    let cleaned: String = base
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') {
                c
            } else {
                '_'
            }
        })
        .collect();
    if cleaned.trim_matches('.').is_empty() {
        "matloo-ayah.png".to_string()
    } else {
        cleaned
    }
}

fn validate_export_bytes(bytes: &[u8]) -> Result<(), AppError> {
    if bytes.is_empty() {
        return Err(AppError::Validation("Image data is empty".into()));
    }
    if bytes.len() > MAX_EXPORT_IMAGE_BYTES {
        return Err(AppError::Validation(
            "Image exceeds the maximum export size".into(),
        ));
    }
    Ok(())
}

#[cfg(target_os = "android")]
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ImageExportArgs {
    filename: String,
    mime_type: String,
    base64_data: String,
}

#[cfg(target_os = "android")]
fn run_android_export_plugin(
    app: &tauri::AppHandle,
    command: &str,
    args: ImageExportArgs,
) -> Result<(), AppError> {
    use tauri::Manager;
    let handle = app
        .try_state::<tauri_plugin_tasmee_android::TasmeeAndroid>()
        .ok_or_else(|| AppError::Validation("Android export plugin unavailable".into()))?;
    let _: serde_json::Value = handle
        .run(command, args)
        .map_err(|e| AppError::Validation(e.to_string()))?;
    Ok(())
}

#[tauri::command]
pub fn share_exported_image(
    app: tauri::AppHandle,
    filename: String,
    mime_type: String,
    bytes: Vec<u8>,
) -> Result<(), AppError> {
    validate_export_mime(&mime_type)?;
    validate_export_bytes(&bytes)?;
    #[cfg(target_os = "android")]
    {
        let base64_data = base64::engine::general_purpose::STANDARD.encode(bytes);
        run_android_export_plugin(
            &app,
            "shareImage",
            ImageExportArgs {
                filename: sanitize_export_filename(&filename),
                mime_type,
                base64_data,
            },
        )
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (&app, filename, mime_type, bytes);
        Err(AppError::Validation(
            "Sharing exported images is only available on Android".into(),
        ))
    }
}

#[tauri::command]
pub fn save_image_to_gallery(
    app: tauri::AppHandle,
    filename: String,
    mime_type: String,
    bytes: Vec<u8>,
) -> Result<String, AppError> {
    validate_export_mime(&mime_type)?;
    validate_export_bytes(&bytes)?;
    #[cfg(target_os = "android")]
    {
        let base64_data = base64::engine::general_purpose::STANDARD.encode(bytes);
        run_android_export_plugin(
            &app,
            "saveImageToGallery",
            ImageExportArgs {
                filename: sanitize_export_filename(&filename),
                mime_type,
                base64_data,
            },
        )?;
        Ok("gallery".to_string())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (&app, filename, mime_type, bytes);
        Err(AppError::Validation(
            "Saving to gallery is only available on Android".into(),
        ))
    }
}
