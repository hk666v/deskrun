import { invoke } from "@tauri-apps/api/core";
import type {
  BootstrapData,
  BulkActionPayload,
  BuiltinTool,
  CreateItemPayload,
  DiscoveryCandidate,
  DiscoveryScanOptions,
  DriveInfo,
  Group,
  LaunchItem,
  Settings,
  UpdateItemPayload,
} from "../types";

export function getBootstrapData() {
  return invoke<BootstrapData>("get_bootstrap_data");
}

export function createItem(payload: CreateItemPayload) {
  return invoke<LaunchItem>("create_item", { payload });
}

export function updateItem(payload: UpdateItemPayload) {
  return invoke<LaunchItem>("update_item", { payload });
}

export function deleteItem(itemId: string) {
  return invoke<void>("delete_item", { itemId });
}

export function reorderItems(itemIds: string[]) {
  return invoke<LaunchItem[]>("reorder_items", { itemIds });
}

/// One change applied to many items in a single write; answers with the whole
/// library, because a move renumbers the groups it touched.
export function applyBulkAction(payload: BulkActionPayload) {
  return invoke<LaunchItem[]>("apply_bulk_action", { payload });
}

export function createGroup(name: string, parentId: string | null = null) {
  return invoke<Group>("create_group", { name, parentId });
}

export function renameGroup(groupId: string, name: string) {
  return invoke<Group[]>("rename_group", { groupId, name });
}

export function deleteGroup(groupId: string) {
  return invoke<Group[]>("delete_group", { groupId });
}

/// Puts a group inside another one, or back at the top level, at a chosen place
/// among its new siblings. `beforeId` of null means last.
export function moveGroup(
  groupId: string,
  parentId: string | null,
  beforeId: string | null,
) {
  return invoke<Group[]>("move_group", { groupId, parentId, beforeId });
}

/// `runtimeArgs` is what the prompt collected when the item asks for one.
export function launchItem(itemId: string, runtimeArgs?: string) {
  return invoke<LaunchItem>("launch_item", { itemId, runtimeArgs: runtimeArgs ?? null });
}

/// Elevates for this one run regardless of the item's own setting, so a UAC
/// prompt appears even for something normally launched unelevated.
export function launchItemAsAdmin(itemId: string, runtimeArgs?: string) {
  return invoke<LaunchItem>("launch_item_as_admin", {
    itemId,
    runtimeArgs: runtimeArgs ?? null,
  });
}

/// The Windows tools the launcher can open without the user adding anything.
export function listBuiltinTools() {
  return invoke<BuiltinTool[]>("list_builtin_tools");
}

/// Opens one of those tools. Windows shows the UAC prompt for the ones that ask
/// for elevation, and a refusal comes back as an error.
export function launchBuiltinTool(toolId: string) {
  return invoke<void>("launch_builtin_tool", { toolId });
}

/// The drives that are ready to be opened right now. Never cached: one can be
/// plugged in or taken out while the launcher is running.
export function listDrives() {
  return invoke<DriveInfo[]>("list_drives");
}

/// Opens a drive's root in the file manager. The backend looks the id up against
/// what the OS reports now, so a drive that has gone is an error.
export function openDrive(driveId: string) {
  return invoke<void>("open_drive", { driveId });
}

/// Whether the item's target is no longer on disk. Asked after a launch has
/// failed, to tell "this was uninstalled" from everything else.
export function itemTargetGone(itemId: string) {
  return invoke<boolean>("item_target_gone", { itemId });
}

export function duplicateItem(itemId: string) {
  return invoke<LaunchItem>("duplicate_item", { itemId });
}

export function toggleFavorite(itemId: string, favorite: boolean) {
  return invoke<LaunchItem>("toggle_favorite", { itemId, favorite });
}

/// Marks an imported item as looked at, so only its first launch is confirmed.
export function acknowledgeItem(itemId: string) {
  return invoke<void>("acknowledge_item", { itemId });
}

export function importPaths(paths: string[]) {
  return invoke<LaunchItem[]>("import_paths", { paths });
}

export function scanDiscoveryCandidates(options: DiscoveryScanOptions) {
  return invoke<DiscoveryCandidate[]>("scan_discovery_candidates", { options });
}

export function importDiscoveryCandidates(candidates: Array<Pick<DiscoveryCandidate, "name" | "kind" | "target">>) {
  return invoke<LaunchItem[]>("import_discovery_candidates", { candidates });
}

export function setHotkey(hotkey: string) {
  return invoke<Settings>("set_hotkey", { hotkey });
}

export function setLaunchOnStartup(enabled: boolean) {
  return invoke<Settings>("set_launch_on_startup", { enabled });
}

export function setCloseOnLaunch(closeOnLaunch: boolean) {
  return invoke<Settings>("set_close_on_launch", { closeOnLaunch });
}

export function setFollowCursorMonitor(follow: boolean) {
  return invoke<Settings>("set_follow_cursor_monitor", { follow });
}

export function setUiScale(scale: number) {
  return invoke<Settings>("set_ui_scale", { scale });
}

export function setSidebarCollapsed(collapsed: boolean) {
  return invoke<Settings>("set_sidebar_collapsed", { collapsed });
}

/// The key that returns the caret to the search field, written as "Ctrl+S".
export function setFocusSearchKey(value: string) {
  return invoke<Settings>("set_focus_search_key", { value });
}

/// The key that shows or hides the group column, written as "Ctrl+O".
export function setToggleSidebarKey(value: string) {
  return invoke<Settings>("set_toggle_sidebar_key", { value });
}

export function setSelectNextKey(value: string) {
  return invoke<Settings>("set_select_next_key", { value });
}

export function setSelectPreviousKey(value: string) {
  return invoke<Settings>("set_select_previous_key", { value });
}

export function setDisplayMode(displayMode: "grid" | "list") {
  return invoke<Settings>("set_display_mode", { displayMode });
}

export function setAccent(accent: Settings["accent"]) {
  return invoke<Settings>("set_accent", { accent });
}

export function setDensity(density: Settings["density"]) {
  return invoke<Settings>("set_density", { density });
}

export function setTheme(theme: Settings["theme"]) {
  return invoke<Settings>("set_theme", { theme });
}

export function setFollowSystemTheme(follow: boolean) {
  return invoke<Settings>("set_follow_system_theme", { follow });
}

/// Paints the backdrop the theme on screen asks for, or clears the one a
/// previous theme left, and answers whether one is now in place. The interface
/// calls this with the theme it is showing, which is not always the stored one:
/// it follows the system when it is told to.
export function applyWindowBackdrop(theme: Settings["theme"]) {
  return invoke<boolean>("apply_window_backdrop", { theme });
}

export function syncWindowSize(width: number, height: number) {
  return invoke<Settings>("sync_window_size", { width, height });
}

export function setConfigDirectory(path: string | null) {
  return invoke<BootstrapData>("set_config_directory", { path });
}

export function exportConfig(destinationDir: string) {
  return invoke<string>("export_config", { destinationDir });
}

export function importConfig(sourceDir: string) {
  return invoke<BootstrapData>("import_config", { sourceDir });
}

export function openConfigDirectory() {
  return invoke<void>("open_config_directory");
}

export function hideMainWindow() {
  return invoke<void>("hide_main_window");
}

/// Reads several cached icons in one round trip. Each entry is the path that
/// was asked for and its `data:` URL, or null when that file was unusable.
export function readIcons(iconPaths: string[]) {
  return invoke<Array<[string, string | null]>>("read_icons", { iconPaths });
}
