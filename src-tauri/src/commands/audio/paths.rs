use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};

use tauri::{AppHandle, Manager};

use crate::error::AppError;

pub(super) const ALLOWED_TIERS: [&str; 3] = ["original", "mp3_64", "opus_48"];
pub(super) const AUDIO_PART_SUFFIX: &str = ".part";

pub(super) fn validate_tier(tier: &str) -> Result<(), AppError> {
    if !ALLOWED_TIERS.contains(&tier) {
        return Err(AppError::Validation(format!("invalid audio tier '{tier}'")));
    }
    Ok(())
}

fn is_windows_reserved_stem(stem: &str) -> bool {
    let upper = stem.to_ascii_uppercase();
    if matches!(upper.as_str(), "CON" | "PRN" | "AUX" | "NUL") {
        return true;
    }
    let Some(rest) = upper
        .strip_prefix("COM")
        .or_else(|| upper.strip_prefix("LPT"))
    else {
        return false;
    };
    matches!(rest, "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9")
}

fn is_safe_recitation_segment(segment: &str) -> bool {
    !segment.is_empty()
        && segment != "."
        && segment != ".."
        && !segment.starts_with('.')
        && !segment.ends_with('.')
        && !segment.contains("..")
        && segment
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'))
        && !is_windows_reserved_stem(segment.split('.').next().unwrap_or_default())
}

pub(crate) fn sanitize_recitation_dir(code: &str) -> Result<String, AppError> {
    let trimmed = code.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation(format!(
            "invalid recitation code '{code}'"
        )));
    }
    for segment in trimmed.split('/') {
        if !is_safe_recitation_segment(segment) {
            return Err(AppError::Validation(format!(
                "invalid recitation code '{code}'"
            )));
        }
    }
    Ok(trimmed.replace('/', "__"))
}

pub(super) fn recitations_root(app: &AppHandle) -> Result<PathBuf, AppError> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::Io(io::Error::other(e.to_string())))?;
    Ok(app_data_dir.join("recitations"))
}

pub(super) fn recitation_dir_under_root(
    root: &Path,
    safe_dir: &str,
    tier: &str,
) -> Result<PathBuf, AppError> {
    validate_tier(tier)?;
    if !is_safe_recitation_segment(safe_dir) {
        return Err(AppError::Validation(format!(
            "invalid recitation directory '{safe_dir}'"
        )));
    }
    let mut safe_components = Path::new(safe_dir).components();
    if !matches!(
        (safe_components.next(), safe_components.next()),
        (Some(Component::Normal(_)), None)
    ) {
        return Err(AppError::Validation(format!(
            "invalid recitation directory '{safe_dir}'"
        )));
    }

    let dir = root.join(safe_dir).join(tier);
    let relative = dir.strip_prefix(root).map_err(|_| {
        AppError::Validation(format!("recitation path escapes root: {safe_dir}/{tier}"))
    })?;
    let mut components = relative.components();
    if !matches!(
        (components.next(), components.next(), components.next()),
        (Some(Component::Normal(_)), Some(Component::Normal(_)), None)
    ) {
        return Err(AppError::Validation(format!(
            "recitation path escapes root: {safe_dir}/{tier}"
        )));
    }

    if let Ok(canonical_root) = fs::canonicalize(root) {
        for candidate in [root.join(safe_dir), dir.clone()] {
            if let Ok(canonical) = fs::canonicalize(candidate)
                && (!canonical.starts_with(&canonical_root) || canonical == canonical_root)
            {
                return Err(AppError::Validation(format!(
                    "recitation path escapes root: {safe_dir}/{tier}"
                )));
            }
        }
    }

    Ok(dir)
}

pub(super) fn recitation_tier_dir(
    app: &AppHandle,
    recitation_code: &str,
    tier: &str,
) -> Result<PathBuf, AppError> {
    let root = recitations_root(app)?;
    let safe_dir = sanitize_recitation_dir(recitation_code)?;
    recitation_dir_under_root(&root, &safe_dir, tier)
}

pub(super) fn download_key(recitation_code: &str, tier: &str) -> Result<String, AppError> {
    Ok(format!(
        "audio/{}/{tier}",
        sanitize_recitation_dir(recitation_code)?
    ))
}

pub(super) fn surah_download_key(
    recitation_code: &str,
    tier: &str,
    surah: u16,
) -> Result<String, AppError> {
    Ok(format!(
        "audio-surah/{}/{tier}/{surah:03}",
        sanitize_recitation_dir(recitation_code)?
    ))
}

pub(super) fn scan_downloaded_surahs_on_disk(
    target_dir: &Path,
    tier: &str,
) -> Vec<(u16, u64, String)> {
    let extensions: [&str; 2] = if tier == "opus_48" {
        ["opus", "mp3"]
    } else {
        ["mp3", "opus"]
    };
    let mut out = Vec::new();
    for surah in 1..=114u16 {
        for ext in extensions {
            let path = target_dir.join(format!("{surah:03}.{ext}"));
            if path.is_file() {
                let bytes = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
                out.push((surah, bytes, ext.to_string()));
                break;
            }
        }
    }
    out
}

pub(super) fn has_partial_surah_on_disk(target_dir: &Path, surah: u16, tier: &str) -> bool {
    let extensions: [&str; 2] = if tier == "opus_48" {
        ["opus", "mp3"]
    } else {
        ["mp3", "opus"]
    };
    extensions.iter().any(|ext| {
        target_dir
            .join(format!("{surah:03}.{ext}{AUDIO_PART_SUFFIX}"))
            .is_file()
    })
}

pub(super) fn partial_surah_bytes_on_disk(target_dir: &Path, surah: u16, tier: &str) -> u64 {
    let extensions: [&str; 2] = if tier == "opus_48" {
        ["opus", "mp3"]
    } else {
        ["mp3", "opus"]
    };
    for ext in extensions {
        let path = target_dir.join(format!("{surah:03}.{ext}{AUDIO_PART_SUFFIX}"));
        if path.is_file() {
            return fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        }
    }
    0
}

pub(crate) fn parse_byte_range(header: &str, total_len: u64) -> Option<(u64, u64)> {
    if total_len == 0 {
        return None;
    }
    let spec = header.trim().strip_prefix("bytes=")?;
    if spec.contains(',') {
        return None;
    }
    let (start_raw, end_raw) = spec.split_once('-')?;
    let start_raw = start_raw.trim();
    let end_raw = end_raw.trim();

    if start_raw.is_empty() {
        let suffix: u64 = end_raw.parse().ok()?;
        if suffix == 0 {
            return None;
        }
        return Some((total_len.saturating_sub(suffix), total_len - 1));
    }

    let start: u64 = start_raw.parse().ok()?;
    if start >= total_len {
        return None;
    }
    let end = if end_raw.is_empty() {
        total_len - 1
    } else {
        end_raw.parse::<u64>().ok()?.min(total_len - 1)
    };
    if end < start {
        return None;
    }
    Some((start, end))
}

pub(crate) fn encode_uri_path_segment(segment: &str) -> String {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    let mut encoded = String::with_capacity(segment.len());
    for byte in segment.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            encoded.push(byte as char);
        } else {
            encoded.push('%');
            encoded.push(HEX[(byte >> 4) as usize] as char);
            encoded.push(HEX[(byte & 0x0f) as usize] as char);
        }
    }
    encoded
}
