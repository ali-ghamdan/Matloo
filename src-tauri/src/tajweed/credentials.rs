use std::fs;
use std::path::PathBuf;

pub(crate) fn clean_opt(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
}

pub(crate) fn parse_env_file_credentials(contents: &str) -> (Option<String>, Option<String>, Option<String>) {
    let mut key: Option<String> = None;
    let mut mobile_key: Option<String> = None;
    let mut app_id: Option<String> = None;
    for line in contents.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if let Some((k, v)) = trimmed.split_once('=') {
            let val = v.trim().trim_matches('"').trim_matches('\'').trim().to_string();
            if val.is_empty() {
                continue;
            }
            match k.trim() {
                "QURANLAB_DESKTOP_KEY" => key = Some(val),
                "QURANLAB_KEY" if key.is_none() => key = Some(val),
                "QURANLAB_KEY_MOBILE" if mobile_key.is_none() => mobile_key = Some(val),
                "QURANLAB_APP_ID" if app_id.is_none() => app_id = Some(val),
                _ => {}
            }
        }
    }
    (key, mobile_key, app_id)
}

#[allow(dead_code)] // exercised by unit tests; production uses resolve_credentials_from_ex
pub(crate) fn resolve_credentials_from(
    runtime_desktop_key: Option<&str>,
    runtime_key: Option<&str>,
    runtime_app_id: Option<&str>,
    file_contents: Option<&str>,
    build_desktop_key: Option<&str>,
    build_key: Option<&str>,
    build_app_id: Option<&str>,
) -> Option<(String, String)> {
    resolve_credentials_from_ex(
        runtime_desktop_key,
        runtime_key,
        None,
        runtime_app_id,
        file_contents,
        build_desktop_key,
        build_key,
        None,
        build_app_id,
        false,
    )
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn resolve_credentials_from_ex(
    runtime_desktop_key: Option<&str>,
    runtime_key: Option<&str>,
    runtime_mobile_key: Option<&str>,
    runtime_app_id: Option<&str>,
    file_contents: Option<&str>,
    build_desktop_key: Option<&str>,
    build_key: Option<&str>,
    build_mobile_key: Option<&str>,
    build_app_id: Option<&str>,
    prefer_mobile: bool,
) -> Option<(String, String)> {
    let (file_key, file_mobile_key, file_app_id) = file_contents
        .map(parse_env_file_credentials)
        .unwrap_or((None, None, None));

    // Android: mobile key (runtime, file, build-time) wins; generic/desktop
    // chain is only a fallback. Desktop (`prefer_mobile == false`) ignores
    // mobile keys entirely, keeping its precedence unchanged.
    let mobile_key = if prefer_mobile {
        clean_opt(runtime_mobile_key)
            .or(file_mobile_key)
            .or_else(|| clean_opt(build_mobile_key))
    } else {
        None
    };

    let key = mobile_key
        .or_else(|| clean_opt(runtime_desktop_key))
        .or_else(|| clean_opt(runtime_key))
        .or(file_key)
        .or_else(|| clean_opt(build_desktop_key))
        .or_else(|| clean_opt(build_key))?;

    let app_id = clean_opt(runtime_app_id)
        .or(file_app_id)
        .or_else(|| clean_opt(build_app_id))
        .unwrap_or_else(|| "com.matloo.quran".to_string());

    Some((key, app_id))
}

pub(crate) fn resolve_credentials() -> Option<(String, String)> {
    let runtime_desktop_key = std::env::var("QURANLAB_DESKTOP_KEY").ok();
    let runtime_key = std::env::var("QURANLAB_KEY").ok();
    let runtime_mobile_key = std::env::var("QURANLAB_KEY_MOBILE").ok();
    let runtime_app_id = std::env::var("QURANLAB_APP_ID").ok();

    let file_contents = [
        PathBuf::from(".env.quranlab"),
        PathBuf::from("../.env.quranlab"),
    ]
    .into_iter()
    .find_map(|candidate| fs::read_to_string(candidate).ok());

    resolve_credentials_from_ex(
        runtime_desktop_key.as_deref(),
        runtime_key.as_deref(),
        runtime_mobile_key.as_deref(),
        runtime_app_id.as_deref(),
        file_contents.as_deref(),
        option_env!("QURANLAB_DESKTOP_KEY"),
        option_env!("QURANLAB_KEY"),
        option_env!("QURANLAB_KEY_MOBILE"),
        option_env!("QURANLAB_APP_ID"),
        cfg!(target_os = "android"),
    )
}
