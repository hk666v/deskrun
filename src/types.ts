export type LaunchItemKind = "exe" | "link" | "folder" | "url" | "command" | "scenario";
export type IconSource = "auto" | "custom";

/// One step of a scenario. The first four are what the launcher already knows
/// how to open; a step is not itself a library item, so it carries only the two
/// fields a launch needs.
export interface LaunchStep {
  kind: "exe" | "link" | "folder" | "url" | "command";
  target: string;
}

export interface LaunchItem {
  id: string;
  name: string;
  kind: LaunchItemKind;
  target: string;
  command: string | null;
  note: string | null;
  /** Extra words the search box should match, such as "browser web". */
  alias?: string | null;
  /** The ordered steps a scenario runs; empty for every other kind. */
  steps?: LaunchStep[];
  /** Labels that cut across groups; the search box matches them like any other word. */
  tags?: string[];
  fixedArgs: string | null;
  runtimeArgs: string | null;
  workingDir: string | null;
  keepOpen: boolean;
  /** Launch through the shell's `runas` verb so Windows prompts for elevation. */
  runAsAdmin: boolean;
  /** Ask for a value before launching: it fills `{q}`, or becomes the runtime arguments. */
  promptForArgs?: boolean;
  isFavorite: boolean;
  launchCount: number;
  lastLaunchedAt: string | null;
  groupId: string | null;
  iconSource: IconSource;
  iconPath: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface Group {
  id: string;
  name: string;
  sortOrder: number;
  /** The group this one sits inside, or null for the top level. */
  parentId?: string | null;
}

export interface Settings {
  hotkey: string;
  launchOnStartup: boolean;
  closeOnLaunch: boolean;
  themeMode: "system";
  displayMode: "grid" | "list";
  accent: "amber" | "blue" | "green" | "rose";
  density: "comfortable" | "compact";
  /**
   * The look of the launcher. Each one is a set of tokens in `index.css`, so a
   * theme never reaches into a component; Fluent additionally asks the OS for a
   * backdrop behind the window.
   */
  theme: "instrument" | "swiss" | "fluent" | "light";
  /** Light theme while Windows is light, the chosen theme when it is dark. */
  followSystemTheme: boolean;
  windowWidth: number;
  windowHeight: number;
  windowX?: number | null;
  windowY?: number | null;
  /** Open on the monitor under the pointer, centred, rather than reusing the saved position. */
  followCursorMonitor: boolean;
  /** Interface scale, applied as a webview zoom. 1 is the designed size. */
  uiScale: number;
  /** Whether the group sidebar is out of the way. */
  sidebarCollapsed: boolean;
  /** The key that returns the caret to the search field, as "Ctrl+S". */
  focusSearchKey: string;
  /** The key that shows or hides the group column, as "Ctrl+O". */
  toggleSidebarKey: string;
  /** The keys that walk the selection, one per direction. */
  selectNextKey: string;
  selectPreviousKey: string;
}

export interface ConfigDirectoryInfo {
  currentPath: string;
  defaultPath: string;
  usingCustomPath: boolean;
}

/// OS facts supplied by the backend so the interface does not have to assume
/// Windows-only paths, shells, or extensions.
export interface PlatformInfo {
  os: "windows" | "linux";
  /** Shell name shown in command previews, e.g. `cmd.exe` or `bash`. */
  shell: string;
  /** Extensions offered by the app picker, without a leading dot. */
  appExtensions: string[];
  /** Whether the OS can paint a backdrop behind a transparent window. */
  supportsBackdrop: boolean;
  /** Whether the window can be opened on the monitor under the pointer. */
  supportsPointerMonitor: boolean;
}

/// One of the Windows tools the launcher can open without the user adding
/// anything. Nothing about it is stored or editable.
export interface BuiltinTool {
  id: string;
  /** The English name, used when the interface has no line of its own for it. */
  name: string;
  /** The command line the shell runs. */
  command: string;
  /** Leaves the console open, for the tools whose point is their output. */
  keepOpen: boolean;
  /** Raises the UAC prompt. */
  runAsAdmin: boolean;
}

/// One drive, or one mounted volume, that is ready to be opened right now.
/// The list is read again every time it is shown, so it is never cached.
export interface DriveInfo {
  /** How the drive is named when opened: `D:` on Windows, the mount point on Linux. */
  id: string;
  /** The path handed to the file manager. */
  path: string;
  /** The volume label, empty when the volume has none. */
  label: string;
  /** `fixed`, `removable`, `network`, `optical` or `unknown`. */
  kind: string;
  /** Free and total bytes, or null when they were not asked for — a network share's size is not. */
  freeBytes: number | null;
  totalBytes: number | null;
}

export interface DiscoveryScanOptions {
  startMenu: boolean;
  desktop: boolean;
  registry: boolean;
}

export interface DiscoveryCandidate {
  id: string;
  name: string;
  kind: "exe" | "link";
  target: string;
  source: "start_menu" | "desktop" | "registry";
  confidence: "high" | "medium" | "low";
  alreadyExists: boolean;
}

export interface BootstrapData {
  items: LaunchItem[];
  groups: Group[];
  settings: Settings;
  configDirectory: ConfigDirectoryInfo;
  /** OS facts used to drive platform-specific labels, filters, and capabilities. */
  platform: PlatformInfo;
  /** A non-fatal startup problem to surface, such as the hotkey being taken. */
  startupWarning: string | null;
  /**
   * Items that arrived with an imported config, run a command or ask for
   * elevation, and have not been launched once yet. The launcher confirms
   * before the first launch of each.
   */
  untrustedItemIds: string[];
}

export interface CreateItemPayload {
  kind: LaunchItemKind;
  target: string;
  name?: string;
  command?: string;
  note?: string | null;
  alias?: string | null;
  steps?: LaunchStep[];
  tags?: string[];
  fixedArgs?: string | null;
  runtimeArgs?: string | null;
  workingDir?: string | null;
  keepOpen?: boolean;
  runAsAdmin?: boolean;
  promptForArgs?: boolean;
  groupId?: string | null;
}

/// One change applied to many items in a single write. The group is only
/// touched when `moveToGroup` says so, so "ungroup them" and "leave the group
/// alone" cannot be the same value.
export interface BulkActionPayload {
  itemIds: string[];
  moveToGroup?: boolean;
  groupId?: string | null;
  favorite?: boolean;
  delete?: boolean;
}

export interface UpdateItemPayload {
  id: string;
  name?: string;
  target?: string;
  command?: string;
  note?: string | null;
  alias?: string | null;
  steps?: LaunchStep[];
  tags?: string[];
  fixedArgs?: string | null;
  runtimeArgs?: string | null;
  workingDir?: string | null;
  keepOpen?: boolean;
  runAsAdmin?: boolean;
  promptForArgs?: boolean;
  groupId?: string | null;
  customIconPath?: string;
  clearCustomIcon?: boolean;
}
