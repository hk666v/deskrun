use tauri::WebviewWindow;
use winreg::{
    enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE},
    RegKey,
};

/// Whether a backdrop can be painted behind the window. Mica is Windows 11
/// only; on Windows 10 the theme keeps its own opaque base instead of
/// rendering as glass over nothing.
pub fn backdrop_supported() -> bool {
    windows_11()
}

fn windows_11() -> bool {
    let Ok(key) = RegKey::predef(HKEY_LOCAL_MACHINE)
        .open_subkey(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion")
    else {
        return false;
    };
    let Ok(build) = key.get_value::<String, _>("CurrentBuild") else {
        return false;
    };

    // Windows 11 starts at build 22000; Windows 10 stops at 19045.
    build
        .trim()
        .parse::<u32>()
        .map(|build| build >= 22000)
        .unwrap_or(false)
}

/// Whether Windows is in light mode for apps. The value is missing on builds
/// that predate the dark app mode, where everything was light.
pub fn system_prefers_light() -> bool {
    let Ok(key) = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize")
    else {
        return true;
    };

    key.get_value::<u32, _>("AppsUseLightTheme")
        .map(|value| value != 0)
        .unwrap_or(true)
}

/// Paints the Mica backdrop for the Fluent theme.
pub fn apply_fluent_backdrop(window: &WebviewWindow) -> bool {
    use tauri::window::{Effect, EffectsBuilder};
    let _ = window.set_effects(EffectsBuilder::new().effect(Effect::MicaDark).build());
    true
}
