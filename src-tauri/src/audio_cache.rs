use std::fs;
use std::path::Path;
use std::sync::Mutex;

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};

use crate::db::{configure_pragmas, unix_timestamp_secs};
use crate::error::AppError;

pub struct AudioCacheDb(pub Mutex<Connection>);

impl AudioCacheDb {
    pub fn new(conn: Connection) -> Self {
        Self(Mutex::new(conn))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedRecitationDto {
    pub code: String,
    pub id: i64,
    pub reciter_code: String,
    pub reciter_name: String,
    pub reciter_image_url: Option<String>,
    pub riwayah_code: String,
    pub riwayah_name: String,
    pub qiraah_code: Option<String>,
    pub style: Option<String>,
    pub has_ayah_timings: bool,
    pub coverage_json: String,
    pub audio_json: String,
    pub updated_at: Option<String>,
    pub is_favorite: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedSurahFileDto {
    pub recitation_code: String,
    pub surah: u16,
    pub duration_ms: Option<i64>,
    pub timings_json: String,
    pub files_json: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedTimingsDto {
    pub recitation_code: String,
    pub surah: u16,
    pub level: String,
    pub complete: bool,
    pub payload_json: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AudioPrefsDto {
    pub last_recitation_code: Option<String>,
    pub last_start_surah: Option<u16>,
    pub last_start_ayah: Option<u16>,
    pub last_end_surah: Option<u16>,
    pub last_end_ayah: Option<u16>,
    pub preferred_offline_tier: Option<String>,
    pub auto_follow: Option<bool>,
    pub hifz_ayah_repeat: Option<i32>,
    pub hifz_range_repeat: Option<i32>,
    pub hifz_pause_after_verse: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OfflineRecitationDto {
    pub recitation_code: String,
    pub tier: String,
    pub surah_count: u16,
    pub total_bytes: u64,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OfflineSurahStatusDto {
    pub surah: u16,
    pub status: String,
    pub bytes: u64,
}

pub fn init_audio_cache_db(db_path: &Path) -> Result<Connection, AppError> {
    if let Some(parent) = db_path.parent() {
        fs::create_dir_all(parent)?;
    }
    let conn = Connection::open(db_path)?;
    configure_pragmas(&conn)?;
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS sync_meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS reciters (
            code TEXT PRIMARY KEY,
            id INTEGER NOT NULL,
            name TEXT NOT NULL,
            name_latin TEXT,
            image_url TEXT,
            recitation_count INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT
        );
        CREATE TABLE IF NOT EXISTS recitations (
            code TEXT PRIMARY KEY,
            id INTEGER NOT NULL,
            reciter_code TEXT NOT NULL,
            reciter_name TEXT NOT NULL,
            riwayah_code TEXT NOT NULL,
            riwayah_name TEXT NOT NULL,
            qiraah_code TEXT,
            style TEXT,
            has_ayah_timings INTEGER NOT NULL DEFAULT 1,
            coverage_json TEXT NOT NULL,
            audio_json TEXT NOT NULL,
            updated_at TEXT,
            is_favorite INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_recitations_riwayah
            ON recitations (riwayah_code);
        CREATE INDEX IF NOT EXISTS idx_recitations_reciter
            ON recitations (reciter_code);
        CREATE TABLE IF NOT EXISTS surah_files (
            recitation_code TEXT NOT NULL,
            surah INTEGER NOT NULL,
            duration_ms INTEGER,
            timings_json TEXT NOT NULL,
            files_json TEXT NOT NULL,
            updated_at INTEGER NOT NULL,
            PRIMARY KEY (recitation_code, surah)
        );
        CREATE TABLE IF NOT EXISTS timings_cache (
            recitation_code TEXT NOT NULL,
            surah INTEGER NOT NULL,
            level TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            complete INTEGER NOT NULL DEFAULT 1,
            updated_at INTEGER NOT NULL,
            PRIMARY KEY (recitation_code, surah, level)
        );
        CREATE TABLE IF NOT EXISTS audio_prefs (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS offline_recitations (
            recitation_code TEXT NOT NULL,
            tier TEXT NOT NULL,
            surah_count INTEGER NOT NULL DEFAULT 0,
            total_bytes INTEGER NOT NULL DEFAULT 0,
            status TEXT NOT NULL,
            updated_at INTEGER NOT NULL,
            PRIMARY KEY (recitation_code, tier)
        );
        CREATE TABLE IF NOT EXISTS offline_surahs (
            recitation_code TEXT NOT NULL,
            tier TEXT NOT NULL,
            surah INTEGER NOT NULL,
            bytes INTEGER NOT NULL DEFAULT 0,
            ext TEXT NOT NULL DEFAULT 'mp3',
            updated_at INTEGER NOT NULL,
            PRIMARY KEY (recitation_code, tier, surah)
        );",
    )?;
    Ok(conn)
}

pub fn get_sync_meta(conn: &Connection, key: &str) -> Result<Option<String>, AppError> {
    Ok(conn
        .query_row(
            "SELECT value FROM sync_meta WHERE key = ?1",
            params![key],
            |row| row.get(0),
        )
        .optional()?)
}

pub fn set_sync_meta(conn: &Connection, key: &str, value: &str) -> Result<(), AppError> {
    let now = unix_timestamp_secs();
    conn.execute(
        "INSERT INTO sync_meta (key, value, updated_at)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        params![key, value, now],
    )?;
    Ok(())
}

pub fn list_cached_recitations(conn: &Connection) -> Result<Vec<CachedRecitationDto>, AppError> {
    let mut stmt = conn.prepare(
        "SELECT r.code, r.id, r.reciter_code, r.reciter_name, rec.image_url,
                r.riwayah_code, r.riwayah_name, r.qiraah_code, r.style,
                r.has_ayah_timings, r.coverage_json, r.audio_json,
                r.updated_at, r.is_favorite
         FROM recitations r
         LEFT JOIN reciters rec ON rec.code = r.reciter_code
         WHERE r.has_ayah_timings = 1
         ORDER BY r.is_favorite DESC, r.reciter_name ASC, r.code ASC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(CachedRecitationDto {
            code: row.get(0)?,
            id: row.get(1)?,
            reciter_code: row.get(2)?,
            reciter_name: row.get(3)?,
            reciter_image_url: row.get(4)?,
            riwayah_code: row.get(5)?,
            riwayah_name: row.get(6)?,
            qiraah_code: row.get(7)?,
            style: row.get(8)?,
            has_ayah_timings: row.get::<_, i64>(9)? != 0,
            coverage_json: row.get(10)?,
            audio_json: row.get(11)?,
            updated_at: row.get(12)?,
            is_favorite: row.get::<_, i64>(13)? != 0,
        })
    })?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

pub fn list_cached_surah_files(
    conn: &Connection,
    recitation_code: &str,
) -> Result<Vec<CachedSurahFileDto>, AppError> {
    let mut stmt = conn.prepare(
        "SELECT recitation_code, surah, duration_ms, timings_json, files_json
         FROM surah_files
         WHERE recitation_code = ?1
         ORDER BY surah ASC",
    )?;
    let rows = stmt.query_map(params![recitation_code], |row| {
        Ok(CachedSurahFileDto {
            recitation_code: row.get(0)?,
            surah: row.get::<_, u16>(1)?,
            duration_ms: row.get(2)?,
            timings_json: row.get(3)?,
            files_json: row.get(4)?,
        })
    })?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

pub fn get_cached_timings(
    conn: &Connection,
    recitation_code: &str,
    surah: u16,
    level: &str,
) -> Result<Option<CachedTimingsDto>, AppError> {
    Ok(conn
        .query_row(
            "SELECT recitation_code, surah, level, complete, payload_json
             FROM timings_cache
             WHERE recitation_code = ?1 AND surah = ?2 AND level = ?3",
            params![recitation_code, surah, level],
            |row| {
                Ok(CachedTimingsDto {
                    recitation_code: row.get(0)?,
                    surah: row.get(1)?,
                    level: row.get(2)?,
                    complete: row.get::<_, i64>(3)? != 0,
                    payload_json: row.get(4)?,
                })
            },
        )
        .optional()?)
}

pub fn upsert_cached_timings(
    conn: &Connection,
    recitation_code: &str,
    surah: u16,
    level: &str,
    complete: bool,
    payload_json: &str,
) -> Result<(), AppError> {
    let now = unix_timestamp_secs();
    conn.execute(
        "INSERT INTO timings_cache (recitation_code, surah, level, payload_json, complete, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(recitation_code, surah, level) DO UPDATE SET
             payload_json = excluded.payload_json,
             complete = excluded.complete,
             updated_at = excluded.updated_at",
        params![
            recitation_code,
            surah,
            level,
            payload_json,
            if complete { 1 } else { 0 },
            now
        ],
    )?;
    Ok(())
}

pub fn toggle_favorite_recitation(
    conn: &Connection,
    recitation_code: &str,
) -> Result<bool, AppError> {
    let current: Option<i64> = conn
        .query_row(
            "SELECT is_favorite FROM recitations WHERE code = ?1",
            params![recitation_code],
            |row| row.get(0),
        )
        .optional()?;
    let Some(curr) = current else {
        return Err(AppError::NotFound(format!(
            "recitation '{recitation_code}' not found in cache"
        )));
    };
    let next = if curr == 0 { 1 } else { 0 };
    conn.execute(
        "UPDATE recitations SET is_favorite = ?1 WHERE code = ?2",
        params![next, recitation_code],
    )?;
    Ok(next != 0)
}

pub fn set_audio_pref(conn: &Connection, key: &str, value: &str) -> Result<(), AppError> {
    let now = unix_timestamp_secs();
    conn.execute(
        "INSERT INTO audio_prefs (key, value, updated_at)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        params![key, value, now],
    )?;
    Ok(())
}

pub fn get_audio_prefs(conn: &Connection) -> Result<AudioPrefsDto, AppError> {
    let mut stmt = conn.prepare("SELECT key, value FROM audio_prefs")?;
    let rows = stmt.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;
    let mut prefs = AudioPrefsDto::default();
    for row in rows {
        let (k, v) = row?;
        match k.as_str() {
            "last_recitation_code" => prefs.last_recitation_code = Some(v),
            "last_start_surah" => prefs.last_start_surah = v.parse().ok(),
            "last_start_ayah" => prefs.last_start_ayah = v.parse().ok(),
            "last_end_surah" => prefs.last_end_surah = v.parse().ok(),
            "last_end_ayah" => prefs.last_end_ayah = v.parse().ok(),
            "preferred_offline_tier" => prefs.preferred_offline_tier = Some(v),
            "auto_follow" => prefs.auto_follow = Some(v == "true"),
            "hifz_ayah_repeat" => prefs.hifz_ayah_repeat = v.parse().ok(),
            "hifz_range_repeat" => prefs.hifz_range_repeat = v.parse().ok(),
            "hifz_pause_after_verse" => prefs.hifz_pause_after_verse = Some(v),
            _ => {}
        }
    }
    Ok(prefs)
}

pub fn upsert_offline_recitation(
    conn: &Connection,
    recitation_code: &str,
    tier: &str,
    surah_count: u16,
    total_bytes: u64,
    status: &str,
) -> Result<(), AppError> {
    let now = unix_timestamp_secs();
    conn.execute(
        "INSERT INTO offline_recitations (recitation_code, tier, surah_count, total_bytes, status, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(recitation_code, tier) DO UPDATE SET
             surah_count = excluded.surah_count,
             total_bytes = excluded.total_bytes,
             status = excluded.status,
             updated_at = excluded.updated_at",
        params![recitation_code, tier, surah_count, total_bytes as i64, status, now],
    )?;
    Ok(())
}

pub fn list_offline_recitations(conn: &Connection) -> Result<Vec<OfflineRecitationDto>, AppError> {
    let mut stmt = conn.prepare(
        "SELECT recitation_code, tier, surah_count, total_bytes, status
         FROM offline_recitations
         ORDER BY updated_at DESC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(OfflineRecitationDto {
            recitation_code: row.get(0)?,
            tier: row.get(1)?,
            surah_count: row.get(2)?,
            total_bytes: row.get::<_, i64>(3)?.max(0) as u64,
            status: row.get(4)?,
        })
    })?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

pub fn delete_offline_recitation(
    conn: &Connection,
    recitation_code: &str,
    tier: &str,
) -> Result<(), AppError> {
    conn.execute(
        "DELETE FROM offline_recitations WHERE recitation_code = ?1 AND tier = ?2",
        params![recitation_code, tier],
    )?;
    Ok(())
}

pub fn upsert_offline_surah(
    conn: &Connection,
    recitation_code: &str,
    tier: &str,
    surah: u16,
    bytes: u64,
    ext: &str,
) -> Result<(), AppError> {
    let now = unix_timestamp_secs();
    conn.execute(
        "INSERT INTO offline_surahs (recitation_code, tier, surah, bytes, ext, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(recitation_code, tier, surah) DO UPDATE SET
             bytes = excluded.bytes,
             ext = excluded.ext,
             updated_at = excluded.updated_at",
        params![recitation_code, tier, surah, bytes as i64, ext, now],
    )?;
    Ok(())
}

#[allow(dead_code)]
pub fn list_offline_surahs(
    conn: &Connection,
    recitation_code: &str,
    tier: &str,
) -> Result<Vec<(u16, u64, String)>, AppError> {
    let mut stmt = conn.prepare(
        "SELECT surah, bytes, ext FROM offline_surahs
         WHERE recitation_code = ?1 AND tier = ?2
         ORDER BY surah ASC",
    )?;
    let rows = stmt.query_map(params![recitation_code, tier], |row| {
        Ok((
            row.get::<_, u16>(0)?,
            row.get::<_, i64>(1)?.max(0) as u64,
            row.get::<_, String>(2)?,
        ))
    })?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

pub fn delete_offline_surah_rows(
    conn: &Connection,
    recitation_code: &str,
    tier: &str,
) -> Result<(), AppError> {
    conn.execute(
        "DELETE FROM offline_surahs WHERE recitation_code = ?1 AND tier = ?2",
        params![recitation_code, tier],
    )?;
    Ok(())
}

pub fn delete_offline_surah_row(
    conn: &Connection,
    recitation_code: &str,
    tier: &str,
    surah: u16,
) -> Result<(), AppError> {
    conn.execute(
        "DELETE FROM offline_surahs WHERE recitation_code = ?1 AND tier = ?2 AND surah = ?3",
        params![recitation_code, tier, surah],
    )?;
    Ok(())
}

pub fn recalculate_offline_recitation(
    conn: &Connection,
    recitation_code: &str,
    tier: &str,
) -> Result<(), AppError> {
    let (surah_count, total_bytes): (i64, i64) = conn.query_row(
        "SELECT COUNT(*), COALESCE(SUM(bytes), 0) FROM offline_surahs
         WHERE recitation_code = ?1 AND tier = ?2",
        params![recitation_code, tier],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    if surah_count <= 0 {
        delete_offline_recitation(conn, recitation_code, tier)?;
    } else {
        let now = unix_timestamp_secs() as i64;
        conn.execute(
            "INSERT INTO offline_recitations (recitation_code, tier, surah_count, total_bytes, status, updated_at)
             VALUES (?1, ?2, ?3, ?4, 'partial', ?5)
             ON CONFLICT(recitation_code, tier) DO UPDATE SET
               surah_count = excluded.surah_count,
               total_bytes = excluded.total_bytes,
               status = CASE WHEN excluded.surah_count >= 114 THEN 'completed' ELSE 'partial' END,
               updated_at = excluded.updated_at",
            params![recitation_code, tier, surah_count, total_bytes, now],
        )?;
    }
    Ok(())
}

pub fn delete_recitation_timings_if_unused(
    conn: &Connection,
    recitation_code: &str,
) -> Result<bool, AppError> {
    let recitation_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM offline_recitations WHERE recitation_code = ?1",
        params![recitation_code],
        |row| row.get(0),
    )?;
    let surah_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM offline_surahs WHERE recitation_code = ?1",
        params![recitation_code],
        |row| row.get(0),
    )?;
    if recitation_count != 0 || surah_count != 0 {
        return Ok(false);
    }
    conn.execute(
        "DELETE FROM timings_cache WHERE recitation_code = ?1",
        params![recitation_code],
    )?;
    conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn init_and_prefs_roundtrip() {
        let dir = std::env::temp_dir().join(format!(
            "matloo_audio_cache_test_{}",
            unix_timestamp_secs()
        ));
        let db_path = dir.join("audio_cache.db");
        let conn = init_audio_cache_db(&db_path).expect("init audio_cache.db");

        set_audio_pref(&conn, "last_recitation_code", "mahmoud-husary/r1").unwrap();
        set_audio_pref(&conn, "last_start_surah", "1").unwrap();
        set_audio_pref(&conn, "auto_follow", "true").unwrap();
        set_audio_pref(&conn, "hifz_ayah_repeat", "-1").unwrap();
        set_audio_pref(&conn, "hifz_range_repeat", "2").unwrap();
        set_audio_pref(&conn, "hifz_pause_after_verse", "auto").unwrap();

        let prefs = get_audio_prefs(&conn).unwrap();
        assert_eq!(
            prefs.last_recitation_code.as_deref(),
            Some("mahmoud-husary/r1")
        );
        assert_eq!(prefs.last_start_surah, Some(1));
        assert_eq!(prefs.auto_follow, Some(true));
        assert_eq!(prefs.hifz_ayah_repeat, Some(-1));
        assert_eq!(prefs.hifz_range_repeat, Some(2));
        assert_eq!(prefs.hifz_pause_after_verse.as_deref(), Some("auto"));

        upsert_cached_timings(&conn, "mahmoud-husary/r1", 1, "ayah", true, "[[1,0,5000]]")
            .unwrap();
        let cached = get_cached_timings(&conn, "mahmoud-husary/r1", 1, "ayah")
            .unwrap()
            .expect("timings row");
        assert!(cached.complete);
        assert_eq!(cached.payload_json, "[[1,0,5000]]");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn offline_surahs_and_timings_cleanup_when_unused() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("matloo_audio_cache_test_surahs_{nanos}"));
        let db_path = dir.join("audio_cache.db");
        let conn = init_audio_cache_db(&db_path).expect("init audio_cache.db");

        let code = "mahmoud-husary/r1";
        upsert_cached_timings(&conn, code, 1, "ayah", true, "[[1,0,5000]]").unwrap();
        upsert_offline_recitation(&conn, code, "original", 1, 100, "partial").unwrap();
        upsert_offline_recitation(&conn, code, "mp3_64", 1, 80, "partial").unwrap();
        upsert_offline_surah(&conn, code, "original", 1, 100, "mp3").unwrap();
        upsert_offline_surah(&conn, code, "mp3_64", 1, 80, "mp3").unwrap();

        let rows = list_offline_surahs(&conn, code, "original").unwrap();
        assert_eq!(rows, vec![(1, 100, "mp3".to_string())]);

        // Removing one tier: other tier still offline -> timings preserved.
        delete_offline_surah_rows(&conn, code, "original").unwrap();
        delete_offline_recitation(&conn, code, "original").unwrap();
        assert!(!delete_recitation_timings_if_unused(&conn, code).unwrap());
        assert!(get_cached_timings(&conn, code, 1, "ayah").unwrap().is_some());

        // Single-surah delete recalculates recitation totals; deleting last surah removes recitation row.
        upsert_offline_surah(&conn, code, "mp3_64", 2, 200, "mp3").unwrap();
        delete_offline_surah_row(&conn, code, "mp3_64", 1).unwrap();
        recalculate_offline_recitation(&conn, code, "mp3_64").unwrap();
        let remaining = list_offline_recitations(&conn).unwrap();
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].surah_count, 1);
        assert_eq!(remaining[0].total_bytes, 200);

        // Removing last tier: timings deleted.
        delete_offline_surah_rows(&conn, code, "mp3_64").unwrap();
        delete_offline_recitation(&conn, code, "mp3_64").unwrap();
        assert!(delete_recitation_timings_if_unused(&conn, code).unwrap());
        assert!(get_cached_timings(&conn, code, 1, "ayah").unwrap().is_none());

        let _ = fs::remove_dir_all(&dir);
    }
}
