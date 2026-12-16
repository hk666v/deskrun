//! The platform tools DeskRun can open without the user adding anything.
//!
//! They are deliberately not items: nothing is stored, nothing is counted,
//! nothing can be edited or deleted. The ids are part of the contract with the
//! frontend, which localises the names; the English `name` is the fallback for a
//! tool the frontend does not know yet.
//!
//! A tool says *how* it is started, not only what it runs. A windowed program
//! is started directly, so no shell is involved and no console window is ever
//! opened for it: run through `cmd /C`, a tool such as the snipping tool left a
//! command window standing for as long as the tool was open.

use serde::ser::SerializeStruct;
use serde::{Serialize, Serializer};

/// How a tool is started.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ToolLaunch {
    /// A program and its arguments, started directly. Nothing is in between:
    /// no shell to wait for the program, and no console window of its own.
    Program {
        program: &'static str,
        args: &'static [&'static str],
    },
    /// A line for the platform's shell: a console tool whose window has to stay
    /// open, or syntax only a shell understands.
    Shell { line: &'static str },
    /// A URI handed to the shell.
    #[cfg_attr(not(windows), allow(dead_code))]
    Uri { uri: &'static str },
}

#[derive(Debug, Clone)]
pub struct BuiltinTool {
    pub id: &'static str,
    pub name: &'static str,
    pub launch: ToolLaunch,
    /// Leaves the console open. Only a shell tool can do that.
    pub keep_open: bool,
    /// Raises the UAC prompt. Windows hides half of these behind a console that
    /// can look but not change anything.
    pub run_as_admin: bool,
}

impl BuiltinTool {
    /// The line the interface shows under the tool's name.
    pub fn display_command(&self) -> String {
        match self.launch {
            ToolLaunch::Program { program, args } => {
                if args.is_empty() {
                    program.to_string()
                } else {
                    format!("{program} {}", args.join(" "))
                }
            }
            ToolLaunch::Shell { line } => line.to_string(),
            ToolLaunch::Uri { uri } => uri.to_string(),
        }
    }
}

/// The shape the frontend has always read: `command` is the line to show, and
/// how the tool is started stays on this side.
impl Serialize for BuiltinTool {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut tool = serializer.serialize_struct("BuiltinTool", 5)?;
        tool.serialize_field("id", self.id)?;
        tool.serialize_field("name", self.name)?;
        tool.serialize_field("command", &self.display_command())?;
        tool.serialize_field("keepOpen", &self.keep_open)?;
        tool.serialize_field("runAsAdmin", &self.run_as_admin)?;
        tool.end()
    }
}

#[cfg(windows)]
mod platform_tools {
    use super::{BuiltinTool, ToolLaunch};

    const fn tool(
        id: &'static str,
        name: &'static str,
        launch: ToolLaunch,
        keep_open: bool,
        run_as_admin: bool,
    ) -> BuiltinTool {
        BuiltinTool {
            id,
            name,
            launch,
            keep_open,
            run_as_admin,
        }
    }

    const fn program(id: &'static str, name: &'static str, program: &'static str) -> BuiltinTool {
        tool(
            id,
            name,
            ToolLaunch::Program { program, args: &[] },
            false,
            false,
        )
    }

    const fn with_args(
        id: &'static str,
        name: &'static str,
        program: &'static str,
        args: &'static [&'static str],
    ) -> BuiltinTool {
        tool(
            id,
            name,
            ToolLaunch::Program { program, args },
            false,
            false,
        )
    }

    const fn elevated(
        id: &'static str,
        name: &'static str,
        program: &'static str,
        args: &'static [&'static str],
    ) -> BuiltinTool {
        tool(id, name, ToolLaunch::Program { program, args }, false, true)
    }

    /// In the order they are drawn. Nothing destructive is here: a launcher that
    /// can log off, shut down or empty the recycle bin from a mis-click is not a
    /// tool, it is a trap.
    pub const TOOLS: &[BuiltinTool] = &[
        program("taskmgr", "Task Manager", "taskmgr"),
        tool(
            "settings",
            "Windows Settings",
            ToolLaunch::Uri {
                uri: "ms-settings:",
            },
            false,
            false,
        ),
        program("control", "Control Panel", "control"),
        // A console of its own: started directly, it opens its window and stays.
        program("cmd", "Command Prompt", "cmd"),
        program("powershell", "PowerShell", "powershell"),
        elevated("regedit", "Registry Editor", "regedit", &[]),
        elevated("devmgmt", "Device Manager", "mmc", &["devmgmt.msc"]),
        elevated("diskmgmt", "Disk Management", "mmc", &["diskmgmt.msc"]),
        elevated("services", "Services", "mmc", &["services.msc"]),
        elevated("taskschd", "Task Scheduler", "mmc", &["taskschd.msc"]),
        elevated("eventvwr", "Event Viewer", "mmc", &["eventvwr.msc"]),
        elevated("compmgmt", "Computer Management", "mmc", &["compmgmt.msc"]),
        program("resmon", "Resource Monitor", "resmon"),
        program("msinfo32", "System Information", "msinfo32"),
        program("cleanmgr", "Disk Cleanup", "cleanmgr"),
        with_args(
            "appwiz",
            "Programs and Features",
            "control",
            &["appwiz.cpl"],
        ),
        with_args("ncpa", "Network Connections", "control", &["ncpa.cpl"]),
        with_args("powercfg", "Power Options", "control", &["powercfg.cpl"]),
        with_args(
            "envvars",
            "Environment Variables",
            "rundll32",
            &["sysdm.cpl,EditEnvironmentVariables"],
        ),
        // The one tool whose point is its output, so its window has to stay.
        tool(
            "ipconfig",
            "IP Configuration",
            ToolLaunch::Shell {
                line: "ipconfig /all",
            },
            true,
            false,
        ),
        program("notepad", "Notepad", "notepad"),
        program("calc", "Calculator", "calc"),
        program("mspaint", "Paint", "mspaint"),
        program("snippingtool", "Snipping Tool", "snippingtool"),
        with_args("startup", "Startup Folder", "explorer", &["shell:startup"]),
        with_args(
            "lock",
            "Lock Workstation",
            "rundll32",
            &["user32.dll,LockWorkStation"],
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

    use super::{BuiltinTool, ToolLaunch};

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
        launch: ToolLaunch,
        keep_open: bool,
    ) -> BuiltinTool {
        BuiltinTool {
            id,
            name,
            launch,
            keep_open,
            run_as_admin: false,
        }
    }

    fn program(id: &'static str, name: &'static str, program: &'static str) -> BuiltinTool {
        tool(id, name, ToolLaunch::Program { program, args: &[] }, false)
    }

    /// A line only the shell can read: a variable to expand, or a console tool
    /// whose window has to stay open.
    fn shell(
        id: &'static str,
        name: &'static str,
        line: &'static str,
        keep_open: bool,
    ) -> BuiltinTool {
        tool(id, name, ToolLaunch::Shell { line }, keep_open)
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
        // `found`, not `program`: the constructor of that name has to stay
        // visible inside this block.
        if let Some(found) = TERMINALS
            .iter()
            .copied()
            .find(|candidate| exists(candidate))
        {
            tools.push(program("terminal", "Terminal", found));
        }

        if exists("xdg-open") {
            // `$HOME` is the shell's to expand, so this one stays a shell line.
            tools.push(shell("files", "Files", "xdg-open \"$HOME\"", false));
        }

        const SETTINGS: &[&str] = &[
            "gnome-control-center",
            "systemsettings",
            "mate-control-center",
            "xfce4-settings-manager",
            "cinnamon-settings",
        ];
        if let Some(found) = SETTINGS.iter().copied().find(|candidate| exists(candidate)) {
            tools.push(program("systemSettings", "Settings", found));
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
            // A windowed monitor is started directly; a terminal one needs a
            // terminal that stays.
            tools.push(if keep_open {
                shell("monitor", "System Monitor", command, true)
            } else {
                program("monitor", "System Monitor", command)
            });
        }

        const LOCKS: &[(&str, &str)] = &[
            ("loginctl", "loginctl lock-session"),
            ("xdg-screensaver", "xdg-screensaver lock"),
            ("gnome-screensaver-command", "gnome-screensaver-command -l"),
        ];
        if let Some(&(_, command)) = LOCKS.iter().find(|(probe, _)| exists(probe)) {
            tools.push(shell("lockScreen", "Lock Screen", command, false));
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
            let command = tool.display_command();
            assert_eq!(command.trim(), command, "{}", tool.id);
            assert!(!command.is_empty(), "{}", tool.id);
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
    fn a_tool_that_keeps_a_window_open_goes_through_the_shell() {
        for tool in available_tools() {
            // A shell line can also close by itself (files, locks); only a tool
            // that keeps its window open is required to be a shell line.
            assert!(
                !tool.keep_open || matches!(tool.launch, ToolLaunch::Shell { .. }),
                "{}",
                tool.id
            );
        }
    }

    #[test]
    fn lookup_answers_only_for_tools_that_exist() {
        #[cfg(windows)]
        assert_eq!(
            find("taskmgr").map(|tool| tool.display_command()),
            Some("taskmgr".to_string())
        );
        assert!(find("shutdown").is_none());
        assert!(find("").is_none());
    }

    #[cfg(windows)]
    #[test]
    fn a_windowed_tool_is_started_without_a_shell() {
        let snipping = find("snippingtool").expect("the snipping tool is in the list");
        assert_eq!(
            snipping.launch,
            ToolLaunch::Program {
                program: "snippingtool",
                args: &[]
            }
        );

        let device_manager = find("devmgmt").expect("device manager is in the list");
        assert_eq!(
            device_manager.launch,
            ToolLaunch::Program {
                program: "mmc",
                args: &["devmgmt.msc"]
            }
        );
        assert_eq!(device_manager.display_command(), "mmc devmgmt.msc");
        assert!(device_manager.run_as_admin);
    }

    #[cfg(windows)]
    #[test]
    fn the_windows_settings_page_is_a_uri_rather_than_a_shell_line() {
        assert_eq!(
            find("settings").map(|tool| tool.display_command()),
            Some("ms-settings:".to_string())
        );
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
                .map(|tool| tool.display_command()),
            Some("xdg-open \"$HOME\"".to_string())
        );
        // The windowed monitor is a program; the terminal one is a shell line.
        assert_eq!(
            tools
                .iter()
                .find(|tool| tool.id == "monitor")
                .map(|tool| (tool.display_command(), tool.keep_open)),
            Some(("top".to_string(), true))
        );
        assert!(tools.iter().all(|tool| !tool.run_as_admin));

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
                .map(|tool| format!("{}={}", tool.id, tool.display_command()))
                .collect::<Vec<_>>()
                .join(", ")
        );
        assert!(
            !tools.is_empty(),
            "expected at least one Linux built-in tool"
        );
    }
}
