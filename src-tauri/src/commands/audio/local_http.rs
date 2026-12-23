use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use super::paths::*;
pub(super) const MAX_AUDIO_RESPONSE_BYTES: u64 = 1024 * 1024;

pub(super) fn local_audio_url(path: &str) -> String {
    if cfg!(any(target_os = "windows", target_os = "android")) {
        format!("http://matloo-audio.localhost/{path}")
    } else {
        format!("matloo-audio://localhost/{path}")
    }
}

fn percent_decode_path(input: &str) -> Option<String> {
    let bytes = input.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            if index + 2 >= bytes.len() {
                return None;
            }
            let hex_digit = |byte: u8| -> Option<u8> {
                match byte {
                    b'0'..=b'9' => Some(byte - b'0'),
                    b'a'..=b'f' => Some(byte - b'a' + 10),
                    b'A'..=b'F' => Some(byte - b'A' + 10),
                    _ => None,
                }
            };
            let high = hex_digit(bytes[index + 1])?;
            let low = hex_digit(bytes[index + 2])?;
            decoded.push((high << 4) | low);
            index += 3;
        } else {
            decoded.push(bytes[index]);
            index += 1;
        }
    }
    String::from_utf8(decoded).ok()
}

fn resolve_local_audio_file(app_data_dir: &Path, uri_path: &str) -> Option<PathBuf> {
    let relative = uri_path.strip_prefix('/')?;
    let decoded = percent_decode_path(relative)?;
    if decoded.len() > 512 || decoded.contains('\0') || decoded.contains("//") {
        return None;
    }
    let mut segments = decoded.split('/');
    let safe_dir = segments.next()?;
    let tier = segments.next()?;
    let filename = segments.next()?;
    if segments.next().is_some() {
        return None;
    }
    if safe_dir.is_empty()
        || safe_dir == "."
        || safe_dir == ".."
        || safe_dir.contains("..")
        || safe_dir.contains('\\')
        || !safe_dir
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'))
    {
        return None;
    }
    if !ALLOWED_TIERS.contains(&tier) {
        return None;
    }
    let (stem, extension) = filename.split_once('.')?;
    if stem.len() != 3 || !stem.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    let surah: u16 = stem.parse().ok()?;
    if !(1..=114).contains(&surah) || !matches!(extension, "mp3" | "opus") {
        return None;
    }

    let canonical_root = fs::canonicalize(app_data_dir.join("recitations")).ok()?;
    let canonical_file =
        fs::canonicalize(canonical_root.join(safe_dir).join(tier).join(filename)).ok()?;
    if !canonical_file.starts_with(&canonical_root) || !canonical_file.is_file() {
        return None;
    }
    Some(canonical_file)
}

fn audio_content_type(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "opus" => "audio/ogg",
        "mp3" => "audio/mpeg",
        _ => "application/octet-stream",
    }
}

fn audio_error_response(status: u16, body: &'static str) -> tauri::http::Response<Vec<u8>> {
    tauri::http::Response::builder()
        .status(status)
        .header("Content-Type", "text/plain; charset=utf-8")
        .body(body.as_bytes().to_vec())
        .expect("static audio error response")
}

pub(crate) fn serve_local_audio_request(
    app_data_dir: &Path,
    method: &str,
    uri_path: &str,
    range_header: Option<&str>,
) -> tauri::http::Response<Vec<u8>> {
    if method != "GET" && method != "HEAD" {
        let mut response = audio_error_response(405, "Method Not Allowed");
        response
            .headers_mut()
            .insert("Allow", "GET, HEAD".parse().expect("valid Allow header"));
        return response;
    }

    let Some(file_path) = resolve_local_audio_file(app_data_dir, uri_path) else {
        return audio_error_response(404, "Not Found");
    };
    let Ok(mut file) = fs::File::open(&file_path) else {
        return audio_error_response(404, "Not Found");
    };
    let Ok(metadata) = file.metadata() else {
        return audio_error_response(404, "Not Found");
    };
    if !metadata.is_file() {
        return audio_error_response(404, "Not Found");
    }

    let total_len = metadata.len();
    let (status, start, end) = if let Some(header) = range_header {
        match parse_byte_range(header, total_len) {
            Some((start, end)) => {
                let end = start + (end - start).min(MAX_AUDIO_RESPONSE_BYTES - 1);
                (206, start, end)
            }
            None => {
                return tauri::http::Response::builder()
                    .status(416)
                    .header("Content-Range", format!("bytes */{total_len}"))
                    .header("Content-Type", "text/plain; charset=utf-8")
                    .body(b"Range Not Satisfiable".to_vec())
                    .expect("valid range error response");
            }
        }
    } else if total_len > MAX_AUDIO_RESPONSE_BYTES {
        (206, 0, MAX_AUDIO_RESPONSE_BYTES - 1)
    } else {
        (200, 0, total_len.saturating_sub(1))
    };

    let len = if total_len == 0 { 0 } else { end - start + 1 };
    let mut body = Vec::new();
    if method != "HEAD" && len > 0 {
        if file.seek(SeekFrom::Start(start)).is_err() {
            return audio_error_response(500, "Read Error");
        }
        let mut buffer = vec![0u8; len as usize];
        if file.read_exact(&mut buffer).is_err() {
            return audio_error_response(500, "Read Error");
        }
        body = buffer;
    }

    let mut builder = tauri::http::Response::builder()
        .status(status)
        .header("Content-Type", audio_content_type(&file_path))
        .header("Accept-Ranges", "bytes")
        .header("Content-Length", len.to_string());
    if status == 206 {
        builder = builder.header("Content-Range", format!("bytes {start}-{end}/{total_len}"));
    }
    builder.body(body).expect("valid local audio response")
}
