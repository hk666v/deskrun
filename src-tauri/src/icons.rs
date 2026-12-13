use std::{
    fs,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
};

use anyhow::{anyhow, Context, Result};
use image::ColorType;
use sha2::{Digest, Sha256};

use crate::models::{LaunchItem, LaunchItemKind};

use std::{mem::size_of, os::windows::ffi::OsStrExt};
use windows::{
    core::PCWSTR,
    Win32::{
        Graphics::Gdi::{
            CreateCompatibleDC, DeleteDC, DeleteObject, GetDIBits, GetObjectW, BITMAP, BITMAPINFO,
            BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP, HDC, HGDIOBJ,
        },
        UI::{
            Shell::{SHGetFileInfoW, SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON},
            WindowsAndMessaging::{DestroyIcon, GetIconInfo, HICON, ICONINFO},
        },
    },
};

/// Icons larger than this are not real icons, and treating them as such only
/// leads to enormous allocations.
const MAX_ICON_EDGE: i32 = 1024;

const PNG_SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];

/// The image types a custom icon may be. Anything else used to be copied into
/// the icon folder and then handed to the webview labelled as a PNG, which it
/// was not — the icon simply never rendered.
const CUSTOM_ICON_EXTENSIONS: [&str; 6] = ["png", "jpg", "jpeg", "ico", "bmp", "webp"];

pub fn resolve_auto_icon(item: &LaunchItem, icons_dir: &Path) -> Result<Option<String>> {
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

    if save_icon_from_path(&source, &output_path).is_err() || !cached_icon_is_valid(&output_path) {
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

fn save_icon_from_path(source: &Path, output_path: &Path) -> Result<()> {
    let wide_path: Vec<u16> = source
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();

    let mut file_info = SHFILEINFOW::default();
    let result = unsafe {
        SHGetFileInfoW(
            PCWSTR(wide_path.as_ptr()),
            Default::default(),
            Some(&mut file_info),
            size_of::<SHFILEINFOW>() as u32,
            SHGFI_ICON | SHGFI_LARGEICON,
        )
    };

    if result == 0 || file_info.hIcon.0.is_null() {
        return Err(anyhow!("failed to extract icon from {}", source.display()));
    }

    let icon = file_info.hIcon;
    let save_result = save_hicon_to_png(icon, output_path);
    unsafe {
        let _ = DestroyIcon(icon);
    }
    save_result
}

/// Owns the two bitmaps `GetIconInfo` hands back. There are several early
/// returns below — including `?` on a Windows call — and hand-written cleanup
/// missed one of them the moment the code grew a new branch.
struct IconBitmaps {
    color: HBITMAP,
    mask: HBITMAP,
}

impl Drop for IconBitmaps {
    fn drop(&mut self) {
        unsafe {
            let _ = DeleteObject(self.color.into());
            let _ = DeleteObject(self.mask.into());
        }
    }
}

struct DeviceContext(HDC);

impl Drop for DeviceContext {
    fn drop(&mut self) {
        unsafe {
            let _ = DeleteDC(self.0);
        }
    }
}

fn bitmap_info(width: i32, height: i32) -> BITMAPINFO {
    BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: width,
            // Negative height asks for a top-down bitmap, matching the order we
            // write the pixels back out in.
            biHeight: -height,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        },
        ..Default::default()
    }
}

fn save_hicon_to_png(icon: HICON, output_path: &Path) -> Result<()> {
    let mut icon_info = ICONINFO::default();
    unsafe { GetIconInfo(icon, &mut icon_info)? };
    let _bitmaps = IconBitmaps {
        color: icon_info.hbmColor,
        mask: icon_info.hbmMask,
    };

    let mut bitmap = BITMAP::default();
    let object_size = unsafe {
        GetObjectW(
            HGDIOBJ(icon_info.hbmColor.0),
            size_of::<BITMAP>() as i32,
            Some(&mut bitmap as *mut _ as *mut _),
        )
    };
    if object_size == 0 {
        return Err(anyhow!("failed to inspect icon bitmap"));
    }

    let width = bitmap.bmWidth;
    let height = bitmap.bmHeight;

    // A malformed or top-down bitmap can report a negative height, and the
    // pixel-buffer arithmetic below used to be unchecked i32 multiplication that
    // aborted the process on overflow — while the launcher's state lock was held.
    if !(1..=MAX_ICON_EDGE).contains(&width) || !(1..=MAX_ICON_EDGE).contains(&height) {
        return Err(anyhow!(
            "icon bitmap has an unusable size: {width}x{height}"
        ));
    }

    // Both edges are bounded above, so this cannot overflow.
    let pixel_bytes = width as usize * height as usize * 4;
    let mut pixels = vec![0u8; pixel_bytes];
    let device_context = DeviceContext(unsafe { CreateCompatibleDC(None) });

    let scanlines = unsafe {
        GetDIBits(
            device_context.0,
            icon_info.hbmColor,
            0,
            height as u32,
            Some(pixels.as_mut_ptr() as *mut _),
            &mut bitmap_info(width, height),
            DIB_RGB_COLORS,
        )
    };
    if scanlines == 0 {
        return Err(anyhow!("failed to read icon bitmap data"));
    }

    for pixel in pixels.as_chunks_mut::<4>().0 {
        pixel.swap(0, 2);
    }

    // 1bpp and 16-colour icons come back from GetDIBits with an empty alpha
    // channel, so every pixel lands fully transparent and the icon renders as a
    // hole. When that happens, rebuild alpha from the AND mask instead.
    if pixels.as_chunks::<4>().0.iter().all(|pixel| pixel[3] == 0) {
        apply_mask_alpha(
            device_context.0,
            icon_info.hbmMask,
            width,
            height,
            &mut pixels,
        );
    }

    // Written beside the destination and renamed into place. Encoding straight
    // into the cache path meant an interrupted write left a file that starts
    // with the PNG signature and stops halfway, which the cache then accepted
    // as a good icon for as long as the item lived.
    let staging = output_path.with_extension("png.importing");
    let _ = fs::remove_file(&staging);
    image::save_buffer(
        &staging,
        &pixels,
        width as u32,
        height as u32,
        ColorType::Rgba8,
    )
    .with_context(|| format!("failed to save icon to {}", staging.display()))?;
    fs::rename(&staging, output_path).with_context(|| {
        format!(
            "failed to move {} into place at {}",
            staging.display(),
            output_path.display()
        )
    })?;
    Ok(())
}

/// Reconstructs an alpha channel from a monochrome AND mask, where a set bit
/// means "transparent".
fn apply_mask_alpha(dc: HDC, mask: HBITMAP, width: i32, height: i32, pixels: &mut [u8]) {
    let mut mask_pixels = vec![0u8; width as usize * height as usize * 4];
    let scanlines = unsafe {
        GetDIBits(
            dc,
            mask,
            0,
            height as u32,
            Some(mask_pixels.as_mut_ptr() as *mut _),
            &mut bitmap_info(width, height),
            DIB_RGB_COLORS,
        )
    };
    if scanlines == 0 {
        return;
    }

    for (pixel, mask_pixel) in pixels
        .as_chunks_mut::<4>()
        .0
        .iter_mut()
        .zip(mask_pixels.as_chunks::<4>().0)
    {
        pixel[3] = if mask_pixel[0] == 0 { 255 } else { 0 };
    }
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
}
