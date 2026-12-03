use std::collections::HashMap;
use std::sync::Mutex;

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::commands::state::DEFAULT_MUSHAF_ID;
use crate::db::unix_timestamp_secs;
use crate::error::AppError;

const MIN_SURAH: u16 = 1;
const MAX_SURAH: u16 = 114;
const MIN_PAGE: u16 = 1;
const MAX_PAGE: u16 = 604;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BookmarkType {
    Single,
    Multi,
}

impl BookmarkType {
    fn as_str(self) -> &'static str {
        match self {
            Self::Single => "single",
            Self::Multi => "multi",
        }
    }

    fn from_db(value: &str) -> Result<Self, AppError> {
        match value {
            "single" => Ok(Self::Single),
            "multi" => Ok(Self::Multi),
            other => Err(AppError::Validation(format!(
                "invalid bookmark type in database: {other}"
            ))),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BookmarkItem {
    pub id: i64,
    pub bookmark_id: i64,
    pub surah: u16,
    pub ayah: u16,
    pub page: u16,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BookmarkWithItems {
    pub id: i64,
    pub resource_id: String,
    pub name: String,
    #[serde(rename = "type")]
    pub bookmark_type: BookmarkType,
    pub color: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub items: Vec<BookmarkItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ToggleBookmarkResult {
    pub added: bool,
    pub item: Option<BookmarkItem>,
}

#[tauri::command]
pub fn list_bookmarks(
    resource_id: Option<String>,
    db: State<'_, Mutex<Connection>>,
) -> Result<Vec<BookmarkWithItems>, AppError> {
    let conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
    let scope = normalize_resource_scope(resource_id.as_deref());
    list_bookmarks_impl(&conn, scope)
}

#[tauri::command]
pub fn create_bookmark(
    name: String,
    bookmark_type: BookmarkType,
    color: String,
    resource_id: Option<String>,
    db: State<'_, Mutex<Connection>>,
) -> Result<BookmarkWithItems, AppError> {
    let conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
    let scope = normalize_resource_scope(resource_id.as_deref());
    create_bookmark_impl(&conn, scope, &name, bookmark_type, &color)
}

#[tauri::command]
pub fn update_bookmark(
    id: i64,
    name: Option<String>,
    color: Option<String>,
    db: State<'_, Mutex<Connection>>,
) -> Result<BookmarkWithItems, AppError> {
    let conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
    update_bookmark_impl(&conn, id, name.as_deref(), color.as_deref())
}

#[tauri::command]
pub fn delete_bookmark(id: i64, db: State<'_, Mutex<Connection>>) -> Result<(), AppError> {
    let conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
    delete_bookmark_impl(&conn, id)
}

#[tauri::command]
pub fn assign_single_bookmark(
    bookmark_id: i64,
    surah: u16,
    ayah: u16,
    page: u16,
    db: State<'_, Mutex<Connection>>,
) -> Result<BookmarkItem, AppError> {
    let mut conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
    assign_single_bookmark_impl(&mut conn, bookmark_id, surah, ayah, page)
}

#[tauri::command]
pub fn toggle_multi_bookmark(
    bookmark_id: i64,
    surah: u16,
    ayah: u16,
    page: u16,
    db: State<'_, Mutex<Connection>>,
) -> Result<ToggleBookmarkResult, AppError> {
    let mut conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
    toggle_multi_bookmark_impl(&mut conn, bookmark_id, surah, ayah, page)
}

fn normalize_resource_scope(resource_id: Option<&str>) -> &str {
    resource_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_MUSHAF_ID)
}

pub fn list_bookmarks_impl(
    conn: &Connection,
    resource_id: &str,
) -> Result<Vec<BookmarkWithItems>, AppError> {
    let mut items_by_bookmark: HashMap<i64, Vec<BookmarkItem>> = HashMap::new();
    {
        let mut items_stmt = conn.prepare(
            "SELECT id, bookmark_id, surah, ayah, page, created_at
             FROM bookmark_items
             WHERE resource_id = ?1
             ORDER BY surah ASC, ayah ASC, id ASC",
        )?;
        let item_rows = items_stmt.query_map(params![resource_id], |row| {
            Ok(BookmarkItem {
                id: row.get(0)?,
                bookmark_id: row.get(1)?,
                surah: row.get(2)?,
                ayah: row.get(3)?,
                page: row.get(4)?,
                created_at: row.get(5)?,
            })
        })?;

        for item_res in item_rows {
            let item = item_res?;
            items_by_bookmark
                .entry(item.bookmark_id)
                .or_default()
                .push(item);
        }
    }

    let mut stmt = conn.prepare(
        "SELECT id, resource_id, name, type, color, created_at, updated_at
         FROM bookmarks
         WHERE resource_id = ?1
         ORDER BY created_at ASC, id ASC",
    )?;
    let rows = stmt.query_map(params![resource_id], |row| {
        Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, String>(3)?,
            row.get::<_, String>(4)?,
            row.get::<_, i64>(5)?,
            row.get::<_, i64>(6)?,
        ))
    })?;

    let mut bookmarks = Vec::new();
    for row_res in rows {
        let (id, row_resource_id, name, raw_type, color, created_at, updated_at) = row_res?;
        let bookmark_type = BookmarkType::from_db(&raw_type)?;
        let items = items_by_bookmark.remove(&id).unwrap_or_default();
        bookmarks.push(BookmarkWithItems {
            id,
            resource_id: row_resource_id,
            name,
            bookmark_type,
            color,
            created_at,
            updated_at,
            items,
        });
    }

    Ok(bookmarks)
}

pub fn create_bookmark_impl(
    conn: &Connection,
    resource_id: &str,
    name: &str,
    bookmark_type: BookmarkType,
    color: &str,
) -> Result<BookmarkWithItems, AppError> {
    let trimmed_name = name.trim();
    if trimmed_name.is_empty() {
        return Err(AppError::Validation(
            "bookmark name cannot be empty".to_string(),
        ));
    }

    let trimmed_color = color.trim();
    if trimmed_color.is_empty() {
        return Err(AppError::Validation(
            "bookmark color cannot be empty".to_string(),
        ));
    }

    let now = unix_timestamp_secs();
    conn.execute(
        "INSERT INTO bookmarks (resource_id, name, type, color, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            resource_id,
            trimmed_name,
            bookmark_type.as_str(),
            trimmed_color,
            now,
            now
        ],
    )?;

    let id = conn.last_insert_rowid();
    Ok(BookmarkWithItems {
        id,
        resource_id: resource_id.to_string(),
        name: trimmed_name.to_string(),
        bookmark_type,
        color: trimmed_color.to_string(),
        created_at: now,
        updated_at: now,
        items: Vec::new(),
    })
}

pub fn update_bookmark_impl(
    conn: &Connection,
    id: i64,
    name: Option<&str>,
    color: Option<&str>,
) -> Result<BookmarkWithItems, AppError> {
    let existing = get_bookmark_by_id(conn, id)?;

    let next_name = match name {
        Some(raw) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                return Err(AppError::Validation(
                    "bookmark name cannot be empty".to_string(),
                ));
            }
            trimmed.to_string()
        }
        None => existing.name,
    };

    let next_color = match color {
        Some(raw) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                return Err(AppError::Validation(
                    "bookmark color cannot be empty".to_string(),
                ));
            }
            trimmed.to_string()
        }
        None => existing.color,
    };

    let now = unix_timestamp_secs();
    conn.execute(
        "UPDATE bookmarks SET name = ?1, color = ?2, updated_at = ?3 WHERE id = ?4",
        params![next_name, next_color, now, id],
    )?;

    get_bookmark_by_id(conn, id)
}

pub fn delete_bookmark_impl(conn: &Connection, id: i64) -> Result<(), AppError> {
    let affected = conn.execute("DELETE FROM bookmarks WHERE id = ?1", params![id])?;
    if affected == 0 {
        return Err(AppError::NotFound(format!("bookmark {id} not found")));
    }
    Ok(())
}

pub fn assign_single_bookmark_impl(
    conn: &mut Connection,
    bookmark_id: i64,
    surah: u16,
    ayah: u16,
    page: u16,
) -> Result<BookmarkItem, AppError> {
    validate_ayah_ref(surah, ayah, page)?;
    let resource_id = ensure_bookmark_type(conn, bookmark_id, BookmarkType::Single)?;

    let now = unix_timestamp_secs();
    let tx = conn.transaction()?;

    tx.execute(
        "DELETE FROM bookmark_items WHERE bookmark_id = ?1",
        params![bookmark_id],
    )?;
    tx.execute(
        "INSERT INTO bookmark_items (bookmark_id, resource_id, surah, ayah, page, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![bookmark_id, resource_id, surah, ayah, page, now],
    )?;
    let item_id = tx.last_insert_rowid();
    tx.execute(
        "UPDATE bookmarks SET updated_at = ?1 WHERE id = ?2",
        params![now, bookmark_id],
    )?;

    tx.commit()?;

    Ok(BookmarkItem {
        id: item_id,
        bookmark_id,
        surah,
        ayah,
        page,
        created_at: now,
    })
}

pub fn toggle_multi_bookmark_impl(
    conn: &mut Connection,
    bookmark_id: i64,
    surah: u16,
    ayah: u16,
    page: u16,
) -> Result<ToggleBookmarkResult, AppError> {
    validate_ayah_ref(surah, ayah, page)?;
    let resource_id = ensure_bookmark_type(conn, bookmark_id, BookmarkType::Multi)?;

    let now = unix_timestamp_secs();
    let tx = conn.transaction()?;

    let existing_id: Option<i64> = tx
        .query_row(
            "SELECT id FROM bookmark_items
             WHERE bookmark_id = ?1 AND surah = ?2 AND ayah = ?3",
            params![bookmark_id, surah, ayah],
            |row| row.get(0),
        )
        .optional()?;

    let result = if let Some(item_id) = existing_id {
        tx.execute("DELETE FROM bookmark_items WHERE id = ?1", params![item_id])?;
        ToggleBookmarkResult {
            added: false,
            item: None,
        }
    } else {
        tx.execute(
            "INSERT INTO bookmark_items (bookmark_id, resource_id, surah, ayah, page, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![bookmark_id, resource_id, surah, ayah, page, now],
        )?;
        let item_id = tx.last_insert_rowid();
        ToggleBookmarkResult {
            added: true,
            item: Some(BookmarkItem {
                id: item_id,
                bookmark_id,
                surah,
                ayah,
                page,
                created_at: now,
            }),
        }
    };

    tx.execute(
        "UPDATE bookmarks SET updated_at = ?1 WHERE id = ?2",
        params![now, bookmark_id],
    )?;
    tx.commit()?;

    Ok(result)
}

fn validate_ayah_ref(surah: u16, ayah: u16, page: u16) -> Result<(), AppError> {
    if !(MIN_SURAH..=MAX_SURAH).contains(&surah) {
        return Err(AppError::Validation(format!(
            "surah must be between {MIN_SURAH} and {MAX_SURAH}, got {surah}"
        )));
    }
    if ayah == 0 {
        return Err(AppError::Validation("ayah must be >= 1".to_string()));
    }
    if !(MIN_PAGE..=MAX_PAGE).contains(&page) {
        return Err(AppError::Validation(format!(
            "page must be between {MIN_PAGE} and {MAX_PAGE}, got {page}"
        )));
    }
    Ok(())
}

fn ensure_bookmark_type(
    conn: &Connection,
    bookmark_id: i64,
    expected: BookmarkType,
) -> Result<String, AppError> {
    let row: Option<(String, String)> = conn
        .query_row(
            "SELECT type, resource_id FROM bookmarks WHERE id = ?1",
            params![bookmark_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;

    let (raw_type, resource_id) =
        row.ok_or_else(|| AppError::NotFound(format!("bookmark {bookmark_id} not found")))?;
    let actual = BookmarkType::from_db(&raw_type)?;
    if actual != expected {
        return Err(AppError::Validation(format!(
            "bookmark {bookmark_id} has type '{}', expected '{}'",
            actual.as_str(),
            expected.as_str()
        )));
    }

    Ok(resource_id)
}

fn get_bookmark_by_id(conn: &Connection, id: i64) -> Result<BookmarkWithItems, AppError> {
    let row: Option<(i64, String, String, String, String, i64, i64)> = conn
        .query_row(
            "SELECT id, resource_id, name, type, color, created_at, updated_at
             FROM bookmarks WHERE id = ?1",
            params![id],
            |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                    row.get(5)?,
                    row.get(6)?,
                ))
            },
        )
        .optional()?;

    let (id, resource_id, name, raw_type, color, created_at, updated_at) =
        row.ok_or_else(|| AppError::NotFound(format!("bookmark {id} not found")))?;
    let bookmark_type = BookmarkType::from_db(&raw_type)?;

    let mut stmt = conn.prepare(
        "SELECT id, bookmark_id, surah, ayah, page, created_at
         FROM bookmark_items
         WHERE bookmark_id = ?1
         ORDER BY surah ASC, ayah ASC, id ASC",
    )?;
    let items = stmt
        .query_map(params![id], |row| {
            Ok(BookmarkItem {
                id: row.get(0)?,
                bookmark_id: row.get(1)?,
                surah: row.get(2)?,
                ayah: row.get(3)?,
                page: row.get(4)?,
                created_at: row.get(5)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    Ok(BookmarkWithItems {
        id,
        resource_id,
        name,
        bookmark_type,
        color,
        created_at,
        updated_at,
        items,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{configure_pragmas, migrations::run_migrations};

    fn setup_db() -> Connection {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        configure_pragmas(&conn).expect("configure pragmas");
        run_migrations(&mut conn).expect("run migrations");
        conn
    }

    #[test]
    fn crud_and_cascade_delete_work() {
        let mut conn = setup_db();
        let created =
            create_bookmark_impl(&conn, "hafs", "  الورد اليومي  ", BookmarkType::Single, "#4BB58E")
                .expect("create bookmark");
        assert_eq!(created.name, "الورد اليومي");
        assert_eq!(created.bookmark_type, BookmarkType::Single);
        assert!(created.items.is_empty());

        let updated = update_bookmark_impl(&conn, created.id, Some("حفظ البقرة"), Some("#3D9978"))
            .expect("update bookmark");
        assert_eq!(updated.name, "حفظ البقرة");
        assert_eq!(updated.color, "#3D9978");

        assign_single_bookmark_impl(&mut conn, created.id, 2, 255, 42)
            .expect("assign single bookmark");
        let list = list_bookmarks_impl(&conn, "hafs").expect("list bookmarks");
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].items.len(), 1);

        delete_bookmark_impl(&conn, created.id).expect("delete bookmark");
        let remaining_items: i64 = conn
            .query_row("SELECT COUNT(*) FROM bookmark_items", [], |r| r.get(0))
            .expect("count items");
        assert_eq!(remaining_items, 0);
    }

    #[test]
    fn single_bookmark_atomically_moves_and_keeps_at_most_one_item() {
        let mut conn = setup_db();
        let bm = create_bookmark_impl(&conn, "hafs", "الختمة", BookmarkType::Single, "#4BB58E")
            .expect("create single bookmark");

        assign_single_bookmark_impl(&mut conn, bm.id, 1, 1, 1).expect("first assignment");
        assign_single_bookmark_impl(&mut conn, bm.id, 18, 10, 294).expect("second assignment");

        let list = list_bookmarks_impl(&conn, "hafs").expect("list bookmarks");
        assert_eq!(list[0].items.len(), 1);
        assert_eq!(list[0].items[0].surah, 18);
        assert_eq!(list[0].items[0].ayah, 10);
        assert_eq!(list[0].items[0].page, 294);
    }

    #[test]
    fn multi_bookmark_toggles_add_and_remove_independently() {
        let mut conn = setup_db();
        let bm = create_bookmark_impl(&conn, "hafs", "آيات التدبر", BookmarkType::Multi, "#D49553")
            .expect("create multi bookmark");

        let r1 = toggle_multi_bookmark_impl(&mut conn, bm.id, 2, 255, 42).expect("add 2:255");
        assert!(r1.added);
        assert!(r1.item.is_some());

        let r2 = toggle_multi_bookmark_impl(&mut conn, bm.id, 3, 26, 53).expect("add 3:26");
        assert!(r2.added);

        let r3 = toggle_multi_bookmark_impl(&mut conn, bm.id, 2, 255, 42).expect("remove 2:255");
        assert!(!r3.added);
        assert!(r3.item.is_none());

        let list = list_bookmarks_impl(&conn, "hafs").expect("list bookmarks");
        assert_eq!(list[0].items.len(), 1);
        assert_eq!(list[0].items[0].surah, 3);
        assert_eq!(list[0].items[0].ayah, 26);
    }

    #[test]
    fn rejects_mismatched_bookmark_types() {
        let mut conn = setup_db();
        let single = create_bookmark_impl(&conn, "hafs", "متحرك", BookmarkType::Single, "#4BB58E")
            .expect("create single");
        let multi = create_bookmark_impl(&conn, "hafs", "متعدد", BookmarkType::Multi, "#D49553")
            .expect("create multi");

        assert!(matches!(
            toggle_multi_bookmark_impl(&mut conn, single.id, 1, 1, 1),
            Err(AppError::Validation(_))
        ));
        assert!(matches!(
            assign_single_bookmark_impl(&mut conn, multi.id, 1, 1, 1),
            Err(AppError::Validation(_))
        ));
    }

    #[test]
    fn bookmarks_are_isolated_by_resource_id() {
        let conn = setup_db();
        create_bookmark_impl(&conn, "hafs", "حفص", BookmarkType::Single, "#4BB58E")
            .expect("create hafs");
        create_bookmark_impl(&conn, "warsh_madani", "ورش", BookmarkType::Single, "#D49553")
            .expect("create warsh");

        let hafs = list_bookmarks_impl(&conn, "hafs").expect("list hafs");
        let warsh = list_bookmarks_impl(&conn, "warsh_madani").expect("list warsh");
        assert_eq!(hafs.len(), 1);
        assert_eq!(hafs[0].name, "حفص");
        assert_eq!(warsh.len(), 1);
        assert_eq!(warsh[0].name, "ورش");
    }
}
