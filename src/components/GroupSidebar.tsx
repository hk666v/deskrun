import { For, Show, createEffect, createMemo, createSignal, type JSX } from "solid-js";
import type { Group } from "../types";
import {
  DISCOVERY_VIEW_ID,
  FAVORITES_VIEW_ID,
  FREQUENT_VIEW_ID,
  RECENT_VIEW_ID,
  SYSTEM_VIEWS,
  TOOLS_VIEW_ID,
} from "../lib/views";
import { childrenOf, flattenGroups, type GroupRow } from "../lib/group-tree";
import { t } from "../lib/i18n";
import { useGroupDrag, type DropPlacement } from "./useGroupDrag";
import { useGroupMenu, type GroupMenuEntry } from "./useGroupMenu";

interface GroupSidebarProps {
  groups: Group[];
  currentGroupId: string | null;
  /// How many items each view holds, keyed by view id, for the counts that make
  /// a sidebar worth its width. A group's count is its whole subtree.
  counts: Map<string | null, number>;
  /// Which branches are open. Held by the app because the up/down keys walk the
  /// same rows this column draws, and there has to be one answer to what those
  /// rows are.
  isExpanded: (groupId: string) => boolean;
  onSetExpanded: (groupId: string, expanded: boolean) => void;
  onSelect: (groupId: string | null) => void;
  /// Whether the arrow keys are working in this column. Its selection marks are
  /// drawn at full strength when they are and quietly when they are not, which
  /// is the only thing on screen that says where up and down will go.
  live: boolean;
  /// Puts the caret back in the search field. Clicking this column must not take
  /// the keyboard away from it: the launcher is typed into, so after any of
  /// these actions the next keystroke has to land in the search box.
  onFocusSearch: () => void;
  /// Files a group inside another, or beside it. `beforeId` of null means last
  /// among the new siblings.
  onMoveGroup: (
    groupId: string,
    parentId: string | null,
    beforeId: string | null,
  ) => void | Promise<void>;
  /// Resolves to false when the name was rejected, so the inline editor can stay
  /// open with the name still in it.
  onRenameGroup: (group: Group, name: string) => Promise<boolean>;
  onDeleteGroup: (group: Group) => void;
  /// Resolves to false when the group could not be created, so the inline editor
  /// can stay open with the name still in it.
  onCreateGroup: (name: string, parentId: string | null) => Promise<boolean>;
  /// The key that puts the column away, shown in the collapse button's tooltip.
  toggleShortcut: string;
  onCollapse: () => void;
}

/// One entry of the group's context menu.
/// The views down the left, the groups underneath them, and the groups filed
/// inside those.
///
/// A column rather than a strip of tabs because the list is the wrong shape to
/// grow sideways: names are as long as the user made them and there is no room
/// to show them all in a row. It nests for the same reason — a group is a place
/// to put things, and one of the things worth putting in it is another group.
export function GroupSidebar(props: GroupSidebarProps) {
  /// Which group the inline editor is open under: `undefined` when it is closed,
  /// `null` for the top level.
  const [creatingIn, setCreatingIn] = createSignal<{ parentId: string | null } | null>(null);
  const [draftName, setDraftName] = createSignal("");
  let createInput: HTMLInputElement | undefined;
  /// The group whose name is being edited in place, if any.
  const [renamingId, setRenamingId] = createSignal<string | null>(null);
  const [renameDraft, setRenameDraft] = createSignal("");
  let renameInput: HTMLInputElement | undefined;

  const isExpanded = (groupId: string) => props.isExpanded(groupId);
  const setExpanded = (groupId: string, expanded: boolean) =>
    props.onSetExpanded(groupId, expanded);

  const rows = createMemo(() => flattenGroups(props.groups, isExpanded));

  const startCreate = (parentId: string | null) => {
    setDraftName("");
    setCreatingIn({ parentId });
    // A new group goes inside a group, so its parent has to be open for the
    // result to be anywhere the user can see it.
    if (parentId) {
      setExpanded(parentId, true);
    }
  };

  const cancelCreate = () => {
    setCreatingIn(null);
    setDraftName("");
    // The field the name was being typed into has just been removed, so focus
    // would fall to nothing; the launcher is typed into, so it goes home.
    props.onFocusSearch();
  };

  const commitCreate = async () => {
    const name = draftName().trim();
    if (name.length === 0) {
      cancelCreate();
      return;
    }

    // Stay open when it fails, so a rejected name is not thrown away.
    if (await props.onCreateGroup(name, creatingIn()?.parentId ?? null)) {
      cancelCreate();
    } else {
      createInput?.focus();
    }
  };

  createEffect(() => {
    if (creatingIn()) {
      createInput?.focus();
    }
  });

  const startRename = (group: Group) => {
    setRenamingId(group.id);
    setRenameDraft(group.name);
  };

  const cancelRename = () => {
    setRenamingId(null);
    setRenameDraft("");
    props.onFocusSearch();
  };

  const commitRename = async () => {
    const group = props.groups.find((entry) => entry.id === renamingId());
    const name = renameDraft().trim();
    if (!group || name.length === 0 || name === group.name) {
      cancelRename();
      return;
    }

    // Stay open when it fails, so a rejected name is not thrown away.
    if (await props.onRenameGroup(group, name)) {
      cancelRename();
    } else {
      renameInput?.focus();
    }
  };

  createEffect(() => {
    if (renamingId()) {
      renameInput?.focus();
      renameInput?.select();
    }
  });

  /// What a group row offers on right-click. Creating and renaming are here as
  /// well as on the row itself: the row has room for one hover button, and this
  /// is where the rest of them fit.
  const menuEntries = (group: Group): GroupMenuEntry[] => {
    const entries: GroupMenuEntry[] = [
      { key: "inside", label: t("group.newInside"), run: () => startCreate(group.id) },
      { key: "rename", label: t("group.rename"), run: () => startRename(group) },
    ];

    // Only worth offering to something that is not already at the top.
    if (group.parentId) {
      entries.push({
        key: "top",
        label: t("group.moveToTop"),
        run: () => void props.onMoveGroup(group.id, null, null),
      });
    }

    entries.push({
      key: "delete",
      label: t("common.delete"),
      danger: true,
      run: () => props.onDeleteGroup(group),
    });

    return entries;
  };

  // The pointer side and the menu side each live in their own hook; this
  // component is left with the tree it draws and the name editing on top of it.
  const drag = useGroupDrag({
    groups: () => props.groups,
    setExpanded,
    onMoveGroup: props.onMoveGroup,
  });

  const groupMenu = useGroupMenu({
    buildEntries: menuEntries,
    onFocusSearch: props.onFocusSearch,
  });

  // The group the user is looking at scrolls itself into view, and so does its
  // open editor: the column can be longer than the window, and the keyboard
  // walks every group whether or not it is on screen.
  createEffect(() => {
    const id = props.currentGroupId;
    if (id) {
      drag.rowRefs.get(id)?.scrollIntoView({ block: "nearest" });
    }
  });

  /// The inline name field, shown where the group it will create has to appear:
  /// under the row it will sit inside, indented one step further.
  const editor = (depth: number) => (
    <input
      ref={createInput}
      data-inline-editor
      value={draftName()}
      onInput={(event) => setDraftName(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          void commitCreate();
        } else if (event.key === "Escape") {
          event.preventDefault();
          cancelCreate();
        }
      }}
      onBlur={cancelCreate}
      placeholder={t("group.newGroup")}
      aria-label={t("group.newGroupName")}
      style={{ "margin-left": `${8 + depth * 12}px` }}
      class="my-0.5 h-8 w-[calc(100%-8px)] shrink-0 rounded-sharp border border-signal-line bg-inset px-2 text-label text-fg outline-none placeholder:text-fg-faint"
    />
  );

  const dropLine = (groupId: string, placement: DropPlacement, side: "top" | "bottom") => (
    <div
      class={`pointer-events-none absolute inset-x-1 h-[2px] rounded-full bg-signal transition ${
        drag.dropTarget()?.groupId === groupId &&
        drag.dropTarget()?.placement === placement
          ? "opacity-100"
          : "opacity-0"
      } ${side === "top" ? "top-[-1px]" : "bottom-[-1px]"}`}
    />
  );

  const systemRow = (viewId: string | null, label: string) => {
    const active = () => props.currentGroupId === viewId;
    return (
      <button
        type="button"
        aria-current={active() ? "page" : undefined}
        data-sidebar-row
        onClick={() => props.onSelect(viewId)}
        // The caret stays in the search field, as it does for the group rows.
        onMouseDown={(event) => event.preventDefault()}
        title={label}
        class={`relative flex h-8 w-full shrink-0 items-center gap-1 rounded-sharp pr-2 pl-1 text-left text-label transition-colors duration-100 ${
          active() ? "text-fg" : "text-fg-muted hover:bg-fill hover:text-fg"
        }`}
      >
        <Show when={active()}>{selectionMarks()}</Show>
        <span
          class={`flex h-4 w-4 shrink-0 items-center justify-center ${
            active() ? "text-fg-subtle" : "text-fg-faint"
          }`}
        >
          {viewIcon(viewId)}
        </span>
        <span class={`min-w-0 flex-1 truncate ${active() ? "font-medium" : ""}`}>{label}</span>
        <span
          class={`min-w-[24px] shrink-0 rounded-full px-1.5 text-center font-mono text-meta tabular-nums ${
            active() ? "bg-fill-strong text-fg-subtle" : "bg-fill text-fg-faint"
          }`}
        >
          {props.counts.get(viewId) ?? 0}
        </span>
      </button>
    );
  };

  const groupRow = (row: GroupRow) => {
    const group = row.group;
    const active = () => props.currentGroupId === group.id;
    const nested = () => childrenOf(props.groups, group.id).length > 0;

    return (
      <div
        ref={(element) => {
          drag.rowRefs.set(group.id, element);
        }}
        class={`group/row relative flex h-8 w-full shrink-0 items-center gap-1 rounded-sharp pr-1 transition-colors duration-100 ${
          active() ? "text-fg" : "hover:bg-fill"
        } ${
          drag.dragGroupId() === group.id && drag.dragActive()
            ? "cursor-grabbing opacity-40"
            : "cursor-grab"
        } ${
          drag.dropTarget()?.groupId === group.id &&
          drag.dropTarget()?.placement === "inside"
            ? "ring-1 ring-signal-line"
            : ""
        }`}
        data-sidebar-row
        style={{ "padding-left": `${4 + row.depth * 12}px` }}
        onMouseDown={(event) => {
          if (event.button !== 0) {
            return;
          }
          // Keeps the caret in the search field: a row that takes focus would
          // swallow everything typed next.
          event.preventDefault();
          drag.beginDrag(group.id, event.clientX, event.clientY);
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          groupMenu.openMenu(group, event.clientX, event.clientY);
        }}
      >
        {dropLine(group.id, "before", "top")}
        {dropLine(group.id, "after", "bottom")}

        {/* A hairline per ancestor level, drawn where that ancestor's chevron
            sits: indentation alone left a nested group looking like an indented
            word rather than something filed under the row above it. */}
        <For each={Array.from({ length: row.depth }, (_, level) => level)}>
          {(level) => (
            <div
              class="pointer-events-none absolute inset-y-1 w-px bg-line"
              style={{ left: `${12 + level * 12}px` }}
            />
          )}
        </For>

        <Show when={active()}>{selectionMarks()}</Show>

        {/* A spacer where the chevron would be, so names line up whether or not
            a group has anything inside it. */}
        <Show
          when={nested()}
          fallback={<span class="w-4 shrink-0" aria-hidden="true" />}
        >
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              setExpanded(group.id, !isExpanded(group.id));
            }}
            // Focus stays where it is, so a collapse does not cost the user the
            // query they were typing.
            onMouseDown={(event) => event.preventDefault()}
            aria-expanded={isExpanded(group.id)}
            aria-label={
              isExpanded(group.id)
                ? t("group.collapseNamed", { name: group.name })
                : t("group.expandNamed", { name: group.name })
            }
            title={isExpanded(group.id) ? t("group.collapse") : t("group.expand")}
            class="flex h-4 w-4 shrink-0 items-center justify-center rounded-sharp text-fg-faint transition-colors duration-100 hover:text-fg-muted"
          >
            <svg
              viewBox="0 0 16 16"
              class={`h-3 w-3 transition-transform duration-100 ${
                isExpanded(group.id) ? "rotate-90" : ""
              }`}
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M6 3.5L10.5 8L6 12.5" />
            </svg>
          </button>
        </Show>

        <Show
          when={renamingId() === group.id}
          fallback={
            <button
              type="button"
              aria-current={active() ? "page" : undefined}
              onClick={(event) => {
                if (drag.isClickSuppressed()) {
                  event.preventDefault();
                  event.stopPropagation();
                  return;
                }
                props.onSelect(group.id);
              }}
              title={group.name}
              class={`min-w-0 flex-1 truncate text-left text-label transition-colors duration-100 ${
                active() ? "font-medium text-fg" : "text-fg-muted group-hover/row:text-fg"
              }`}
            >
              {group.name}
            </button>
          }
        >
          <input
            ref={renameInput}
            data-inline-editor
            value={renameDraft()}
            onInput={(event) => setRenameDraft(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void commitRename();
              } else if (event.key === "Escape") {
                event.preventDefault();
                cancelRename();
              }
            }}
            onBlur={cancelRename}
            aria-label={t("group.renameNamed", { name: group.name })}
            class="h-6 min-w-0 flex-1 rounded-sharp border border-signal-line bg-inset px-1 text-label text-fg outline-none"
          />
        </Show>

        <span
          class={`min-w-[24px] shrink-0 rounded-full px-1.5 text-center font-mono text-meta tabular-nums ${
            active() ? "bg-fill-strong text-fg-subtle" : "bg-fill text-fg-faint"
          }`}
        >
          {props.counts.get(group.id) ?? 0}
        </span>

        {/* Creating inside a group belongs on the group, and only while the
            pointer is on the row: a column of plus signs would read as a
            toolbar rather than as a list. */}
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            startCreate(group.id);
          }}
          // The name field this opens takes focus itself; this keeps the click
          // from taking it first and cancelling on the way through.
          onMouseDown={(event) => event.preventDefault()}
          title={t("group.newInsideNamed", { name: group.name })}
          aria-label={t("group.newInsideNamed", { name: group.name })}
          class="flex h-4 w-4 shrink-0 items-center justify-center rounded-sharp text-fg-faint opacity-0 transition-opacity duration-100 group-hover/row:opacity-100 hover:text-fg-muted focus-visible:opacity-100"
        >
          <svg
            viewBox="0 0 16 16"
            class="h-3 w-3"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            aria-hidden="true"
          >
            <path d="M8 3.5v9M3.5 8h9" />
          </svg>
        </button>
      </div>
    );
  };

  /// The two marks that say "this is the view you are on": the wash fading to
  /// the right, and the bar it is anchored to — the same pair the list's
  /// selected row carries.
  ///
  /// They are drawn at full strength only in the live column. That dimming is
  /// the whole cue for where the arrow keys are working, so it is deliberately
  /// the marks and not the text: the names have to stay readable either way.
  const selectionMarks = () => (
    // Positioned rather than a bare wrapper: rows are flex containers, and a
    // plain div here would take a slot and a gap with it.
    <div class={`pointer-events-none absolute inset-0 ${props.live ? "" : "opacity-40"}`}>
      <div class="pointer-events-none absolute inset-0 bg-gradient-to-r from-signal-wash to-transparent" />
      <div class="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-signal-line to-transparent opacity-70" />
      <div class="pointer-events-none absolute inset-y-1 left-0 w-[2px] rounded-full bg-gradient-to-b from-signal to-signal-hot shadow-[0_0_14px_var(--color-signal-glow)]" />
    </div>
  );

  return (
    <nav
      aria-label={t("group.viewsAndGroups")}
      // Above the shell's drag strip, which reaches across the top of the window
      // and would otherwise swallow the first row's clicks.
      class="sidebar-glass relative z-chrome flex w-[196px] shrink-0 flex-col overflow-hidden rounded-panel p-2"
    >
      <div
        data-sidebar-glow
        class="pointer-events-none absolute inset-0 rounded-panel bg-[radial-gradient(120%_70%_at_8%_-12%,rgb(255_255_255/0.07),transparent_58%)]"
      />
      <div class="pointer-events-none absolute inset-y-8 right-0 z-10 w-px bg-gradient-to-b from-transparent via-line-strong to-transparent" />

      {/* The wordmark lives here now: the content column starts with the search
          field, which is what a launcher is for. The collapse control is next to
          it because it belongs to the column it hides. */}
      <div class="relative flex shrink-0 items-center justify-between gap-2 px-1 pt-1 pb-2">
        <h1 class="bg-gradient-to-r from-fg to-signal bg-clip-text text-display font-semibold tracking-tight text-transparent drop-shadow-[0_0_18px_var(--color-signal-soft)]">
          DeskRun
        </h1>
        <button
          type="button"
          onClick={props.onCollapse}
          aria-label={t("app.hideGroups")}
          title={`${t("app.hideGroups")} (${props.toggleShortcut})`}
          class="flex h-6 w-6 shrink-0 items-center justify-center rounded-sharp text-fg-faint transition-colors duration-100 hover:bg-fill hover:text-fg-muted"
        >
          <svg
            viewBox="0 0 16 16"
            class="h-3.5 w-3.5"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M10 3.5L5.5 8l4.5 4.5" />
          </svg>
        </button>
      </div>
      <div class="mx-1 mb-1 h-px shrink-0 bg-gradient-to-r from-line to-transparent" />

      <div class="px-2 pt-0.5 pb-1 text-meta font-semibold tracking-[0.12em] text-fg-muted uppercase">
        {t("group.sectionViews")}
      </div>

      <For each={SYSTEM_VIEWS}>{(view) => systemRow(view.id, view.label)}</For>

      <Show when={props.groups.length > 0}>
        <div class="mt-2 px-2 pb-1 text-meta font-semibold tracking-[0.12em] text-fg-muted uppercase">
          {t("group.sectionGroups")}
        </div>
      </Show>

      {/* The groups scroll; everything above and below them stays put, so the
          built-in views never scroll away and "New group" is always in reach. */}
      <div class="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain">
        <For each={rows()}>
          {(row) => (
            <>
              {groupRow(row)}
              <Show when={creatingIn()?.parentId === row.group.id}>
                {editor(row.depth + 1)}
              </Show>
            </>
          )}
        </For>
      </div>

      <Show
        when={creatingIn()?.parentId === null}
        fallback={
          <button
            type="button"
            onClick={() => startCreate(null)}
            title={t("group.newGroup")}
            class="mt-2 flex h-8 shrink-0 items-center gap-2 rounded-sharp px-2 text-left text-label text-fg-subtle transition-colors duration-100 hover:bg-fill hover:text-fg-muted"
          >
            <svg
              viewBox="0 0 16 16"
              class="h-3 w-3 shrink-0"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              aria-hidden="true"
            >
              <path d="M8 3.5v9M3.5 8h9" />
            </svg>
            <span class="truncate">{t("group.newGroup")}</span>
          </button>
        }
      >
        {editor(0)}
      </Show>

      <Show when={groupMenu.menu()}>
        {(state) => (
          <>
            <div
              class="fixed inset-0 z-scrim bg-[rgb(4_6_10/0.28)] backdrop-blur-[2px]"
              onMouseDown={() => {
                groupMenu.closeMenu();
              }}
            />
            <div
              ref={groupMenu.setMenuRef}
              role="menu"
              tabIndex={-1}
              aria-label={t("group.actions")}
              // The app's key handler stands down for this, the way it does for
              // an inline editor: arrow keys and Escape belong to the menu.
              data-group-menu
              onKeyDown={(event) => {
                const entries = menuEntries(state().group);
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  groupMenu.moveHighlight(1);
                } else if (event.key === "ArrowUp") {
                  event.preventDefault();
                  groupMenu.moveHighlight(-1);
                } else if (event.key === "Enter") {
                  event.preventDefault();
                  groupMenu.runMenuEntry(entries[groupMenu.menuHighlight()]);
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  groupMenu.closeMenu();
                }
              }}
              class="overlay-glass fixed z-menu min-w-[180px] animate-pop-in overflow-hidden rounded-panel p-1 outline-none"
              style={{
                left: `${groupMenu.menuPosition().left}px`,
                top: `${groupMenu.menuPosition().top}px`,
              }}
            >
              <For each={menuEntries(state().group)}>
                {(entry, index) => (
                  <button
                    type="button"
                    role="menuitem"
                    tabIndex={-1}
                    onClick={() => groupMenu.runMenuEntry(entry)}
                    onMouseEnter={() => groupMenu.setMenuHighlight(index())}
                    class={`flex w-full items-center rounded-sharp px-2.5 py-1.5 text-left text-label transition-colors duration-100 ${
                      entry.danger
                        ? "text-danger hover:bg-danger-soft"
                        : "text-fg-muted hover:text-fg"
                    } ${
                      index() === groupMenu.menuHighlight()
                        ? entry.danger
                          ? "bg-danger-soft"
                          : "bg-signal-soft text-fg"
                        : ""
                    }`}
                  >
                    {entry.label}
                  </button>
                )}
              </For>
            </div>
          </>
        )}
      </Show>
    </nav>
  );
}

function ViewIcon(props: { children: JSX.Element }) {
  return (
    <svg
      viewBox="0 0 16 16"
      class="h-3.5 w-3.5"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {props.children}
    </svg>
  );
}

/// The built-in views are one family: a shape each, drawn at the same weight, so
/// the column reads as a list rather than as a stack of words.
function viewIcon(id: string | null) {
  if (id === FAVORITES_VIEW_ID) {
    return (
      <ViewIcon>
        <path d="m8 2.5 1.7 3.5 3.8.5-2.8 2.7.7 3.8L8 11.2l-3.4 1.8.7-3.8L2.5 6.5l3.8-.5z" />
      </ViewIcon>
    );
  }

  if (id === RECENT_VIEW_ID) {
    return (
      <ViewIcon>
        <circle cx="8" cy="8" r="5.5" />
        <path d="M8 5v3.2l2 1.3" />
      </ViewIcon>
    );
  }

  if (id === FREQUENT_VIEW_ID) {
    return (
      <ViewIcon>
        <path d="M3 12.5V9M8 12.5V5.5M13 12.5V2.5" />
      </ViewIcon>
    );
  }

  if (id === DISCOVERY_VIEW_ID) {
    return (
      <ViewIcon>
        <circle cx="8" cy="8" r="5.5" />
        <path d="m10.5 5.5-1.4 3.6-3.6 1.4 1.4-3.6z" />
      </ViewIcon>
    );
  }

  if (id === TOOLS_VIEW_ID) {
    return (
      <ViewIcon>
        <rect x="2" y="3" width="12" height="10" rx="1.5" />
        <path d="M5 6.5 7.5 8 5 9.5M9 10h2.5" />
      </ViewIcon>
    );
  }

  return (
    <ViewIcon>
      <rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" />
      <rect x="9" y="2.5" width="4.5" height="4.5" rx="1" />
      <rect x="2.5" y="9" width="4.5" height="4.5" rx="1" />
      <rect x="9" y="9" width="4.5" height="4.5" rx="1" />
    </ViewIcon>
  );
}
