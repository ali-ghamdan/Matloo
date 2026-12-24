use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_fs::{FsExt, OpenOptions};
use zip::write::SimpleFileOptions;

use crate::audio_cache::{AudioCacheDb, init_audio_cache_db};
use crate::commands::resources::resources_root_dir;
use crate::db::migrations::run_migrations;
use crate::db::unix_timestamp_secs;
use crate::error::AppError;

const BACKUP_FORMAT: &str = "matloo-backup";
const BACKUP_VERSION: u32 = 1;
const MAX_BACKUP_ENTRIES: usize = 50_000;
const MAX_BACKUP_ENTRY_NAME_BYTES: usize = 1024;
const MAX_BACKUP_UNCOMPRESSED_BYTES: u64 = 8 * 1024 * 1024 * 1024;

const MAIN_TABLES_CHILD_FIRST: &[&str] = &[
    "tasmee_events",
    "weak_spots",
    "tasmee_sessions",
    "bookmark_items",
    "bookmarks",
    "app_state",
];
const MAIN_TABLES_PARENT_FIRST: &[&str] = &[
    "bookmarks",
    "bookmark_items",
    "app_state",
    "tasmee_sessions",
    "tasmee_events",
    "weak_spots",
];
const AUDIO_TABLES: &[&str] = &[
    "sync_meta",
    "reciters",
    "recitations",
    "surah_files",
    "timings_cache",
    "audio_prefs",
    "offline_recitations",
    "offline_surahs",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackupManifest {
    format: String,
    version: u32,
    created_at: i64,
    app_version: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupRestoreSummary {
    pub bookmarks: i64,
    pub tasmee_sessions: i64,
    pub weak_spots: i64,
    pub files_restored: usize,
}

fn backup_work_dir() -> PathBuf {
    std::env::temp_dir().join(format!(
        "matloo-backup-{}-{}",
        std::process::id(),
        unix_timestamp_secs()
    ))
}

fn snapshot_sqlite(conn: &Connection, target: &Path) -> Result<(), AppError> {
    if target.exists() {
        fs::remove_file(target)?;
    }
    let escaped = target.to_string_lossy().replace('\'', "''");
    conn.execute_batch(&format!("VACUUM INTO '{escaped}'"))?;
    Ok(())
}

fn zip_error(error: zip::result::ZipError) -> AppError {
    AppError::Validation(format!("zip archive error: {error}"))
}

fn add_file_to_zip(
    writer: &mut zip::ZipWriter<File>,
    archive_path: &str,
    source: &Path,
    options: SimpleFileOptions,
) -> Result<(), AppError> {
    writer.start_file(archive_path, options).map_err(zip_error)?;
    let mut file = File::open(source)?;
    io::copy(&mut file, writer)?;
    Ok(())
}

fn add_dir_to_zip(
    writer: &mut zip::ZipWriter<File>,
    root: &Path,
    prefix: &str,
    options: SimpleFileOptions,
) -> Result<(), AppError> {
    if !root.is_dir() {
        return Ok(());
    }
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for entry in fs::read_dir(&dir)? {
            let entry = entry?;
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
            } else if path.is_file() {
                if path
                    .file_name()
                    .and_then(|name| name.to_str())
                    .is_some_and(|name| name.ends_with(".part"))
                {
                    continue;
                }
                let rel = path
                    .strip_prefix(root)
                    .map_err(|_| AppError::Validation("backup path escaped its root".into()))?;
                let rel = rel.to_string_lossy().replace('\\', "/");
                add_file_to_zip(writer, &format!("{prefix}/{rel}"), &path, options)?;
            }
        }
    }
    Ok(())
}

fn copy_zip_entry_limited(
    reader: &mut impl Read,
    writer: &mut impl Write,
    max_bytes: u64,
) -> Result<u64, AppError> {
    let mut buffer = [0u8; 64 * 1024];
    let mut written = 0u64;
    loop {
        let read = reader.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        let next = written.saturating_add(read as u64);
        if next > max_bytes {
            return Err(AppError::Validation(
                "backup archive exceeds safe extraction limits".into(),
            ));
        }
        writer.write_all(&buffer[..read])?;
        written = next;
    }
    Ok(written)
}

fn is_allowed_backup_zip_path(name: &str) -> bool {
    if name.contains('\\') || name.split('/').any(|seg| seg == "..") {
        return false;
    }
    name == "manifest.json"
        || name == "db/matloo.db"
        || name == "db/audio_cache.db"
        || name.starts_with("files/")
}

fn extract_backup_archive(archive_path: &Path, target_dir: &Path) -> Result<usize, AppError> {
    let file = File::open(archive_path)?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|e| AppError::Validation(format!("invalid backup archive: {e}")))?;
    if archive.len() > MAX_BACKUP_ENTRIES {
        return Err(AppError::Validation(
            "backup archive contains too many entries".into(),
        ));
    }
    let mut files_extracted = 0usize;
    let mut total_uncompressed = 0u64;
    for index in 0..archive.len() {
        let mut entry = archive
            .by_index(index)
            .map_err(|e| AppError::Validation(format!("failed reading backup entry: {e}")))?;
        if entry.name().len() > MAX_BACKUP_ENTRY_NAME_BYTES {
            return Err(AppError::Validation(
                "backup entry name is too long".into(),
            ));
        }
        let Some(enclosed) = entry.enclosed_name() else {
            return Err(AppError::Validation(
                "backup archive contains unsafe path traversal".into(),
            ));
        };
        let rel = enclosed.to_string_lossy().replace('\\', "/");
        if !is_allowed_backup_zip_path(&rel) {
            return Err(AppError::Validation(format!(
                "unexpected backup entry: {rel}"
            )));
        }
        if entry.is_dir() {
            fs::create_dir_all(target_dir.join(&enclosed))?;
            continue;
        }
        if entry.size() > MAX_BACKUP_UNCOMPRESSED_BYTES.saturating_sub(total_uncompressed) {
            return Err(AppError::Validation(
                "backup archive exceeds safe extraction limits".into(),
            ));
        }
        let out_path = target_dir.join(&enclosed);
        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent)?;
        }
        let mut out_file = File::create(&out_path)?;
        let written = copy_zip_entry_limited(
            &mut entry,
            &mut out_file,
            MAX_BACKUP_UNCOMPRESSED_BYTES.saturating_sub(total_uncompressed),
        )?;
        total_uncompressed = total_uncompressed.saturating_add(written);
        files_extracted += 1;
    }
    Ok(files_extracted)
}

fn parse_backup_manifest(path: &Path) -> Result<BackupManifest, AppError> {
    let raw = fs::read_to_string(path)?;
    let manifest: BackupManifest = serde_json::from_str(&raw)
        .map_err(|e| AppError::Validation(format!("invalid backup manifest: {e}")))?;
    if manifest.format != BACKUP_FORMAT || manifest.version != BACKUP_VERSION {
        return Err(AppError::Validation(
            "unsupported backup format or version".into(),
        ));
    }
    Ok(manifest)
}

fn validate_restored_databases(staging: &Path) -> Result<(), AppError> {
    let main_db = staging.join("db/matloo.db");
    let audio_db = staging.join("db/audio_cache.db");
    if !main_db.is_file() || !audio_db.is_file() {
        return Err(AppError::Validation(
            "backup is missing database snapshots".into(),
        ));
    }
    let mut conn = Connection::open(&main_db)?;
    run_migrations(&mut conn)?;
    let integrity: String = conn.query_row("PRAGMA integrity_check", [], |row| row.get(0))?;
    if integrity != "ok" {
        return Err(AppError::Validation(format!(
            "backup database failed integrity check: {integrity}"
        )));
    }
    drop(conn);

    let audio_conn = init_audio_cache_db(&audio_db)?;
    let audio_integrity: String =
        audio_conn.query_row("PRAGMA integrity_check", [], |row| row.get(0))?;
    if audio_integrity != "ok" {
        return Err(AppError::Validation(format!(
            "backup audio database failed integrity check: {audio_integrity}"
        )));
    }
    Ok(())
}

fn restore_database_tables(
    conn: &mut Connection,
    backup_path: &Path,
    delete_order: &[&str],
    insert_order: &[&str],
) -> Result<(), AppError> {
    let escaped = backup_path.to_string_lossy().replace('\'', "''");
    conn.execute_batch(&format!("ATTACH DATABASE '{escaped}' AS backup"))?;
    let result = (|| -> Result<(), AppError> {
        let tx = conn.transaction()?;
        for table in delete_order {
            tx.execute(&format!("DELETE FROM main.{table}"), [])?;
        }
        for table in insert_order {
            tx.execute(
                &format!("INSERT INTO main.{table} SELECT * FROM backup.{table}"),
                [],
            )?;
        }
        tx.commit()?;
        Ok(())
    })();
    let detach = conn.execute_batch("DETACH DATABASE backup");
    result?;
    detach?;
    Ok(())
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), AppError> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let path = entry.path();
        let out = dst.join(entry.file_name());
        if path.is_dir() {
            copy_dir_recursive(&path, &out)?;
        } else {
            fs::copy(&path, &out)?;
        }
    }
    Ok(())
}

fn replace_dir_from_backup(
    staging: &Path,
    target_root: &Path,
    name: &str,
    changed_ts: i64,
) -> Result<bool, AppError> {
    let staged = staging.join("files").join(name);
    if !staged.is_dir() {
        return Ok(false);
    }
    if let Some(parent) = target_root.parent() {
        fs::create_dir_all(parent)?;
    }
    let old_backup = target_root.with_file_name(format!(
        "{}.restore-backup-{changed_ts}",
        target_root
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or("dir")
    ));
    if old_backup.exists() {
        fs::remove_dir_all(&old_backup)?;
    }
    if target_root.exists() {
        fs::rename(target_root, &old_backup)?;
    }
    if let Err(error) = copy_dir_recursive(&staged, target_root) {
        let _ = fs::remove_dir_all(target_root);
        if old_backup.exists() {
            let _ = fs::rename(&old_backup, target_root);
        }
        return Err(error);
    }
    if old_backup.exists() {
        let _ = fs::remove_dir_all(&old_backup);
    }
    Ok(true)
}

#[tauri::command]
pub async fn export_backup_zip(
    app: tauri::AppHandle,
    db: tauri::State<'_, Mutex<Connection>>,
    audio_db: tauri::State<'_, AudioCacheDb>,
) -> Result<Option<String>, AppError> {
    let default_name = format!("matloo-backup-{}.zip", unix_timestamp_secs());
    let dialog_app = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        dialog_app
            .dialog()
            .file()
            .set_file_name(&default_name)
            .add_filter("Matloo Backup", &["zip"])
            .blocking_save_file()
    })
    .await
    .map_err(|e| AppError::Validation(e.to_string()))?;
    let Some(file_path) = picked else {
        return Ok(None);
    };

    let work_dir = backup_work_dir();
    if work_dir.exists() {
        let _ = fs::remove_dir_all(&work_dir);
    }
    fs::create_dir_all(&work_dir)?;
    let db_snapshot = work_dir.join("matloo.db");
    let audio_snapshot = work_dir.join("audio_cache.db");
    {
        let conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
        snapshot_sqlite(&conn, &db_snapshot)?;
    }
    {
        let audio_conn = audio_db.0.lock().map_err(|_| AppError::LockPoisoned)?;
        snapshot_sqlite(&audio_conn, &audio_snapshot)?;
    }

    let resources_root = resources_root_dir(&app)?;
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::Io(io::Error::other(e.to_string())))?;
    let recitations_root = app_data_dir.join("recitations");
    let sessions_root = app
        .path()
        .config_dir()
        .map_err(|e| AppError::Io(io::Error::other(e.to_string())))?
        .join("matloo")
        .join("sessions");

    let zip_path = work_dir.join("backup.zip");
    let manifest = BackupManifest {
        format: BACKUP_FORMAT.to_string(),
        version: BACKUP_VERSION,
        created_at: unix_timestamp_secs(),
        app_version: env!("CARGO_PKG_VERSION").to_string(),
    };
    let manifest_json = serde_json::to_vec_pretty(&manifest)?;

    let zip_path_for_task = zip_path.clone();
    let db_snapshot_for_task = db_snapshot.clone();
    let audio_snapshot_for_task = audio_snapshot.clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<(), AppError> {
        let file = File::create(&zip_path_for_task)?;
        let mut writer = zip::ZipWriter::new(file);
        let options =
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        writer.start_file("manifest.json", options).map_err(zip_error)?;
        writer.write_all(&manifest_json)?;
        add_file_to_zip(&mut writer, "db/matloo.db", &db_snapshot_for_task, options)?;
        add_file_to_zip(
            &mut writer,
            "db/audio_cache.db",
            &audio_snapshot_for_task,
            options,
        )?;
        add_dir_to_zip(&mut writer, &resources_root, "files/resources", options)?;
        add_dir_to_zip(&mut writer, &recitations_root, "files/recitations", options)?;
        add_dir_to_zip(&mut writer, &sessions_root, "files/sessions", options)?;
        writer.finish().map_err(zip_error)?;
        Ok(())
    })
    .await
    .map_err(|e| AppError::Validation(e.to_string()))??;

    let display_path = file_path.to_string();
    let mut options = OpenOptions::new();
    options.write(true).create(true).truncate(true);
    let mut destination = app
        .fs()
        .open(file_path, options)
        .map_err(|e| AppError::Validation(e.to_string()))?;
    let mut zip_file = File::open(&zip_path)?;
    io::copy(&mut zip_file, &mut destination)?;
    let _ = fs::remove_dir_all(&work_dir);
    Ok(Some(display_path))
}

#[tauri::command]
pub async fn restore_backup_zip(
    app: tauri::AppHandle,
    db: tauri::State<'_, Mutex<Connection>>,
    audio_db: tauri::State<'_, AudioCacheDb>,
) -> Result<Option<BackupRestoreSummary>, AppError> {
    let dialog_app = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        dialog_app
            .dialog()
            .file()
            .add_filter("Matloo Backup", &["zip"])
            .blocking_pick_file()
    })
    .await
    .map_err(|e| AppError::Validation(e.to_string()))?;
    let Some(file_path) = picked else {
        return Ok(None);
    };

    let work_dir = backup_work_dir();
    if work_dir.exists() {
        let _ = fs::remove_dir_all(&work_dir);
    }
    fs::create_dir_all(&work_dir)?;
    let archive_path = work_dir.join("selected.zip");
    {
        let mut options = OpenOptions::new();
        options.read(true);
        let mut source = app
            .fs()
            .open(file_path, options)
            .map_err(|e| AppError::Validation(e.to_string()))?;
        let mut destination = File::create(&archive_path)?;
        io::copy(&mut source, &mut destination)?;
    }
    let staging = work_dir.join("staging");
    fs::create_dir_all(&staging)?;

    let extraction = (|| -> Result<BackupRestoreSummary, AppError> {
        extract_backup_archive(&archive_path, &staging)?;
        parse_backup_manifest(&staging.join("manifest.json"))?;
        validate_restored_databases(&staging)?;

        let changed_ts = unix_timestamp_secs();
        let resources_root = resources_root_dir(&app)?;
        let app_data_dir = app
            .path()
            .app_data_dir()
            .map_err(|e| AppError::Io(io::Error::other(e.to_string())))?;
        let recitations_root = app_data_dir.join("recitations");
        let sessions_root = app
            .path()
            .config_dir()
            .map_err(|e| AppError::Io(io::Error::other(e.to_string())))?
            .join("matloo")
            .join("sessions");

        {
            let mut conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
            restore_database_tables(
                &mut conn,
                &staging.join("db/matloo.db"),
                MAIN_TABLES_CHILD_FIRST,
                MAIN_TABLES_PARENT_FIRST,
            )?;
        }
        {
            let mut audio_conn = audio_db.0.lock().map_err(|_| AppError::LockPoisoned)?;
            restore_database_tables(
                &mut audio_conn,
                &staging.join("db/audio_cache.db"),
                AUDIO_TABLES,
                AUDIO_TABLES,
            )?;
        }

        let mut files_restored = 0usize;
        if replace_dir_from_backup(&staging, &resources_root, "resources", changed_ts)? {
            files_restored += 1;
        }
        if replace_dir_from_backup(&staging, &recitations_root, "recitations", changed_ts)? {
            files_restored += 1;
        }
        if replace_dir_from_backup(&staging, &sessions_root, "sessions", changed_ts)? {
            files_restored += 1;
        }

        let conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
        let bookmarks: i64 = conn.query_row("SELECT COUNT(*) FROM bookmarks", [], |row| row.get(0))?;
        let tasmee_sessions: i64 =
            conn.query_row("SELECT COUNT(*) FROM tasmee_sessions", [], |row| row.get(0))?;
        let weak_spots: i64 =
            conn.query_row("SELECT COUNT(*) FROM weak_spots", [], |row| row.get(0))?;
        Ok(BackupRestoreSummary {
            bookmarks,
            tasmee_sessions,
            weak_spots,
            files_restored,
        })
    })();
    let _ = fs::remove_dir_all(&work_dir);
    extraction.map(Some)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backup_zip_paths_are_restricted() {
        assert!(is_allowed_backup_zip_path("manifest.json"));
        assert!(is_allowed_backup_zip_path("db/matloo.db"));
        assert!(is_allowed_backup_zip_path("db/audio_cache.db"));
        assert!(is_allowed_backup_zip_path("files/recitations/x.mp3"));
        assert!(!is_allowed_backup_zip_path("other.txt"));
        assert!(!is_allowed_backup_zip_path("db/../secret"));
    }

    #[test]
    fn backup_manifest_rejects_unknown_format() {
        let dir = std::env::temp_dir().join(format!(
            "matloo_manifest_test_{}",
            unix_timestamp_secs()
        ));
        fs::create_dir_all(&dir).expect("create temp dir");
        let path = dir.join("manifest.json");
        fs::write(
            &path,
            r#"{"format":"other","version":1,"createdAt":0,"appVersion":"0.4.0"}"#,
        )
        .expect("write manifest");
        assert!(parse_backup_manifest(&path).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    fn unique_test_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "matloo_backup_{label}_{}_{}",
            std::process::id(),
            unix_timestamp_secs()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create test dir");
        dir
    }

    fn write_zip_entries(archive_path: &Path, entries: &[(&str, &[u8])]) {
        let file = File::create(archive_path).expect("create zip");
        let mut zip = zip::ZipWriter::new(file);
        let opts = SimpleFileOptions::default();
        for (name, bytes) in entries {
            zip.start_file(*name, opts).expect("start zip entry");
            zip.write_all(bytes).expect("write zip entry");
        }
        zip.finish().expect("finish zip");
    }

    #[test]
    fn backup_manifest_rejects_unsupported_version() {
        let dir = unique_test_dir("bad_version");
        let path = dir.join("manifest.json");
        fs::write(
            &path,
            r#"{"format":"matloo-backup","version":99,"createdAt":0,"appVersion":"0.4.0"}"#,
        )
        .expect("write manifest");
        assert!(parse_backup_manifest(&path).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn backup_extract_rejects_malformed_zip_and_path_traversal() {
        let dir = unique_test_dir("bad_zip");
        let bad_zip = dir.join("corrupt.zip");
        fs::write(&bad_zip, b"not-a-valid-zip").expect("write corrupt zip");
        assert!(extract_backup_archive(&bad_zip, &dir.join("out1")).is_err());

        let trav_zip = dir.join("trav.zip");
        write_zip_entries(&trav_zip, &[("files/resources/../../evil.txt", b"boom")]);
        assert!(extract_backup_archive(&trav_zip, &dir.join("out2")).is_err());
        assert!(!is_allowed_backup_zip_path("/tmp/evil.txt"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn backup_round_trip_restores_databases_and_files_and_rejects_corrupt_db() {
        let dir = unique_test_dir("round_trip");
        let src_main_path = dir.join("src_matloo.db");
        let src_audio_path = dir.join("src_audio.db");
        let archive_path = dir.join("backup.zip");
        let staging = dir.join("staging");

        // Build source main & audio DBs with real migrations
        let mut src_main = Connection::open(&src_main_path).expect("open src main");
        run_migrations(&mut src_main).expect("migrate src main");
        src_main
            .execute(
                "INSERT INTO app_state (key, value, updated_at) VALUES ('last_page', '42', 1700000000)",
                [],
            )
            .expect("insert app_state");
        drop(src_main);

        let src_audio = init_audio_cache_db(&src_audio_path).expect("migrate src audio");
        drop(src_audio);

        let manifest = serde_json::to_vec(&BackupManifest {
            format: BACKUP_FORMAT.to_string(),
            version: BACKUP_VERSION,
            created_at: unix_timestamp_secs(),
            app_version: "0.4.0".to_string(),
        })
        .expect("serialize manifest");

        write_zip_entries(
            &archive_path,
            &[
                ("manifest.json", &manifest),
                ("db/matloo.db", &fs::read(&src_main_path).expect("read src main")),
                ("db/audio_cache.db", &fs::read(&src_audio_path).expect("read src audio")),
                ("files/resources/sample.txt", b"matloo-resource-data"),
            ],
        );

        // Extract, validate, and restore into fresh DBs
        fs::create_dir_all(&staging).expect("create staging");
        extract_backup_archive(&archive_path, &staging).expect("extract");
        parse_backup_manifest(&staging.join("manifest.json")).expect("parse manifest");
        validate_restored_databases(&staging).expect("validate dbs");

        let mut dst_main = Connection::open(dir.join("dst_matloo.db")).expect("open dst main");
        run_migrations(&mut dst_main).expect("migrate dst main");
        restore_database_tables(
            &mut dst_main,
            &staging.join("db/matloo.db"),
            MAIN_TABLES_CHILD_FIRST,
            MAIN_TABLES_PARENT_FIRST,
        )
        .expect("restore main");
        let page: String = dst_main
            .query_row(
                "SELECT value FROM app_state WHERE key = 'last_page'",
                [],
                |row| row.get(0),
            )
            .expect("query restored last_page");
        assert_eq!(page, "42");

        let dst_resources = dir.join("dst_resources");
        assert!(replace_dir_from_backup(&staging, &dst_resources, "resources", 1).expect("replace"));
        assert_eq!(
            fs::read(dst_resources.join("sample.txt")).expect("read restored file"),
            b"matloo-resource-data"
        );

        // Missing backup subdir leaves existing data untouched
        assert!(
            !replace_dir_from_backup(&staging, &dst_resources, "recitations", 2)
                .expect("missing subdir ok")
        );
        assert!(dst_resources.join("sample.txt").exists());

        // Corrupt SQLite payload fails validation before touching destination DB
        let corrupt_staging = dir.join("corrupt_staging");
        fs::create_dir_all(corrupt_staging.join("db")).expect("create corrupt db dir");
        fs::write(corrupt_staging.join("db/matloo.db"), b"not sqlite").expect("write corrupt main");
        fs::write(corrupt_staging.join("db/audio_cache.db"), b"not sqlite")
            .expect("write corrupt audio");
        assert!(validate_restored_databases(&corrupt_staging).is_err());

        let _ = fs::remove_dir_all(&dir);
    }
}
