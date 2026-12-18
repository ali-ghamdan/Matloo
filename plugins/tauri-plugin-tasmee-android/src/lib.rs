#[cfg(mobile)]
use serde::de::DeserializeOwned;
#[cfg(mobile)]
use serde::Serialize;
use tauri::plugin::{Builder, TauriPlugin};
#[cfg(mobile)]
use tauri::plugin::{PluginHandle, mobile::PluginInvokeError};
use tauri::{Manager, Runtime};

#[cfg(target_os = "android")]
const PLUGIN_IDENTIFIER: &str = "com.matloo.tasmee";

/// Handle to the Android Tasmee plugin, stored in app state on mobile.
#[cfg(mobile)]
#[derive(Debug)]
pub struct TasmeeAndroid<R: Runtime = tauri::Wry>(PluginHandle<R>);

#[cfg(mobile)]
impl<R: Runtime> Clone for TasmeeAndroid<R> {
    fn clone(&self) -> Self {
        Self(self.0.clone())
    }
}

/// Placeholder on desktop: the plugin has no desktop implementation.
#[cfg(not(mobile))]
#[derive(Debug, Clone)]
pub struct TasmeeAndroid<R: Runtime = tauri::Wry>(std::marker::PhantomData<fn() -> R>);

#[cfg(mobile)]
impl<R: Runtime> TasmeeAndroid<R> {
    pub fn run<T: DeserializeOwned>(
        &self,
        command: impl AsRef<str>,
        payload: impl Serialize,
    ) -> Result<T, PluginInvokeError> {
        self.0.run_mobile_plugin(command, payload)
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("tasmee-android")
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            {
                let handle = api.register_android_plugin(PLUGIN_IDENTIFIER, "TasmeePlugin")?;
                app.manage(TasmeeAndroid(handle));
            }
            #[cfg(not(target_os = "android"))]
            {
                let _ = api;
                app.manage(TasmeeAndroid::<R>(std::marker::PhantomData));
            }
            Ok(())
        })
        .build()
}
