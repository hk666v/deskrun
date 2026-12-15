//! The platform tools DeskRun can open without the user adding anything.
//!
//! They are deliberately not items: nothing is stored, nothing is counted,
//! nothing can be edited or deleted. The ids are part of the contract with the
//! frontend, which localises the names; the English `name` is the fallback for a
//! tool the frontend does not know yet.

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuiltinTool {
    pub id: &'static str,
    pub name: &'static str,
    /// The command line the shell runs. Windows resolves its tools from
    /// System32; Linux tools are listed only when their program exists in PATH.
    pub command: &'static str,
    /// Leaves the console open, for the tools whose whole point is their output.
    pub keep_open: bool,
    /// Raises the UAC prompt. Windows hides half of these behind a console that
    /// can look but not change anything.
    pub run_as_admin: bool,
}

#[cfg(windows)]
mod platform_tools {
    use super::BuiltinTool;

    const fn command(id: &'static str, name: &'static str, line: &'static str) -> BuiltinTool {
        BuiltinTool {
            id,
            name,
            command: line,
            keep_open: false,
            run_as_admin: false,
        }
    }

    const fn console(id: &'static str, name: &'static str, line: &'static str) -> BuiltinTool {
        BuiltinTool {
            id,
            name,
            command: line,
            keep_open: true,
            run_as_admin: false,
        }
    }

    const fn elevated(id: &'static str, name: &'static str, line: &'static str) -> BuiltinTool {
        BuiltinTool {
            id,
            name,
            command: line,
            keep_open: false,
            run_as_admin: true,
        }
    }

    /// In the order they are drawn. Nothing destructive is here: a launcher that
    /// can log off, shut down or empty the recycle bin from a mis-click is not a
    /// tool, it is a trap.
    pub const TOOLS: &[BuiltinTool] = &[
        command("taskmgr", "Task Manager", "taskmgr"),
        command("settings", "Windows Settings", "start \"\" ms-settings:"),
        command("control", "Control Panel", "control"),
        command("cmd", "Command Prompt", "cmd"),
        command("powershell", "PowerShell", "powershell"),
        elevated("regedit", "Registry Editor", "regedit"),
        elevated("devmgmt", "Device Manager", "mmc devmgmt.msc"),
        elevated("diskmgmt", "Disk Management", "mmc diskmgmt.msc"),
        elevated("services", "Services", "mmc services.msc"),
        elevated("taskschd", "Task Scheduler", "mmc taskschd.msc"),
        elevated("eventvwr", "Event Viewer", "mmc eventvwr.msc"),
        elevated("compmgmt", "Computer Management", "mmc compmgmt.msc"),
        command("resmon", "Resource Monitor", "resmon"),
        command("msinfo32", "System Information", "msinfo32"),
        command("cleanmgr", "Disk Cleanup", "cleanmgr"),
        command("appwiz", "Programs and Features", "control appwiz.cpl"),
        command("ncpa", "Network Connections", "control ncpa.cpl"),
        command("powercfg", "Power Options", "control powercfg.cpl"),
        command(
            "envvars",
            "Environment Variables",
            "rundll32 sysdm.cpl,EditEnvironmentVariables",
        ),
        console("ipconfig", "IP Configuration", "ipconfig /all"),
        command("notepad", "Notepad", "notepad"),
        command("calc", "Calculator", "calc"),
        command("mspaint", "Paint", "mspaint"),
        command("snippingtool", "Snipping Tool", "snippingtool"),
        command("startup", "Startup Folder", "explorer shell:startup"),
        command(
            "lock",
            "Lock Workstation",
            "rundll32 user32.dll,LockWorkStation",
        ),
    ];

    pub fn available_tools() -> Vec<BuiltinTool> {
        TOOLS.to_vec()
    }
}

#[cfg(target_os = "linux")]
mod platform_tools {
    use std::{env, path::Path};

    use crate::platform::is_executable_file;

    use super::BuiltinTool;

    fn in_path(program: &str) -> bool {
        if program.contains('/') {
            return is_executable_file(Path::new(program));
        }
        env::var_os("PATH")
            .map(|paths| {
                env::split_paths(&paths)
                    .any(|directory| is_executable_file(&directory.join(program)))
            })
            .unwrap_or(false)
    }

    fn tool(
        id: &'static str,
        name: &'static str,
        command: &'static str,
        keep_open: bool,
    ) -> BuiltinTool {
        BuiltinTool {
            id,
            name,
            command,
            keep_open,
            run_as_admin: false,
        }
    }

    pub(super) fn build_tools(exists: &impl Fn(&str) -> bool) -> Vec<BuiltinTool> {
        let mut tools = Vec::new();

        const TERMINALS: &[&str] = &[
            "xdg-terminal-exec",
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
        ];
        if let Some(program) = TERMINALS.iter().copied().find(|program| exists(program)) {
            tools.push(tool("terminal", "Terminal", program, false));
        }

        if exists("xdg-open") {
            tools.push(tool("files", "Files", "xdg-open \"$HOME\"", false));
        }

        const SETTINGS: &[&str] = &[
            "gnome-control-center",
            "systemsettings",
            "mate-control-center",
            "xfce4-settings-manager",
            "cinnamon-settings",
        ];
        if let Some(program) = SETTINGS.iter().copied().find(|program| exists(program)) {
            tools.push(tool("systemSettings", "Settings", program, false));
        }

        const MONITORS: &[(&str, &str, bool)] = &[
            ("gnome-system-monitor", "gnome-system-monitor", false),
            ("plasma-systemmonitor", "plasma-systemmonitor", false),
            ("xfce4-taskmanager", "xfce4-taskmanager", false),
            ("mate-system-monitor", "mate-system-monitor", false),
            ("htop", "htop", true),
            ("top", "top", true),
        ];
        if let Some(&(_, command, keep_open)) = MONITORS.iter().find(|(probe, _, _)| exists(probe))
        {
            tools.push(tool("monitor", "System Monitor", command, keep_open));
        }

        const LOCKS: &[(&str, &str)] = &[
            ("loginctl", "loginctl lock-session"),
            ("xdg-screensaver", "xdg-screensaver lock"),
            ("gnome-screensaver-command", "gnome-screensaver-command -l"),
        ];
        if let Some(&(_, command)) = LOCKS.iter().find(|(probe, _)| exists(probe)) {
            tools.push(tool("lockScreen", "Lock Screen", command, false));
        }

        tools
    }

    pub fn available_tools() -> Vec<BuiltinTool> {
        build_tools(&in_path)
    }
}

pub fn available_tools() -> Vec<BuiltinTool> {
    platform_tools::available_tools()
}

pub fn find(id: &str) -> Option<BuiltinTool> {
    available_tools().into_iter().find(|tool| tool.id == id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn every_tool_has_an_id_nothing_else_uses() {
        let mut seen = HashSet::new();
        for tool in available_tools() {
            assert!(seen.insert(tool.id), "duplicate tool id: {}", tool.id);
        }
    }

    #[test]
    fn every_tool_has_something_to_run() {
        for tool in available_tools() {
            assert!(!tool.id.trim().is_empty());
            assert!(!tool.name.trim().is_empty());
            assert_eq!(tool.command.trim(), tool.command, "{}", tool.id);
            assert!(!tool.command.is_empty(), "{}", tool.id);
        }
    }

    #[test]
    fn a_console_tool_is_never_elevated() {
        // A console tool prints and waits, and an elevated console that the
        // user cannot close is exactly the kind of thing this list leaves out.
        for tool in available_tools() {
            assert!(!(tool.keep_open && tool.run_as_admin), "{}", tool.id);
        }
    }

    #[test]
    fn lookup_answers_only_for_tools_that_exist() {
        #[cfg(windows)]
        assert_eq!(find("taskmgr").map(|tool| tool.command), Some("taskmgr"));
        assert!(find("shutdown").is_none());
        assert!(find("").is_none());
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn linux_tools_depend_on_which_programs_exist() {
        let exists = |program: &str| {
            matches!(
                program,
                "xdg-terminal-exec" | "xdg-open" | "gnome-control-center" | "top" | "loginctl"
            )
        };
        let tools = platform_tools::build_tools(&exists);
        let ids: Vec<&str> = tools.iter().map(|tool| tool.id).collect();
        assert_eq!(
            ids,
            vec![
                "terminal",
                "files",
                "systemSettings",
                "monitor",
                "lockScreen"
            ]
        );
        assert_eq!(
            tools
                .iter()
                .find(|tool| tool.id == "files")
                .map(|tool| tool.command),
            Some("xdg-open \"$HOME\"")
        );
        assert_eq!(
            tools
                .iter()
                .find(|tool| tool.id == "monitor")
                .map(|tool| (tool.command, tool.keep_open)),
            Some(("top", true))
        );
        assert_eq!(
            tools
                .iter()
                .find(|tool| tool.id == "lockScreen")
                .map(|tool| tool.command),
            Some("loginctl lock-session")
        );

        let minimal = |program: &str| matches!(program, "xdg-open" | "top");
        let minimal_ids: Vec<&str> = platform_tools::build_tools(&minimal)
            .iter()
            .map(|tool| tool.id)
            .collect();
        assert_eq!(minimal_ids, vec!["files", "monitor"]);

        assert!(platform_tools::build_tools(&|_| false).is_empty());
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn linux_does_not_expose_windows_tools() {
        assert!(find("taskmgr").is_none());
        assert!(find("devmgmt").is_none());
    }

    #[cfg(target_os = "linux")]
    #[test]
    #[ignore = "inspects the host PATH for available built-in tools"]
    fn host_builtin_tools_smoke() {
        let tools = available_tools();
        eprintln!(
            "host built-in tools: {}",
            tools
                .iter()
                .map(|tool| format!("{}={}", tool.id, tool.command))
                .collect::<Vec<_>>()
                .join(", ")
        );
        assert!(
            !tools.is_empty(),
            "expected at least one Linux built-in tool"
        );
    }
}
