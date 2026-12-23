use std::fs::{self, File};
use std::io::Write as _;
use std::path::{Path, PathBuf};

use minisign_verify::PublicKey;
use sha2::{Digest as _, Sha256};
use tokio_util::sync::CancellationToken;

use crate::error::AppError;
use std::time::{SystemTime, UNIX_EPOCH};

use super::*;

fn temp_test_dir(tag: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("time")
        .as_nanos();
    let dir = std::env::temp_dir().join(format!("matloo_res_test_{tag}_{nanos}"));
    fs::create_dir_all(&dir).expect("create temp dir");
    dir
}

fn sha256_bytes(data: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(data);
    hex::encode(h.finalize())
}

#[test]
fn evaluate_status_transitions_cleanly_across_filesystem_states() {
    let root = temp_test_dir("states");
    let payload = b"qvp-page-001-bytes";
    let hash = sha256_bytes(payload);

    let resource_v1 = ManifestResource {
        id: "warsh_madani".to_string(),
        resource_type: "mushaf".to_string(),
        name: "مصحف ورش".to_string(),
        description: String::new(),
        version: 1,
        upgrade_note: None,
        metadata: None,
        files: vec![ManifestFile {
            name: "001.qvp".to_string(),
            archive: false,
            url: "https://example.com/001.qvp".to_string(),
            sha256: hash.clone(),
            size: payload.len() as u64,
        }],
    };

    // 1. Not downloaded
    let s0 = evaluate_resource_status(&root, &resource_v1).expect("eval not downloaded");
    assert_eq!(s0.status, ResourceInstallStatus::NotDownloaded);

    // 2. Partial/corrupt file -> Incomplete
    let dir = resource_dir(&root, "mushaf", "warsh_madani").expect("dir");
    fs::create_dir_all(&dir).expect("mkdir");
    fs::write(dir.join("001.qvp"), b"corrupt").expect("write corrupt");
    let s1 = evaluate_resource_status(&root, &resource_v1).expect("eval incomplete");
    assert_eq!(s1.status, ResourceInstallStatus::Incomplete);

    // 3. Valid file + receipt -> Verified
    fs::write(dir.join("001.qvp"), payload).expect("write valid");
    let receipt = LocalResourceReceipt {
        id: resource_v1.id.clone(),
        resource_type: resource_v1.resource_type.clone(),
        name: resource_v1.name.clone(),
        description: String::new(),
        version: 1,
        metadata: None,
        files: resource_v1.files.clone(),
        extracted_files: Vec::new(),
    };
    fs::write(
        dir.join(RECEIPT_FILENAME),
        serde_json::to_string(&receipt).expect("serialize receipt"),
    )
    .expect("write receipt");
    let s2 = evaluate_resource_status(&root, &resource_v1).expect("eval verified");
    assert_eq!(s2.status, ResourceInstallStatus::Verified);
    assert_eq!(s2.installed_version, Some(1));
    assert!(!s2.has_tajweed_sidecars);

    // 4. Newer manifest version with changed sha256 -> UpdateAvailable
    let mut resource_v2 = resource_v1.clone();
    resource_v2.version = 2;
    resource_v2.files[0].sha256 = sha256_bytes(b"qvp-page-001-bytes-v2");
    resource_v2.upgrade_note = Some("اضافة مميزة التجويد.".to_string());
    let s3 = evaluate_resource_status(&root, &resource_v2).expect("eval update");
    assert_eq!(s3.status, ResourceInstallStatus::UpdateAvailable);
    assert_eq!(s3.installed_version, Some(1));
    assert_eq!(s3.upgrade_note.as_deref(), Some("اضافة مميزة التجويد."));

    // 5. Offline scan discovers verified resource
    let offline = scan_local_resources_offline(&root).expect("offline scan");
    assert_eq!(offline.len(), 1);
    assert_eq!(offline[0].id, "warsh_madani");
    assert_eq!(offline[0].status, ResourceInstallStatus::Verified);

    let _ = fs::remove_dir_all(&root);
}

#[test]
fn evaluate_status_detects_tajweed_sidecars_and_v120_upgrade() {
    let root = temp_test_dir("sidecars-v120");
    let qvp = b"qvp-page-001-bytes";
    let words: &[u8] = r#"{"1:1:1":{"qpc":"بِسْمِ"}}"#.as_bytes();
    let qvl = b"QVL1";
    let file = |name: &str, data: &[u8]| ManifestFile {
        name: name.to_string(),
        archive: false,
        url: format!("https://example.com/{name}"),
        sha256: sha256_bytes(data),
        size: data.len() as u64,
    };

    let dir = resource_dir(&root, "mushaf", "warsh_madani").expect("dir");
    fs::create_dir_all(&dir).expect("mkdir");
    fs::write(dir.join("001.qvp"), qvp).expect("write qvp");

    let resource_v114 = ManifestResource {
        id: "warsh_madani".to_string(),
        resource_type: "mushaf".to_string(),
        name: "مصحف ورش".to_string(),
        description: String::new(),
        version: 1,
        upgrade_note: None,
        metadata: None,
        files: vec![file("001.qvp", qvp)],
    };
    let receipt_v114 = LocalResourceReceipt {
        id: resource_v114.id.clone(),
        resource_type: resource_v114.resource_type.clone(),
        name: resource_v114.name.clone(),
        description: String::new(),
        version: 1,
        metadata: None,
        files: resource_v114.files.clone(),
        extracted_files: Vec::new(),
    };
    fs::write(
        dir.join(RECEIPT_FILENAME),
        serde_json::to_string(&receipt_v114).expect("serialize receipt"),
    )
    .expect("write receipt");

    let s_old = evaluate_resource_status(&root, &resource_v114).expect("eval v1.1.4");
    assert_eq!(s_old.status, ResourceInstallStatus::Verified);
    assert!(!s_old.has_tajweed_sidecars);

    let mut resource_v120 = resource_v114.clone();
    resource_v120.version = 2;
    resource_v120.files = vec![
        file("001.qvp", qvp),
        file("words/001.words.json", words),
        file("letters/001.qvl", qvl),
    ];
    let s_update = evaluate_resource_status(&root, &resource_v120).expect("eval v1.2.0 update");
    assert_eq!(s_update.status, ResourceInstallStatus::UpdateAvailable);
    assert!(!s_update.has_tajweed_sidecars);

    fs::create_dir_all(dir.join("words")).expect("mkdir words");
    fs::create_dir_all(dir.join("letters")).expect("mkdir letters");
    fs::write(dir.join("words/001.words.json"), words).expect("write words");
    fs::write(dir.join("letters/001.qvl"), qvl).expect("write qvl");
    let receipt_v120 = LocalResourceReceipt {
        version: 2,
        files: resource_v120.files.clone(),
        ..receipt_v114
    };
    fs::write(
        dir.join(RECEIPT_FILENAME),
        serde_json::to_string(&receipt_v120).expect("serialize receipt"),
    )
    .expect("write receipt v1.2.0");

    let s_new = evaluate_resource_status(&root, &resource_v120).expect("eval v1.2.0 installed");
    assert_eq!(s_new.status, ResourceInstallStatus::Verified);
    assert!(s_new.has_tajweed_sidecars);

    let _ = fs::remove_dir_all(&root);
}

#[test]
fn version_bump_without_sha256_change_stays_verified() {
    let root = temp_test_dir("version-bump-sha");
    let payload = b"qvp-page-001-bytes";
    let hash = sha256_bytes(payload);

    let dir = resource_dir(&root, "mushaf", "warsh_madani").expect("dir");
    fs::create_dir_all(&dir).expect("mkdir");
    fs::write(dir.join("001.qvp"), payload).expect("write valid");

    let receipt = LocalResourceReceipt {
        id: "warsh_madani".to_string(),
        resource_type: "mushaf".to_string(),
        name: "مصحف ورش".to_string(),
        description: String::new(),
        version: 1,
        metadata: None,
        files: vec![ManifestFile {
            name: "001.qvp".to_string(),
            archive: false,
            url: "https://example.com/v1/001.qvp".to_string(),
            sha256: hash.clone(),
            size: payload.len() as u64,
        }],
        extracted_files: Vec::new(),
    };
    fs::write(
        dir.join(RECEIPT_FILENAME),
        serde_json::to_string(&receipt).expect("serialize receipt"),
    )
    .expect("write receipt");

    // Version/size/url bump with identical sha256 stays Verified.
    let mut resource_v2 = ManifestResource {
        id: "warsh_madani".to_string(),
        resource_type: "mushaf".to_string(),
        name: "مصحف ورش".to_string(),
        description: String::new(),
        version: 2,
        upgrade_note: None,
        metadata: None,
        files: vec![ManifestFile {
            name: "001.qvp".to_string(),
            archive: false,
            url: "https://example.com/v2/001.qvp".to_string(),
            sha256: hash.clone(),
            size: payload.len() as u64 + 999,
        }],
    };
    let s_same_sha = evaluate_resource_status(&root, &resource_v2).expect("eval same sha");
    assert_eq!(s_same_sha.status, ResourceInstallStatus::Verified);
    assert_eq!(s_same_sha.installed_version, Some(1));

    // Changed sha256 -> UpdateAvailable.
    resource_v2.files[0].sha256 = sha256_bytes(b"qvp-page-001-bytes-v2");
    let s_diff_sha = evaluate_resource_status(&root, &resource_v2).expect("eval diff sha");
    assert_eq!(s_diff_sha.status, ResourceInstallStatus::UpdateAvailable);
    assert_eq!(s_diff_sha.installed_version, Some(1));

    let _ = fs::remove_dir_all(&root);
}

#[test]
fn rejects_path_traversal_segments_and_relative_paths() {
    for bad in [
        "",
        ".",
        "..",
        ".hidden",
        "trailing.",
        "a..b",
        "../etc",
        "a/b",
        "a\\b",
        "bad name",
    ] {
        assert!(
            validate_segment(bad, "id").is_err(),
            "expected segment to be rejected: {bad:?}"
        );
    }
    assert!(validate_segment("warsh_madani", "id").is_ok());
    assert!(validate_segment("douri-madani.v2", "id").is_ok());
    assert!(resolve_safe_relative_path(Path::new("/tmp"), "../secret.db").is_err());
    assert!(resolve_safe_relative_path(Path::new("/tmp"), "001.mp3").is_ok());

    let root = temp_test_dir("segments");
    let sentinel = root.join("keep.txt");
    fs::write(&sentinel, b"keep").expect("write sentinel");

    for (resource_type, id) in [
        (".", "."),
        ("mushaf", "."),
        ("mushaf", ".."),
        (".previews", "image"),
        ("recitations", "hafs"),
    ] {
        assert!(
            resource_dir(&root, resource_type, id).is_err(),
            "expected resource_dir to reject {resource_type:?}/{id:?}"
        );
    }
    assert_eq!(
        resource_dir(&root, "mushaf", "hafs").expect("valid resource dir"),
        root.join("mushaf").join("hafs")
    );
    assert!(sentinel.is_file(), "invalid paths must not touch the root");
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn extract_zip_archive_unpacks_valid_files() {
    let root = temp_test_dir("zip");
    let zip_path = root.join("pack.zip");
    let out_dir = root.join("out");
    fs::create_dir_all(&out_dir).expect("mkdir out");

    {
        let file = File::create(&zip_path).expect("create zip");
        let mut writer = zip::ZipWriter::new(file);
        let opts = zip::write::SimpleFileOptions::default();
        writer.start_file("001.qvp", opts).expect("start file");
        writer.write_all(b"hello-qvp").expect("write zip body");
        writer.finish().expect("finish zip");
    }

    extract_zip_archive(&zip_path, &out_dir).expect("extract zip");
    assert_eq!(
        fs::read(out_dir.join("001.qvp")).expect("read extracted"),
        b"hello-qvp"
    );

    let _ = fs::remove_dir_all(&root);
}

#[test]
fn read_resource_sidecar_bytes_reads_existing_and_errors_on_missing() {
    let root = temp_test_dir("sidecar");
    let words_dir = root.join("mushaf").join("warsh_madani").join("words");
    fs::create_dir_all(&words_dir).expect("create words dir");
    fs::write(
        words_dir.join("001.words.json"),
        r#"{"1:1:1":{"qpc":"بِسْمِ"}}"#.as_bytes(),
    )
    .expect("write words json");

    let ok = read_resource_sidecar_bytes(&root, "warsh_madani", "words", "001.words.json")
        .expect("should read words json");
    assert!(ok.starts_with(b"{"));

    let err = read_resource_sidecar_bytes(&root, "warsh_madani", "letters", "001.qvl")
        .expect_err("missing qvl should return NotFound");
    assert!(matches!(err, AppError::NotFound(_)));

    let _ = fs::remove_dir_all(&root);
}

#[test]
fn evaluate_archive_resource_and_legacy_receipt_upgrade() {
    let root = temp_test_dir("archive-legacy");
    let dir = resource_dir(&root, "mushaf", "douri_madani").expect("dir");
    fs::create_dir_all(&dir).expect("mkdir");
    fs::write(dir.join("001.qvp"), b"page1").expect("write qvp");

    // Legacy .resource.json from v1.2.0 schema deserializes cleanly and triggers UpdateAvailable.
    let legacy_json = serde_json::json!({
        "id": "douri_madani",
        "type": "mushaf",
        "name_ar": "الدوري عن أبي عمرو",
        "description_ar": "وصف",
        "version": "1.2.0",
        "files": [{
            "name": "001.qvp",
            "download_url": "https://example.com/001.qvp",
            "sha256": sha256_bytes(b"page1"),
            "size": 5
        }]
    });
    fs::write(dir.join(RECEIPT_FILENAME), legacy_json.to_string()).expect("write legacy");

    let archive_resource = ManifestResource {
        id: "douri_madani".to_string(),
        resource_type: "mushaf".to_string(),
        name: "الدوري عن أبي عمرو".to_string(),
        description: "وصف".to_string(),
        version: 3,
        upgrade_note: Some("اضافة مميزة التجويد.".to_string()),
        metadata: Some(serde_json::json!({ "preview_url": "https://example.com/preview.webp" })),
        files: vec![ManifestFile {
            name: "douri_madani.zip".to_string(),
            archive: true,
            url: "https://example.com/douri_madani.zip".to_string(),
            sha256: sha256_bytes(b"zip-bytes"),
            size: 99999,
        }],
    };

    let s_legacy = evaluate_resource_status(&root, &archive_resource).expect("eval legacy");
    assert_eq!(s_legacy.status, ResourceInstallStatus::UpdateAvailable);
    assert_eq!(s_legacy.installed_version, Some(0));
    assert_eq!(
        s_legacy.upgrade_note.as_deref(),
        Some("اضافة مميزة التجويد.")
    );

    // Extracted archive receipt matches archive sha256 + version -> Verified.
    let receipt = LocalResourceReceipt {
        id: "douri_madani".to_string(),
        resource_type: "mushaf".to_string(),
        name: "الدوري عن أبي عمرو".to_string(),
        description: "وصف".to_string(),
        version: 3,
        metadata: archive_resource.metadata.clone(),
        files: archive_resource.files.clone(),
        extracted_files: vec![LocalVerifiedFile {
            name: "001.qvp".to_string(),
            sha256: sha256_bytes(b"page1"),
            size: 5,
        }],
    };
    fs::write(
        dir.join(RECEIPT_FILENAME),
        serde_json::to_string(&receipt).expect("serialize"),
    )
    .expect("write receipt");
    let s_verified = evaluate_resource_status(&root, &archive_resource).expect("eval verified");
    assert_eq!(s_verified.status, ResourceInstallStatus::Verified);
    assert_eq!(s_verified.installed_version, Some(3));

    let _ = fs::remove_dir_all(&root);
}

#[test]
fn remote_urls_require_allowed_https_hosts() {
    for good in [
        "https://huggingface.co/datasets/ali-ghamdan/matloo-resources/resolve/main/resources/manifest.json",
        "https://us.aws.cdn.hf.co/xet-bridge-us/example/file",
    ] {
        assert!(
            validate_remote_url(good).is_ok(),
            "expected allowed URL: {good}"
        );
    }
    for bad in [
        "http://huggingface.co/file",
        "https://localhost/file",
        "https://127.0.0.1/file",
        "https://[::1]/file",
        "https://evil.example/file",
        "https://huggingface.co.evil.example/file",
        "https://user:pass@huggingface.co/file",
    ] {
        assert!(
            validate_remote_url(bad).is_err(),
            "expected rejected URL: {bad}"
        );
    }
}

#[test]
fn preview_extension_detection_rejects_svg() {
    assert_eq!(
        detect_preview_extension(b"\x89PNG\r\n\x1a\nrest"),
        Some("png")
    );
    assert_eq!(
        detect_preview_extension(b"RIFF\0\0\0\0WEBPrest"),
        Some("webp")
    );
    assert_eq!(detect_preview_extension(b"\xff\xd8\xffrest"), Some("jpg"));
    assert_eq!(
        detect_preview_extension(b"<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>"),
        None
    );
    assert_eq!(detect_preview_extension(b"not an image"), None);
}

#[test]
fn validate_manifest_resource_rejects_bad_urls_and_hashes() {
    let mut resource = ManifestResource {
        id: "warsh_madani".into(),
        resource_type: "mushaf".into(),
        name: "Warsh".into(),
        description: String::new(),
        version: 1,
        upgrade_note: None,
        metadata: None,
        files: vec![ManifestFile {
            name: "warsh.zip".into(),
            archive: true,
            url: "https://huggingface.co/file.zip".into(),
            sha256: "a".repeat(64),
            size: 1,
        }],
    };
    validate_manifest_resource(&resource).expect("valid resource");

    resource.files[0].url = "http://127.0.0.1/file.zip".into();
    assert!(validate_manifest_resource(&resource).is_err());
    resource.files[0].url = "https://huggingface.co/file.zip".into();
    resource.files[0].sha256 = "not-a-hash".into();
    assert!(validate_manifest_resource(&resource).is_err());
    resource.files[0].sha256 = "a".repeat(64);
    resource.files[0].name = "../escape.zip".into();
    assert!(validate_manifest_resource(&resource).is_err());

    resource.files[0].name = ".resource.json".into();
    assert!(validate_manifest_resource(&resource).is_err());
    resource.files[0].name = "sub/.hidden.zip".into();
    assert!(validate_manifest_resource(&resource).is_err());
    resource.files[0].name = "sub\\.hidden.zip".into();
    assert!(validate_manifest_resource(&resource).is_err());
    resource.files[0].name = "warsh.zip".into();
    resource.files.push(resource.files[0].clone());
    assert!(validate_manifest_resource(&resource).is_err());

    resource.files.truncate(1);
    resource.metadata = Some(serde_json::json!({ "preview_url": "http://127.0.0.1/p.png" }));
    assert!(validate_manifest_resource(&resource).is_err());
    resource.metadata = Some(serde_json::json!({ "preview_url": "https://huggingface.co/p.webp" }));
    validate_manifest_resource(&resource).expect("valid preview url");
}

#[test]
fn read_validated_preview_enforces_size_and_magic() {
    let root = temp_test_dir("preview-validate");

    let png = root.join("ok.png");
    fs::write(&png, b"\x89PNG\r\n\x1a\npayload").expect("write png");
    let (bytes, ext) = read_validated_preview(&png).expect("valid png");
    assert_eq!(ext, "png");
    assert_eq!(bytes, b"\x89PNG\r\n\x1a\npayload");

    let jpg = root.join("ok.jpg");
    fs::write(&jpg, b"\xff\xd8\xffpayload").expect("write jpg");
    assert_eq!(read_validated_preview(&jpg).expect("valid jpg").1, "jpg");

    let webp = root.join("ok.webp");
    fs::write(&webp, b"RIFF\0\0\0\0WEBPpayload").expect("write webp");
    assert_eq!(read_validated_preview(&webp).expect("valid webp").1, "webp");

    let wrong_magic = root.join("bogus.png");
    fs::write(&wrong_magic, b"<svg/>").expect("write bogus");
    assert!(matches!(
        read_validated_preview(&wrong_magic),
        Err(AppError::Validation(_))
    ));

    let oversized = root.join("huge.png");
    fs::write(&oversized, vec![0u8; MAX_PREVIEW_BYTES + 1]).expect("write oversized");
    assert!(matches!(
        read_validated_preview(&oversized),
        Err(AppError::Validation(_))
    ));

    let _ = fs::remove_dir_all(&root);
}

const TEST_MANIFEST_PUBLIC_KEY: &str = "RWQf6LRCGA9i53mlYecO4IzT51TGPpvWucNSCh1CBM0QTaLn73Y7GFO3";
const TEST_MANIFEST_SIGNATURE: &str = "untrusted comment: signature from minisign secret key\nRWQf6LRCGA9i59SLOFxz6NxvASXDJeRtuZykwQepbDEGt87ig1BNpWaVWuNrm73YiIiJbq71Wi+dP9eKL8OC351vwIasSSbXxwA=\ntrusted comment: timestamp:1555779966\tfile:test\nQtKMXWyYcwdpZAlPF7tE2ENJkRd1ujvKjlj1m9RtHTBnZPa5WKU5uWRs5GoP5M/VqE81QFuMKI5k/SfNQUaOAA==";

#[test]
fn manifest_signature_verification_rejects_tampering() {
    assert!(
        PublicKey::from_base64(RESOURCE_MANIFEST_PUBLIC_KEY).is_ok(),
        "embedded resource-manifest public key must decode"
    );
    verify_manifest_signature_with_key(b"test", TEST_MANIFEST_SIGNATURE, TEST_MANIFEST_PUBLIC_KEY)
        .expect("known-good minisign vector must verify");
    assert!(
        verify_manifest_signature_with_key(
            b"Test",
            TEST_MANIFEST_SIGNATURE,
            TEST_MANIFEST_PUBLIC_KEY,
        )
        .is_err(),
        "tampered manifest bytes must fail verification"
    );
    assert!(
        verify_manifest_signature_with_key(b"test", "not a signature", TEST_MANIFEST_PUBLIC_KEY,)
            .is_err(),
        "malformed signature must fail verification"
    );
}

#[test]
fn cached_manifest_requires_a_valid_signature() {
    let root = temp_test_dir("manifest-cache-signature");
    let manifest = Manifest {
        version: 2,
        resources: Vec::new(),
    };
    let manifest_bytes = serde_json::to_vec(&manifest).expect("serialize manifest");

    write_cached_manifest(&root, &manifest_bytes, b"not a signature")
        .expect("write invalid cache fixtures");
    assert!(
        read_cached_manifest_with_key(&root, TEST_MANIFEST_PUBLIC_KEY).is_none(),
        "cached manifest with an invalid signature must be ignored"
    );

    fs::remove_file(root.join(CACHED_MANIFEST_SIGNATURE_FILENAME))
        .expect("remove signature fixture");
    assert!(
        read_cached_manifest_with_key(&root, TEST_MANIFEST_PUBLIC_KEY).is_none(),
        "cached manifest without a signature must be ignored"
    );

    let _ = fs::remove_dir_all(&root);
}

#[test]
fn extract_zip_archive_rejects_expansion_bombs() {
    let root = temp_test_dir("zip-bomb");
    let zip_path = root.join("bomb.zip");
    let out_dir = root.join("out");
    fs::create_dir_all(&out_dir).expect("mkdir out");

    {
        let file = File::create(&zip_path).expect("create zip");
        let mut writer = zip::ZipWriter::new(file);
        writer
            .start_file(
                "zeros.bin",
                zip::write::SimpleFileOptions::default()
                    .compression_method(zip::CompressionMethod::Deflated),
            )
            .expect("start file");
        writer
            .write_all(&vec![0u8; 4 * 1024 * 1024])
            .expect("write zero payload");
        writer.finish().expect("finish zip");
    }

    let error =
        extract_zip_archive(&zip_path, &out_dir).expect_err("high-ratio zip must be rejected");
    assert!(matches!(error, AppError::Validation(_)));
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn extract_zip_archive_rejects_too_many_entries() {
    let root = temp_test_dir("zip-entries");
    let zip_path = root.join("many.zip");
    let out_dir = root.join("out");
    fs::create_dir_all(&out_dir).expect("mkdir out");

    {
        let file = File::create(&zip_path).expect("create zip");
        let mut writer = zip::ZipWriter::new(file);
        for index in 0..=MAX_ZIP_ENTRIES {
            writer
                .start_file(
                    format!("{index:04}.txt"),
                    zip::write::SimpleFileOptions::default(),
                )
                .expect("start file");
        }
        writer.finish().expect("finish zip");
    }

    let error = extract_zip_archive(&zip_path, &out_dir)
        .expect_err("too many zip entries must be rejected");
    assert!(matches!(error, AppError::Validation(_)));
    let _ = fs::remove_dir_all(&root);
}

fn write_test_receipt(dir: &Path, file_name: &str, contents: &[u8], version: u32) {
    fs::create_dir_all(dir).expect("mkdir receipt dir");
    let receipt = LocalResourceReceipt {
        id: "hafs".to_string(),
        resource_type: "mushaf".to_string(),
        name: "Hafs".to_string(),
        description: String::new(),
        version,
        metadata: None,
        files: vec![ManifestFile {
            name: file_name.to_string(),
            archive: false,
            url: "https://huggingface.co/test-file".to_string(),
            sha256: sha256_bytes(contents),
            size: contents.len() as u64,
        }],
        extracted_files: Vec::new(),
    };
    fs::write(
        dir.join(RECEIPT_FILENAME),
        serde_json::to_string_pretty(&receipt).expect("serialize receipt"),
    )
    .expect("write receipt");
}

#[test]
fn activation_swaps_staged_resource_and_discards_old_files() {
    let root = temp_test_dir("activation-swap");
    let target_dir = root.join("mushaf").join("hafs");
    let staging_dir = staging_dir_for(&target_dir).expect("staging dir");

    fs::create_dir_all(&target_dir).expect("mkdir target");
    fs::write(target_dir.join("old.txt"), b"old").expect("write old file");
    write_test_receipt(&target_dir, "old.txt", b"old", 1);

    fs::create_dir_all(&staging_dir).expect("mkdir staging");
    fs::write(staging_dir.join("new.txt"), b"new").expect("write new file");
    write_test_receipt(&staging_dir, "new.txt", b"new", 2);

    activate_staged_resource(&staging_dir, &target_dir).expect("activate staged resource");

    assert_eq!(
        fs::read(target_dir.join("new.txt")).expect("read new"),
        b"new"
    );
    assert!(
        !target_dir.join("old.txt").exists(),
        "old file must be discarded"
    );
    assert_eq!(
        read_receipt(&target_dir).expect("receipt present").version,
        2,
        "new receipt must be active"
    );
    assert!(
        !staging_dir.exists(),
        "staging must be consumed by activation"
    );
    assert!(
        !backup_dir_for(&target_dir).expect("backup dir").exists(),
        "backup must be removed after successful activation"
    );
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn activation_failure_leaves_old_version_intact() {
    let root = temp_test_dir("activation-failure");
    let target_dir = root.join("mushaf").join("hafs");
    let staging_dir = staging_dir_for(&target_dir).expect("staging dir");
    let backup_dir = backup_dir_for(&target_dir).expect("backup dir");

    fs::create_dir_all(&target_dir).expect("mkdir target");
    fs::write(target_dir.join("old.txt"), b"old").expect("write old file");
    write_test_receipt(&target_dir, "old.txt", b"old", 1);

    fs::create_dir_all(&staging_dir).expect("mkdir staging");
    fs::write(staging_dir.join("new.txt"), b"new").expect("write new file");
    write_test_receipt(&staging_dir, "new.txt", b"new", 2);

    // Fault injection: the backup path is a regular file, so activation
    // must fail before touching the live directory.
    fs::create_dir_all(backup_dir.parent().expect("parent")).expect("mkdir parent");
    fs::write(&backup_dir, b"blocker").expect("write backup blocker");

    assert!(activate_staged_resource(&staging_dir, &target_dir).is_err());

    assert_eq!(
        fs::read(target_dir.join("old.txt")).expect("read old"),
        b"old"
    );
    assert!(
        !target_dir.join("new.txt").exists(),
        "new file must not leak into live dir"
    );
    assert_eq!(
        read_receipt(&target_dir).expect("receipt present").version,
        1,
        "old receipt must remain active after failed activation"
    );
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn recovery_restores_backup_when_activation_was_interrupted() {
    let root = temp_test_dir("activation-recovery");
    let target_dir = root.join("mushaf").join("hafs");
    let backup_dir = backup_dir_for(&target_dir).expect("backup dir");

    fs::create_dir_all(&backup_dir).expect("mkdir backup");
    fs::write(backup_dir.join("old.txt"), b"old").expect("write old file");
    write_test_receipt(&backup_dir, "old.txt", b"old", 1);

    recover_interrupted_activation(&target_dir).expect("recover backup");

    assert_eq!(
        fs::read(target_dir.join("old.txt")).expect("read recovered"),
        b"old"
    );
    assert_eq!(
        read_receipt(&target_dir).expect("receipt present").version,
        1
    );
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn offline_scan_skips_staging_and_backup_dirs() {
    let root = temp_test_dir("scan-hidden");
    let staging_dir = root.join("mushaf").join(".staging-hafs");
    let backup_dir = root.join("mushaf").join(".backup-hafs");
    fs::create_dir_all(&staging_dir).expect("mkdir staging");
    fs::write(staging_dir.join("a.txt"), b"a").expect("write staged file");
    write_test_receipt(&staging_dir, "a.txt", b"a", 2);
    fs::create_dir_all(&backup_dir).expect("mkdir backup");
    fs::write(backup_dir.join("a.txt"), b"a").expect("write backup file");
    write_test_receipt(&backup_dir, "a.txt", b"a", 1);

    let scanned = scan_local_resources_offline(&root).expect("scan offline resources");
    assert!(
        scanned.is_empty(),
        "staging/backup dirs must not appear as resources"
    );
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

#[tokio::test]
async fn resume_retries_from_scratch_when_part_is_corrupt() {
    let payload = b"correct-resource-bytes".to_vec();
    let expected = sha256_bytes(&payload);
    let body = payload.clone();
    let (url, requests) = spawn_mock_http_server(move |range, _index| {
        if range.is_some() {
            (416, Vec::new(), Some(format!("bytes */{}", body.len())))
        } else {
            (200, body.clone(), None)
        }
    });

    let root = temp_test_dir("resume-corrupt-part");
    let part_path = root.join("file.zip.part");
    fs::write(&part_path, b"corrupt!").expect("seed corrupt part");

    let client = reqwest::Client::new();
    let token = CancellationToken::new();
    download_single_file_with_resume(&client, &url, &part_path, &expected, &token, |_| {})
        .await
        .expect("corrupt part must be discarded and re-downloaded");

    assert_eq!(fs::read(&part_path).expect("read part"), payload);
    let requests = requests.lock().expect("requests lock");
    assert_eq!(
        requests.len(),
        2,
        "expected one ranged attempt plus one fresh retry"
    );
    assert!(requests[1].is_none(), "retry must not send a Range header");
    let _ = fs::remove_dir_all(&root);
}

#[tokio::test]
async fn resume_accepts_416_only_when_part_hash_matches() {
    let payload = b"correct-resource-bytes".to_vec();
    let expected = sha256_bytes(&payload);
    let body = payload.clone();
    let (url, requests) = spawn_mock_http_server(move |range, _index| {
        if range.is_some() {
            (416, Vec::new(), Some(format!("bytes */{}", body.len())))
        } else {
            (200, body.clone(), None)
        }
    });

    let root = temp_test_dir("resume-complete-part");
    let part_path = root.join("file.zip.part");
    fs::write(&part_path, &payload).expect("seed complete part");

    let client = reqwest::Client::new();
    let token = CancellationToken::new();
    download_single_file_with_resume(&client, &url, &part_path, &expected, &token, |_| {})
        .await
        .expect("complete part must be accepted on 416");

    assert_eq!(fs::read(&part_path).expect("read part"), payload);
    assert_eq!(
        requests.lock().expect("requests lock").len(),
        1,
        "complete part must not trigger a second download"
    );
    let _ = fs::remove_dir_all(&root);
}

#[tokio::test]
async fn resume_retries_once_after_post_download_mismatch() {
    let payload = b"correct-resource-bytes".to_vec();
    let expected = sha256_bytes(&payload);
    let body = payload.clone();
    let (url, requests) = spawn_mock_http_server(move |_range, index| {
        if index == 0 {
            (200, b"wrong-bytes".to_vec(), None)
        } else {
            (200, body.clone(), None)
        }
    });

    let root = temp_test_dir("resume-post-mismatch");
    let part_path = root.join("file.zip.part");

    let client = reqwest::Client::new();
    let token = CancellationToken::new();
    download_single_file_with_resume(&client, &url, &part_path, &expected, &token, |_| {})
        .await
        .expect("mismatched download must be retried from scratch");

    assert_eq!(fs::read(&part_path).expect("read part"), payload);
    assert_eq!(requests.lock().expect("requests lock").len(), 2);
    let _ = fs::remove_dir_all(&root);
}

#[tokio::test]
async fn resume_deletes_part_after_final_mismatch() {
    let payload = b"correct-resource-bytes".to_vec();
    let expected = sha256_bytes(&payload);
    let (url, _requests) =
        spawn_mock_http_server(move |_range, _index| (200, b"wrong-bytes".to_vec(), None));

    let root = temp_test_dir("resume-final-mismatch");
    let part_path = root.join("file.zip.part");

    let client = reqwest::Client::new();
    let token = CancellationToken::new();
    let result =
        download_single_file_with_resume(&client, &url, &part_path, &expected, &token, |_| {})
            .await;
    assert!(matches!(result, Err(AppError::Validation(_))));
    assert!(
        !part_path.exists(),
        "corrupt part must be deleted after final mismatch"
    );
    let _ = fs::remove_dir_all(&root);
}
