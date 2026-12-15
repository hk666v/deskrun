use anyhow::{anyhow, Result};
use tauri::WebviewWindow;
use windows::Win32::{
    Foundation::{POINT, RECT},
    Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTONEAREST,
        MONITOR_DEFAULTTONULL,
    },
    UI::WindowsAndMessaging::GetCursorPos,
};

use crate::platform::MonitorRect;

/// The work area a window should be judged against: the monitor its anchor
/// point names when that monitor still exists, and the one under the pointer
/// otherwise.
pub fn monitor_for_anchor(
    _window: &WebviewWindow,
    anchor: Option<(i32, i32)>,
) -> Result<MonitorRect> {
    Ok(match anchor {
        Some((x, y)) => monitor_rect_for_point(x, y)?.unwrap_or(current_monitor_rect()?),
        None => current_monitor_rect()?,
    })
}

fn current_monitor_rect() -> Result<MonitorRect> {
    let mut point = POINT::default();
    unsafe { GetCursorPos(&mut point)? };

    let monitor = unsafe { MonitorFromPoint(point, MONITOR_DEFAULTTONEAREST) };
    if monitor.0.is_null() {
        return Err(anyhow!("failed to resolve current monitor"));
    }

    monitor_rect(monitor)
}

fn monitor_rect_for_point(x: i32, y: i32) -> Result<Option<MonitorRect>> {
    // Null rather than nearest: a point that is on no monitor at all — a
    // screen that has been unplugged — must not silently pick a neighbour.
    let point = POINT { x, y };
    let monitor = unsafe { MonitorFromPoint(point, MONITOR_DEFAULTTONULL) };
    if monitor.0.is_null() {
        return Ok(None);
    }

    Ok(Some(monitor_rect(monitor)?))
}

fn monitor_rect(monitor: windows::Win32::Graphics::Gdi::HMONITOR) -> Result<MonitorRect> {
    let mut monitor_info = MONITORINFO {
        cbSize: std::mem::size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    let monitor_ok = unsafe { GetMonitorInfoW(monitor, &mut monitor_info).as_bool() };
    if !monitor_ok {
        return Err(anyhow!("failed to query current monitor info"));
    }

    Ok(rect_from_win32(monitor_info.rcWork))
}

fn rect_from_win32(rect: RECT) -> MonitorRect {
    MonitorRect {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
    }
}
