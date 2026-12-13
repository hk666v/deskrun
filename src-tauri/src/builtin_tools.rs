//! The Windows tools DeskRun can open without the user adding anything.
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
    /// The command line the shell runs. Every tool is resolved by Windows
    /// itself — `mmc`, `control` and the `.msc` snap-ins live in System32 — so
    /// none of them breaks when an install moves.
    pub command: &'static str,
    /// Leaves the console open, for the tools whose whole point is their output.
    pub keep_open: bool,
    /// Raises the UAC prompt. Windows hides half of these behind a console that
    /// can look but not change anything.
    pub run_as_admin: bool,
}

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

pub fn find(id: &str) -> Option<&'static BuiltinTool> {
    TOOLS.iter().find(|tool| tool.id == id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn every_tool_has_an_id_nothing_else_uses() {
        let mut seen = HashSet::new();
        for tool in TOOLS {
            assert!(seen.insert(tool.id), "duplicate tool id: {}", tool.id);
        }
    }

    #[test]
    fn every_tool_has_something_to_run() {
        for tool in TOOLS {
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
        for tool in TOOLS {
            assert!(!(tool.keep_open && tool.run_as_admin), "{}", tool.id);
        }
    }

    #[test]
    fn lookup_answers_only_for_tools_that_exist() {
        assert_eq!(find("taskmgr").map(|tool| tool.command), Some("taskmgr"));
        assert!(find("shutdown").is_none());
        assert!(find("").is_none());
    }
}
