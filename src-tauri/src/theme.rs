//! The OS half of a theme.
//!
//! Two of the three looks are pure CSS: `index.css` swaps tokens and every
//! component follows. Fluent is not — its surfaces are panes of whatever is
//! behind the window, and only the OS can paint that. This module applies and
//! clears that backdrop, and answers whether one is possible at all.

use tauri::{AppHandle, Manager};
use winreg::{enums::HKEY_CURRENT_USER, enums::HKEY_LOCAL_MACHINE, RegKey};

use crate::models::{normalized_theme, DEFAULT_THEME};

/// The one theme whose look depends on an OS backdrop.
const FLUENT: &str = "fluent";

/// The one light theme the interface ships.
const LIGHT: &str = "light";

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

/// The theme on screen. Following the system puts the light theme up while
/// Windows is light and goes back to the chosen one when it is dark — and to the
/// default when the chosen one was itself light, because "light" is not an
/// answer to "which dark theme".
pub fn effective_theme(chosen: &str, follow_system: bool) -> String {
    resolve_theme(chosen, follow_system, system_prefers_light())
}

/// The half of `effective_theme` that does not depend on this machine, so it
/// can be tested for both system appearances.
fn resolve_theme(chosen: &str, follow_system: bool, system_light: bool) -> String {
    let chosen = normalized_theme(chosen);
    if !follow_system {
        return chosen;
    }
    if system_light {
        return LIGHT.to_string();
    }

    if chosen == LIGHT {
        DEFAULT_THEME.to_string()
    } else {
        chosen
    }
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

    #[test]
    fn the_chosen_theme_is_the_one_on_screen_when_nothing_follows_the_system() {
        assert_eq!(resolve_theme("swiss", false, true), "swiss");
        assert_eq!(resolve_theme("fluent", false, false), "fluent");
        assert_eq!(resolve_theme("light", false, false), "light");
        // An unknown name is still the default rather than a broken window.
        assert_eq!(resolve_theme("neon", false, true), DEFAULT_THEME);
    }

    #[test]
    fn following_the_system_swaps_in_the_light_theme_and_back() {
        assert_eq!(resolve_theme("fluent", true, true), "light");
        assert_eq!(resolve_theme("fluent", true, false), "fluent");
        assert_eq!(resolve_theme("swiss", true, false), "swiss");
        // A chosen light theme has no dark half to go back to.
        assert_eq!(resolve_theme("light", true, false), DEFAULT_THEME);
        assert_eq!(resolve_theme("light", true, true), "light");
    }
}
