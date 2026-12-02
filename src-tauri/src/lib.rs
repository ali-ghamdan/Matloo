mod commands;
mod db;
mod error;

use std::sync::Mutex;

use tauri::{Manager, path::BaseDirectory};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            let app_data_dir = app.path().app_data_dir()?;
            let db_path = app_data_dir.join("matloo.db");
            let hafs_resource_path = app
                .path()
                .resolve("resources/hafs.json", BaseDirectory::Resource)?;

            let conn = db::init_database(&db_path, &hafs_resource_path)?;
            app.manage(Mutex::new(conn));

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::state::get_last_page,
            commands::state::set_last_page,
            commands::bookmarks::list_bookmarks,
            commands::bookmarks::create_bookmark,
            commands::bookmarks::update_bookmark,
            commands::bookmarks::delete_bookmark,
            commands::bookmarks::assign_single_bookmark,
            commands::bookmarks::toggle_multi_bookmark,
            commands::search::search_verses,
            commands::search::get_ayah_texts,
            commands::search::get_ayah_range,
            commands::tasmee::create_tasmee_session,
            commands::tasmee::record_tasmee_event,
            commands::tasmee::update_tasmee_session_progress,
            commands::tasmee::finish_tasmee_session,
            commands::tasmee::dismiss_tasmee_mistake,
            commands::tasmee::list_tasmee_sessions,
            commands::tasmee::list_weak_spots,
        ])
        .run(tauri::generate_context!())
        .expect("error while building tauri application");
}
