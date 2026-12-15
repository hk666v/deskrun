use std::process::Command;

use anyhow::{anyhow, Result};

pub fn launch_command_line(
    final_command: &str,
    working_dir: Option<&str>,
    keep_open: bool,
    elevate: bool,
) -> Result<()> {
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
pub fn elevate_target(target: &str, params: Option<&str>, working_dir: Option<&str>) -> Result<()> {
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

pub fn is_executable_file(path: &std::path::Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("exe"))
}

#[cfg(test)]
mod tests {
    use super::*;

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
    fn executable_files_are_recognised_by_the_exe_extension() {
        assert!(is_executable_file(std::path::Path::new(
            "C:\\Apps\\Foo.EXE"
        )));
        assert!(!is_executable_file(std::path::Path::new(
            "C:\\Apps\\Foo.lnk"
        )));
    }
}
