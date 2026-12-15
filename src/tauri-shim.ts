/**
 * Browser-only shim for the Tauri IPC bridge.
 *
 * `getCurrentWindow()` runs during component setup (App.tsx, LauncherShell.tsx) and
 * reads `window.__TAURI_INTERNALS__.metadata` immediately, so under plain Vite the
 * whole tree throws before it can render. This installs the minimum surface those
 * modules touch so `npm run dev` can render real markup for visual work.
 *
 * Read commands answer from dev-fixture.ts, so grid, list, discovery, editor and
 * settings can all be exercised without compiling the Rust side. Anything that
 * would touch the OS (launching, file pickers, window control) rejects.
 *
 * Under a real Tauri window `__TAURI_INTERNALS__` already exists and this is a no-op.
 * The whole block is dead code in production builds.
 */
import {
  fixtureBootstrap,
  fixtureBuiltinTools,
  fixtureDiscoveryCandidates,
  fixtureDrives,
  fixtureGroups,
  fixtureItems,
} from "./dev-fixture";
import { isUsableSelectKey, isUsableShortcut } from "./lib/shortcuts";
import type { BulkActionPayload } from "./types";

declare global {
  interface Window {
    __TAURI_INTERNALS__?: {
      metadata: {
        currentWindow: { label: string };
        currentWebview: { label: string; windowLabel: string };
      };
      invoke: (cmd: string, args?: unknown) => Promise<unknown>;
      transformCallback: (callback: (payload: unknown) => void) => number;
      unregisterCallback: (id: number) => void;
      convertFileSrc: (filePath: string) => string;
    };
  }
}

if (import.meta.env.DEV && !window.__TAURI_INTERNALS__) {
  const callbacks = new Map<number, (payload: unknown) => void>();
  let nextCallbackId = 0;
  let displayMode: "grid" | "list" = "list";
  let followCursorMonitor = true;
  let uiScale = 1;
  let sidebarCollapsed = false;
  let focusSearchKey = "Ctrl+S";
  let toggleSidebarKey = "Ctrl+O";
  // No extra keys to begin with: the arrows and Tab already walk.
  let selectNextKey = "";
  let selectPreviousKey = "";
  let hotkey = "Alt+Space";
  let accent: "amber" | "blue" | "green" | "rose" = "amber";
  let density: "comfortable" | "compact" = "comfortable";
  let theme: "instrument" | "swiss" | "fluent" | "light" = "instrument";
  let followSystemTheme = false;

  const bootstrap = () =>
    fixtureBootstrap(
      displayMode,
      followCursorMonitor,
      uiScale,
      sidebarCollapsed,
      focusSearchKey,
      toggleSidebarKey,
      hotkey,
      accent,
      density,
      theme,
      selectNextKey,
      selectPreviousKey,
      followSystemTheme,
    );

  // Every settings command answers with the settings and nothing else — the
  // real ones do, and a handler that handed back the whole bootstrap left the
  // app reading `settings().toggleSidebarKey` off a payload that has no such
  // field.
  const currentSettings = () => bootstrap().settings;

  const handlers: Record<string, (args: Record<string, unknown>) => unknown> = {
    get_bootstrap_data: bootstrap,
    scan_discovery_candidates: () => fixtureDiscoveryCandidates,
    set_display_mode: (args) => {
      displayMode = args.displayMode as "grid" | "list";
      return currentSettings();
    },
    set_accent: (args) => {
      accent = args.accent as typeof accent;
      return currentSettings();
    },
    set_density: (args) => {
      density = args.density as typeof density;
      return currentSettings();
    },
    set_theme: (args) => {
      theme = args.theme as typeof theme;
      return currentSettings();
    },
    set_follow_system_theme: (args) => {
      followSystemTheme = Boolean(args.follow);
      return currentSettings();
    },
    // A browser tab has nothing behind it to blur, so the Fluent theme renders
    // with its opaque base here — the same fallback Windows 10 gets.
    apply_window_backdrop: () => false,
    set_hotkey: (args) => {
      // A real registration can be refused by the OS; nothing here can be, so
      // whatever was pressed is taken.
      hotkey = String(args.hotkey);
      return currentSettings();
    },
    set_launch_on_startup: currentSettings,
    set_close_on_launch: currentSettings,
    set_follow_cursor_monitor: (args) => {
      followCursorMonitor = Boolean(args.follow);
      return currentSettings();
    },
    // Recorded but not applied: the real window zooms its webview, and a browser
    // has no equivalent that would not misrepresent the layout. The setting
    // round-trips here so the panel behaves; its effect shows up in `tauri dev`.
    set_ui_scale: (args) => {
      uiScale = Number(args.scale);
      return currentSettings();
    },
    // The fixtures' targets are real paths on this machine, but nothing in the
    // browser can tell whether they are there — and a launch failure here is the
    // shim's own, not a missing file. Never worth offering to delete over.
    item_target_gone: () => false,
    set_sidebar_collapsed: (args) => {
      sidebarCollapsed = Boolean(args.collapsed);
      return currentSettings();
    },
    // The backend keeps the stored value when the new one does not parse, so a
    // bad shortcut falls back to what was already there rather than to nothing.
    set_focus_search_key: (args) => {
      const value = String(args.value);
      if (isUsableShortcut(value)) {
        focusSearchKey = value;
      }
      return currentSettings();
    },
    set_toggle_sidebar_key: (args) => {
      const value = String(args.value);
      if (isUsableShortcut(value)) {
        toggleSidebarKey = value;
      }
      return currentSettings();
    },
    // An empty value clears the extra key; anything else has to be bindable.
    set_select_next_key: (args) => {
      const value = String(args.value);
      if (value.length === 0 || isUsableSelectKey(value)) {
        selectNextKey = value;
      }
      return currentSettings();
    },
    set_select_previous_key: (args) => {
      const value = String(args.value);
      if (value.length === 0 || isUsableSelectKey(value)) {
        selectPreviousKey = value;
      }
      return currentSettings();
    },
    sync_window_size: () => bootstrap().settings,
    set_config_directory: bootstrap,
    rename_group: (args) => {
      const name = String(args.name).trim();
      const group = fixtureGroups.find((entry) => entry.id === args.groupId);
      if (!group) {
        return Promise.reject("group not found");
      }
      if (
        fixtureGroups.some(
          (entry) =>
            entry.id !== group.id && entry.name.toLowerCase() === name.toLowerCase(),
        )
      ) {
        return Promise.reject("group name already exists");
      }

      group.name = name;
      return [...fixtureGroups];
    },
    delete_group: (args) => {
      const index = fixtureGroups.findIndex((entry) => entry.id === args.groupId);
      if (index >= 0) {
        const parentId = fixtureGroups[index].parentId ?? null;
        // The groups inside it move up a level, the way the backend leaves them.
        for (const entry of fixtureGroups) {
          if ((entry.parentId ?? null) === args.groupId) {
            entry.parentId = parentId;
          }
        }
        fixtureGroups.splice(index, 1);
      }
      return [...fixtureGroups];
    },
    move_group: (args) => {
      const parentId = (args.parentId as string | null) ?? null;
      const beforeId = (args.beforeId as string | null) ?? null;
      const group = fixtureGroups.find((entry) => entry.id === args.groupId);
      if (!group) {
        return Promise.reject("group not found");
      }

      // The same shape as the backend: set the parent, then renumber the new
      // siblings with the moved group slotted in where the drop pointed.
      const siblings = fixtureGroups
        .filter((entry) => entry.id !== group.id && (entry.parentId ?? null) === parentId)
        .sort((left, right) => left.sortOrder - right.sortOrder);
      const order = siblings.map((entry) => entry.id);
      const position = beforeId ? order.indexOf(beforeId) : -1;
      order.splice(position < 0 ? order.length : position, 0, group.id);

      order.forEach((id, index) => {
        const entry = fixtureGroups.find((candidate) => candidate.id === id);
        if (entry) {
          entry.parentId = parentId;
          entry.sortOrder = index;
        }
      });
      return [...fixtureGroups];
    },
    create_group: (args) => {
      const name = String(args.name).trim();
      const parentId = (args.parentId as string | null) ?? null;

      // Mirrors the backend's uniqueness rule, so the dev environment rejects
      // exactly the names the real one does.
      if (fixtureGroups.some((group) => group.name.toLowerCase() === name.toLowerCase())) {
        return Promise.reject("group name already exists");
      }
      if (parentId && !fixtureGroups.some((group) => group.id === parentId)) {
        return Promise.reject("group not found");
      }

      // Persist, then return the single new group — the shape the real command
      // answers with, not the whole list.
      const group = {
        id: `fixture-group-${Date.now()}`,
        name,
        sortOrder: fixtureGroups.filter((entry) => (entry.parentId ?? null) === parentId).length,
        parentId,
      };
      fixtureGroups.push(group);
      return group;
    },
    delete_item: () => undefined,
    hide_main_window: () => undefined,
    open_config_directory: () => undefined,
    launch_item: (args) => {
      const found = fixtureItems.find((entry) => entry.id === args.itemId);
      return found ? { ...found, launchCount: found.launchCount + 1 } : undefined;
    },
    launch_item_as_admin: (args) => {
      const found = fixtureItems.find((entry) => entry.id === args.itemId);
      return found ? { ...found, launchCount: found.launchCount + 1 } : undefined;
    },
    duplicate_item: (args) => {
      const found = fixtureItems.find((entry) => entry.id === args.itemId);
      if (!found) {
        return undefined;
      }
      const copy = {
        ...found,
        id: `fixture-copy-${Date.now()}`,
        name: `${found.name} (2)`,
        isFavorite: false,
        launchCount: 0,
        lastLaunchedAt: null,
      };
      fixtureItems.push(copy);
      return copy;
    },
    toggle_favorite: (args) => {
      const found = fixtureItems.find((entry) => entry.id === args.itemId);
      return found ? { ...found, isFavorite: Boolean(args.favorite) } : undefined;
    },
    acknowledge_item: () => undefined,
    reorder_items: () => fixtureItems,
    apply_bulk_action: (args) => {
      const payload = args.payload as BulkActionPayload;
      const ids = new Set(payload.itemIds);

      if (payload.delete) {
        for (let index = fixtureItems.length - 1; index >= 0; index -= 1) {
          if (ids.has(fixtureItems[index].id)) {
            fixtureItems.splice(index, 1);
          }
        }
      } else {
        for (const entry of fixtureItems) {
          if (!ids.has(entry.id)) {
            continue;
          }
          if (payload.favorite !== undefined) {
            entry.isFavorite = payload.favorite;
          }
          if (payload.moveToGroup) {
            entry.groupId = payload.groupId ?? null;
          }
        }
      }

      return [...fixtureItems];
    },
    list_builtin_tools: () => fixtureBuiltinTools,
    list_drives: () => fixtureDrives,
    // Nothing can be opened from a browser tab, and an error here would train
    // the eye to ignore the real one.
    launch_builtin_tool: () => undefined,
    open_drive: () => undefined,
    import_paths: () => fixtureItems,
    import_discovery_candidates: () => fixtureItems,

    // The opener plugin's own commands. Resolve without doing anything: the
    // action is real in the app but impossible in a browser tab, and reporting
    // an error for it would train the eye to ignore the error path.
    "plugin:opener|open_url": () => undefined,
    "plugin:opener|open_path": () => undefined,
    "plugin:opener|reveal_item_in_dir": () => undefined,
  };

  window.__TAURI_INTERNALS__ = {
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { label: "main", windowLabel: "main" },
    },
    invoke: (cmd: string, args?: unknown) => {
      const handler = handlers[cmd];
      if (handler) {
        return Promise.resolve(handler((args ?? {}) as Record<string, unknown>));
      }
      return Promise.reject(
        new Error(`[tauri-shim] "${cmd}" is unavailable outside the Tauri window`),
      );
    },
    transformCallback: (callback: (payload: unknown) => void) => {
      const id = ++nextCallbackId;
      callbacks.set(id, callback);
      return id;
    },
    unregisterCallback: (id: number) => {
      callbacks.delete(id);
    },
    convertFileSrc: (filePath: string) => filePath,
  };

  console.info(
    "[deskrun] browser IPC shim active — read commands are served from dev fixtures; " +
      "launch, tray, and window control are inert",
  );
}
