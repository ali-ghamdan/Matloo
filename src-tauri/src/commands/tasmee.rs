use std::collections::HashSet;
use std::fs;
use std::sync::Mutex;

use base64::Engine as _;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::db::unix_timestamp_secs;
use crate::error::AppError;

const MIN_SURAH: u16 = 1;
const MAX_SURAH: u16 = 114;
const MIN_PAGE: u16 = 1;
const MAX_PAGE: u16 = 604;
const DEFAULT_LIST_LIMIT: usize = 50;
const MAX_LIST_LIMIT: usize = 200;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TasmeeMode {
    StrictHide,
    TestingSheikh,
    FollowAlong,
}

impl TasmeeMode {
    fn as_str(self) -> &'static str {
        match self {
            Self::StrictHide => "strict_hide",
            Self::TestingSheikh => "testing_sheikh",
            Self::FollowAlong => "follow_along",
        }
    }

    fn from_db(value: &str) -> Result<Self, AppError> {
        match value {
            "strict_hide" => Ok(Self::StrictHide),
            "testing_sheikh" => Ok(Self::TestingSheikh),
            "follow_along" => Ok(Self::FollowAlong),
            other => Err(AppError::Validation(format!(
                "invalid tasmee mode in database: {other}"
            ))),
        }
    }

    fn counts_for_mastery(self) -> bool {
        !matches!(self, Self::FollowAlong)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TasmeeRangeType {
    Page,
    PageRange,
    Surah,
    Juz,
    Hizb,
    AyahRange,
}

impl TasmeeRangeType {
    fn as_str(self) -> &'static str {
        match self {
            Self::Page => "page",
            Self::PageRange => "page_range",
            Self::Surah => "surah",
            Self::Juz => "juz",
            Self::Hizb => "hizb",
            Self::AyahRange => "ayah_range",
        }
    }

    fn from_db(value: &str) -> Result<Self, AppError> {
        match value {
            "page" => Ok(Self::Page),
            "page_range" => Ok(Self::PageRange),
            "surah" => Ok(Self::Surah),
            "juz" => Ok(Self::Juz),
            "hizb" => Ok(Self::Hizb),
            "ayah_range" => Ok(Self::AyahRange),
            other => Err(AppError::Validation(format!(
                "invalid tasmee range_type in database: {other}"
            ))),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TasmeeMaskStyle {
    Hide,
    Blur,
    Block,
    None,
}

impl TasmeeMaskStyle {
    fn as_str(self) -> &'static str {
        match self {
            Self::Hide => "hide",
            Self::Blur => "blur",
            Self::Block => "block",
            Self::None => "none",
        }
    }

    fn from_db(value: &str) -> Result<Self, AppError> {
        match value {
            "hide" => Ok(Self::Hide),
            "blur" => Ok(Self::Blur),
            "block" => Ok(Self::Block),
            "none" => Ok(Self::None),
            other => Err(AppError::Validation(format!(
                "invalid tasmee mask_style in database: {other}"
            ))),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TasmeeSensitivity {
    Strict,
    Balanced,
    Sensitive,
    VerySensitive,
}

impl TasmeeSensitivity {
    fn as_str(self) -> &'static str {
        match self {
            Self::Strict => "strict",
            Self::Balanced => "balanced",
            Self::Sensitive => "sensitive",
            Self::VerySensitive => "very_sensitive",
        }
    }

    fn from_db(value: &str) -> Result<Self, AppError> {
        match value {
            "strict" => Ok(Self::Strict),
            "balanced" => Ok(Self::Balanced),
            "sensitive" => Ok(Self::Sensitive),
            "very_sensitive" => Ok(Self::VerySensitive),
            other => Err(AppError::Validation(format!(
                "invalid tasmee sensitivity in database: {other}"
            ))),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TasmeeSessionStatus {
    Active,
    Paused,
    Completed,
    Abandoned,
}

impl TasmeeSessionStatus {
    fn as_str(self) -> &'static str {
        match self {
            Self::Active => "active",
            Self::Paused => "paused",
            Self::Completed => "completed",
            Self::Abandoned => "abandoned",
        }
    }

    fn from_db(value: &str) -> Result<Self, AppError> {
        match value {
            "active" => Ok(Self::Active),
            "paused" => Ok(Self::Paused),
            "completed" => Ok(Self::Completed),
            "abandoned" => Ok(Self::Abandoned),
            other => Err(AppError::Validation(format!(
                "invalid tasmee status in database: {other}"
            ))),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TasmeeEventType {
    WrongWord,
    SkippedWord,
    ExtraWord,
    OrderError,
    Tashkeel,
    Tajweed,
    PeekWord,
    PeekAyah,
    SelfCorrected,
}

impl TasmeeEventType {
    fn as_str(self) -> &'static str {
        match self {
            Self::WrongWord => "wrong_word",
            Self::SkippedWord => "skipped_word",
            Self::ExtraWord => "extra_word",
            Self::OrderError => "order_error",
            Self::Tashkeel => "tashkeel",
            Self::Tajweed => "tajweed",
            Self::PeekWord => "peek_word",
            Self::PeekAyah => "peek_ayah",
            Self::SelfCorrected => "self_corrected",
        }
    }

    fn from_db(value: &str) -> Result<Self, AppError> {
        match value {
            "wrong_word" => Ok(Self::WrongWord),
            "skipped_word" => Ok(Self::SkippedWord),
            "extra_word" => Ok(Self::ExtraWord),
            "order_error" => Ok(Self::OrderError),
            "tashkeel" => Ok(Self::Tashkeel),
            "tajweed" => Ok(Self::Tajweed),
            "peek_word" => Ok(Self::PeekWord),
            "peek_ayah" => Ok(Self::PeekAyah),
            "self_corrected" => Ok(Self::SelfCorrected),
            other => Err(AppError::Validation(format!(
                "invalid tasmee event_type in database: {other}"
            ))),
        }
    }

    fn is_mistake(self) -> bool {
        matches!(
            self,
            Self::WrongWord
                | Self::SkippedWord
                | Self::ExtraWord
                | Self::OrderError
                | Self::Tashkeel
                | Self::Tajweed
        )
    }

    fn is_peek(self) -> bool {
        matches!(self, Self::PeekWord | Self::PeekAyah)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TasmeeSeverity {
    Red,
    Amber,
    Info,
}

impl TasmeeSeverity {
    fn as_str(self) -> &'static str {
        match self {
            Self::Red => "red",
            Self::Amber => "amber",
            Self::Info => "info",
        }
    }

    fn from_db(value: &str) -> Result<Self, AppError> {
        match value {
            "red" => Ok(Self::Red),
            "amber" => Ok(Self::Amber),
            "info" => Ok(Self::Info),
            other => Err(AppError::Validation(format!(
                "invalid tasmee severity in database: {other}"
            ))),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MasteryState {
    Weak,
    Improving,
    Mastered,
}

impl MasteryState {
    fn from_db(value: &str) -> Result<Self, AppError> {
        match value {
            "weak" => Ok(Self::Weak),
            "improving" => Ok(Self::Improving),
            "mastered" => Ok(Self::Mastered),
            other => Err(AppError::Validation(format!(
                "invalid mastery_state in database: {other}"
            ))),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TasmeeSession {
    pub id: i64,
    pub mode: TasmeeMode,
    pub range_type: TasmeeRangeType,
    pub start_page: Option<u16>,
    pub end_page: Option<u16>,
    pub start_surah: u16,
    pub start_ayah: u16,
    pub end_surah: u16,
    pub end_ayah: u16,
    pub mask_style: TasmeeMaskStyle,
    pub sensitivity: TasmeeSensitivity,
    pub hold_on_mistake: bool,
    pub detect_tajweed: bool,
    pub auto_hint_on_silence: bool,
    pub exempt_letters: Vec<String>,
    pub counts_for_mastery: bool,
    pub last_word_key: Option<String>,
    pub words_recited: u32,
    pub mistakes_count: u32,
    pub peeks_count: u32,
    pub self_corrected_count: u32,
    pub skipped_count: u32,
    pub accuracy_percent: Option<f64>,
    pub status: TasmeeSessionStatus,
    pub started_at: i64,
    pub ended_at: Option<i64>,
    pub has_audio: bool,
    pub has_summary: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TasmeeSessionReview {
    pub session: TasmeeSession,
    pub summary_json: Option<String>,
    pub audio_base64: Option<String>,
    pub audio_mime_type: Option<String>,
    pub events: Vec<TasmeeEvent>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TasmeeEvent {
    pub id: i64,
    pub session_id: i64,
    pub word_key: String,
    pub surah: u16,
    pub ayah: u16,
    pub word_index: u16,
    pub page_number: Option<u16>,
    pub event_type: TasmeeEventType,
    pub severity: TasmeeSeverity,
    pub tajweed_rule: Option<String>,
    pub expected_text: Option<String>,
    pub predicted_text: Option<String>,
    pub confidence: Option<f64>,
    pub is_uncertain: bool,
    pub snr_db: Option<f64>,
    pub dismissed: bool,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WeakSpot {
    pub word_key: String,
    pub surah: u16,
    pub ayah: u16,
    pub word_index: u16,
    pub page_number: Option<u16>,
    pub mistake_count: u32,
    pub peek_count: u32,
    pub clean_streak: u32,
    pub mastery_state: MasteryState,
    pub last_mistake_at: Option<i64>,
    pub last_reviewed_at: Option<i64>,
    pub next_review_at: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateTasmeeSessionInput {
    pub mode: TasmeeMode,
    pub range_type: TasmeeRangeType,
    pub start_page: Option<u16>,
    pub end_page: Option<u16>,
    pub start_surah: u16,
    pub start_ayah: u16,
    pub end_surah: u16,
    pub end_ayah: u16,
    pub mask_style: TasmeeMaskStyle,
    pub sensitivity: TasmeeSensitivity,
    pub hold_on_mistake: bool,
    pub detect_tajweed: bool,
    #[serde(default)]
    pub auto_hint_on_silence: bool,
    #[serde(default)]
    pub exempt_letters: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordTasmeeEventInput {
    pub session_id: i64,
    pub word_key: String,
    pub surah: u16,
    pub ayah: u16,
    pub word_index: u16,
    pub page_number: Option<u16>,
    pub event_type: TasmeeEventType,
    pub severity: TasmeeSeverity,
    pub tajweed_rule: Option<String>,
    pub expected_text: Option<String>,
    pub predicted_text: Option<String>,
    pub confidence: Option<f64>,
    #[serde(default)]
    pub is_uncertain: bool,
    pub snr_db: Option<f64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateTasmeeProgressInput {
    pub session_id: i64,
    pub last_word_key: Option<String>,
    pub words_recited: u32,
    pub status: Option<TasmeeSessionStatus>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReviewedAyahInput {
    pub surah: u16,
    pub ayah: u16,
}

fn validate_surah_ayah(surah: u16, ayah: u16) -> Result<(), AppError> {
    if !(MIN_SURAH..=MAX_SURAH).contains(&surah) {
        return Err(AppError::Validation(format!(
            "surah must be between {MIN_SURAH} and {MAX_SURAH}"
        )));
    }
    if ayah == 0 {
        return Err(AppError::Validation("ayah must be >= 1".to_string()));
    }
    Ok(())
}

fn validate_optional_page(page: Option<u16>) -> Result<(), AppError> {
    if let Some(p) = page
        && !(MIN_PAGE..=MAX_PAGE).contains(&p)
    {
        return Err(AppError::Validation(format!(
            "page must be between {MIN_PAGE} and {MAX_PAGE}"
        )));
    }
    Ok(())
}

fn clamp_limit(limit: Option<usize>) -> i64 {
    limit
        .unwrap_or(DEFAULT_LIST_LIMIT)
        .clamp(1, MAX_LIST_LIMIT) as i64
}

fn next_review_interval_sec(mistake_count: i64, clean_streak: i64) -> i64 {
    if mistake_count >= 2 || clean_streak <= 0 {
        86_400
    } else if clean_streak == 1 {
        2 * 86_400
    } else if clean_streak == 2 {
        4 * 86_400
    } else if clean_streak == 3 {
        7 * 86_400
    } else {
        14 * 86_400
    }
}

fn row_to_session(row: &rusqlite::Row<'_>) -> Result<TasmeeSession, AppError> {
    let mode_str: String = row.get(1)?;
    let range_str: String = row.get(2)?;
    let mask_str: String = row.get(9)?;
    let sens_str: String = row.get(10)?;
    let status_str: String = row.get(18)?;
    let exempt_json: Option<String> = row.get(23)?;
    let exempt_letters: Vec<String> = exempt_json
        .as_deref()
        .and_then(|raw| serde_json::from_str::<Vec<String>>(raw).ok())
        .unwrap_or_default();

    Ok(TasmeeSession {
        id: row.get(0)?,
        mode: TasmeeMode::from_db(&mode_str)?,
        range_type: TasmeeRangeType::from_db(&range_str)?,
        start_page: row.get(3)?,
        end_page: row.get(4)?,
        start_surah: row.get(5)?,
        start_ayah: row.get(6)?,
        end_surah: row.get(7)?,
        end_ayah: row.get(8)?,
        mask_style: TasmeeMaskStyle::from_db(&mask_str)?,
        sensitivity: TasmeeSensitivity::from_db(&sens_str)?,
        hold_on_mistake: row.get::<_, i64>(11)? != 0,
        detect_tajweed: row.get::<_, i64>(12)? != 0,
        auto_hint_on_silence: row.get::<_, i64>(24)? != 0,
        exempt_letters,
        counts_for_mastery: row.get::<_, i64>(13)? != 0,
        last_word_key: row.get(14)?,
        words_recited: row.get(15)?,
        mistakes_count: row.get(16)?,
        peeks_count: row.get(17)?,
        self_corrected_count: row.get(25)?,
        skipped_count: row.get(26)?,
        accuracy_percent: row.get(27)?,
        status: TasmeeSessionStatus::from_db(&status_str)?,
        started_at: row.get(19)?,
        ended_at: row.get(20)?,
        has_audio: row.get::<_, i64>(21)? != 0,
        has_summary: row.get::<_, i64>(22)? != 0,
    })
}

fn row_to_event(row: &rusqlite::Row<'_>) -> Result<TasmeeEvent, AppError> {
    let event_type_str: String = row.get(7)?;
    let severity_str: String = row.get(8)?;
    Ok(TasmeeEvent {
        id: row.get(0)?,
        session_id: row.get(1)?,
        word_key: row.get(2)?,
        surah: row.get(3)?,
        ayah: row.get(4)?,
        word_index: row.get(5)?,
        page_number: row.get(6)?,
        event_type: TasmeeEventType::from_db(&event_type_str)?,
        severity: TasmeeSeverity::from_db(&severity_str)?,
        tajweed_rule: row.get(9)?,
        expected_text: row.get(10)?,
        predicted_text: row.get(11)?,
        confidence: row.get(12)?,
        is_uncertain: row.get::<_, i64>(13)? != 0,
        snr_db: row.get(14)?,
        dismissed: row.get::<_, i64>(15)? != 0,
        created_at: row.get(16)?,
    })
}

fn fetch_session(conn: &Connection, session_id: i64) -> Result<TasmeeSession, AppError> {
    let mut stmt = conn.prepare(
        "SELECT id, mode, range_type, start_page, end_page, start_surah, start_ayah,
                end_surah, end_ayah, mask_style, sensitivity, hold_on_mistake, detect_tajweed,
                counts_for_mastery, last_word_key, words_recited, mistakes_count, peeks_count,
                status, started_at, ended_at,
                (audio_path IS NOT NULL) AS has_audio,
                (summary_json IS NOT NULL) AS has_summary,
                exempt_letters_json, auto_hint_on_silence,
                self_corrected_count, skipped_count, accuracy_percent
         FROM tasmee_sessions
         WHERE id = ?1",
    )?;

    let mut rows = stmt.query([session_id])?;
    if let Some(row) = rows.next()? {
        row_to_session(row)
    } else {
        Err(AppError::NotFound(format!(
            "tasmee session {session_id} not found"
        )))
    }
}

struct WeakSpotAggregate {
    surah: u16,
    ayah: u16,
    word_index: u16,
    page_number: Option<u16>,
    mistakes: i64,
    peeks: i64,
    last_mistake_at: Option<i64>,
}

/// Recomputes the `weak_spots` row for `word_key` from all non-dismissed events
/// belonging to mastery-counting sessions (`counts_for_mastery = 1`).
/// Deletes the row if both `mistake_count` and `peek_count` drop to 0.
fn recompute_weak_spot_for_word(
    conn: &Connection,
    word_key: &str,
    now: i64,
) -> Result<(), AppError> {
    let summary: Option<WeakSpotAggregate> = conn
        .query_row(
            "SELECT
                e.surah,
                e.ayah,
                e.word_index,
                MAX(e.page_number),
                SUM(CASE WHEN e.event_type IN ('wrong_word','skipped_word','extra_word','order_error','tashkeel','tajweed') THEN 1 ELSE 0 END),
                SUM(CASE WHEN e.event_type IN ('peek_word','peek_ayah') THEN 1 ELSE 0 END),
                MAX(CASE WHEN e.event_type IN ('wrong_word','skipped_word','extra_word','order_error','tashkeel','tajweed') THEN e.created_at ELSE NULL END)
             FROM tasmee_events e
             INNER JOIN tasmee_sessions s ON s.id = e.session_id
             WHERE e.word_key = ?1
               AND e.dismissed = 0
               AND s.counts_for_mastery = 1
             GROUP BY e.word_key",
            [word_key],
            |row| {
                Ok(WeakSpotAggregate {
                    surah: row.get(0)?,
                    ayah: row.get(1)?,
                    word_index: row.get(2)?,
                    page_number: row.get(3)?,
                    mistakes: row.get(4)?,
                    peeks: row.get(5)?,
                    last_mistake_at: row.get(6)?,
                })
            },
        )
        .optional()?;

    match summary {
        Some(agg) if agg.mistakes > 0 || agg.peeks > 0 =>
        {
            let existing_clean_streak: i64 = conn
                .query_row(
                    "SELECT clean_streak FROM weak_spots WHERE word_key = ?1",
                    [word_key],
                    |row| row.get(0),
                )
                .optional()?
                .unwrap_or(0);
            let effective_clean_streak = if agg.mistakes >= 2 {
                0
            } else {
                existing_clean_streak
            };
            let interval_sec = next_review_interval_sec(agg.mistakes, effective_clean_streak);
            let mastery_state = if agg.mistakes >= 2 { "weak" } else { "improving" };
            let next_review_at = now + interval_sec;

            conn.execute(
                "INSERT INTO weak_spots (
                    word_key, surah, ayah, word_index, page_number,
                    mistake_count, peek_count, clean_streak, mastery_state,
                    last_mistake_at, last_reviewed_at, next_review_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, ?8, ?9, ?10, ?11)
                 ON CONFLICT(word_key) DO UPDATE SET
                    page_number = COALESCE(excluded.page_number, weak_spots.page_number),
                    mistake_count = excluded.mistake_count,
                    peek_count = excluded.peek_count,
                    clean_streak = CASE
                        WHEN excluded.mistake_count >= 2 THEN 0
                        ELSE weak_spots.clean_streak
                    END,
                    mastery_state = excluded.mastery_state,
                    last_mistake_at = excluded.last_mistake_at,
                    last_reviewed_at = excluded.last_reviewed_at,
                    next_review_at = excluded.next_review_at",
                params![
                    word_key,
                    agg.surah,
                    agg.ayah,
                    agg.word_index,
                    agg.page_number,
                    agg.mistakes,
                    agg.peeks,
                    mastery_state,
                    agg.last_mistake_at,
                    now,
                    next_review_at,
                ],
            )?;
        }
        _ => {
            conn.execute("DELETE FROM weak_spots WHERE word_key = ?1", [word_key])?;
        }
    }

    Ok(())
}

/// Marks weak spots in the specified ayahs as cleanly reviewed. Only the
/// passed ayahs are updated so a partial surah session never clears
/// unreviewed sibling ayahs. Follow-along sessions are a no-op.
pub fn complete_tasmee_ayah_reviews_inner(
    conn: &mut Connection,
    session_id: i64,
    ayahs: &[ReviewedAyahInput],
) -> Result<(), AppError> {
    for ayah in ayahs {
        validate_surah_ayah(ayah.surah, ayah.ayah)?;
    }
    let now = unix_timestamp_secs();
    let tx = conn.transaction()?;
    let counts_for_mastery: Option<i64> = tx
        .query_row(
            "SELECT counts_for_mastery FROM tasmee_sessions WHERE id = ?1",
            [session_id],
            |row| row.get(0),
        )
        .optional()?;
    let counts_for_mastery = counts_for_mastery.ok_or_else(|| {
        AppError::NotFound(format!("tasmee session {session_id} not found"))
    })?;
    if counts_for_mastery == 0 {
        tx.commit()?;
        return Ok(());
    }
    let mut seen = HashSet::new();
    for ayah in ayahs {
        if !seen.insert((ayah.surah, ayah.ayah)) {
            continue;
        }
        let rows: Vec<(String, i64, i64)> = {
            let mut stmt = tx.prepare(
                "SELECT word_key, mistake_count, clean_streak
                 FROM weak_spots
                 WHERE surah = ?1 AND ayah = ?2",
            )?;
            let mapped = stmt.query_map(params![ayah.surah, ayah.ayah], |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?))
            })?;
            let mut out = Vec::new();
            for row in mapped {
                out.push(row?);
            }
            out
        };
        for (word_key, mistake_count, clean_streak) in rows {
            let next_clean_streak = clean_streak + 1;
            let effective_clean_streak = if mistake_count >= 2 {
                0
            } else {
                next_clean_streak
            };
            let interval_sec =
                next_review_interval_sec(mistake_count, effective_clean_streak);
            tx.execute(
                "UPDATE weak_spots
                 SET clean_streak = ?1, last_reviewed_at = ?2, next_review_at = ?3
                 WHERE word_key = ?4",
                params![effective_clean_streak, now, now + interval_sec, word_key],
            )?;
        }
    }
    tx.commit()?;
    Ok(())
}

pub fn create_tasmee_session_inner(
    conn: &Connection,
    input: CreateTasmeeSessionInput,
) -> Result<TasmeeSession, AppError> {
    validate_surah_ayah(input.start_surah, input.start_ayah)?;
    validate_surah_ayah(input.end_surah, input.end_ayah)?;
    validate_optional_page(input.start_page)?;
    validate_optional_page(input.end_page)?;

    if input.start_surah > input.end_surah
        || (input.start_surah == input.end_surah && input.start_ayah > input.end_ayah)
    {
        return Err(AppError::Validation(
            "start surah/ayah cannot be after end surah/ayah".to_string(),
        ));
    }

    let now = unix_timestamp_secs();
    let counts_for_mastery: i64 = if input.mode.counts_for_mastery() { 1 } else { 0 };
    let exempt_letters_json: Option<String> = if input.exempt_letters.is_empty() {
        None
    } else {
        Some(serde_json::to_string(&input.exempt_letters).unwrap_or_else(|_| "[]".to_string()))
    };

    conn.execute(
        "INSERT INTO tasmee_sessions (
            mode, range_type, start_page, end_page, start_surah, start_ayah,
            end_surah, end_ayah, mask_style, sensitivity, hold_on_mistake, detect_tajweed,
            counts_for_mastery, status, started_at, exempt_letters_json, auto_hint_on_silence
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, 'active', ?14, ?15, ?16)",
        params![
            input.mode.as_str(),
            input.range_type.as_str(),
            input.start_page,
            input.end_page,
            input.start_surah,
            input.start_ayah,
            input.end_surah,
            input.end_ayah,
            input.mask_style.as_str(),
            input.sensitivity.as_str(),
            i64::from(input.hold_on_mistake),
            i64::from(input.detect_tajweed),
            counts_for_mastery,
            now,
            exempt_letters_json,
            i64::from(input.auto_hint_on_silence),
        ],
    )?;

    let id = conn.last_insert_rowid();
    fetch_session(conn, id)
}

pub fn record_tasmee_event_inner(
    conn: &mut Connection,
    input: RecordTasmeeEventInput,
) -> Result<TasmeeEvent, AppError> {
    validate_surah_ayah(input.surah, input.ayah)?;
    validate_optional_page(input.page_number)?;
    if input.word_key.trim().is_empty() {
        return Err(AppError::Validation("word_key cannot be empty".to_string()));
    }

    let now = unix_timestamp_secs();
    let tx = conn.transaction()?;

    let exists: Option<i64> = tx
        .query_row(
            "SELECT id FROM tasmee_sessions WHERE id = ?1",
            [input.session_id],
            |row| row.get(0),
        )
        .optional()?;
    if exists.is_none() {
        return Err(AppError::NotFound(format!(
            "tasmee session {} not found",
            input.session_id
        )));
    }

    tx.execute(
        "INSERT INTO tasmee_events (
            session_id, word_key, surah, ayah, word_index, page_number,
            event_type, severity, tajweed_rule, expected_text, predicted_text,
            confidence, is_uncertain, snr_db, dismissed, created_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, 0, ?15)",
        params![
            input.session_id,
            input.word_key,
            input.surah,
            input.ayah,
            input.word_index,
            input.page_number,
            input.event_type.as_str(),
            input.severity.as_str(),
            input.tajweed_rule,
            input.expected_text,
            input.predicted_text,
            input.confidence,
            i64::from(input.is_uncertain),
            input.snr_db,
            now,
        ],
    )?;
    let event_id = tx.last_insert_rowid();

    if input.event_type == TasmeeEventType::SkippedWord {
        tx.execute(
            "UPDATE tasmee_sessions SET skipped_count = skipped_count + 1 WHERE id = ?1",
            [input.session_id],
        )?;
    } else if input.event_type == TasmeeEventType::SelfCorrected {
        tx.execute(
            "UPDATE tasmee_sessions SET self_corrected_count = self_corrected_count + 1 WHERE id = ?1",
            [input.session_id],
        )?;
    }

    if input.event_type.is_mistake() {
        tx.execute(
            "UPDATE tasmee_sessions SET mistakes_count = mistakes_count + 1 WHERE id = ?1",
            [input.session_id],
        )?;
    } else if input.event_type.is_peek() {
        tx.execute(
            "UPDATE tasmee_sessions SET peeks_count = peeks_count + 1 WHERE id = ?1",
            [input.session_id],
        )?;
    }

    tx.commit()?;

    Ok(TasmeeEvent {
        id: event_id,
        session_id: input.session_id,
        word_key: input.word_key,
        surah: input.surah,
        ayah: input.ayah,
        word_index: input.word_index,
        page_number: input.page_number,
        event_type: input.event_type,
        severity: input.severity,
        tajweed_rule: input.tajweed_rule,
        expected_text: input.expected_text,
        predicted_text: input.predicted_text,
        confidence: input.confidence,
        is_uncertain: input.is_uncertain,
        snr_db: input.snr_db,
        dismissed: false,
        created_at: now,
    })
}

pub fn update_tasmee_session_progress_inner(
    conn: &Connection,
    input: UpdateTasmeeProgressInput,
) -> Result<TasmeeSession, AppError> {
    let existing = fetch_session(conn, input.session_id)?;
    let next_status = input.status.unwrap_or(existing.status);

    conn.execute(
        "UPDATE tasmee_sessions
         SET last_word_key = COALESCE(?1, last_word_key),
             words_recited = ?2,
             status = ?3
         WHERE id = ?4",
        params![
            input.last_word_key,
            input.words_recited,
            next_status.as_str(),
            input.session_id,
        ],
    )?;

    fetch_session(conn, input.session_id)
}

pub fn finish_tasmee_session_inner(
    conn: &mut Connection,
    session_id: i64,
    words_recited: u32,
    last_word_key: Option<String>,
    accuracy_percent: Option<f64>,
) -> Result<TasmeeSession, AppError> {
    let now = unix_timestamp_secs();
    let tx = conn.transaction()?;

    let counts_for_mastery: Option<i64> = tx
        .query_row(
            "SELECT counts_for_mastery FROM tasmee_sessions WHERE id = ?1",
            [session_id],
            |row| row.get(0),
        )
        .optional()?;

    let counts_for_mastery = counts_for_mastery.ok_or_else(|| {
        AppError::NotFound(format!("tasmee session {session_id} not found"))
    })?;

    tx.execute(
        "UPDATE tasmee_sessions
         SET words_recited = ?1,
             last_word_key = COALESCE(?2, last_word_key),
             status = 'completed',
             ended_at = ?3,
             accuracy_percent = COALESCE(?4, accuracy_percent)
         WHERE id = ?5",
        params![words_recited, last_word_key, now, accuracy_percent, session_id],
    )?;

    if counts_for_mastery != 0 {
        let mut word_keys = HashSet::new();
        {
            let mut stmt = tx.prepare(
                "SELECT DISTINCT word_key FROM tasmee_events WHERE session_id = ?1",
            )?;
            let rows = stmt.query_map([session_id], |row| row.get::<_, String>(0))?;
            for key in rows {
                word_keys.insert(key?);
            }
        }
        for key in word_keys {
            recompute_weak_spot_for_word(&tx, &key, now)?;
        }
    }

    tx.commit()?;
    fetch_session(conn, session_id)
}

pub fn dismiss_tasmee_mistake_inner(
    conn: &mut Connection,
    event_id: i64,
) -> Result<(), AppError> {
    let now = unix_timestamp_secs();
    let tx = conn.transaction()?;

    let meta: Option<(i64, String, String, i64)> = tx
        .query_row(
            "SELECT session_id, word_key, event_type, dismissed
             FROM tasmee_events
             WHERE id = ?1",
            [event_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )
        .optional()?;

    let (session_id, word_key, event_type_str, already_dismissed) =
        meta.ok_or_else(|| AppError::NotFound(format!("tasmee event {event_id} not found")))?;

    if already_dismissed == 0 {
        tx.execute(
            "UPDATE tasmee_events SET dismissed = 1 WHERE id = ?1",
            [event_id],
        )?;

        let event_type = TasmeeEventType::from_db(&event_type_str)?;
        if event_type.is_mistake() {
            tx.execute(
                "UPDATE tasmee_sessions
                 SET mistakes_count = CASE WHEN mistakes_count > 0 THEN mistakes_count - 1 ELSE 0 END
                 WHERE id = ?1",
                [session_id],
            )?;
        }

        recompute_weak_spot_for_word(&tx, &word_key, now)?;
    }

    tx.commit()?;
    Ok(())
}

pub fn list_tasmee_sessions_inner(
    conn: &Connection,
    limit: Option<usize>,
) -> Result<Vec<TasmeeSession>, AppError> {
    let mut stmt = conn.prepare(
        "SELECT id, mode, range_type, start_page, end_page, start_surah, start_ayah,
                end_surah, end_ayah, mask_style, sensitivity, hold_on_mistake, detect_tajweed,
                counts_for_mastery, last_word_key, words_recited, mistakes_count, peeks_count,
                status, started_at, ended_at,
                (audio_path IS NOT NULL) AS has_audio,
                (summary_json IS NOT NULL) AS has_summary,
                exempt_letters_json, auto_hint_on_silence,
                self_corrected_count, skipped_count, accuracy_percent
         FROM tasmee_sessions
         ORDER BY started_at DESC, id DESC
         LIMIT ?1",
    )?;

    let mut rows = stmt.query([clamp_limit(limit)])?;
    let mut out = Vec::new();
    while let Some(row) = rows.next()? {
        out.push(row_to_session(row)?);
    }
    Ok(out)
}

pub fn list_weak_spots_inner(
    conn: &Connection,
    limit: Option<usize>,
) -> Result<Vec<WeakSpot>, AppError> {
    let mut stmt = conn.prepare(
        "SELECT word_key, surah, ayah, word_index, page_number,
                mistake_count, peek_count, clean_streak, mastery_state,
                last_mistake_at, last_reviewed_at, next_review_at
         FROM weak_spots
         WHERE mistake_count > 0 OR peek_count > 0
         ORDER BY mistake_count DESC, peek_count DESC, last_mistake_at DESC
         LIMIT ?1",
    )?;

    let mut rows = stmt.query([clamp_limit(limit)])?;
    let mut out = Vec::new();
    while let Some(row) = rows.next()? {
        let state_str: String = row.get(8)?;
        out.push(WeakSpot {
            word_key: row.get(0)?,
            surah: row.get(1)?,
            ayah: row.get(2)?,
            word_index: row.get(3)?,
            page_number: row.get(4)?,
            mistake_count: row.get(5)?,
            peek_count: row.get(6)?,
            clean_streak: row.get(7)?,
            mastery_state: MasteryState::from_db(&state_str)?,
            last_mistake_at: row.get(9)?,
            last_reviewed_at: row.get(10)?,
            next_review_at: row.get(11)?,
        });
    }
    Ok(out)
}

#[tauri::command]
pub fn create_tasmee_session(
    db: State<'_, Mutex<Connection>>,
    input: CreateTasmeeSessionInput,
) -> Result<TasmeeSession, AppError> {
    let conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
    create_tasmee_session_inner(&conn, input)
}

#[tauri::command]
pub fn record_tasmee_event(
    db: State<'_, Mutex<Connection>>,
    input: RecordTasmeeEventInput,
) -> Result<TasmeeEvent, AppError> {
    let mut conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
    record_tasmee_event_inner(&mut conn, input)
}

#[tauri::command]
pub fn update_tasmee_session_progress(
    db: State<'_, Mutex<Connection>>,
    input: UpdateTasmeeProgressInput,
) -> Result<TasmeeSession, AppError> {
    let conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
    update_tasmee_session_progress_inner(&conn, input)
}

#[tauri::command]
pub fn finish_tasmee_session(
    db: State<'_, Mutex<Connection>>,
    session_id: i64,
    words_recited: u32,
    last_word_key: Option<String>,
    accuracy_percent: Option<f64>,
) -> Result<TasmeeSession, AppError> {
    let mut conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
    finish_tasmee_session_inner(
        &mut conn,
        session_id,
        words_recited,
        last_word_key,
        accuracy_percent,
    )
}

#[tauri::command]
pub fn complete_tasmee_ayah_reviews(
    db: State<'_, Mutex<Connection>>,
    session_id: i64,
    ayahs: Vec<ReviewedAyahInput>,
) -> Result<(), AppError> {
    let mut conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
    complete_tasmee_ayah_reviews_inner(&mut conn, session_id, &ayahs)
}

pub fn cancel_tasmee_session_inner(
    conn: &mut Connection,
    session_id: i64,
) -> Result<Option<String>, AppError> {
    let now = unix_timestamp_secs();
    let tx = conn.transaction()?;

    let audio_path: Option<String> = tx
        .query_row(
            "SELECT audio_path FROM tasmee_sessions WHERE id = ?1",
            [session_id],
            |row| row.get(0),
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("tasmee session {session_id} not found")))?;

    let mut word_keys = HashSet::new();
    {
        let mut stmt =
            tx.prepare("SELECT DISTINCT word_key FROM tasmee_events WHERE session_id = ?1")?;
        let rows = stmt.query_map([session_id], |row| row.get::<_, String>(0))?;
        for key in rows {
            word_keys.insert(key?);
        }
    }

    tx.execute("DELETE FROM tasmee_sessions WHERE id = ?1", [session_id])?;

    for key in word_keys {
        recompute_weak_spot_for_word(&tx, &key, now)?;
    }

    tx.commit()?;
    Ok(audio_path.filter(|p| !p.trim().is_empty()))
}

#[tauri::command]
pub fn cancel_tasmee_session(
    db: State<'_, Mutex<Connection>>,
    session_id: i64,
) -> Result<(), AppError> {
    let audio_path = {
        let mut conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
        cancel_tasmee_session_inner(&mut conn, session_id)?
    };
    if let Some(path) = audio_path {
        let _ = fs::remove_file(path);
    }
    Ok(())
}

#[tauri::command]
pub fn dismiss_tasmee_mistake(
    db: State<'_, Mutex<Connection>>,
    event_id: i64,
) -> Result<(), AppError> {
    let mut conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
    dismiss_tasmee_mistake_inner(&mut conn, event_id)
}

#[tauri::command]
pub fn list_tasmee_sessions(
    db: State<'_, Mutex<Connection>>,
    limit: Option<usize>,
) -> Result<Vec<TasmeeSession>, AppError> {
    let conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
    list_tasmee_sessions_inner(&conn, limit)
}

pub fn save_tasmee_session_review_inner(
    conn: &Connection,
    session_id: i64,
    summary_json: String,
) -> Result<(), AppError> {
    let updated = conn.execute(
        "UPDATE tasmee_sessions SET summary_json = ?2 WHERE id = ?1",
        params![session_id, summary_json],
    )?;
    if updated == 0 {
        return Err(AppError::NotFound(format!(
            "tasmee session {session_id} not found"
        )));
    }
    Ok(())
}

fn audio_extension_for_mime(mime_type: &str) -> &'static str {
    let lower = mime_type.to_ascii_lowercase();
    if lower.contains("ogg") {
        "ogg"
    } else if lower.contains("wav") {
        "wav"
    } else if lower.contains("mp4") || lower.contains("m4a") {
        "m4a"
    } else {
        "webm"
    }
}

pub fn get_tasmee_session_review_inner(
    conn: &Connection,
    session_id: i64,
) -> Result<TasmeeSessionReview, AppError> {
    let session = fetch_session(conn, session_id)?;
    let (summary_json, audio_path, audio_mime_type): (
        Option<String>,
        Option<String>,
        Option<String>,
    ) = conn.query_row(
        "SELECT summary_json, audio_path, audio_mime_type FROM tasmee_sessions WHERE id = ?1",
        [session_id],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    )?;

    let audio_base64 = match audio_path {
        Some(path) if !path.is_empty() => match fs::read(&path) {
            Ok(bytes) => Some(base64::engine::general_purpose::STANDARD.encode(bytes)),
            Err(_) => None,
        },
        _ => None,
    };

    let mut stmt = conn.prepare(
        "SELECT id, session_id, word_key, surah, ayah, word_index, page_number, event_type, severity, tajweed_rule, expected_text, predicted_text, confidence, is_uncertain, snr_db, dismissed, created_at FROM tasmee_events WHERE session_id = ?1 ORDER BY created_at ASC, id ASC",
    )?;
    let mut rows = stmt.query([session_id])?;
    let mut events = Vec::new();
    while let Some(row) = rows.next()? {
        events.push(row_to_event(row)?);
    }
    drop(rows);
    drop(stmt);

    Ok(TasmeeSessionReview {
        session,
        summary_json,
        audio_base64,
        audio_mime_type,
        events,
    })
}

#[tauri::command]
pub fn list_weak_spots(
    db: State<'_, Mutex<Connection>>,
    limit: Option<usize>,
) -> Result<Vec<WeakSpot>, AppError> {
    let conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
    list_weak_spots_inner(&conn, limit)
}

#[tauri::command]
pub fn save_tasmee_session_review(
    db: State<'_, Mutex<Connection>>,
    session_id: i64,
    summary_json: String,
) -> Result<(), AppError> {
    let conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
    save_tasmee_session_review_inner(&conn, session_id, summary_json)
}

#[tauri::command]
pub fn save_tasmee_audio(
    app: tauri::AppHandle,
    db: State<'_, Mutex<Connection>>,
    session_id: i64,
    audio_base64: String,
    mime_type: String,
) -> Result<(), AppError> {
    use base64::Engine as _;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(&audio_base64)
        .map_err(|e| AppError::Validation(format!("invalid base64 audio: {e}")))?;

    let dir = crate::storage_paths::sessions_dir(&app)?;
    fs::create_dir_all(&dir)?;

    let ext = audio_extension_for_mime(&mime_type);
    let file_path = dir.join(format!("session_{session_id}.{ext}"));
    fs::write(&file_path, &bytes)?;

    let path_str = file_path.to_string_lossy().to_string();
    let conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
    let updated = conn.execute(
        "UPDATE tasmee_sessions SET audio_path = ?2, audio_mime_type = ?3 WHERE id = ?1",
        params![session_id, path_str, mime_type],
    )?;
    if updated == 0 {
        return Err(AppError::NotFound(format!(
            "tasmee session {session_id} not found"
        )));
    }
    Ok(())
}

pub fn delete_all_tasmee_sessions_inner(
    conn: &mut Connection,
) -> Result<Vec<String>, AppError> {
    let tx = conn.transaction()?;
    let mut audio_paths = Vec::new();
    {
        let mut stmt = tx.prepare(
            "SELECT audio_path FROM tasmee_sessions WHERE audio_path IS NOT NULL AND audio_path != ''",
        )?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            audio_paths.push(row.get::<_, String>(0)?);
        }
    }
    tx.execute("DELETE FROM tasmee_sessions", [])?;
    tx.execute("DELETE FROM weak_spots", [])?;
    tx.commit()?;
    Ok(audio_paths)
}

#[tauri::command]
pub fn delete_all_tasmee_sessions(
    db: State<'_, Mutex<Connection>>,
) -> Result<(), AppError> {
    let audio_paths = {
        let mut conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
        delete_all_tasmee_sessions_inner(&mut conn)?
    };
    for path in audio_paths {
        let _ = fs::remove_file(path);
    }
    Ok(())
}

#[tauri::command]
pub fn get_tasmee_session_review(
    db: State<'_, Mutex<Connection>>,
    session_id: i64,
) -> Result<TasmeeSessionReview, AppError> {
    let conn = db.lock().map_err(|_| AppError::LockPoisoned)?;
    get_tasmee_session_review_inner(&conn, session_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations::run_migrations;

    fn open_test_db() -> Connection {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        conn.execute_batch("PRAGMA foreign_keys = ON;")
            .expect("enable foreign keys");
        run_migrations(&mut conn).expect("run migrations");
        conn
    }

    fn sample_session_input(mode: TasmeeMode) -> CreateTasmeeSessionInput {
        CreateTasmeeSessionInput {
            mode,
            range_type: TasmeeRangeType::Page,
            start_page: Some(1),
            end_page: Some(1),
            start_surah: 1,
            start_ayah: 1,
            end_surah: 1,
            end_ayah: 7,
            mask_style: TasmeeMaskStyle::Hide,
            sensitivity: TasmeeSensitivity::Strict,
            hold_on_mistake: false,
            detect_tajweed: false,
            auto_hint_on_silence: false,
            exempt_letters: Vec::new(),
        }
    }

    #[test]
    fn strict_hide_session_persists_events_and_populates_weak_spots() {
        let mut conn = open_test_db();
        let session = create_tasmee_session_inner(&conn, sample_session_input(TasmeeMode::StrictHide))
            .expect("create session");
        assert!(session.counts_for_mastery);
        assert_eq!(session.status, TasmeeSessionStatus::Active);

        record_tasmee_event_inner(
            &mut conn,
            RecordTasmeeEventInput {
                session_id: session.id,
                word_key: "1:2:2".to_string(),
                surah: 1,
                ayah: 2,
                word_index: 2,
                page_number: Some(1),
                event_type: TasmeeEventType::WrongWord,
                severity: TasmeeSeverity::Red,
                tajweed_rule: Some("cons_sub".to_string()),
                expected_text: None,
                predicted_text: None,
                confidence: Some(4.2),
                is_uncertain: false,
                snr_db: None,
            },
        )
        .expect("record mistake");

        record_tasmee_event_inner(
            &mut conn,
            RecordTasmeeEventInput {
                session_id: session.id,
                word_key: "1:2:2".to_string(),
                surah: 1,
                ayah: 2,
                word_index: 2,
                page_number: Some(1),
                event_type: TasmeeEventType::PeekWord,
                severity: TasmeeSeverity::Info,
                tajweed_rule: None,
                expected_text: None,
                predicted_text: None,
                confidence: None,
                is_uncertain: false,
                snr_db: None,
            },
        )
        .expect("record peek");

        let finished = finish_tasmee_session_inner(
            &mut conn,
            session.id,
            29,
            Some("1:7:9".to_string()),
            Some(94.5),
        )
        .expect("finish session");
        assert_eq!(finished.status, TasmeeSessionStatus::Completed);
        assert_eq!(finished.words_recited, 29);
        assert_eq!(finished.mistakes_count, 1);
        assert_eq!(finished.peeks_count, 1);
        assert_eq!(finished.accuracy_percent, Some(94.5));

        let weak_spots = list_weak_spots_inner(&conn, None).expect("list weak spots");
        assert_eq!(weak_spots.len(), 1);
        assert_eq!(weak_spots[0].word_key, "1:2:2");
        assert_eq!(weak_spots[0].mistake_count, 1);
        assert_eq!(weak_spots[0].peek_count, 1);

        let sample_json = r#"{"wordsRecited":29}"#.to_string();
        save_tasmee_session_review_inner(&conn, session.id, sample_json.clone())
            .expect("save session review");
        let review = get_tasmee_session_review_inner(&conn, session.id).expect("get review");
        assert!(review.session.has_summary);
        assert!(!review.session.has_audio);
        assert_eq!(review.summary_json, Some(sample_json));
    }

    #[test]
    fn delete_all_tasmee_sessions_clears_sessions_events_and_weak_spots() {
        let mut conn = open_test_db();
        let session = create_tasmee_session_inner(&conn, sample_session_input(TasmeeMode::StrictHide))
            .expect("create session");
        conn.execute(
            "UPDATE tasmee_sessions SET audio_path = '/tmp/nonexistent_tasmee_audio.webm' WHERE id = ?1",
            [session.id],
        )
        .expect("set audio_path");

        let paths = delete_all_tasmee_sessions_inner(&mut conn).expect("delete all");
        assert_eq!(paths, vec!["/tmp/nonexistent_tasmee_audio.webm".to_string()]);
        assert!(list_tasmee_sessions_inner(&conn, None).expect("list sessions").is_empty());
        assert!(list_weak_spots_inner(&conn, None).expect("list weak spots").is_empty());
    }

    #[test]
    fn follow_along_session_does_not_affect_weak_spots_mastery() {
        let mut conn = open_test_db();
        let session = create_tasmee_session_inner(&conn, sample_session_input(TasmeeMode::FollowAlong))
            .expect("create follow_along session");
        assert!(!session.counts_for_mastery);

        record_tasmee_event_inner(
            &mut conn,
            RecordTasmeeEventInput {
                session_id: session.id,
                word_key: "1:3:1".to_string(),
                surah: 1,
                ayah: 3,
                word_index: 1,
                page_number: Some(1),
                event_type: TasmeeEventType::WrongWord,
                severity: TasmeeSeverity::Red,
                tajweed_rule: Some("vowel_sub".to_string()),
                expected_text: None,
                predicted_text: None,
                confidence: Some(2.8),
                is_uncertain: false,
                snr_db: None,
            },
        )
        .expect("record event");

        finish_tasmee_session_inner(&mut conn, session.id, 10, Some("1:3:2".to_string()), None)
            .expect("finish follow_along");

        let weak_spots = list_weak_spots_inner(&conn, None).expect("list weak spots");
        assert!(weak_spots.is_empty());
    }

    #[test]
    fn completing_clean_review_updates_only_completed_ayahs_and_advances_streak() {
        let mut conn = open_test_db();
        let session = create_tasmee_session_inner(&conn, sample_session_input(TasmeeMode::StrictHide))
            .expect("create session");

        for (word_key, ayah, word_index) in [
            ("2:255:1", 255, 1),
            ("2:255:2", 255, 2),
            ("2:256:1", 256, 1),
        ] {
            record_tasmee_event_inner(
                &mut conn,
                RecordTasmeeEventInput {
                    session_id: session.id,
                    word_key: word_key.to_string(),
                    surah: 2,
                    ayah,
                    word_index,
                    page_number: Some(42),
                    event_type: TasmeeEventType::WrongWord,
                    severity: TasmeeSeverity::Red,
                    tajweed_rule: Some("cons_sub".to_string()),
                    expected_text: None,
                    predicted_text: None,
                    confidence: Some(3.0),
                    is_uncertain: false,
                    snr_db: None,
                },
            )
            .expect("record wrong word");
        }

        finish_tasmee_session_inner(
            &mut conn,
            session.id,
            6,
            Some("2:256:1".to_string()),
            None,
        )
        .expect("finish session");

        let before = list_weak_spots_inner(&conn, None).expect("list weak spots");
        let sibling_before = before
            .iter()
            .find(|spot| spot.word_key == "2:256:1")
            .expect("sibling weak spot")
            .clone();

        complete_tasmee_ayah_reviews_inner(
            &mut conn,
            session.id,
            &[ReviewedAyahInput {
                surah: 2,
                ayah: 255,
            }],
        )
        .expect("complete ayah 255");

        let after = list_weak_spots_inner(&conn, None).expect("list weak spots");
        for key in ["2:255:1", "2:255:2"] {
            let spot = after
                .iter()
                .find(|spot| spot.word_key == key)
                .expect("reviewed weak spot");
            assert_eq!(spot.clean_streak, 1);
            assert!(spot.last_reviewed_at.is_some());
            assert_eq!(
                spot.next_review_at.unwrap() - spot.last_reviewed_at.unwrap(),
                2 * 86_400
            );
        }
        let sibling = after
            .iter()
            .find(|spot| spot.word_key == "2:256:1")
            .expect("sibling weak spot");
        assert_eq!(sibling.clean_streak, sibling_before.clean_streak);
        assert_eq!(sibling.last_reviewed_at, sibling_before.last_reviewed_at);
        assert_eq!(sibling.next_review_at, sibling_before.next_review_at);

        complete_tasmee_ayah_reviews_inner(
            &mut conn,
            session.id,
            &[ReviewedAyahInput {
                surah: 2,
                ayah: 255,
            }],
        )
        .expect("complete ayah 255 again");
        let after_two = list_weak_spots_inner(&conn, None).expect("list weak spots");
        let spot = after_two
            .iter()
            .find(|spot| spot.word_key == "2:255:1")
            .expect("reviewed weak spot");
        assert_eq!(spot.clean_streak, 2);
        assert_eq!(
            spot.next_review_at.unwrap() - spot.last_reviewed_at.unwrap(),
            4 * 86_400
        );
    }

    #[test]
    fn repeat_mistakes_reset_clean_streak_and_clean_review_keeps_it_zero() {
        let mut conn = open_test_db();
        let first_session =
            create_tasmee_session_inner(&conn, sample_session_input(TasmeeMode::StrictHide))
                .expect("create first session");
        record_tasmee_event_inner(
            &mut conn,
            RecordTasmeeEventInput {
                session_id: first_session.id,
                word_key: "1:2:1".to_string(),
                surah: 1,
                ayah: 2,
                word_index: 1,
                page_number: Some(1),
                event_type: TasmeeEventType::WrongWord,
                severity: TasmeeSeverity::Red,
                tajweed_rule: Some("cons_sub".to_string()),
                expected_text: None,
                predicted_text: None,
                confidence: Some(2.0),
                is_uncertain: false,
                snr_db: None,
            },
        )
        .expect("record first wrong word");
        finish_tasmee_session_inner(&mut conn, first_session.id, 1, None, None)
            .expect("finish first session");

        complete_tasmee_ayah_reviews_inner(
            &mut conn,
            first_session.id,
            &[ReviewedAyahInput { surah: 1, ayah: 2 }],
        )
        .expect("complete first review");
        complete_tasmee_ayah_reviews_inner(
            &mut conn,
            first_session.id,
            &[ReviewedAyahInput { surah: 1, ayah: 2 }],
        )
        .expect("complete second review");
        let spotted = list_weak_spots_inner(&conn, None).expect("list spots");
        assert_eq!(spotted[0].clean_streak, 2);

        let second_session =
            create_tasmee_session_inner(&conn, sample_session_input(TasmeeMode::StrictHide))
                .expect("create second session");
        for _ in 0..2 {
            record_tasmee_event_inner(
                &mut conn,
                RecordTasmeeEventInput {
                    session_id: second_session.id,
                    word_key: "1:2:1".to_string(),
                    surah: 1,
                    ayah: 2,
                    word_index: 1,
                    page_number: Some(1),
                    event_type: TasmeeEventType::WrongWord,
                    severity: TasmeeSeverity::Red,
                    tajweed_rule: Some("cons_sub".to_string()),
                    expected_text: None,
                    predicted_text: None,
                    confidence: Some(2.0),
                    is_uncertain: false,
                    snr_db: None,
                },
            )
            .expect("record repeat wrong word");
        }
        finish_tasmee_session_inner(&mut conn, second_session.id, 1, None, None)
            .expect("finish second session");

        let reset = list_weak_spots_inner(&conn, None).expect("list spots");
        let spot = reset
            .iter()
            .find(|s| s.word_key == "1:2:1")
            .expect("weak spot");
        assert_eq!(spot.mistake_count, 3);
        assert_eq!(spot.clean_streak, 0);

        complete_tasmee_ayah_reviews_inner(
            &mut conn,
            second_session.id,
            &[ReviewedAyahInput { surah: 1, ayah: 2 }],
        )
        .expect("complete review after repeat mistakes");
        let after = list_weak_spots_inner(&conn, None).expect("list spots");
        let spot = after
            .iter()
            .find(|s| s.word_key == "1:2:1")
            .expect("weak spot");
        assert_eq!(spot.clean_streak, 0);
        assert_eq!(
            spot.next_review_at.unwrap() - spot.last_reviewed_at.unwrap(),
            86_400
        );
    }

    #[test]
    fn follow_along_review_completion_is_a_noop() {
        let mut conn = open_test_db();
        let mastery_session =
            create_tasmee_session_inner(&conn, sample_session_input(TasmeeMode::StrictHide))
                .expect("create mastery session");
        record_tasmee_event_inner(
            &mut conn,
            RecordTasmeeEventInput {
                session_id: mastery_session.id,
                word_key: "1:5:1".to_string(),
                surah: 1,
                ayah: 5,
                word_index: 1,
                page_number: Some(1),
                event_type: TasmeeEventType::WrongWord,
                severity: TasmeeSeverity::Red,
                tajweed_rule: Some("vowel_sub".to_string()),
                expected_text: None,
                predicted_text: None,
                confidence: Some(2.5),
                is_uncertain: false,
                snr_db: None,
            },
        )
        .expect("record wrong word");
        finish_tasmee_session_inner(&mut conn, mastery_session.id, 2, None, None)
            .expect("finish mastery session");
        let before = list_weak_spots_inner(&conn, None).expect("list weak spots");

        let follow_session =
            create_tasmee_session_inner(&conn, sample_session_input(TasmeeMode::FollowAlong))
                .expect("create follow session");
        complete_tasmee_ayah_reviews_inner(
            &mut conn,
            follow_session.id,
            &[ReviewedAyahInput {
                surah: 1,
                ayah: 5,
            }],
        )
        .expect("complete follow-along review");

        let after = list_weak_spots_inner(&conn, None).expect("list weak spots");
        assert_eq!(before, after);
    }

    #[test]
    fn dismissing_false_positive_rolls_back_session_count_and_weak_spots() {
        let mut conn = open_test_db();
        let session = create_tasmee_session_inner(&conn, sample_session_input(TasmeeMode::TestingSheikh))
            .expect("create testing session");

        let event = record_tasmee_event_inner(
            &mut conn,
            RecordTasmeeEventInput {
                session_id: session.id,
                word_key: "1:4:1".to_string(),
                surah: 1,
                ayah: 4,
                word_index: 1,
                page_number: Some(1),
                event_type: TasmeeEventType::WrongWord,
                severity: TasmeeSeverity::Red,
                tajweed_rule: Some("cons_sub".to_string()),
                expected_text: None,
                predicted_text: None,
                confidence: Some(3.1),
                is_uncertain: false,
                snr_db: None,
            },
        )
        .expect("record mistake");

        finish_tasmee_session_inner(&mut conn, session.id, 12, Some("1:4:3".to_string()), None)
            .expect("finish session");
        assert_eq!(list_weak_spots_inner(&conn, None).expect("list").len(), 1);

        dismiss_tasmee_mistake_inner(&mut conn, event.id).expect("dismiss false positive");

        let sessions = list_tasmee_sessions_inner(&conn, None).expect("list sessions");
        assert_eq!(sessions[0].mistakes_count, 0);
        assert!(list_weak_spots_inner(&conn, None).expect("list after dismiss").is_empty());
    }

    #[test]
    fn cancel_tasmee_session_deletes_session_events_and_weak_spots() {
        let mut conn = open_test_db();
        let mut input = sample_session_input(TasmeeMode::StrictHide);
        input.auto_hint_on_silence = true;
        input.exempt_letters = vec!["ر".to_string(), "س".to_string()];

        let session = create_tasmee_session_inner(&conn, input).expect("create session");
        assert!(session.auto_hint_on_silence);
        assert_eq!(session.exempt_letters, vec!["ر".to_string(), "س".to_string()]);

        record_tasmee_event_inner(
            &mut conn,
            RecordTasmeeEventInput {
                session_id: session.id,
                word_key: "1:5:1".to_string(),
                surah: 1,
                ayah: 5,
                word_index: 1,
                page_number: Some(1),
                event_type: TasmeeEventType::SelfCorrected,
                severity: TasmeeSeverity::Info,
                tajweed_rule: None,
                expected_text: None,
                predicted_text: None,
                confidence: None,
                is_uncertain: true,
                snr_db: Some(4.5),
            },
        )
        .expect("record self_corrected");

        cancel_tasmee_session_inner(&mut conn, session.id).expect("cancel session");
        assert!(list_tasmee_sessions_inner(&conn, None)
            .expect("list sessions")
            .is_empty());
        assert!(list_weak_spots_inner(&conn, None)
            .expect("list weak spots")
            .is_empty());
    }
}
