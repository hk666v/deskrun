//! Windows desktop integration.

pub mod discovery;
pub mod drives;
pub mod icons;
pub mod launcher;
pub mod monitor;
pub mod theme;

use std::{fs, path::Path};

use crate::models::LaunchItemKind;
use crate::platform::PlatformInfo;

pub use drives::list_drives;
pub use icons::save_file_icon;
pub use launcher::{elevate_target, is_executable_file, launch_command_line};
pub use monitor::monitor_for_anchor;
pub use theme::{apply_fluent_backdrop, backdrop_supported, system_prefers_light};

pub fn platform_info() -> PlatformInfo {
    PlatformInfo {
        os: "windows".to_string(),
        shell: "cmd.exe".to_string(),
        app_extensions: vec!["exe".to_string(), "lnk".to_string()],
        supports_backdrop: backdrop_supported(),
        supports_pointer_monitor: true,
    }
}

pub fn default_hotkey() -> &'static str {
    "Alt+Space"
}

/// Windows keeps using the existing shell icon extractor in `icons.rs`.
pub fn resolve_item_icon_source(
    _item: &crate::models::LaunchItem,
) -> Option<anyhow::Result<Option<std::path::PathBuf>>> {
    None
}

/// Windows has no special link dispatch beyond the shared opener path.
pub fn launch_link_override(_target: &str, _elevate: bool) -> Option<anyhow::Result<()>> {
    None
}

pub fn classify_file(path: &Path) -> Option<LaunchItemKind> {
    match path
        .extension()?
        .to_string_lossy()
        .to_ascii_lowercase()
        .as_str()
    {
        "exe" => Some(LaunchItemKind::Exe),
        "lnk" => Some(LaunchItemKind::Link),
        _ => None,
    }
}

/// The key an item's target is deduplicated under.
///
/// Resolved through the filesystem when the target is there, so `C:\Apps\Foo.exe`,
/// `C:\apps\.\foo.exe`, a path reached through a junction and one carrying the
/// `\\?\` prefix are all the same item — and the Unicode lower case means a
/// non-ASCII name is not treated as two names. A target that is not on disk
/// keeps its lexical form, because a scan legitimately lists files that are
/// already gone.
pub fn target_key(target: &str) -> String {
    let trimmed = target.trim();
    let resolved = fs::canonicalize(trimmed).ok();
    let raw = resolved
        .as_deref()
        .and_then(|path| path.to_str())
        .unwrap_or(trimmed);
    let without_prefix = raw.strip_prefix(r"\\?\").unwrap_or(raw);
    without_prefix.replace('/', "\\").to_lowercase()
}

/// A `windows_subsystem = "windows"` binary has no console, so an error escaping
/// `run` would look to the user like "double-clicked and nothing happened".
pub fn report_startup_failure(error: &anyhow::Error) {
    use windows::core::HSTRING;
    use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};

    let text = HSTRING::from(format!("{error:#}"));
    let caption = HSTRING::from("DeskRun failed to start");
    unsafe {
        MessageBoxW(None, &text, &caption, MB_OK | MB_ICONERROR);
    }
}
