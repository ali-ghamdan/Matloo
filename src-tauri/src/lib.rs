mod audio_cache;
#[cfg(desktop)]
mod audio_stream;
#[cfg(mobile)]
#[path = "audio_stream_mobile.rs"]
mod audio_stream;
mod commands;
mod db;
mod error;
mod media_controls_contract;
#[cfg(desktop)]
mod media_controls;
#[cfg(mobile)]
#[path = "media_controls_mobile.rs"]
mod media_controls;
mod storage_paths;
mod tajweed;
mod window_chrome;

use std::sync::{Arc, Mutex};

use tauri::Manager;

#[cfg(desktop)]
use tauri::menu::{MenuBuilder, MenuItemBuilder};
#[cfg(desktop)]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
#[cfg(desktop)]
use tauri::{Emitter, WebviewWindowBuilder};

#[cfg(target_os = "linux")]
fn is_trusted_media_origin(uri: &str) -> bool {
    for origin in ["tauri://localhost", "http://localhost:5173"] {
        if let Some(rest) = uri.strip_prefix(origin)
            && (rest.is_empty()
                || rest.starts_with('/')
                || rest.starts_with('?')
                || rest.starts_with('#'))
        {
            return true;
        }
    }
    false
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();

    #[cfg(desktop)]
    let builder = builder.on_window_event(|window, event| {
        if window.label() == "main"
            && let tauri::WindowEvent::CloseRequested { api, .. } = event
        {
            api.prevent_close();
            let _ = window.hide();
        }
    });

    builder
        .register_uri_scheme_protocol("matloo-audio", |ctx, request| {
            if ctx.webview_label() != "main" {
                return tauri::http::Response::builder()
                    .status(403)
                    .header("Content-Type", "text/plain; charset=utf-8")
                    .body(b"Forbidden".to_vec())
                    .expect("static forbidden response");
            }
            let root_dir = storage_paths::storage_root(ctx.app_handle()).unwrap_or_default();
            let range = request
                .headers()
                .get("range")
                .and_then(|value| value.to_str().ok());
            commands::audio::serve_local_audio_request(
                &root_dir,
                request.method().as_str(),
                request.uri().path(),
                range,
            )
        })
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_tasmee_android::init())
        .setup(|app| {
            #[cfg(desktop)]
            app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;

            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            let storage_root = storage_paths::init_storage_root(app.handle())?;
            storage_paths::migrate_legacy_storage(app.handle(), &storage_root);
            let db_path = storage_root.join("matloo.db");
            let audio_cache_path = storage_root.join("audio_cache.db");

            let conn = db::init_database(&db_path)?;
            let _ = storage_paths::rewrite_legacy_session_audio_paths(
                app.handle(),
                &conn,
                &storage_root.join("sessions"),
            );
            let audio_conn = audio_cache::init_audio_cache_db(&audio_cache_path)?;
            app.manage(Mutex::new(conn));
            app.manage(audio_cache::AudioCacheDb::new(audio_conn));
            app.manage(commands::resources::DownloadRegistry::default());
            app.manage(media_controls::MediaControlsState::default());
            app.manage(audio_stream::AudioStreamState::default());
            app.manage(Arc::new(tajweed::NativeTajweedManager::new(
                app.handle(),
                storage_root.join("tajweedformer"),
            )));

            #[cfg(mobile)]
            {
                let media_state = app.state::<media_controls::MediaControlsState>();
                media_controls::register_app_handle(&media_state, app.handle().clone())?;
                if let Some(cfg) = app.config().app.windows.first() {
                    tauri::WebviewWindowBuilder::from_config(app.handle(), cfg)?.build()?;
                }
            }

            #[cfg(desktop)]
            {
                let webview_data_dir = storage_paths::webview_dir(app.handle())?;
                std::fs::create_dir_all(&webview_data_dir)?;

                if let Some(window_config) = app.config().app.windows.first() {
                    #[cfg_attr(not(target_os = "linux"), allow(unused_variables))]
                    let window = WebviewWindowBuilder::from_config(app.handle(), window_config)?
                        .data_directory(webview_data_dir.clone())
                        .enable_clipboard_access()
                        .build()?;

                    window_chrome::apply_oled_chrome(&window);

                    #[cfg(target_os = "linux")]
                    {
                        use webkit2gtk::glib::prelude::Cast;
                        use webkit2gtk::{
                            CookieAcceptPolicy, CookieManagerExt, CookiePersistentStorage,
                            PermissionRequestExt, SettingsExt, UserMediaPermissionRequest,
                            UserMediaPermissionRequestExt, WebViewExt, WebsiteDataManagerExt,
                        };

                        let cookies_path = webview_data_dir.join("cookies.sqlite");
                        let _ = window.with_webview(move |webview| {
                            let wk = webview.inner();

                            if let Some(settings) = wk.settings() {
                                settings.set_enable_media_stream(true);
                                settings.set_enable_webaudio(true);
                            }

                            if let Some(data_manager) = wk.website_data_manager() {
                                data_manager.set_itp_enabled(false);
                                if let Some(cookie_manager) = data_manager.cookie_manager() {
                                    cookie_manager.set_accept_policy(CookieAcceptPolicy::Always);
                                    if let Some(path_str) = cookies_path.to_str() {
                                        cookie_manager.set_persistent_storage(
                                            path_str,
                                            CookiePersistentStorage::Sqlite,
                                        );
                                    }
                                }
                            }

                            wk.connect_permission_request(|wv, request| {
                                let Some(media_request) =
                                    request.downcast_ref::<UserMediaPermissionRequest>()
                                else {
                                    return false;
                                };
                                let uri = wv.uri().map(|u| u.to_string()).unwrap_or_default();
                                let audio_only = media_request.is_for_audio_device()
                                    && !media_request.is_for_video_device();
                                if is_trusted_media_origin(&uri) && audio_only {
                                    request.allow();
                                } else {
                                    request.deny();
                                }
                                true
                            });
                        });
                    }

                    let media_state = app.state::<media_controls::MediaControlsState>();
                    media_controls::register_app_handle(&media_state, app.handle().clone())?;
                }
            }

            #[cfg(desktop)]
            {
                let show_hide =
                    MenuItemBuilder::with_id("show_hide", "إظهار / إخفاء متلو").build(app)?;
                let play_pause =
                    MenuItemBuilder::with_id("play_pause", "تشغيل / إيقاف مؤقت").build(app)?;
                let quit = MenuItemBuilder::with_id("quit", "إنهاء متلو").build(app)?;
                let menu = MenuBuilder::new(app)
                    .items(&[&show_hide, &play_pause, &quit])
                    .build()?;

                let mut tray_builder = TrayIconBuilder::with_id("main-tray");
                if let Some(icon) = app.default_window_icon().cloned() {
                    tray_builder = tray_builder.icon(icon);
                }
                tray_builder
                    .tooltip("متلو — المصحف الشريف")
                    .menu(&menu)
                    .show_menu_on_left_click(false)
                    .on_menu_event(|app, event| match event.id().as_ref() {
                        "show_hide" => {
                            if let Some(w) = app.get_webview_window("main") {
                                if w.is_visible().unwrap_or(false) {
                                    let _ = w.hide();
                                } else {
                                    let _ = w.show();
                                    let _ = w.unminimize();
                                    let _ = w.set_focus();
                                }
                            }
                        }
                        "play_pause" => {
                            let _ = app.emit(
                                media_controls::MEDIA_CONTROL_EVENT,
                                serde_json::json!({ "action": "toggle" }),
                            );
                        }
                        "quit" => app.exit(0),
                        _ => {}
                    })
                    .on_tray_icon_event(|tray, event| {
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } = event
                            && let Some(w) = tray.app_handle().get_webview_window("main")
                        {
                            if w.is_visible().unwrap_or(false) {
                                let _ = w.hide();
                            } else {
                                let _ = w.show();
                                let _ = w.unminimize();
                                let _ = w.set_focus();
                            }
                        }
                    })
                    .build(app)?;
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::state::get_last_page,
            commands::state::set_last_page,
            commands::state::get_segments_enabled,
            commands::state::set_segments_enabled,
            commands::bookmarks::list_bookmarks,
            commands::bookmarks::create_bookmark,
            commands::bookmarks::update_bookmark,
            commands::bookmarks::delete_bookmark,
            commands::bookmarks::assign_single_bookmark,
            commands::bookmarks::toggle_multi_bookmark,
            commands::resources::fetch_resources_manifest,
            commands::resources::inspect_local_resources,
            commands::resources::read_cached_resource_preview,
            commands::resources::cache_resource_preview,
            commands::resources::download_resource,
            commands::resources::pause_resource_download,
            commands::resources::cancel_resource_download,
            commands::resources::delete_resource,
            commands::resources::get_active_mushaf,
            commands::resources::set_active_mushaf,
            commands::resources::read_resource_page,
            commands::resources::read_resource_page_words,
            commands::resources::read_resource_page_letters,
            commands::tafsir::list_installed_tafsirs,
            commands::tafsir::get_active_tafsir,
            commands::tafsir::set_active_tafsir,
            commands::tafsir::get_ayah_tafsir,
            commands::export::save_image_with_dialog,
            commands::export::share_exported_image,
            commands::export::save_image_to_gallery,
            commands::backup::export_backup_zip,
            commands::backup::restore_backup_zip,
            commands::platform::get_runtime_platform,
            commands::tasmee::create_tasmee_session,
            commands::tasmee::record_tasmee_event,
            commands::tasmee::update_tasmee_session_progress,
            commands::tasmee::finish_tasmee_session,
            commands::tasmee::complete_tasmee_ayah_reviews,
            commands::tasmee::cancel_tasmee_session,
            commands::tasmee::dismiss_tasmee_mistake,
            commands::tasmee::list_tasmee_sessions,
            commands::tasmee::list_weak_spots,
            commands::tasmee::save_tasmee_session_review,
            commands::tasmee::save_tasmee_audio,
            commands::tasmee::get_tasmee_session_review,
            commands::tasmee::delete_all_tasmee_sessions,
            commands::tasmee_native::native_tajweed_is_supported,
            commands::tasmee_native::native_tajweed_is_configured,
            commands::tasmee_native::native_tajweed_storage,
            commands::tasmee_native::native_tajweed_prefetch,
            commands::tasmee_native::native_tajweed_open_model,
            commands::tasmee_native::native_tajweed_reference_units,
            commands::tasmee_native::native_tajweed_reference_words,
            commands::tasmee_native::native_tajweed_reference_ayah_prefixes,
            commands::tasmee_native::native_tajweed_close_model,
            commands::tasmee_native::native_tajweed_remove_models,
            commands::tasmee_native::native_tajweed_diagnose,
            commands::tasmee_native::native_tajweed_start_session,
            commands::tasmee_native::native_tajweed_finish_session,
            commands::tasmee_native::native_tajweed_cancel_session,
            commands::tasmee_native::native_tajweed_report_recited,
            commands::audio::audio_list_recitations,
            commands::audio::audio_get_recitation_surahs,
            commands::audio::audio_estimate_recitation_size,
            commands::audio::audio_get_surah_timings,
            commands::audio::audio_toggle_favorite_recitation,
            commands::audio::audio_get_prefs,
            commands::audio::audio_set_pref,
            commands::audio::audio_list_offline_recitations,
            commands::audio::audio_download_recitation,
            commands::audio::audio_download_surah,
            commands::audio::audio_list_downloaded_surahs,
            commands::audio::audio_pause_recitation_download,
            commands::audio::audio_cancel_recitation_download,
            commands::audio::audio_delete_recitation,
            commands::audio::audio_delete_surah,
            commands::audio::audio_resolve_local_surah_url,
            commands::audio::audio_update_media_metadata,
            commands::audio::audio_update_media_playback,
            audio_stream::audio_stream_play,
            audio_stream::audio_stream_pause,
            audio_stream::audio_stream_resume,
            audio_stream::audio_stream_stop,
        ])
        .run(tauri::generate_context!())
        .expect("error while building tauri application");
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::is_trusted_media_origin;

    #[test]
    fn media_origin_allowlist_accepts_app_and_dev_origins() {
        assert!(is_trusted_media_origin("tauri://localhost"));
        assert!(is_trusted_media_origin("tauri://localhost/index.html"));
        assert!(is_trusted_media_origin("http://localhost:5173"));
        assert!(is_trusted_media_origin("http://localhost:5173/?x=1"));
    }

    #[test]
    fn media_origin_allowlist_rejects_lookalikes_and_remote_origins() {
        assert!(!is_trusted_media_origin("tauri://localhost.evil.com"));
        assert!(!is_trusted_media_origin("http://localhost:5174"));
        assert!(!is_trusted_media_origin("https://example.com"));
        assert!(!is_trusted_media_origin(""));
    }
}
