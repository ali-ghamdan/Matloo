//! Native window chrome that CSS cannot paint.

#[cfg(target_os = "windows")]
mod windows {
    use std::ffi::c_void;

    const DWMWA_USE_IMMERSIVE_DARK_MODE: u32 = 20;
    const DWMWA_BORDER_COLOR: u32 = 34;
    const DWMWA_CAPTION_COLOR: u32 = 35;
    const WINDOWS_11_BUILD: u32 = 22_000;

    #[repr(C)]
    struct OsVersionInfoW {
        dw_os_version_info_size: u32,
        dw_major_version: u32,
        dw_minor_version: u32,
        dw_build_number: u32,
        dw_platform_id: u32,
        sz_csd_version: [u16; 128],
    }

    #[link(name = "ntdll")]
    unsafe extern "system" {
        fn RtlGetVersion(info: *mut OsVersionInfoW) -> i32;
    }

    #[link(name = "dwmapi")]
    unsafe extern "system" {
        fn DwmSetWindowAttribute(
            hwnd: *mut c_void,
            attribute: u32,
            value: *const c_void,
            size: u32,
        ) -> i32;
    }

    fn windows_build_number() -> u32 {
        let mut info = OsVersionInfoW {
            dw_os_version_info_size: std::mem::size_of::<OsVersionInfoW>() as u32,
            dw_major_version: 0,
            dw_minor_version: 0,
            dw_build_number: 0,
            dw_platform_id: 0,
            sz_csd_version: [0; 128],
        };
        // SAFETY: `info` is a valid, correctly sized OSVERSIONINFOW buffer.
        let status = unsafe { RtlGetVersion(&mut info) };
        if status == 0 { info.dw_build_number } else { 0 }
    }

    pub fn apply_oled_chrome(window: &tauri::WebviewWindow) {
        if windows_build_number() < WINDOWS_11_BUILD {
            return;
        }
        let Ok(hwnd) = window.hwnd() else {
            return;
        };
        let hwnd = hwnd.0 as *mut c_void;
        let dark_mode: i32 = 1;
        let caption_color: u32 = 0x0000_0000; // #000000 COLORREF
        let border_color: u32 = 0x0026_2626; // #262626 COLORREF keeps edges visible on black desktops
        // SAFETY: `hwnd` came from Tauri and each attribute value outlives its call.
        unsafe {
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_USE_IMMERSIVE_DARK_MODE,
                (&dark_mode as *const i32).cast(),
                std::mem::size_of::<i32>() as u32,
            );
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_CAPTION_COLOR,
                (&caption_color as *const u32).cast(),
                std::mem::size_of::<u32>() as u32,
            );
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_BORDER_COLOR,
                (&border_color as *const u32).cast(),
                std::mem::size_of::<u32>() as u32,
            );
        }
    }
}

#[cfg(target_os = "windows")]
pub fn apply_oled_chrome(window: &tauri::WebviewWindow) {
    windows::apply_oled_chrome(window);
}

#[cfg(not(target_os = "windows"))]
pub fn apply_oled_chrome(_window: &tauri::WebviewWindow) {}
