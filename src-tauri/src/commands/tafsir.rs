use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use rusqlite::{Connection, OpenFlags, OptionalExtension, params};
use serde::Serialize;
use tauri::{AppHandle, State};

use crate::commands::resources::{
    read_receipt, resource_dir, resources_root_dir, validate_segment, verify_file_list,
};
use crate::commands::state::{get_active_tafsir_impl, set_active_tafsir_impl};
use crate::error::AppError;

const MIN_SURAH: u16 = 1;
const MAX_SURAH: u16 = 114;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledTafsirDto {
    pub id: String,
    pub name_ar: String,
    pub short_name: Option<String>,
    pub author: Option<String>,
    pub description_ar: String,
    pub version: String,
    pub edition: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AyahTafsirDto {
    pub tafsir_id: String,
    pub book_name: String,
    pub author: Option<String>,
    pub edition: Option<String>,
    pub surah: u16,
    pub requested_ayah: u16,
    pub ayah_start: Option<u16>,
    pub next_entry_ayah: Option<u16>,
    pub text_html: String,
    pub found: bool,
}

#[derive(Debug, Clone, Default)]
struct BookMeta {
    name: Option<String>,
    short_name: Option<String>,
    author: Option<String>,
    description: Option<String>,
    edition: Option<String>,
}

fn resolve_tafsir_sqlite_path(dir: &Path, tafsir_id: &str) -> Result<PathBuf, AppError> {
    if let Some(receipt) = read_receipt(dir)
        && let Some(first_file) = receipt
            .files
            .iter()
            .find(|f| f.name.ends_with(".sqlite") || f.name.ends_with(".db"))
    {
        let candidate = dir.join(&first_file.name);
        if candidate.is_file() {
            return Ok(candidate);
        }
    }

    let direct = dir.join(format!("{tafsir_id}.sqlite"));
    if direct.is_file() {
        return Ok(direct);
    }

    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file()
                && path
                    .extension()
                    .and_then(|ext| ext.to_str())
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("sqlite"))
            {
                return Ok(path);
            }
        }
    }

    Err(AppError::NotFound(format!(
        "tafsir database file not found for '{tafsir_id}'"
    )))
}

fn is_verified_tafsir_dir(dir: &Path, tafsir_id: &str) -> bool {
    if let Some(receipt) = read_receipt(dir) {
        return verify_file_list(dir, &receipt.files).unwrap_or(false)
            && resolve_tafsir_sqlite_path(dir, tafsir_id).is_ok();
    }
    resolve_tafsir_sqlite_path(dir, tafsir_id).is_ok()
}

fn read_book_meta(conn: &Connection) -> BookMeta {
    conn.query_row(
        "SELECT name, short_name, author, description, edition FROM book LIMIT 1",
        [],
        |row| {
            Ok(BookMeta {
                name: row.get::<_, Option<String>>(0)?,
                short_name: row.get::<_, Option<String>>(1)?,
                author: row.get::<_, Option<String>>(2)?,
                description: row.get::<_, Option<String>>(3)?,
                edition: row.get::<_, Option<String>>(4)?,
            })
        },
    )
    .optional()
    .ok()
    .flatten()
    .unwrap_or_default()
}

fn open_tafsir_readonly(sqlite_path: &Path) -> Result<Connection, AppError> {
    let conn = Connection::open_with_flags(
        sqlite_path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    Ok(conn)
}

pub fn list_installed_tafsirs_in_root(root: &Path) -> Result<Vec<InstalledTafsirDto>, AppError> {
    let tafsir_root = root.join("tafsir");
    if !tafsir_root.is_dir() {
        return Ok(Vec::new());
    }

    let mut items = Vec::new();
    for entry in fs::read_dir(&tafsir_root)?.flatten() {
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let Some(id) = dir.file_name().and_then(|n| n.to_str()).map(str::to_string) else {
            continue;
        };
        if validate_segment(&id, "tafsir id").is_err() {
            continue;
        }
        if !is_verified_tafsir_dir(&dir, &id) {
            continue;
        }

        let receipt = read_receipt(&dir);
        let sqlite_path = match resolve_tafsir_sqlite_path(&dir, &id) {
            Ok(p) => p,
            Err(_) => continue,
        };
        let book_meta = open_tafsir_readonly(&sqlite_path)
            .map(|c| read_book_meta(&c))
            .unwrap_or_default();

        let name_ar = book_meta
            .name
            .filter(|s| !s.trim().is_empty())
            .or_else(|| receipt.as_ref().map(|r| r.name_ar.clone()))
            .unwrap_or_else(|| id.clone());
        let description_ar = receipt
            .as_ref()
            .map(|r| r.description_ar.clone())
            .filter(|s| !s.trim().is_empty())
            .or(book_meta.description)
            .unwrap_or_default();
        let version = receipt
            .as_ref()
            .map(|r| r.version.clone())
            .unwrap_or_else(|| "1.0.0".to_string());

        items.push(InstalledTafsirDto {
            id,
            name_ar,
            short_name: book_meta.short_name.filter(|s| !s.trim().is_empty()),
            author: book_meta.author.filter(|s| !s.trim().is_empty()),
            description_ar,
            version,
            edition: book_meta.edition.filter(|s| !s.trim().is_empty()),
        });
    }

    items.sort_by(|a, b| a.name_ar.cmp(&b.name_ar));
    Ok(items)
}

pub fn get_ayah_tafsir_from_path(
    sqlite_path: &Path,
    tafsir_id: &str,
    fallback_name: &str,
    surah: u16,
    ayah: u16,
) -> Result<AyahTafsirDto, AppError> {
    if !(MIN_SURAH..=MAX_SURAH).contains(&surah) {
        return Err(AppError::Validation(format!(
            "surah must be between {MIN_SURAH} and {MAX_SURAH}, got {surah}"
        )));
    }
    if ayah == 0 {
        return Err(AppError::Validation("ayah must be >= 1".to_string()));
    }

    let conn = open_tafsir_readonly(sqlite_path)?;
    let book_meta = read_book_meta(&conn);
    let book_name = book_meta
        .name
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| fallback_name.to_string());

    let matched: Option<(u16, String)> = conn
        .query_row(
            "SELECT ayah, text FROM verses WHERE surah = ?1 AND ayah <= ?2 ORDER BY ayah DESC LIMIT 1",
            params![surah, ayah],
            |row| Ok((row.get::<_, u16>(0)?, row.get::<_, String>(1)?)),
        )
        .optional()?;

    let Some((ayah_start, text_html)) = matched else {
        return Ok(AyahTafsirDto {
            tafsir_id: tafsir_id.to_string(),
            book_name,
            author: book_meta.author.filter(|s| !s.trim().is_empty()),
            edition: book_meta.edition.filter(|s| !s.trim().is_empty()),
            surah,
            requested_ayah: ayah,
            ayah_start: None,
            next_entry_ayah: None,
            text_html: String::new(),
            found: false,
        });
    };

    let next_entry_ayah: Option<u16> = conn
        .query_row(
            "SELECT ayah FROM verses WHERE surah = ?1 AND ayah > ?2 ORDER BY ayah ASC LIMIT 1",
            params![surah, ayah_start],
            |row| row.get::<_, u16>(0),
        )
        .optional()?;

    Ok(AyahTafsirDto {
        tafsir_id: tafsir_id.to_string(),
        book_name,
        author: book_meta.author.filter(|s| !s.trim().is_empty()),
        edition: book_meta.edition.filter(|s| !s.trim().is_empty()),
        surah,
        requested_ayah: ayah,
        ayah_start: Some(ayah_start),
        next_entry_ayah,
        text_html,
        found: true,
    })
}

#[tauri::command]
pub fn list_installed_tafsirs(app: AppHandle) -> Result<Vec<InstalledTafsirDto>, AppError> {
    let root = resources_root_dir(&app)?;
    list_installed_tafsirs_in_root(&root)
}

#[tauri::command]
pub fn get_active_tafsir(
    app: AppHandle,
    db: State<'_, Mutex<Connection>>,
) -> Result<Option<String>, AppError> {
    let root = resources_root_dir(&app)?;
    let installed = list_installed_tafsirs_in_root(&root)?;
    if installed.is_empty() {
        return Ok(None);
    }

    let saved = {
        let conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
        get_active_tafsir_impl(&conn)?
    };

    if let Some(id) = saved
        && installed.iter().any(|item| item.id == id)
    {
        return Ok(Some(id));
    }

    Ok(Some(installed[0].id.clone()))
}

#[tauri::command]
pub fn set_active_tafsir(
    tafsir_id: String,
    app: AppHandle,
    db: State<'_, Mutex<Connection>>,
) -> Result<String, AppError> {
    let trimmed = tafsir_id.trim();
    validate_segment(trimmed, "tafsir id")?;

    let root = resources_root_dir(&app)?;
    let dir = resource_dir(&root, "tafsir", trimmed)?;
    if !is_verified_tafsir_dir(&dir, trimmed) {
        return Err(AppError::Validation(format!(
            "tafsir resource '{trimmed}' is not installed and verified"
        )));
    }

    let conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
    set_active_tafsir_impl(&conn, trimmed)?;
    Ok(trimmed.to_string())
}

#[tauri::command]
pub fn get_ayah_tafsir(
    tafsir_id: String,
    surah: u16,
    ayah: u16,
    app: AppHandle,
) -> Result<AyahTafsirDto, AppError> {
    let trimmed = tafsir_id.trim();
    validate_segment(trimmed, "tafsir id")?;

    let root = resources_root_dir(&app)?;
    let dir = resource_dir(&root, "tafsir", trimmed)?;
    let sqlite_path = resolve_tafsir_sqlite_path(&dir, trimmed)?;
    let fallback_name = read_receipt(&dir)
        .map(|r| r.name_ar)
        .unwrap_or_else(|| trimmed.to_string());

    get_ayah_tafsir_from_path(&sqlite_path, trimmed, &fallback_name, surah, ayah)
}

#[cfg(test)]
mod tests {
    use std::time::{SystemTime, UNIX_EPOCH};

    use super::*;

    fn create_sample_tafsir_db(dir: &Path, filename: &str) -> PathBuf {
        fs::create_dir_all(dir).expect("create tafsir dir");
        let db_path = dir.join(filename);
        let conn = Connection::open(&db_path).expect("create sample sqlite");
        conn.execute_batch(
            "
            CREATE TABLE book (
              id TEXT PRIMARY KEY,
              source_id INTEGER NOT NULL,
              name TEXT NOT NULL,
              short_name TEXT,
              author TEXT NOT NULL,
              description TEXT,
              edition TEXT
            );
            CREATE TABLE verses (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              surah INTEGER NOT NULL,
              ayah INTEGER NOT NULL,
              text TEXT NOT NULL,
              UNIQUE(surah, ayah)
            );
            INSERT INTO book (id, source_id, name, short_name, author, description, edition)
            VALUES ('al_mukhtasar', 503, 'المختصر في تفسير القرآن الكريم', 'المختصر', 'مركز تفسير', 'وصف', 'الثالثة');
            INSERT INTO verses (surah, ayah, text) VALUES (1, 1, 'تفسير الفاتحة');
            INSERT INTO verses (surah, ayah, text) VALUES (10, 1, 'تفسير يونس ١-٦');
            INSERT INTO verses (surah, ayah, text) VALUES (10, 7, 'تفسير يونس ٧-١٤');
            ",
        )
        .expect("seed sample tafsir");
        db_path
    }

    #[test]
    fn resolves_single_and_grouped_ayah_tafsir_entries() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let temp_dir = std::env::temp_dir().join(format!("matloo_tafsir_test_{nanos}"));
        let db_path = create_sample_tafsir_db(&temp_dir, "al_mukhtasar.sqlite");

        // Grouped entry: Surah 10, Ayah 5 falls inside the 1..=6 entry starting at ayah 1.
        let grouped = get_ayah_tafsir_from_path(&db_path, "al_mukhtasar", "المختصر", 10, 5)
            .expect("query grouped");
        assert!(grouped.found);
        assert_eq!(grouped.ayah_start, Some(1));
        assert_eq!(grouped.next_entry_ayah, Some(7));
        assert_eq!(grouped.text_html, "تفسير يونس ١-٦");

        // Last entry in surah: Surah 10, Ayah 9 falls inside entry starting at ayah 7 with no next entry.
        let last = get_ayah_tafsir_from_path(&db_path, "al_mukhtasar", "المختصر", 10, 9)
            .expect("query last");
        assert!(last.found);
        assert_eq!(last.ayah_start, Some(7));
        assert_eq!(last.next_entry_ayah, None);

        // Missing surah returns found = false cleanly.
        let missing = get_ayah_tafsir_from_path(&db_path, "al_mukhtasar", "المختصر", 2, 1)
            .expect("query missing");
        assert!(!missing.found);

        let _ = fs::remove_dir_all(&temp_dir);
    }
}
