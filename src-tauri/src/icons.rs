use std::{
    fs,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
};

use anyhow::{anyhow, Context, Result};
use sha2::{Digest, Sha256};

use crate::models::{LaunchItem, LaunchItemKind};

const PNG_SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];

/// The image types a custom icon may be. Anything else used to be copied into
/// the icon folder and then handed to the webview labelled as a PNG, which it
/// was not — the icon simply never rendered.
const CUSTOM_ICON_EXTENSIONS: [&str; 6] = ["png", "jpg", "jpeg", "ico", "bmp", "webp"];

pub fn resolve_auto_icon(item: &LaunchItem, icons_dir: &Path) -> Result<Option<String>> {
    // Linux resolves `.desktop` `Icon=` keys (and returns `Some(Ok(None))` for
    // items without one). Windows returns `None` here and keeps the Win32 path.
    if let Some(source) = crate::platform::resolve_item_icon_source(item) {
        let Ok(Some(source)) = source else {
            return Ok(None);
        };
        return Ok(cache_icon_from_source(&item.id, &source, icons_dir));
    }

    match item.kind {
        LaunchItemKind::Exe | LaunchItemKind::Link => {
            extract_file_icon(&item.target, &item.id, icons_dir)
        }
        _ => Ok(None),
    }
}

/// Fills in the icons of a batch of items. Kept apart from the storage lock on
/// purpose: this is the slow half of an import — a shell call, a DIB copy and a
/// PNG encode per file — and holding the lock across it froze the window for as
/// long as the folder took to read.
pub fn resolve_icons(items: &mut [LaunchItem], icons_dir: &Path) -> Result<()> {
    for item in items {
        item.icon_path = resolve_auto_icon(item, icons_dir)?;
    }

    Ok(())
}

pub fn import_custom_icon(source_path: &str, item_id: &str, icons_dir: &Path) -> Result<String> {
    let source = PathBuf::from(source_path);
    if !source.exists() {
        return Err(anyhow!("custom icon file does not exist"));
    }

    let extension = source
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase())
        .filter(|ext| CUSTOM_ICON_EXTENSIONS.contains(&ext.as_str()))
        .ok_or_else(|| anyhow!("a custom icon has to be a PNG, JPEG, ICO, BMP or WebP image"))?;
    let destination = icons_dir.join(format!("{}-custom.{}", item_id, extension));

    // Copied beside the destination and only then swapped in. Deleting the
    // previous icon first meant a failed copy left the item with no icon at all,
    // and there was nothing to go back to.
    let staging = destination.with_extension(format!("{extension}.importing"));
    let _ = fs::remove_file(&staging);
    fs::copy(&source, &staging).with_context(|| {
        format!(
            "failed to copy custom icon from {} to {}",
            source.display(),
            staging.display()
        )
    })?;
    fs::rename(&staging, &destination).with_context(|| {
        format!(
            "failed to move {} into place at {}",
            staging.display(),
            destination.display()
        )
    })?;

    // Drop any previous custom icon — switching from `icon.png` to `icon.ico`
    // would otherwise leave the old file behind forever.
    remove_cached_icons_except(item_id, icons_dir, Some(&destination));
    Ok(destination.to_string_lossy().to_string())
}

/// Removes every cached file belonging to an item. Called when the item is
/// deleted or its icon is replaced, so `icons/` cannot grow without bound across
/// target edits, icon swaps, and deletions.
pub fn remove_cached_icons(item_id: &str, icons_dir: &Path) {
    remove_cached_icons_except(item_id, icons_dir, None);
}

/// The same, leaving one file in place: the icon that has just been written.
pub fn remove_cached_icons_except(item_id: &str, icons_dir: &Path, keep: Option<&Path>) {
    let Ok(entries) = fs::read_dir(icons_dir) else {
        return;
    };

    let prefix = format!("{item_id}-");
    for entry in entries.flatten() {
        let name = entry.file_name();
        if !name.to_string_lossy().starts_with(&prefix) {
            continue;
        }

        let path = entry.path();
        if keep.is_some_and(|kept| kept == path) {
            continue;
        }
        let _ = fs::remove_file(path);
    }
}

/// Drops the cached auto icons of an item other than the one just written. The
/// cache key carries the target's size and mtime, so a program that updates
/// itself in place writes a new file and leaves the old one behind — and
/// nothing else ever cleaned those up. A custom icon is not part of that cache
/// and is left alone.
fn remove_stale_auto_icons(item_id: &str, icons_dir: &Path, keep: &Path) {
    let Ok(entries) = fs::read_dir(icons_dir) else {
        return;
    };

    let prefix = format!("{item_id}-");
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if !name.starts_with(&prefix) || name.contains("-custom.") {
            continue;
        }

        let path = entry.path();
        if path == keep {
            continue;
        }
        let _ = fs::remove_file(path);
    }
}

fn cache_icon_from_source(item_id: &str, source: &Path, icons_dir: &Path) -> Option<String> {
    if !source.is_file() {
        return None;
    }

    let extension = source
        .extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| extension.to_ascii_lowercase())
        .filter(|extension| {
            matches!(
                extension.as_str(),
                "png" | "svg" | "jpg" | "jpeg" | "webp" | "ico" | "bmp"
            )
        })?;

    let destination = icons_dir.join(format!("{item_id}-{}.{extension}", cache_key(source)));
    if destination.is_file() {
        remove_stale_auto_icons(item_id, icons_dir, &destination);
        return Some(destination.to_string_lossy().to_string());
    }

    let staging = destination.with_extension(format!("{extension}.importing"));
    let _ = fs::remove_file(&staging);
    if fs::copy(source, &staging).is_err() {
        let _ = fs::remove_file(&staging);
        return None;
    }
    if fs::rename(&staging, &destination).is_err() {
        let _ = fs::remove_file(&staging);
        return None;
    }

    remove_stale_auto_icons(item_id, icons_dir, &destination);
    Some(destination.to_string_lossy().to_string())
}

fn extract_file_icon(target: &str, item_id: &str, icons_dir: &Path) -> Result<Option<String>> {
    let source = PathBuf::from(target);
    if !source.exists() {
        return Ok(None);
    }

    let file_name = format!("{}-{}.png", item_id, cache_key(&source));
    let output_path = icons_dir.join(file_name);
    if cached_icon_is_valid(&output_path) {
        return Ok(Some(output_path.to_string_lossy().to_string()));
    }

    if crate::platform::save_file_icon(&source, &output_path).is_err()
        || !cached_icon_is_valid(&output_path)
    {
        let _ = fs::remove_file(&output_path);
        return Ok(None);
    }

    // The key carries the target's size and mtime, so a program that updated
    // itself in place has just written a second file for the same item.
    remove_stale_auto_icons(item_id, icons_dir, &output_path);
    Ok(Some(output_path.to_string_lossy().to_string()))
}

/// Keys the cache on the source path *and* its size and modification time.
/// Keying on the path alone meant a program that updates itself in place — same
/// path, new icon — kept showing the old artwork forever.
fn cache_key(source: &Path) -> String {
    let mut hasher = Sha256::new();
    hasher.update(source.to_string_lossy().as_bytes());

    if let Ok(metadata) = fs::metadata(source) {
        hasher.update(metadata.len().to_le_bytes());
        if let Ok(modified) = metadata.modified() {
            if let Ok(age) = modified.duration_since(std::time::UNIX_EPOCH) {
                hasher.update(age.as_secs().to_le_bytes());
            }
        }
    }

    format!("{:x}", hasher.finalize())[0..12].to_string()
}

/// A file that starts with the PNG signature and ends with the `IEND` chunk.
/// The signature alone was enough for a write that was cut short — and the
/// cache then served that half-written file for as long as the item existed.
/// Decoding the whole image just to answer "is this usable" cost a full decode
/// on every create and update, so the two ends are checked instead.
fn cached_icon_is_valid(path: &Path) -> bool {
    let Ok(mut file) = fs::File::open(path) else {
        return false;
    };
    let Ok(metadata) = file.metadata() else {
        return false;
    };
    // Signature, an IHDR chunk, an IDAT chunk and IEND: the smallest real PNG
    // is far larger than this, so anything shorter was cut short.
    if metadata.len() < 64 {
        return false;
    }

    let mut signature = [0u8; 8];
    if file.read_exact(&mut signature).is_err() || signature != PNG_SIGNATURE {
        return false;
    }

    // IEND is a zero-length chunk: four length bytes, the type, a CRC.
    if file.seek(SeekFrom::End(-12)).is_err() {
        return false;
    }
    let mut trailer = [0u8; 12];
    file.read_exact(&mut trailer).is_ok() && &trailer[4..8] == b"IEND"
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch_dir(label: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("deskrun-icons-{label}-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// A file that starts like a PNG and stops is what an interrupted encode
    /// leaves behind, and the signature alone used to be enough to trust it for
    /// as long as the item lived.
    #[test]
    fn a_half_written_png_is_not_a_valid_cache_entry() {
        let dir = scratch_dir("truncated");
        let path = dir.join("icon.png");

        fs::write(&path, PNG_SIGNATURE).unwrap();
        assert!(!cached_icon_is_valid(&path));

        let mut padded = PNG_SIGNATURE.to_vec();
        padded.extend_from_slice(&[0u8; 80]);
        fs::write(&path, &padded).unwrap();
        assert!(!cached_icon_is_valid(&path));

        // A whole file: the same padding, then the IEND chunk.
        let mut whole = padded.clone();
        whole.extend_from_slice(&[0, 0, 0, 0]);
        whole.extend_from_slice(b"IEND");
        whole.extend_from_slice(&[0xAE, 0x42, 0x60, 0x82]);
        fs::write(&path, &whole).unwrap();
        assert!(cached_icon_is_valid(&path));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_custom_icon_has_to_be_an_image() {
        let dir = scratch_dir("custom");
        let source = dir.join("notes.txt");
        fs::write(&source, b"not an image").unwrap();

        assert!(import_custom_icon(&source.to_string_lossy(), "item", &dir).is_err());
        assert!(!dir.join("item-custom.txt").exists());

        let image = dir.join("logo.PNG");
        fs::write(&image, b"pretend this is a png").unwrap();
        let stored = import_custom_icon(&image.to_string_lossy(), "item", &dir).unwrap();
        assert!(Path::new(&stored).exists());
        // The staging file must not survive a completed import.
        assert!(!dir.join("item-custom.png.importing").exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_failed_import_leaves_the_previous_custom_icon_alone() {
        let dir = scratch_dir("custom-keep");
        let existing = dir.join("item-custom.png");
        fs::write(&existing, b"old icon").unwrap();

        let missing = dir.join("gone.png");
        assert!(import_custom_icon(&missing.to_string_lossy(), "item", &dir).is_err());
        assert!(existing.exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn stale_auto_icons_go_and_a_custom_one_stays() {
        let dir = scratch_dir("stale");
        let keep = dir.join("item-aaa.png");
        let stale = dir.join("item-bbb.png");
        let custom = dir.join("item-custom.png");
        for path in [&keep, &stale, &custom] {
            fs::write(path, b"x").unwrap();
        }

        remove_stale_auto_icons("item", &dir, &keep);

        assert!(keep.exists());
        assert!(custom.exists());
        assert!(!stale.exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_cache_key_follows_the_file_it_names() {
        let dir = scratch_dir("key");
        let source = dir.join("app.exe");
        fs::write(&source, b"one").unwrap();
        let first = cache_key(&source);
        assert_eq!(first, cache_key(&source));

        // An in-place update changes the size, and with it the key — which is
        // what makes the icon be extracted again.
        fs::write(&source, b"one and then some more").unwrap();
        assert_ne!(first, cache_key(&source));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_theme_icon_can_be_cached_and_replaced_cleanly() {
        let dir = scratch_dir("theme-source");
        let icons_dir = dir.join("icons");
        fs::create_dir_all(&icons_dir).unwrap();
        let source = dir.join("app.svg");
        fs::write(&source, b"<svg/>").unwrap();

        let first = cache_icon_from_source("item", &source, &icons_dir).unwrap();
        let first_path = PathBuf::from(&first);
        assert!(first_path.is_file());
        assert_eq!(first_path.extension().unwrap(), "svg");

        fs::write(&source, b"<svg><rect/></svg>").unwrap();
        let second = cache_icon_from_source("item", &source, &icons_dir).unwrap();
        assert_ne!(first, second);
        assert!(Path::new(&second).is_file());
        assert!(
            !first_path.exists(),
            "the stale cache entry should be removed"
        );

        let _ = fs::remove_dir_all(&dir);
    }
}
