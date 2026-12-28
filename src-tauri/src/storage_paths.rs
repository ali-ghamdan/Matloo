use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use rusqlite::{Connection, params};
use tauri::{AppHandle, Manager};

use crate::error::AppError;

static STORAGE_ROOT: OnceLock<PathBuf> = OnceLock::new();

/// Initializes and returns the unified Matloo storage root directory.
/// - Desktop: `app.path().app_config_dir()` (e.g., `$XDG_CONFIG_HOME/com.matloo.quran`).
/// - Android: `getExternalFilesDir(null)` (`Android/data/com.matloo.quran/files`) when available
///   via `TasmeePlugin`, falling back to `app.path().app_data_dir()`.
pub(crate) fn init_storage_root(app: &AppHandle) -> Result<PathBuf, AppError> {
    if let Some(existing) = STORAGE_ROOT.get() {
        return Ok(existing.clone());
    }

    let root = resolve_platform_root(app)?;
    fs::create_dir_all(&root)?;
    let _ = STORAGE_ROOT.set(root.clone());
    Ok(STORAGE_ROOT.get().cloned().unwrap_or(root))
}

/// Returns the unified storage root, lazily resolving it if called before `init_storage_root`
/// (e.g., from a URI scheme protocol handler).
pub(crate) fn storage_root(app: &AppHandle) -> Result<PathBuf, AppError> {
    if let Some(existing) = STORAGE_ROOT.get() {
        return Ok(existing.clone());
    }
    init_storage_root(app)
}

pub(crate) fn resources_dir(app: &AppHandle) -> Result<PathBuf, AppError> {
    Ok(storage_root(app)?.join("resources"))
}

pub(crate) fn recitations_dir(app: &AppHandle) -> Result<PathBuf, AppError> {
    Ok(storage_root(app)?.join("recitations"))
}

pub(crate) fn sessions_dir(app: &AppHandle) -> Result<PathBuf, AppError> {
    Ok(storage_root(app)?.join("sessions"))
}

pub(crate) fn cache_dir(app: &AppHandle) -> Result<PathBuf, AppError> {
    Ok(storage_root(app)?.join("cache"))
}

#[cfg(desktop)]
pub(crate) fn webview_dir(app: &AppHandle) -> Result<PathBuf, AppError> {
    Ok(storage_root(app)?.join("webview"))
}

fn resolve_platform_root(app: &AppHandle) -> Result<PathBuf, AppError> {
    #[cfg(target_os = "android")]
    {
        if let Some(path) = try_android_external_files_dir(app) {
            return Ok(path);
        }
        return app
            .path()
            .app_data_dir()
            .map_err(|e| AppError::Io(io::Error::other(e.to_string())));
    }

    #[cfg(not(target_os = "android"))]
    {
        app.path()
            .app_config_dir()
            .map_err(|e| AppError::Io(io::Error::other(e.to_string())))
    }
}

#[cfg(target_os = "android")]
fn try_android_external_files_dir(app: &AppHandle) -> Option<PathBuf> {
    #[derive(serde::Deserialize)]
    struct ExternalDirResponse {
        path: Option<String>,
    }

    let handle = app.try_state::<tauri_plugin_tasmee_android::TasmeeAndroid>()?;
    let resp: ExternalDirResponse = handle
        .run("getExternalFilesDir", serde_json::json!({}))
        .ok()?;
    let raw = resp.path?;
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    Some(PathBuf::from(trimmed))
}

/// Safely migrates legacy storage entries into `root` without overwriting existing data.
pub(crate) fn migrate_legacy_storage(app: &AppHandle, root: &Path) {
    let old_app_data = app.path().app_data_dir().ok();
    let old_legacy_config = app.path().config_dir().ok().map(|p| p.join("matloo"));

    if let Some(ref old_data) = old_app_data
        && old_data != root
    {
        migrate_db_with_sidecars(&old_data.join("matloo.db"), &root.join("matloo.db"));
        migrate_db_with_sidecars(
            &old_data.join("audio_cache.db"),
            &root.join("audio_cache.db"),
        );
        migrate_path_if_missing(&old_data.join("recitations"), &root.join("recitations"));
        migrate_path_if_missing(&old_data.join("tajweedformer"), &root.join("tajweedformer"));
    }

    if let Some(ref old_cfg) = old_legacy_config
        && old_cfg != root
    {
        migrate_path_if_missing(&old_cfg.join("resources"), &root.join("resources"));
        migrate_path_if_missing(&old_cfg.join("sessions"), &root.join("sessions"));
        #[cfg(desktop)]
        migrate_path_if_missing(&old_cfg.join("webview"), &root.join("webview"));
    }
}

/// Rewrites `tasmee_sessions.audio_path` rows that still reference legacy `sessions` dirs.
pub(crate) fn rewrite_legacy_session_audio_paths(
    app: &AppHandle,
    conn: &Connection,
    new_sessions_dir: &Path,
) -> Result<(), AppError> {
    let mut legacy_prefixes: Vec<PathBuf> = Vec::new();
    if let Ok(cfg) = app.path().config_dir() {
        let p = cfg.join("matloo").join("sessions");
        if p != new_sessions_dir {
            legacy_prefixes.push(p);
        }
    }
    if let Ok(data) = app.path().app_data_dir() {
        let p = data.join("sessions");
        if p != new_sessions_dir {
            legacy_prefixes.push(p);
        }
    }
    if legacy_prefixes.is_empty() {
        return Ok(());
    }

    let mut stmt = conn.prepare(
        "SELECT id, audio_path FROM tasmee_sessions WHERE audio_path IS NOT NULL AND audio_path != ''",
    )?;
    let rows: Vec<(i64, String)> = stmt
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .filter_map(Result::ok)
        .collect();
    drop(stmt);

    for (id, current) in rows {
        let current_path = Path::new(&current);
        for old_prefix in &legacy_prefixes {
            if let Ok(rel) = current_path.strip_prefix(old_prefix) {
                let updated = new_sessions_dir.join(rel);
                if updated.exists() {
                    let updated_str = updated.to_string_lossy().to_string();
                    conn.execute(
                        "UPDATE tasmee_sessions SET audio_path = ?2 WHERE id = ?1",
                        params![id, updated_str],
                    )?;
                }
                break;
            }
        }
    }
    Ok(())
}

fn migrate_db_with_sidecars(src_db: &Path, dst_db: &Path) {
    if !src_db.exists() || dst_db.exists() {
        return;
    }
    if let Some(parent) = dst_db.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if migrate_file_or_dir(src_db, dst_db).is_ok() {
        for suffix in ["-wal", "-shm"] {
            let src_side = PathBuf::from(format!("{}{suffix}", src_db.to_string_lossy()));
            let dst_side = PathBuf::from(format!("{}{suffix}", dst_db.to_string_lossy()));
            if src_side.exists() && !dst_side.exists() {
                let _ = migrate_file_or_dir(&src_side, &dst_side);
            }
        }
    }
}

fn migrate_path_if_missing(src: &Path, dst: &Path) {
    if !src.exists() || dst.exists() {
        return;
    }
    if let Some(parent) = dst.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Err(err) = migrate_file_or_dir(src, dst) {
        log::warn!(
            "storage migration skipped for {} -> {}: {err}",
            src.display(),
            dst.display()
        );
    }
}

fn migrate_file_or_dir(src: &Path, dst: &Path) -> io::Result<()> {
    match fs::rename(src, dst) {
        Ok(()) => Ok(()),
        Err(_) => {
            if src.is_dir() {
                copy_dir_recursive(src, dst)
            } else {
                fs::copy(src, dst)?;
                Ok(())
            }
        }
    }
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> io::Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        let dst_path = dst.join(entry.file_name());
        if file_type.is_dir() {
            copy_dir_recursive(&entry.path(), &dst_path)?;
        } else {
            fs::copy(entry.path(), &dst_path)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(tag: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("matloo_storage_test_{tag}_{nanos}"));
        fs::create_dir_all(&dir).expect("mkdir");
        dir
    }

    #[test]
    fn migrate_path_preserves_existing_destination() {
        let base = temp_dir("preserve");
        let src = base.join("src");
        let dst = base.join("dst");
        fs::write(&src, b"old").unwrap();
        fs::write(&dst, b"new").unwrap();
        migrate_path_if_missing(&src, &dst);
        assert_eq!(fs::read(&dst).unwrap(), b"new");
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn migrate_db_copies_sidecars_when_missing_at_target() {
        let base = temp_dir("sidecars");
        let src_dir = base.join("old");
        let dst_dir = base.join("new");
        fs::create_dir_all(&src_dir).unwrap();
        fs::write(src_dir.join("matloo.db"), b"db").unwrap();
        fs::write(src_dir.join("matloo.db-wal"), b"wal").unwrap();
        fs::write(src_dir.join("matloo.db-shm"), b"shm").unwrap();
        migrate_db_with_sidecars(&src_dir.join("matloo.db"), &dst_dir.join("matloo.db"));
        assert_eq!(fs::read(dst_dir.join("matloo.db")).unwrap(), b"db");
        assert_eq!(fs::read(dst_dir.join("matloo.db-wal")).unwrap(), b"wal");
        assert_eq!(fs::read(dst_dir.join("matloo.db-shm")).unwrap(), b"shm");
        let _ = fs::remove_dir_all(&base);
    }
}
