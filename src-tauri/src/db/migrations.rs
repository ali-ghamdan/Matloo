use rusqlite::Connection;

use crate::error::AppError;

const LATEST_SCHEMA_VERSION: i32 = 1;

const MIGRATION_V1_SQL: &str = r#"
CREATE TABLE IF NOT EXISTS app_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS bookmarks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('single', 'multi')),
  color TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS bookmark_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bookmark_id INTEGER NOT NULL REFERENCES bookmarks(id) ON DELETE CASCADE,
  surah INTEGER NOT NULL,
  ayah INTEGER NOT NULL,
  page INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (bookmark_id, surah, ayah)
);

CREATE TABLE IF NOT EXISTS quran_search_index (
  surah INTEGER NOT NULL,
  ayah INTEGER NOT NULL,
  page INTEGER NOT NULL,
  text_display TEXT NOT NULL,
  text_normalized TEXT NOT NULL,
  PRIMARY KEY (surah, ayah)
);

CREATE INDEX IF NOT EXISTS idx_bookmark_items_bookmark_id
  ON bookmark_items (bookmark_id);

CREATE INDEX IF NOT EXISTS idx_bookmark_items_page
  ON bookmark_items (page);

CREATE INDEX IF NOT EXISTS idx_quran_search_index_page
  ON quran_search_index (page);
"#;

/// Runs all pending SQLite schema migrations idempotently inside transactions.
pub fn run_migrations(conn: &mut Connection) -> Result<(), AppError> {
    let current_version: i32 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;

    if current_version < 1 {
        let tx = conn.transaction()?;
        tx.execute_batch(MIGRATION_V1_SQL)?;
        tx.pragma_update(None, "user_version", LATEST_SCHEMA_VERSION)?;
        tx.commit()?;
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrations_create_all_required_tables_and_are_idempotent() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        conn.execute_batch("PRAGMA foreign_keys = ON;")
            .expect("enable foreign keys");

        run_migrations(&mut conn).expect("first migration run");
        run_migrations(&mut conn).expect("idempotent second migration run");

        let version: i32 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read user_version");
        assert_eq!(version, LATEST_SCHEMA_VERSION);

        for table in [
            "app_state",
            "bookmarks",
            "bookmark_items",
            "quran_search_index",
        ] {
            let exists: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?1",
                    [table],
                    |row| row.get(0),
                )
                .expect("query sqlite_master");
            assert_eq!(exists, 1, "expected table {table} to exist");
        }
    }
}
