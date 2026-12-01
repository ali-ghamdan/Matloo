pub mod migrations;
pub mod normalizer;
pub mod seeder;

use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::Connection;

use crate::error::AppError;

/// Opens (or creates) the SQLite database at `db_path`, enables pragmas,
/// runs schema migrations, and seeds `quran_search_index` if empty.
pub fn init_database(db_path: &Path, hafs_resource_path: &Path) -> Result<Connection, AppError> {
    if let Some(parent) = db_path.parent() {
        fs::create_dir_all(parent)?;
    }

    let mut conn = Connection::open(db_path)?;
    configure_pragmas(&conn)?;
    migrations::run_migrations(&mut conn)?;
    seeder::seed_from_file_if_empty(&mut conn, hafs_resource_path)?;

    Ok(conn)
}

/// Applies required SQLite pragmas (`foreign_keys = ON` is mandatory for cascade deletes).
pub fn configure_pragmas(conn: &Connection) -> Result<(), AppError> {
    conn.execute_batch(
        "PRAGMA foreign_keys = ON;
         PRAGMA journal_mode = WAL;
         PRAGMA synchronous = NORMAL;",
    )?;
    Ok(())
}

/// Returns current Unix timestamp in whole seconds.
pub fn unix_timestamp_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs() as i64)
        .unwrap_or(0)
}
