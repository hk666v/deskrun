use tauri::WebviewWindow;

/// Linux has no Mica backdrop; the Fluent theme uses its opaque CSS base.
pub fn backdrop_supported() -> bool {
    false
}

/// The interface follows the webview's `prefers-color-scheme` media query.
/// Startup uses the default dark look until the frontend takes over.
pub fn system_prefers_light() -> bool {
    false
}

pub fn apply_fluent_backdrop(_window: &WebviewWindow) -> bool {
    false
}
