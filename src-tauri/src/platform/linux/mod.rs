//! Linux desktop integration.
//!
//! Phase 1 supplies the minimum needed for the app to build, start, show its
//! window, and launch commands. Richer XDG desktop-entry discovery, icons, and
//! the pointer-aware X11 placement arrive in later phases.

pub mod desktop_entry;
pub mod discovery;
pub mod drives;
pub mod gnome_shortcut;
pub mod icons;
pub mod launcher;
pub mod monitor;
pub mod theme;

use std::{
    env, fs,
    path::{Path, PathBuf},
};

use crate::models::LaunchItemKind;
use crate::platform::PlatformInfo;

pub use drives::list_drives;
pub use icons::{resolve_item_icon_source, save_file_icon};
pub use launcher::{elevate_target, is_executable_file, launch_command_line};
pub use monitor::monitor_for_anchor;
pub use theme::{apply_fluent_backdrop, backdrop_supported, system_prefers_light};

pub fn platform_info() -> PlatformInfo {
    PlatformInfo {
        os: "linux".to_string(),
        shell: shell_label(),
        app_extensions: vec!["desktop".to_string(), "appimage".to_string()],
        supports_backdrop: backdrop_supported(),
        supports_pointer_monitor: supports_pointer_monitor(),
    }
}

/// Linux desktops commonly reserve `Alt+Space` for the window menu, and KDE's
/// KRunner also uses it, so the Linux default needs an extra modifier.
pub fn default_hotkey() -> &'static str {
    "Ctrl+Alt+Space"
}

/// Linux link targets have two special cases: `.desktop` files are launched
/// through their parsed Exec/D-Bus definition, and Windows `.lnk` files get an
/// explicit unsupported error instead of being handed to `xdg-open`.
pub fn launch_link_override(target: &str, elevate: bool) -> Option<anyhow::Result<()>> {
    let trimmed = target.trim();
    let path = Path::new(trimmed);

    if desktop_entry::is_desktop_entry_path(path) {
        if elevate {
            return Some(Err(anyhow::anyhow!(
                "desktop entries cannot be run elevated on Linux: {}",
                path.display()
            )));
        }
        return Some(desktop_entry::launch_file(path));
    }

    if path
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("lnk"))
    {
        return Some(Err(anyhow::anyhow!(
            "Windows shortcuts (.lnk) are not supported on Linux: {}",
            path.display()
        )));
    }

    None
}

pub fn classify_file(path: &Path) -> Option<LaunchItemKind> {
    if path
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("desktop"))
    {
        return Some(LaunchItemKind::Link);
    }

    is_executable_file(path).then_some(LaunchItemKind::Exe)
}

/// Linux paths are case-sensitive and use `/` as the separator. Resolve through
/// the filesystem when the target exists so `.` segments and symlinks collapse
/// to the same key, but never fold case.
pub fn target_key(target: &str) -> String {
    let trimmed = target.trim();
    match fs::canonicalize(trimmed) {
        Ok(resolved) => resolved.to_string_lossy().to_string(),
        Err(_) => trimmed.to_string(),
    }
}

/// X11 lets a launcher query the pointer and place its window on that monitor.
/// Native Wayland deliberately withholds both, so the capability is reported as
/// unavailable whenever the session is Wayland (including Xwayland sessions).
pub fn supports_pointer_monitor() -> bool {
    !is_wayland_session()
}

fn is_wayland_session() -> bool {
    let wayland_session = env::var("XDG_SESSION_TYPE")
        .map(|value| value.eq_ignore_ascii_case("wayland"))
        .unwrap_or(false);
    let wayland_display = env::var_os("WAYLAND_DISPLAY").is_some();
    wayland_session || wayland_display
}

pub fn is_gnome_desktop() -> bool {
    env::var("XDG_CURRENT_DESKTOP")
        .map(|value| value.to_ascii_lowercase().contains("gnome"))
        .unwrap_or(false)
}

/// GNOME on Wayland cannot receive X11 key grabs, so its global shortcut has to
/// be a GNOME custom keybinding that runs `deskrun --toggle`.
pub fn uses_gnome_custom_shortcuts() -> bool {
    let session_type = env::var("XDG_SESSION_TYPE").ok();
    let wayland_display = env::var_os("WAYLAND_DISPLAY").is_some();
    let desktop = env::var("XDG_CURRENT_DESKTOP").ok();
    gnome_shortcut::is_gnome_wayland(session_type.as_deref(), wayland_display, desktop.as_deref())
}

pub fn register_gnome_shortcut(shortcut: &str) -> anyhow::Result<()> {
    gnome_shortcut::register(shortcut)
}

pub fn unregister_gnome_shortcut() {
    let _ = gnome_shortcut::unregister();
}

pub fn report_startup_failure(error: &anyhow::Error) {
    eprintln!("DeskRun failed to start: {error:#}");
}

fn shell_label() -> String {
    env::var_os("SHELL")
        .map(PathBuf::from)
        .and_then(|path| {
            path.file_name()
                .map(|name| name.to_string_lossy().to_string())
        })
        .filter(|name| !name.trim().is_empty())
        .unwrap_or_else(|| "sh".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_desktop_and_lnk_links_are_intercepted() {
        assert!(launch_link_override("/tmp/ordinary-file.png", false).is_none());
        assert!(launch_link_override("/tmp/app.desktop", true)
            .expect("desktop entries are intercepted")
            .is_err());
        assert!(launch_link_override("C:\\Apps\\old.lnk", false)
            .expect("Windows shortcuts get an explicit error")
            .is_err());
    }
}
