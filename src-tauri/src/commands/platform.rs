/// Returns the operating system Matloo is currently running on.
#[tauri::command]
pub fn get_runtime_platform() -> &'static str {
    std::env::consts::OS
}
