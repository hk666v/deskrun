use anyhow::{anyhow, Result};
use tauri::WebviewWindow;

use crate::platform::MonitorRect;

/// Resolve the monitor whose work area should contain the launcher.
///
/// Preference order: the saved anchor if it still falls on a monitor, the
/// pointer's monitor when the session exposes a real pointer position, the
/// window's current monitor, the primary monitor, then any monitor. Wayland
/// typically stops after the pointer step and lets the compositor choose the
/// final position.
pub fn monitor_for_anchor(
    window: &WebviewWindow,
    anchor: Option<(i32, i32)>,
) -> Result<MonitorRect> {
    if let Some((x, y)) = anchor {
        if let Ok(Some(monitor)) = window.monitor_from_point(x as f64, y as f64) {
            return Ok(rect_from_monitor(&monitor));
        }
    }

    if let Ok(cursor) = window.cursor_position() {
        if let Ok(Some(monitor)) = window.monitor_from_point(cursor.x, cursor.y) {
            return Ok(rect_from_monitor(&monitor));
        }
    }

    if let Ok(Some(monitor)) = window.current_monitor() {
        return Ok(rect_from_monitor(&monitor));
    }

    if let Ok(Some(monitor)) = window.primary_monitor() {
        return Ok(rect_from_monitor(&monitor));
    }

    if let Ok(monitors) = window.available_monitors() {
        if let Some(monitor) = monitors.first() {
            return Ok(rect_from_monitor(monitor));
        }
    }

    Err(anyhow!("failed to resolve current monitor"))
}

fn rect_from_monitor(monitor: &tauri::window::Monitor) -> MonitorRect {
    let work_area = monitor.work_area();
    let left = work_area.position.x;
    let top = work_area.position.y;
    MonitorRect {
        left,
        top,
        right: left.saturating_add(work_area.size.width as i32),
        bottom: top.saturating_add(work_area.size.height as i32),
    }
}
