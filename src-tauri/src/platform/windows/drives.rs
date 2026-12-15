//! The drives Windows reports, and whether each one is ready to be opened.

use windows::core::PCWSTR;
use windows::Win32::{
    Storage::FileSystem::{
        GetDiskFreeSpaceExW, GetDriveTypeW, GetLogicalDrives, GetVolumeInformationW,
    },
    System::WindowsProgramming::{
        DRIVE_CDROM, DRIVE_FIXED, DRIVE_NO_ROOT_DIR, DRIVE_RAMDISK, DRIVE_REMOTE, DRIVE_REMOVABLE,
        DRIVE_UNKNOWN,
    },
};

use crate::platform::DriveInfo;

/// The longest a volume label can be, plus the terminator.
const LABEL_CAPACITY: usize = 261;

/// Every drive that is ready, in letter order.
///
/// Nothing here is cached: `GetLogicalDrives` is a single call, and a drive can
/// be plugged in or taken out while the launcher is running.
pub fn list_drives() -> Vec<DriveInfo> {
    let mask = unsafe { GetLogicalDrives() };
    (0u32..26)
        .filter(|index| mask & (1 << index) != 0)
        .filter_map(|index| describe_drive((b'A' + index as u8) as char))
        .collect()
}

fn describe_drive(letter: char) -> Option<DriveInfo> {
    let (id, path) = drive_paths(letter);
    let wide: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
    let root = PCWSTR(wide.as_ptr());

    let drive_type = unsafe { GetDriveTypeW(root) };
    if drive_type == DRIVE_NO_ROOT_DIR || drive_type == DRIVE_UNKNOWN {
        return None;
    }
    let kind = drive_kind(drive_type);

    // The readiness test. An optical drive with no disc, a card reader with no
    // card and a mapped share that is not connected all fail here, and a drive
    // that is not ready is not worth offering.
    let mut label = [0u16; LABEL_CAPACITY];
    unsafe { GetVolumeInformationW(root, Some(&mut label[..]), None, None, None, None).ok()? };
    let label = String::from_utf16_lossy(&label)
        .trim_end_matches('\0')
        .trim()
        .to_string();

    // A share can take seconds to answer, so its size is not asked for.
    let (free_bytes, total_bytes) = if kind == "network" {
        (None, None)
    } else {
        capacity(root)
    };

    Some(DriveInfo {
        id,
        path,
        label,
        kind: kind.to_string(),
        free_bytes,
        total_bytes,
    })
}

fn capacity(root: PCWSTR) -> (Option<u64>, Option<u64>) {
    let mut free = 0u64;
    let mut total = 0u64;
    let answered =
        unsafe { GetDiskFreeSpaceExW(root, Some(&mut free), Some(&mut total), None).is_ok() };

    if answered {
        (Some(free), Some(total))
    } else {
        (None, None)
    }
}

/// The id a drive is named by, and the path handed to the file manager.
fn drive_paths(letter: char) -> (String, String) {
    (format!("{letter}:"), format!("{letter}:\\"))
}

fn drive_kind(drive_type: u32) -> &'static str {
    match drive_type {
        DRIVE_REMOVABLE => "removable",
        DRIVE_FIXED | DRIVE_RAMDISK => "fixed",
        DRIVE_REMOTE => "network",
        DRIVE_CDROM => "optical",
        _ => "unknown",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_drive_is_named_by_its_letter_and_opened_at_its_root() {
        assert_eq!(drive_paths('D'), ("D:".to_string(), "D:\\".to_string()));
    }

    #[test]
    fn each_drive_type_has_a_kind_the_interface_can_show() {
        assert_eq!(drive_kind(DRIVE_FIXED), "fixed");
        assert_eq!(drive_kind(DRIVE_RAMDISK), "fixed");
        assert_eq!(drive_kind(DRIVE_REMOVABLE), "removable");
        assert_eq!(drive_kind(DRIVE_REMOTE), "network");
        assert_eq!(drive_kind(DRIVE_CDROM), "optical");
        assert_eq!(drive_kind(DRIVE_UNKNOWN), "unknown");
    }
}
