use std::{
    env, fs,
    path::{Path, PathBuf},
};

use anyhow::{anyhow, Result};

use crate::models::LaunchItem;

use super::desktop_entry;

/// Preferred sizes when walking an icon theme. Larger PNGs look better on
/// HiDPI displays; `scalable` is the SVG fallback.
const SIZE_DIRS: [&str; 13] = [
    "128x128@2x",
    "128x128",
    "256x256",
    "64x64@2x",
    "64x64",
    "48x48@2x",
    "48x48",
    "32x32@2x",
    "32x32",
    "24x24",
    "16x16",
    "512x512",
    "scalable",
];

const SUPPORTED_EXTENSIONS: [&str; 7] = ["png", "svg", "jpg", "jpeg", "webp", "ico", "bmp"];

/// Automatic executable icon extraction on Linux uses `.desktop` `Icon=` keys
/// via `resolve_item_icon_source`; the Win32-style path stays unsupported.
pub fn save_file_icon(_source: &Path, _output_path: &Path) -> Result<()> {
    Err(anyhow!(
        "automatic icon extraction requires a desktop entry on Linux"
    ))
}

/// Resolve the source image for an item on Linux. When an item has no
/// desktop-derived icon, `Some(Ok(None))` keeps the generic layer from calling
/// the unsupported Win32 extractor.
pub fn resolve_item_icon_source(item: &LaunchItem) -> Option<Result<Option<PathBuf>>> {
    let path = Path::new(item.target.trim());
    if desktop_entry::is_desktop_entry_path(path) {
        return Some(icon_source_for_desktop(path));
    }
    Some(Ok(None))
}

pub fn icon_source_for_desktop(path: &Path) -> Result<Option<PathBuf>> {
    let entry = desktop_entry::load_entry(path)?;
    let Some(icon) = entry
        .icon()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    else {
        return Ok(None);
    };

    let search = IconSearchPaths::from_environment();
    let current_desktop = env::var("XDG_CURRENT_DESKTOP").unwrap_or_default();
    Ok(find_icon_file(icon, &search, &current_desktop))
}

#[derive(Debug, Default)]
struct IconSearchPaths {
    icons: Vec<PathBuf>,
    pixmaps: Vec<PathBuf>,
    config_home: Option<PathBuf>,
}

impl IconSearchPaths {
    fn from_environment() -> Self {
        let home = env::var_os("HOME").map(PathBuf::from);
        let data_home = env::var_os("XDG_DATA_HOME")
            .filter(|value| !value.is_empty())
            .map(PathBuf::from)
            .or_else(|| home.as_ref().map(|home| home.join(".local/share")));
        let data_dirs = env::var("XDG_DATA_DIRS")
            .ok()
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| "/usr/local/share:/usr/share".to_string());
        let config_home = env::var_os("XDG_CONFIG_HOME")
            .filter(|value| !value.is_empty())
            .map(PathBuf::from)
            .or_else(|| home.as_ref().map(|home| home.join(".config")));

        let mut icons = Vec::new();
        let mut pixmaps = Vec::new();
        if let Some(data_home) = &data_home {
            icons.push(data_home.join("icons"));
            pixmaps.push(data_home.join("pixmaps"));
            icons.push(data_home.join("pixmaps"));
        }
        if let Some(home) = &home {
            icons.push(home.join(".icons"));
        }
        for data_dir in data_dirs.split(':').filter(|value| !value.is_empty()) {
            let data_dir = PathBuf::from(data_dir);
            icons.push(data_dir.join("icons"));
            pixmaps.push(data_dir.join("pixmaps"));
        }
        pixmaps.push(PathBuf::from("/usr/share/pixmaps"));

        Self {
            icons: dedupe(icons),
            pixmaps: dedupe(pixmaps),
            config_home,
        }
    }
}

fn dedupe(paths: Vec<PathBuf>) -> Vec<PathBuf> {
    let mut seen = std::collections::HashSet::new();
    let mut unique = Vec::new();
    for path in paths {
        let key = fs::canonicalize(&path).unwrap_or_else(|_| path.clone());
        if seen.insert(key) {
            unique.push(path);
        }
    }
    unique
}

fn find_icon_file(icon: &str, search: &IconSearchPaths, current_desktop: &str) -> Option<PathBuf> {
    let icon = icon.trim();
    if icon.is_empty() {
        return None;
    }

    let direct = Path::new(icon);
    if direct.is_absolute() {
        return (direct.is_file() && is_supported_image(direct)).then(|| direct.to_path_buf());
    }

    for directory in &search.pixmaps {
        if let Some(path) = icon_file_candidates(directory, icon) {
            return Some(path);
        }
    }

    let preferred = preferred_themes(search.config_home.as_deref(), current_desktop);
    for icons_root in &search.icons {
        if !icons_root.is_dir() {
            continue;
        }

        let mut tried = Vec::new();
        for theme in &preferred {
            let theme_dir = icons_root.join(theme);
            if !theme_dir.is_dir() {
                continue;
            }
            tried.push(theme_dir.clone());
            if let Some(path) = find_in_theme(&theme_dir, icon) {
                return Some(path);
            }
        }

        let mut fallback_themes: Vec<PathBuf> = fs::read_dir(icons_root)
            .ok()?
            .filter_map(std::result::Result::ok)
            .map(|entry| entry.path())
            .filter(|path| path.is_dir() && path.join("index.theme").is_file())
            .filter(|path| !tried.contains(path))
            .collect();
        fallback_themes.sort();

        for theme_dir in fallback_themes {
            if let Some(path) = find_in_theme(&theme_dir, icon) {
                return Some(path);
            }
        }
    }

    None
}

fn preferred_themes(config_home: Option<&Path>, current_desktop: &str) -> Vec<String> {
    let mut themes: Vec<String> = Vec::new();

    if let Some(config_home) = config_home {
        for version in ["gtk-4.0", "gtk-3.0"] {
            let settings = config_home.join(version).join("settings.ini");
            if let Ok(contents) = fs::read_to_string(settings) {
                for line in contents.lines() {
                    let line = line.trim();
                    if let Some(value) = line.strip_prefix("gtk-icon-theme-name=") {
                        let value = value.trim().trim_matches('"');
                        if !value.is_empty() {
                            themes.push(value.to_string());
                        }
                    }
                }
            }
        }
    }

    let desktop = current_desktop.to_ascii_lowercase();
    if desktop.contains("ubuntu") || desktop.contains("gnome") {
        themes.push("Yaru".to_string());
        themes.push("Adwaita".to_string());
    }
    if desktop.contains("kde") {
        themes.push("breeze".to_string());
        themes.push("breeze-dark".to_string());
    }
    themes.push("hicolor".to_string());

    let mut seen = std::collections::HashSet::new();
    themes
        .into_iter()
        .filter(|theme| seen.insert(theme.clone()))
        .collect()
}

fn find_in_theme(theme_dir: &Path, icon: &str) -> Option<PathBuf> {
    // Prefer the apps category at the most suitable size.
    for size in SIZE_DIRS {
        let size_dir = theme_dir.join(size);
        if !size_dir.is_dir() {
            continue;
        }
        if let Some(path) = icon_file_candidates(&size_dir.join("apps"), icon) {
            return Some(path);
        }
        if let Some(path) = icon_file_candidates(&size_dir, icon) {
            return Some(path);
        }
    }

    // Some icons live under other categories (places, devices, mimetypes...).
    for size in SIZE_DIRS {
        let size_dir = theme_dir.join(size);
        let Ok(entries) = fs::read_dir(&size_dir) else {
            continue;
        };
        let mut categories: Vec<PathBuf> = entries
            .filter_map(std::result::Result::ok)
            .map(|entry| entry.path())
            .filter(|path| path.is_dir())
            .filter(|path| path.file_name().and_then(|name| name.to_str()) != Some("apps"))
            .collect();
        categories.sort();
        for category in categories {
            if let Some(path) = icon_file_candidates(&category, icon) {
                return Some(path);
            }
        }
    }

    None
}

fn icon_file_candidates(directory: &Path, icon: &str) -> Option<PathBuf> {
    if !directory.is_dir() {
        return None;
    }

    let direct = directory.join(icon);
    if direct.is_file() && is_supported_image(&direct) {
        return Some(direct);
    }

    for extension in ["png", "svg"] {
        if icon
            .to_ascii_lowercase()
            .ends_with(&format!(".{extension}"))
        {
            continue;
        }
        let candidate = directory.join(format!("{icon}.{extension}"));
        if candidate.is_file() {
            return Some(candidate);
        }
    }

    None
}

fn is_supported_image(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| extension.to_ascii_lowercase())
        .is_some_and(|extension| SUPPORTED_EXTENSIONS.contains(&extension.as_str()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn scratch_dir(label: &str) -> PathBuf {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|elapsed| elapsed.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("deskrun-icons-linux-{label}-{unique}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn touch(path: &Path) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(path, b"image bytes").unwrap();
    }

    #[test]
    fn finds_icon_in_preferred_theme_and_falls_back_to_pixmaps() {
        let dir = scratch_dir("themes");
        let icons_root = dir.join("icons");
        let pixmaps_root = dir.join("pixmaps");

        let yaru_icon = icons_root.join("Yaru/256x256/apps/org.example.App.png");
        touch(&yaru_icon);
        let search = IconSearchPaths {
            icons: vec![icons_root.clone()],
            pixmaps: vec![pixmaps_root.clone()],
            config_home: None,
        };

        assert_eq!(
            find_icon_file("org.example.App", &search, "ubuntu:GNOME"),
            Some(yaru_icon)
        );

        let pixmap_icon = pixmaps_root.join("legacy.png");
        touch(&pixmap_icon);
        assert_eq!(
            find_icon_file("legacy", &search, "ubuntu:GNOME"),
            Some(pixmap_icon)
        );
        assert_eq!(find_icon_file("not-there", &search, "ubuntu:GNOME"), None);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn prefers_png_then_svg_and_scans_custom_themes() {
        let dir = scratch_dir("custom");
        let icons_root = dir.join("icons");
        let svg_icon = icons_root.join("CustomTheme/scalable/apps/custom-tool.svg");
        touch(&svg_icon);
        touch(&icons_root.join("CustomTheme/index.theme"));
        let search = IconSearchPaths {
            icons: vec![icons_root],
            pixmaps: Vec::new(),
            config_home: None,
        };

        assert_eq!(
            find_icon_file("custom-tool", &search, "GNOME"),
            Some(svg_icon)
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn absolute_icon_paths_are_used_directly_when_supported() {
        let dir = scratch_dir("absolute");
        let icon = dir.join("app.svg");
        touch(&icon);
        let search = IconSearchPaths::default();

        assert_eq!(
            find_icon_file(&icon.to_string_lossy(), &search, "GNOME"),
            Some(icon)
        );
        assert_eq!(
            find_icon_file(&dir.join("missing.png").to_string_lossy(), &search, "GNOME"),
            None
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn desktop_entry_icon_source_uses_its_icon_key() {
        let dir = scratch_dir("desktop-source");
        let icon = dir.join("app.png");
        touch(&icon);
        let desktop = dir.join("app.desktop");
        fs::write(
            &desktop,
            format!(
                "[Desktop Entry]\nType=Application\nName=App\nExec=true\nIcon={}\n",
                icon.display()
            ),
        )
        .unwrap();

        assert_eq!(icon_source_for_desktop(&desktop).unwrap(), Some(icon));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    #[ignore = "inspects the host's installed icon themes"]
    fn host_icon_smoke() {
        let mut found = Vec::new();
        for candidate in [
            "/usr/share/applications/org.gnome.Ptyxis.desktop",
            "/usr/share/applications/firefox.desktop",
            "/usr/share/applications/google-chrome.desktop",
        ] {
            let path = Path::new(candidate);
            if path.is_file() {
                if let Some(icon) = icon_source_for_desktop(path).unwrap() {
                    eprintln!("{candidate} -> {}", icon.display());
                    found.push(icon);
                }
            }
        }
        assert!(!found.is_empty(), "expected at least one host desktop icon");
    }
}
