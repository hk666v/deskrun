//! The volumes Linux has mounted, and whether each one is worth offering.

use std::{collections::HashSet, fs, process::Command};

use crate::platform::DriveInfo;

/// Filesystems that live on another machine. A share can take seconds to answer
/// a size query, so these are listed without one.
const NETWORK_FILESYSTEMS: [&str; 9] = [
    "nfs",
    "nfs4",
    "cifs",
    "smb3",
    "smbfs",
    "fuse.sshfs",
    "fuse.rclone",
    "davfs",
    "fuse.davfs",
];

/// Every volume that is ready, root first.
///
/// Nothing here is cached: a USB stick can be plugged in while the launcher is
/// running, and the mount table is one small file.
pub fn list_drives() -> Vec<DriveInfo> {
    let mounts = fs::read_to_string("/proc/self/mounts").unwrap_or_default();
    let mut drives = parse_mounts(&mounts);

    for drive in &mut drives {
        if drive.kind == "network" {
            continue;
        }
        if let Some((free, total)) = capacity(&drive.path) {
            drive.free_bytes = Some(free);
            drive.total_bytes = Some(total);
        }
    }

    drives
}

/// The volumes a file manager would show: the root, what is mounted under the
/// usual removable and manual mount points, and every network share wherever it
/// is mounted. System mounts such as `/boot/efi` or a snap package are left out
/// — they are not places a person goes.
pub fn parse_mounts(mounts: &str) -> Vec<DriveInfo> {
    let mut drives = Vec::new();
    let mut seen = HashSet::new();

    for line in mounts.lines() {
        let mut fields = line.split_whitespace();
        let (Some(_device), Some(mount), Some(filesystem)) =
            (fields.next(), fields.next(), fields.next())
        else {
            continue;
        };

        let mount = unescape_mount(mount);
        let network = NETWORK_FILESYSTEMS
            .iter()
            .any(|known| filesystem.eq_ignore_ascii_case(known));
        let kind = if network {
            "network"
        } else if is_offered_mount(&mount) {
            if mount.starts_with("/media/") || mount.starts_with("/run/media/") {
                "removable"
            } else {
                "fixed"
            }
        } else {
            continue;
        };

        // The same directory can be mounted more than once; one row is enough.
        if !seen.insert(mount.clone()) {
            continue;
        }

        drives.push(DriveInfo {
            id: mount.clone(),
            path: mount,
            // A mount point already says where it is, so there is no label to add.
            label: String::new(),
            kind: kind.to_string(),
            free_bytes: None,
            total_bytes: None,
        });
    }

    drives.sort_by(|left, right| left.id.cmp(&right.id));
    drives
}

fn is_offered_mount(mount: &str) -> bool {
    mount == "/"
        || mount == "/mnt"
        || mount.starts_with("/mnt/")
        || mount.starts_with("/media/")
        || mount.starts_with("/run/media/")
}

/// The mount table writes spaces, tabs, newlines and backslashes as three octal
/// digits, so a mount point can be one field.
fn unescape_mount(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;

    while index < bytes.len() {
        let escaped = bytes[index] == b'\\'
            && index + 3 < bytes.len()
            && bytes[index + 1..=index + 3]
                .iter()
                .all(|digit| (b'0'..=b'7').contains(digit));
        if escaped {
            if let Ok(byte) = u8::from_str_radix(&value[index + 1..=index + 3], 8) {
                out.push(byte);
                index += 4;
                continue;
            }
        }

        out.push(bytes[index]);
        index += 1;
    }

    String::from_utf8_lossy(&out).to_string()
}

/// Free and total bytes, from `df`. Anything that does not answer in the shape
/// this reads — busybox's `df` has no `--output` — leaves the size out.
fn capacity(path: &str) -> Option<(u64, u64)> {
    let output = Command::new("df")
        .arg("-B1")
        .arg("--output=avail,size")
        .arg(path)
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }

    parse_df_bytes(&String::from_utf8_lossy(&output.stdout))
}

fn parse_df_bytes(output: &str) -> Option<(u64, u64)> {
    let mut lines = output.lines();
    let header: Vec<&str> = lines.next()?.split_whitespace().collect();
    if header != ["Avail", "Size"] {
        return None;
    }

    let values: Vec<&str> = lines.next()?.split_whitespace().collect();
    if values.len() != 2 {
        return None;
    }

    Some((values[0].parse().ok()?, values[1].parse().ok()?))
}

#[cfg(test)]
mod tests {
    use super::*;

    const MOUNTS: &str = "\
/dev/nvme0n1p2 / ext4 rw,relatime 0 0
/dev/nvme0n1p1 /boot/efi vfat rw,relatime 0 0
proc /proc proc rw,nosuid 0 0
tmpfs /dev/shm tmpfs rw,nosuid 0 0
/dev/sdb1 /media/usb\\040stick ext4 rw,relatime 0 0
/dev/sr0 /media/cdrom iso9660 ro 0 0
//fileserver/share /mnt/share cifs rw,vers=3.0 0 0
/dev/sdc1 /mnt/data ext4 rw 0 0
/dev/sdc1 /mnt/data ext4 rw 0 0
";

    #[test]
    fn only_the_places_a_person_goes_to_are_offered() {
        let drives = parse_mounts(MOUNTS);
        let paths: Vec<&str> = drives.iter().map(|drive| drive.path.as_str()).collect();
        assert_eq!(
            paths,
            vec![
                "/",
                "/media/cdrom",
                "/media/usb stick",
                "/mnt/data",
                "/mnt/share"
            ]
        );
    }

    #[test]
    fn a_mount_point_is_named_by_itself_and_classified() {
        let drives = parse_mounts(MOUNTS);
        let by_path = |path: &str| {
            drives
                .iter()
                .find(|drive| drive.path == path)
                .unwrap_or_else(|| panic!("{path} is missing"))
        };

        assert_eq!(by_path("/").kind, "fixed");
        assert_eq!(by_path("/mnt/data").kind, "fixed");
        assert_eq!(by_path("/media/usb stick").kind, "removable");
        assert_eq!(by_path("/mnt/share").kind, "network");
        assert_eq!(by_path("/").id, "/");
        assert!(drives.iter().all(|drive| drive.label.is_empty()));
    }

    #[test]
    fn the_size_is_only_asked_for_later_and_never_twice_for_one_place() {
        let drives = parse_mounts(MOUNTS);
        // `parse_mounts` reads the table; `list_drives` is what fills the sizes.
        assert!(drives
            .iter()
            .all(|drive| drive.free_bytes.is_none() && drive.total_bytes.is_none()));
        assert_eq!(
            drives
                .iter()
                .filter(|drive| drive.path == "/mnt/data")
                .count(),
            1
        );
    }

    #[test]
    fn an_empty_or_unreadable_table_is_no_drives() {
        assert!(parse_mounts("").is_empty());
        assert!(parse_mounts("garbage without enough fields\n").is_empty());
    }

    #[test]
    fn octal_escapes_in_a_mount_point_are_read_back() {
        assert_eq!(unescape_mount("/mnt/my\\040disk"), "/mnt/my disk");
        assert_eq!(unescape_mount("/mnt/a\\011b"), "/mnt/a\tb");
        assert_eq!(unescape_mount("/mnt/back\\134slash"), "/mnt/back\\slash");
        // A backslash that is not three octal digits is just a backslash.
        assert_eq!(unescape_mount("/mnt/half\\04"), "/mnt/half\\04");
    }

    #[test]
    fn only_a_gnu_df_answer_is_read() {
        assert_eq!(
            parse_df_bytes("Avail Size\n1073741824 8589934592\n"),
            Some((1_073_741_824, 8_589_934_592))
        );
        // busybox's `df` has no `--output`, so its table is refused rather than
        // misread.
        assert_eq!(
            parse_df_bytes(
                "Filesystem 1K-blocks Used Available Use% Mounted on\n/dev/sda1 100 20 80 20% /\n"
            ),
            None
        );
        assert_eq!(parse_df_bytes(""), None);
        assert_eq!(parse_df_bytes("Avail Size\n"), None);
    }
}
