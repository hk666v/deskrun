use std::{
    env,
    io::ErrorKind,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::Command,
};

use anyhow::{anyhow, Result};

pub fn is_executable_file(path: &Path) -> bool {
    if path
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("desktop"))
    {
        return false;
    }

    path.metadata()
        .map(|metadata| metadata.is_file() && metadata.permissions().mode() & 0o111 != 0)
        .unwrap_or(false)
}

pub fn launch_command_line(
    final_command: &str,
    working_dir: Option<&str>,
    keep_open: bool,
    elevate: bool,
) -> Result<()> {
    if final_command.is_empty() {
        return Err(anyhow!("command cannot be empty"));
    }
    if keep_open && elevate {
        return Err(anyhow!(
            "keeping a terminal open for an elevated command is not supported on Linux yet"
        ));
    }

    let shell = user_shell();
    let working_dir = working_dir.map(str::trim).filter(|value| !value.is_empty());

    if keep_open {
        let argv = vec![
            shell.to_string_lossy().to_string(),
            "-lc".to_string(),
            keep_open_script(final_command),
        ];
        return launch_argv_in_terminal(&argv, working_dir.map(Path::new));
    }

    let mut process = if elevate {
        let mut command = Command::new("pkexec");
        command.arg(&shell).arg("-lc").arg(final_command);
        command
    } else {
        let mut command = Command::new(&shell);
        command.arg("-lc").arg(final_command);
        command
    };

    if let Some(directory) = working_dir {
        process.current_dir(directory);
    }

    process
        .spawn()
        .map(|_| ())
        .map_err(|error| anyhow!("failed to launch command {final_command}: {error}"))
}

/// Launches an argv (already split into program and arguments) in a terminal.
/// Prefers the XDG default-terminal helper and falls back to common terminal
/// emulators with their individual command-separator syntax.
pub fn launch_argv_in_terminal(argv: &[String], working_dir: Option<&Path>) -> Result<()> {
    if argv.is_empty() {
        return Err(anyhow!("command cannot be empty"));
    }
    if let Some(directory) = working_dir {
        if !directory.is_dir() {
            return Err(anyhow!(
                "working directory does not exist: {}",
                directory.display()
            ));
        }
    }

    let mut xdg = Command::new("xdg-terminal-exec");
    if let Some(directory) = working_dir {
        xdg.arg("--dir").arg(directory);
    }
    xdg.arg("--").args(argv);
    match xdg.spawn() {
        Ok(_) => return Ok(()),
        Err(error) if error.kind() == ErrorKind::NotFound => {}
        Err(error) => return Err(anyhow!("failed to open terminal: {error}")),
    }

    let mut errors = Vec::new();
    for program in terminal_candidates() {
        let mut command = terminal_command(&program, argv, working_dir);
        if let Some(directory) = working_dir {
            command.current_dir(directory);
        }
        match command.spawn() {
            Ok(_) => return Ok(()),
            Err(error) if error.kind() == ErrorKind::NotFound => continue,
            Err(error) => errors.push(format!("{program}: {error}")),
        }
    }

    if errors.is_empty() {
        Err(anyhow!(
            "no terminal emulator found; install xdg-terminal-exec or set $TERMINAL"
        ))
    } else {
        Err(anyhow!("failed to open terminal ({})", errors.join("; ")))
    }
}

fn terminal_candidates() -> Vec<String> {
    let mut candidates = Vec::new();
    if let Ok(term) = env::var("TERMINAL") {
        let trimmed = term.trim();
        if !trimmed.is_empty() {
            candidates.push(trimmed.to_string());
        }
    }

    for name in [
        "ptyxis",
        "gnome-terminal",
        "kgx",
        "konsole",
        "kitty",
        "alacritty",
        "wezterm",
        "foot",
        "xfce4-terminal",
        "xterm",
    ] {
        if !candidates.iter().any(|candidate| candidate == name) {
            candidates.push(name.to_string());
        }
    }
    candidates
}

fn terminal_command(program: &str, argv: &[String], working_dir: Option<&Path>) -> Command {
    let name = Path::new(program)
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or(program);
    let mut command = Command::new(program);

    match name {
        "ptyxis" => {
            if let Some(directory) = working_dir {
                command.arg("--working-directory").arg(directory);
            }
            command.arg("--").args(argv);
        }
        "gnome-terminal" | "kgx" => {
            if let Some(directory) = working_dir {
                command.arg("--working-directory").arg(directory);
            }
            command.arg("--").args(argv);
        }
        "konsole" => {
            if let Some(directory) = working_dir {
                command.arg("--workdir").arg(directory);
            }
            command.arg("-e").args(argv);
        }
        "kitty" => {
            if let Some(directory) = working_dir {
                command.arg("--directory").arg(directory);
            }
            command.args(argv);
        }
        "alacritty" => {
            if let Some(directory) = working_dir {
                command.arg("--working-directory").arg(directory);
            }
            command.arg("-e").args(argv);
        }
        "wezterm" => {
            command.arg("start");
            if let Some(directory) = working_dir {
                command.arg("--cwd").arg(directory);
            }
            command.arg("--").args(argv);
        }
        "foot" => {
            if let Some(directory) = working_dir {
                command.arg(format!("--working-directory={}", directory.display()));
            }
            command.args(argv);
        }
        "xfce4-terminal" => {
            if let Some(directory) = working_dir {
                command.arg(format!("--working-directory={}", directory.display()));
            }
            command.arg("-x").args(argv);
        }
        _ => {
            command.arg("-e").args(argv);
        }
    }

    command
}

pub fn elevate_target(target: &str, params: Option<&str>, working_dir: Option<&str>) -> Result<()> {
    if params.is_some() {
        return Err(anyhow!(
            "elevating a raw command line is handled by the shell launcher"
        ));
    }

    let trimmed = target.trim();
    let path = Path::new(trimmed);
    if !is_executable_file(path) {
        return Err(anyhow!(
            "only executable files can be elevated on Linux: {trimmed}"
        ));
    }

    let mut process = Command::new("pkexec");
    process.arg(path);
    if let Some(directory) = working_dir.map(str::trim).filter(|value| !value.is_empty()) {
        process.current_dir(directory);
    }

    process
        .spawn()
        .map(|_| ())
        .map_err(|error| anyhow!("could not run {trimmed} as administrator: {error}"))
}

fn user_shell() -> PathBuf {
    env::var_os("SHELL")
        .map(PathBuf::from)
        .filter(|path| !path.as_os_str().is_empty() && path.exists())
        .unwrap_or_else(|| PathBuf::from("/bin/sh"))
}

fn keep_open_script(final_command: &str) -> String {
    format!("{final_command}\nexec \"${{SHELL:-/bin/sh}}\" -l")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn scratch_dir(label: &str) -> PathBuf {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|elapsed| elapsed.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("deskrun-launcher-{label}-{unique}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn executable_files_are_detected_by_the_executable_bit() {
        let dir = scratch_dir("exec-bit");
        let runnable = dir.join("tool");
        let plain = dir.join("notes.txt");
        fs::write(&runnable, b"#!/bin/sh\n").unwrap();
        fs::write(&plain, b"hello").unwrap();
        fs::set_permissions(&runnable, fs::Permissions::from_mode(0o755)).unwrap();
        fs::set_permissions(&plain, fs::Permissions::from_mode(0o644)).unwrap();

        assert!(is_executable_file(&runnable));
        assert!(!is_executable_file(&plain));
        assert!(!is_executable_file(&dir));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn desktop_files_are_not_treated_as_executables() {
        let dir = scratch_dir("desktop");
        let entry = dir.join("app.desktop");
        fs::write(&entry, b"[Desktop Entry]\nType=Application\n").unwrap();
        fs::set_permissions(&entry, fs::Permissions::from_mode(0o755)).unwrap();

        assert!(!is_executable_file(&entry));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn keep_open_script_runs_the_command_then_starts_a_shell() {
        let script = keep_open_script("echo hi");
        assert!(script.starts_with("echo hi\n"));
        assert!(script.contains("exec \"${SHELL:-/bin/sh}\" -l"));
    }

    fn arg_strings(command: &Command) -> Vec<String> {
        command
            .get_args()
            .map(|arg| arg.to_string_lossy().to_string())
            .collect()
    }

    #[test]
    fn terminal_adapters_use_the_right_command_separator() {
        let argv = vec!["vim".to_string(), "notes.txt".to_string()];
        let cwd = Path::new("/tmp/work");

        let ptyxis = terminal_command("ptyxis", &argv, Some(cwd));
        assert_eq!(
            arg_strings(&ptyxis),
            vec!["--working-directory", "/tmp/work", "--", "vim", "notes.txt"]
        );

        let konsole = terminal_command("konsole", &argv, Some(cwd));
        assert_eq!(
            arg_strings(&konsole),
            vec!["--workdir", "/tmp/work", "-e", "vim", "notes.txt"]
        );

        let xterm = terminal_command("xterm", &argv, None);
        assert_eq!(arg_strings(&xterm), vec!["-e", "vim", "notes.txt"]);
    }
}
