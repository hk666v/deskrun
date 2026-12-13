use std::path::Path;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum LaunchItemKind {
    Exe,
    Link,
    Folder,
    Url,
    Command,
    /// An item whose target is a list of steps run in order.
    Scenario,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum StepKind {
    Exe,
    Link,
    Folder,
    Url,
    Command,
}

/// The kind a path names by its extension: an executable or a shortcut.
/// The discovery scan and the drag-and-drop import both ask this, and each
/// used to answer it with its own copy of the same match.
pub fn kind_for_extension(path: &Path) -> Option<LaunchItemKind> {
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

/// One step of a scenario. A step is not a library item, so it carries only the
/// two fields a launch needs.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LaunchStep {
    pub kind: StepKind,
    pub target: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum IconSource {
    #[default]
    Auto,
    Custom,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchItem {
    pub id: String,
    pub name: String,
    pub kind: LaunchItemKind,
    pub target: String,
    pub command: Option<String>,
    pub note: Option<String>,
    /// Extra words the search box should also match, such as "browser web".
    /// Older items predate it, so a missing field means no alias.
    #[serde(default)]
    pub alias: Option<String>,
    /// The ordered steps a scenario runs. Empty for every other kind, and
    /// defaulted so items written before scenarios existed still load.
    #[serde(default)]
    pub steps: Vec<LaunchStep>,
    /// Labels that cut across groups: an item filed under one group can still
    /// answer to "proxy" or "recon". Defaulted so older items still load.
    #[serde(default)]
    pub tags: Vec<String>,
    pub fixed_args: Option<String>,
    #[serde(alias = "runtimeArgsTemplate")]
    pub runtime_args: Option<String>,
    pub working_dir: Option<String>,
    #[serde(default)]
    pub keep_open: bool,
    /// Launch through the shell's `runas` verb so Windows prompts for elevation.
    /// Several launcher targets (packet capture, proxy settings, raw sockets)
    /// simply do not work without it.
    #[serde(default)]
    pub run_as_admin: bool,
    /// Ask for a value before launching. The answer fills `{q}` in a template,
    /// or becomes the runtime arguments when there is no placeholder.
    #[serde(default)]
    pub prompt_for_args: bool,
    #[serde(default)]
    pub is_favorite: bool,
    #[serde(default)]
    pub launch_count: u32,
    #[serde(default)]
    pub last_launched_at: Option<String>,
    pub group_id: Option<String>,
    /// Defaulted so a config written before icons were tracked still loads: an
    /// item without these four fields used to fail the whole document, which
    /// `read_json` then quarantined — an empty library and no word about why.
    /// `normalize` fills the timestamps back in.
    #[serde(default)]
    pub icon_source: IconSource,
    pub icon_path: Option<String>,
    #[serde(default)]
    pub sort_order: i32,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Group {
    pub id: String,
    pub name: String,
    pub sort_order: i32,
    /// The group this one sits inside, or `None` for the top level. Groups are
    /// as deep as the user makes them; nothing here assumes a depth.
    #[serde(default)]
    pub parent_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub hotkey: String,
    pub launch_on_startup: bool,
    pub close_on_launch: bool,
    pub theme_mode: String,
    pub display_mode: String,
    /// The accent palette the interface runs in: amber, blue, green or rose.
    pub accent: String,
    /// How tightly the list is packed: comfortable or compact.
    pub density: String,
    /// The look of the launcher: instrument, swiss or fluent. Each one is a set
    /// of tokens in `index.css`, so a theme never reaches into a component.
    pub theme: String,
    /// Whether the theme follows Windows: the light one while the system is
    /// light, and the chosen one when it is dark.
    pub follow_system_theme: bool,
    pub window_width: u32,
    pub window_height: u32,
    pub window_x: Option<i32>,
    pub window_y: Option<i32>,
    /// Open on whichever monitor the pointer is on, centred, instead of reusing
    /// the remembered position. On a single monitor the two are the same.
    pub follow_cursor_monitor: bool,
    /// Interface scale, applied as a webview zoom. 1.0 is the designed size.
    pub ui_scale: f64,
    /// Whether the group sidebar is out of the way. Remembered because it is a
    /// decision about the window, and a launcher is opened many times a day.
    pub sidebar_collapsed: bool,
    /// The two keys the window itself answers to, written the way the global
    /// hotkey is: bringing the caret back to the search field, and showing or
    /// hiding the group column.
    pub focus_search_key: String,
    pub toggle_sidebar_key: String,
    /// Extra keys that walk the selection, one per direction, on top of the
    /// arrows and Tab, which always work. Empty means none. Unlike the two
    /// above these may be bare, because an arrow or a page key cannot be typed
    /// into the search field.
    pub select_next_key: String,
    pub select_previous_key: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowSizeLimits {
    pub min_width: u32,
    pub min_height: u32,
    pub max_width: u32,
    pub max_height: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigDirectoryInfo {
    pub current_path: String,
    pub default_path: String,
    pub using_custom_path: bool,
}

pub const DEFAULT_WINDOW_WIDTH: u32 = 760;
pub const DEFAULT_WINDOW_HEIGHT: u32 = 560;
pub const MIN_WINDOW_WIDTH: u32 = 760;
pub const MIN_WINDOW_HEIGHT: u32 = 560;
pub const MAX_WINDOW_WIDTH: u32 = 1400;

/// The interface setting offers 90% to 130%. The range is a little wider than
/// the offered steps so a hand-edited config is honoured rather than snapped to
/// a preset, and anything outside it — including an infinity or a NaN that
/// survived a bad file — falls back to the designed size instead.
pub const MIN_UI_SCALE: f64 = 0.85;
pub const MAX_UI_SCALE: f64 = 1.4;

/// The keys the window answers to out of the box. Both are in-app shortcuts
/// rather than global ones: they only mean anything while the launcher has the
/// keyboard.
pub const DEFAULT_FOCUS_SEARCH_KEY: &str = "Ctrl+S";
pub const DEFAULT_TOGGLE_SIDEBAR_KEY: &str = "Ctrl+O";

/// The accent palettes the interface offers. Anything else — an older config,
/// a hand edit, a typo — falls back to amber rather than leaving the window
/// with no accent at all.
pub fn normalized_accent(value: &str) -> String {
    let normalized = value.trim().to_ascii_lowercase();
    if matches!(normalized.as_str(), "amber" | "blue" | "green" | "rose") {
        normalized
    } else {
        "amber".to_string()
    }
}

/// The two list densities. Comfortable is the designed size; compact tightens
/// the shell, the rows and the grid gaps.
pub fn normalized_density(value: &str) -> String {
    let normalized = value.trim().to_ascii_lowercase();
    if matches!(normalized.as_str(), "comfortable" | "compact") {
        normalized
    } else {
        "comfortable".to_string()
    }
}

/// A shortcut the launcher can bind: at least one modifier and then a key.
///
/// A bare key is not one — binding "s" would eat every s typed into the search
/// field — and neither is Shift alone, which is still just typing. Anything that
/// does not parse falls back to the default rather than leaving the window with
/// a shortcut it can never match.
pub fn normalized_shortcut(value: &str, fallback: &str) -> String {
    let parts: Vec<&str> = value
        .split('+')
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .collect();
    if parts.len() < 2 {
        return fallback.to_string();
    }

    let is_modifier = |part: &str| {
        matches!(
            part.to_ascii_lowercase().as_str(),
            "ctrl" | "control" | "alt" | "shift" | "meta" | "cmd" | "super" | "win"
        )
    };
    let modifiers = &parts[..parts.len() - 1];
    let key = parts[parts.len() - 1];
    let carries_ctrl_or_alt = modifiers.iter().any(|part| {
        matches!(
            part.to_ascii_lowercase().as_str(),
            "ctrl" | "control" | "alt"
        )
    });

    if !carries_ctrl_or_alt || is_modifier(key) || modifiers.iter().any(|part| !is_modifier(part)) {
        return fallback.to_string();
    }

    parts.join("+")
}

pub const DEFAULT_THEME: &str = "instrument";

/// The themes the interface ships: the original "precision instrument" look,
/// a flat Swiss minimal one, one that follows Windows 11's material language,
/// and a light "paper" one. Anything else — an older config, a hand edit —
/// falls back to the default rather than leaving the window with no theme.
pub fn normalized_theme(value: &str) -> String {
    let normalized = value.trim().to_ascii_lowercase();
    if matches!(
        normalized.as_str(),
        "instrument" | "swiss" | "fluent" | "light"
    ) {
        normalized
    } else {
        DEFAULT_THEME.to_string()
    }
}

/// An extra key for walking the selection, or an empty string when there is
/// none — which is also what an unusable value falls back to, since the arrows
/// and Tab already walk the list.
///
/// The same shape as `normalized_shortcut`, with one addition: a key that
/// cannot be typed needs no modifier, so an arrow, a page key or a function
/// key is accepted on its own. The keys the launcher already answers to are
/// refused whatever the modifiers, because binding one of them would take away
/// launching, the Escape layers, the two panes, the context menu or the caret.
pub fn normalized_select_key(value: &str) -> String {
    const RESERVED: [&str; 9] = [
        "enter",
        "escape",
        "arrowleft",
        "arrowright",
        "contextmenu",
        "backspace",
        "delete",
        "home",
        "end",
    ];

    let parts: Vec<&str> = value
        .split('+')
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .collect();
    if parts.is_empty() {
        return String::new();
    }

    let key = parts[parts.len() - 1];
    let modifiers = &parts[..parts.len() - 1];
    let lowered_key = key.to_ascii_lowercase();

    let is_modifier = |part: &str| {
        matches!(
            part.to_ascii_lowercase().as_str(),
            "ctrl" | "control" | "alt" | "shift" | "meta" | "cmd" | "super" | "win"
        )
    };
    if is_modifier(key) || modifiers.iter().any(|part| !is_modifier(part)) {
        return String::new();
    }
    if RESERVED.contains(&lowered_key.as_str()) {
        return String::new();
    }

    let carries_ctrl_or_alt = modifiers.iter().any(|part| {
        matches!(
            part.to_ascii_lowercase().as_str(),
            "ctrl" | "control" | "alt"
        )
    });
    let is_function_key = lowered_key
        .strip_prefix('f')
        .and_then(|digits| digits.parse::<u8>().ok())
        .is_some_and(|number| (1..=24).contains(&number));
    let bare_is_safe = matches!(
        lowered_key.as_str(),
        "arrowup" | "arrowdown" | "pageup" | "pagedown" | "insert" | "tab"
    ) || is_function_key;

    if !carries_ctrl_or_alt && !bare_is_safe {
        return String::new();
    }

    // Written back in one fixed order, so two spellings of the same
    // combination cannot both be stored.
    let mut written = Vec::new();
    for (canonical, names) in [
        ("Ctrl", &["ctrl", "control"][..]),
        ("Alt", &["alt"][..]),
        ("Shift", &["shift"][..]),
        ("Meta", &["meta", "cmd", "super", "win"][..]),
    ] {
        if modifiers
            .iter()
            .any(|part| names.contains(&part.to_ascii_lowercase().as_str()))
        {
            written.push(canonical.to_string());
        }
    }
    written.push(key.to_string());
    written.join("+")
}

/// The tags an item carries: trimmed, empties dropped, and one spelling per
/// label. Two tags that differ only in case would otherwise both be stored and
/// both be shown, which reads as a bug rather than as two tags.
pub fn normalized_tags(tags: Vec<String>) -> Vec<String> {
    let mut kept: Vec<String> = Vec::new();
    for tag in tags {
        let trimmed = tag.trim();
        if trimmed.is_empty() {
            continue;
        }

        if kept
            .iter()
            .any(|existing| existing.eq_ignore_ascii_case(trimmed))
        {
            continue;
        }

        kept.push(trimmed.to_string());
    }

    kept
}

pub fn normalized_ui_scale(scale: f64) -> f64 {
    if !scale.is_finite() {
        return 1.0;
    }

    scale.clamp(MIN_UI_SCALE, MAX_UI_SCALE)
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            hotkey: "Alt+Space".to_string(),
            launch_on_startup: false,
            close_on_launch: true,
            theme_mode: "system".to_string(),
            display_mode: "grid".to_string(),
            accent: "amber".to_string(),
            density: "comfortable".to_string(),
            theme: DEFAULT_THEME.to_string(),
            follow_system_theme: false,
            window_width: DEFAULT_WINDOW_WIDTH,
            window_height: DEFAULT_WINDOW_HEIGHT,
            window_x: None,
            window_y: None,
            follow_cursor_monitor: true,
            ui_scale: 1.0,
            sidebar_collapsed: false,
            focus_search_key: DEFAULT_FOCUS_SEARCH_KEY.to_string(),
            toggle_sidebar_key: DEFAULT_TOGGLE_SIDEBAR_KEY.to_string(),
            // No extra key to begin with: the arrows and Tab already walk.
            select_next_key: String::new(),
            select_previous_key: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapData {
    pub items: Vec<LaunchItem>,
    pub groups: Vec<Group>,
    pub settings: Settings,
    pub config_directory: ConfigDirectoryInfo,
    /// A non-fatal problem from startup for the UI to surface, such as the global
    /// hotkey being unavailable. The app runs; the user just needs to know.
    pub startup_warning: Option<String>,
    /// Imported items that run a command or ask for elevation and have not been
    /// launched once yet; the UI confirms before the first launch of each.
    pub untrusted_item_ids: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateItemPayload {
    pub kind: LaunchItemKind,
    pub target: String,
    pub name: Option<String>,
    pub command: Option<String>,
    pub note: Option<String>,
    pub alias: Option<String>,
    #[serde(default)]
    pub steps: Vec<LaunchStep>,
    #[serde(default)]
    pub tags: Vec<String>,
    pub fixed_args: Option<String>,
    pub runtime_args: Option<String>,
    pub working_dir: Option<String>,
    pub keep_open: Option<bool>,
    pub run_as_admin: Option<bool>,
    pub prompt_for_args: Option<bool>,
    pub group_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateItemPayload {
    pub id: String,
    pub name: Option<String>,
    pub target: Option<String>,
    pub command: Option<String>,
    pub note: Option<Option<String>>,
    pub alias: Option<Option<String>>,
    pub steps: Option<Vec<LaunchStep>>,
    pub tags: Option<Vec<String>>,
    pub fixed_args: Option<Option<String>>,
    pub runtime_args: Option<Option<String>>,
    pub working_dir: Option<Option<String>>,
    pub keep_open: Option<bool>,
    pub run_as_admin: Option<bool>,
    pub prompt_for_args: Option<bool>,
    pub group_id: Option<Option<String>>,
    pub custom_icon_path: Option<String>,
    pub clear_custom_icon: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct DiscoveryScanOptions {
    pub start_menu: bool,
    pub desktop: bool,
    pub registry: bool,
}

impl Default for DiscoveryScanOptions {
    fn default() -> Self {
        Self {
            start_menu: true,
            desktop: true,
            registry: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveryCandidate {
    pub id: String,
    pub name: String,
    pub kind: LaunchItemKind,
    pub target: String,
    pub source: String,
    pub confidence: String,
    pub already_exists: bool,
}

/// One change applied to many items in a single write. The group is only
/// touched when `move_to_group` says so, which keeps "ungroup them" and
/// "leave the group alone" from being the same value.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BulkUpdatePayload {
    pub item_ids: Vec<String>,
    #[serde(default)]
    pub move_to_group: bool,
    #[serde(default)]
    pub group_id: Option<String>,
    #[serde(default)]
    pub favorite: Option<bool>,
    #[serde(default)]
    pub delete: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveryCandidateImport {
    pub name: String,
    pub kind: LaunchItemKind,
    pub target: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedItems {
    pub items: Vec<LaunchItem>,
    pub groups: Vec<Group>,
    /// Items that arrived with an imported config and have not been launched
    /// once yet. A config is a file somebody else can hand over, so anything in
    /// it that runs a command or asks for elevation is confirmed before its
    /// first launch rather than trusted on sight.
    #[serde(default)]
    pub untrusted_item_ids: Vec<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_scale_inside_the_range_is_left_alone() {
        assert_eq!(normalized_ui_scale(1.15), 1.15);
    }

    #[test]
    fn a_scale_outside_the_range_is_pulled_back_in() {
        assert_eq!(normalized_ui_scale(0.1), MIN_UI_SCALE);
        assert_eq!(normalized_ui_scale(4.0), MAX_UI_SCALE);
    }

    #[test]
    fn a_scale_that_is_not_a_number_falls_back_to_the_designed_size() {
        assert_eq!(normalized_ui_scale(f64::NAN), 1.0);
        assert_eq!(normalized_ui_scale(f64::INFINITY), 1.0);
        assert_eq!(normalized_ui_scale(f64::NEG_INFINITY), 1.0);
    }

    #[test]
    fn settings_written_before_the_scale_existed_load_at_the_designed_size() {
        // `#[serde(default)]` on the struct is what makes an older settings.json
        // load at all; this pins the value it lands on.
        let settings: Settings =
            serde_json::from_str(r#"{"hotkey":"Alt+Space","windowWidth":760}"#).unwrap();
        assert_eq!(settings.ui_scale, 1.0);
        assert_eq!(settings.accent, "amber");
        assert_eq!(settings.density, "comfortable");
    }

    #[test]
    fn an_unknown_accent_or_density_falls_back_to_the_default() {
        assert_eq!(normalized_accent("Blue"), "blue");
        assert_eq!(normalized_accent("chartreuse"), "amber");
        assert_eq!(normalized_density("Compact"), "compact");
        assert_eq!(normalized_density(""), "comfortable");
    }

    #[test]
    fn tags_are_trimmed_and_kept_once_per_spelling() {
        assert_eq!(
            normalized_tags(vec![
                " recon ".to_string(),
                "".to_string(),
                "Recon".to_string(),
                "proxy".to_string(),
            ]),
            ["recon", "proxy"]
        );
        assert!(normalized_tags(Vec::new()).is_empty());
    }

    #[test]
    fn a_known_theme_is_kept_and_anything_else_falls_back() {
        assert_eq!(normalized_theme("Swiss"), "swiss");
        assert_eq!(normalized_theme(" fluent "), "fluent");
        assert_eq!(normalized_theme("LIGHT"), "light");
        assert_eq!(normalized_theme("instrument"), "instrument");
        // An older config has no theme at all, and a hand edit can name one
        // that does not exist; neither may leave the window unstyled.
        assert_eq!(normalized_theme(""), DEFAULT_THEME);
        assert_eq!(normalized_theme("neon"), DEFAULT_THEME);
    }

    #[test]
    fn a_select_key_may_be_bare_when_it_cannot_be_typed() {
        assert_eq!(normalized_select_key("ArrowDown"), "ArrowDown");
        assert_eq!(normalized_select_key(" pagedown "), "pagedown");
        assert_eq!(normalized_select_key("F5"), "F5");
        assert_eq!(normalized_select_key("Tab"), "Tab");
    }

    #[test]
    fn a_select_key_that_can_be_typed_still_needs_ctrl_or_alt() {
        assert_eq!(normalized_select_key("j"), "");
        assert_eq!(normalized_select_key("Shift+J"), "");
        assert_eq!(normalized_select_key("Space"), "");
        assert_eq!(normalized_select_key("Ctrl+J"), "Ctrl+J");
        assert_eq!(normalized_select_key("alt+ k "), "Alt+k");
    }

    #[test]
    fn no_key_at_all_is_no_key() {
        // The setting is an extra binding, so empty is a value rather than a
        // missing one.
        assert_eq!(normalized_select_key(""), "");
        assert_eq!(normalized_select_key("   "), "");
    }

    #[test]
    fn a_select_key_the_launcher_already_owns_is_refused() {
        for value in [
            "Enter",
            "Ctrl+Enter",
            "Escape",
            "ArrowLeft",
            "ArrowRight",
            "ContextMenu",
            "Backspace",
            "Delete",
            "Home",
            "End",
            "Ctrl",
            "Ctrl+Banana+J",
        ] {
            assert_eq!(normalized_select_key(value), "", "{value}");
        }
    }

    #[test]
    fn a_select_key_is_written_in_one_fixed_order() {
        assert_eq!(normalized_select_key("Shift+Ctrl+K"), "Ctrl+Shift+K");
        assert_eq!(normalized_select_key("Ctrl+Shift+K"), "Ctrl+Shift+K");
    }

    #[test]
    fn a_modifier_and_a_key_is_a_shortcut() {
        assert_eq!(normalized_shortcut("Ctrl+O", "Ctrl+S"), "Ctrl+O");
        assert_eq!(normalized_shortcut("Alt+ Space ", "Ctrl+S"), "Alt+Space");
        assert_eq!(
            normalized_shortcut("Shift+Ctrl+K", "Ctrl+S"),
            "Shift+Ctrl+K"
        );
    }

    #[test]
    fn a_bare_key_is_not_a_shortcut() {
        // It would eat every "s" typed into the search field, and Shift alone is
        // still just typing.
        for value in ["s", "Shift+S", "Ctrl", "Ctrl+Shift", ""] {
            assert_eq!(normalized_shortcut(value, "Ctrl+S"), "Ctrl+S");
        }
    }

    #[test]
    fn a_shortcut_with_an_unknown_part_is_not_one() {
        assert_eq!(normalized_shortcut("Ctrl+Banana+S", "Ctrl+O"), "Ctrl+O");
    }
}
