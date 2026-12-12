use rusqlite::Connection;

use crate::error::AppError;

const LATEST_SCHEMA_VERSION: i32 = 6;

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

const MIGRATION_V2_SQL: &str = r#"
CREATE TABLE IF NOT EXISTS tasmee_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mode TEXT NOT NULL CHECK (mode IN ('strict_hide', 'testing_sheikh', 'follow_along')),
  range_type TEXT NOT NULL CHECK (range_type IN ('page', 'page_range', 'surah', 'juz', 'hizb', 'ayah_range')),
  start_page INTEGER,
  end_page INTEGER,
  start_surah INTEGER NOT NULL,
  start_ayah INTEGER NOT NULL,
  end_surah INTEGER NOT NULL,
  end_ayah INTEGER NOT NULL,
  mask_style TEXT NOT NULL DEFAULT 'hide' CHECK (mask_style IN ('hide', 'blur', 'block', 'none')),
  sensitivity TEXT NOT NULL DEFAULT 'strict' CHECK (sensitivity IN ('strict', 'balanced', 'sensitive', 'very_sensitive')),
  hold_on_mistake INTEGER NOT NULL DEFAULT 0 CHECK (hold_on_mistake IN (0, 1)),
  detect_tajweed INTEGER NOT NULL DEFAULT 0 CHECK (detect_tajweed IN (0, 1)),
  counts_for_mastery INTEGER NOT NULL DEFAULT 1 CHECK (counts_for_mastery IN (0, 1)),
  last_word_key TEXT,
  words_recited INTEGER NOT NULL DEFAULT 0,
  mistakes_count INTEGER NOT NULL DEFAULT 0,
  peeks_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'completed', 'abandoned')),
  started_at INTEGER NOT NULL,
  ended_at INTEGER
);

CREATE TABLE IF NOT EXISTS tasmee_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES tasmee_sessions(id) ON DELETE CASCADE,
  word_key TEXT NOT NULL,
  surah INTEGER NOT NULL,
  ayah INTEGER NOT NULL,
  word_index INTEGER NOT NULL,
  page_number INTEGER,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'wrong_word', 'skipped_word', 'extra_word', 'order_error',
    'tashkeel', 'tajweed', 'peek_word', 'peek_ayah', 'self_corrected'
  )),
  severity TEXT NOT NULL CHECK (severity IN ('red', 'amber', 'info')),
  tajweed_rule TEXT,
  expected_text TEXT,
  predicted_text TEXT,
  confidence REAL,
  dismissed INTEGER NOT NULL DEFAULT 0 CHECK (dismissed IN (0, 1)),
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS weak_spots (
  word_key TEXT PRIMARY KEY,
  surah INTEGER NOT NULL,
  ayah INTEGER NOT NULL,
  word_index INTEGER NOT NULL,
  page_number INTEGER,
  mistake_count INTEGER NOT NULL DEFAULT 0,
  peek_count INTEGER NOT NULL DEFAULT 0,
  clean_streak INTEGER NOT NULL DEFAULT 0,
  mastery_state TEXT NOT NULL DEFAULT 'weak' CHECK (mastery_state IN ('weak', 'improving', 'mastered')),
  last_mistake_at INTEGER,
  last_reviewed_at INTEGER,
  next_review_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_tasmee_events_session
  ON tasmee_events (session_id, created_at);

CREATE INDEX IF NOT EXISTS idx_tasmee_events_word_key
  ON tasmee_events (word_key, dismissed);

CREATE INDEX IF NOT EXISTS idx_weak_spots_review
  ON weak_spots (mastery_state, next_review_at);
"#;

const MIGRATION_V3_SQL: &str = r#"
ALTER TABLE tasmee_sessions ADD COLUMN audio_path TEXT;
ALTER TABLE tasmee_sessions ADD COLUMN audio_mime_type TEXT;
ALTER TABLE tasmee_sessions ADD COLUMN summary_json TEXT;
"#;

const MIGRATION_V4_SQL: &str = r#"
DROP INDEX IF EXISTS idx_quran_search_index_page;
DROP TABLE IF EXISTS quran_search_index;
"#;

const MIGRATION_V5_SQL: &str = r#"
ALTER TABLE bookmarks ADD COLUMN resource_id TEXT NOT NULL DEFAULT 'hafs';
ALTER TABLE bookmark_items ADD COLUMN resource_id TEXT NOT NULL DEFAULT 'hafs';
CREATE INDEX IF NOT EXISTS idx_bookmarks_resource_id
  ON bookmarks (resource_id);
CREATE INDEX IF NOT EXISTS idx_bookmark_items_resource_id
  ON bookmark_items (resource_id);
"#;

const MIGRATION_V6_SQL: &str = r#"
ALTER TABLE tasmee_sessions ADD COLUMN self_corrected_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tasmee_sessions ADD COLUMN skipped_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tasmee_sessions ADD COLUMN accuracy_percent REAL;
ALTER TABLE tasmee_sessions ADD COLUMN exempt_letters_json TEXT;
ALTER TABLE tasmee_sessions ADD COLUMN auto_hint_on_silence INTEGER NOT NULL DEFAULT 0 CHECK (auto_hint_on_silence IN (0, 1));
ALTER TABLE tasmee_events ADD COLUMN is_uncertain INTEGER NOT NULL DEFAULT 0 CHECK (is_uncertain IN (0, 1));
ALTER TABLE tasmee_events ADD COLUMN snr_db REAL;
"#;

/// Runs all pending SQLite schema migrations idempotently inside transactions.
pub fn run_migrations(conn: &mut Connection) -> Result<(), AppError> {
    let current_version: i32 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;

    if current_version < 1 {
        let tx = conn.transaction()?;
        tx.execute_batch(MIGRATION_V1_SQL)?;
        tx.pragma_update(None, "user_version", 1)?;
        tx.commit()?;
    }

    if current_version < 2 {
        let tx = conn.transaction()?;
        tx.execute_batch(MIGRATION_V2_SQL)?;
        tx.pragma_update(None, "user_version", 2)?;
        tx.commit()?;
    }

    if current_version < 3 {
        let tx = conn.transaction()?;
        tx.execute_batch(MIGRATION_V3_SQL)?;
        tx.pragma_update(None, "user_version", 3)?;
        tx.commit()?;
    }

    if current_version < 4 {
        let tx = conn.transaction()?;
        tx.execute_batch(MIGRATION_V4_SQL)?;
        tx.pragma_update(None, "user_version", 4)?;
        tx.commit()?;
    }

    if current_version < 5 {
        let tx = conn.transaction()?;
        tx.execute_batch(MIGRATION_V5_SQL)?;
        tx.pragma_update(None, "user_version", 5)?;
        tx.commit()?;
    }

    if current_version < 6 {
        let tx = conn.transaction()?;
        tx.execute_batch(MIGRATION_V6_SQL)?;
        tx.pragma_update(None, "user_version", LATEST_SCHEMA_VERSION)?;
        tx.commit()?;
    }

    ensure_tasmee_schema(conn)?;

    Ok(())
}

/// Self-heals Tasmee tables and V3 columns if `PRAGMA user_version` was bumped
/// in an earlier database state without creating them.
fn ensure_tasmee_schema(conn: &mut Connection) -> Result<(), AppError> {
    let tasmee_table_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name IN ('tasmee_sessions', 'tasmee_events', 'weak_spots')",
        [],
        |row| row.get(0),
    )?;

    if tasmee_table_count < 3 {
        let tx = conn.transaction()?;
        tx.execute_batch(MIGRATION_V2_SQL)?;
        tx.commit()?;
    }

    let mut stmt = conn.prepare("PRAGMA table_info(tasmee_sessions)")?;
    let existing_columns: Vec<String> = stmt
        .query_map([], |row| row.get::<_, String>(1))?
        .collect::<Result<Vec<_>, _>>()?;
    drop(stmt);

    let required_v3_columns = ["audio_path", "audio_mime_type", "summary_json"];
    let missing_columns: Vec<&str> = required_v3_columns
        .into_iter()
        .filter(|col| !existing_columns.iter().any(|existing| existing == col))
        .collect();

    if !missing_columns.is_empty() {
        let tx = conn.transaction()?;
        for col in missing_columns {
            tx.execute(&format!("ALTER TABLE tasmee_sessions ADD COLUMN {col} TEXT"), [])?;
        }
        tx.commit()?;
    }

    let mut stmt = conn.prepare("PRAGMA table_info(tasmee_sessions)")?;
    let session_columns: Vec<String> = stmt
        .query_map([], |row| row.get::<_, String>(1))?
        .collect::<Result<Vec<_>, _>>()?;
    drop(stmt);

    let required_v6_session_columns = [
        ("self_corrected_count", "INTEGER NOT NULL DEFAULT 0"),
        ("skipped_count", "INTEGER NOT NULL DEFAULT 0"),
        ("accuracy_percent", "REAL"),
        ("exempt_letters_json", "TEXT"),
        ("auto_hint_on_silence", "INTEGER NOT NULL DEFAULT 0"),
    ];
    let missing_v6_session_cols: Vec<(&str, &str)> = required_v6_session_columns
        .into_iter()
        .filter(|(col, _)| !session_columns.iter().any(|existing| existing == col))
        .collect();
    if !missing_v6_session_cols.is_empty() {
        let tx = conn.transaction()?;
        for (col, def) in missing_v6_session_cols {
            tx.execute(&format!("ALTER TABLE tasmee_sessions ADD COLUMN {col} {def}"), [])?;
        }
        tx.commit()?;
    }

    let mut stmt = conn.prepare("PRAGMA table_info(tasmee_events)")?;
    let event_columns: Vec<String> = stmt
        .query_map([], |row| row.get::<_, String>(1))?
        .collect::<Result<Vec<_>, _>>()?;
    drop(stmt);

    let required_v6_event_columns = [
        ("is_uncertain", "INTEGER NOT NULL DEFAULT 0"),
        ("snr_db", "REAL"),
    ];
    let missing_v6_event_cols: Vec<(&str, &str)> = required_v6_event_columns
        .into_iter()
        .filter(|(col, _)| !event_columns.iter().any(|existing| existing == col))
        .collect();
    if !missing_v6_event_cols.is_empty() {
        let tx = conn.transaction()?;
        for (col, def) in missing_v6_event_cols {
            tx.execute(&format!("ALTER TABLE tasmee_events ADD COLUMN {col} {def}"), [])?;
        }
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
            "tasmee_sessions",
            "tasmee_events",
            "weak_spots",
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

        let dropped_search_table: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'quran_search_index'",
                [],
                |row| row.get(0),
            )
            .expect("query dropped search table");
        assert_eq!(dropped_search_table, 0);
    }

    #[test]
    fn migrations_repair_missing_tasmee_tables_when_user_version_is_bumped() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        conn.execute_batch("PRAGMA foreign_keys = ON;")
            .expect("enable foreign keys");

        conn.execute_batch(MIGRATION_V1_SQL).expect("apply v1");
        conn.pragma_update(None, "user_version", LATEST_SCHEMA_VERSION)
            .expect("bump user_version without tasmee tables");

        run_migrations(&mut conn).expect("self-heal missing tasmee tables");

        for table in ["tasmee_sessions", "tasmee_events", "weak_spots"] {
            let exists: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?1",
                    [table],
                    |row| row.get(0),
                )
                .expect("query sqlite_master");
            assert_eq!(exists, 1, "expected repaired table {table} to exist");
        }

        let mut stmt = conn
            .prepare("PRAGMA table_info(tasmee_sessions)")
            .expect("prepare table_info");
        let cols: Vec<String> = stmt
            .query_map([], |row| row.get::<_, String>(1))
            .expect("query table_info")
            .collect::<Result<Vec<_>, _>>()
            .expect("collect columns");
        for col in ["audio_path", "audio_mime_type", "summary_json"] {
            assert!(
                cols.iter().any(|c| c == col),
                "expected repaired column {col} to exist"
            );
        }
    }
}
