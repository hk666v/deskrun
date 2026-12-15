use std::path::Path;

use tauri::{AppHandle, Manager, State};
use tauri_plugin_autostart::ManagerExt as AutostartExt;
use tauri_plugin_opener::OpenerExt;

use crate::{
    app_state::SharedState,
    builtin_tools::{self, BuiltinTool},
    discovery, hotkey, icons, launcher,
    models::{
        normalized_ui_scale, BootstrapData, CreateItemPayload, DiscoveryCandidate,
        DiscoveryCandidateImport, DiscoveryScanOptions, Group, LaunchItem, Settings,
        UpdateItemPayload,
    },
    platform::{self, DriveInfo},
    theme,
};

/// Reading the library clones every item and every group, which is not work for
/// the main thread — and a command without `async` runs there, stalling the
/// window behind a library of any size.
#[tauri::command]
pub async fn get_bootstrap_data(
    app: AppHandle,
    state: State<'_, SharedState>,
) -> Result<BootstrapData, String> {
    let shared = state.inner().clone();
    blocking(move || {
        let storage = shared.lock()?;
        bootstrap_data(&app, &storage)
    })
    .await
}

/// Runs a storage or icon task on the blocking pool.
///
/// Every mutation rewrites the whole `items.json` and fsyncs it, and icon work
/// encodes PNGs; left synchronous, that work ran on the main thread and stalled
/// the window (and every queued hotkey or tray callback) while it happened.
async fn blocking<T, F>(task: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|error| format!("background task failed: {error}"))?
}

#[tauri::command]
pub async fn create_item(
    state: State<'_, SharedState>,
    payload: CreateItemPayload,
) -> Result<LaunchItem, String> {
    let shared = state.inner().clone();
    blocking(move || {
        let mut storage = shared.lock()?;
        storage
            .create_item(payload)
            .map_err(|error| error.to_string())
    })
    .await
}

#[tauri::command]
pub async fn update_item(
    state: State<'_, SharedState>,
    payload: UpdateItemPayload,
) -> Result<LaunchItem, String> {
    let shared = state.inner().clone();
    blocking(move || {
        let mut storage = shared.lock()?;
        storage
            .update_item(payload)
            .map_err(|error| error.to_string())
    })
    .await
}

#[tauri::command]
pub async fn delete_item(state: State<'_, SharedState>, item_id: String) -> Result<(), String> {
    let shared = state.inner().clone();
    blocking(move || {
        let mut storage = shared.lock()?;
        storage
            .delete_item(&item_id)
            .map_err(|error| error.to_string())
    })
    .await
}

#[tauri::command]
pub async fn apply_bulk_action(
    state: State<'_, SharedState>,
    payload: crate::models::BulkUpdatePayload,
) -> Result<Vec<LaunchItem>, String> {
    let shared = state.inner().clone();
    blocking(move || {
        let mut storage = shared.lock()?;
        storage
            .apply_bulk(payload)
            .map_err(|error| format!("{error:#}"))
    })
    .await
}

#[tauri::command]
pub async fn reorder_items(
    state: State<'_, SharedState>,
    item_ids: Vec<String>,
) -> Result<Vec<LaunchItem>, String> {
    let shared = state.inner().clone();
    blocking(move || {
        let mut storage = shared.lock()?;
        storage
            .reorder_items(item_ids)
            .map_err(|error| error.to_string())
    })
    .await
}

#[tauri::command]
pub async fn create_group(
    state: State<'_, SharedState>,
    name: String,
    parent_id: Option<String>,
) -> Result<Group, String> {
    let shared = state.inner().clone();
    blocking(move || {
        let mut storage = shared.lock()?;
        storage
            .create_group(name, parent_id)
            .map_err(|error| error.to_string())
    })
    .await
}

#[tauri::command]
pub async fn rename_group(
    state: State<'_, SharedState>,
    group_id: String,
    name: String,
) -> Result<Vec<Group>, String> {
    let shared = state.inner().clone();
    blocking(move || {
        let mut storage = shared.lock()?;
        storage
            .rename_group(&group_id, name)
            .map_err(|error| error.to_string())
    })
    .await
}

#[tauri::command]
pub async fn delete_group(
    state: State<'_, SharedState>,
    group_id: String,
) -> Result<Vec<Group>, String> {
    let shared = state.inner().clone();
    blocking(move || {
        let mut storage = shared.lock()?;
        storage
            .delete_group(&group_id)
            .map_err(|error| error.to_string())
    })
    .await
}

/// Moves a group inside another one, or back to the top level, at a chosen place
/// among its new siblings.
#[tauri::command]
pub async fn move_group(
    state: State<'_, SharedState>,
    group_id: String,
    parent_id: Option<String>,
    before_id: Option<String>,
) -> Result<Vec<Group>, String> {
    let shared = state.inner().clone();
    blocking(move || {
        let mut storage = shared.lock()?;
        storage
            .move_group(&group_id, parent_id, before_id)
            .map_err(|error| error.to_string())
    })
    .await
}

#[tauri::command]
pub async fn import_paths(
    state: State<'_, SharedState>,
    paths: Vec<String>,
) -> Result<Vec<LaunchItem>, String> {
    let shared = state.inner().clone();

    blocking(move || {
        let (mut drafts, icons_dir) = {
            let storage = shared.lock()?;
            let drafts = storage
                .plan_import_paths(&paths)
                .map_err(|error| format!("{error:#}"))?;
            (drafts, storage.icons_dir.clone())
        };

        // Icon extraction and PNG encoding per path is the slow half of an
        // import, and it runs with the lock released: holding it across eighty
        // files froze the window, and queued the hotkey and tray callbacks
        // behind it, for as long as the folder took to read.
        icons::resolve_icons(&mut drafts, &icons_dir).map_err(|error| format!("{error:#}"))?;

        let mut storage = shared.lock()?;
        storage
            .commit_import(drafts)
            .map_err(|error| format!("{error:#}"))
    })
    .await
}

#[tauri::command]
pub async fn scan_discovery_candidates(
    state: State<'_, SharedState>,
    options: DiscoveryScanOptions,
) -> Result<Vec<DiscoveryCandidate>, String> {
    // Take the snapshot the scan needs, then release the lock. Holding it across
    // the scan meant a registry walk plus recursive directory listings froze the
    // window and queued the hotkey and tray callbacks behind it.
    let existing_targets = {
        let storage = state.lock()?;
        storage.discovery_target_keys()
    };

    // Registry and filesystem reads are blocking syscalls, so keep them off the
    // async worker pool as well as the main thread.
    tauri::async_runtime::spawn_blocking(move || discovery::scan(&existing_targets, &options))
        .await
        .map_err(|error| format!("discovery scan task failed: {error}"))?
        .map_err(|error| format!("{error:#}"))
}

#[tauri::command]
pub async fn import_discovery_candidates(
    state: State<'_, SharedState>,
    candidates: Vec<DiscoveryCandidateImport>,
) -> Result<Vec<LaunchItem>, String> {
    let shared = state.inner().clone();

    blocking(move || {
        let (mut drafts, icons_dir) = {
            let storage = shared.lock()?;
            let drafts = storage
                .plan_import_candidates(candidates)
                .map_err(|error| format!("{error:#}"))?;
            (drafts, storage.icons_dir.clone())
        };

        icons::resolve_icons(&mut drafts, &icons_dir).map_err(|error| format!("{error:#}"))?;

        let mut storage = shared.lock()?;
        storage
            .commit_import(drafts)
            .map_err(|error| format!("{error:#}"))
    })
    .await
}

/// `runtime_args` is what the prompt collected when the item asks for one.
#[tauri::command]
pub async fn launch_item(
    app: AppHandle,
    state: State<'_, SharedState>,
    item_id: String,
    runtime_args: Option<String>,
) -> Result<LaunchItem, String> {
    let shared = state.inner().clone();
    blocking(move || run_item(&app, &shared, &item_id, false, runtime_args.as_deref())).await
}

/// Launches an item elevated for this one run, whatever the item's own setting
/// says. Windows will show the UAC prompt.
#[tauri::command]
pub async fn launch_item_as_admin(
    app: AppHandle,
    state: State<'_, SharedState>,
    item_id: String,
    runtime_args: Option<String>,
) -> Result<LaunchItem, String> {
    let shared = state.inner().clone();
    blocking(move || run_item(&app, &shared, &item_id, true, runtime_args.as_deref())).await
}

/// The platform tools the launcher can open without the user adding anything.
#[tauri::command]
pub async fn list_builtin_tools() -> Result<Vec<BuiltinTool>, String> {
    Ok(builtin_tools::available_tools())
}

/// Opens one of the built-in tools. An unknown id is refused rather than
/// handed to the shell.
#[tauri::command]
pub async fn launch_builtin_tool(
    app: AppHandle,
    state: State<'_, SharedState>,
    tool_id: String,
) -> Result<(), String> {
    let tool =
        builtin_tools::find(&tool_id).ok_or_else(|| format!("unknown built-in tool: {tool_id}"))?;

    // A declined UAC prompt comes back as an error, so the window must stay put
    // to show it rather than hiding as if the tool had opened.
    launcher::launch_builtin(&app, &tool).map_err(|error| format!("{error:#}"))?;
    close_after_launch(&app, state.inner())
}

/// The drives that are ready to be opened right now. Asked again every time the
/// view is shown: one can be plugged in or taken out while the launcher runs.
#[tauri::command]
pub async fn list_drives() -> Result<Vec<DriveInfo>, String> {
    Ok(platform::list_drives())
}

/// Opens a drive's root in the file manager. The id is looked up against what
/// the OS reports now, so a drive that has gone since the list was drawn is an
/// error rather than a path the interface made up.
#[tauri::command]
pub async fn open_drive(
    app: AppHandle,
    state: State<'_, SharedState>,
    drive_id: String,
) -> Result<(), String> {
    let drive = platform::list_drives()
        .into_iter()
        .find(|drive| drive.id == drive_id)
        .ok_or_else(|| format!("unknown drive: {drive_id}"))?;

    launcher::open_path(&app, &drive.path).map_err(|error| format!("{error:#}"))?;
    close_after_launch(&app, state.inner())
}

/// Puts the window away after something has been opened, when the setting says
/// so. Shared by the things that are not library items.
fn close_after_launch(app: &AppHandle, state: &SharedState) -> Result<(), String> {
    let close_on_launch = state.lock()?.settings().close_on_launch;
    if close_on_launch {
        let _ = hotkey::hide_main_window(app);
    }
    Ok(())
}

/// Whether an item's target is gone from disk. Asked after a launch has already
/// failed, to tell "this was uninstalled" apart from the rest of what can go
/// wrong — the frontend offers to delete the item only for that case.
#[tauri::command]
pub async fn item_target_gone(
    state: State<'_, SharedState>,
    item_id: String,
) -> Result<bool, String> {
    let shared = state.inner().clone();
    blocking(move || {
        let storage = shared.lock()?;
        let item = storage
            .get_item(&item_id)
            .ok_or_else(|| "launch item not found".to_string())?;

        Ok(launcher::target_is_gone(&item.kind, &item.target))
    })
    .await
}

fn run_item(
    app: &AppHandle,
    state: &SharedState,
    item_id: &str,
    force_admin: bool,
    answer: Option<&str>,
) -> Result<LaunchItem, String> {
    let (item, close_on_launch) = {
        let storage = state.lock()?;
        let item = storage
            .get_item(item_id)
            .ok_or_else(|| "launch item not found".to_string())?;
        (item, storage.settings().close_on_launch)
    };

    // A declined UAC prompt comes back as an error, so the window must stay put
    // to show it rather than hiding as if the item had launched.
    launcher::launch(app, &item, force_admin, answer).map_err(|error| format!("{error:#}"))?;

    let updated = {
        let mut storage = state.lock()?;
        storage
            .record_launch(item_id)
            .map_err(|error| format!("{error:#}"))?
    };
    if close_on_launch {
        let _ = hotkey::hide_main_window(app);
    }
    Ok(updated)
}

#[tauri::command]
pub async fn duplicate_item(
    state: State<'_, SharedState>,
    item_id: String,
) -> Result<LaunchItem, String> {
    let shared = state.inner().clone();
    blocking(move || {
        let mut storage = shared.lock()?;
        storage
            .duplicate_item(&item_id)
            .map_err(|error| format!("{error:#}"))
    })
    .await
}

#[tauri::command]
pub async fn toggle_favorite(
    state: State<'_, SharedState>,
    item_id: String,
    favorite: bool,
) -> Result<LaunchItem, String> {
    let shared = state.inner().clone();
    blocking(move || {
        let mut storage = shared.lock()?;
        storage
            .toggle_favorite(&item_id, favorite)
            .map_err(|error| error.to_string())
    })
    .await
}

#[tauri::command]
pub async fn set_hotkey(
    app: AppHandle,
    state: State<'_, SharedState>,
    hotkey: String,
) -> Result<Settings, String> {
    // Register before persisting. If the new combination is refused, the old one
    // is still live and settings.json still records it, so the launcher stays
    // reachable and a restart is not required to recover.
    let previous = {
        let storage = state.lock()?;
        storage.settings().hotkey.clone()
    };
    hotkey::register_hotkey(&app, Some(&previous), &hotkey)
        .map_err(|error| format!("{error:#}"))?;

    // Registering is the part that belongs on the main thread; the write that
    // follows is an fsync, and is not.
    let shared = state.inner().clone();
    blocking(move || {
        let mut storage = shared.lock()?;
        storage
            .set_hotkey(hotkey)
            .map_err(|error| format!("{error:#}"))?;
        Ok(storage.settings().clone())
    })
    .await
}

#[tauri::command]
pub async fn set_launch_on_startup(
    app: AppHandle,
    state: State<'_, SharedState>,
    enabled: bool,
) -> Result<Settings, String> {
    // The registry write is the half that can fail, so it goes first: a refused
    // login item must not leave a setting on disk the registry does not have.
    set_autolaunch(&app, enabled)?;

    update_settings(state, move |storage| storage.set_launch_on_startup(enabled)).await
}

#[tauri::command]
pub async fn set_close_on_launch(
    state: State<'_, SharedState>,
    close_on_launch: bool,
) -> Result<Settings, String> {
    update_settings(state, move |storage| {
        storage.set_close_on_launch(close_on_launch)
    })
    .await
}

#[tauri::command]
pub async fn set_follow_cursor_monitor(
    state: State<'_, SharedState>,
    follow: bool,
) -> Result<Settings, String> {
    update_settings(state, move |storage| {
        storage.set_follow_cursor_monitor(follow)
    })
    .await
}

#[tauri::command]
pub async fn set_ui_scale(
    app: AppHandle,
    state: State<'_, SharedState>,
    scale: f64,
) -> Result<Settings, String> {
    let normalized = normalized_ui_scale(scale);

    // The zoom is the fallible half, so it goes first: a window that refuses it
    // must not leave a size on disk that the interface never actually took.
    hotkey::apply_ui_scale(&app, normalized).map_err(|error| error.to_string())?;

    update_settings(state, move |storage| storage.set_ui_scale(normalized)).await
}

#[tauri::command]
pub async fn set_sidebar_collapsed(
    state: State<'_, SharedState>,
    collapsed: bool,
) -> Result<Settings, String> {
    update_settings(state, move |storage| {
        storage.set_sidebar_collapsed(collapsed)
    })
    .await
}

#[tauri::command]
pub async fn set_focus_search_key(
    state: State<'_, SharedState>,
    value: String,
) -> Result<Settings, String> {
    update_settings(state, move |storage| storage.set_focus_search_key(value)).await
}

#[tauri::command]
pub async fn set_toggle_sidebar_key(
    state: State<'_, SharedState>,
    value: String,
) -> Result<Settings, String> {
    update_settings(state, move |storage| storage.set_toggle_sidebar_key(value)).await
}

#[tauri::command]
pub async fn set_select_next_key(
    state: State<'_, SharedState>,
    value: String,
) -> Result<Settings, String> {
    update_settings(state, move |storage| storage.set_select_next_key(value)).await
}

#[tauri::command]
pub async fn set_select_previous_key(
    state: State<'_, SharedState>,
    value: String,
) -> Result<Settings, String> {
    update_settings(state, move |storage| storage.set_select_previous_key(value)).await
}

#[tauri::command]
pub async fn set_display_mode(
    state: State<'_, SharedState>,
    display_mode: String,
) -> Result<Settings, String> {
    update_settings(state, move |storage| storage.set_display_mode(display_mode)).await
}

#[tauri::command]
pub async fn set_accent(state: State<'_, SharedState>, accent: String) -> Result<Settings, String> {
    update_settings(state, move |storage| storage.set_accent(accent)).await
}

/// Stores the chosen theme. The backdrop is not applied here: the theme on
/// screen can be a different one — it follows the system when it is told to —
/// and the interface calls `apply_window_backdrop` with whatever it is showing.
#[tauri::command]
pub async fn set_theme(state: State<'_, SharedState>, theme: String) -> Result<Settings, String> {
    update_settings(state, move |storage| storage.set_theme(theme)).await
}

#[tauri::command]
pub async fn set_follow_system_theme(
    state: State<'_, SharedState>,
    follow: bool,
) -> Result<Settings, String> {
    update_settings(state, move |storage| {
        storage.set_follow_system_theme(follow)
    })
    .await
}

/// Paints the backdrop the theme on screen asks for, or clears the one a
/// previous theme left, and answers whether one is now in place. Applying an
/// effect reports no failure of its own, so the answer comes from what this
/// machine supports.
#[tauri::command]
pub async fn apply_window_backdrop(app: AppHandle, theme: String) -> Result<bool, String> {
    Ok(theme::apply_backdrop(&app, &theme))
}

#[tauri::command]
pub async fn set_density(
    state: State<'_, SharedState>,
    density: String,
) -> Result<Settings, String> {
    update_settings(state, move |storage| storage.set_density(density)).await
}

/// Every settings write has the same shape: take the lock, change one field,
/// rewrite the document with an fsync, hand back the settings. Running it on
/// the blocking pool is what keeps that fsync off the main thread, where a
/// command without `async` would otherwise run it.
async fn update_settings<F>(state: State<'_, SharedState>, change: F) -> Result<Settings, String>
where
    F: FnOnce(&mut crate::storage::StorageState) -> anyhow::Result<()> + Send + 'static,
{
    let shared = state.inner().clone();
    blocking(move || {
        let mut storage = shared.lock()?;
        change(&mut storage).map_err(|error| format!("{error:#}"))?;
        Ok(storage.settings().clone())
    })
    .await
}

/// Records the size the user dragged the window to. Returns only the settings,
/// since nothing else can have changed and this runs while the mouse is moving.
#[tauri::command]
pub async fn sync_window_size(
    app: AppHandle,
    state: State<'_, SharedState>,
    width: u32,
    height: u32,
) -> Result<Settings, String> {
    let limits =
        hotkey::sync_window_size(&app, width, height).map_err(|error| format!("{error:#}"))?;

    let shared = state.inner().clone();
    blocking(move || {
        let mut storage = shared.lock()?;
        storage
            .set_window_size(width, height, &limits)
            .map_err(|error| format!("{error:#}"))?;
        Ok(storage.settings().clone())
    })
    .await
}

/// Moves the config to another folder. The copy runs without the storage lock,
/// which is what used to freeze the window for the length of an icon folder.
#[tauri::command]
pub async fn set_config_directory(
    app: AppHandle,
    state: State<'_, SharedState>,
    path: Option<String>,
) -> Result<BootstrapData, String> {
    let shared = state.inner().clone();
    let reload_app = app.clone();

    blocking(move || {
        let plan = {
            let storage = shared.lock()?;
            storage
                .plan_relocation(path.as_deref())
                .map_err(|error| error.to_string())?
        };
        if let Some(plan) = plan {
            plan.execute().map_err(|error| error.to_string())?;
        }

        // Re-read from wherever the data now lives; the lock is only held for
        // this last, small step.
        let next =
            crate::storage::StorageState::load(&reload_app).map_err(|error| error.to_string())?;
        let mut storage = shared.lock()?;
        *storage = next;
        Ok::<(), String>(())
    })
    .await?;

    let storage = state.lock()?;
    bootstrap_data(&app, &storage)
}

#[tauri::command]
pub async fn export_config(
    state: State<'_, SharedState>,
    destination_dir: String,
) -> Result<String, String> {
    // Snapshot under the lock, copy outside it.
    let snapshot = {
        let storage = state.lock()?;
        storage.export_snapshot()
    };

    blocking(move || {
        snapshot
            .write_to(&destination_dir)
            .map(|path| path.to_string_lossy().to_string())
            .map_err(|error| error.to_string())
    })
    .await
}

#[tauri::command]
pub async fn import_config(
    app: AppHandle,
    state: State<'_, SharedState>,
    source_dir: String,
) -> Result<BootstrapData, String> {
    // Reading the import and copying its icons touches nothing live, so it runs
    // without the lock and off the main thread.
    let shared = state.inner().clone();
    let prepared = blocking(move || {
        let data_dir = {
            let storage = shared.lock()?;
            storage.current_data_dir().to_path_buf()
        };
        crate::storage::prepare_import(&data_dir, &source_dir).map_err(|error| format!("{error:#}"))
    })
    .await?;

    let (previous_hotkey, imported_settings) = {
        let mut storage = state.lock()?;
        let previous = storage.settings().hotkey.clone();
        storage
            .apply_import(prepared)
            .map_err(|error| format!("{error:#}"))?;
        (previous, storage.settings().clone())
    };

    // An imported config carries its own hotkey. Claim it while the current
    // binding is still live; if it is refused, restore the previous one so
    // settings.json never claims a hotkey that is not actually registered.
    if let Err(error) =
        hotkey::register_hotkey(&app, Some(&previous_hotkey), &imported_settings.hotkey)
    {
        let mut storage = state.lock()?;
        storage
            .set_hotkey(previous_hotkey)
            .map_err(|error| format!("{error:#}"))?;
        return Err(format!("{error:#}"));
    }

    hotkey::apply_window_size(
        &app,
        imported_settings.window_width,
        imported_settings.window_height,
    )
    .map_err(|error| format!("{error:#}"))?;

    let mut storage = state.lock()?;
    apply_launch_on_startup(&app, &mut storage, imported_settings.launch_on_startup)?;
    bootstrap_data(&app, &storage)
}

#[tauri::command]
pub fn open_config_directory(app: AppHandle, state: State<'_, SharedState>) -> Result<(), String> {
    // Copy the path out and drop the lock before touching the shell — holding it
    // across the spawn blocks the hotkey and tray callbacks for no reason.
    let directory = {
        let storage = state.lock()?;
        storage.current_data_dir().to_string_lossy().to_string()
    };

    app.opener()
        .open_path(directory, None::<&str>)
        .map_err(|error| format!("{error:#}"))
}

#[tauri::command]
pub fn hide_main_window(app: AppHandle) -> Result<(), String> {
    hotkey::hide_main_window(&app).map_err(|error| format!("{error:#}"))
}

/// Returns cached icons as `data:` URLs, in one round trip.
///
/// A grid asks for a dozen icons at once, and one command per icon serialized
/// those requests on the IPC channel. The asset protocol is not enabled in this
/// build, so `convertFileSrc` handed the webview URLs it could not load and
/// every icon fell back to a text label. Going through a command keeps the icon
/// folder private: only files that resolve inside it are served.
///
/// A path that is missing or outside the folder comes back as `None` rather
/// than failing the whole batch.
#[tauri::command]
pub async fn read_icons(
    state: State<'_, SharedState>,
    icon_paths: Vec<String>,
) -> Result<Vec<(String, Option<String>)>, String> {
    let shared = state.inner().clone();
    blocking(move || {
        let icons_dir = {
            let storage = shared.lock()?;
            storage.icons_dir.clone()
        };

        let canonical_root = icons_dir
            .canonicalize()
            .map_err(|error| format!("{error:#}"))?;

        let icons: Vec<(String, Option<String>)> = icon_paths
            .into_iter()
            .map(|icon_path| {
                let data_url = read_icon_data_url(&canonical_root, &icon_path).ok();
                (icon_path, data_url)
            })
            .collect();

        Ok(icons)
    })
    .await
}

fn read_icon_data_url(canonical_root: &Path, icon_path: &str) -> Result<String, String> {
    use base64::Engine as _;

    let canonical_icon = std::path::PathBuf::from(icon_path)
        .canonicalize()
        .map_err(|error| format!("{error:#}"))?;

    if !canonical_icon.starts_with(canonical_root) {
        return Err("icon path is outside the icon cache".to_string());
    }

    let bytes = std::fs::read(&canonical_icon).map_err(|error| format!("{error:#}"))?;
    Ok(format!(
        "data:{};base64,{}",
        icon_mime(&canonical_icon),
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

/// The media type the webview has to be told. The cache itself only holds PNGs,
/// but a custom icon can be a JPEG, an ICO or a WebP, and labelling those
/// `image/png` made them fail to render with no hint as to why.
fn icon_mime(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| extension.to_ascii_lowercase())
        .as_deref()
    {
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("svg") => "image/svg+xml",
        Some("ico") => "image/x-icon",
        Some("bmp") => "image/bmp",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        _ => "image/png",
    }
}

pub fn apply_launch_on_startup(
    app: &AppHandle,
    storage: &mut crate::storage::StorageState,
    enabled: bool,
) -> Result<(), String> {
    set_autolaunch(app, enabled)?;
    storage
        .set_launch_on_startup(enabled)
        .map_err(|error| error.to_string())
}

/// The registry half of the login item, on its own so the command can do it
/// before the storage write rather than under the lock.
fn set_autolaunch(app: &AppHandle, enabled: bool) -> Result<(), String> {
    if enabled {
        app.autolaunch().enable().map_err(|error| error.to_string())
    } else {
        app.autolaunch()
            .disable()
            .map_err(|error| error.to_string())
    }
}

#[tauri::command]
pub async fn acknowledge_item(
    state: State<'_, SharedState>,
    item_id: String,
) -> Result<(), String> {
    let shared = state.inner().clone();
    blocking(move || {
        let mut storage = shared.lock()?;
        storage
            .acknowledge_item(&item_id)
            .map_err(|error| error.to_string())
    })
    .await
}

fn bootstrap_data(
    app: &AppHandle,
    storage: &crate::storage::StorageState,
) -> Result<BootstrapData, String> {
    let mut data = storage.bootstrap();
    // Two things can be worth saying at startup — a hotkey somebody else owns
    // and a config document that had to be moved aside — and neither is a
    // reason to hide the other.
    if let Some(warning) = app
        .try_state::<SharedState>()
        .and_then(|state| state.startup_warning())
    {
        data.startup_warning = Some(match data.startup_warning.take() {
            Some(existing) => format!("{existing} {warning}"),
            None => warning,
        });
    }
    Ok(data)
}
