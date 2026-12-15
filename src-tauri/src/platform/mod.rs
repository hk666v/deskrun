//! Operating-system integration.
//!
//! Every desktop call that cannot be written once for both targets lives behind
//! this module. The two implementations expose the same surface so the rest of
//! the backend can stay platform-neutral.

use serde::{Deserialize, Serialize};

#[cfg(target_os = "linux")]
mod linux;
#[cfg(windows)]
mod windows;

#[cfg(target_os = "linux")]
pub use linux::*;
#[cfg(windows)]
pub use windows::*;

/// The usable area of a monitor, in physical pixels.
///
/// Kept as a plain rectangle so the window-placement arithmetic and its tests do
/// not depend on Win32's `RECT` or on a live window handle.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MonitorRect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl MonitorRect {
    pub fn width(self) -> i32 {
        self.right - self.left
    }

    pub fn height(self) -> i32 {
        self.bottom - self.top
    }
}

/// One drive, or one mounted volume, that is ready to be opened right now.
///
/// The list is read again every time it is shown: a drive can be plugged in or
/// taken out while the launcher is running, so there is nothing to cache.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveInfo {
    /// How the interface names this drive when opening it: `D:` on Windows, the
    /// mount point on Linux.
    pub id: String,
    /// The path handed to the file manager.
    pub path: String,
    /// The volume label, empty when the volume has none.
    pub label: String,
    /// `fixed`, `removable`, `network`, `optical` or `unknown`.
    pub kind: String,
    /// Free and total bytes, or `None` when they were not asked for. A network
    /// share can take seconds to answer, so its size is left out.
    pub free_bytes: Option<u64>,
    pub total_bytes: Option<u64>,
}

/// Facts about the OS that the interface needs in order to stop hardcoding
/// Windows-only assumptions.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformInfo {
    /// `windows` or `linux`.
    pub os: String,
    /// The shell name shown in command previews, e.g. `cmd.exe` or `bash`.
    pub shell: String,
    /// Extensions the app picker should offer, without a leading dot.
    pub app_extensions: Vec<String>,
    /// Whether the OS can paint a backdrop behind a transparent window.
    pub supports_backdrop: bool,
    /// Whether the window can be opened on the monitor under the pointer.
    pub supports_pointer_monitor: bool,
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    /// A host smoke test: whatever this machine has mounted, the list has to be
    /// usable. A drive that is listed but cannot be opened is the one thing the
    /// interface cannot recover from.
    #[test]
    fn every_listed_drive_is_ready_and_named_once() {
        let drives = list_drives();
        eprintln!(
            "host drives: {}",
            drives
                .iter()
                .map(|drive| format!("{}={} ({})", drive.id, drive.path, drive.kind))
                .collect::<Vec<_>>()
                .join(", ")
        );
        let mut ids = HashSet::new();

        for drive in &drives {
            assert!(!drive.id.trim().is_empty());
            assert!(!drive.path.trim().is_empty());
            assert!(
                ids.insert(drive.id.clone()),
                "duplicate drive id: {}",
                drive.id
            );
            assert!(
                std::path::Path::new(&drive.path).exists(),
                "{} is not ready",
                drive.path
            );
            if drive.kind == "network" {
                assert!(drive.free_bytes.is_none() && drive.total_bytes.is_none());
            }
            if let (Some(free), Some(total)) = (drive.free_bytes, drive.total_bytes) {
                assert!(free <= total, "{} reports more free than it has", drive.id);
            }
        }
    }

    #[test]
    fn the_system_drive_is_always_there() {
        let drives = list_drives();
        #[cfg(windows)]
        assert!(drives.iter().any(|drive| drive.id == "C:"));
        #[cfg(target_os = "linux")]
        assert!(drives.iter().any(|drive| drive.path == "/"));
    }
}
