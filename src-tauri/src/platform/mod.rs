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
