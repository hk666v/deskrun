//! XDG `.desktop` discovery for Linux.
//!
//! Applications are read from the XDG application roots in precedence order,
//! then Flatpak/Snap export directories. Desktop shortcuts are scanned from the
//! user's desktop directory. The same desktop ID found in a lower-priority root
//! is shadowed (including `Hidden=true` overrides) rather than duplicated.

use std::{
    collections::{HashMap, HashSet},
    env, fs,
    path::{Path, PathBuf},
};

use anyhow::Result;
use freedesktop_desktop_entry::get_languages_from_env;
use sha2::{Digest, Sha256};
use walkdir::WalkDir;

use crate::{
    models::{DiscoveryCandidate, DiscoveryScanOptions, LaunchItemKind},
    platform::linux::desktop_entry::{self, display_name},
    storage::item_target_key,
};

const MAX_APPLICATION_FILES: usize = 5_000;
const MAX_APPLICATION_DEPTH: usize = 6;
const MAX_DESKTOP_FILES: usize = 500;

#[derive(Debug, Default)]
struct ScanRoots {
    applications: Vec<PathBuf>,
    desktops: Vec<PathBuf>,
}

impl ScanRoots {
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

        let mut application_roots = Vec::new();
        if let Some(data_home) = data_home {
            application_roots.push(data_home.join("applications"));
        }
        for directory in data_dirs.split(':').filter(|value| !value.is_empty()) {
            application_roots.push(PathBuf::from(directory).join("applications"));
        }
        if let Some(home) = &home {
            application_roots.push(home.join(".local/share/flatpak/exports/share/applications"));
        }
        application_roots.push(PathBuf::from("/var/lib/flatpak/exports/share/applications"));
        application_roots.push(PathBuf::from("/var/lib/snapd/desktop/applications"));

        Self {
            applications: dedupe_directories(application_roots),
            desktops: desktop_directories(home.as_deref()),
        }
    }
}

pub fn scan(
    existing_targets: &HashSet<String>,
    options: &DiscoveryScanOptions,
) -> Result<Vec<DiscoveryCandidate>> {
    let roots = ScanRoots::from_environment();
    let locales = get_languages_from_env();
    let current_desktop = env::var("XDG_CURRENT_DESKTOP").unwrap_or_default();

    Ok(scan_with_roots(
        &roots,
        &locales,
        &current_desktop,
        existing_targets,
        options,
    ))
}

fn scan_with_roots(
    roots: &ScanRoots,
    locales: &[String],
    current_desktop: &str,
    existing_targets: &HashSet<String>,
    options: &DiscoveryScanOptions,
) -> Vec<DiscoveryCandidate> {
    let mut by_target: HashMap<String, DiscoveryCandidate> = HashMap::new();
    let mut seen_desktop_ids: HashSet<String> = HashSet::new();

    if options.start_menu {
        scan_application_roots(
            roots,
            locales,
            current_desktop,
            existing_targets,
            &mut seen_desktop_ids,
            &mut by_target,
        );
    }

    if options.desktop {
        scan_desktop_roots(
            roots,
            locales,
            current_desktop,
            existing_targets,
            &mut seen_desktop_ids,
            &mut by_target,
        );
    }

    let mut results: Vec<_> = by_target.into_values().collect();
    results.sort_by(|left, right| {
        left.already_exists
            .cmp(&right.already_exists)
            .then_with(|| source_rank(right).cmp(&source_rank(left)))
            .then_with(|| left.name.to_lowercase().cmp(&right.name.to_lowercase()))
            .then_with(|| left.target.cmp(&right.target))
    });
    results
}

fn scan_application_roots(
    roots: &ScanRoots,
    locales: &[String],
    current_desktop: &str,
    existing_targets: &HashSet<String>,
    seen_desktop_ids: &mut HashSet<String>,
    by_target: &mut HashMap<String, DiscoveryCandidate>,
) {
    for root in &roots.applications {
        if !root.is_dir() {
            continue;
        }

        for path in collect_desktop_files(root, MAX_APPLICATION_DEPTH, MAX_APPLICATION_FILES) {
            let Some(desktop_id) = relative_desktop_id(root, &path) else {
                continue;
            };
            if seen_desktop_ids.contains(&desktop_id) {
                continue;
            }

            let Ok(entry) = desktop_entry::load_entry_with_locales(&path, locales) else {
                continue;
            };
            // Mark the ID seen even when the entry is hidden or filtered out:
            // a user override in ~/.local/share/applications has to shadow the
            // system copy, including when it hides it with Hidden=true.
            seen_desktop_ids.insert(desktop_id);

            if !desktop_entry::is_discoverable(&entry, current_desktop) {
                continue;
            }

            add_candidate(
                by_target,
                &path,
                &entry,
                locales,
                "start_menu",
                existing_targets,
            );
        }
    }
}

fn scan_desktop_roots(
    roots: &ScanRoots,
    locales: &[String],
    current_desktop: &str,
    existing_targets: &HashSet<String>,
    seen_desktop_ids: &mut HashSet<String>,
    by_target: &mut HashMap<String, DiscoveryCandidate>,
) {
    for root in &roots.desktops {
        if !root.is_dir() {
            continue;
        }

        for path in collect_desktop_files(root, 1, MAX_DESKTOP_FILES) {
            let Some(desktop_id) = path
                .file_stem()
                .map(|value| value.to_string_lossy().to_string())
                .filter(|value| !value.is_empty())
            else {
                continue;
            };
            if seen_desktop_ids.contains(&desktop_id) {
                continue;
            }

            let Ok(entry) = desktop_entry::load_entry_with_locales(&path, locales) else {
                continue;
            };
            seen_desktop_ids.insert(desktop_id);

            if !desktop_entry::is_discoverable(&entry, current_desktop) {
                continue;
            }

            add_candidate(
                by_target,
                &path,
                &entry,
                locales,
                "desktop",
                existing_targets,
            );
        }
    }
}

fn add_candidate(
    by_target: &mut HashMap<String, DiscoveryCandidate>,
    path: &Path,
    entry: &freedesktop_desktop_entry::DesktopEntry,
    locales: &[String],
    source: &str,
    existing_targets: &HashSet<String>,
) {
    let target = path.to_string_lossy().to_string();
    let target_key = item_target_key(&target);
    if by_target.contains_key(&target_key) {
        return;
    }

    let name = display_name(entry, path, locales);
    let id = candidate_id(source, &target_key);
    by_target.insert(
        target_key.clone(),
        DiscoveryCandidate {
            id,
            name,
            kind: LaunchItemKind::Link,
            target,
            source: source.to_string(),
            confidence: "high".to_string(),
            already_exists: existing_targets.contains(&target_key),
        },
    );
}

fn collect_desktop_files(root: &Path, max_depth: usize, limit: usize) -> Vec<PathBuf> {
    let mut files: Vec<PathBuf> = WalkDir::new(root)
        .max_depth(max_depth)
        .follow_links(false)
        .into_iter()
        .filter_map(std::result::Result::ok)
        .filter(|entry| entry.file_type().is_file())
        .map(|entry| entry.into_path())
        .filter(|path| {
            path.extension()
                .and_then(|extension| extension.to_str())
                .is_some_and(|extension| extension.eq_ignore_ascii_case("desktop"))
        })
        .take(limit)
        .collect();
    files.sort();
    files
}

fn relative_desktop_id(root: &Path, path: &Path) -> Option<String> {
    let relative = path.strip_prefix(root).ok()?;
    let file_stem = relative.file_stem()?.to_string_lossy();
    if file_stem.trim().is_empty() {
        return None;
    }

    let mut parts: Vec<String> = Vec::new();
    if let Some(parent) = relative.parent() {
        for component in parent.components() {
            let value = component.as_os_str().to_string_lossy();
            if !value.is_empty() {
                parts.push(value.to_string());
            }
        }
    }
    parts.push(file_stem.to_string());
    Some(parts.join("-"))
}

fn desktop_directories(home: Option<&Path>) -> Vec<PathBuf> {
    let Some(home) = home else {
        return Vec::new();
    };

    let mut directories = Vec::new();
    let config_home = env::var_os("XDG_CONFIG_HOME")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join(".config"));

    if let Ok(contents) = fs::read_to_string(config_home.join("user-dirs.dirs")) {
        let home_text = home.to_string_lossy();
        for line in contents.lines() {
            let line = line.trim();
            let Some(value) = line.strip_prefix("XDG_DESKTOP_DIR=") else {
                continue;
            };
            let value = value.trim().trim_matches('"').replace("$HOME", &home_text);
            if !value.is_empty() {
                directories.push(PathBuf::from(value));
            }
        }
    }

    directories.push(home.join("Desktop"));
    dedupe_directories(directories)
        .into_iter()
        .filter(|directory| directory.is_dir())
        .collect()
}

fn dedupe_directories(directories: Vec<PathBuf>) -> Vec<PathBuf> {
    let mut seen = HashSet::new();
    let mut unique = Vec::new();
    for directory in directories {
        let key = fs::canonicalize(&directory).unwrap_or_else(|_| directory.clone());
        if seen.insert(key) {
            unique.push(directory);
        }
    }
    unique
}

fn source_rank(candidate: &DiscoveryCandidate) -> u8 {
    match candidate.source.as_str() {
        "start_menu" => 3,
        "desktop" => 2,
        _ => 0,
    }
}

fn candidate_id(source: &str, target_key: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(source.as_bytes());
    hasher.update(b":");
    hasher.update(target_key.as_bytes());
    format!("{:x}", hasher.finalize())[..16].to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_root(label: &str) -> PathBuf {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|elapsed| elapsed.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("deskrun-xdg-{label}-{unique}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write_entry(root: &Path, relative: &str, body: &str) -> PathBuf {
        let path = root.join(relative);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(&path, body).unwrap();
        path
    }

    fn locales() -> Vec<String> {
        vec!["zh_CN".to_string()]
    }

    fn options() -> DiscoveryScanOptions {
        DiscoveryScanOptions {
            start_menu: true,
            desktop: true,
            registry: false,
        }
    }

    #[test]
    fn discovers_visible_xdg_apps_and_applies_visibility_filters() {
        let root = temp_root("visible");
        let apps = root.join("applications");
        let desktop_dir = root.join("Desktop");

        write_entry(
            &apps,
            "gnome-app.desktop",
            "[Desktop Entry]\nType=Application\nName=GNOME App\nExec=true\nOnlyShowIn=GNOME;\n",
        );
        write_entry(
            &apps,
            "nested/dbus-app.desktop",
            "[Desktop Entry]\nType=Application\nName=D-Bus App\nDBusActivatable=true\n",
        );
        write_entry(
            &apps,
            "no-display.desktop",
            "[Desktop Entry]\nType=Application\nName=No Display\nExec=true\nNoDisplay=true\n",
        );
        write_entry(
            &apps,
            "hidden.desktop",
            "[Desktop Entry]\nType=Application\nName=Hidden\nExec=true\nHidden=true\n",
        );
        write_entry(
            &apps,
            "blocked.desktop",
            "[Desktop Entry]\nType=Application\nName=Blocked\nExec=true\nNotShowIn=GNOME;\n",
        );
        write_entry(
            &apps,
            "missing-tryexec.desktop",
            "[Desktop Entry]\nType=Application\nName=Missing TryExec\nExec=true\nTryExec=deskrun-missing-tryexec\n",
        );
        write_entry(
            &apps,
            "link.desktop",
            "[Desktop Entry]\nType=Link\nName=Link\nURL=https://example.test\n",
        );
        write_entry(
            &desktop_dir,
            "desktop-app.desktop",
            "[Desktop Entry]\nType=Application\nName=Desktop App\nExec=true\n",
        );

        let roots = ScanRoots {
            applications: vec![apps],
            desktops: vec![desktop_dir],
        };
        let existing = HashSet::new();
        let results = scan_with_roots(&roots, &locales(), "ubuntu:GNOME", &existing, &options());

        let names: Vec<&str> = results.iter().map(|item| item.name.as_str()).collect();
        assert_eq!(names, vec!["D-Bus App", "GNOME App", "Desktop App"]);
        assert!(results
            .iter()
            .all(|item| item.kind == LaunchItemKind::Link && item.confidence == "high"));
        assert!(results
            .iter()
            .any(|item| item.name == "Desktop App" && item.source == "desktop"));
        assert!(results
            .iter()
            .any(|item| item.name == "D-Bus App" && item.source == "start_menu"));
        assert!(results
            .iter()
            .any(|item| item.target.ends_with("nested/dbus-app.desktop")));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn higher_priority_root_shadows_lower_one_even_when_hidden() {
        let root = temp_root("shadow");
        let user_apps = root.join("user-applications");
        let system_apps = root.join("system-applications");

        write_entry(
            &system_apps,
            "same.desktop",
            "[Desktop Entry]\nType=Application\nName=System Copy\nExec=true\n",
        );
        let user_entry = write_entry(
            &user_apps,
            "same.desktop",
            "[Desktop Entry]\nType=Application\nName=User Copy\nExec=true\n",
        );

        let roots = ScanRoots {
            applications: vec![user_apps.clone(), system_apps.clone()],
            desktops: Vec::new(),
        };
        let results = scan_with_roots(&roots, &locales(), "GNOME", &HashSet::new(), &options());
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].name, "User Copy");
        assert_eq!(results[0].target, user_entry.to_string_lossy());

        write_entry(
            &user_apps,
            "same.desktop",
            "[Desktop Entry]\nType=Application\nName=User Hidden\nExec=true\nHidden=true\n",
        );
        let hidden_results =
            scan_with_roots(&roots, &locales(), "GNOME", &HashSet::new(), &options());
        assert!(
            hidden_results.is_empty(),
            "a hidden user override must not fall back to the system copy"
        );

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn uses_localized_names_and_flags_existing_targets() {
        let root = temp_root("localized");
        let apps = root.join("applications");
        let path = write_entry(
            &apps,
            "notes.desktop",
            "[Desktop Entry]\nType=Application\nName=Notes\nName[zh_CN]=笔记\nExec=true\n",
        );

        let roots = ScanRoots {
            applications: vec![apps],
            desktops: Vec::new(),
        };
        let mut existing = HashSet::new();
        existing.insert(item_target_key(&path.to_string_lossy()));

        let results = scan_with_roots(&roots, &locales(), "GNOME", &existing, &options());
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].name, "笔记");
        assert!(results[0].already_exists);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn desktop_scan_can_run_without_application_scan_and_skips_seen_ids() {
        let root = temp_root("desktop-only");
        let desktop_dir = root.join("Desktop");
        write_entry(
            &desktop_dir,
            "only-desktop.desktop",
            "[Desktop Entry]\nType=Application\nName=Only Desktop\nExec=true\n",
        );

        let roots = ScanRoots {
            applications: Vec::new(),
            desktops: vec![desktop_dir],
        };
        let desktop_only = scan_with_roots(
            &roots,
            &locales(),
            "GNOME",
            &HashSet::new(),
            &DiscoveryScanOptions {
                start_menu: false,
                desktop: true,
                registry: false,
            },
        );
        assert_eq!(desktop_only.len(), 1);
        assert_eq!(desktop_only[0].source, "desktop");
        assert_eq!(desktop_only[0].kind, LaunchItemKind::Link);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    #[ignore = "inspects the host's XDG application directories"]
    fn host_corpus_smoke() {
        let results = scan(
            &HashSet::new(),
            &DiscoveryScanOptions {
                start_menu: true,
                desktop: false,
                registry: false,
            },
        )
        .unwrap();
        eprintln!("host XDG scan found {} candidates", results.len());
        for candidate in results.iter().take(10) {
            eprintln!(
                "  {} -> {} ({})",
                candidate.name, candidate.target, candidate.source
            );
        }
        assert!(!results.is_empty());

        let host_locales = get_languages_from_env();
        let mut expanded = 0usize;
        let mut failures = Vec::new();
        for candidate in &results {
            let path = Path::new(&candidate.target);
            let Ok(entry) = desktop_entry::load_entry_with_locales(path, &host_locales) else {
                continue;
            };
            if entry.dbus_activatable() && entry.exec().is_none() {
                continue;
            }
            match desktop_entry::expand_exec(&entry, &host_locales, &[]) {
                Ok(argv) if !argv.is_empty() => expanded += 1,
                Ok(_) => failures.push(format!("{}: expanded to nothing", candidate.target)),
                Err(error) => failures.push(format!("{}: {error}", candidate.target)),
            }
        }
        eprintln!(
            "host Exec expansions succeeded: {expanded}, failed: {}",
            failures.len()
        );
        for failure in &failures {
            eprintln!("  {failure}");
        }
        assert!(
            failures.is_empty(),
            "some host desktop entries failed to expand"
        );
    }
}
