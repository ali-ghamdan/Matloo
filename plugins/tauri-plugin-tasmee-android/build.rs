fn main() {
    let result = tauri_plugin::Builder::new(&[]).android_path("android").try_build();
    if !(std::env::var_os("DOCS_RS").is_some() && std::env::var("TARGET").unwrap().contains("android")) {
        result.unwrap();
    }
}
