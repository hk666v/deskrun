//! The OS half of a theme.
//!
//! Two of the three looks are pure CSS: `index.css` swaps tokens and every
//! component follows. Fluent is not — its surfaces are panes of whatever is
//! behind the window, and only the OS can paint that. This module applies and
//! clears that backdrop, and answers whether one is possible at all.

use tauri::{AppHandle, Manager};
use winreg::{enums::HKEY_LOCAL_MACHINE, RegKey};

use crate::models::normalized_theme;

/// The one theme whose look depends on an OS backdrop.
const FLUENT: &str = "fluent";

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

/// Whether a backdrop is painted for this theme on this machine.
pub fn backdrop_active(theme: &str) -> bool {
    normalized_theme(theme) == FLUENT && backdrop_supported()
}

/// Paints the backdrop a theme asks for, or clears the one a previous theme
/// left behind. Returns whether a backdrop is now in place.
///
/// The runtime swallows a failure to apply an effect, so the answer comes from
/// what this machine supports rather than from the call's result.
pub fn apply_backdrop(app: &AppHandle, theme: &str) -> bool {
    let Some(window) = app.get_webview_window("main") else {
        return false;
    };

    if !backdrop_active(theme) {
        // `None` is how the runtime is told to clear blur, acrylic and mica;
        // an empty effect list would apply nothing and leave the old one up.
        let _ = window.set_effects(None::<tauri::utils::config::WindowEffectsConfig>);
        return false;
    }

    use tauri::window::{Effect, EffectsBuilder};
    let _ = window.set_effects(EffectsBuilder::new().effect(Effect::MicaDark).build());
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_fluent_asks_for_a_backdrop() {
        assert!(!backdrop_active("instrument"));
        assert!(!backdrop_active("swiss"));
        // An unknown name is the default theme, which paints no backdrop.
        assert!(!backdrop_active("neon"));
    }

    #[test]
    fn fluent_asks_for_one_only_where_one_exists() {
        assert_eq!(backdrop_active("fluent"), backdrop_supported());
    }
}
