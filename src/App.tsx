import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open } from "@tauri-apps/plugin-dialog";
import {
  createGroup,
  createItem,
  deleteGroup,
  deleteItem,
  duplicateItem,
  exportConfig,
  getBootstrapData,
  hideMainWindow,
  importConfig,
  importPaths,
  itemTargetGone,
  launchItem,
  launchItemAsAdmin,
  moveGroup,
  openConfigDirectory,
  renameGroup,
  reorderItems,
  setAccent,
  setConfigDirectory,
  setCloseOnLaunch,
  setDensity,
  setDisplayMode,
  setFocusSearchKey,
  setFollowCursorMonitor,
  setHotkey,
  setLaunchOnStartup,
  setSidebarCollapsed,
  setToggleSidebarKey,
  setUiScale,
  syncWindowSize,
  toggleFavorite,
  updateItem,
} from "./lib/commands";
import { GroupSidebar } from "./components/GroupSidebar";
import { DiscoveryPanel } from "./components/DiscoveryPanel";
import { ItemEditorDialog } from "./components/ItemEditorDialog";
import { ItemContextMenu } from "./components/ItemContextMenu";
import { ItemGrid } from "./components/ItemGrid";
import { LauncherShell } from "./components/LauncherShell";
import { SearchBar } from "./components/SearchBar";
import { SettingsPanel } from "./components/SettingsPanel";
import { copyText } from "./lib/clipboard";
import { buildCommandPreview } from "./lib/command-preview";
import { displayOrder } from "./lib/item-order";
import { childrenOf, flattenGroups } from "./lib/group-tree";
import type { QueryAction } from "./lib/query-actions";
import { t } from "./lib/i18n";
import {
  DISCOVERY_VIEW_ID,
  SYSTEM_VIEWS,
  isComputedView,
} from "./lib/views";
import { revealItemLocation } from "./lib/location";
import type {
  ConfigDirectoryInfo,
  Group,
  LaunchItem,
  Settings,
} from "./types";
import { useDiscovery } from "./hooks/useDiscovery";
import { useSearch } from "./hooks/useSearch";
import { useOverlays } from "./hooks/useOverlays";
import { useKeyboardNavigation } from "./hooks/useKeyboardNavigation";

/// The panel's entrance state: hidden with the window, playing its entrance, or
/// simply sitting there.
type SummonPhase = "dormant" | "entering" | "idle";

const DEFAULT_SETTINGS: Settings = {
  hotkey: "Alt+Space",
  launchOnStartup: false,
  closeOnLaunch: true,
  themeMode: "system",
  displayMode: "grid",
  accent: "amber",
  density: "comfortable",
  windowWidth: 760,
  windowHeight: 560,
  followCursorMonitor: true,
  uiScale: 1,
  sidebarCollapsed: false,
  // Only until bootstrap answers: the real defaults live in the backend.
  focusSearchKey: "Ctrl+S",
  toggleSidebarKey: "Ctrl+O",
};

const DEFAULT_CONFIG_DIRECTORY: ConfigDirectoryInfo = {
  currentPath: "",
  defaultPath: "",
  usingCustomPath: false,
};

/// Turns anything a rejected `invoke` can throw into a line the user can read.
/// Tauri rejects with the plain string the Rust side returned.
function describeError(error: unknown) {
  if (typeof error === "string") {
    return error;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

/// The short tag the cards use for an item whose icon is missing, repeated here
/// so the preview's header matches what the row it describes showed.
const PREVIEW_KIND_TAG: Record<LaunchItem["kind"], string> = {
  exe: "EXE",
  link: "LNK",
  folder: "DIR",
  url: "URL",
  command: "CMD",
  scenario: "SCN",
};

function previewKindTag(kind: LaunchItem["kind"]) {
  return PREVIEW_KIND_TAG[kind];
}

function previewKindLabel(kind: LaunchItem["kind"]) {
  return kind === "exe" || kind === "link"
    ? t("preview.kindApp")
    : kind === "folder"
      ? t("preview.kindFolder")
      : kind === "url"
        ? t("preview.kindUrl")
        : kind === "scenario"
          ? t("preview.kindScenario")
          : t("preview.kindCommand");
}

function App() {
  const currentWindow = getCurrentWindow();
  const [items, setItems] = createSignal<LaunchItem[]>([]);
  const [groups, setGroups] = createSignal<Group[]>([]);
  const [settings, setSettings] = createSignal<Settings>(DEFAULT_SETTINGS);
  const [configDirectory, setConfigDirectoryInfo] =
    createSignal<ConfigDirectoryInfo>(DEFAULT_CONFIG_DIRECTORY);
  const [query, setQuery] = createSignal("");
  const [currentGroupId, setCurrentGroupId] = createSignal<string | null>(null);
  const [selectedItemId, setSelectedItemId] = createSignal<string | null>(null);
  const [gridColumns, setGridColumns] = createSignal(3);
  const [dialogBusy, setDialogBusy] = createSignal(false);
  const [draggingExternal, setDraggingExternal] = createSignal(false);
  /// Which column the arrow keys are working in. The caret stays in the search
  /// box either way — typing always means searching — so this is only about
  /// where up, down, left and right go.
  const [pane, setPane] = createSignal<"groups" | "results">("results");
  /// Which group branches are open. The column draws them and the up/down keys
  /// walk them, so both read the answer from here.
  const [collapsedGroups, setCollapsedGroups] = createSignal<Set<string>>(new Set());
  /// Drives the entrance animation. The window is hidden and shown rather than
  /// remounted, so nothing plays on its own.
  ///
  /// `dormant` is the state the panel waits in while the window is hidden: the
  /// show reaches the frontend as an event, which lands a few frames after the
  /// window is already on screen, so a panel that was still painted would flash
  /// at full size and then fade in from nothing.
  const [summonPhase, setSummonPhase] = createSignal<SummonPhase>("dormant");
  const [feedback, setFeedback] = createSignal("");
  const [startupWarning, setStartupWarning] = createSignal("");
  let searchInput!: HTMLInputElement;
  let feedbackTimer: number | undefined;
  let summonTimer: number | undefined;

  const isGroupExpanded = (groupId: string) => !collapsedGroups().has(groupId);

  // Accent and density are two attributes on the root: the palettes and the
  // compact overrides live in CSS, so switching either is a single write.
  createEffect(() => {
    const root = document.documentElement;
    root.dataset.accent = settings().accent;
    root.dataset.density = settings().density;
  });

  /// Opening and closing a branch. Handing back the same set when nothing
  /// changes matters: a new one would rebuild every row, and the inline editor
  /// that was just opened lives in one of them.
  const setGroupExpanded = (groupId: string, expanded: boolean) => {
    setCollapsedGroups((current) => {
      if (expanded === !current.has(groupId)) {
        return current;
      }

      const next = new Set(current);
      if (expanded) {
        next.delete(groupId);
      } else {
        next.add(groupId);
      }
      return next;
    });
  };

  /// The rows the sidebar draws, in order: the built-in views and then the
  /// groups, with closed branches left out. Up and down walk exactly this, so
  /// the keyboard never lands on a row the user cannot see.
  const viewSteps = createMemo<Array<string | null>>(() => [
    ...SYSTEM_VIEWS.map((view) => view.id),
    ...flattenGroups(groups(), isGroupExpanded).map((row) => row.group.id),
  ]);

  const syncSelection = (nextItems: LaunchItem[]) => {
    if (currentGroupId() === DISCOVERY_VIEW_ID) {
      setSelectedItemId(null);
      return;
    }

    if (nextItems.length === 0) {
      setSelectedItemId(null);
      return;
    }

    // The first item on screen, which is the first of the drawn order rather
    // than of the list it was built from.
    const ordered = displayOrder(nextItems, shouldSectionListItems());
    if (!ordered.some((item) => item.id === selectedItemId())) {
      setSelectedItemId(ordered[0].id);
    }
  };

  const applyBootstrapData = (data: Awaited<ReturnType<typeof getBootstrapData>>) => {
    setItems(data.items);
    setGroups(data.groups);
    setSettings(data.settings);
    setConfigDirectoryInfo(data.configDirectory);
    setStartupWarning(data.startupWarning ?? "");
    syncSelection(data.items);
  };

  /// `set_config_directory` answers with the full bootstrap payload because the
  /// data folder itself changed. Every other settings command returns only the
  /// settings, which is all it can have touched.
  const applySettingsResponse = (data: Awaited<ReturnType<typeof getBootstrapData>>) => {
    setSettings(data.settings);
    setConfigDirectoryInfo(data.configDirectory);
    setStartupWarning(data.startupWarning ?? "");
  };

  const refresh = async () => {
    try {
      const data = await getBootstrapData();
      applyBootstrapData(data);
    } catch (error) {
      // Nothing downstream can work without this data, so say so instead of
      // leaving the user staring at a permanently empty window.
      setFeedback(t("app.loadError", { error: describeError(error) }));
    }
  };

  /// Puts the caret back in the search field. Everything a pointer can click
  /// here is a way of choosing what to search, not a place to type: without
  /// this, a click on a group or a card leaves the focus on the button and the
  /// next keystroke goes nowhere.
  const focusSearch = () => searchInput?.focus();

  const notify = (message: string) => {
    setFeedback(message);
    window.clearTimeout(feedbackTimer);
    feedbackTimer = window.setTimeout(() => setFeedback(""), 2200);
  };

  // The libraries and menus each own their slice of state; the app wires them
  // to the commands and to what is on screen. The accessors are unpacked under
  // the names the render already uses.
  const {
    editorState,
    setEditorState,
    contextMenu,
    setContextMenu,
    settingsOpen,
    setSettingsOpen,
    pendingAction,
    setPendingAction,
    hoverPreviewDisplay,
    scheduleHoverPreview,
    clearHoverPreview,
  } = useOverlays();

  const {
    busy: discoveryBusy,
    error: discoveryError,
    candidates: discoveryCandidates,
    selectedIds: selectedDiscoveryIds,
    hideExisting: hideExistingDiscovery,
    searchQuery: discoveryQuery,
    scanOptions: discoveryScanOptions,
    setSearchQuery: setDiscoveryQuery,
    setHideExisting: setHideExistingDiscovery,
    setScanOptions: setDiscoveryScanOptions,
    scan: runDiscoveryScan,
    importSelected: importSelectedDiscoveryItems,
    toggleAllVisible: toggleAllDiscovered,
    toggleSelected: toggleDiscovered,
  } = useDiscovery({
    notify,
    currentGroupId,
    setCurrentGroupId,
    setItems,
  });

  const {
    visibleItems,
    queryActions,
    viewCounts,
    groupLabels,
    shouldSectionListItems,
  } = useSearch({
    items,
    groups,
    query,
    currentGroupId,
    settings,
    discoveryCandidates,
  });

  /// Queues the in-app delete confirm. Only the wording differs between asking
  /// for a delete and finding that there is nothing left to launch; the action
  /// is the same one either way.
  const confirmDelete = (item: LaunchItem, message: string) => {
    setPendingAction({
      message,
      confirm: t("common.delete"),
      action: async () => {
        await deleteItem(item.id);
        setItems((current) => current.filter((entry) => entry.id !== item.id));
        notify(t("app.itemRemoved"));
      },
    });
  };

  /// Whether the item's target has gone from disk. Everything else a launch can
  /// fail with — a command that is not on PATH, a refused UAC prompt — answers
  /// false, because those are failures to report rather than items to delete.
  const targetIsGone = async (item: LaunchItem) => {
    try {
      return await itemTargetGone(item.id);
    } catch {
      return false;
    }
  };

  /// Runs a command and surfaces a rejection. Several of these calls used to
  /// fail completely silently — saving an item with an empty command field did
  /// nothing at all, with no error and no change to the dialog.
  const run = async (action: () => Promise<void>, failureMessage: string) => {
    try {
      await action();
    } catch (error) {
      notify(t("app.errorWith", { message: failureMessage, error: describeError(error) }));
    }
  };

  /// Hiding the sidebar is a decision about the window rather than about the
  /// moment, so it is remembered: a launcher is opened dozens of times a day,
  /// and putting the column back every time would make the setting useless.
  const toggleSidebar = () =>
    run(async () => {
      setSettings(await setSidebarCollapsed(!settings().sidebarCollapsed));
    }, t("app.sidebarError"));

  /// Runs an action that opens a native window or hands a folder to the shell.
  /// The WebView loses focus while that is on screen, and the focus handler
  /// would otherwise hide the launcher out from under the user.
  const withNativeDialog = async <T,>(action: () => Promise<T>): Promise<T> => {
    setDialogBusy(true);
    try {
      return await action();
    } finally {
      setDialogBusy(false);
      // The native window took the focus, and typing has to work the moment the
      // launcher is back.
      focusSearch();
    }
  };

  const importSelectedPaths = async (paths: string[]) => {
    const created = await importPaths(paths);
    if (created.length === 0) {
      notify(t("app.noPathsImported"));
      return;
    }

    setItems((current) => [...current, ...created]);
    syncSelection(visibleItems());
    notify(t("app.importedPaths", { count: created.length }));
  };

  const handlePickApp = async () => {
    await run(async () => {
      const result = await withNativeDialog(() =>
        open({
          multiple: true,
          filters: [{ name: "Apps", extensions: ["exe", "lnk"] }],
        }),
      );

      if (Array.isArray(result)) {
        await importSelectedPaths(result);
      } else if (typeof result === "string") {
        await importSelectedPaths([result]);
      }
    }, t("app.addItemsError"));
  };

  const handlePickFolder = async () => {
    await run(async () => {
      const result = await withNativeDialog(() =>
        open({
          directory: true,
          multiple: true,
        }),
      );

      if (Array.isArray(result)) {
        await importSelectedPaths(result);
      } else if (typeof result === "string") {
        await importSelectedPaths([result]);
      }
    }, t("app.addFolderError"));
  };

  const performLaunch = async (item: LaunchItem) => {
    setContextMenu(null);
    clearHoverPreview();
    const launched = await launchItem(item.id);
    setItems((current) =>
      current.map((entry) => (entry.id === launched.id ? launched : entry)),
    );
  };

  // The preview is only ever up because the pointer is resting on a card, so it
  // is tied to the list rather than trusted until the mouse moves. Switching
  // views with the keyboard, typing a query, deleting an item: none of those
  // move the mouse, and every one of them moves the ground under it — leaving
  // the panel describing a row that has gone, or that something else has taken
  // the place of.
  createEffect<LaunchItem[] | undefined>((previous) => {
    const items = visibleItems();
    if (previous !== undefined && previous !== items) {
      clearHoverPreview();
    }
    return items;
  });

  const handleLaunch = async (item: LaunchItem) => {
    setContextMenu(null);
    try {
      await performLaunch(item);
    } catch (error) {
      // A target that has gone is the one launch failure the user can do
      // something about: the item will never work again, and the only reason it
      // is still in the list is that nobody has removed it.
      if (await targetIsGone(item)) {
        confirmDelete(
          item,
          t("app.targetGone", { name: item.name }),
        );
        return;
      }

      notify(t("app.launchFailed", { error: describeError(error) }));
    }
  };

  /// Runs one of the actions offered when nothing matched the query.
  const runQueryAction = async (action: QueryAction) => {
    clearHoverPreview();
    await run(async () => {
      await action.run();
      notify(action.done);
    }, t("app.actionFailed"));
    focusSearch();
  };

  /// Where a keyboard-opened context menu should appear: against the selected
  /// card, so it lands where the user is already looking.
  const selectedCardAnchor = () => {
    const id = selectedItemId();
    if (!id) {
      return null;
    }

    const card = document.querySelector(`[data-item-id="${CSS.escape(id)}"]`);
    if (!card) {
      return null;
    }

    const rect = card.getBoundingClientRect();
    return { x: rect.left + 12, y: rect.top + 12 };
  };

  const openSelectedContextMenu = () => {
    const item = visibleItems().find((entry) => entry.id === selectedItemId());
    const anchor = selectedCardAnchor();
    if (!item || !anchor) {
      return;
    }

    clearHoverPreview();
    setContextMenu({ item, x: anchor.x, y: anchor.y });
  };

  /// Enter means "do the obvious thing": launch the highlighted item, or fall
  /// back to the first offered action when nothing matched.
  const hasConfirmation = () =>
    visibleItems().some((entry) => entry.id === selectedItemId()) ||
    queryActions().length > 0;

  const confirmSelection = async () => {
    const item = visibleItems().find((entry) => entry.id === selectedItemId());
    if (item) {
      await handleLaunch(item);
      return;
    }

    const action = queryActions()[0];
    if (action) {
      await runQueryAction(action);
    }
  };

  const handleDelete = (item: LaunchItem) => {
    setContextMenu(null);
    clearHoverPreview();
    // Confirmed in-app rather than through a native dialog, which would take
    // focus off the webview and make the launcher hide itself.
    confirmDelete(item, t("app.deleteItemConfirm", { name: item.name }));
  };

  const handleCopyCommand = async (item: LaunchItem) => {
    setContextMenu(null);
    clearHoverPreview();
    if (item.kind !== "command") {
      return;
    }

    await copyText(buildCommandPreview(item));
    notify(t("app.commandCopied"));
  };

  const handleToggleFavorite = async (item: LaunchItem) => {
    setContextMenu(null);
    clearHoverPreview();
    await run(async () => {
      const updated = await toggleFavorite(item.id, !item.isFavorite);
      setItems((current) =>
        current.map((entry) => (entry.id === updated.id ? updated : entry)),
      );
      notify(updated.isFavorite ? t("app.pinned") : t("app.unpinned"));
    }, t("app.pinError"));
  };

  /// Elevates for this one run regardless of the item's own setting, so a UAC
  /// prompt appears even for something normally launched unelevated.
  const handleLaunchAsAdmin = async (item: LaunchItem) => {
    setContextMenu(null);
    clearHoverPreview();
    await run(async () => {
      const launched = await launchItemAsAdmin(item.id);
      setItems((current) =>
        current.map((entry) => (entry.id === launched.id ? launched : entry)),
      );
      notify(t("app.ranAsAdmin", { name: item.name }));
    }, t("app.adminError"));
  };

  const handleDuplicate = async (item: LaunchItem) => {
    setContextMenu(null);
    clearHoverPreview();
    await run(async () => {
      const copy = await duplicateItem(item.id);
      setItems((current) => [...current, copy]);
      notify(t("app.duplicated", { name: copy.name }));
    }, t("app.duplicateError"));
  };

  /// Shows the item on disk — the containing folder with the file selected, or
  /// the folder itself for a folder item.
  const handleRevealLocation = async (item: LaunchItem) => {
    setContextMenu(null);
    clearHoverPreview();
    await run(
      () => revealItemLocation(item),
      t("app.revealError", { name: item.name }),
    );
  };

  /// Reports whether the group was created so the sidebar's inline editor can
  /// stay open when the name is rejected.
  const handleCreateGroup = async (
    name: string,
    parentId: string | null,
  ): Promise<boolean> => {
    try {
      const group = await createGroup(name, parentId);
      setGroups((current) => [...current, group]);
      notify(t("app.groupCreated", { name: group.name }));
      return true;
    } catch (error) {
      notify(t("app.groupCreateError", { error: describeError(error) }));
      return false;
    }
  };

  const handleReorder = async (fromId: string, toId: string) => {
    // Written against the drawn order too: an item dropped between two
    // neighbours has to land between them, and the stored order is not what the
    // user was looking at.
    const scoped = displayOrder(visibleItems(), shouldSectionListItems());
    const fromIndex = scoped.findIndex((item) => item.id === fromId);
    const toIndex = scoped.findIndex((item) => item.id === toId);
    if (fromIndex < 0 || toIndex < 0) {
      return;
    }

    const nextIds = scoped.map((item) => item.id);
    const [moved] = nextIds.splice(fromIndex, 1);
    nextIds.splice(toIndex, 0, moved);
    const updatedItems = await reorderItems(nextIds);
    setItems(updatedItems);
  };

  /// Renames a group from the sidebar, and answers whether it worked so the row
  /// can keep the name in its editor when the backend rejected it.
  const handleRenameGroup = async (group: Group, name: string): Promise<boolean> => {
    try {
      setGroups(await renameGroup(group.id, name));
      notify(t("app.groupRenamed", { name }));
      return true;
    } catch (error) {
      notify(t("app.groupRenameError", { error: describeError(error) }));
      return false;
    }
  };

  /// Deleting a group makes its own items ungrouped and takes the groups inside
  /// it up a level, so the confirm says both rather than only counting items.
  const handleDeleteGroup = (group: Group) => {
    const nested = childrenOf(groups(), group.id).length;
    const affected = items().filter((item) => item.groupId === group.id).length;
    const consequences = [
      affected > 0 ? t("app.deleteGroupItems", { count: affected }) : "",
      nested > 0 ? t("app.deleteGroupNested", { count: nested }) : "",
    ].filter(Boolean);

    setPendingAction({
      message:
        consequences.length > 0
          ? t("app.deleteGroupWith", {
              name: group.name,
              consequences: consequences.join(t("app.consequencesJoin")),
            })
          : t("app.deleteGroupPlain", { name: group.name }),
      confirm: t("common.deleteGroup"),
      action: async () => {
        setGroups(await deleteGroup(group.id));
        setItems((current) =>
          current.map((item) =>
            item.groupId === group.id ? { ...item, groupId: null } : item,
          ),
        );
        if (currentGroupId() === group.id) {
          setCurrentGroupId(null);
        }
        notify(t("app.groupRemoved"));
      },
    });
  };

  /// Files a dragged group where it was dropped. The sidebar has already worked
  /// out the parent and the place among its siblings — that is where the tree
  /// lives — so this only has to write it down.
  const handleMoveGroup = async (
    groupId: string,
    parentId: string | null,
    beforeId: string | null,
  ) => {
    await run(async () => {
      setGroups(await moveGroup(groupId, parentId, beforeId));
    }, t("app.moveGroupError"));
  };

  // Selection walking, the two Esc layers that belong to the columns, and the
  // overlay Esc handling are wired in `useKeyboardNavigation`; it reads the same
  // accessors the render does, so the hook stays in step with tracking.
  const hideLauncher = async () => {
    setEditorState(null);
    setSettingsOpen(false);
    setContextMenu(null);
    clearHoverPreview();
    await hideMainWindow();
    // Only once it is off screen: going dormant while the window is still
    // painted would blink the panel out on the way.
    setSummonPhase("dormant");
    // The next summon starts from an empty box. A query belongs to the moment it
    // was typed in, and the launcher is almost never called back for the same
    // one — leaving it behind means the first keystroke lands in a stale search.
    setQuery("");
  };

  // The keyboard contract is decided and executed inside the hook; the app only
  // supplies the accessors and the state changes to make.
  const { handleAppKeyDown } = useKeyboardNavigation({
    searchInput: () => searchInput,
    pane,
    setPane,
    overlay: () =>
      contextMenu()
        ? "context-menu"
        : editorState()
          ? "editor"
          : settingsOpen()
            ? "settings"
            : null,
    settings,
    hasConfirmation,
    viewSteps,
    currentGroupId,
    setCurrentGroupId,
    orderedItems: () => displayOrder(visibleItems(), shouldSectionListItems()),
    selectedItemId,
    setSelectedItemId,
    gridColumns,
    onCloseContextMenu: () => setContextMenu(null),
    onCloseEditor: () => setEditorState(null),
    onCloseSettings: () => setSettingsOpen(false),
    onHide: hideLauncher,
    onFocusSearch: focusSearch,
    onConfirm: confirmSelection,
    onOpenContextMenu: openSelectedContextMenu,
    onToggleSidebar: toggleSidebar,
    onOpenSettings: () => setSettingsOpen(true),
  });

  // Put the caret back in the search box whenever the last overlay closes, so
  // the user can carry on typing instead of clicking back into it. Focus used
  // to land on `body`, meaning the next keystroke went nowhere.
  createEffect(() => {
    const overlayOpen = Boolean(editorState() || settingsOpen() || contextMenu());
    if (!overlayOpen) {
      searchInput?.focus();
    }
  });

  onMount(async () => {
    let resizeSyncTimer: number | undefined;
    let syncingResize = false;
    let summonListenerReady = false;
    const unlisteners: Array<() => void> = [];

    // One listener failing to register must not stop the app from loading its
    // data, so each registration stands alone. Awaiting them before `refresh()`
    // keeps the cold-start ordering: the window can be summoned the instant it
    // exists, and a listener attached afterwards would miss that request.
    const register = async (setup: () => Promise<() => void>) => {
      try {
        unlisteners.push(await setup());
      } catch (error) {
        console.warn("deskrun: could not register a window listener", error);
      }
    };

    await register(() =>
      currentWindow.onFocusChanged(async ({ payload }) => {
        if (!payload && !dialogBusy()) {
          await currentWindow.hide();
          setSummonPhase("dormant");
          // A query belongs to the moment it was typed in, so it does not
          // outlive the window that was showing it. The hides this side does not
          // make are answered by `deskrun://hidden` below.
          setQuery("");
        }
      }),
    );

    await register(() =>
      currentWindow.onDragDropEvent(async (event) => {
        if (event.payload.type === "over") {
          setDraggingExternal(true);
        } else if (event.payload.type === "drop") {
          setDraggingExternal(false);
          const { paths } = event.payload;
          await run(
            () => importSelectedPaths(paths),
            t("app.importFilesError"),
          );
        } else {
          setDraggingExternal(false);
        }
      }),
    );

    await register(async () => {
      const unlisten = await listen("deskrun://focus-search", () => {
        searchInput?.focus();
        searchInput?.select();

        // The animation only replays if the class leaves the element first, so
        // it is cleared on a timer rather than left on for the session.
        setSummonPhase("entering");
        window.clearTimeout(summonTimer);
        summonTimer = window.setTimeout(() => setSummonPhase("idle"), 240);
      });
      summonListenerReady = true;
      return unlisten;
    });

    // The window can also be hidden from the other side — the global hotkey, the
    // tray, the close button, a launch — and one hidden that way reports no loss
    // of focus, so the blur handler above never runs for it. What is left in the
    // box then belongs to the errand that is over, and the next summon would
    // open on it. The backend says the window is gone instead.
    await register(async () => {
      const unlisten = await listen("deskrun://hidden", () => {
        setSummonPhase("dormant");
        setQuery("");
      });
      return unlisten;
    });

    // Nothing summons a window in the browser preview, so the panel would wait
    // behind an invisible window forever during `npm run dev`.
    if (!summonListenerReady) {
      setSummonPhase("idle");
    }

    await register(() =>
      currentWindow.onResized(async () => {
        if (syncingResize) {
          return;
        }

        window.clearTimeout(resizeSyncTimer);
        resizeSyncTimer = window.setTimeout(async () => {
          syncingResize = true;
          try {
            const [size, scaleFactor] = await Promise.all([
              currentWindow.innerSize(),
              currentWindow.scaleFactor(),
            ]);
            const width = Math.round(size.width / scaleFactor);
            const height = Math.round(size.height / scaleFactor);
            setSettings(await syncWindowSize(width, height));
          } catch (error) {
            // Not worth a toast on every drag frame; the next resize retries.
            console.warn("deskrun: could not record the window size", error);
          } finally {
            window.setTimeout(() => {
              syncingResize = false;
            }, 0);
          }
        }, 140);
      }),
    );

    document.addEventListener("keydown", handleAppKeyDown, true);

    await refresh();

    // Start with the caret in the search box so the first keystroke lands
    // somewhere instead of being swallowed by the shell.
    searchInput?.focus();

    onCleanup(() => {
      clearHoverPreview();
      unlisteners.forEach((unlisten) => unlisten());
      window.clearTimeout(resizeSyncTimer);
      window.clearTimeout(summonTimer);
      document.removeEventListener("keydown", handleAppKeyDown, true);
    });
  });

  createEffect(() => {
    syncSelection(visibleItems());
  });

  return (
    <LauncherShell
      dragging={draggingExternal()}
      summonPhase={summonPhase()}
      uiScale={settings().uiScale}
    >
      {/* The sidebar and the content are two panels side by side. Hiding the
          column gives its width back to the list, which is the whole reason to
          hide it. */}
      <div class="flex h-full gap-3">
        <Show when={!settings().sidebarCollapsed}>
          <GroupSidebar
            groups={groups()}
            currentGroupId={currentGroupId()}
            counts={viewCounts()}
            isExpanded={isGroupExpanded}
            onSetExpanded={setGroupExpanded}
            live={pane() === "groups"}
            onSelect={(groupId) => {
              setCurrentGroupId(groupId);
              // Clicking the column is a statement about where the user is
              // working, so the arrow keys follow them there — and the caret
              // stays in the field they type into.
              setPane("groups");
              focusSearch();
            }}
            onMoveGroup={handleMoveGroup}
            onRenameGroup={handleRenameGroup}
            onDeleteGroup={handleDeleteGroup}
            onCreateGroup={handleCreateGroup}
            onFocusSearch={focusSearch}
            toggleShortcut={settings().toggleSidebarKey}
            onCollapse={toggleSidebar}
          />
        </Show>

        <div class="flex min-w-0 flex-1 flex-col gap-4">
          {/* The wordmark and the field under it are one block, so the space
              between them is theirs to set. Left to the column's uniform gap the
              title floated with a hole under it. */}
          <div class="flex shrink-0 flex-col gap-3">
            <Show when={settings().sidebarCollapsed}>
            <div class="flex h-7 items-center justify-between select-none">
              {/* Bottom-aligned rather than centred: the badge belongs on the
                  wordmark's line, not floating in the middle of the band. */}
              <div class="flex min-w-0 items-end gap-2">
                {/* The wordmark is the one place the accent is allowed to be
                    purely decorative: it is where the eye lands first, and a lit
                    name reads as "this thing is on". */}
                <h1 class="bg-gradient-to-r from-fg to-signal bg-clip-text text-title font-semibold tracking-tight text-transparent drop-shadow-[0_0_18px_var(--color-signal-soft)]">
                  DeskRun
                </h1>

                {/* The window's own hotkey, where the name is: it is about the
                    launcher as a whole rather than about anything inside it. */}
                <span
                  class="shrink-0 rounded-sharp border border-line bg-inset px-1.5 font-mono text-micro text-fg-subtle"
                  title={t("app.hotkeyTitle")}
                >
                  {settings().hotkey}
                </span>
              </div>

              {/* With the column hidden this button is what is left of it, so it
                  lives in the title row rather than inside the sidebar: a
                  control that disappears with the thing it controls cannot bring
                  it back.
                  It carries its name rather than a bare chevron: on its own,
                  directly above Settings, the glyph read as an unexplained
                  mark. */}
              <button
                type="button"
                onClick={toggleSidebar}
                aria-expanded={!settings().sidebarCollapsed}
                title={`${
                  settings().sidebarCollapsed ? t("app.showGroups") : t("app.hideGroups")
                } (${settings().toggleSidebarKey})`}
                // Above the shell's drag strip, which reaches across the top of
                // the window and would otherwise turn every click on this button
                // into a window drag.
                class="relative z-chrome flex shrink-0 items-center gap-1.5 rounded-sharp px-2 py-0.5 text-meta text-fg-subtle transition-colors duration-100 hover:bg-fill hover:text-fg-muted"
              >
                <svg
                  viewBox="0 0 16 16"
                  class="h-3 w-3 shrink-0"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path
                    d={
                      settings().sidebarCollapsed
                        ? "M6 3.5L10.5 8L6 12.5"
                        : "M10 3.5L5.5 8l4.5 4.5"
                    }
                  />
                </svg>
                {settings().sidebarCollapsed ? t("app.showGroups") : t("app.hideGroups")}
              </button>
            </div>
            </Show>

          {/* Startup problems such as "the hotkey was taken" are not transient, so
              they live here rather than in the two-second toast. */}
          <Show when={startupWarning()}>
            <div
              role="status"
              class="flex items-start gap-3 rounded-sharp border border-danger-soft px-3 py-2"
            >
              <p class="min-w-0 flex-1 text-label text-danger">{startupWarning()}</p>
              <button
                type="button"
                onClick={() => setStartupWarning("")}
                class="shrink-0 rounded-sharp px-2 py-0.5 text-meta text-fg-subtle transition-colors duration-100 hover:bg-fill hover:text-fg"
              >
                {t("common.dismiss")}
              </button>
            </div>
          </Show>

          {/* The tabs belong to the search above them, so the two sit close
              together. With the column's uniform gap they floated midway between
              two equal spaces, which read as the strip being too tall. What is
              left is a hairline: the labels are meant to hang off the search
              field's rule, and any more space reads as the strip drifting away
              from the field it belongs to. */}
            <SearchBar
              query={query()}
              shortcut={settings().focusSearchKey}
              inputRef={(element) => {
                searchInput = element;
              }}
              onInput={(event) => {
                setQuery(event.currentTarget.value);
                // Typing always means searching, whatever the arrow keys were
                // pointed at a moment ago.
                setPane("results");
              }}
              onClear={() => {
                setQuery("");
                setPane("results");
                focusSearch();
              }}
              onAddApp={handlePickApp}
              onAddFolder={handlePickFolder}
              onAddUrl={() => setEditorState({ mode: "create-url", item: null })}
              onAddCommand={() => setEditorState({ mode: "create-command", item: null })}
              onAddScenario={() => setEditorState({ mode: "create-scenario", item: null })}
              onOpenSettings={() => setSettingsOpen(true)}
            />
          </div>
  
          <Show
            when={currentGroupId() === DISCOVERY_VIEW_ID}
            fallback={
              <ItemGrid
                items={visibleItems()}
                viewMode={settings().displayMode}
                activeItemId={selectedItemId()}
                sectioned={shouldSectionListItems()}
                query={query()}
                viewId={currentGroupId()}
                groupLabels={groupLabels()}
                live={pane() === "results"}
                queryActions={queryActions()}
                onRunQueryAction={runQueryAction}
                onColumnsChange={setGridColumns}
                sortable={!query() && !isComputedView(currentGroupId())}
                onSelect={(item) => {
                setSelectedItemId(item.id);
                setPane("results");
                focusSearch();
              }}
                onPreviewHover={scheduleHoverPreview}
                onPreviewLeave={clearHoverPreview}
                onLaunch={handleLaunch}
                onContextMenu={(item, x, y) => {
                  setSelectedItemId(item.id);
                  clearHoverPreview();
                  setContextMenu({ item, x, y });
                }}
                onReorder={handleReorder}
                onAddApp={handlePickApp}
                onOpenSettings={() => setSettingsOpen(true)}
              />
            }
          >
            <DiscoveryPanel
              busy={discoveryBusy()}
              error={discoveryError()}
              candidates={discoveryCandidates()}
              selectedIds={selectedDiscoveryIds()}
              searchQuery={discoveryQuery()}
              hideExisting={hideExistingDiscovery()}
              scanOptions={discoveryScanOptions()}
              onSearchQueryChange={setDiscoveryQuery}
              onSetHideExisting={setHideExistingDiscovery}
              onSetScanOptions={setDiscoveryScanOptions}
              onToggleAllVisible={toggleAllDiscovered}
              onToggleSelected={toggleDiscovered}
              onScan={runDiscoveryScan}
              onImportSelected={importSelectedDiscoveryItems}
            />
          </Show>
        </div>
      </div>

      <Show when={hoverPreviewDisplay()}>
        {(preview) => (
        <div
          class="overlay-glass pointer-events-none fixed z-float animate-pop-in overflow-hidden rounded-panel"
          style={{
            width: `${preview().width}px`,
            left: `${preview().left}px`,
            top: `${preview().top}px`,
          }}
        >
          <div class="relative flex max-h-[240px] min-h-0 flex-col gap-3 overflow-y-auto p-3">
            <div class="flex items-center gap-2.5 border-b border-line pb-2.5">
              <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-sharp border border-line bg-fill font-mono text-micro text-fg-subtle">
                {previewKindTag(preview().item.kind)}
              </span>
              <div class="min-w-0 flex-1">
                <div class="truncate text-label font-medium text-fg">
                  {preview().item.name}
                </div>
                <div class="mt-0.5 text-meta text-fg-faint">
                  {previewKindLabel(preview().item.kind)}
                </div>
              </div>
            </div>

            <Show when={preview().item.kind === "command"}>
              <div class="min-w-0 rounded-sharp bg-inset/60 px-2.5 py-2">
                <div class="text-micro text-fg-subtle">{t("preview.command")}</div>
                <div class="mt-1 font-mono text-data break-all whitespace-pre-wrap text-fg-muted">
                  {buildCommandPreview(preview().item)}
                </div>
              </div>
            </Show>

            <Show when={preview().item.alias?.trim()}>
              <div class="min-w-0 rounded-sharp bg-inset/60 px-2.5 py-2">
                <div class="text-micro text-fg-subtle">{t("preview.alias")}</div>
                <div class="mt-1 text-label break-words whitespace-pre-wrap text-fg-muted">
                  {preview().item.alias}
                </div>
              </div>
            </Show>

            <Show when={preview().item.kind === "scenario"}>
              <div class="min-w-0 rounded-sharp bg-inset/60 px-2.5 py-2">
                <div class="text-micro text-fg-subtle">{t("preview.steps")}</div>
                <ol class="mt-1 flex flex-col gap-1">
                  <For each={preview().item.steps ?? []}>
                    {(step, index) => (
                      <li class="flex gap-2 text-data text-fg-muted">
                        <span class="shrink-0 font-mono text-fg-faint">
                          {index() + 1}.
                        </span>
                        <span class="min-w-0 truncate">{step.target}</span>
                      </li>
                    )}
                  </For>
                </ol>
              </div>
            </Show>

            <Show when={preview().item.note?.trim()}>
              <div class="min-w-0 rounded-sharp bg-inset/60 px-2.5 py-2">
                <div class="text-micro text-fg-subtle">{t("preview.note")}</div>
                <div class="mt-1 text-label break-words whitespace-pre-wrap text-fg-muted">
                  {preview().item.note}
                </div>
              </div>
            </Show>
          </div>
        </div>
        )}
      </Show>

      <ItemContextMenu
        item={contextMenu()?.item ?? null}
        open={contextMenu() !== null}
        x={contextMenu()?.x ?? 0}
        y={contextMenu()?.y ?? 0}
        onLaunch={handleLaunch}
        onLaunchAsAdmin={handleLaunchAsAdmin}
        onToggleFavorite={handleToggleFavorite}
        onDuplicate={handleDuplicate}
        onCopyCommand={handleCopyCommand}
        onRevealLocation={handleRevealLocation}
        onEdit={(item) => {
          setContextMenu(null);
          setEditorState({ mode: "edit", item });
        }}
        onDelete={handleDelete}
        onClose={() => setContextMenu(null)}
      />

      <ItemEditorDialog
        open={editorState() !== null}
        mode={editorState()?.mode ?? "edit"}
        item={editorState()?.item ?? null}
        groups={groups()}
        onBusyChange={setDialogBusy}
        onClose={() => setEditorState(null)}
        onDelete={async (item) => {
          await handleDelete(item);
          setEditorState(null);
        }}
        onSave={async (payload) => {
          const state = editorState();
          if (state?.mode === "create-url") {
            const created = await createItem({
              kind: "url",
              name: payload.name,
              target: payload.target,
              note: payload.note,
              alias: payload.alias,
              groupId: payload.groupId,
            });
            setItems((current) => [...current, created]);
            notify(t("app.urlCreated"));
          } else if (state?.mode === "create-command") {
            const created = await createItem({
              kind: "command",
              name: payload.name,
              target: payload.command ?? payload.target,
              command: payload.command,
              note: payload.note,
              alias: payload.alias,
              fixedArgs: payload.fixedArgs,
              runtimeArgs: payload.runtimeArgs,
              workingDir: payload.workingDir,
              keepOpen: payload.keepOpen,
              runAsAdmin: payload.runAsAdmin,
              groupId: payload.groupId,
            });
            setItems((current) => [...current, created]);
            notify(t("app.commandCreated"));
          } else if (state?.mode === "create-scenario") {
            const created = await createItem({
              kind: "scenario",
              name: payload.name,
              target: "",
              note: payload.note,
              alias: payload.alias,
              steps: payload.steps,
              groupId: payload.groupId,
            });
            setItems((current) => [...current, created]);
            notify(t("app.scenarioCreated", { name: created.name }));
          } else if (state?.mode === "edit" && state.item) {
            const updated = await updateItem({
              id: state.item.id,
              name: payload.name,
              target: payload.target,
              command: payload.command,
              note: payload.note,
              alias: payload.alias,
              steps: payload.steps,
              fixedArgs: payload.fixedArgs,
              runtimeArgs: payload.runtimeArgs,
              workingDir: payload.workingDir,
              keepOpen: payload.keepOpen,
              runAsAdmin: payload.runAsAdmin,
              groupId: payload.groupId,
              customIconPath: payload.customIconPath,
              clearCustomIcon: payload.clearCustomIcon,
            });
            setItems((current) =>
              current.map((entry) => (entry.id === updated.id ? updated : entry)),
            );
            notify(t("app.itemUpdated"));
          }
          setEditorState(null);
        }}
      />

      <SettingsPanel
        open={settingsOpen()}
        settings={settings()}
        configDirectory={configDirectory()}
        onClose={() => setSettingsOpen(false)}
        onSetHotkey={(value) =>
          run(async () => {
            setSettings(await setHotkey(value));
            notify(t("app.hotkeyUpdated"));
          }, t("app.hotkeyError"))
        }
        onSetFocusSearchKey={(value) =>
          run(async () => {
            setSettings(await setFocusSearchKey(value));
          }, t("app.shortcutError"))
        }
        onSetToggleSidebarKey={(value) =>
          run(async () => {
            setSettings(await setToggleSidebarKey(value));
          }, t("app.shortcutError"))
        }
        onToggleStartup={(value) =>
          run(async () => {
            setSettings(await setLaunchOnStartup(value));
            notify(value ? t("app.startupOn") : t("app.startupOff"));
          }, t("app.startupError"))
        }
        onToggleCloseOnLaunch={(value) =>
          run(async () => {
            setSettings(await setCloseOnLaunch(value));
            notify(value ? t("app.closeOnLaunchOn") : t("app.closeOnLaunchOff"));
          }, t("app.settingError"))
        }
        onToggleFollowCursor={(value) =>
          run(async () => {
            setSettings(await setFollowCursorMonitor(value));
            notify(
              value ? t("app.followCursorOn") : t("app.followCursorOff"),
            );
          }, t("app.settingError"))
        }
        onSetDisplayMode={(value) =>
          run(async () => {
            setSettings(await setDisplayMode(value));
            notify(value === "list" ? t("app.listEnabled") : t("app.gridEnabled"));
          }, t("app.displayModeError"))
        }
        onSetAccent={(value) =>
          run(async () => {
            setSettings(await setAccent(value));
          }, t("app.settingError"))
        }
        onSetDensity={(value) =>
          run(async () => {
            setSettings(await setDensity(value));
          }, t("app.settingError"))
        }
        onSetUiScale={(value) =>
          run(async () => {
            setSettings(await setUiScale(value));
            notify(t("app.uiScale", { percent: Math.round(value * 100) }));
          }, t("app.uiScaleError"))
        }
        onChooseConfigDirectory={() =>
          run(async () => {
            const result = await withNativeDialog(() =>
              open({ directory: true, multiple: false }),
            );
            if (typeof result !== "string") {
              return;
            }

            applySettingsResponse(await setConfigDirectory(result));
            notify(t("app.configDirUpdated"));
          }, t("app.configDirError"))
        }
        onOpenConfigDirectory={() =>
          run(async () => {
            await withNativeDialog(() => openConfigDirectory());
            notify(t("app.configDirOpened"));
          }, t("app.configDirOpenError"))
        }
        onResetConfigDirectory={() =>
          run(async () => {
            applySettingsResponse(await setConfigDirectory(null));
            notify(t("app.configDirReset"));
          }, t("app.configDirResetError"))
        }
        onExportConfig={() =>
          run(async () => {
            const result = await withNativeDialog(() =>
              open({ directory: true, multiple: false }),
            );
            if (typeof result !== "string") {
              return;
            }

            notify(t("app.exported", { path: await exportConfig(result) }));
          }, t("app.exportError"))
        }
        onImportConfig={() =>
          run(async () => {
            const result = await withNativeDialog(() =>
              open({ directory: true, multiple: false }),
            );
            if (typeof result !== "string") {
              return;
            }

            applyBootstrapData(await importConfig(result));
            notify(t("app.configImported"));
          }, t("app.importConfigError"))
        }
      />

      <Show when={pendingAction()}>
        {(pending) => (
          <div class="overlay-glass fixed inset-x-0 bottom-0 z-toast flex animate-pop-in items-center gap-3 px-4 py-3">
            <p class="min-w-0 flex-1 text-label text-fg-muted">{pending().message}</p>
            <button
              type="button"
              onClick={async () => {
                const queued = pending();
                setPendingAction(null);
                await run(queued.action, t("app.actionFailed"));
              }}
              class="shrink-0 rounded-sharp border border-danger-soft px-3 py-1 text-label text-danger transition-colors duration-100 hover:bg-danger-soft"
            >
              {pending().confirm}
            </button>
            <button
              type="button"
              onClick={() => setPendingAction(null)}
              class="shrink-0 rounded-sharp border border-line px-3 py-1 text-label text-fg-muted transition-colors duration-100 hover:bg-fill hover:text-fg"
            >
              {t("common.cancel")}
            </button>
          </div>
        )}
      </Show>

      <Show when={feedback()}>
        <div
          role="status"
          aria-live="polite"
          class="overlay-glass pointer-events-none fixed bottom-4 left-1/2 z-toast flex max-w-[calc(100vw-32px)] -translate-x-1/2 animate-pop-in items-center gap-2 rounded-full px-3.5 py-2 text-label text-fg-muted"
        >
          <span class="h-1.5 w-1.5 shrink-0 rounded-full bg-signal shadow-[0_0_8px_var(--color-signal-glow)]" />
          <span class="truncate">{feedback()}</span>
        </div>
      </Show>
    </LauncherShell>
  );
}

export default App;
