use std::sync::Mutex;

use rusqlite::{Connection, OptionalExtension, params};
use tauri::State;

use crate::db::unix_timestamp_secs;
use crate::error::AppError;

const LAST_PAGE_KEY: &str = "last_page";
pub const ACTIVE_MUSHAF_KEY: &str = "active_mushaf_id";
pub const ACTIVE_TAFSIR_KEY: &str = "active_tafsir_id";
const SEGMENTS_ENABLED_KEY: &str = "segments_enabled";
pub const DEFAULT_MUSHAF_ID: &str = "hafs";
const MIN_PAGE: u16 = 1;
const MAX_PAGE: u16 = 604;

/// Returns the last viewed Mushaf page (`1..=604`), defaulting to `1` on first launch.
#[tauri::command]
pub fn get_last_page(db: State<'_, Mutex<Connection>>) -> Result<u16, AppError> {
    let conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
    get_last_page_impl(&conn)
}

/// Persists the last viewed Mushaf page (`1..=604`) into `app_state`.
#[tauri::command]
pub fn set_last_page(page: u16, db: State<'_, Mutex<Connection>>) -> Result<(), AppError> {
    let conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
    set_last_page_impl(&conn, page)
}

/// Returns whether thematic ayah segments highlighting is enabled (`false` by default).
#[tauri::command]
pub fn get_segments_enabled(db: State<'_, Mutex<Connection>>) -> Result<bool, AppError> {
    let conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
    get_segments_enabled_impl(&conn)
}

/// Persists whether thematic ayah segments highlighting is enabled into `app_state`.
#[tauri::command]
pub fn set_segments_enabled(
    enabled: bool,
    db: State<'_, Mutex<Connection>>,
) -> Result<(), AppError> {
    let conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
    set_segments_enabled_impl(&conn, enabled)
}

pub fn get_last_page_impl(conn: &Connection) -> Result<u16, AppError> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value FROM app_state WHERE key = ?1",
            params![LAST_PAGE_KEY],
            |row| row.get(0),
        )
        .optional()?;

    let page = raw
        .and_then(|value| value.parse::<u16>().ok())
        .filter(|&p| (MIN_PAGE..=MAX_PAGE).contains(&p))
        .unwrap_or(MIN_PAGE);

    Ok(page)
}

pub fn set_last_page_impl(conn: &Connection, page: u16) -> Result<(), AppError> {
    if !(MIN_PAGE..=MAX_PAGE).contains(&page) {
        return Err(AppError::Validation(format!(
            "page must be between {MIN_PAGE} and {MAX_PAGE}, got {page}"
        )));
    }

    let now = unix_timestamp_secs();
    conn.execute(
        "INSERT INTO app_state (key, value, updated_at)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET
           value = excluded.value,
           updated_at = excluded.updated_at",
        params![LAST_PAGE_KEY, page.to_string(), now],
    )?;

    Ok(())
}

pub fn get_segments_enabled_impl(conn: &Connection) -> Result<bool, AppError> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value FROM app_state WHERE key = ?1",
            params![SEGMENTS_ENABLED_KEY],
            |row| row.get(0),
        )
        .optional()?;

    Ok(matches!(raw.as_deref(), Some("true")))
}

pub fn set_segments_enabled_impl(conn: &Connection, enabled: bool) -> Result<(), AppError> {
    let now = unix_timestamp_secs();
    let value = if enabled { "true" } else { "false" };
    conn.execute(
        "INSERT INTO app_state (key, value, updated_at)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET
           value = excluded.value,
           updated_at = excluded.updated_at",
        params![SEGMENTS_ENABLED_KEY, value, now],
    )?;
    Ok(())
}

pub fn get_active_mushaf_impl(conn: &Connection) -> Result<String, AppError> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value FROM app_state WHERE key = ?1",
            params![ACTIVE_MUSHAF_KEY],
            |row| row.get(0),
        )
        .optional()?;

    Ok(raw
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| DEFAULT_MUSHAF_ID.to_string()))
}

pub fn set_active_mushaf_impl(conn: &Connection, mushaf_id: &str) -> Result<(), AppError> {
    let trimmed = mushaf_id.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation("mushaf_id cannot be empty".to_string()));
    }
    let now = unix_timestamp_secs();
    conn.execute(
        "INSERT INTO app_state (key, value, updated_at)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET
           value = excluded.value,
           updated_at = excluded.updated_at",
        params![ACTIVE_MUSHAF_KEY, trimmed, now],
    )?;
    Ok(())
}


pub fn get_active_tafsir_impl(conn: &Connection) -> Result<Option<String>, AppError> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value FROM app_state WHERE key = ?1",
            params![ACTIVE_TAFSIR_KEY],
            |row| row.get(0),
        )
        .optional()?;

    Ok(raw.map(|v| v.trim().to_string()).filter(|v| !v.is_empty()))
}

pub fn set_active_tafsir_impl(conn: &Connection, tafsir_id: &str) -> Result<(), AppError> {
    let trimmed = tafsir_id.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation("tafsir_id cannot be empty".to_string()));
    }
    let now = unix_timestamp_secs();
    conn.execute(
        "INSERT INTO app_state (key, value, updated_at)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET
           value = excluded.value,
           updated_at = excluded.updated_at",
        params![ACTIVE_TAFSIR_KEY, trimmed, now],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations::run_migrations;

    fn setup_db() -> Connection {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        run_migrations(&mut conn).expect("run migrations");
        conn
    }

    #[test]
    fn get_last_page_defaults_to_page_one() {
        let conn = setup_db();
        let page = get_last_page_impl(&conn).expect("get_last_page");
        assert_eq!(page, 1);
    }

    #[test]
    fn set_and_get_last_page_round_trip() {
        let conn = setup_db();
        set_last_page_impl(&conn, 293).expect("set page 293");
        assert_eq!(get_last_page_impl(&conn).expect("get page"), 293);

        set_last_page_impl(&conn, 604).expect("update to page 604");
        assert_eq!(get_last_page_impl(&conn).expect("get updated page"), 604);
    }

    #[test]
    fn set_last_page_rejects_out_of_range_pages() {
        let conn = setup_db();
        assert!(matches!(
            set_last_page_impl(&conn, 0),
            Err(AppError::Validation(_))
        ));
        assert!(matches!(
            set_last_page_impl(&conn, 605),
            Err(AppError::Validation(_))
        ));
    }

    #[test]
    fn active_mushaf_defaults_to_hafs_and_round_trips() {
        let conn = setup_db();
        assert_eq!(get_active_mushaf_impl(&conn).expect("default"), "hafs");
        set_active_mushaf_impl(&conn, "warsh_madani").expect("set warsh");
        assert_eq!(get_active_mushaf_impl(&conn).expect("get warsh"), "warsh_madani");
    }

    #[test]
    fn segments_enabled_defaults_to_false_and_round_trips() {
        let conn = setup_db();
        assert!(!get_segments_enabled_impl(&conn).expect("default false"));
        set_segments_enabled_impl(&conn, true).expect("enable segments");
        assert!(get_segments_enabled_impl(&conn).expect("get true"));
        set_segments_enabled_impl(&conn, false).expect("disable segments");
        assert!(!get_segments_enabled_impl(&conn).expect("get false"));
    }
}
