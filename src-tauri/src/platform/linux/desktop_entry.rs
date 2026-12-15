//! XDG Desktop Entry decoding, visibility policy, Exec expansion, and launch.
//!
//! `freedesktop-desktop-entry` decodes the key-file format and locale maps. Its
//! `parse_exec` helper is not used: it omits `--icon` for `%i` and drops `%%`
//! as an unknown field code. The Exec expansion below follows the freedesktop
//! Desktop Entry specification and is covered by its own tests.

use std::{
    env,
    path::{Path, PathBuf},
    process::Command,
};

use anyhow::{anyhow, Context, Result};
use freedesktop_desktop_entry::{get_languages_from_env, DesktopEntry};

/// True when the path names a desktop entry by extension.
pub fn is_desktop_entry_path(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("desktop"))
}

/// Decode one desktop entry with an explicit locale list.
pub fn load_entry_with_locales(path: &Path, locales: &[String]) -> Result<DesktopEntry> {
    DesktopEntry::from_path(path.to_path_buf(), Some(locales))
        .with_context(|| format!("failed to read desktop entry {}", path.display()))
}

/// Decode one desktop entry using the user's locale environment.
pub fn load_entry(path: &Path) -> Result<DesktopEntry> {
    let locales = get_languages_from_env();
    load_entry_with_locales(path, &locales)
}

/// The name shown in the launcher and discovery list. Falls back to the file
/// stem for entries without a usable `Name` key.
pub fn display_name(entry: &DesktopEntry, path: &Path, locales: &[String]) -> String {
    if let Some(name) = entry.name(locales) {
        let trimmed = name.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }

    path.file_stem()
        .or_else(|| path.file_name())
        .map(|value| value.to_string_lossy().trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "Untitled".to_string())
}

/// Whether an entry is a launchable `Type=Application` entry.
pub fn is_application(entry: &DesktopEntry) -> bool {
    if entry.type_() != Some("Application") {
        return false;
    }
    if entry.hidden() {
        return false;
    }
    entry.dbus_activatable()
        || entry
            .exec()
            .map(str::trim)
            .is_some_and(|value| !value.is_empty())
}

/// Whether an application should appear in the discovery list for the current
/// desktop. `NoDisplay` entries stay launchable by path but are hidden here.
pub fn is_discoverable(entry: &DesktopEntry, current_desktop: &str) -> bool {
    if !is_application(entry) || entry.no_display() {
        return false;
    }
    if !desktop_allows_display(entry, current_desktop) {
        return false;
    }
    try_exec_satisfied(entry)
}

/// Evaluate `OnlyShowIn` / `NotShowIn` case-insensitively. `XDG_CURRENT_DESKTOP`
/// is a colon-separated list; desktop names in the entry are semicolon-separated.
pub fn desktop_allows_display(entry: &DesktopEntry, current_desktop: &str) -> bool {
    let current: Vec<String> = current_desktop
        .split(':')
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_ascii_lowercase)
        .collect();

    if let Some(only) = entry.only_show_in() {
        let only: Vec<String> = only
            .iter()
            .map(|value| value.trim().to_ascii_lowercase())
            .filter(|value| !value.is_empty())
            .collect();
        if !only.is_empty() && !only.iter().any(|name| current.contains(name)) {
            return false;
        }
    }

    if let Some(not) = entry.not_show_in() {
        if not
            .iter()
            .map(|value| value.trim().to_ascii_lowercase())
            .any(|name| !name.is_empty() && current.contains(&name))
        {
            return false;
        }
    }

    true
}

/// Whether the `TryExec` executable, when present, can be resolved.
pub fn try_exec_satisfied(entry: &DesktopEntry) -> bool {
    match entry
        .try_exec()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        Some(program) => try_exec_available(program),
        None => true,
    }
}

pub fn try_exec_available(program: &str) -> bool {
    let trimmed = program.trim();
    if trimmed.is_empty() {
        return true;
    }

    let path = Path::new(trimmed);
    if path.is_absolute() || trimmed.contains('/') {
        return crate::platform::is_executable_file(path);
    }

    env::var_os("PATH")
        .map(|paths| {
            env::split_paths(&paths)
                .any(|directory| crate::platform::is_executable_file(&directory.join(trimmed)))
        })
        .unwrap_or(false)
}

/// Launch a `.desktop` file as an application.
pub fn launch_file(path: &Path) -> Result<()> {
    let locales = get_languages_from_env();
    let entry = load_entry_with_locales(path, &locales)?;

    if entry.type_() != Some("Application") {
        return Err(anyhow!(
            "{} is not an Application desktop entry",
            path.display()
        ));
    }
    if entry.hidden() {
        return Err(anyhow!(
            "{} is marked Hidden and cannot be launched",
            path.display()
        ));
    }
    if !try_exec_satisfied(&entry) {
        let required = entry.try_exec().unwrap_or("").trim();
        return Err(anyhow!(
            "{} requires {}, which is not installed",
            path.display(),
            required
        ));
    }
    let has_exec = entry
        .exec()
        .map(str::trim)
        .is_some_and(|value| !value.is_empty());
    if !entry.dbus_activatable() && !has_exec {
        return Err(anyhow!(
            "{} has no Exec command and is not D-Bus activatable",
            path.display()
        ));
    }

    if entry.dbus_activatable() && try_gio_launch(path)? {
        return Ok(());
    }

    let argv = expand_exec(&entry, &locales, &[])?;
    let working_dir = entry
        .path()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(resolve_working_dir);

    if entry.terminal() {
        return crate::platform::launcher::launch_argv_in_terminal(&argv, working_dir.as_deref());
    }

    if let Some(directory) = &working_dir {
        if !directory.is_dir() {
            return Err(anyhow!(
                "working directory does not exist: {}",
                directory.display()
            ));
        }
    }

    let mut command = Command::new(&argv[0]);
    command.args(&argv[1..]);
    if let Some(directory) = working_dir {
        command.current_dir(directory);
    }
    command
        .spawn()
        .map(|_| ())
        .map_err(|error| anyhow!("failed to launch {}: {error}", argv[0]))
}

/// Prefer D-Bus activation through `gio launch`. Returns `false` when `gio` is
/// unavailable or fails, so the caller can fall back to the parsed Exec line.
fn try_gio_launch(path: &Path) -> Result<bool> {
    match Command::new("gio").arg("launch").arg(path).status() {
        Ok(status) if status.success() => Ok(true),
        Ok(_) => Ok(false),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(anyhow!("failed to run gio launch: {error}")),
    }
}

/// Expand the `Exec` key into argv according to the Desktop Entry spec.
///
/// `uris` are substituted for `%f`, `%F`, `%u`, and `%U`; the launcher passes
/// an empty list. Supported field codes: `%f %F %u %U %i %c %k %%`; deprecated
/// `%d %D %n %N %v %m` expand to nothing. Field codes inside quoted arguments
/// are left literal, as the spec leaves their expansion undefined.
pub fn expand_exec(
    entry: &DesktopEntry,
    locales: &[String],
    uris: &[String],
) -> Result<Vec<String>> {
    let exec = entry
        .exec()
        .ok_or_else(|| anyhow!("desktop entry has no Exec field"))?;

    let tokens = split_exec(exec)?;
    let mut argv = Vec::new();
    for token in tokens {
        argv.extend(expand_token(&token, entry, locales, uris));
    }

    if argv.is_empty() {
        return Err(anyhow!("desktop entry Exec expands to an empty command"));
    }

    Ok(argv)
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ExecToken {
    value: String,
    quoted: bool,
}

fn split_exec(exec: &str) -> Result<Vec<ExecToken>> {
    let mut tokens = Vec::new();
    let mut current = String::new();
    let mut in_arg = false;
    let mut quoted = false;
    let mut chars = exec.chars();

    while let Some(character) = chars.next() {
        match character {
            '"' => {
                in_arg = true;
                quoted = true;
                loop {
                    match chars
                        .next()
                        .ok_or_else(|| anyhow!("unmatched quote in Exec field"))?
                    {
                        '"' => break,
                        '\\' => {
                            let escaped = chars.next().ok_or_else(|| {
                                anyhow!("unterminated escape in quoted Exec argument")
                            })?;
                            match escaped {
                                '"' | '`' | '$' | '\\' => current.push(escaped),
                                other => {
                                    current.push('\\');
                                    current.push(other);
                                }
                            }
                        }
                        other => current.push(other),
                    }
                }
            }
            '\\' => {
                in_arg = true;
                // Outside quotes the spec leaves escaping undefined; follow
                // GLib/KDE and treat the backslash as escaping the next char.
                match chars.next() {
                    Some(escaped) => current.push(escaped),
                    None => current.push('\\'),
                }
            }
            character if character.is_ascii_whitespace() => {
                if in_arg {
                    tokens.push(ExecToken {
                        value: std::mem::take(&mut current),
                        quoted,
                    });
                    in_arg = false;
                    quoted = false;
                }
            }
            other => {
                in_arg = true;
                current.push(other);
            }
        }
    }

    if in_arg {
        tokens.push(ExecToken {
            value: current,
            quoted,
        });
    }

    Ok(tokens)
}

fn expand_token(
    token: &ExecToken,
    entry: &DesktopEntry,
    locales: &[String],
    uris: &[String],
) -> Vec<String> {
    if token.quoted {
        return vec![token.value.clone()];
    }

    if let Some(code) = standalone_field_code(&token.value) {
        return expand_standalone_field_code(code, entry, locales, uris)
            .unwrap_or_else(|| vec![token.value.clone()]);
    }

    let expanded = expand_embedded_field_codes(&token.value, entry, locales, uris);
    if expanded.is_empty() {
        Vec::new()
    } else {
        vec![expanded]
    }
}

fn standalone_field_code(value: &str) -> Option<char> {
    let rest = value.strip_prefix('%')?;
    let mut chars = rest.chars();
    let code = chars.next()?;
    if chars.next().is_none() {
        Some(code)
    } else {
        None
    }
}

/// `None` means "unknown field code, leave the original token alone".
fn expand_standalone_field_code(
    code: char,
    entry: &DesktopEntry,
    locales: &[String],
    uris: &[String],
) -> Option<Vec<String>> {
    match code {
        '%' => Some(vec!["%".to_string()]),
        'f' | 'u' => Some(uris.first().cloned().into_iter().collect()),
        'F' | 'U' => Some(uris.to_vec()),
        'i' => Some(match icon_value(entry) {
            Some(icon) => vec!["--icon".to_string(), icon.to_string()],
            None => Vec::new(),
        }),
        'c' => Some(localized_name(entry, locales).into_iter().collect()),
        'k' => Some(vec![entry.path.to_string_lossy().to_string()]),
        'd' | 'D' | 'n' | 'N' | 'v' | 'm' => Some(Vec::new()),
        _ => None,
    }
}

fn expand_embedded_field_codes(
    value: &str,
    entry: &DesktopEntry,
    locales: &[String],
    uris: &[String],
) -> String {
    let mut expanded = String::new();
    let mut chars = value.chars().peekable();

    while let Some(character) = chars.next() {
        if character != '%' {
            expanded.push(character);
            continue;
        }

        let Some(&code) = chars.peek() else {
            expanded.push('%');
            break;
        };
        chars.next();

        match code {
            '%' => expanded.push('%'),
            'f' | 'u' => {
                if let Some(uri) = uris.first() {
                    expanded.push_str(uri);
                }
            }
            'F' | 'U' => expanded.push_str(&uris.join(" ")),
            'i' => {
                if let Some(icon) = icon_value(entry) {
                    expanded.push_str(icon);
                }
            }
            'c' => {
                if let Some(name) = localized_name(entry, locales) {
                    expanded.push_str(&name);
                }
            }
            'k' => expanded.push_str(&entry.path.to_string_lossy()),
            'd' | 'D' | 'n' | 'N' | 'v' | 'm' => {}
            other => {
                expanded.push('%');
                expanded.push(other);
            }
        }
    }

    expanded
}

fn icon_value(entry: &DesktopEntry) -> Option<&str> {
    entry
        .icon()
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

fn localized_name(entry: &DesktopEntry, locales: &[String]) -> Option<String> {
    entry
        .name(locales)
        .map(|name| name.trim().to_string())
        .filter(|name| !name.is_empty())
}

fn resolve_working_dir(value: &str) -> PathBuf {
    if let Some(rest) = value.strip_prefix("~/") {
        if let Some(home) = env::var_os("HOME") {
            return PathBuf::from(home).join(rest);
        }
    }
    PathBuf::from(value)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        fs,
        time::{Duration, SystemTime, UNIX_EPOCH},
    };

    fn scratch_dir(label: &str) -> PathBuf {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|elapsed| elapsed.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("deskrun-desktop-{label}-{unique}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write_entry(dir: &Path, name: &str, body: &str) -> PathBuf {
        let path = dir.join(name);
        fs::write(&path, body).unwrap();
        path
    }

    fn parse_fixture(label: &str, body: &str) -> (PathBuf, DesktopEntry) {
        let dir = scratch_dir(label);
        let path = write_entry(&dir, "fixture.desktop", body);
        let locales = vec!["zh_CN".to_string()];
        let entry = load_entry_with_locales(&path, &locales).unwrap();
        (path, entry)
    }

    #[test]
    fn expands_uris_and_drops_empty_list_field_codes() {
        let (_dir, entry) = parse_fixture(
            "uris",
            "[Desktop Entry]\nType=Application\nName=Browser\nExec=browser --new-window %U\n",
        );
        let locales = vec!["zh_CN".to_string()];

        assert_eq!(
            expand_exec(&entry, &locales, &[]).unwrap(),
            vec!["browser", "--new-window"]
        );
        assert_eq!(
            expand_exec(
                &entry,
                &locales,
                &["https://a.test".into(), "https://b.test".into()]
            )
            .unwrap(),
            vec![
                "browser",
                "--new-window",
                "https://a.test",
                "https://b.test"
            ]
        );
    }

    #[test]
    fn expands_literal_percent_and_icon_name() {
        let (_dir, entry) = parse_fixture(
            "percent-icon",
            "[Desktop Entry]\nType=Application\nName=My App\nIcon=my-icon\nExec=myapp 100%% %i %c %k\n",
        );
        let locales = vec!["zh_CN".to_string()];
        let argv = expand_exec(&entry, &locales, &[]).unwrap();

        assert_eq!(
            argv,
            vec![
                "myapp".to_string(),
                "100%".to_string(),
                "--icon".to_string(),
                "my-icon".to_string(),
                "My App".to_string(),
                entry.path.to_string_lossy().to_string(),
            ]
        );
    }

    #[test]
    fn keeps_quoted_arguments_intact_and_does_not_expand_codes_inside_them() {
        let (_dir, entry) = parse_fixture(
            "quoted",
            "[Desktop Entry]\nType=Application\nName=Quoted\nExec=sh -c \"echo $HOME %u\" sh\n",
        );
        let locales = vec!["zh_CN".to_string()];
        let argv = expand_exec(&entry, &locales, &[]).unwrap();

        assert_eq!(argv[0], "sh");
        assert_eq!(argv[1], "-c");
        assert_eq!(argv[2], "echo $HOME %u");
        assert_eq!(argv[3], "sh");
    }

    #[test]
    fn split_exec_handles_escaped_quotes_inside_a_quoted_argument() {
        let tokens = split_exec("sh -c \"printf \\\"%s\\\" %u\" sh").unwrap();
        assert_eq!(tokens.len(), 4);
        assert_eq!(tokens[0].value, "sh");
        assert_eq!(tokens[1].value, "-c");
        assert_eq!(tokens[2].value, "printf \"%s\" %u");
        assert!(tokens[2].quoted);
        assert_eq!(tokens[3].value, "sh");
    }

    #[test]
    fn keeps_quoted_paths_with_spaces_as_one_argument() {
        let (_dir, entry) = parse_fixture(
            "spaces",
            "[Desktop Entry]\nType=Application\nName=Spaces\nExec=\"/opt/My App/app\" --flag=1 %u\n",
        );
        let locales = vec!["zh_CN".to_string()];
        let argv = expand_exec(&entry, &locales, &[]).unwrap();
        assert_eq!(argv, vec!["/opt/My App/app", "--flag=1"]);
    }

    #[test]
    fn embedded_field_codes_expand_without_creating_extra_args() {
        let (_dir, entry) = parse_fixture(
            "embedded",
            "[Desktop Entry]\nType=Application\nName=Embedded\nExec=app --file=%f %%done\n",
        );
        let locales = vec!["zh_CN".to_string()];

        assert_eq!(
            expand_exec(&entry, &locales, &["/tmp/a.txt".into()]).unwrap(),
            vec!["app", "--file=/tmp/a.txt", "%done"]
        );
        assert_eq!(
            expand_exec(&entry, &locales, &[]).unwrap(),
            vec!["app", "--file=", "%done"]
        );
    }

    #[test]
    fn deprecated_field_codes_are_ignored_and_unmatched_quotes_fail() {
        let (_dir, entry) = parse_fixture(
            "deprecated",
            "[Desktop Entry]\nType=Application\nName=Old\nExec=app %d %D %n %N %v %m\n",
        );
        let locales = vec!["zh_CN".to_string()];
        assert_eq!(expand_exec(&entry, &locales, &[]).unwrap(), vec!["app"]);

        let (_dir, broken) = parse_fixture(
            "unmatched",
            "[Desktop Entry]\nType=Application\nName=Broken\nExec=app \"unclosed\n",
        );
        assert!(expand_exec(&broken, &locales, &[]).is_err());
    }

    #[test]
    fn empty_exec_is_rejected() {
        let (_dir, entry) = parse_fixture(
            "empty-exec",
            "[Desktop Entry]\nType=Application\nName=Empty\nExec=   \n",
        );
        let locales = vec!["zh_CN".to_string()];
        assert!(expand_exec(&entry, &locales, &[]).is_err());
    }

    #[test]
    fn localized_name_is_used_for_display_and_name_field_code() {
        let dir = scratch_dir("locale");
        let path = write_entry(
            &dir,
            "localized.desktop",
            "[Desktop Entry]\nType=Application\nName=Notes\nName[zh_CN]=笔记\nExec=notes %c\n",
        );
        let locales = vec!["zh_CN".to_string()];
        let entry = load_entry_with_locales(&path, &locales).unwrap();

        assert_eq!(display_name(&entry, &path, &locales), "笔记");
        assert_eq!(
            expand_exec(&entry, &locales, &[]).unwrap(),
            vec!["notes", "笔记"]
        );
    }

    #[test]
    fn visibility_honours_nodisplay_and_desktop_filters() {
        let (_dir, entry) = parse_fixture(
            "visibility",
            "[Desktop Entry]\nType=Application\nName=Visible\nExec=true\nOnlyShowIn=GNOME;Unity;\n",
        );

        assert!(is_discoverable(&entry, "ubuntu:GNOME"));
        assert!(!is_discoverable(&entry, "KDE"));
        assert!(!is_discoverable(&entry, ""));

        let (_dir, hidden) = parse_fixture(
            "nodisplay",
            "[Desktop Entry]\nType=Application\nName=Hidden\nExec=true\nNoDisplay=true\n",
        );
        assert!(!is_discoverable(&hidden, "GNOME"));

        let (_dir, blocked) = parse_fixture(
            "notshow",
            "[Desktop Entry]\nType=Application\nName=Blocked\nExec=true\nNotShowIn=GNOME;\n",
        );
        assert!(!is_discoverable(&blocked, "GNOME"));
        assert!(is_discoverable(&blocked, "KDE"));
    }

    #[test]
    fn try_exec_missing_and_non_application_entries_are_excluded() {
        let (_dir, missing) = parse_fixture(
            "tryexec",
            "[Desktop Entry]\nType=Application\nName=Missing\nExec=true\nTryExec=deskrun-missing-binary-xyz\n",
        );
        assert!(!is_discoverable(&missing, "GNOME"));

        let (_dir, link) = parse_fixture(
            "link-type",
            "[Desktop Entry]\nType=Link\nName=Link\nURL=https://example.test\n",
        );
        assert!(!is_discoverable(&link, "GNOME"));
    }

    #[test]
    fn dbus_activatable_entries_can_be_discovered_without_exec() {
        let (_dir, entry) = parse_fixture(
            "dbus",
            "[Desktop Entry]\nType=Application\nName=D-Bus App\nDBusActivatable=true\n",
        );
        assert!(is_discoverable(&entry, "GNOME"));
    }

    #[test]
    fn launches_a_desktop_entry_through_its_expanded_exec_line() {
        let dir = scratch_dir("launch");
        let marker = dir.join("marker");
        let entry_path = write_entry(
            &dir,
            "launcher.desktop",
            &format!(
                "[Desktop Entry]\nType=Application\nName=Launcher\nExec=/bin/sh -c \"printf launched > {}\"\nTerminal=false\n",
                marker.display()
            ),
        );

        launch_file(&entry_path).unwrap();
        let mut launched = false;
        for _ in 0..50 {
            if fs::read_to_string(&marker).is_ok_and(|value| value == "launched") {
                launched = true;
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(launched, "the Exec line did not run");

        let _ = fs::remove_dir_all(&dir);
    }
}
