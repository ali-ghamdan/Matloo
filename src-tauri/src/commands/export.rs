use tauri_plugin_dialog::DialogExt;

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

    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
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

    let fs_path = file_path
        .into_path()
        .map_err(|e| AppError::Validation(e.to_string()))?;
    std::fs::write(&fs_path, &bytes)?;

    Ok(Some(fs_path.to_string_lossy().into_owned()))
}
