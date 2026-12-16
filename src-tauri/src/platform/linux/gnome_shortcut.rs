//! Global shortcuts for GNOME on Wayland.
//!
//! Tauri's global-shortcut plugin (global-hotkey) grabs keys through X11.
//! Under a Wayland session a press in a native Wayland window never reaches an
//! X11 grab, and Xwayland only delivers keys while one of its windows has
//! focus — so registering the hotkey appears to succeed while it never fires.
//!
//! GNOME's own global shortcuts are custom keybindings stored in gsettings;
//! each one runs a command when pressed. Registering one that runs
//! `deskrun --toggle` is the same path a user would set up by hand in GNOME
//! Settings → Keyboard, and the single-instance hand-off makes the running
//! launcher show or hide its window.
//!
//! The XDG GlobalShortcuts portal would be the desktop-neutral route, but on
//! GNOME 50 its confirmation dialog can fail to appear and `BindShortcuts`
//! then never answers. The GNOME custom-keybinding path needs no dialog and
//! works in the same session immediately.

use anyhow::{anyhow, Context, Result};
use std::ffi::OsStr;
use std::process::Command;

const MEDIA_KEYS_SCHEMA: &str = "org.gnome.settings-daemon.plugins.media-keys";
const KEYBINDING_SCHEMA_PREFIX: &str =
    "org.gnome.settings-daemon.plugins.media-keys.custom-keybinding";
/// The fixed dconf path of the entry, so rebinding replaces the same shortcut
/// instead of piling up one entry per change.
pub const ENTRY_PATH: &str =
    "/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/deskrun/";
const ENTRY_NAME: &str = "DeskRun";

/// Whether this session is GNOME on Wayland, where X11 key grabs do not work.
pub fn is_gnome_wayland(
    session_type: Option<&str>,
    wayland_display: bool,
    current_desktop: Option<&str>,
) -> bool {
    let wayland =
        wayland_display || session_type.is_some_and(|value| value.eq_ignore_ascii_case("wayland"));
    let gnome = current_desktop.is_some_and(|value| value.to_ascii_lowercase().contains("gnome"));
    wayland && gnome
}

/// Installs `shortcut` as a GNOME custom keybinding that toggles the launcher.
pub fn register(shortcut: &str) -> Result<()> {
    let trigger = accelerator_from_shortcut(shortcut)
        .ok_or_else(|| anyhow!("\"{shortcut}\" cannot be used as a GNOME keyboard shortcut"))?;
    let executable = std::env::current_exe()
        .context("could not locate the DeskRun executable for the shortcut")?;
    let command = format!("{} --toggle", shell_quote(executable.as_os_str()));
    let schema = format!("{KEYBINDING_SCHEMA_PREFIX}:{ENTRY_PATH}");

    // Fill the entry before adding it to GNOME's list: the settings daemon
    // watches that list and must never see a half-configured binding.
    gsettings_set(&schema, "name", &gvariant_string(ENTRY_NAME))?;
    gsettings_set(&schema, "command", &gvariant_string(&command))?;
    gsettings_set(&schema, "binding", &gvariant_string(&trigger))?;

    let listed = gsettings_get(MEDIA_KEYS_SCHEMA, "custom-keybindings")?;
    let mut paths = parse_string_array(&listed);
    if !paths.iter().any(|path| path == ENTRY_PATH) {
        paths.push(ENTRY_PATH.to_string());
        gsettings_set(
            MEDIA_KEYS_SCHEMA,
            "custom-keybindings",
            &format_string_array(&paths),
        )?;
    }

    Ok(())
}

/// Removes the entry from GNOME's list. Used when the same profile starts an
/// X11 session, where the X11 hotkey is live and a leftover custom keybinding
/// would toggle the window straight back again.
pub fn unregister() -> Result<()> {
    let listed = gsettings_get(MEDIA_KEYS_SCHEMA, "custom-keybindings")?;
    let mut paths = parse_string_array(&listed);
    let before = paths.len();
    paths.retain(|path| path != ENTRY_PATH);
    if paths.len() != before {
        gsettings_set(
            MEDIA_KEYS_SCHEMA,
            "custom-keybindings",
            &format_string_array(&paths),
        )?;
    }

    let schema = format!("{KEYBINDING_SCHEMA_PREFIX}:{ENTRY_PATH}");
    let _ = Command::new("gsettings")
        .args(["reset-recursively", &schema])
        .output();
    Ok(())
}

/// Translates a settings-file shortcut such as `Ctrl+Alt+Space` into the GTK
/// accelerator syntax GNOME stores in custom keybindings: `<Control><Alt>space`.
pub fn accelerator_from_shortcut(value: &str) -> Option<String> {
    let parts: Vec<&str> = value.split('+').map(str::trim).collect();
    if parts.len() < 2 || parts.iter().any(|part| part.is_empty()) {
        return None;
    }

    let key = parts[parts.len() - 1];
    let modifiers = &parts[..parts.len() - 1];
    let mut ctrl = false;
    let mut alt = false;
    let mut shift = false;
    let mut super_key = false;
    for modifier in modifiers {
        match modifier.to_ascii_lowercase().as_str() {
            "ctrl" | "control" => ctrl = true,
            "alt" => alt = true,
            "shift" => shift = true,
            "meta" | "super" | "cmd" | "win" => super_key = true,
            _ => return None,
        }
    }

    // The launcher is typed into; Shift alone would eat ordinary typing, and
    // the interface already refuses anything without Ctrl or Alt.
    if !(ctrl || alt) {
        return None;
    }

    let key_name = gtk_key_name(key)?;
    let mut accelerator = String::new();
    if ctrl {
        accelerator.push_str("<Control>");
    }
    if alt {
        accelerator.push_str("<Alt>");
    }
    if shift {
        accelerator.push_str("<Shift>");
    }
    if super_key {
        accelerator.push_str("<Super>");
    }
    accelerator.push_str(&key_name);
    Some(accelerator)
}

/// GTK key names for the values `KeyboardEvent.key` puts in the settings file.
fn gtk_key_name(key: &str) -> Option<String> {
    if key.chars().count() == 1 {
        if key.as_bytes()[0].is_ascii_alphanumeric() {
            return Some(key.to_ascii_lowercase());
        }
        return punctuation_name(key).map(str::to_string);
    }

    let lower = key.to_ascii_lowercase();
    if let Some(number) = lower.strip_prefix('f') {
        if let Ok(index) = number.parse::<u8>() {
            if (1..=24).contains(&index) {
                return Some(format!("F{index}"));
            }
        }
    }

    let named = match lower.as_str() {
        "space" => "space",
        "enter" | "return" => "Return",
        "backspace" => "BackSpace",
        "escape" | "esc" => "Escape",
        "tab" => "Tab",
        "insert" | "ins" => "Insert",
        "delete" | "del" => "Delete",
        "home" => "Home",
        "end" => "End",
        "pageup" => "Page_Up",
        "pagedown" => "Page_Down",
        "arrowup" | "up" => "Up",
        "arrowdown" | "down" => "Down",
        "arrowleft" | "left" => "Left",
        "arrowright" | "right" => "Right",
        "printscreen" | "print" => "Print",
        "pause" => "Pause",
        "scrolllock" => "Scroll_Lock",
        "numlock" => "Num_Lock",
        "capslock" => "Caps_Lock",
        "contextmenu" | "menu" => "Menu",
        _ => return None,
    };
    Some(named.to_string())
}

fn punctuation_name(key: &str) -> Option<&'static str> {
    Some(match key {
        "!" => "exclam",
        "\"" => "quotedbl",
        "#" => "numbersign",
        "$" => "dollar",
        "%" => "percent",
        "&" => "ampersand",
        "'" => "apostrophe",
        "(" => "parenleft",
        ")" => "parenright",
        "*" => "asterisk",
        "+" => "plus",
        "," => "comma",
        "-" => "minus",
        "." => "period",
        "/" => "slash",
        ":" => "colon",
        ";" => "semicolon",
        "<" => "less",
        "=" => "equal",
        ">" => "greater",
        "?" => "question",
        "@" => "at",
        "[" => "bracketleft",
        "\\" => "backslash",
        "]" => "bracketright",
        "^" => "asciicircum",
        "_" => "underscore",
        "`" => "grave",
        "{" => "braceleft",
        "|" => "bar",
        "}" => "braceright",
        "~" => "asciitilde",
        _ => return None,
    })
}

fn gsettings_get(schema: &str, key: &str) -> Result<String> {
    let output = Command::new("gsettings")
        .args(["get", schema, key])
        .output()
        .context("could not run gsettings: GNOME keyboard shortcuts need GLib's gsettings")?;
    if !output.status.success() {
        return Err(anyhow!(
            "gsettings get {schema} {key} failed: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

fn gsettings_set(schema: &str, key: &str, value: &str) -> Result<()> {
    let output = Command::new("gsettings")
        .args(["set", schema, key, value])
        .output()
        .context("could not run gsettings: GNOME keyboard shortcuts need GLib's gsettings")?;
    if !output.status.success() {
        return Err(anyhow!(
            "gsettings set {schema} {key} failed: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    Ok(())
}

/// Quotes a value as a GVariant string literal for the `gsettings` CLI.
fn gvariant_string(value: &str) -> String {
    let mut quoted = String::with_capacity(value.len() + 2);
    quoted.push('\'');
    for ch in value.chars() {
        match ch {
            '\\' => quoted.push_str("\\\\"),
            '\'' => quoted.push_str("\\'"),
            _ => quoted.push(ch),
        }
    }
    quoted.push('\'');
    quoted
}

/// Parses the `gsettings get ... custom-keybindings` output (`['/a/', '/b/']`
/// or the empty `@as []`) back into paths.
fn parse_string_array(value: &str) -> Vec<String> {
    let trimmed = value.trim();
    let body = trimmed
        .strip_prefix("@as")
        .map(str::trim)
        .unwrap_or(trimmed);
    let Some(inner) = body
        .strip_prefix('[')
        .and_then(|rest| rest.strip_suffix(']'))
    else {
        return Vec::new();
    };

    let mut items = Vec::new();
    let mut chars = inner.chars().peekable();
    while let Some(&ch) = chars.peek() {
        match ch {
            '\'' | '"' => {
                let quote = ch;
                chars.next();
                let mut item = String::new();
                while let Some(c) = chars.next() {
                    if c == '\\' {
                        if let Some(escaped) = chars.next() {
                            item.push(escaped);
                        }
                    } else if c == quote {
                        break;
                    } else {
                        item.push(c);
                    }
                }
                items.push(item);
            }
            _ => {
                chars.next();
            }
        }
    }
    items
}

fn format_string_array(items: &[String]) -> String {
    let quoted: Vec<String> = items.iter().map(|item| gvariant_string(item)).collect();
    format!("[{}]", quoted.join(", "))
}

/// GLib parses the custom-keybinding command shell-style, so quoting the path
/// keeps spaces or other special characters in the executable location intact.
fn shell_quote(value: &OsStr) -> String {
    let text = value.to_string_lossy();
    let escaped = text.replace('\'', "'\\''");
    format!("'{escaped}'")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_hotkey_becomes_a_gtk_accelerator() {
        assert_eq!(
            accelerator_from_shortcut("Ctrl+Alt+Space").as_deref(),
            Some("<Control><Alt>space")
        );
        assert_eq!(
            accelerator_from_shortcut("Alt+Shift+PageUp").as_deref(),
            Some("<Alt><Shift>Page_Up")
        );
        assert_eq!(
            accelerator_from_shortcut("Ctrl+Shift+K").as_deref(),
            Some("<Control><Shift>k")
        );
    }

    #[test]
    fn named_and_punctuation_keys_follow_gtk_accelerator_names() {
        assert_eq!(
            accelerator_from_shortcut("Ctrl+ArrowUp").as_deref(),
            Some("<Control>Up")
        );
        assert_eq!(
            accelerator_from_shortcut("Ctrl+Shift+1").as_deref(),
            Some("<Control><Shift>1")
        );
        assert_eq!(
            accelerator_from_shortcut("Ctrl+Shift+!").as_deref(),
            Some("<Control><Shift>exclam")
        );
        assert_eq!(
            accelerator_from_shortcut("Alt+F5").as_deref(),
            Some("<Alt>F5")
        );
        assert_eq!(
            accelerator_from_shortcut("Ctrl+Enter").as_deref(),
            Some("<Control>Return")
        );
    }

    #[test]
    fn unusable_shortcuts_are_refused() {
        assert_eq!(accelerator_from_shortcut("Space"), None);
        assert_eq!(accelerator_from_shortcut("Shift+S"), None);
        assert_eq!(accelerator_from_shortcut("Ctrl+Banana"), None);
        assert_eq!(accelerator_from_shortcut("Ctrl+Alt+"), None);
        assert_eq!(accelerator_from_shortcut("Ctrl+Alt+Alt"), None);
    }

    #[test]
    fn capability_detection_requires_wayland_and_gnome() {
        assert!(is_gnome_wayland(
            Some("wayland"),
            false,
            Some("ubuntu:GNOME")
        ));
        assert!(is_gnome_wayland(Some("x11"), true, Some("GNOME")));
        assert!(!is_gnome_wayland(Some("x11"), false, Some("ubuntu:GNOME")));
        assert!(!is_gnome_wayland(Some("wayland"), true, Some("KDE")));
    }

    #[test]
    fn settings_list_round_trips_through_gvariant_text() {
        let paths = vec!["/org/a/".to_string(), ENTRY_PATH.to_string()];
        let text = format_string_array(&paths);
        assert_eq!(
            text,
            "['/org/a/', '/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/deskrun/']"
        );
        assert_eq!(parse_string_array(&text), paths);
        assert_eq!(parse_string_array("@as []"), Vec::<String>::new());
    }

    #[test]
    fn gvariant_strings_escape_quotes_and_backslashes() {
        assert_eq!(
            gvariant_string("/usr/bin/deskrun --toggle"),
            "'/usr/bin/deskrun --toggle'"
        );
        assert_eq!(gvariant_string("it's"), "'it\\'s'");
    }
}
