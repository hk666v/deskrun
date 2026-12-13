use std::{path::Path, process::Command};

use anyhow::{anyhow, Result};
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;

use crate::builtin_tools::BuiltinTool;
use crate::models::{LaunchItem, LaunchItemKind, StepKind};

/// Whether an item's target is no longer on disk.
///
/// Only the kinds that name a path can answer this. A URL or a command has
/// nothing to check and is never reported as gone: when one of those fails to
/// launch, that is a real failure rather than an invitation to delete the item.
pub fn target_is_gone(kind: &LaunchItemKind, target: &str) -> bool {
    let trimmed = target.trim();
    if trimmed.is_empty() {
        return true;
    }

    match kind {
        LaunchItemKind::Exe | LaunchItemKind::Link | LaunchItemKind::Folder => {
            !Path::new(trimmed).exists()
        }
        LaunchItemKind::Url | LaunchItemKind::Command => false,
        // A scenario has no single target to check; when a step is missing the
        // launch error names it, which is the useful answer here.
        LaunchItemKind::Scenario => false,
    }
}

/// Launches an item. `answer` is what the prompt collected when the item asks
/// for one: it fills `{q}` in a template, or becomes the runtime arguments when
/// there is no placeholder to fill.
pub fn launch(
    app: &AppHandle,
    item: &LaunchItem,
    force_admin: bool,
    answer: Option<&str>,
) -> Result<()> {
    let elevate = force_admin || item.run_as_admin;
    let answer = answer.unwrap_or("");

    match item.kind {
        LaunchItemKind::Exe => {
            if elevate {
                elevate_target(&item.target, None, item.working_dir.as_deref())
            } else {
                launch_executable(&item.target)
            }
        }
        // Elevating a browser is meaningless, so `run_as_admin` is ignored here.
        LaunchItemKind::Url => {
            let target = fill_template(&item.target, answer, Template::Url)?;
            shell_open(app, &target)
        }
        LaunchItemKind::Link | LaunchItemKind::Folder => {
            if elevate {
                elevate_target(&item.target, None, item.working_dir.as_deref())
            } else {
                shell_open(app, &item.target)
            }
        }
        LaunchItemKind::Command => {
            let command = item.command.as_deref().unwrap_or(&item.target);
            let templated =
                has_placeholder(command) || item.fixed_args.as_deref().is_some_and(has_placeholder);

            let command = fill_template(command, answer, Template::Raw)?;
            let fixed_args = match item.fixed_args.as_deref() {
                Some(args) => Some(fill_template(args, answer, Template::Raw)?),
                None => None,
            };
            // With a template the answer has already gone into it, so the
            // stored runtime arguments still apply; without one the answer is
            // the runtime arguments for this launch.
            let runtime_args = if templated || answer.is_empty() {
                item.runtime_args.as_deref()
            } else {
                Some(answer)
            };

            launch_command(
                &command,
                fixed_args.as_deref(),
                runtime_args,
                item.working_dir.as_deref(),
                item.keep_open,
                elevate,
            )
        }
        LaunchItemKind::Scenario => launch_scenario(app, item, elevate, answer),
    }
}

/// Opens one of the built-in tools. They are not items: nothing is stored, so
/// there is no working directory, no template to fill and no elevation beyond
/// what the tool itself asks for.
pub fn launch_builtin(tool: &BuiltinTool) -> Result<()> {
    launch_command(
        tool.command,
        None,
        None,
        None,
        tool.keep_open,
        tool.run_as_admin,
    )
}

/// Whether a target asks for a value before it can be launched.
pub fn has_placeholder(target: &str) -> bool {
    target.contains("{q}") || target.contains("{query}")
}

/// How a template's value is written into the target.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Template {
    /// Percent-encoded, because it is going into a URL.
    Url,
    /// Written as typed, because a command line is the user's own.
    Raw,
}

/// Replaces `{q}` and `{query}` in a target. A placeholder left unfilled is an
/// error rather than a launch: opening `https://x/?q={q}` would look like it
/// worked.
fn fill_template(target: &str, answer: &str, template: Template) -> Result<String> {
    if !has_placeholder(target) {
        return Ok(target.to_string());
    }

    if answer.is_empty() {
        return Err(anyhow!("this item needs a value for {{q}}"));
    }

    let value = match template {
        Template::Url => percent_encode(answer),
        Template::Raw => answer.to_string(),
    };

    Ok(target.replace("{query}", &value).replace("{q}", &value))
}

/// Percent-encodes everything outside the unreserved set, so a value with a
/// space, an `&` or a `?` cannot break the URL it is dropped into.
fn percent_encode(value: &str) -> String {
    let mut encoded = String::with_capacity(value.len());
    for byte in value.as_bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                encoded.push(*byte as char)
            }
            _ => encoded.push_str(&format!("%{byte:02X}")),
        }
    }

    encoded
}

/// Runs every step in order and stops at the first failure, naming the step so
/// the error says which one did not open. Launching asynchronously means a
/// failed step cannot be undone; stopping is the honest thing to do.
fn launch_scenario(app: &AppHandle, item: &LaunchItem, elevate: bool, answer: &str) -> Result<()> {
    if item.steps.is_empty() {
        return Err(anyhow!("scenario has no steps"));
    }

    for (index, step) in item.steps.iter().enumerate() {
        let template = match step.kind {
            StepKind::Url => Template::Url,
            _ => Template::Raw,
        };
        let target = fill_template(&step.target, answer, template)
            .map_err(|error| anyhow!("scenario step {} failed: {error}", index + 1))?;

        let result = match step.kind {
            StepKind::Exe => {
                if elevate {
                    elevate_target(&target, None, item.working_dir.as_deref())
                } else {
                    launch_executable(&target)
                }
            }
            StepKind::Url => shell_open(app, &target),
            StepKind::Link | StepKind::Folder => {
                if elevate {
                    elevate_target(&target, None, item.working_dir.as_deref())
                } else {
                    shell_open(app, &target)
                }
            }
            StepKind::Command => launch_command(
                &target,
                None,
                None,
                item.working_dir.as_deref(),
                item.keep_open,
                elevate,
            ),
        };

        result.map_err(|error| anyhow!("scenario step {} failed: {error}", index + 1))?;
    }

    Ok(())
}

fn launch_executable(target: &str) -> Result<()> {
    let trimmed = target.trim();
    let path = Path::new(trimmed);
    // A bare name is resolved against PATH and the process's current
    // directory, which is not where the user pointed: the item said `git`
    // and whichever git the launcher happened to find is what ran.
    if !path.is_absolute() {
        return Err(anyhow!("executable path must be absolute: {trimmed}"));
    }
    if !path.exists() {
        return Err(anyhow!("executable not found: {trimmed}"));
    }

    Command::new(path)
        .spawn()
        .map(|_| ())
        .map_err(|error| anyhow!("failed to launch executable {trimmed}: {error}"))
}

/// Hands the target to the shell directly instead of routing it through
/// `cmd /C start`. The cmd detour re-parsed the target as a command line, so a
/// `&` in a URL split it — `?q=a&b=c` opened the wrong page — and made any
/// stored target an arbitrary-command-execution vector.
fn shell_open(app: &AppHandle, target: &str) -> Result<()> {
    let trimmed = target.trim();
    if trimmed.is_empty() {
        return Err(anyhow!("target is empty"));
    }

    let is_executable = Path::new(trimmed)
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("exe"));
    if is_executable {
        return launch_executable(trimmed);
    }

    let is_url = is_probable_url(trimmed);
    if !is_url && !Path::new(trimmed).exists() {
        return Err(anyhow!("target not found: {trimmed}"));
    }

    let opened = if is_url {
        app.opener().open_url(trimmed, None::<&str>)
    } else {
        app.opener().open_path(trimmed, None::<&str>)
    };

    opened.map_err(|error| anyhow!("failed to open {trimmed}: {error}"))
}

fn launch_command(
    command: &str,
    fixed_args: Option<&str>,
    runtime_args: Option<&str>,
    working_dir: Option<&str>,
    keep_open: bool,
    elevate: bool,
) -> Result<()> {
    let final_command = compose_command(command, fixed_args, runtime_args)?;
    if final_command.is_empty() {
        return Err(anyhow!("command cannot be empty"));
    }

    let switch = if keep_open { "/K" } else { "/C" };
    let line = format!("{switch} {final_command}");

    if elevate {
        // Elevation is only available through the shell, which also means cmd
        // receives the line verbatim rather than through std's quoting.
        return elevate_target("cmd.exe", Some(&line), working_dir);
    }

    let mut process = Command::new("cmd.exe");
    append_command_line(&mut process, &line);

    if let Some(directory) = working_dir.filter(|value| !value.trim().is_empty()) {
        process.current_dir(directory);
    }

    process
        .spawn()
        .map(|_| ())
        .map_err(|error| anyhow!("failed to launch command {final_command}: {error}"))
}

/// Launches through the shell's `runas` verb, which is what raises the UAC
/// prompt. There is no other way to elevate a process that already exists.
fn elevate_target(target: &str, params: Option<&str>, working_dir: Option<&str>) -> Result<()> {
    use windows::core::{HSTRING, PCWSTR};
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    let operation = HSTRING::from("runas");
    let file = HSTRING::from(target);
    let parameters = params.map(HSTRING::from);
    let directory = working_dir
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(HSTRING::from);

    let result = unsafe {
        ShellExecuteW(
            None,
            PCWSTR(operation.as_ptr()),
            PCWSTR(file.as_ptr()),
            parameters
                .as_ref()
                .map_or(PCWSTR::null(), |value| PCWSTR(value.as_ptr())),
            directory
                .as_ref()
                .map_or(PCWSTR::null(), |value| PCWSTR(value.as_ptr())),
            SW_SHOWNORMAL,
        )
    };

    // Values up to and including 32 are error codes, not a real instance handle.
    let code = result.0 as isize;
    if code <= 32 {
        return Err(anyhow!("{}", describe_shell_error(code, target)));
    }

    Ok(())
}

/// `ShellExecuteW` reports failure as a small integer rather than setting a last
/// error, so the useful ones have to be translated by hand.
fn describe_shell_error(code: isize, target: &str) -> String {
    let reason = match code {
        2 => "the file was not found",
        3 => "the path was not found",
        5 => "elevation was declined, or permission was refused",
        26 => "the file could not be shared",
        27 | 31 => "no program is associated with this file type",
        32 => "a required library is missing",
        _ => "the shell refused to start it",
    };
    format!("could not run {target} as administrator: {reason}")
}

/// `cmd.exe` parses its command line with its own rules, not the
/// `CommandLineToArgvW` ones std applies when it quotes an argument for you.
/// Passing the line through verbatim is what cmd actually expects; going through
/// `args()` mangled anything containing quotes or a trailing backslash.
fn append_command_line(process: &mut Command, line: &str) {
    use std::os::windows::process::CommandExt;
    process.raw_arg(line);
}

fn compose_command(
    command: &str,
    fixed_args: Option<&str>,
    runtime_args: Option<&str>,
) -> Result<String> {
    let trimmed_command = command.trim();
    if trimmed_command.is_empty() {
        return Err(anyhow!("command cannot be empty"));
    }

    let mut segments = vec![trimmed_command.to_string()];

    if let Some(fixed_args) = fixed_args.map(str::trim).filter(|value| !value.is_empty()) {
        segments.push(fixed_args.to_string());
    }

    if let Some(runtime_args) = runtime_args
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        segments.push(runtime_args.to_string());
    }

    Ok(segments.join(" "))
}

fn is_probable_url(target: &str) -> bool {
    let value = target.trim().to_ascii_lowercase();
    value.starts_with("http://")
        || value.starts_with("https://")
        || value.starts_with("mailto:")
        || value.starts_with("tel:")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compose_command_joins_the_parts_it_is_given() {
        assert_eq!(
            compose_command(
                "httpx",
                Some("-silent -threads 50"),
                Some("-u https://a.test")
            )
            .unwrap(),
            "httpx -silent -threads 50 -u https://a.test"
        );
    }

    #[test]
    fn compose_command_skips_blank_optional_parts() {
        assert_eq!(
            compose_command(" nuclei ", Some("   "), None).unwrap(),
            "nuclei"
        );
    }

    #[test]
    fn compose_command_rejects_an_empty_command() {
        assert!(compose_command("   ", None, None).is_err());
    }

    /// Targets used to be handed to `cmd /C start`, which re-parsed them as a
    /// command line: a `&` in a query string split the URL and truncated the
    /// link. Nothing in this layer may reshape the text it was given.
    #[test]
    fn compose_command_preserves_shell_metacharacters() {
        let composed =
            compose_command("curl", None, Some("-u \"https://a.test/?q=1&b=2\"")).unwrap();
        assert!(composed.contains("?q=1&b=2"));
    }

    #[test]
    fn a_template_is_filled_and_refused_when_it_is_left_empty() {
        assert_eq!(
            fill_template("https://x.test/?q={q}", "a b&c", Template::Url).unwrap(),
            "https://x.test/?q=a%20b%26c"
        );
        assert_eq!(
            fill_template("nuclei -u {query}", "example.com", Template::Raw).unwrap(),
            "nuclei -u example.com"
        );
        assert!(fill_template("https://x.test/?q={q}", "", Template::Url).is_err());
        // A target with no placeholder is handed back untouched, empty answer
        // and all.
        assert_eq!(
            fill_template("https://x.test/", "", Template::Url).unwrap(),
            "https://x.test/"
        );
    }

    #[test]
    fn a_percent_encoded_value_cannot_break_the_url() {
        assert_eq!(percent_encode("a b&c=d?e"), "a%20b%26c%3Dd%3Fe");
        assert_eq!(percent_encode("safe-_.~"), "safe-_.~");
    }

    #[test]
    fn is_probable_url_recognises_schemes_case_insensitively() {
        assert!(is_probable_url("HTTPS://Example.test"));
        assert!(is_probable_url(" mailto:someone@example.test "));
        assert!(is_probable_url("tel:+123456"));
    }

    #[test]
    fn is_probable_url_rejects_windows_paths() {
        assert!(!is_probable_url("C:\\Program Files\\app.exe"));
        assert!(!is_probable_url("https:/missing-a-slash"));
    }

    #[test]
    fn shell_error_codes_become_readable_messages() {
        // 5 is what the user gets for declining the UAC prompt, which is the one
        // they will actually see.
        let message = describe_shell_error(5, "C:\\Tools\\sniffer.exe");
        assert!(message.contains("declined"));
        assert!(message.contains("sniffer.exe"));

        assert!(describe_shell_error(2, "x.exe").contains("not found"));
        assert!(describe_shell_error(99, "x.exe").contains("refused"));
    }

    #[test]
    fn a_path_that_is_no_longer_there_is_gone() {
        assert!(target_is_gone(
            &LaunchItemKind::Exe,
            "C:\\this\\was\\uninstalled\\app.exe"
        ));
        assert!(target_is_gone(&LaunchItemKind::Link, "   "));
        assert!(!target_is_gone(
            &LaunchItemKind::Folder,
            env!("CARGO_MANIFEST_DIR")
        ));
    }

    #[test]
    fn a_url_or_a_command_is_never_reported_as_gone() {
        // Their targets are not paths, so there is nothing to check — and a
        // failure to launch one must not look like a missing file.
        assert!(!target_is_gone(
            &LaunchItemKind::Url,
            "https://example.test/moved"
        ));
        assert!(!target_is_gone(
            &LaunchItemKind::Command,
            "not-on-path-at-all --flag"
        ));
    }
}
