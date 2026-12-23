use std::fs;
use std::path::PathBuf;

use tokio_util::sync::CancellationToken;

use crate::error::AppError;

use super::local_http::*;
use super::paths::*;
use super::*;

#[test]
fn parse_byte_range_supports_common_forms() {
    assert_eq!(parse_byte_range("bytes=0-99", 1000), Some((0, 99)));
    assert_eq!(parse_byte_range("bytes=100-", 1000), Some((100, 999)));
    assert_eq!(parse_byte_range("bytes=-50", 1000), Some((950, 999)));
    assert_eq!(parse_byte_range("bytes=0-5000", 1000), Some((0, 999)));
    assert_eq!(parse_byte_range("bytes=-5000", 1000), Some((0, 999)));
}

#[test]
fn parse_byte_range_rejects_invalid_ranges() {
    assert_eq!(parse_byte_range("bytes=abc", 1000), None);
    assert_eq!(parse_byte_range("items=0-1", 1000), None);
    assert_eq!(parse_byte_range("bytes=1000-", 1000), None);
    assert_eq!(parse_byte_range("bytes=10-5", 1000), None);
    assert_eq!(parse_byte_range("bytes=-0", 1000), None);
    assert_eq!(parse_byte_range("bytes=0-99", 0), None);
    assert_eq!(parse_byte_range("bytes=0-1,5-6", 1000), None);
}

fn temp_test_dir(tag: &str) -> PathBuf {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .expect("time")
        .as_nanos();
    let dir = std::env::temp_dir().join(format!("matloo_audio_test_{tag}_{nanos}"));
    fs::create_dir_all(&dir).expect("create temp dir");
    dir
}

#[test]
fn local_audio_url_uses_app_protocol() {
    let url = local_audio_url("husary/original/001.mp3");
    assert!(!url.contains("127.0.0.1"));
    if cfg!(target_os = "windows") {
        assert_eq!(url, "http://matloo-audio.localhost/husary/original/001.mp3");
    } else {
        assert_eq!(url, "matloo-audio://localhost/husary/original/001.mp3");
    }
    assert_eq!(encode_uri_path_segment("ar.alafasy"), "ar.alafasy");
    assert_eq!(encode_uri_path_segment("a b"), "a%20b");
}

#[test]
fn serve_local_audio_request_returns_bounded_chunks_and_validates_requests() {
    let root = temp_test_dir("serve");
    let recitations = root.join("recitations");
    let dir = recitations.join("husary").join("original");
    fs::create_dir_all(&dir).expect("create recitation dir");
    let payload: Vec<u8> = (0..(MAX_AUDIO_RESPONSE_BYTES + 17))
        .map(|index| (index % 251) as u8)
        .collect();
    let total_len = payload.len() as u64;
    fs::write(dir.join("001.mp3"), &payload).expect("write audio fixture");
    fs::write(dir.join("002.mp3"), vec![7u8; 128]).expect("write small audio fixture");
    fs::write(dir.join("001.mp3.part"), b"partial").expect("write partial fixture");
    fs::write(root.join("secret.mp3"), b"secret").expect("write secret fixture");

    let response =
        serve_local_audio_request(&root, "GET", "/husary/original/001.mp3", Some("bytes=0-"));
    assert_eq!(response.status().as_u16(), 206);
    assert_eq!(
        response
            .headers()
            .get("Content-Length")
            .and_then(|value| value.to_str().ok()),
        Some("1048576")
    );
    assert_eq!(
        response
            .headers()
            .get("Content-Range")
            .and_then(|value| value.to_str().ok()),
        Some(format!("bytes 0-1048575/{total_len}").as_str())
    );
    assert_eq!(
        response
            .headers()
            .get("Content-Type")
            .and_then(|value| value.to_str().ok()),
        Some("audio/mpeg")
    );
    assert!(
        response
            .headers()
            .get("Access-Control-Allow-Origin")
            .is_none()
    );
    assert_eq!(response.body().len(), MAX_AUDIO_RESPONSE_BYTES as usize);
    assert_eq!(
        response.body().as_slice(),
        &payload[..MAX_AUDIO_RESPONSE_BYTES as usize]
    );

    let head_response =
        serve_local_audio_request(&root, "HEAD", "/husary/original/001.mp3", Some("bytes=0-"));
    assert_eq!(head_response.status().as_u16(), 206);
    assert!(head_response.body().is_empty());
    assert_eq!(
        head_response
            .headers()
            .get("Content-Length")
            .and_then(|value| value.to_str().ok()),
        Some("1048576")
    );

    let second_range = serve_local_audio_request(
        &root,
        "GET",
        "/husary/original/001.mp3",
        Some("bytes=1048576-"),
    );
    assert_eq!(second_range.status().as_u16(), 206);
    assert_eq!(
        second_range.body().as_slice(),
        &payload[MAX_AUDIO_RESPONSE_BYTES as usize..]
    );
    assert!(
        second_range
            .headers()
            .get("Access-Control-Allow-Origin")
            .is_none()
    );

    let unchunked_large = serve_local_audio_request(&root, "GET", "/husary/original/001.mp3", None);
    assert_eq!(unchunked_large.status().as_u16(), 206);
    assert_eq!(
        unchunked_large.body().len(),
        MAX_AUDIO_RESPONSE_BYTES as usize
    );

    let small = serve_local_audio_request(&root, "GET", "/husary/original/002.mp3", None);
    assert_eq!(small.status().as_u16(), 200);
    assert_eq!(
        small
            .headers()
            .get("Content-Length")
            .and_then(|value| value.to_str().ok()),
        Some("128")
    );
    assert_eq!(small.body().len(), 128);

    let encoded_path = serve_local_audio_request(
        &root,
        "GET",
        "/husary/original/001%2Emp3",
        Some("bytes=0-15"),
    );
    assert_eq!(encoded_path.status().as_u16(), 206);
    assert_eq!(encoded_path.body().len(), 16);

    let unsatisfiable = serve_local_audio_request(
        &root,
        "GET",
        "/husary/original/001.mp3",
        Some("bytes=99999999-"),
    );
    assert_eq!(unsatisfiable.status().as_u16(), 416);
    assert_eq!(
        unsatisfiable
            .headers()
            .get("Content-Range")
            .and_then(|value| value.to_str().ok()),
        Some(format!("bytes */{total_len}").as_str())
    );

    for bad_path in [
        "/../secret.mp3",
        "/%2e%2e/secret.mp3",
        "/husary/original/001.mp3.part",
        "/husary/invalid/001.mp3",
        "/husary/original/999.mp3",
        "/husary/original/missing.mp3",
        "/husary/original/001%2Emp3%2Epart",
    ] {
        let response = serve_local_audio_request(&root, "GET", bad_path, None);
        assert_eq!(
            response.status().as_u16(),
            404,
            "unexpected status for {bad_path}"
        );
    }

    let wrong_method = serve_local_audio_request(&root, "POST", "/husary/original/001.mp3", None);
    assert_eq!(wrong_method.status().as_u16(), 405);
    assert_eq!(
        wrong_method
            .headers()
            .get("Allow")
            .and_then(|value| value.to_str().ok()),
        Some("GET, HEAD")
    );

    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;
        let outside = root.join("outside.mp3");
        fs::write(&outside, b"outside").expect("write outside fixture");
        let evil_dir = recitations.join("evil").join("original");
        fs::create_dir_all(&evil_dir).expect("create evil dir");
        symlink(&outside, evil_dir.join("003.mp3")).expect("create symlink fixture");
        let symlink_response =
            serve_local_audio_request(&root, "GET", "/evil/original/003.mp3", None);
        assert_eq!(symlink_response.status().as_u16(), 404);
    }

    let _ = fs::remove_dir_all(&root);
}

#[test]
fn sanitize_recitation_dir_rejects_windows_and_path_unsafe_codes() {
    for bad in [
        "",
        " ",
        ".",
        "..",
        "/",
        "foo/",
        "/foo",
        "foo//bar",
        "foo/../bar",
        ".hidden/r1",
        "foo./r1",
        "foo /r1",
        "foo./bar",
        "foo..bar",
        "foo\\bar",
        "C:foo",
        "foo:bar",
        "foo*bar",
        "foo?bar",
        "foo\"bar",
        "foo<bar",
        "foo>bar",
        "foo|bar",
        "CON",
        "con/r1",
        "CON.txt",
        "prn",
        "AUX",
        "NUL",
        "COM1",
        "com9.txt",
        "LPT1/r1",
        "lpt9",
        "foo bar",
        "foo\tbar",
        "مقرئ/r1",
        "〜/r1",
    ] {
        assert!(
            sanitize_recitation_dir(bad).is_err(),
            "expected unsafe recitation code to be rejected: {bad:?}"
        );
    }

    assert_eq!(
        sanitize_recitation_dir("husary/r1").expect("valid code"),
        "husary__r1"
    );
    assert_eq!(
        sanitize_recitation_dir("ar.alafasy_v2-r1").expect("valid code"),
        "ar.alafasy_v2-r1"
    );
}

#[test]
fn recitation_dir_under_root_rejects_escaped_components() {
    let root = temp_test_dir("recitation_dirs");
    let safe_dir = sanitize_recitation_dir("husary/r1").expect("valid code");

    assert_eq!(
        recitation_dir_under_root(&root, &safe_dir, "original").expect("valid dir"),
        root.join("husary__r1").join("original")
    );
    for (bad_dir, bad_tier) in [
        ("../escape", "original"),
        ("husary__r1", "../original"),
        ("husary__r1", "invalid"),
        ("a/b", "original"),
        ("a\\b", "original"),
    ] {
        assert!(
            recitation_dir_under_root(&root, bad_dir, bad_tier).is_err(),
            "expected recitation directory to be rejected: {bad_dir}/{bad_tier}"
        );
    }

    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;
        let outside = temp_test_dir("outside_recitation");
        let link = root.join("linked");
        symlink(&outside, &link).expect("create symlink fixture");
        assert!(
            recitation_dir_under_root(&root, "linked", "original").is_err(),
            "symlinked recitation directory must stay inside the recitations root"
        );
        let _ = fs::remove_dir_all(&outside);
    }

    let _ = fs::remove_dir_all(&root);
}

fn spawn_mock_http_server<F>(
    handler: F,
) -> (
    String,
    std::sync::Arc<std::sync::Mutex<Vec<Option<String>>>>,
)
where
    F: Fn(Option<&str>, usize) -> (u16, Vec<u8>, Option<String>) + Send + Sync + 'static,
{
    use std::io::{Read as _, Write as _};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind mock server");
    let addr = listener.local_addr().expect("mock server addr");
    let requests = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
    let seen = requests.clone();
    let handler = std::sync::Arc::new(handler);
    std::thread::spawn(move || {
        for (index, stream) in listener.incoming().enumerate() {
            let Ok(mut stream) = stream else {
                continue;
            };
            let mut buffer = [0u8; 8192];
            let read = stream.read(&mut buffer).unwrap_or(0);
            let text = String::from_utf8_lossy(&buffer[..read]).to_string();
            let range = text.lines().find_map(|line| {
                let (name, value) = line.split_once(':')?;
                if name.trim().eq_ignore_ascii_case("range") {
                    Some(value.trim().to_string())
                } else {
                    None
                }
            });
            seen.lock().expect("requests lock").push(range.clone());
            let (status, body, content_range) = handler(range.as_deref(), index);
            let reason = match status {
                206 => "Partial Content",
                416 => "Range Not Satisfiable",
                _ => "OK",
            };
            let mut response = format!(
                "HTTP/1.1 {status} {reason}\r\nContent-Length: {}\r\n",
                body.len()
            );
            if let Some(content_range) = content_range {
                response.push_str(&format!("Content-Range: {content_range}\r\n"));
            }
            response.push_str("Connection: close\r\n\r\n");
            let _ = stream.write_all(response.as_bytes());
            let _ = stream.write_all(&body);
            let _ = stream.flush();
        }
    });
    (format!("http://{addr}/file"), requests)
}

fn sha256_hex(data: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    hasher.update(data);
    hex::encode(hasher.finalize())
}

#[tokio::test]
async fn audio_resume_accepts_416_without_hash_only_when_total_matches() {
    let payload = b"correct-audio-bytes".to_vec();
    let root = temp_test_dir("audio-416-total-match");
    let part_path = root.join("001.mp3.part");
    fs::write(&part_path, &payload).expect("seed complete part");

    let body = payload.clone();
    let (url, requests) = spawn_mock_http_server(move |range, _index| {
        if range.is_some() {
            (416, Vec::new(), Some(format!("bytes */{}", body.len())))
        } else {
            (200, body.clone(), None)
        }
    });

    let client = reqwest::Client::new();
    let token = CancellationToken::new();
    download_audio_file_with_resume(&client, &url, &part_path, None, &token, |_| {})
        .await
        .expect("416 with matching total must be accepted without a hash");

    assert_eq!(fs::read(&part_path).expect("read part"), payload);
    assert_eq!(requests.lock().expect("requests lock").len(), 1);
    let _ = fs::remove_dir_all(&root);
}

#[tokio::test]
async fn audio_resume_retries_when_416_total_differs() {
    let payload = b"correct-audio-bytes".to_vec();
    let root = temp_test_dir("audio-416-total-mismatch");
    let part_path = root.join("001.mp3.part");
    fs::write(&part_path, b"short").expect("seed short part");

    let body = payload.clone();
    let (url, requests) = spawn_mock_http_server(move |range, _index| {
        if range.is_some() {
            (416, Vec::new(), Some(format!("bytes */{}", body.len())))
        } else {
            (200, body.clone(), None)
        }
    });

    let client = reqwest::Client::new();
    let token = CancellationToken::new();
    download_audio_file_with_resume(&client, &url, &part_path, None, &token, |_| {})
        .await
        .expect("416 with a different total must retry from scratch");

    assert_eq!(fs::read(&part_path).expect("read part"), payload);
    let requests = requests.lock().expect("requests lock");
    assert_eq!(requests.len(), 2);
    assert!(requests[1].is_none(), "retry must not send a Range header");
    let _ = fs::remove_dir_all(&root);
}

#[tokio::test]
async fn audio_resume_retries_when_416_hash_mismatches() {
    let payload = b"correct-audio-bytes".to_vec();
    let expected = sha256_hex(&payload);
    let root = temp_test_dir("audio-416-hash-mismatch");
    let part_path = root.join("001.mp3.part");
    fs::write(&part_path, b"corrupt!").expect("seed corrupt part");

    let body = payload.clone();
    let (url, requests) = spawn_mock_http_server(move |range, _index| {
        if range.is_some() {
            (416, Vec::new(), Some("bytes */8".to_string()))
        } else {
            (200, body.clone(), None)
        }
    });

    let client = reqwest::Client::new();
    let token = CancellationToken::new();
    download_audio_file_with_resume(&client, &url, &part_path, Some(&expected), &token, |_| {})
        .await
        .expect("corrupt part must be discarded and re-downloaded");

    assert_eq!(fs::read(&part_path).expect("read part"), payload);
    assert_eq!(requests.lock().expect("requests lock").len(), 2);
    let _ = fs::remove_dir_all(&root);
}

#[tokio::test]
async fn audio_resume_deletes_part_after_final_mismatch() {
    let payload = b"correct-audio-bytes".to_vec();
    let expected = sha256_hex(&payload);
    let (url, _requests) =
        spawn_mock_http_server(move |_range, _index| (200, b"wrong-bytes".to_vec(), None));

    let root = temp_test_dir("audio-final-mismatch");
    let part_path = root.join("001.mp3.part");

    let client = reqwest::Client::new();
    let token = CancellationToken::new();
    let result =
        download_audio_file_with_resume(&client, &url, &part_path, Some(&expected), &token, |_| {})
            .await;
    assert!(matches!(result, Err(AppError::Validation(_))));
    assert!(
        !part_path.exists(),
        "corrupt part must be deleted after final mismatch"
    );
    let _ = fs::remove_dir_all(&root);
}
