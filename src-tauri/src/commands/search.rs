use std::sync::Mutex;

use rusqlite::{Connection, OptionalExtension, params};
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

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AyahRefInput {
    pub surah: u16,
    pub ayah: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AyahTextResult {
    pub surah: u16,
    pub ayah: u16,
    pub text_display: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AyahPageRef {
    pub surah: u16,
    pub ayah: u16,
    pub page: u16,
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

/// Fetches full Uthmanic display text for the requested `(surah, ayah)` pairs
/// from `quran_search_index`, preserving the requested order.
#[tauri::command]
pub fn get_ayah_texts(
    ayahs: Vec<AyahRefInput>,
    db: State<'_, Mutex<Connection>>,
) -> Result<Vec<AyahTextResult>, AppError> {
    let conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
    get_ayah_texts_impl(&conn, &ayahs)
}

/// Returns every `(surah, ayah, page)` in canonical reading order between
/// `start` and `end` inclusive. Automatically normalizes reversed bounds.
#[tauri::command]
pub fn get_ayah_range(
    start: AyahRefInput,
    end: AyahRefInput,
    db: State<'_, Mutex<Connection>>,
) -> Result<Vec<AyahPageRef>, AppError> {
    let conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
    get_ayah_range_impl(&conn, &start, &end)
}

pub fn get_ayah_range_impl(
    conn: &Connection,
    start: &AyahRefInput,
    end: &AyahRefInput,
) -> Result<Vec<AyahPageRef>, AppError> {
    let (from, to) = if (start.surah, start.ayah) <= (end.surah, end.ayah) {
        (start, end)
    } else {
        (end, start)
    };

    let mut stmt = conn.prepare(
        "SELECT surah, ayah, page
         FROM quran_search_index
         WHERE (surah > ?1 OR (surah = ?1 AND ayah >= ?2))
           AND (surah < ?3 OR (surah = ?3 AND ayah <= ?4))
         ORDER BY surah ASC, ayah ASC",
    )?;

    let rows = stmt.query_map(params![from.surah, from.ayah, to.surah, to.ayah], |row| {
        Ok(AyahPageRef {
            surah: row.get(0)?,
            ayah: row.get(1)?,
            page: row.get(2)?,
        })
    })?;

    let mut results = Vec::new();
    for row in rows {
        results.push(row?);
    }
    Ok(results)
}

pub fn get_ayah_texts_impl(
    conn: &Connection,
    ayahs: &[AyahRefInput],
) -> Result<Vec<AyahTextResult>, AppError> {
    if ayahs.is_empty() {
        return Ok(Vec::new());
    }

    let mut stmt = conn.prepare(
        "SELECT text_display
         FROM quran_search_index
         WHERE surah = ?1 AND ayah = ?2",
    )?;

    let mut results = Vec::with_capacity(ayahs.len());
    for item in ayahs {
        if let Some(text_display) = stmt
            .query_row(params![item.surah, item.ayah], |row| row.get::<_, String>(0))
            .optional()?
        {
            results.push(AyahTextResult {
                surah: item.surah,
                ayah: item.ayah,
                text_display,
            });
        }
    }

    Ok(results)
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

    #[test]
    fn fetches_full_ayah_texts_in_requested_order() {
        let conn = setup_seeded_db();
        let requested = vec![
            AyahRefInput { surah: 1, ayah: 1 },
            AyahRefInput { surah: 2, ayah: 255 },
            AyahRefInput { surah: 114, ayah: 6 },
        ];
        let results = get_ayah_texts_impl(&conn, &requested).expect("fetch ayah texts");
        assert_eq!(results.len(), 3);
        assert_eq!(results[0].surah, 1);
        assert_eq!(results[0].ayah, 1);
        assert!(!results[0].text_display.is_empty());
        assert_eq!(results[1].surah, 2);
        assert_eq!(results[1].ayah, 255);
        assert!(!results[1].text_display.is_empty());
        assert_eq!(results[2].surah, 114);
        assert_eq!(results[2].ayah, 6);
    }

    #[test]
    fn returns_contiguous_ayah_range_forward_reversed_and_cross_surah() {
        let conn = setup_seeded_db();

        let forward = get_ayah_range_impl(
            &conn,
            &AyahRefInput { surah: 2, ayah: 20 },
            &AyahRefInput { surah: 2, ayah: 30 },
        )
        .expect("forward range");
        assert_eq!(forward.len(), 11);
        assert_eq!((forward[0].surah, forward[0].ayah), (2, 20));
        assert_eq!((forward[10].surah, forward[10].ayah), (2, 30));

        let reversed = get_ayah_range_impl(
            &conn,
            &AyahRefInput { surah: 2, ayah: 30 },
            &AyahRefInput { surah: 2, ayah: 20 },
        )
        .expect("reversed range");
        assert_eq!(forward, reversed);

        let cross_surah = get_ayah_range_impl(
            &conn,
            &AyahRefInput { surah: 1, ayah: 6 },
            &AyahRefInput { surah: 2, ayah: 2 },
        )
        .expect("cross-surah range");
        assert_eq!(cross_surah.len(), 4);
        assert_eq!((cross_surah[0].surah, cross_surah[0].ayah, cross_surah[0].page), (1, 6, 1));
        assert_eq!((cross_surah[1].surah, cross_surah[1].ayah, cross_surah[1].page), (1, 7, 1));
        assert_eq!((cross_surah[2].surah, cross_surah[2].ayah, cross_surah[2].page), (2, 1, 2));
        assert_eq!((cross_surah[3].surah, cross_surah[3].ayah, cross_surah[3].page), (2, 2, 2));
    }
}
