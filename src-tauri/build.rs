fn main() {
    #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
    {
        let manifest_dir = std::env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR");
        let lib_dir = format!("{manifest_dir}/vendor/lib");
        println!("cargo:rustc-link-search=native={lib_dir}");
        println!("cargo:rustc-link-lib=dylib=tajweedformer");
        println!("cargo:rustc-link-arg=-Wl,-rpath,{lib_dir}");
        println!("cargo:rustc-link-arg=-Wl,-rpath,$ORIGIN");
        println!("cargo:rerun-if-changed=vendor/lib/libtajweedformer.so");
    }

    #[cfg(all(target_os = "windows", target_arch = "x86_64"))]
    {
        let manifest_dir = std::env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR");
        let lib_dir = format!("{manifest_dir}/vendor/win64");
        println!("cargo:rustc-link-search=native={lib_dir}");
        println!("cargo:rustc-link-lib=dylib=tajweedformer");
        println!("cargo:rerun-if-changed=vendor/win64/tajweedformer.lib");
    }

    tauri_build::build()
}
