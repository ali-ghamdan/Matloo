use std::fs;
use std::path::Path;

use rusqlite::{Connection, params};
use serde::Deserialize;

use crate::db::normalizer::normalize_arabic;
use crate::error::AppError;

#[derive(Debug, Deserialize)]
struct HafsDataset {
    words: Vec<String>,
    rasm_imlai: Vec<Option<String>>,
    surahs: Vec<SurahEntry>,
    ayah_starts: Vec<usize>,
    page_starts: Vec<usize>,
}

#[derive(Debug, Deserialize)]
struct SurahEntry {
    number: u16,
    ayah_count: usize,
    first_ayah: usize,
}

/// Seeds `quran_search_index` from a `hafs.json` file on disk if the table is empty.
/// Returns the number of inserted rows (`0` if already seeded).
pub fn seed_from_file_if_empty(conn: &mut Connection, path: &Path) -> Result<usize, AppError> {
    if is_seeded(conn)? {
        return Ok(0);
    }

    let raw_json = fs::read_to_string(path)?;
    seed_from_json_str(conn, &raw_json)
}

/// Seeds `quran_search_index` from raw `hafs.json` content if the table is empty.
/// Returns the number of inserted rows (`0` if already seeded).
pub fn seed_from_json_str(conn: &mut Connection, raw_json: &str) -> Result<usize, AppError> {
    if is_seeded(conn)? {
        return Ok(0);
    }

    let dataset: HafsDataset = serde_json::from_str(raw_json)?;
    validate_dataset(&dataset)?;

    let tx = conn.transaction()?;
    let mut inserted: usize = 0;

    {
        let mut stmt = tx.prepare(
            "INSERT INTO quran_search_index (surah, ayah, page, text_display, text_normalized)
             VALUES (?1, ?2, ?3, ?4, ?5)",
        )?;

        let total_words = dataset.words.len();
        let total_ayahs = dataset.ayah_starts.len();

        for surah in &dataset.surahs {
            for offset in 0..surah.ayah_count {
                let global_ayah_idx = surah.first_ayah + offset;
                if global_ayah_idx >= total_ayahs {
                    return Err(AppError::Validation(format!(
                        "ayah index {global_ayah_idx} out of bounds for surah {}",
                        surah.number
                    )));
                }

                let word_start = dataset.ayah_starts[global_ayah_idx];
                let word_end = dataset
                    .ayah_starts
                    .get(global_ayah_idx + 1)
                    .copied()
                    .unwrap_or(total_words);

                if word_start > word_end || word_end > total_words {
                    return Err(AppError::Validation(format!(
                        "invalid word span {word_start}..{word_end} for {}:{}",
                        surah.number,
                        offset + 1
                    )));
                }

                let page_num = dataset
                    .page_starts
                    .partition_point(|&start| start <= word_start);
                if page_num == 0 || page_num > 604 {
                    return Err(AppError::Validation(format!(
                        "computed invalid page {page_num} for {}:{}",
                        surah.number,
                        offset + 1
                    )));
                }

                let text_display = dataset.words[word_start..word_end].join(" ");
                let mut imlai_joined = String::with_capacity(text_display.len());
                for (pos, (imlai_opt, uthmanic)) in dataset.rasm_imlai[word_start..word_end]
                    .iter()
                    .zip(&dataset.words[word_start..word_end])
                    .enumerate()
                {
                    if pos > 0 {
                        imlai_joined.push(' ');
                    }
                    imlai_joined.push_str(imlai_opt.as_deref().unwrap_or(uthmanic.as_str()));
                }
                let text_normalized = normalize_arabic(&imlai_joined);

                let ayah_num = u16::try_from(offset + 1).map_err(|_| {
                    AppError::Validation(format!("ayah number overflow in surah {}", surah.number))
                })?;
                let page_u16 = u16::try_from(page_num).map_err(|_| {
                    AppError::Validation(format!("page number overflow: {page_num}"))
                })?;

                stmt.execute(params![
                    surah.number,
                    ayah_num,
                    page_u16,
                    text_display,
                    text_normalized,
                ])?;
                inserted += 1;
            }
        }
    }

    tx.commit()?;
    Ok(inserted)
}

fn is_seeded(conn: &Connection) -> Result<bool, AppError> {
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM quran_search_index", [], |row| {
        row.get(0)
    })?;
    Ok(count > 0)
}

fn validate_dataset(dataset: &HafsDataset) -> Result<(), AppError> {
    if dataset.words.len() != dataset.rasm_imlai.len() {
        return Err(AppError::Validation(format!(
            "words length ({}) does not match rasm_imlai length ({})",
            dataset.words.len(),
            dataset.rasm_imlai.len()
        )));
    }
    if dataset.page_starts.is_empty() || dataset.ayah_starts.is_empty() || dataset.surahs.is_empty()
    {
        return Err(AppError::Validation(
            "hafs.json dataset is missing required arrays".to_string(),
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations::run_migrations;

    #[test]
    fn seeds_full_hafs_dataset_and_skips_on_second_run() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        run_migrations(&mut conn).expect("run migrations");

        let resource_path = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/hafs.json");
        let inserted_first =
            seed_from_file_if_empty(&mut conn, &resource_path).expect("first seed");
        assert_eq!(inserted_first, 6236);

        let inserted_second =
            seed_from_file_if_empty(&mut conn, &resource_path).expect("second seed");
        assert_eq!(inserted_second, 0);

        let (page, text_norm): (u16, String) = conn
            .query_row(
                "SELECT page, text_normalized FROM quran_search_index WHERE surah = 2 AND ayah = 255",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("query Ayat al-Kursi");
        assert_eq!(page, 42);
        assert!(text_norm.contains("الله لا اله الا هو الحي القيوم"));

        let last_page: u16 = conn
            .query_row(
                "SELECT page FROM quran_search_index WHERE surah = 114 AND ayah = 6",
                [],
                |row| row.get(0),
            )
            .expect("query final ayah");
        assert_eq!(last_page, 604);
    }
}
