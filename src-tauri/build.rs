fn load_env_file(path: &std::path::Path) -> std::collections::HashMap<String, String> {
    let mut map = std::collections::HashMap::new();
    let Ok(content) = std::fs::read_to_string(path) else {
        return map;
    };
    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let line = line.strip_prefix("export ").map(str::trim).unwrap_or(line);
        let Some((key, raw_val)) = line.split_once('=') else {
            continue;
        };
        let key = key.trim();
        let val = raw_val.trim();
        let val = if val.len() >= 2
            && ((val.starts_with('"') && val.ends_with('"'))
                || (val.starts_with('\'') && val.ends_with('\'')))
        {
            &val[1..val.len() - 1]
        } else {
            val
        };
        if !key.is_empty() && !val.is_empty() {
            map.insert(key.to_string(), val.to_string());
        }
    }
    map
}

fn emit_quranlab_env_from_file(target_os: &str) {
    let env_path = std::path::Path::new("..").join(".env.quranlab");
    println!("cargo:rerun-if-changed={}", env_path.display());

    let file_vars = load_env_file(&env_path);
    let keys: &[&str] = if target_os == "android" {
        &["QURANLAB_KEY_MOBILE", "QURANLAB_APP_ID"]
    } else {
        &["QURANLAB_DESKTOP_KEY", "QURANLAB_KEY", "QURANLAB_APP_ID"]
    };

    for &key in keys {
        let env_set = std::env::var(key)
            .map(|v| !v.trim().is_empty())
            .unwrap_or(false);
        if env_set {
            continue;
        }
        if let Some(val) = file_vars.get(key) {
            println!("cargo:rustc-env={key}={val}");
        } else if key == "QURANLAB_APP_ID" && target_os == "android" {
            println!("cargo:rustc-env=QURANLAB_APP_ID=com.matloo.quran");
        }
    }
}

fn main() {
    let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    let target_arch = std::env::var("CARGO_CFG_TARGET_ARCH").unwrap_or_default();

    println!("cargo:rerun-if-env-changed=CARGO_CFG_TARGET_OS");
    println!("cargo:rerun-if-env-changed=CARGO_CFG_TARGET_ARCH");
    println!("cargo:rerun-if-env-changed=QURANLAB_DESKTOP_KEY");
    println!("cargo:rerun-if-env-changed=QURANLAB_KEY");
    println!("cargo:rerun-if-env-changed=QURANLAB_KEY_MOBILE");
    println!("cargo:rerun-if-env-changed=QURANLAB_APP_ID");

    emit_quranlab_env_from_file(&target_os);

    if target_os == "android" && matches!(target_arch.as_str(), "aarch64" | "x86_64") {
        println!("cargo:rustc-link-arg=-Wl,-z,max-page-size=16384");
    }

    if target_os == "linux" && target_arch == "x86_64" {
        let manifest_dir = std::env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR");
        let lib_dir = format!("{manifest_dir}/vendor/lib");
        let so_path = std::path::Path::new(&lib_dir).join("libtajweedformer.so");
        if !so_path.exists() {
            panic!(
                "Missing native library: {}. Run `./scripts/setup-native-tajweedformer.sh` (see docs/DEVELOPMENT.md) before building on Linux x86_64.",
                so_path.display()
            );
        }
        println!("cargo:rustc-link-search=native={lib_dir}");
        println!("cargo:rustc-link-lib=dylib=tajweedformer");
        println!("cargo:rustc-link-arg=-Wl,-rpath,{lib_dir}");
        println!("cargo:rustc-link-arg=-Wl,-rpath,$ORIGIN");
        println!("cargo:rustc-link-arg=-Wl,-rpath,$ORIGIN/../lib/Matloo/vendor/lib");
        println!("cargo:rustc-link-arg=-Wl,-rpath,$ORIGIN/../lib/Matloo");
        println!("cargo:rerun-if-changed=vendor/lib/libtajweedformer.so");
    }

    if target_os == "windows" && target_arch == "x86_64" {
        let manifest_dir = std::env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR");
        let lib_dir = format!("{manifest_dir}/vendor/win64");
        let lib_path = std::path::Path::new(&lib_dir).join("tajweedformer.lib");
        if !lib_path.exists() {
            panic!(
                "Missing native import library: {}. See docs/DEVELOPMENT.md for Windows x86_64 vendor setup.",
                lib_path.display()
            );
        }
        println!("cargo:rustc-link-search=native={lib_dir}");
        println!("cargo:rustc-link-lib=dylib=tajweedformer");
        println!("cargo:rerun-if-changed=vendor/win64/tajweedformer.lib");
    }

    tauri_build::build()
}
