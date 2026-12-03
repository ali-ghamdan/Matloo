fn main() {
    let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    let target_arch = std::env::var("CARGO_CFG_TARGET_ARCH").unwrap_or_default();

    println!("cargo:rerun-if-env-changed=CARGO_CFG_TARGET_OS");
    println!("cargo:rerun-if-env-changed=CARGO_CFG_TARGET_ARCH");
    println!("cargo:rerun-if-env-changed=QURANLAB_DESKTOP_KEY");
    println!("cargo:rerun-if-env-changed=QURANLAB_KEY");
    println!("cargo:rerun-if-env-changed=QURANLAB_APP_ID");

    if target_os == "linux" && target_arch == "x86_64" {
        let manifest_dir = std::env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR");
        let lib_dir = format!("{manifest_dir}/vendor/lib");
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
        println!("cargo:rustc-link-search=native={lib_dir}");
        println!("cargo:rustc-link-lib=dylib=tajweedformer");
        println!("cargo:rerun-if-changed=vendor/win64/tajweedformer.lib");
    }

    tauri_build::build()
}
