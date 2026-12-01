use std::sync::Mutex;

use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::db::normalizer::normalize_arabic;
use crate::error::AppError;

const DEFAULT_LIMIT: u32 = 50;
const MAX_LIMIT: u32 = 200;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct VerseSearchResult {
    pub surah: u16,
    pub ayah: u16,
    pub page: u16,
    pub text_display: String,
}

/// Searches `quran_search_index` using Arabic diacritic/character normalization.
#[tauri::command]
pub fn search_verses(
    query: String,
    limit: Option<u32>,
    db: State<'_, Mutex<Connection>>,
) -> Result<Vec<VerseSearchResult>, AppError> {
    let conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
    search_verses_impl(&conn, &query, limit)
}

pub fn search_verses_impl(
    conn: &Connection,
    query: &str,
    limit: Option<u32>,
) -> Result<Vec<VerseSearchResult>, AppError> {
    let normalized = normalize_arabic(query);
    if normalized.is_empty() {
        return Ok(Vec::new());
    }

    let clamped_limit = i64::from(limit.unwrap_or(DEFAULT_LIMIT).clamp(1, MAX_LIMIT));
    let pattern = format!("%{}%", escape_like(&normalized));

    let mut stmt = conn.prepare(
        "SELECT surah, ayah, page, text_display
         FROM quran_search_index
         WHERE text_normalized LIKE ?1 ESCAPE '\\'
         ORDER BY surah ASC, ayah ASC
         LIMIT ?2",
    )?;

    let rows = stmt.query_map(params![pattern, clamped_limit], |row| {
        Ok(VerseSearchResult {
            surah: row.get(0)?,
            ayah: row.get(1)?,
            page: row.get(2)?,
            text_display: row.get(3)?,
        })
    })?;

    let mut results = Vec::new();
    for row in rows {
        results.push(row?);
    }

    Ok(results)
}

fn escape_like(input: &str) -> String {
    let mut escaped = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '\\' | '%' | '_' => {
                escaped.push('\\');
                escaped.push(ch);
            }
            other => escaped.push(other),
        }
    }
    escaped
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::*;
    use crate::db::{migrations::run_migrations, seeder::seed_from_file_if_empty};

    fn setup_seeded_db() -> Connection {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        run_migrations(&mut conn).expect("run migrations");
        let resource_path = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/hafs.json");
        seed_from_file_if_empty(&mut conn, &resource_path).expect("seed hafs");
        conn
    }

    #[test]
    fn finds_verses_without_tashkeel_and_across_imlai_spellings() {
        let conn = setup_seeded_db();

        let kursi = search_verses_impl(&conn, "الله لا اله الا هو الحي القيوم", Some(10))
            .expect("search Ayat al-Kursi");
        assert!(
            kursi
                .iter()
                .any(|r| r.surah == 2 && r.ayah == 255 && r.page == 42)
        );

        let kitab = search_verses_impl(&conn, "ذلك الكتاب لا ريب فيه", Some(10))
            .expect("search Al-Baqarah 2");
        assert_eq!(kitab.len(), 1);
        assert_eq!(kitab[0].surah, 2);
        assert_eq!(kitab[0].ayah, 2);
        assert_eq!(kitab[0].page, 2);

        let salah = search_verses_impl(&conn, "الصلاة", Some(100)).expect("search salah");
        assert!(!salah.is_empty());
    }

    #[test]
    fn empty_or_diacritic_only_query_returns_empty_vec() {
        let conn = setup_seeded_db();
        assert!(
            search_verses_impl(&conn, "   ", None)
                .expect("whitespace query")
                .is_empty()
        );
        assert!(
            search_verses_impl(&conn, "َُِْ", None)
                .expect("tashkeel-only query")
                .is_empty()
        );
    }

    #[test]
    fn escapes_sql_like_wildcards_literally() {
        let conn = setup_seeded_db();
        let results = search_verses_impl(&conn, "%_%", None).expect("wildcard query");
        assert!(results.is_empty());
    }
}
