use super::*;
use crate::tajweed::credentials::{
    parse_env_file_credentials, resolve_credentials_from, resolve_credentials_from_ex,
};

#[test]
fn falls_back_to_build_time_credentials() {
    let resolved = resolve_credentials_from(
        None,
        None,
        None,
        None,
        None,
        Some("qlk_build_key"),
        Some("com.matloo.custom"),
    );
    assert_eq!(
        resolved,
        Some(("qlk_build_key".to_string(), "com.matloo.custom".to_string()))
    );
}

#[test]
fn prefers_runtime_over_file_and_build_time() {
    let env_file = "QURANLAB_KEY=qlk_file_key\nQURANLAB_APP_ID=com.matloo.file\n";
    let resolved = resolve_credentials_from(
        None,
        Some("qlk_runtime_key"),
        None,
        Some(env_file),
        Some("qlk_build_desktop"),
        Some("qlk_build_key"),
        Some("com.matloo.build"),
    );
    assert_eq!(
        resolved,
        Some(("qlk_runtime_key".to_string(), "com.matloo.file".to_string()))
    );
}

#[test]
fn prefers_desktop_key_and_defaults_app_id() {
    let resolved = resolve_credentials_from(
        None,
        None,
        None,
        Some("QURANLAB_KEY=qlk_file_key\nQURANLAB_DESKTOP_KEY=qlk_file_desktop\n"),
        Some("qlk_build_desktop"),
        None,
        None,
    );
    assert_eq!(
        resolved,
        Some(("qlk_file_desktop".to_string(), "com.matloo.quran".to_string()))
    );
}

#[test]
fn returns_none_when_no_key_present() {
    assert_eq!(resolve_credentials_from(None, None, None, None, None, None, None), None);
}

#[test]
fn android_prefers_runtime_mobile_over_all() {
    let resolved = resolve_credentials_from_ex(
        Some("qlk_runtime_desktop"),
        Some("qlk_runtime"),
        Some("qlk_runtime_mobile"),
        None,
        Some("QURANLAB_KEY=qlk_file\nQURANLAB_KEY_MOBILE=qlk_file_mobile\n"),
        Some("qlk_build_desktop"),
        Some("qlk_build"),
        Some("qlk_build_mobile"),
        None,
        true,
    );
    assert_eq!(resolved.map(|(k, _)| k), Some("qlk_runtime_mobile".to_string()));
}

#[test]
fn android_prefers_file_mobile_over_build_and_generic() {
    let resolved = resolve_credentials_from_ex(
        Some("qlk_runtime_desktop"),
        Some("qlk_runtime"),
        None,
        None,
        Some("QURANLAB_KEY=qlk_file\nQURANLAB_KEY_MOBILE=qlk_file_mobile\n"),
        Some("qlk_build_desktop"),
        Some("qlk_build"),
        Some("qlk_build_mobile"),
        None,
        true,
    );
    assert_eq!(resolved.map(|(k, _)| k), Some("qlk_file_mobile".to_string()));
}

#[test]
fn android_prefers_build_mobile_over_runtime_generic() {
    let resolved = resolve_credentials_from_ex(
        Some("qlk_runtime_desktop"),
        Some("qlk_runtime"),
        None,
        None,
        Some("QURANLAB_KEY=qlk_file\n"),
        None,
        None,
        Some("qlk_build_mobile"),
        None,
        true,
    );
    assert_eq!(resolved.map(|(k, _)| k), Some("qlk_build_mobile".to_string()));
}

#[test]
fn android_falls_back_to_generic_when_no_mobile_key() {
    let resolved = resolve_credentials_from_ex(
        None,
        Some("qlk_runtime"),
        None,
        None,
        Some("QURANLAB_KEY=qlk_file\n"),
        Some("qlk_build_desktop"),
        Some("qlk_build"),
        None,
        None,
        true,
    );
    assert_eq!(resolved.map(|(k, _)| k), Some("qlk_runtime".to_string()));
}

#[test]
fn desktop_ignores_mobile_key() {
    // prefer_mobile=false: mobile sources never consulted, even when present.
    let resolved = resolve_credentials_from_ex(
        None,
        None,
        Some("qlk_runtime_mobile"),
        None,
        Some("QURANLAB_KEY=qlk_file\nQURANLAB_KEY_MOBILE=qlk_file_mobile\n"),
        None,
        None,
        Some("qlk_build_mobile"),
        None,
        false,
    );
    assert_eq!(resolved.map(|(k, _)| k), Some("qlk_file".to_string()));
    // And mobile-only sources resolve to nothing on desktop.
    let resolved = resolve_credentials_from_ex(
        None,
        None,
        Some("qlk_runtime_mobile"),
        None,
        Some("QURANLAB_KEY_MOBILE=qlk_file_mobile\n"),
        None,
        None,
        Some("qlk_build_mobile"),
        None,
        false,
    );
    assert_eq!(resolved, None);
}

#[test]
fn parse_env_file_captures_mobile_key_separately() {
    let (key, mobile, app_id) = parse_env_file_credentials(
        "QURANLAB_KEY=qlk_file\nQURANLAB_KEY_MOBILE=qlk_file_mobile\nQURANLAB_APP_ID=com.matloo.file\n",
    );
    assert_eq!(key.as_deref(), Some("qlk_file"));
    assert_eq!(mobile.as_deref(), Some("qlk_file_mobile"));
    assert_eq!(app_id.as_deref(), Some("com.matloo.file"));
}

#[test]
fn resample_16k_is_identity() {
    let input = vec![0.1_f32, -0.2, 0.3, -0.4];
    assert_eq!(resample_sinc(&input, 16_000, TARGET_SAMPLE_RATE), input);
}

#[test]
fn resample_48k_to_16k_reduces_by_three() {
    let input: Vec<f32> = (0..480).map(|i| (i as f32) / 480.0).collect();
    let out = resample_sinc(&input, 48_000, TARGET_SAMPLE_RATE);
    assert_eq!(out.len(), 160);
    assert!((out[0] - 0.0).abs() < 2e-3);
    assert!((out[80] - 0.5).abs() < 1e-3);
}

#[test]
fn resample_attenuates_high_frequency_aliasing() {
    let input: Vec<f32> = (0..4800)
        .map(|i| (2.0 * std::f64::consts::PI * 18_000.0 * i as f64 / 48_000.0).sin() as f32)
        .collect();
    let out = resample_sinc(&input, 48_000, TARGET_SAMPLE_RATE);
    assert!(!out.is_empty());
    let rms =
        (out.iter().map(|s| (*s as f64) * (*s as f64)).sum::<f64>() / out.len() as f64).sqrt();
    assert!(rms < 0.15, "18 kHz sine RMS after resampling was {rms}");
}

#[test]
fn resample_empty_returns_empty() {
    assert!(resample_sinc(&[], 44_100, TARGET_SAMPLE_RATE).is_empty());
    assert!(resample_sinc(&[0.5], 0, TARGET_SAMPLE_RATE).is_empty());
}

#[test]
fn resample_sinc_round_trips_44100_via_48k_to_16k() {
    assert_eq!(resample_sinc(&[0.1, -0.2], 48_000, 48_000), vec![0.1, -0.2]);
    assert!(resample_sinc(&[], 44_100, 48_000).is_empty());
    assert!(resample_sinc(&[0.5], 0, 48_000).is_empty());
    assert!(resample_sinc(&[0.5], 44_100, 0).is_empty());

    let input: Vec<f32> = (0..4410).map(|i| (i as f32) / 4410.0 - 0.5).collect();
    let at_48k = resample_sinc(&input, 44_100, RNNOISE_SAMPLE_RATE);
    assert!(!at_48k.is_empty());
    assert!(at_48k.iter().all(|s| s.is_finite()));

    let back = resample_sinc(&at_48k, RNNOISE_SAMPLE_RATE, TARGET_SAMPLE_RATE);
    assert!(!back.is_empty());
    assert!(back.iter().all(|s| s.is_finite()));
}

#[test]
fn rnnoise_processor_multi_frame_and_flush() {
    let mut processor = RnnoiseProcessor::new();
    let frame_size = nnnoiseless::DenoiseState::FRAME_SIZE;
    let input: Vec<f32> = (0..frame_size * 3 + 40)
        .map(|i| ((i as f32) * 0.01).sin() * 0.5)
        .collect();

    let mut out = processor.process(&input);
    out.extend_from_slice(&processor.flush());

    assert_eq!(out.len(), input.len() - frame_size);
    assert!(
        out.iter()
            .all(|s| s.is_finite() && (-1.0..=1.0).contains(s))
    );
    assert!(processor.flush().is_empty());
}

#[test]
fn maps_native_reference_madd_and_form_enums() {
    assert_eq!(super::madd_class_name(1).unwrap(), "fixed2");
    assert_eq!(super::madd_class_name(2).unwrap(), "muttasil");
    assert_eq!(super::madd_class_name(3).unwrap(), "free");
    assert_eq!(super::madd_class_name(4).unwrap(), "lazim");
    assert_eq!(super::madd_class_name(5).unwrap(), "consonant_length");
    assert!(super::madd_class_name(0).is_err());

    assert_eq!(super::madd_kind_name(0).unwrap(), "fixed");
    assert_eq!(super::madd_kind_name(1).unwrap(), "free");
    assert!(super::madd_kind_name(2).is_err());

    assert_eq!(super::form_mode_name(0).unwrap(), "plain");
    assert_eq!(super::form_mode_name(1).unwrap(), "sukun");
    assert_eq!(super::form_mode_name(2).unwrap(), "rawm");
    assert_eq!(super::form_mode_name(3).unwrap(), "ishmam");
    assert!(super::form_mode_name(4).is_err());
}

#[test]
fn serializes_native_reference_word_camel_case() {
    let word = NativeReferenceWord {
        index: 0,
        offset: 2,
        units: vec![22, 34],
        flags: vec![NativeReferenceUnitFlags {
            geminate: true,
            qalqalah_site: false,
            qalqalah: 0,
            ghunna: 2,
            tafkheem: 1,
        }],
        madd: vec![NativeReferenceMadd {
            unit: 1,
            madd_class: "free".to_string(),
            kind: "free".to_string(),
            allowed: vec![4, 5],
            accepted: vec![4, 5],
            canonical: 4,
            madd_letter: true,
        }],
        forms: vec![NativeReferenceForm {
            start: "ibtida".to_string(),
            end: "waqf".to_string(),
            mode: "sukun".to_string(),
            cross_ayah: false,
            wajh: Some("A".to_string()),
            units: vec![22, 34],
        }],
        stoppable_after: true,
    };
    let json = serde_json::to_value(&word).unwrap();
    assert_eq!(json["stoppableAfter"], true);
    assert_eq!(json["flags"][0]["qalqalahSite"], false);
    assert_eq!(json["madd"][0]["maddClass"], "free");
    assert_eq!(json["madd"][0]["maddLetter"], true);
    assert_eq!(json["forms"][0]["crossAyah"], false);
    assert_eq!(json["forms"][0]["wajh"], "A");
}

#[test]
fn remove_models_rejects_active_session() {
    let backend = DesktopC::new(std::env::temp_dir());
    {
        let mut guard = backend.inner.lock().expect("lock");
        guard.active_session = Some(ActiveSessionState {
            session: SendSession(std::ptr::null_mut()),
            sample_rate: TARGET_SAMPLE_RATE,
            stop_flag: Arc::new(AtomicBool::new(false)),
            _stream: None,
            worker: None,
            recorded_pcm: Arc::new(Mutex::new(Vec::new())),
        });
    }

    let err = <DesktopC as crate::tajweed::TasmeeBackend>::remove_models(&backend)
        .expect_err("must reject active session");
    assert!(
        err.to_string().contains("\"code\":\"session_active\""),
        "unexpected error: {err}"
    );

    // Clear the dummy null session pointer before Drop tears it down.
    {
        let mut guard = backend.inner.lock().expect("lock");
        guard.active_session = None;
    }
}
