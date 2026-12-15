mod app_state;
mod builtin_tools;
mod commands;
mod discovery;
mod hotkey;
mod icons;
mod launcher;
mod models;
mod platform;
mod storage;
mod theme;
mod tray;

use anyhow::Result;
use tauri::{Manager, WindowEvent};
use tauri_plugin_autostart::MacosLauncher;
use tauri_plugin_autostart::ManagerExt as AutostartExt;
use tauri_plugin_global_shortcut::{Builder as GlobalShortcutBuilder, ShortcutState};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if let Err(error) = run_app() {
        report_startup_failure(&error);
    }
}

fn run_app() -> Result<()> {
    tauri::Builder::default()
        // Registered first so a second launch hands off to the running instance
        // instead of fighting it for the global hotkey and then dying.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if requests_toggle(args.iter().map(String::as_str)) {
                let _ = hotkey::toggle_main_window(app);
            } else {
                let _ = hotkey::show_main_window(app);
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(
            GlobalShortcutBuilder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        let _ = hotkey::toggle_main_window(app);
                    }
                })
                .build(),
        )
        .setup(|app| {
            let start_with_toggle = requests_toggle(std::env::args().skip(1));
            let state = app_state::AppState::new(app.handle())?;

            let (hotkey, window_width, window_height, theme, follow_system_theme) = {
                let mut storage = state.lock().map_err(anyhow::Error::msg)?;
                if let Ok(enabled) = app.autolaunch().is_enabled() {
                    let _ = storage.set_launch_on_startup(enabled);
                }
                let settings = storage.settings();
                (
                    settings.hotkey.clone(),
                    settings.window_width,
                    settings.window_height,
                    settings.theme.clone(),
                    settings.follow_system_theme,
                )
            };

            // A hotkey conflict degrades to "no hotkey" — the tray still opens the
            // launcher, so this must not abort the boot.
            if let Some(warning) = hotkey::register_hotkey_or_warn(app.handle(), &hotkey) {
                state.set_startup_warning(warning);
            }

            hotkey::apply_window_size(app.handle(), window_width, window_height)?;

            // The Fluent theme's backdrop has to be in place before the window
            // is first shown, or its first frame is the opaque fallback. The
            // interface is not running yet, so this is the one place that has to
            // work out which theme is on screen by itself.
            let theme = theme::effective_theme(&theme, follow_system_theme);
            theme::apply_backdrop(app.handle(), &theme);

            app.manage(state);
            tray::setup(app)?;

            // `deskrun --toggle` is the reliable Wayland fallback for a desktop
            // shortcut: when this process is the first instance, start by showing
            // the window instead of waiting hidden. A second invocation with the
            // same flag goes through the single-instance callback above.
            if start_with_toggle {
                if let Err(error) = hotkey::show_main_window(app.handle()) {
                    eprintln!("deskrun: could not show the window on startup: {error}");
                }
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }

            match event {
                WindowEvent::Moved(position) => {
                    hotkey::remember_window_position(window.app_handle(), position.x, position.y);
                }
                WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    let _ = hotkey::hide_main_window(window.app_handle());
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_bootstrap_data,
            commands::create_item,
            commands::update_item,
            commands::delete_item,
            commands::reorder_items,
            commands::apply_bulk_action,
            commands::create_group,
            commands::rename_group,
            commands::delete_group,
            commands::move_group,
            commands::launch_item,
            commands::launch_item_as_admin,
            commands::item_target_gone,
            commands::list_builtin_tools,
            commands::launch_builtin_tool,
            commands::list_drives,
            commands::open_drive,
            commands::duplicate_item,
            commands::toggle_favorite,
            commands::acknowledge_item,
            commands::import_paths,
            commands::scan_discovery_candidates,
            commands::import_discovery_candidates,
            commands::set_hotkey,
            commands::set_launch_on_startup,
            commands::set_close_on_launch,
            commands::set_follow_cursor_monitor,
            commands::set_ui_scale,
            commands::set_sidebar_collapsed,
            commands::set_focus_search_key,
            commands::set_toggle_sidebar_key,
            commands::set_select_next_key,
            commands::set_select_previous_key,
            commands::set_display_mode,
            commands::set_accent,
            commands::set_theme,
            commands::set_follow_system_theme,
            commands::apply_window_backdrop,
            commands::set_density,
            commands::sync_window_size,
            commands::set_config_directory,
            commands::export_config,
            commands::import_config,
            commands::open_config_directory,
            commands::hide_main_window,
            commands::read_icons,
        ])
        .run(tauri::generate_context!())?;

    Ok(())
}

fn report_startup_failure(error: &anyhow::Error) {
    platform::report_startup_failure(error);
}

/// Whether a command line asked the launcher to toggle its window. Used both
/// for the first instance (`deskrun --toggle`) and for the hand-off arguments
/// delivered to an already-running instance.
fn requests_toggle<I, S>(args: I) -> bool
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter()
        .any(|argument| argument.as_ref() == "--toggle")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn toggle_flag_is_matched_exactly() {
        assert!(requests_toggle(["deskrun", "--toggle"]));
        assert!(requests_toggle(["--toggle"]));
        assert!(!requests_toggle(["deskrun"]));
        assert!(!requests_toggle(["deskrun", "--toggle-extra"]));
        assert!(!requests_toggle(std::iter::empty::<&str>()));
    }
}
