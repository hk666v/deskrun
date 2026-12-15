use std::{
    collections::{HashMap, HashSet},
    fs,
    io::Write,
    path::{Path, PathBuf},
};

use anyhow::{anyhow, Context, Result};
use chrono::Utc;
use tauri::{AppHandle, Manager};
use uuid::Uuid;

use crate::{
    icons,
    models::{
        kind_for_extension, normalized_accent, normalized_density, normalized_select_key,
        normalized_shortcut, normalized_tags, normalized_theme, normalized_ui_scale, BootstrapData,
        BulkUpdatePayload, ConfigDirectoryInfo, CreateItemPayload, DiscoveryCandidateImport, Group,
        IconSource, LaunchItem, LaunchItemKind, LaunchStep, PersistedItems, Settings, StepKind,
        UpdateItemPayload, WindowSizeLimits, DEFAULT_FOCUS_SEARCH_KEY, DEFAULT_TOGGLE_SIDEBAR_KEY,
    },
};

pub struct StorageState {
    default_data_dir: PathBuf,
    data_dir: PathBuf,
    config_location_path: PathBuf,
    pub icons_dir: PathBuf,
    items_path: PathBuf,
    settings_path: PathBuf,
    items_data: PersistedItems,
    settings: Settings,
    /// Whether `settings` has moved since the last write. Window moves mutate it
    /// constantly, and a launcher is hidden dozens of times a day; this is what
    /// keeps a hide from rewriting the file when nothing changed.
    settings_dirty: bool,
    /// Something a document could not be read, and where it was put instead.
    /// A quarantined `items.json` means an empty library, which is not a thing
    /// to discover silently.
    load_warning: Option<String>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct ConfigLocationFile {
    custom_data_dir: Option<String>,
}

/// Everything an export copies, cloned under the storage lock. The directory
/// copy itself then runs without it, so the hotkey and tray callbacks are not
/// queued behind a few hundred icon files.
pub struct ExportSnapshot {
    items_data: PersistedItems,
    settings: Settings,
    icons_dir: PathBuf,
}

impl ExportSnapshot {
    pub fn write_to(&self, destination_root: &str) -> Result<PathBuf> {
        let destination_root = PathBuf::from(destination_root.trim());
        if destination_root.as_os_str().is_empty() {
            return Err(anyhow!("export destination cannot be empty"));
        }

        fs::create_dir_all(&destination_root).with_context(|| {
            format!(
                "failed to create export destination {}",
                destination_root.display()
            )
        })?;

        let export_dir = unique_export_dir(&destination_root);
        let export_icons_dir = export_dir.join("icons");
        fs::create_dir_all(&export_icons_dir).with_context(|| {
            format!(
                "failed to create export icons directory {}",
                export_icons_dir.display()
            )
        })?;

        let mut items_data = self.items_data.clone();
        remap_icon_paths(&mut items_data.items, &export_icons_dir);
        write_json(&export_dir.join("items.json"), &items_data)?;
        write_json(&export_dir.join("settings.json"), &self.settings)?;
        copy_directory_contents(&self.icons_dir, &export_icons_dir)?;

        Ok(export_dir)
    }
}

/// An import whose documents are parsed and whose icons are copied into a
/// staging folder, but which has not touched the live directory yet.
pub struct PreparedImport {
    items_data: PersistedItems,
    settings: Settings,
    staging_dir: PathBuf,
}

/// Reads an import and stages its icons next to the live folder. Nothing the app
/// is using changes here, so this is safe to run without the storage lock.
pub fn prepare_import(data_dir: &Path, source_dir: &str) -> Result<PreparedImport> {
    let source_dir = PathBuf::from(source_dir.trim());
    if source_dir.as_os_str().is_empty() {
        return Err(anyhow!("import source cannot be empty"));
    }

    // Importing the live data directory would clear the icons folder and then
    // copy it back from the directory that was just emptied — losing every icon
    // and leaving items pointing at files that no longer exist.
    if same_directory(&source_dir, data_dir) {
        return Err(anyhow!(
            "the import source is the folder DeskRun is already using"
        ));
    }

    let items_path = source_dir.join("items.json");
    let settings_path = source_dir.join("settings.json");
    let icons_dir = source_dir.join("icons");

    let mut notices = Vec::new();
    let items_data = read_json::<PersistedItems>(&items_path, &mut notices)?
        .ok_or_else(|| anyhow!("items.json was not found in {}", source_dir.display()))?;
    let settings = read_json::<Settings>(&settings_path, &mut notices)?
        .ok_or_else(|| anyhow!("settings.json was not found in {}", source_dir.display()))?;

    fs::create_dir_all(data_dir).context("failed to create data directory")?;

    // Stage the icons first and only swap them in once the copy succeeded, so a
    // failed import cannot wipe the icons already on disk.
    let staging_dir = data_dir.join("icons.importing");
    let _ = fs::remove_dir_all(&staging_dir);
    fs::create_dir_all(&staging_dir).context("failed to create staging directory")?;
    copy_directory_contents(&icons_dir, &staging_dir)?;

    Ok(PreparedImport {
        items_data,
        settings,
        staging_dir,
    })
}

/// What a relocation has to write, cloned under the storage lock so the copy
/// can run without it.
pub struct RelocationPlan {
    icons_dir: PathBuf,
    next_dir: PathBuf,
    next_icons_dir: PathBuf,
    items_data: PersistedItems,
    settings: Settings,
    config_location_path: PathBuf,
    next_location: ConfigLocationFile,
}

impl RelocationPlan {
    pub fn execute(&self) -> Result<()> {
        fs::create_dir_all(&self.next_dir).with_context(|| {
            format!(
                "failed to create config directory {}",
                self.next_dir.display()
            )
        })?;

        fs::create_dir_all(&self.next_icons_dir).with_context(|| {
            format!(
                "failed to create icons directory in {}",
                self.next_icons_dir.display()
            )
        })?;

        let mut items_data = self.items_data.clone();
        remap_icon_paths(&mut items_data.items, &self.next_icons_dir);
        write_json(&self.next_dir.join("items.json"), &items_data)?;
        write_json(&self.next_dir.join("settings.json"), &self.settings)?;
        copy_directory_contents(&self.icons_dir, &self.next_icons_dir)?;

        if self.next_location.custom_data_dir.is_some() {
            write_json(&self.config_location_path, &self.next_location)?;
        } else {
            let _ = fs::remove_file(&self.config_location_path);
        }

        Ok(())
    }
}

impl StorageState {
    pub fn load(app: &AppHandle) -> Result<Self> {
        let default_data_dir = app
            .path()
            .app_data_dir()
            .context("failed to resolve app data directory")?;
        fs::create_dir_all(&default_data_dir).context("failed to create app data directory")?;
        let config_location_path = default_data_dir.join("config-location.json");
        let mut notices = Vec::new();
        let location_file = read_json::<ConfigLocationFile>(&config_location_path, &mut notices)?
            .unwrap_or_default();
        let data_dir = location_file
            .custom_data_dir
            .as_deref()
            .map(PathBuf::from)
            .filter(|path| !path.as_os_str().is_empty())
            .unwrap_or_else(|| default_data_dir.clone());
        let icons_dir = data_dir.join("icons");
        let items_path = data_dir.join("items.json");
        let settings_path = data_dir.join("settings.json");

        fs::create_dir_all(&data_dir).context("failed to create data directory")?;
        fs::create_dir_all(&icons_dir).context("failed to create icons directory")?;

        let items_data =
            read_json::<PersistedItems>(&items_path, &mut notices)?.unwrap_or_default();
        let settings = read_json::<Settings>(&settings_path, &mut notices)?.unwrap_or_default();
        let items_existed = items_path.exists();
        let settings_existed = settings_path.exists();

        let mut storage = Self {
            default_data_dir,
            data_dir,
            config_location_path,
            icons_dir,
            items_path,
            settings_path,
            items_data,
            settings,
            settings_dirty: false,
            load_warning: (!notices.is_empty()).then(|| notices.join(" ")),
        };
        let normalized = storage.normalize();

        // First run has no files yet, and a hand-edited config may have needed
        // repairing. Everything else is left alone: booting used to rewrite both
        // documents every time, for nothing.
        if normalized || !items_existed || !settings_existed {
            storage.persist_all()?;
        }
        Ok(storage)
    }

    pub fn bootstrap(&self) -> BootstrapData {
        BootstrapData {
            items: self.sorted_items(),
            groups: self.sorted_groups(),
            settings: self.settings.clone(),
            config_directory: self.config_directory_info(),
            platform: crate::platform::platform_info(),
            startup_warning: self.load_warning.clone(),
            untrusted_item_ids: self.items_data.untrusted_item_ids.clone(),
        }
    }

    pub fn settings(&self) -> &Settings {
        &self.settings
    }

    pub fn config_directory_info(&self) -> ConfigDirectoryInfo {
        ConfigDirectoryInfo {
            current_path: self.data_dir.to_string_lossy().to_string(),
            default_path: self.default_data_dir.to_string_lossy().to_string(),
            using_custom_path: self.data_dir != self.default_data_dir,
        }
    }

    pub fn current_data_dir(&self) -> &Path {
        &self.data_dir
    }

    /// Works out where the data is going and what has to be copied. `None` means
    /// the destination is already the live directory, so there is nothing to do
    /// but reload. The copy itself happens in [`RelocationPlan::execute`], off
    /// the storage lock.
    pub fn plan_relocation(&self, requested_dir: Option<&str>) -> Result<Option<RelocationPlan>> {
        let next_dir = requested_dir
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| self.default_data_dir.clone());

        if next_dir == self.data_dir {
            if next_dir == self.default_data_dir {
                let _ = fs::remove_file(&self.config_location_path);
            }
            return Ok(None);
        }

        let next_icons_dir = next_dir.join("icons");
        let next_location = ConfigLocationFile {
            custom_data_dir: if next_dir == self.default_data_dir {
                None
            } else {
                Some(next_dir.to_string_lossy().to_string())
            },
        };

        Ok(Some(RelocationPlan {
            icons_dir: self.icons_dir.clone(),
            next_dir,
            next_icons_dir,
            items_data: self.items_data.clone(),
            settings: self.settings.clone(),
            config_location_path: self.config_location_path.clone(),
            next_location,
        }))
    }

    pub fn export_snapshot(&self) -> ExportSnapshot {
        ExportSnapshot {
            items_data: self.items_data.clone(),
            settings: self.settings.clone(),
            icons_dir: self.icons_dir.clone(),
        }
    }

    /// Installs a prepared import. The icon folder is swapped with two renames,
    /// so the window in which it is missing is as short as the filesystem allows.
    pub fn apply_import(&mut self, prepared: PreparedImport) -> Result<()> {
        let PreparedImport {
            mut items_data,
            settings,
            staging_dir,
        } = prepared;

        let backup_dir = self.data_dir.join("icons.importing.old");
        let _ = fs::remove_dir_all(&backup_dir);

        if self.icons_dir.exists() {
            fs::rename(&self.icons_dir, &backup_dir)
                .context("failed to move the current icons aside")?;
        }
        if let Err(error) = fs::rename(&staging_dir, &self.icons_dir) {
            let _ = fs::rename(&backup_dir, &self.icons_dir);
            return Err(error).context("failed to install imported icons");
        }
        let _ = fs::remove_dir_all(&backup_dir);

        remap_icon_paths(&mut items_data.items, &self.icons_dir);
        // A config is a file somebody else can hand over, so whatever in it
        // runs a command or asks for elevation is not taken on trust: the UI
        // confirms before the first launch of each of those.
        items_data.untrusted_item_ids = untrusted_ids(&items_data.items);
        self.items_data = items_data;
        self.settings = settings;
        self.normalize();
        self.persist_all()
    }

    /// Marks an imported item as looked at, so only its first launch asks.
    pub fn acknowledge_item(&mut self, item_id: &str) -> Result<()> {
        let before = self.items_data.untrusted_item_ids.len();
        self.items_data
            .untrusted_item_ids
            .retain(|id| id != item_id);
        if self.items_data.untrusted_item_ids.len() == before {
            return Ok(());
        }

        self.persist_items()
    }

    pub fn set_launch_on_startup(&mut self, enabled: bool) -> Result<()> {
        self.settings.launch_on_startup = enabled;
        self.settings_dirty = true;
        self.persist_settings()
    }

    pub fn set_hotkey(&mut self, hotkey: String) -> Result<()> {
        self.settings.hotkey = hotkey;
        self.settings_dirty = true;
        self.persist_settings()
    }

    pub fn set_close_on_launch(&mut self, close_on_launch: bool) -> Result<()> {
        self.settings.close_on_launch = close_on_launch;
        self.settings_dirty = true;
        self.persist_settings()
    }

    pub fn set_follow_cursor_monitor(&mut self, follow: bool) -> Result<()> {
        self.settings.follow_cursor_monitor = follow;
        self.settings_dirty = true;
        self.persist_settings()
    }

    /// Stores the scale the caller already clamped and applied, so the number on
    /// disk is the one the interface is actually running at.
    pub fn set_ui_scale(&mut self, scale: f64) -> Result<()> {
        self.settings.ui_scale = normalized_ui_scale(scale);
        self.settings_dirty = true;
        self.persist_settings()
    }

    pub fn set_sidebar_collapsed(&mut self, collapsed: bool) -> Result<()> {
        self.settings.sidebar_collapsed = collapsed;
        self.settings_dirty = true;
        self.persist_settings()
    }

    pub fn set_focus_search_key(&mut self, key: String) -> Result<()> {
        self.settings.focus_search_key = normalized_shortcut(&key, DEFAULT_FOCUS_SEARCH_KEY);
        self.settings_dirty = true;
        self.persist_settings()
    }

    pub fn set_toggle_sidebar_key(&mut self, key: String) -> Result<()> {
        self.settings.toggle_sidebar_key = normalized_shortcut(&key, DEFAULT_TOGGLE_SIDEBAR_KEY);
        self.settings_dirty = true;
        self.persist_settings()
    }

    /// An extra key for walking the selection down, on top of the arrows and
    /// Tab. An empty value clears it, and anything already taken is refused so
    /// an extra binding cannot quietly take away the global hotkey or the
    /// window's own shortcuts.
    pub fn set_select_next_key(&mut self, key: String) -> Result<()> {
        let next = normalized_select_key(&key);
        if !next.is_empty() {
            let previous = self.settings.select_previous_key.clone();
            self.ensure_key_is_free(&next, &previous)?;
        }

        self.settings.select_next_key = next;
        self.settings_dirty = true;
        self.persist_settings()
    }

    pub fn set_select_previous_key(&mut self, key: String) -> Result<()> {
        let previous = normalized_select_key(&key);
        if !previous.is_empty() {
            let next = self.settings.select_next_key.clone();
            self.ensure_key_is_free(&previous, &next)?;
        }

        self.settings.select_previous_key = previous;
        self.settings_dirty = true;
        self.persist_settings()
    }

    /// Whether a selection key is still free. `other_select_key` is the
    /// direction this setter is not changing, which is the only other key a
    /// rebind must not collide with.
    fn ensure_key_is_free(&self, key: &str, other_select_key: &str) -> Result<()> {
        let candidate = canonical_binding(key);
        for (label, existing) in [
            ("the global hotkey", self.settings.hotkey.as_str()),
            (
                "the search box shortcut",
                self.settings.focus_search_key.as_str(),
            ),
            (
                "the groups shortcut",
                self.settings.toggle_sidebar_key.as_str(),
            ),
            ("the other selection key", other_select_key),
        ] {
            if canonical_binding(existing) == candidate {
                return Err(anyhow!("{key} is already used by {label}"));
            }
        }

        Ok(())
    }

    pub fn set_display_mode(&mut self, display_mode: String) -> Result<()> {
        let normalized = display_mode.trim().to_ascii_lowercase();
        if normalized != "grid" && normalized != "list" {
            return Err(anyhow!("display mode must be either grid or list"));
        }

        self.settings.display_mode = normalized;
        self.settings_dirty = true;
        self.persist_settings()
    }

    pub fn set_accent(&mut self, accent: String) -> Result<()> {
        self.settings.accent = normalized_accent(&accent);
        self.settings_dirty = true;
        self.persist_settings()
    }

    pub fn set_density(&mut self, density: String) -> Result<()> {
        self.settings.density = normalized_density(&density);
        self.settings_dirty = true;
        self.persist_settings()
    }

    /// The look of the launcher. An unknown name falls back to the default
    /// rather than being refused: a theme is a preference, and losing the whole
    /// setting over a typo would be worse than landing on the default.
    pub fn set_theme(&mut self, theme: String) -> Result<()> {
        self.settings.theme = normalized_theme(&theme);
        self.settings_dirty = true;
        self.persist_settings()
    }

    pub fn set_follow_system_theme(&mut self, follow: bool) -> Result<()> {
        self.settings.follow_system_theme = follow;
        self.settings_dirty = true;
        self.persist_settings()
    }

    pub fn set_window_size(
        &mut self,
        width: u32,
        height: u32,
        limits: &WindowSizeLimits,
    ) -> Result<()> {
        let width = width.clamp(limits.min_width, limits.max_width);
        let height = height.clamp(limits.min_height, limits.max_height);
        if self.settings.window_width == width && self.settings.window_height == height {
            return Ok(());
        }

        self.settings.window_width = width;
        self.settings.window_height = height;
        self.settings_dirty = true;
        self.persist_settings()
    }

    /// Records the window position in memory only. This runs on every
    /// `WindowEvent::Moved`, so writing here meant a couple of seconds of
    /// dragging produced dozens of full rewrites of `settings.json` on the main
    /// thread. `flush_settings` persists it once the window settles.
    pub fn set_window_position(&mut self, x: i32, y: i32) {
        if self.settings.window_x == Some(x) && self.settings.window_y == Some(y) {
            return;
        }

        self.settings.window_x = Some(x);
        self.settings.window_y = Some(y);
        self.settings_dirty = true;
    }

    /// Writes the settings only if something actually moved since the last
    /// write, so repeatedly showing and hiding the window does not turn into
    /// one `fsync` per hide.
    pub fn flush_settings(&mut self) -> Result<()> {
        if !self.settings_dirty {
            return Ok(());
        }

        self.persist_settings()
    }

    /// The set of targets already in the library, keyed the way discovery keys
    /// candidates. Callers take this snapshot and drop the lock before scanning,
    /// so a long registry walk does not hold the launcher hostage.
    pub fn discovery_target_keys(&self) -> std::collections::HashSet<String> {
        self.items_data
            .items
            .iter()
            .map(|item| item_target_key(&item.target))
            .collect()
    }

    pub fn create_item(&mut self, payload: CreateItemPayload) -> Result<LaunchItem> {
        let item = self.create_item_in_memory(payload)?;
        self.persist_items()?;
        Ok(item)
    }

    /// Copies an item under a new id, so a variant can be built without retyping
    /// everything. Launch history belongs to the original, and the icon is
    /// re-materialised under the new id because the icon cache is keyed by it.
    pub fn duplicate_item(&mut self, item_id: &str) -> Result<LaunchItem> {
        let source = self
            .items_data
            .items
            .iter()
            .find(|item| item.id == item_id)
            .ok_or_else(|| anyhow!("launch item not found"))?
            .clone();

        let now = now_iso();
        let mut copy = LaunchItem {
            id: Uuid::new_v4().to_string(),
            name: duplicate_name(&source.name, &self.items_data.items),
            launch_count: 0,
            last_launched_at: None,
            is_favorite: false,
            icon_path: None,
            created_at: now.clone(),
            updated_at: now,
            ..source.clone()
        };

        copy.sort_order = self.next_item_sort_order(copy.group_id.as_deref());

        if source.icon_source == IconSource::Custom {
            if let Some(custom) = source.icon_path.as_deref() {
                copy.icon_path = icons::import_custom_icon(custom, &copy.id, &self.icons_dir).ok();
            }
        } else {
            copy.icon_path = icons::resolve_auto_icon(&copy, &self.icons_dir)?;
        }

        self.items_data.items.push(copy.clone());
        self.persist_items()?;
        Ok(copy)
    }

    /// Builds and appends an item without touching the disk. Batch callers use
    /// this and persist once at the end: importing eighty apps used to mean
    /// eighty full rewrites of `items.json` on the main thread.
    fn create_item_in_memory(&mut self, payload: CreateItemPayload) -> Result<LaunchItem> {
        let mut item = self.draft_item(payload)?;
        item.icon_path = icons::resolve_auto_icon(&item, &self.icons_dir)?;
        self.items_data.items.push(item.clone());
        Ok(item)
    }

    /// Everything about an item except its icon and its place in the library:
    /// validation, the id, the timestamps and the default name. Splitting this
    /// out is what lets a bulk import build its drafts under the lock and
    /// extract the icons — a shell call, a DIB copy and a PNG encode per file —
    /// with the lock released.
    fn draft_item(&self, payload: CreateItemPayload) -> Result<LaunchItem> {
        let now = now_iso();
        let id = Uuid::new_v4().to_string();
        let kind = payload.kind.clone();
        let command = match kind {
            LaunchItemKind::Command => Some(
                payload
                    .command
                    .clone()
                    .unwrap_or_else(|| payload.target.clone())
                    .trim()
                    .to_string(),
            ),
            _ => None,
        };
        let target = match kind {
            LaunchItemKind::Command => command.clone().unwrap_or_default(),
            _ => payload.target,
        };

        let steps = normalize_steps(payload.steps);
        if matches!(kind, LaunchItemKind::Scenario) && steps.is_empty() {
            return Err(anyhow!("a scenario needs at least one step"));
        }

        if matches!(kind, LaunchItemKind::Command)
            && command
                .as_deref()
                .map(|value| value.is_empty())
                .unwrap_or(true)
        {
            return Err(anyhow!("command cannot be empty"));
        }

        let mut item = LaunchItem {
            id: id.clone(),
            name: payload
                .name
                .unwrap_or_else(|| default_name_for_target(&kind, &target)),
            kind,
            target,
            command,
            note: normalize_optional_text(payload.note),
            alias: normalize_optional_text(payload.alias),
            steps,
            tags: normalized_tags(payload.tags),
            fixed_args: normalize_optional_text(payload.fixed_args),
            runtime_args: normalize_optional_text(payload.runtime_args),
            working_dir: payload.working_dir.and_then(normalize_text),
            keep_open: payload.keep_open.unwrap_or(false),
            run_as_admin: payload.run_as_admin.unwrap_or(false),
            prompt_for_args: payload.prompt_for_args.unwrap_or(false),
            is_favorite: false,
            launch_count: 0,
            last_launched_at: None,
            group_id: payload.group_id,
            icon_source: IconSource::Auto,
            icon_path: None,
            sort_order: self.next_item_sort_order(None),
            created_at: now.clone(),
            updated_at: now,
        };

        item.sort_order = self.next_item_sort_order(item.group_id.as_deref());
        Ok(item)
    }

    /// The items dropped paths would add, as drafts: nothing is written, no
    /// icon is resolved and the library is not touched. The caller resolves the
    /// icons without the lock and then hands the drafts to [`Self::commit_import`].
    pub fn plan_import_paths(&self, paths: &[String]) -> Result<Vec<LaunchItem>> {
        let mut existing_targets: std::collections::HashSet<String> = self
            .items_data
            .items
            .iter()
            .map(|item| item_target_key(&item.target))
            .collect();
        let mut drafts = Vec::new();

        for raw in paths {
            let path = PathBuf::from(raw.trim());
            let Some(kind) = detect_item_kind(&path) else {
                continue;
            };

            let target = path.to_string_lossy().to_string();

            // Dropping the same file in twice used to produce two entries.
            if !existing_targets.insert(item_target_key(&target)) {
                continue;
            }

            drafts.push(self.draft_item(CreateItemPayload {
                kind,
                target,
                name: Some(default_name_for_path(&path)),
                command: None,
                note: None,
                alias: None,
                steps: Vec::new(),
                tags: Vec::new(),
                fixed_args: None,
                runtime_args: None,
                working_dir: None,
                keep_open: None,
                run_as_admin: None,
                prompt_for_args: None,
                group_id: None,
            })?);
        }

        Ok(drafts)
    }

    /// The same, for the candidates a discovery scan offered.
    pub fn plan_import_candidates(
        &self,
        candidates: Vec<DiscoveryCandidateImport>,
    ) -> Result<Vec<LaunchItem>> {
        let mut existing_targets: std::collections::HashSet<String> = self
            .items_data
            .items
            .iter()
            .map(|item| item_target_key(&item.target))
            .collect();
        let mut drafts = Vec::new();

        for candidate in candidates {
            if !matches!(candidate.kind, LaunchItemKind::Exe | LaunchItemKind::Link) {
                continue;
            }

            let target_key = item_target_key(&candidate.target);
            if !existing_targets.insert(target_key) {
                continue;
            }

            drafts.push(self.draft_item(CreateItemPayload {
                kind: candidate.kind,
                target: candidate.target,
                name: Some(candidate.name),
                command: None,
                note: None,
                alias: None,
                steps: Vec::new(),
                tags: Vec::new(),
                fixed_args: None,
                runtime_args: None,
                working_dir: None,
                keep_open: None,
                run_as_admin: None,
                prompt_for_args: None,
                group_id: None,
            })?);
        }

        Ok(drafts)
    }

    /// Adds a batch of drafts to the library in one write. Anything that
    /// arrived while the icons were being resolved is skipped rather than
    /// duplicated, and a failed write leaves the library as it was.
    pub fn commit_import(&mut self, drafts: Vec<LaunchItem>) -> Result<Vec<LaunchItem>> {
        let mut existing_targets: std::collections::HashSet<String> = self
            .items_data
            .items
            .iter()
            .map(|item| item_target_key(&item.target))
            .collect();
        let start_len = self.items_data.items.len();
        let mut created = Vec::new();

        for mut item in drafts {
            if !existing_targets.insert(item_target_key(&item.target)) {
                continue;
            }

            item.sort_order = self.next_item_sort_order(item.group_id.as_deref());
            self.items_data.items.push(item.clone());
            created.push(item);
        }

        if created.is_empty() {
            return Ok(created);
        }

        if let Err(error) = self.persist_items() {
            // Memory and disk must never disagree: a half-written batch is worse
            // than no batch, because the next save would quietly make it real.
            self.items_data.items.truncate(start_len);
            return Err(error);
        }

        Ok(created)
    }

    pub fn update_item(&mut self, payload: UpdateItemPayload) -> Result<LaunchItem> {
        let requested_group_id = payload.group_id.clone();
        let requested_sort_order = requested_group_id
            .as_ref()
            .map(|group_id| self.next_item_sort_order(group_id.as_deref()));
        // Apply to a draft and commit it only after every fallible step — icon
        // resolution, icon import — has succeeded. Editing in place meant a
        // rejected update still left its changes in memory, and the next
        // unrelated save would then write them to disk.
        let index = self
            .items_data
            .items
            .iter()
            .position(|item| item.id == payload.id)
            .ok_or_else(|| anyhow!("launch item not found"))?;
        let mut item = self.items_data.items[index].clone();

        if let Some(name) = payload.name {
            item.name = name;
        }

        if let Some(target) = payload.target {
            item.target = target;
            if item.icon_source == IconSource::Auto {
                icons::remove_cached_icons(&item.id, &self.icons_dir);
                item.icon_path = icons::resolve_auto_icon(&item, &self.icons_dir)?;
            }
        }

        if let Some(command) = payload.command {
            let trimmed = command.trim().to_string();
            if trimmed.is_empty() {
                return Err(anyhow!("command cannot be empty"));
            }
            item.command = Some(trimmed.clone());
            if matches!(item.kind, LaunchItemKind::Command) {
                item.target = trimmed;
            }
        }

        if let Some(note) = payload.note {
            item.note = note.and_then(normalize_text);
        }

        if let Some(alias) = payload.alias {
            item.alias = alias.and_then(normalize_text);
        }

        if let Some(steps) = payload.steps {
            let steps = normalize_steps(steps);
            if matches!(item.kind, LaunchItemKind::Scenario) && steps.is_empty() {
                return Err(anyhow!("a scenario needs at least one step"));
            }
            item.steps = steps;
        }

        if let Some(tags) = payload.tags {
            item.tags = normalized_tags(tags);
        }

        if let Some(fixed_args) = payload.fixed_args {
            item.fixed_args = fixed_args.and_then(normalize_text);
        }

        if let Some(runtime_args) = payload.runtime_args {
            item.runtime_args = runtime_args.and_then(normalize_text);
        }

        if let Some(working_dir) = payload.working_dir {
            item.working_dir = working_dir.and_then(normalize_text);
        }

        if let Some(keep_open) = payload.keep_open {
            item.keep_open = keep_open;
        }

        if let Some(run_as_admin) = payload.run_as_admin {
            item.run_as_admin = run_as_admin;
        }

        if let Some(prompt_for_args) = payload.prompt_for_args {
            item.prompt_for_args = prompt_for_args;
        }

        if let Some(group_id) = requested_group_id {
            item.group_id = group_id;
            item.sort_order = requested_sort_order.unwrap_or(item.sort_order);
        }

        if payload.clear_custom_icon.unwrap_or(false) {
            item.icon_source = IconSource::Auto;
            item.icon_path = icons::resolve_auto_icon(&item, &self.icons_dir)?;
        }

        if let Some(custom_icon_path) = payload.custom_icon_path {
            let icon_path =
                icons::import_custom_icon(&custom_icon_path, &item.id, &self.icons_dir)?;
            item.icon_source = IconSource::Custom;
            item.icon_path = Some(icon_path);
        }

        item.updated_at = now_iso();
        self.items_data.items[index] = item.clone();
        self.persist_items()?;
        Ok(item)
    }

    pub fn delete_item(&mut self, item_id: &str) -> Result<()> {
        self.items_data.items.retain(|item| item.id != item_id);
        icons::remove_cached_icons(item_id, &self.icons_dir);
        self.persist_items()
    }

    pub fn toggle_favorite(&mut self, item_id: &str, favorite: bool) -> Result<LaunchItem> {
        let item = self
            .items_data
            .items
            .iter_mut()
            .find(|item| item.id == item_id)
            .ok_or_else(|| anyhow!("launch item not found"))?;
        item.is_favorite = favorite;
        item.updated_at = now_iso();
        let updated = item.clone();
        self.persist_items()?;
        Ok(updated)
    }

    pub fn record_launch(&mut self, item_id: &str) -> Result<LaunchItem> {
        let item = self
            .items_data
            .items
            .iter_mut()
            .find(|item| item.id == item_id)
            .ok_or_else(|| anyhow!("launch item not found"))?;
        item.launch_count = item.launch_count.saturating_add(1);
        item.last_launched_at = Some(now_iso());
        item.updated_at = now_iso();
        let updated = item.clone();
        self.persist_items()?;
        Ok(updated)
    }

    /// Applies one change to many items in a single write. Moving a whole
    /// group item by item was one rewrite of `items.json` per row.
    pub fn apply_bulk(&mut self, payload: BulkUpdatePayload) -> Result<Vec<LaunchItem>> {
        let ids: HashSet<&str> = payload.item_ids.iter().map(String::as_str).collect();
        let now = now_iso();

        if payload.delete {
            self.items_data
                .items
                .retain(|item| !ids.contains(item.id.as_str()));
            for id in &payload.item_ids {
                icons::remove_cached_icons(id, &self.icons_dir);
            }
        } else {
            for item in &mut self.items_data.items {
                if !ids.contains(item.id.as_str()) {
                    continue;
                }

                if let Some(favorite) = payload.favorite {
                    item.is_favorite = favorite;
                }
                if payload.move_to_group {
                    item.group_id = payload.group_id.clone();
                }
                item.updated_at = now.clone();
            }
        }

        self.normalize();
        self.persist_items()?;
        Ok(self.sorted_items())
    }

    pub fn reorder_items(&mut self, item_ids: Vec<String>) -> Result<Vec<LaunchItem>> {
        // A linear scan per id made a drag of many rows quadratic; one map turns
        // each lookup into a hash.
        let index_by_id: HashMap<String, usize> = self
            .items_data
            .items
            .iter()
            .enumerate()
            .map(|(index, item)| (item.id.clone(), index))
            .collect();
        let now = now_iso();

        for (index, item_id) in item_ids.iter().enumerate() {
            if let Some(&item_index) = index_by_id.get(item_id) {
                let item = &mut self.items_data.items[item_index];
                item.sort_order = index as i32;
                item.updated_at = now.clone();
            }
        }

        self.persist_items()?;
        Ok(self.sorted_items())
    }

    pub fn create_group(&mut self, name: String, parent_id: Option<String>) -> Result<Group> {
        let normalized_name = normalize_group_name(&name)?;
        ensure_group_name_available(&self.items_data.groups, &normalized_name, None)?;

        if let Some(parent) = parent_id.as_deref() {
            if !self
                .items_data
                .groups
                .iter()
                .any(|group| group.id == parent)
            {
                return Err(anyhow!("group not found"));
            }
        }

        let group = Group {
            id: Uuid::new_v4().to_string(),
            name: normalized_name,
            sort_order: self.next_group_sort_order(parent_id.as_deref()),
            parent_id,
        };
        self.items_data.groups.push(group.clone());
        self.persist_items()?;
        Ok(group)
    }

    pub fn rename_group(&mut self, group_id: &str, name: String) -> Result<Vec<Group>> {
        let normalized_name = normalize_group_name(&name)?;
        ensure_group_name_available(&self.items_data.groups, &normalized_name, Some(group_id))?;
        let group = self
            .items_data
            .groups
            .iter_mut()
            .find(|group| group.id == group_id)
            .ok_or_else(|| anyhow!("group not found"))?;
        group.name = normalized_name;
        self.persist_items()?;
        Ok(self.sorted_groups())
    }

    /// Deletes a group. Its own items are ungrouped, and the groups inside it
    /// move up to where it was: deleting a heading is not a reason to lose
    /// everything filed under it.
    pub fn delete_group(&mut self, group_id: &str) -> Result<Vec<Group>> {
        let parent_id = self
            .items_data
            .groups
            .iter()
            .find(|group| group.id == group_id)
            .and_then(|group| group.parent_id.clone());

        for group in &mut self.items_data.groups {
            if group.parent_id.as_deref() == Some(group_id) {
                group.parent_id = parent_id.clone();
            }
        }

        self.items_data.groups.retain(|group| group.id != group_id);
        for item in &mut self.items_data.items {
            if item.group_id.as_deref() == Some(group_id) {
                item.group_id = None;
            }
        }
        self.normalize();
        self.persist_items()?;
        Ok(self.sorted_groups())
    }

    /// Puts a group inside another one, or back at the top level, at a chosen
    /// place among its new siblings.
    pub fn move_group(
        &mut self,
        group_id: &str,
        parent_id: Option<String>,
        before_id: Option<String>,
    ) -> Result<Vec<Group>> {
        if !self
            .items_data
            .groups
            .iter()
            .any(|group| group.id == group_id)
        {
            return Err(anyhow!("group not found"));
        }

        if let Some(parent) = parent_id.as_deref() {
            if !self
                .items_data
                .groups
                .iter()
                .any(|group| group.id == parent)
            {
                return Err(anyhow!("group not found"));
            }
            // A group cannot go inside itself, or inside anything filed under
            // it: that would cut the branch it is carried on off the tree.
            if parent == group_id || self.is_descendant_of(parent, group_id) {
                return Err(anyhow!("a group cannot be moved inside itself"));
            }
        }

        // Work out the new order of those siblings before writing anything, so
        // the group lands exactly where the drop pointed rather than wherever a
        // tie in sort order happens to fall.
        let mut siblings: Vec<(i32, String)> = self
            .items_data
            .groups
            .iter()
            .filter(|group| group.id != group_id && group.parent_id == parent_id)
            .map(|group| (group.sort_order, group.id.clone()))
            .collect();
        siblings.sort();

        let mut order: Vec<String> = siblings.into_iter().map(|(_, id)| id).collect();
        let position = match before_id {
            Some(before) => order
                .iter()
                .position(|id| *id == before)
                .unwrap_or(order.len()),
            None => order.len(),
        };
        order.insert(position, group_id.to_string());

        for (index, id) in order.iter().enumerate() {
            if let Some(group) = self
                .items_data
                .groups
                .iter_mut()
                .find(|group| group.id == *id)
            {
                group.parent_id = parent_id.clone();
                group.sort_order = index as i32;
            }
        }

        self.persist_items()?;
        Ok(self.sorted_groups())
    }

    pub fn get_item(&self, item_id: &str) -> Option<LaunchItem> {
        self.items_data
            .items
            .iter()
            .find(|item| item.id == item_id)
            .cloned()
    }

    fn persist_items(&self) -> Result<()> {
        write_json(&self.items_path, &self.items_data)
    }

    fn persist_settings(&mut self) -> Result<()> {
        write_json(&self.settings_path, &self.settings)?;
        self.settings_dirty = false;
        Ok(())
    }

    fn persist_all(&mut self) -> Result<()> {
        self.persist_items()?;
        self.persist_settings()
    }

    /// Repairs whatever a hand-edited or older config can contain, and answers
    /// whether anything moved — so the caller can skip a pointless write.
    fn normalize(&mut self) -> bool {
        let mut changed = false;

        // An item whose timestamps were defaulted in — a config written before
        // they were tracked, or a hand edit — sorts as older than everything
        // else until they are filled in.
        let now = now_iso();
        for item in &mut self.items_data.items {
            if item.created_at.trim().is_empty() {
                item.created_at = now.clone();
                changed = true;
            }
            if item.updated_at.trim().is_empty() {
                item.updated_at = now.clone();
                changed = true;
            }
        }

        if self.settings.display_mode != "grid" && self.settings.display_mode != "list" {
            self.settings.display_mode = "grid".to_string();
            changed = true;
        }

        let accent = normalized_accent(&self.settings.accent);
        if self.settings.accent != accent {
            self.settings.accent = accent;
            changed = true;
        }

        let density = normalized_density(&self.settings.density);
        if self.settings.density != density {
            self.settings.density = density;
            changed = true;
        }

        let theme = normalized_theme(&self.settings.theme);
        if self.settings.theme != theme {
            self.settings.theme = theme;
            changed = true;
        }

        // A scale that would make the window unusable is not worth honouring:
        // the interface has no way back to a sane size from inside itself.
        let scale = normalized_ui_scale(self.settings.ui_scale);
        if self.settings.ui_scale != scale {
            self.settings.ui_scale = scale;
            changed = true;
        }

        // A shortcut that does not parse is one the window can never match, so
        // it would leave the user with a key that does nothing at all.
        let focus_key =
            normalized_shortcut(&self.settings.focus_search_key, DEFAULT_FOCUS_SEARCH_KEY);
        if self.settings.focus_search_key != focus_key {
            self.settings.focus_search_key = focus_key;
            changed = true;
        }
        let toggle_key = normalized_shortcut(
            &self.settings.toggle_sidebar_key,
            DEFAULT_TOGGLE_SIDEBAR_KEY,
        );
        if self.settings.toggle_sidebar_key != toggle_key {
            self.settings.toggle_sidebar_key = toggle_key;
            changed = true;
        }

        let select_next = normalized_select_key(&self.settings.select_next_key);
        if self.settings.select_next_key != select_next {
            self.settings.select_next_key = select_next;
            changed = true;
        }
        let select_previous = normalized_select_key(&self.settings.select_previous_key);
        if self.settings.select_previous_key != select_previous {
            self.settings.select_previous_key = select_previous;
            changed = true;
        }

        // A group that names a parent that is gone, or that is sitting inside
        // one of its own descendants, is pulled back to the top level. Only a
        // hand-edited config can get there, and the sidebar is drawn from this
        // tree — a cycle would make it endless.
        let known: HashSet<String> = self
            .items_data
            .groups
            .iter()
            .map(|group| group.id.clone())
            .collect();
        let parents: HashMap<String, Option<String>> = self
            .items_data
            .groups
            .iter()
            .map(|group| (group.id.clone(), group.parent_id.clone()))
            .collect();
        for group in &mut self.items_data.groups {
            let parent = normalize_parent(&group.id, group.parent_id.clone(), &known, &parents);
            if group.parent_id != parent {
                group.parent_id = parent;
                changed = true;
            }
        }

        // Siblings are numbered inside their own parent, so the column can be
        // drawn one parent at a time.
        self.items_data.groups.sort_by(|left, right| {
            left.parent_id
                .cmp(&right.parent_id)
                .then(left.sort_order.cmp(&right.sort_order))
        });
        let mut next_order: HashMap<Option<String>, i32> = HashMap::new();
        for group in &mut self.items_data.groups {
            let order = next_order.entry(group.parent_id.clone()).or_insert(0);
            if group.sort_order != *order {
                group.sort_order = *order;
                changed = true;
            }
            *order += 1;
        }

        order_items(&mut self.items_data.items);

        let mut by_group: std::collections::BTreeMap<String, i32> =
            std::collections::BTreeMap::new();
        for item in &mut self.items_data.items {
            let key = item.group_id.clone().unwrap_or_default();
            let sort_order = by_group.entry(key).or_insert(0);
            if item.sort_order != *sort_order {
                item.sort_order = *sort_order;
                changed = true;
            }
            *sort_order += 1;
        }

        // A flag for an item that no longer exists is noise the UI would carry
        // around, so it goes when the item does.
        let known_items: HashSet<String> = self
            .items_data
            .items
            .iter()
            .map(|item| item.id.clone())
            .collect();
        let flagged = self.items_data.untrusted_item_ids.len();
        self.items_data
            .untrusted_item_ids
            .retain(|id| known_items.contains(id));
        if self.items_data.untrusted_item_ids.len() != flagged {
            changed = true;
        }

        changed
    }

    fn sorted_items(&self) -> Vec<LaunchItem> {
        let mut items = self.items_data.items.clone();
        order_items(&mut items);
        items
    }

    /// The groups in the order the sidebar draws them: each one followed by the
    /// groups filed inside it, so a reader can walk the list and indent by
    /// depth without building the tree again.
    fn sorted_groups(&self) -> Vec<Group> {
        flatten_groups(&self.items_data.groups)
    }

    fn next_group_sort_order(&self, parent_id: Option<&str>) -> i32 {
        self.items_data
            .groups
            .iter()
            .filter(|group| group.parent_id.as_deref() == parent_id)
            .count() as i32
    }

    /// Whether `group_id` sits anywhere under `ancestor_id`.
    fn is_descendant_of(&self, group_id: &str, ancestor_id: &str) -> bool {
        let mut current = self
            .items_data
            .groups
            .iter()
            .find(|group| group.id == group_id)
            .and_then(|group| group.parent_id.clone());

        let mut seen = HashSet::new();
        while let Some(id) = current {
            if id == ancestor_id {
                return true;
            }
            if !seen.insert(id.clone()) {
                return false;
            }
            current = self
                .items_data
                .groups
                .iter()
                .find(|group| group.id == id)
                .and_then(|group| group.parent_id.clone());
        }

        false
    }

    fn next_item_sort_order(&self, group_id: Option<&str>) -> i32 {
        self.items_data
            .items
            .iter()
            .filter(|item| item.group_id.as_deref() == group_id)
            .count() as i32
    }
}

/// Reads a JSON document. A file that exists but cannot be parsed is moved aside
/// rather than propagated: one bad write must never leave the app unable to
/// start, since a GUI-subsystem binary has nowhere to report the failure. What
/// was moved aside is pushed onto `notices`, because an unreadable `items.json`
/// means an empty library and the user has to be told that happened.
fn read_json<T>(path: &Path, notices: &mut Vec<String>) -> Result<Option<T>>
where
    T: for<'de> serde::Deserialize<'de>,
{
    if !path.exists() {
        return Ok(None);
    }

    let content =
        fs::read_to_string(path).with_context(|| format!("failed to read {}", path.display()))?;

    match serde_json::from_str(&content) {
        Ok(data) => Ok(Some(data)),
        Err(error) => {
            let quarantined = quarantine_corrupt_file(path);
            let notice = format!(
                "{} is not valid JSON ({error}); it was moved to {}",
                path.display(),
                quarantined.display()
            );
            eprintln!("deskrun: {notice}");
            notices.push(notice);
            Ok(None)
        }
    }
}

/// Renames an unparseable file next to itself, so its contents stay recoverable
/// by hand and the next write starts from a clean slate.
fn quarantine_corrupt_file(path: &Path) -> PathBuf {
    let stamp = Utc::now().format("%Y%m%d-%H%M%S");
    let backup = path.with_extension(format!("corrupt-{stamp}.json"));
    fs::rename(path, &backup)
        .map(|_| backup)
        .unwrap_or_else(|_| path.to_path_buf())
}

/// Writes through a sibling temporary file and renames it into place. Rename is
/// atomic within a volume, so an interrupted write leaves the previous file
/// intact instead of a truncated one.
fn write_json<T>(path: &Path, value: &T) -> Result<()>
where
    T: serde::Serialize,
{
    let content = serde_json::to_string_pretty(value)?;
    let temp_path = path.with_extension("json.tmp");

    {
        let mut file = fs::File::create(&temp_path)
            .with_context(|| format!("failed to create {}", temp_path.display()))?;
        file.write_all(content.as_bytes())
            .with_context(|| format!("failed to write {}", temp_path.display()))?;
        file.sync_all()
            .with_context(|| format!("failed to flush {}", temp_path.display()))?;
    }

    fs::rename(&temp_path, path).with_context(|| {
        format!(
            "failed to move {} into place at {}",
            temp_path.display(),
            path.display()
        )
    })
}

fn detect_item_kind(path: &Path) -> Option<LaunchItemKind> {
    if path.is_dir() {
        return Some(LaunchItemKind::Folder);
    }

    kind_for_extension(path)
}

fn default_name_for_path(path: &Path) -> String {
    path.file_stem()
        .or_else(|| path.file_name())
        .map(|name| name.to_string_lossy().to_string())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| "Untitled".to_string())
}

fn default_name_for_target(kind: &LaunchItemKind, target: &str) -> String {
    match kind {
        LaunchItemKind::Url | LaunchItemKind::Command => target.to_string(),
        LaunchItemKind::Scenario => "Scenario".to_string(),
        _ => default_name_for_path(Path::new(target)),
    }
}

/// Drops steps that name nothing and trims the rest. An empty step is a row the
/// user added and never filled in, which is not a reason to refuse the save as
/// long as at least one real step remains.
fn normalize_steps(steps: Vec<LaunchStep>) -> Vec<LaunchStep> {
    steps
        .into_iter()
        .filter_map(|step| {
            let target = step.target.trim().to_string();
            if target.is_empty() {
                None
            } else {
                Some(LaunchStep {
                    kind: step.kind,
                    target,
                })
            }
        })
        .collect()
}

/// `Foo` -> `Foo (2)`, skipping any name already taken. An existing ` (n)`
/// suffix is replaced rather than nested, so duplicating a copy gives
/// `Foo (3)` instead of `Foo (2) (2)`.
fn duplicate_name(original: &str, items: &[LaunchItem]) -> String {
    let base = match original.rsplit_once(" (") {
        Some((head, tail)) if tail.ends_with(')') => {
            let digits = &tail[..tail.len() - 1];
            if !digits.is_empty() && digits.chars().all(|character| character.is_ascii_digit()) {
                head
            } else {
                original
            }
        }
        _ => original,
    };

    for index in 2..1000 {
        let candidate = format!("{base} ({index})");
        let taken = items
            .iter()
            .any(|item| item.name.eq_ignore_ascii_case(&candidate));
        if !taken {
            return candidate;
        }
    }

    // A thousand copies of one item is not a real scenario; fall back to
    // something guaranteed unique rather than looping forever.
    format!("{base} ({})", Uuid::new_v4())
}

fn now_iso() -> String {
    Utc::now().to_rfc3339()
}

fn unique_export_dir(destination_root: &Path) -> PathBuf {
    let base_name = format!("deskrun-export-{}", Utc::now().format("%Y%m%d-%H%M%S"));
    let mut candidate = destination_root.join(&base_name);
    let mut suffix = 1;
    while candidate.exists() {
        candidate = destination_root.join(format!("{base_name}-{suffix}"));
        suffix += 1;
    }
    candidate
}

fn normalize_optional_text(value: Option<String>) -> Option<String> {
    value.and_then(normalize_text)
}

fn normalize_text(value: String) -> Option<String> {
    let trimmed = value.trim().to_string();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed)
    }
}

/// A binding written so that two spellings of the same combination compare
/// equal: modifiers in one fixed order, everything lower-cased.
fn canonical_binding(value: &str) -> String {
    let mut parts: Vec<String> = value
        .split('+')
        .map(|part| part.trim().to_ascii_lowercase())
        .filter(|part| !part.is_empty())
        .collect();
    if parts.is_empty() {
        return String::new();
    }

    let key = parts.pop().unwrap_or_default();
    parts.sort();
    parts.push(key);
    parts.join("+")
}

/// The key an item's target is deduplicated under. The platform decides how
/// paths are canonicalised: Windows folds case and separators, Linux preserves
/// both while resolving dot segments and symlinks.
pub fn item_target_key(target: &str) -> String {
    crate::platform::target_key(target)
}

/// The imported items that must not run unheard: anything that hands a line to
/// `cmd`, or that asks Windows for elevation.
fn untrusted_ids(items: &[LaunchItem]) -> Vec<String> {
    items
        .iter()
        .filter(|item| {
            item.run_as_admin
                || matches!(item.kind, LaunchItemKind::Command)
                || item
                    .steps
                    .iter()
                    .any(|step| matches!(step.kind, StepKind::Command))
        })
        .map(|item| item.id.clone())
        .collect()
}

fn normalize_group_name(value: &str) -> Result<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(anyhow!("group name cannot be empty"));
    }

    Ok(trimmed.to_string())
}

/// Walks the group tree depth first: a group, then the groups filed inside it,
/// in the order they are shown. The sidebar draws whatever comes back in order
/// and indents each group by how deep it is.
/// The wire order the frontend receives: ungrouped items first, then each group
/// in turn, and inside a group the stored order followed by the name.
///
/// This is the backend half of the display-order contract. The frontend's
/// `compareItemsForView` in `src/lib/item-order.ts` mirrors it; both are checked
/// against the same fixture, `src/lib/ordering-contract.json`.
fn order_items(items: &mut [LaunchItem]) {
    items.sort_by(|left, right| {
        left.group_id
            .as_deref()
            .cmp(&right.group_id.as_deref())
            .then(left.sort_order.cmp(&right.sort_order))
            .then(left.name.cmp(&right.name))
    });
}

fn flatten_groups(groups: &[Group]) -> Vec<Group> {
    let mut children: HashMap<Option<String>, Vec<&Group>> = HashMap::new();
    for group in groups {
        children
            .entry(group.parent_id.clone())
            .or_default()
            .push(group);
    }
    for list in children.values_mut() {
        list.sort_by_key(|group| group.sort_order);
    }

    let mut ordered = Vec::with_capacity(groups.len());
    let mut pending: Vec<&Group> = children.get(&None).cloned().unwrap_or_default();
    pending.reverse();

    while let Some(group) = pending.pop() {
        ordered.push(group.clone());
        if let Some(nested) = children.get(&Some(group.id.clone())) {
            for child in nested.iter().rev() {
                pending.push(child);
            }
        }
    }

    ordered
}

/// The parent a group should keep: the one it names, unless that group is gone
/// or the chain loops back through this group. Both are only reachable by hand
/// editing the config, and both would leave the sidebar unrenderable.
fn normalize_parent(
    id: &str,
    parent: Option<String>,
    known: &HashSet<String>,
    parents: &HashMap<String, Option<String>>,
) -> Option<String> {
    let mut current = parent.clone();
    let mut seen = HashSet::new();
    seen.insert(id.to_string());

    while let Some(candidate) = current {
        if !known.contains(&candidate) || !seen.insert(candidate.clone()) {
            return None;
        }
        current = parents.get(&candidate).cloned().flatten();
    }

    parent
}

fn ensure_group_name_available(
    groups: &[Group],
    name: &str,
    exclude_id: Option<&str>,
) -> Result<()> {
    let exists = groups.iter().any(|group| {
        Some(group.id.as_str()) != exclude_id && group.name.eq_ignore_ascii_case(name)
    });

    if exists {
        Err(anyhow!("group name already exists"))
    } else {
        Ok(())
    }
}

fn remap_icon_paths(items: &mut [LaunchItem], next_icons_dir: &Path) {
    for item in items {
        let Some(current_path) = item.icon_path.as_deref() else {
            continue;
        };

        let Some(file_name) = Path::new(current_path).file_name() else {
            continue;
        };

        item.icon_path = Some(next_icons_dir.join(file_name).to_string_lossy().to_string());
    }
}

fn copy_directory_contents(from: &Path, to: &Path) -> Result<()> {
    if !from.exists() {
        return Ok(());
    }

    for entry in fs::read_dir(from).with_context(|| format!("failed to read {}", from.display()))? {
        let entry = entry?;
        let source = entry.path();
        let destination = to.join(entry.file_name());

        if entry
            .file_type()
            .with_context(|| format!("failed to inspect {}", source.display()))?
            .is_dir()
        {
            fs::create_dir_all(&destination)
                .with_context(|| format!("failed to create directory {}", destination.display()))?;
            copy_directory_contents(&source, &destination)?;
        } else {
            fs::copy(&source, &destination).with_context(|| {
                format!(
                    "failed to copy {} to {}",
                    source.display(),
                    destination.display()
                )
            })?;
        }
    }

    Ok(())
}

/// Resolves both paths before comparing, so `C:\Foo` and `C:\Foo\`, a different
/// casing, or a path reached through a junction all compare as the same place.
fn same_directory(left: &Path, right: &Path) -> bool {
    match (left.canonicalize(), right.canonicalize()) {
        (Ok(left), Ok(right)) => left == right,
        // If either cannot be resolved, fall back to a literal comparison.
        _ => left == right,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::StepKind;

    #[derive(Debug, PartialEq, serde::Serialize, serde::Deserialize)]
    struct Sample {
        value: String,
    }

    fn scratch_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("deskrun-test-{label}-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[cfg(unix)]
    fn make_executable(path: &Path) {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
    }

    #[cfg(windows)]
    fn make_executable(_path: &Path) {}

    #[test]
    fn write_then_read_round_trips() {
        let dir = scratch_dir("round-trip");
        let path = dir.join("sample.json");

        write_json(
            &path,
            &Sample {
                value: "hello".into(),
            },
        )
        .unwrap();

        assert_eq!(
            read_json::<Sample>(&path, &mut Vec::new()).unwrap(),
            Some(Sample {
                value: "hello".into()
            })
        );
        // The staging file must not survive a completed write.
        assert!(!dir.join("sample.json.tmp").exists());

        let _ = fs::remove_dir_all(&dir);
    }

    /// A truncated file used to propagate all the way up to `setup`, which
    /// panicked inside a GUI-subsystem binary: double-clicking the icon then did
    /// nothing at all, with no way back short of deleting the file by hand.
    #[test]
    fn a_corrupt_file_is_quarantined_and_reads_as_missing() {
        let dir = scratch_dir("corrupt");
        let path = dir.join("items.json");
        fs::write(&path, "{ this is not json").unwrap();

        let mut notices = Vec::new();
        assert_eq!(read_json::<Sample>(&path, &mut notices).unwrap(), None);
        assert!(
            !path.exists(),
            "the unreadable file should have been moved aside"
        );
        assert_eq!(
            notices.len(),
            1,
            "quarantining a file has to leave something to show the user"
        );

        let quarantined = fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .filter(|entry| entry.file_name().to_string_lossy().contains("corrupt"))
            .count();
        assert_eq!(quarantined, 1, "the original contents should be preserved");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_missing_file_is_not_an_error() {
        let dir = scratch_dir("missing");
        let mut notices = Vec::new();
        assert_eq!(
            read_json::<Sample>(&dir.join("nope.json"), &mut notices).unwrap(),
            None
        );
        assert!(notices.is_empty());
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(windows)]
    #[test]
    fn item_target_key_ignores_case_and_separator_style() {
        assert_eq!(
            item_target_key(" C:/Apps/Foo.EXE "),
            item_target_key("c:\\apps\\foo.exe")
        );
    }

    #[cfg(windows)]
    #[test]
    fn item_target_key_resolves_a_path_that_is_there() {
        let dir = scratch_dir("target-key");
        let file = dir.join("Foo.exe");
        fs::write(&file, b"not really an executable").unwrap();

        // The same file reached through a dot segment, a different case and a
        // doubled separator is one item, not three.
        let literal = item_target_key(&file.to_string_lossy());
        let roundabout = item_target_key(&dir.join(".").join("foo.EXE").to_string_lossy());
        assert_eq!(literal, roundabout);

        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(windows)]
    #[test]
    fn item_target_key_folds_non_ascii_case() {
        assert_eq!(
            item_target_key("C:\\Apps\\ÄÖÜ.EXE"),
            item_target_key("c:\\apps\\äöü.exe")
        );
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn item_target_key_resolves_dot_segments_but_preserves_case() {
        let dir = scratch_dir("target-key");
        let file = dir.join("Foo");
        fs::write(&file, b"#!/bin/sh\n").unwrap();

        let literal = item_target_key(&file.to_string_lossy());
        let roundabout = item_target_key(&dir.join(".").join("Foo").to_string_lossy());
        assert_eq!(literal, roundabout);
        assert_ne!(literal, item_target_key(&dir.join("foo").to_string_lossy()));

        let _ = fs::remove_dir_all(&dir);
    }

    /// A config written before icons and ordering were tracked has none of those
    /// fields. It used to fail the whole document, which `read_json` then
    /// quarantined — an empty library with nothing said about it.
    #[test]
    fn an_item_without_the_newer_fields_still_loads() {
        let parsed: PersistedItems = serde_json::from_str(
            r#"{"items":[{"id":"1","name":"Editor","kind":"exe","target":"C:\\editor.exe"}],"groups":[]}"#,
        )
        .unwrap();

        let item = &parsed.items[0];
        assert_eq!(item.icon_source, IconSource::Auto);
        assert_eq!(item.sort_order, 0);
        assert!(parsed.untrusted_item_ids.is_empty());
    }

    fn storage_in(dir: &Path) -> StorageState {
        fs::create_dir_all(dir.join("icons")).unwrap();
        StorageState {
            default_data_dir: dir.to_path_buf(),
            data_dir: dir.to_path_buf(),
            config_location_path: dir.join("config-location.json"),
            icons_dir: dir.join("icons"),
            items_path: dir.join("items.json"),
            settings_path: dir.join("settings.json"),
            items_data: PersistedItems::default(),
            settings: Settings::default(),
            settings_dirty: false,
            load_warning: None,
        }
    }

    fn item(id: &str, name: &str, sort_order: i32) -> LaunchItem {
        LaunchItem {
            id: id.to_string(),
            name: name.to_string(),
            kind: LaunchItemKind::Exe,
            target: format!("C:\\apps\\{name}.exe"),
            command: None,
            note: None,
            alias: None,
            steps: Vec::new(),
            tags: Vec::new(),
            fixed_args: None,
            runtime_args: None,
            working_dir: None,
            keep_open: false,
            run_as_admin: false,
            prompt_for_args: false,
            is_favorite: false,
            launch_count: 0,
            last_launched_at: None,
            group_id: None,
            icon_source: IconSource::Auto,
            icon_path: None,
            sort_order,
            created_at: "2026-01-01T00:00:00Z".to_string(),
            updated_at: "2026-01-01T00:00:00Z".to_string(),
        }
    }

    #[test]
    fn reorder_numbers_the_ids_it_is_given_and_leaves_the_rest_alone() {
        let dir = scratch_dir("reorder");
        let mut storage = storage_in(&dir);
        let mut elsewhere = item("b", "Bravo", 7);
        elsewhere.group_id = Some("other".to_string());
        storage.items_data.items = vec![item("a", "Alpha", 0), elsewhere, item("c", "Charlie", 2)];

        let reordered = storage.reorder_items(vec!["c".into(), "a".into()]).unwrap();

        // `b` was not in the list — it is filed in another group — so it keeps
        // its own number and its own place rather than being renumbered.
        let order: Vec<&str> = reordered.iter().map(|item| item.id.as_str()).collect();
        assert_eq!(order, ["c", "a", "b"]);
        assert_eq!(
            reordered
                .iter()
                .map(|item| (item.id.as_str(), item.sort_order))
                .collect::<Vec<_>>(),
            vec![("c", 0), ("a", 1), ("b", 7)]
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn planning_an_import_touches_nothing_and_skips_what_is_already_there() {
        let dir = scratch_dir("plan");
        let mut storage = storage_in(&dir);
        storage.items_data.items = vec![item("a", "Alpha", 0)];
        let file = dir.join("Bravo.exe");
        fs::write(&file, b"x").unwrap();
        make_executable(&file);

        let drafts = storage
            .plan_import_paths(&[
                file.to_string_lossy().to_string(),
                // The same file twice, and one that is not an app at all.
                file.to_string_lossy().to_string(),
                dir.join("notes.txt").to_string_lossy().to_string(),
            ])
            .unwrap();

        assert_eq!(drafts.len(), 1);
        assert_eq!(drafts[0].name, "Bravo");
        // Planning resolves no icon — that is the half that runs without the
        // lock — and writes nothing at all.
        assert!(drafts[0].icon_path.is_none());
        assert_eq!(storage.items_data.items.len(), 1);
        assert!(!storage.items_path.exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn committing_skips_what_arrived_while_the_icons_were_being_read() {
        let dir = scratch_dir("commit");
        let mut storage = storage_in(&dir);
        let first = dir.join("Alpha.exe");
        let second = dir.join("Bravo.exe");
        fs::write(&first, b"x").unwrap();
        fs::write(&second, b"x").unwrap();
        make_executable(&first);
        make_executable(&second);

        let drafts = storage
            .plan_import_paths(&[
                first.to_string_lossy().to_string(),
                second.to_string_lossy().to_string(),
            ])
            .unwrap();
        assert_eq!(drafts.len(), 2);

        // Somebody else adds the second one in the meantime — the window in
        // which the icons are extracted with the lock released.
        let mut racing = item("raced", "Bravo", 0);
        racing.target = second.to_string_lossy().to_string();
        storage.items_data.items.push(racing);

        let created = storage.commit_import(drafts).unwrap();
        assert_eq!(created.len(), 1);
        assert_eq!(created[0].name, "Alpha");
        assert_eq!(storage.items_data.items.len(), 2);
        assert!(storage.items_path.exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn following_the_system_theme_is_stored_as_the_flag_it_is() {
        let dir = scratch_dir("follow-system-theme");
        let mut storage = storage_in(&dir);

        assert!(!storage.settings().follow_system_theme);
        storage.set_follow_system_theme(true).unwrap();
        assert!(storage.settings().follow_system_theme);

        // The document is what a restart reads, so the flag has to be in it.
        let written: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.join("settings.json")).unwrap()).unwrap();
        assert_eq!(written["followSystemTheme"], serde_json::Value::Bool(true));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_bulk_change_touches_only_the_items_it_names() {
        let dir = scratch_dir("bulk");
        let mut storage = storage_in(&dir);
        storage.items_data.items = vec![
            item("a", "Alpha", 0),
            item("b", "Bravo", 1),
            item("c", "Charlie", 2),
        ];

        // Pin two of them and file one under a group, in one write.
        let updated = storage
            .apply_bulk(BulkUpdatePayload {
                item_ids: vec!["a".into(), "c".into()],
                move_to_group: true,
                group_id: Some("other".into()),
                favorite: Some(true),
                delete: false,
            })
            .unwrap();

        let by_id = |id: &str| {
            updated
                .iter()
                .find(|item| item.id == id)
                .cloned()
                .expect("the item is still there")
        };
        assert_eq!(by_id("a").group_id.as_deref(), Some("other"));
        assert!(by_id("a").is_favorite);
        assert_eq!(by_id("b").group_id, None);
        assert!(!by_id("b").is_favorite);

        // Deleting removes them and nothing else.
        let after_delete = storage
            .apply_bulk(BulkUpdatePayload {
                item_ids: vec!["a".into()],
                move_to_group: false,
                group_id: None,
                favorite: None,
                delete: true,
            })
            .unwrap();
        assert_eq!(after_delete.len(), 2);
        assert!(after_delete.iter().all(|item| item.id != "a"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_extra_selection_key_is_refused_when_something_else_already_answers_to_it() {
        let dir = scratch_dir("select-key");
        let mut storage = storage_in(&dir);
        // Nothing extra to begin with: the arrows and Tab already walk.
        assert_eq!(storage.settings().select_next_key, "");

        storage.set_select_next_key("PageDown".to_string()).unwrap();
        assert_eq!(storage.settings().select_next_key, "PageDown");

        // The other direction, the window's own shortcuts and the global hotkey
        // are all spoken for.
        assert!(storage
            .set_select_previous_key("PageDown".to_string())
            .is_err());
        assert!(storage.set_select_next_key("Ctrl+S".to_string()).is_err());
        assert!(storage.set_select_next_key("Ctrl+O".to_string()).is_err());
        assert!(storage
            .set_select_next_key(storage.settings().hotkey.clone())
            .is_err());
        // A refused key leaves the stored one alone.
        assert_eq!(storage.settings().select_next_key, "PageDown");

        // A key that cannot be typed needs no modifier; one that can still does.
        storage
            .set_select_previous_key("Ctrl+K".to_string())
            .unwrap();
        assert_eq!(storage.settings().select_previous_key, "Ctrl+K");
        // An unusable value is not a key either, so it clears rather than
        // storing something that could never match.
        storage.set_select_next_key("j".to_string()).unwrap();
        assert_eq!(storage.settings().select_next_key, "");

        // Clearing one direction leaves the other alone.
        storage.set_select_next_key("F5".to_string()).unwrap();
        storage.set_select_previous_key(String::new()).unwrap();
        assert_eq!(storage.settings().select_next_key, "F5");
        assert_eq!(storage.settings().select_previous_key, "");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_theme_the_launcher_does_not_know_falls_back_to_the_default() {
        let dir = scratch_dir("theme");
        let mut storage = storage_in(&dir);

        storage.set_theme("swiss".to_string()).unwrap();
        assert_eq!(storage.settings().theme, "swiss");

        storage.set_theme("neon".to_string()).unwrap();
        assert_eq!(storage.settings().theme, "instrument");

        // A config written before themes existed loads with the default, and
        // normalize reports that it changed something.
        storage.settings.theme = String::new();
        assert!(storage.normalize());
        assert_eq!(storage.settings().theme, "instrument");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn normalize_fills_missing_timestamps_and_drops_stale_flags() {
        let dir = scratch_dir("normalize");
        let mut storage = storage_in(&dir);
        let mut broken = item("a", "Alpha", 0);
        broken.created_at.clear();
        broken.updated_at.clear();
        storage.items_data.items = vec![broken];
        storage.items_data.untrusted_item_ids = vec!["a".into(), "gone".into()];

        assert!(storage.normalize());
        assert!(!storage.items_data.items[0].created_at.is_empty());
        assert_eq!(storage.items_data.untrusted_item_ids, ["a"]);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_import_flags_what_runs_a_command_and_asks_before_the_first_launch() {
        let dir = scratch_dir("import-trust");
        let mut storage = storage_in(&dir);
        let staging = dir.join("icons.importing");
        fs::create_dir_all(&staging).unwrap();

        let mut command = item("cmd", "Deploy", 0);
        command.kind = LaunchItemKind::Command;
        command.command = Some("deploy --prod".into());
        let mut scenario = item("scn", "Morning", 1);
        scenario.kind = LaunchItemKind::Scenario;
        scenario.steps = vec![LaunchStep {
            kind: StepKind::Command,
            target: "git pull".into(),
        }];
        let mut elevated = item("admin", "Sniffer", 2);
        elevated.run_as_admin = true;

        storage
            .apply_import(PreparedImport {
                items_data: PersistedItems {
                    items: vec![command, scenario, elevated, item("plain", "Editor", 3)],
                    groups: Vec::new(),
                    untrusted_item_ids: Vec::new(),
                },
                settings: Settings::default(),
                staging_dir: staging,
            })
            .unwrap();

        let mut flagged = storage.items_data.untrusted_item_ids.clone();
        flagged.sort();
        assert_eq!(flagged, ["admin", "cmd", "scn"]);
        assert_eq!(storage.bootstrap().untrusted_item_ids.len(), 3);

        storage.acknowledge_item("cmd").unwrap();
        assert!(!storage
            .items_data
            .untrusted_item_ids
            .contains(&"cmd".to_string()));
        // Acknowledging twice is not an error, it is just nothing to do.
        storage.acknowledge_item("cmd").unwrap();

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn scenario_steps_are_trimmed_and_blank_ones_dropped() {
        let steps = normalize_steps(vec![
            LaunchStep {
                kind: StepKind::Exe,
                target: "  C:\\apps\\Foo.exe  ".into(),
            },
            LaunchStep {
                kind: StepKind::Url,
                target: "   ".into(),
            },
            LaunchStep {
                kind: StepKind::Command,
                target: " echo hi ".into(),
            },
        ]);

        assert_eq!(
            steps,
            vec![
                LaunchStep {
                    kind: StepKind::Exe,
                    target: "C:\\apps\\Foo.exe".into(),
                },
                LaunchStep {
                    kind: StepKind::Command,
                    target: "echo hi".into(),
                },
            ]
        );
    }

    #[cfg(windows)]
    #[test]
    fn detect_item_kind_reads_the_extension() {
        assert_eq!(
            detect_item_kind(Path::new("C:\\apps\\Foo.EXE")),
            Some(LaunchItemKind::Exe)
        );
        assert_eq!(
            detect_item_kind(Path::new("C:\\apps\\Foo.lnk")),
            Some(LaunchItemKind::Link)
        );
        assert_eq!(detect_item_kind(Path::new("C:\\apps\\notes.txt")), None);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn detect_item_kind_reads_desktop_and_executable_files() {
        let dir = scratch_dir("detect-kind");
        let desktop = dir.join("tool.desktop");
        let runnable = dir.join("tool");
        let plain = dir.join("notes.txt");
        fs::write(&desktop, b"[Desktop Entry]\nType=Application\n").unwrap();
        fs::write(&runnable, b"#!/bin/sh\n").unwrap();
        fs::write(&plain, b"plain text").unwrap();
        make_executable(&runnable);

        assert_eq!(detect_item_kind(&desktop), Some(LaunchItemKind::Link));
        assert_eq!(detect_item_kind(&runnable), Some(LaunchItemKind::Exe));
        assert_eq!(detect_item_kind(&plain), None);
        assert_eq!(detect_item_kind(&dir), Some(LaunchItemKind::Folder));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn default_name_comes_from_the_file_stem() {
        let path = Path::new("apps").join("Foo Bar.exe");
        assert_eq!(default_name_for_path(&path), "Foo Bar");
    }

    #[test]
    fn same_directory_ignores_a_trailing_separator() {
        let dir = scratch_dir("same-dir");
        assert!(same_directory(&dir, &dir.join(".")));
        assert!(!same_directory(&dir, &dir.join("nested")));
        let _ = fs::remove_dir_all(&dir);
    }

    fn group(id: &str, parent: Option<&str>, sort_order: i32) -> Group {
        Group {
            id: id.to_string(),
            name: id.to_string(),
            sort_order,
            parent_id: parent.map(str::to_string),
        }
    }

    fn ids(groups: &[Group]) -> Vec<&str> {
        groups.iter().map(|entry| entry.id.as_str()).collect()
    }

    #[test]
    fn groups_are_listed_with_their_children_under_them() {
        let groups = vec![
            group("a", None, 0),
            group("b", None, 1),
            group("a-1", Some("a"), 0),
            group("a-2", Some("a"), 1),
            group("a-1-x", Some("a-1"), 0),
        ];

        assert_eq!(
            ids(&flatten_groups(&groups)),
            ["a", "a-1", "a-1-x", "a-2", "b"]
        );
    }

    #[test]
    fn siblings_keep_their_own_order() {
        let groups = vec![
            group("second", None, 1),
            group("first", None, 0),
            group("child", Some("second"), 0),
        ];

        assert_eq!(ids(&flatten_groups(&groups)), ["first", "second", "child"]);
    }

    #[test]
    fn a_parent_that_is_gone_sends_a_group_back_to_the_top() {
        let known = HashSet::from(["a".to_string()]);
        let parents = HashMap::from([("a".to_string(), None)]);

        assert_eq!(
            normalize_parent("a", Some("gone".to_string()), &known, &parents),
            None
        );
    }

    #[test]
    fn a_group_cannot_be_its_own_ancestor() {
        let known = HashSet::from(["a".to_string(), "b".to_string()]);
        let parents = HashMap::from([
            ("a".to_string(), Some("b".to_string())),
            ("b".to_string(), Some("a".to_string())),
        ]);

        assert_eq!(
            normalize_parent("a", Some("b".to_string()), &known, &parents),
            None
        );
    }

    #[test]
    fn a_sound_parent_is_left_alone() {
        let known = HashSet::from(["a".to_string(), "b".to_string()]);
        let parents = HashMap::from([
            ("a".to_string(), None),
            ("b".to_string(), Some("a".to_string())),
        ]);

        assert_eq!(
            normalize_parent("b", Some("a".to_string()), &known, &parents),
            Some("a".to_string())
        );
    }

    /// The frontend pins the display order in `src/lib/item-order.contract.test.ts`
    /// against this same fixture. Splitting the contract this way is the point:
    /// a change to one side's rule fails here or there rather than at runtime.
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct OrderingContract {
        groups: Vec<Group>,
        expected_group_order: Vec<String>,
        ordering_items: Vec<LaunchItem>,
        expected_wire_order: Vec<String>,
        expected_within_group: HashMap<String, Vec<String>>,
    }

    #[test]
    fn ordering_contract_is_shared() {
        let contract: OrderingContract =
            serde_json::from_str(include_str!("../../src/lib/ordering-contract.json")).unwrap();

        let flattened: Vec<String> = flatten_groups(&contract.groups)
            .into_iter()
            .map(|group| group.id)
            .collect();
        assert_eq!(flattened, contract.expected_group_order);

        let mut items = contract.ordering_items.clone();
        order_items(&mut items);
        let wire: Vec<String> = items.into_iter().map(|item| item.name).collect();
        assert_eq!(wire, contract.expected_wire_order);

        for (group_id, expected) in &contract.expected_within_group {
            let mut in_group: Vec<LaunchItem> = contract
                .ordering_items
                .iter()
                .filter(|item| item.group_id.as_deref().unwrap_or("") == group_id)
                .cloned()
                .collect();
            order_items(&mut in_group);
            let names: Vec<String> = in_group.into_iter().map(|item| item.name).collect();
            assert_eq!(&names, expected);
        }
    }
}
