use std::{fs, mem::size_of, os::windows::ffi::OsStrExt, path::Path};

use anyhow::{anyhow, Context, Result};
use image::ColorType;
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

/// Extracts a Windows icon through the shell and writes it as RGBA PNG.
pub fn save_file_icon(source: &Path, output_path: &Path) -> Result<()> {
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
